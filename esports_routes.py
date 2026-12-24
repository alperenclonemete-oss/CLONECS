"""PandaScore proxy. The token stays on the server; fixed paths, trimmed answers, bounded cache and budget."""
import asyncio
import json
import os
import re
import time
from collections import OrderedDict, deque
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit
import httpx
from fastapi import APIRouter, Query, Request

from security import client_ip, limiter

router = APIRouter(prefix='/api/esports')
_cache = OrderedDict()
_calls = deque()
_flights = {}
_cooldown = 0
HOURLY = 500  # The free plan allows 1,000.
CHOSEN = 350  # Of these, for pages a visitor picks by number. The rest keeps the match list alive for everyone.
PER_VISITOR = 120
MESSAGES = {'setup': 'E-spor veri bağlantısı henüz etkinleştirilmedi.', 'auth': 'Veri sağlayıcı bağlantısı doğrulanamadı.', 'plan': 'Bu veri mevcut sağlayıcı planında kullanılamıyor.', 'limit': 'Veri sağlayıcı kotası doldu. Biraz sonra tekrar deneyin.', 'unavailable': 'Veri sağlayıcıya şu anda ulaşılamıyor.'}
# Our own logos and names for the teams in Pro Config, by PandaScore id.
CLUBS = {t['squad_id']: t for t in json.loads((Path(__file__).parent / 'static/pro-teams.json').read_text(encoding='utf8'))['teams'] if t.get('squad_id')}
# Valve events do not allow betting names. The same five play under these.
RENAMED = {139563: 126944, 139564: 133458}  # THE ONE is 1win, BB Team is BetBoom
LOGOS = {'aurora': 'aurora-current.svg', 'gamerlegion': 'gamerlegion.svg'}
TIERS = 'sabcd'
STREAMS = ('twitch.tv', 'kick.com', 'youtube.com')
MONEY = {'United States Dollar': 'USD', 'Euro': 'EUR', 'British Pound': 'GBP', 'Russian Ruble': 'RUB', 'Turkish Lira': 'TRY', 'Kazakhstani Tenge': 'KZT', 'Swedish Krona': 'SEK', 'Danish Krone': 'DKK', 'Norwegian Krone': 'NOK', 'Icelandic Krona': 'ISK', 'Brazilian Real': 'BRL', 'Czech Koruna': 'CZK', 'Polish Zloty': 'PLN', 'Chinese Yuan': 'CNY', 'Australian Dollar': 'AUD', 'Canadian Dollar': 'CAD', 'Indian Rupee': 'INR'}


# ---- The provider sends about a megabyte per page. Only what the site shows is kept. ----
def rows(value):
    return [row for row in value if isinstance(row, dict)] if isinstance(value, list) else []


def part(row, key):
    return row.get(key) if isinstance(row.get(key), dict) else {}


def picture(url):
    """The small version of a picture on the provider's own image server."""
    if not isinstance(url, str) or not url.startswith('https://cdn-api.pandascore.co/'):
        return None
    folder, _, name = url.rpartition('/')
    return url if name.startswith('thumb_') else f'{folder}/thumb_{name}'


def club(row):
    if not row.get('id'):
        return None
    ours = CLUBS.get(row['id'])
    result = {'id': row['id'], 'name': ours['name'] if ours else row.get('name') or row.get('acronym') or '?',
              'logo': '/static/team-logos/' + LOGOS.get(ours['logo'], ours['logo'] + '.png') if ours else picture(row.get('dark_mode_image_url') or row.get('image_url'))}
    if ours:
        result['badge'] = ours['logo']
    if ours or row['id'] in RENAMED:
        result['club'] = RENAMED.get(row['id'], row['id'])
    return result


def stream(entries):
    """The organiser's main broadcast, or whatever comes closest."""
    best = None
    for row in rows(entries):
        url = urlsplit(row.get('raw_url') or '')
        host = url.hostname or ''
        if url.scheme != 'https' or not any(host == site or host.endswith('.' + site) for site in STREAMS):
            continue
        score = (bool(row.get('official')), bool(row.get('main')), row.get('language') == 'tr')
        if best is None or score > best[0]:
            best = (score, url.geturl())
    return best[1] if best else None


def event_name(league, serie):
    return ' '.join(filter(None, (league.get('name'), serie.get('full_name') or serie.get('name')))).strip()


def match(row):
    league, serie, stage = part(row, 'league'), part(row, 'serie'), part(row, 'tournament')
    sides = [club(part(entry, 'opponent')) for entry in rows(row.get('opponents'))][:2]
    sides += [None] * (2 - len(sides))
    points = {entry.get('team_id') or entry.get('player_id'): entry.get('score') for entry in rows(row.get('results'))}
    waiting = row.get('status') in ('not_started', 'postponed')
    result = {
        'id': row.get('id'), 'status': row.get('status'),
        'at': (row.get('scheduled_at') or row.get('begin_at')) if waiting else (row.get('begin_at') or row.get('scheduled_at')),
        'bo': row.get('number_of_games'), 'round': (row.get('name') or '').rpartition(':')[0].strip(),
        'teams': sides, 'score': None if waiting else [points.get(side['id']) if side else None for side in sides],
        'winner': row.get('winner_id'), 'forfeit': bool(row.get('forfeit')), 'stream': stream(row.get('streams_list')),
        'maps': [{'winner': part(game, 'winner').get('id'), 'minutes': round(game['length'] / 60) if isinstance(game.get('length'), (int, float)) else None}
                 for game in sorted(rows(row.get('games')), key=lambda game: game.get('position') or 0) if game.get('status') == 'finished'],
        'stage': stage.get('name'), 'stage_id': row.get('tournament_id'), 'tier': stage.get('tier'),
    }
    if league:
        result['event'] = {'id': serie.get('id'), 'name': event_name(league, serie)}
    before = [{'id': entry.get('match_id'), 'lost': entry.get('type') == 'loser'} for entry in rows(row.get('previous_matches'))]
    if before:
        result['from'] = before
    return result


def matches_of(data):
    return [match(row) for row in rows(data)]


def prize(text):
    found = re.fullmatch(r'([\d.,]+)\s+(\D+)', text or '')
    code = MONEY.get(found[2].strip()) if found else None
    amount = int(re.sub(r'\D', '', found[1]) or 0) if code else 0
    return {'amount': amount, 'currency': code} if amount else None


def stages_of(data):
    result = []
    for row in rows(data):
        serie, teams = part(row, 'serie'), [club(team) for team in rows(row.get('teams'))]
        played = [game.get('status') for game in rows(row.get('matches'))]
        result.append({
            'id': row.get('id'), 'name': row.get('name') or '', 'from': row.get('begin_at'), 'to': row.get('end_at'),
            'bracket': bool(row.get('has_bracket')), 'matches': len(played), 'tier': row.get('tier'), 'prize': prize(row.get('prizepool')),
            'event': {'id': row.get('serie_id'), 'name': event_name(part(row, 'league'), serie), 'from': serie.get('begin_at'), 'to': serie.get('end_at')},
            'teams': len(teams), 'winner': next((team for team in teams if team and team['id'] == serie.get('winner_id')), None),
        })
    return result


def standings_of(data):
    return [{'team': club(part(row, 'team')), 'wins': row.get('wins'), 'losses': row.get('losses')} for row in rows(data)]


def squad(row):
    return {**(club(row) or {}), 'players': [{'name': player['name'], 'country': player.get('nationality')}
            for player in rows(row.get('players')) if player.get('active') is not False and isinstance(player.get('name'), str)]}


def squads_of(data):
    return [squad(row) for row in rows(data.get('rosters') if isinstance(data, dict) else data)]


def team_of(data):
    """Pro Config reads this one, in the provider's own words."""
    players = [{key: player.get(key) for key in ('id', 'name', 'active', 'role', 'image_url')} for player in rows(data.get('players'))]
    return {**{key: data.get(key) for key in ('id', 'name', 'image_url')}, 'current_videogame': {'slug': part(data, 'current_videogame').get('slug')}, 'players': players}


def grouped(stages):
    """One entry per event, made of its stages. The provider lists every group as a tournament of its own."""
    events = {}
    for stage in stages:
        stage = dict(stage)
        owner, tier, money, winner = stage.pop('event'), stage.pop('tier'), stage.pop('prize'), stage.pop('winner')
        if not owner['id']:
            continue
        event = events.setdefault(owner['id'], {**owner, 'tier': 'd', 'prize': None, 'winner': None, 'stages': {}})
        event['tier'] = min(event['tier'], tier if tier and tier in TIERS else 'd', key=TIERS.index)
        event['winner'] = event['winner'] or winner
        if money and (not event['prize'] or money['amount'] > event['prize']['amount']):
            event['prize'] = money
        event['stages'][stage['id']] = stage
    result = []
    for event in events.values():
        event['stages'] = sorted(event['stages'].values(), key=lambda stage: (stage['from'] or '9', stage['name']))
        event['from'] = event['from'] or event['stages'][0]['from']
        event['to'] = event['to'] or max((stage['to'] or '' for stage in event['stages']), default='') or None
        result.append(event)
    return sorted(result, key=lambda event: event['from'] or '', reverse=True)


async def _load(key, ttl, shape, budget):
    global _cooldown
    path, page = key
    now = time.time()
    old = _cache.get(key)
    while _calls and _calls[0] < now - 3600:
        _calls.popleft()
    status = 'limit' if now < _cooldown or len(_calls) >= budget else None
    if not status:
        _calls.append(now)
        try:
            async with httpx.AsyncClient(timeout=12, follow_redirects=False) as client:
                response = await client.get('https://api.pandascore.co' + path, params={'page': page, 'per_page': 50}, headers={'Authorization': 'Bearer ' + os.getenv('PANDASCORE_TOKEN', '').strip(), 'Accept': 'application/json'})
            if response.status_code == 200:
                data = response.json()
                if not isinstance(data, (list, dict)):
                    raise ValueError('Invalid payload')
                value = {'status': 'ok', 'source': 'PandaScore', 'updated_at': int(now), 'page': page, 'has_more': isinstance(data, list) and len(data) == 50, 'data': shape(data) if shape else data}
                return _keep(key, now + ttl, value)
            status = {401: 'auth', 403: 'plan', 429: 'limit'}.get(response.status_code, 'unavailable')
            if response.status_code == 429:
                _cooldown = now + 60
        except (httpx.HTTPError, ValueError, TypeError, KeyError, AttributeError):
            status = 'unavailable'
    # Keep prior data visible with its original timestamp, never relabel stale scores live.
    value = dict(old['value']) if old and old['value'].get('updated_at') else {'data': [], 'source': 'PandaScore'}
    value.update(status=status, message=MESSAGES[status], stale=bool(value.get('updated_at')))
    return _keep(key, now + 60, value)


def _keep(key, expires, value):
    _cache[key] = {'expires': expires, 'value': value}
    _cache.move_to_end(key)
    while len(_cache) > 150:
        _cache.popitem(last=False)
    return value


async def provider(path, page=1, ttl=300, shape=None, request=None):
    """With a request, the visitor chose the page by its number and may start only so many calls."""
    if not os.getenv('PANDASCORE_TOKEN', '').strip():
        return {'status': 'setup', 'message': MESSAGES['setup'], 'data': [], 'source': 'PandaScore'}
    key = (path, page)
    old = _cache.get(key)
    if old and time.time() < old['expires']:
        _cache.move_to_end(key)
        return old['value']
    # Visitors who ask for the same thing at the same time share one request.
    flight = _flights.get(key)
    if not flight:
        if request and limiter.hit(('esports-new', client_ip(request.headers, request.client)), PER_VISITOR, 3600):
            return {**(old['value'] if old else {'data': [], 'source': 'PandaScore'}), 'status': 'limit', 'message': MESSAGES['limit'], 'stale': bool(old and old['value'].get('updated_at'))}
        flight = _flights[key] = asyncio.ensure_future(_load(key, ttl, shape, CHOSEN if request else HOURLY))
        flight.add_done_callback(lambda _: _flights.pop(key, None))
    return await asyncio.shield(flight)


def missing():
    return {'status': 'unavailable', 'data': [], 'message': MESSAGES['unavailable']}


@router.get('/matches/{state}')
async def matches(state: Literal['running', 'upcoming', 'past'], page: int = Query(1, ge=1, le=20)):
    return await provider('/csgo/matches/' + state, page, 60 if state == 'running' else 300, matches_of)


@router.get('/events')
async def events():
    """Events of roughly the last two months, now, and soon. Older pages hardly change, so they are kept longer."""
    parts = await asyncio.gather(
        *(provider('/csgo/tournaments/' + state, 1, 900, stages_of) for state in ('running', 'upcoming', 'past')),
        *(provider('/csgo/tournaments/past', page, 21600, stages_of) for page in (2, 3, 4)))
    stages = [stage for answer in parts for stage in answer['data']]
    if not stages:
        return parts[0]
    oldest = (datetime.now(timezone.utc) - timedelta(days=75)).strftime('%Y-%m-%d')
    return {'status': 'ok', 'source': 'PandaScore', 'updated_at': max(answer.get('updated_at', 0) for answer in parts),
            'data': [event for event in grouped(stages) if (event['to'] or '9') >= oldest]}


@router.get('/tournament/{item_id}/{section}')
async def tournament(request: Request, item_id: int, section: Literal['brackets', 'rosters', 'standings', 'matches'], page: int = Query(1, ge=1, le=20)):
    if item_id < 1:
        return missing()
    shape = {'rosters': squads_of, 'standings': standings_of}.get(section, matches_of)
    return await provider(f'/tournaments/{item_id}/{section}', page, 3600 if section == 'rosters' else 120, shape, request)


@router.get('/match/{item_id}')
async def one_match(request: Request, item_id: int):
    if item_id < 1:
        return missing()
    return await provider(f'/matches/{item_id}', ttl=60, shape=match, request=request)


@router.get('/team/{item_id}')
async def team(request: Request, item_id: int):
    if item_id < 1:
        return missing()
    return await provider(f'/teams/{item_id}', ttl=3600, shape=team_of, request=request)
