import asyncio
import os
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch
import httpx
import esports_routes as er
import security
from types import SimpleNamespace

class ProviderTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        er._cache.clear(); er._calls.clear(); er._cooldown=0
        self.env=patch.dict(os.environ,{'PANDASCORE_TOKEN':'test-secret-token'})
        self.env.start()
    async def asyncTearDown(self): self.env.stop()
    async def test_missing_token_makes_no_request(self):
        with patch.dict(os.environ,{'PANDASCORE_TOKEN':''}):
            self.assertEqual((await er.matches('running'))['status'],'setup')
    async def test_auth_cache_and_stale(self):
        calls=[]
        async def send(client,url,**kw):
            calls.append(kw)
            return httpx.Response(200,json=[{'id':1,'name':'Fixture'}])
        with patch.object(httpx.AsyncClient,'get',send):
            first=await er.provider('/csgo/matches/running')
            self.assertEqual(await er.provider('/csgo/matches/running'),first)
        self.assertEqual(len(calls),1)
        self.assertEqual(calls[0]['headers']['Authorization'],'Bearer test-secret-token')
        self.assertNotIn('token',calls[0]['params'])
        self.assertNotIn('test-secret-token',str(first))
        er._cache[('/csgo/matches/running',1)]['expires']=0
        async def fail(*a,**kw): return httpx.Response(503,text='private upstream message')
        with patch.object(httpx.AsyncClient,'get',fail):
            stale=await er.provider('/csgo/matches/running')
        self.assertTrue(stale['stale']);self.assertEqual(stale['updated_at'],first['updated_at'])
        self.assertNotIn('private upstream',str(stale))
    async def test_plan_and_global_rate_limit(self):
        async def forbidden(*a,**kw):return httpx.Response(403)
        with patch.object(httpx.AsyncClient,'get',forbidden):
            self.assertEqual((await er.provider('/csgo/matches/1/games'))['status'],'plan')
        async def limit(*a,**kw):return httpx.Response(429)
        with patch.object(httpx.AsyncClient,'get',limit):
            self.assertEqual((await er.provider('/csgo/matches/past'))['status'],'limit')
        with patch.object(httpx.AsyncClient,'get',side_effect=AssertionError('Must back off')):
            self.assertEqual((await er.provider('/csgo/matches/upcoming'))['status'],'limit')
    async def test_same_question_at_the_same_time_asks_once(self):
        calls=[]
        async def send(client,url,**kw):
            calls.append(url);await asyncio.sleep(.02)
            return httpx.Response(200,json=[])
        with patch.object(httpx.AsyncClient,'get',send):
            await asyncio.gather(*(er.matches('running') for _ in range(8)))
        self.assertEqual(len(calls),1);self.assertEqual(er._flights,{})
    async def test_hourly_budget(self):
        er._calls.extend([er.time.time()]*er.HOURLY)
        with patch.object(httpx.AsyncClient,'get',side_effect=AssertionError('Over budget')):
            self.assertEqual((await er.matches('past'))['status'],'limit')
    async def test_one_visitor_cannot_use_up_the_hour(self):
        security.forget_counts();self.addCleanup(security.forget_counts);calls=[]
        async def send(client,url,**kw):
            calls.append(url);return httpx.Response(200,json=[] if 'matches' in url else {'id':1,'name':'x'})
        ask=lambda host:SimpleNamespace(headers={},client=(host,1))
        with patch.object(httpx.AsyncClient,'get',send),patch.multiple(er,PER_VISITOR=3,CHOSEN=5):
            self.assertEqual([(await er.team(ask('a'),i))['status'] for i in range(1,6)],['ok']*3+['limit']*2)
            self.assertEqual((await er.team(ask('a'),1))['status'],'ok')  # Kept answers cost nothing.
            self.assertEqual([(await er.team(ask('b'),i))['status'] for i in range(10,13)],['ok']*2+['limit'])
            self.assertEqual((await er.matches('running'))['status'],'ok')  # The list has its own share.
    async def test_events_join_their_stages(self):
        def stage(item,name,tier,begin,end):return {'id':item,'name':name,'begin_at':begin,'end_at':end,'has_bracket':name=='Playoffs','tier':tier,'prizepool':'1250000 United States Dollar' if name=='Playoffs' else None,'serie_id':9,'league':{'name':'PGL'},'serie':{'full_name':'Major 2026','begin_at':None,'end_at':None,'winner_id':124530},'teams':[{'id':124530,'name':'Furia Esports'}],'matches':[{'status':'finished'}]}
        now=datetime.now(timezone.utc);day=lambda n:(now-timedelta(days=n)).strftime('%Y-%m-%dT10:00:00Z')
        async def send(client,url,**kw):
            page=kw['params']['page']
            rows=[stage(1,'Stage 1','b',day(20),day(15)),stage(2,'Playoffs','s',day(5),day(2)),{**stage(3,'Old','a',day(200),day(190)),'serie_id':10}] if url.endswith('/past') and page==1 else []
            return httpx.Response(200,json=rows)
        with patch.object(httpx.AsyncClient,'get',send):
            answer=await er.events()
        self.assertEqual(len(answer['data']),1);event=answer['data'][0]
        self.assertEqual([s['name'] for s in event['stages']],['Stage 1','Playoffs'])
        self.assertEqual((event['tier'],event['prize'],event['from'],event['to']),('s',{'amount':1250000,'currency':'USD'},day(20),day(2)))
        self.assertEqual(event['winner']['name'],'FURIA')

class ShapeTests(unittest.TestCase):
    def test_match_keeps_only_what_the_page_shows(self):
        row={'id':5,'status':'finished','begin_at':'2026-12-11T10:00:00Z','number_of_games':3,'name':'Quarterfinal 1: FURIA vs TS','winner_id':124530,'tournament_id':8,
            'opponents':[{'opponent':{'id':124530,'name':'x'}},{'opponent':{'id':1,'name':'Other','image_url':'https://cdn-api.pandascore.co/images/team/image/1/a.png'}}],
            'results':[{'team_id':1,'score':1},{'team_id':124530,'score':2}],'games':[{'position':2,'status':'finished','length':2700,'winner':{'id':124530}},{'position':1,'status':'finished','length':3180,'winner':{'id':1}},{'position':3,'status':'not_played'}],
            'streams_list':[{'raw_url':'https://evil.example/x','official':True,'main':True},{'raw_url':'https://www.twitch.tv/pgl','main':True}],
            'previous_matches':[{'match_id':3,'type':'winner'}],'league':{'name':'PGL'},'serie':{'id':9,'full_name':'Major'},'tournament':{'name':'Playoffs','tier':'s'},'secret':'no'}
        m=er.match(row)
        self.assertEqual(m['score'],[2,1]);self.assertEqual(m['round'],'Quarterfinal 1');self.assertNotIn('secret',m)
        self.assertEqual(m['teams'][0],{'id':124530,'name':'FURIA','logo':'/static/team-logos/furia.png','badge':'furia','club':124530})
        self.assertEqual(m['teams'][1]['logo'],'https://cdn-api.pandascore.co/images/team/image/1/thumb_a.png')
        self.assertEqual(m['maps'],[{'winner':1,'minutes':53},{'winner':124530,'minutes':45}])
        self.assertEqual(m['stream'],'https://www.twitch.tv/pgl');self.assertEqual(m['from'],[{'id':3,'lost':False}])
    def test_empty_and_odd_rows(self):
        m=er.match({'id':1,'status':'not_started','opponents':None,'results':'x','games':[None]})
        self.assertEqual((m['teams'],m['score'],m['maps'],m['stream']),([None,None],None,[],None))
        self.assertIsNone(er.picture('https://evil.example/a.png'));self.assertIsNone(er.prize('Trophy'))
        self.assertEqual(er.prize('4.000.000 Kazakhstani Tenge'),{'amount':4000000,'currency':'KZT'})
        self.assertEqual(er.grouped(er.stages_of([{'id':1,'serie_id':None}])),[])
    def test_team_without_its_sponsor_name(self):
        self.assertEqual(er.club({'id':139563,'name':'THE ONE'})['club'],126944);self.assertIn(126944,er.CLUBS)
    def test_every_logo_file_exists(self):
        for team in er.CLUBS.values():
            path=er.club({'id':team['squad_id']})['logo']
            self.assertTrue((Path(er.__file__).parent/path.lstrip('/')).is_file(),path)

if __name__=='__main__':unittest.main()
