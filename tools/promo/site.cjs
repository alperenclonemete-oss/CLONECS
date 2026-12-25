// Serves the real pages for the home page videos: files from static/, public lists from the live
// site, and a made-up player for the pages that need an account. The home page labels that player as a sample.
const fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname, '../../static'), clips = path.resolve(__dirname, '../../clips');
const ORIGIN = 'http://localhost:8776', LIVE = 'https://vantap.app';

let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const between = (a, b, d = 0) => +(a + rnd() * (b - a)).toFixed(d);
const pool = ['mirage', 'inferno', 'dust2', 'mirage', 'ancient', 'inferno', 'nuke', 'mirage', 'anubis', 'dust2'];
const results = '110110111011010110111001101010'; // newest first
const faceit = [...results].map((won, i) => {
  const w = won === '1', map = pool[(i * 7 + 3) % pool.length], rounds = between(19, 24), lift = (30 - i) / 30;
  const kills = Math.round(rounds * (.62 + lift * .14 + (w ? .1 : -.05) + rnd() * .16)), deaths = Math.round(rounds * (.72 - (w ? .1 : 0) + rnd() * .1));
  return {id: 'sample-' + i, w, map, rounds, kills, deaths, assists: between(2, 8), hs: between(41, 58), adr: +(68 + lift * 12 + (w ? 7 : -3) + rnd() * 12).toFixed(1), at: Math.floor(Date.now() / 1000) - 7200 - i * 61000};
});
const player = {nickname: 'vantap', elo: 1845, skill_level: 9, country: 'tr', player_id: 'p'};
const matches = faceit.map(m => ({match_id: m.id, map: 'de_' + m.map, won: m.w, finished_at: m.at, results: {winner: m.w ? 'a' : 'b', score: m.w ? {a: 13, b: m.rounds - 13} : {a: m.rounds - 13, b: 13}}, teams: {a: {team_id: 'a', players: [{player_id: 'p'}]}, b: {team_id: 'b', players: []}}}));
const matchStats = faceit.map(m => ({match_id: m.id, stats: {ADR: String(m.adr), 'K/D Ratio': (m.kills / m.deaths).toFixed(2), 'Headshots %': String(m.hs), Kills: String(m.kills), Deaths: String(m.deaths), Assists: String(m.assists), 'K/R Ratio': (m.kills / m.rounds).toFixed(2), Rounds: String(m.rounds)}}));

const demo = (map, k, d, a, adr, hs, rounds, days, m) => ({status: 'complete', result: {map: 'de_' + map, mode: 'Premier', kills: k, deaths: d, assists: a, adr, kd: +(k / d).toFixed(2), hs_percent: hs, headshots: Math.round(k * hs / 100), rounds, damage: Math.round(adr * rounds), finished_at: Math.floor(Date.now() / 1000) - days * 86400,
  mistakes: {status: 'available', eligible_deaths: m[0], traded_deaths: m[1], traded_death_percent: +(m[1] / m[0] * 100).toFixed(0), flashes_thrown: m[2], flashes_without_enemy_blind: m[3], team_blind_seconds: m[4]}}});
const steam = {configured: true, tracking: {status: 'active'}, summary: {count: 7, kd: 1.16, hs_percent: 48, adr: 83.4, rounds: 154}, matches: [
  demo('mirage', 22, 15, 6, 94.1, 50, 22, 1, [14, 5, 13, 6, 3.4]), demo('inferno', 17, 16, 5, 79.6, 47, 23, 2, [15, 6, 11, 5, 5.1]), demo('dust2', 19, 14, 3, 88.2, 53, 20, 3, [13, 4, 9, 5, 1.8]),
  demo('mirage', 14, 17, 7, 71.3, 43, 24, 5, [16, 5, 14, 8, 6.2]), demo('ancient', 20, 16, 4, 86.7, 45, 21, 6, [15, 7, 12, 4, 2.7]), demo('nuke', 16, 15, 6, 80.9, 50, 22, 8, [14, 6, 10, 5, 3.9]), demo('inferno', 18, 17, 5, 83.0, 44, 22, 9, [16, 6, 11, 6, 4.4])]};
const steamProfile = {steam: {persona_name: 'vantap'}, cs2: {playtime_minutes: 94320, recent_playtime_minutes: 1965, stats: []}, source: 'Steam Web API', privacy_note: ''};

const topic = (key, you, lobby, place) => ({key, you, lobby, place, places: [2, -3, 1, 0, -1, 3, -2, 1, -1, 0].map(n => Math.max(1, Math.min(10, Math.round(place + n))))});
const training = {source: 'faceit', matches: 30, compared: 10, maps: [{map: 'inferno', played: 7, won: 2}, {map: 'mirage', played: 9, won: 5}],
  topics: [topic('flash', 2.4, 5.1, 8.1), topic('entry', 34, 51, 6.9), topic('survive', .74, .69, 6.2), topic('utility', 38, 41, 5.6), topic('hs', 49, 46, 4.7), topic('adr', 84.2, 77.6, 3.8)]};

const week = {source: 'faceit', weeks: [], this: {matches: 12, won: 7, adr: 84.2, kd: 1.12, hs: 49}, last: {matches: 10}, changes: {adr: 6.4, kd: .09, hs: -2},
  maps: [{map: 'inferno', matches: 5, won: 2, adr: 78}, {map: 'mirage', matches: 4, won: 3, adr: 91}, {map: 'dust2', matches: 3, won: 2, adr: 86}], best: {map: 'mirage', adr: 104.6, kills: 27, deaths: 14}};
const account = {authenticated: true, account_id: 'promo', username: 'vantap', faceit_nickname: 'vantap', steam_id: '1', steam_persona_name: 'vantap'};
const own = {'/api/account': account, '/api/player': player, '/api/player/p/matches': {items: matches}, '/api/player/p/match-stats': {items: matchStats}, '/api/player/p/stats': {lifetime: {}},
  '/api/coach-report': {recommendations: [], confidence_note: ''}, '/api/training': training, '/api/training/week': week, '/api/training/calendar': {calendar: null}, '/api/steam/profile': steamProfile, '/api/cs2/tracking': steam, '/api/account/favorites': {items: []}};
const seen = new Map();

// The provider keeps a few matches with no date or a date long gone. They would open the film.
function tidy(at, text) {
  const list = /matches\/(upcoming|past)$/.exec(at)?.[1]; if (!list) return text;
  const body = JSON.parse(text); if (!Array.isArray(body.data)) return text;
  body.data = body.data.filter(m => m.scheduled_at && (list === 'past' || Date.parse(m.scheduled_at) > Date.now()));
  return JSON.stringify(body);
}

async function serve(context, extra = {}) {
  await context.route('**/*', async route => {
    const url = new URL(route.request().url()), at = url.pathname;
    if (url.origin !== ORIGIN) return url.hostname === 'cdn-api.pandascore.co' ? route.continue() : route.abort();
    if (extra[at]) return route.fulfill({contentType: 'text/html', body: extra[at]});
    if (own[at]) return route.fulfill({json: own[at]});
    // The live site may still serve the previous line-ups, so these two come from this checkout.
    if (at === '/api/rankings') return route.fulfill({path: path.join(root, 'pro-teams.json')});
    if (at === '/api/pro-configs') return route.fulfill({json: {items: JSON.parse(fs.readFileSync(path.join(root, 'pro_players.json'), 'utf8')).players}});
    if (at.startsWith('/api/')) {
      const key = at + url.search;
      if (!seen.has(key)) seen.set(key, fetch(LIVE + key).then(async r => ({status: r.status, contentType: 'application/json', body: tidy(at, await r.text())})));
      return route.fulfill(await seen.get(key));
    }
    const base = at.startsWith('/clips/') ? clips : root, file = path.resolve(base, at === '/' ? 'index.html' : at.replace(/^\/(static|clips)\//, ''));
    if (!file.startsWith(base + path.sep) || !fs.existsSync(file)) return route.fulfill({status: 404});
    if (!file.endsWith('.mp4')) return route.fulfill({path: file});
    // Video needs byte ranges, otherwise the recorder cannot step through it.
    const body = fs.readFileSync(file), m = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range || '');
    const from = m ? +m[1] : 0, to = m && m[2] ? +m[2] : body.length - 1;
    return route.fulfill({status: m ? 206 : 200, contentType: 'video/mp4', body: body.subarray(from, to + 1), headers: {'accept-ranges': 'bytes', ...(m ? {'content-range': `bytes ${from}-${to}/${body.length}`} : {})}});
  });
}

// Runs in the page before its own scripts: chosen language, and five days of training behind the player.
const prepare = lang => {
  if (localStorage.getItem('promo')) return;
  const days = {};
  for (let i = 1; i < 6; i++) { const d = new Date(); d.setDate(d.getDate() - i); days[d.toLocaleDateString('sv-SE')] = {done: i === 3 ? {} : {a: 10 + i * 6}, results: {'vt-strafe': 15, 'vt-reflex': 38, 'vt-prefire': 2, 'vt-combat': 6, self: 6, call: 4}}; }
  localStorage.setItem('clone-practice-v3:promo', JSON.stringify({minutes: 45, map: 'inferno', days, throws: {}}));
  localStorage.setItem('vantap-map:promo', 'added'); localStorage.setItem('clone-language', lang); localStorage.setItem('promo', '1');
};
module.exports = {serve, prepare, ORIGIN};
