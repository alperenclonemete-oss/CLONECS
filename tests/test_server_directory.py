import unittest, asyncio, time
from unittest.mock import patch
import httpx
import server_routes as s
class DirectoryTests(unittest.IsolatedAsyncioTestCase):
    def test_addresses(self):
        for value in ['127.0.0.1:27015','10.0.0.1:2','1.1.1.1:65536','1.1.1.1:0','1.1.1.1:27015;quit','x:27015']:
            self.assertIsNone(s.address(value))
        self.assertEqual(s.address('1.1.1.1:27015'),'1.1.1.1:27015')
    def test_cs2_only(self):
        row=dict(id_games=2,ip='1.1.1.1',port=27015,mode='DM',num=1,location='test',players=3,maxplayers=12)
        data={'data':{'modules':{'servers_locations':{'data':[]},'servers':{'data':{'servers':{'1':{'DM':{'':[dict(row,id_games=1)]}},'2':{'DM':{'':[row,dict(row,id_games=1,port=27016)]}}}}}}}}
        self.assertEqual(len(s.normalize('cybershoke',data)),1)
    def test_new_providers(self):
        row=dict(Game='cs2',Address='1.1.1.1:27015',Mode='dm;single_all_weapons',MapName='de_dust2',NumPlayersLive=3,MaxPlayers=10)
        self.assertEqual(len(s.normalize('pracc',[row,dict(row,Game='csgo',Address='1.1.1.1:27016')])),1)
        xp=dict(IP='1.1.1.1',Port=27015,CurrentMap='de_mirage',GameModeID=7,Online=2,TotalSlots=10)
        rows=s.normalize('xplay',{'serversList':[xp,xp,dict(xp,IP='127.0.0.1')]})
        self.assertEqual(len(rows),1);self.assertEqual(rows[0]['mode'],'Retake')
    def test_slots(self):
        for users, bots in [(25,0), (1,4)]:
            live = dict(server_current_users=users, server_current_bots=bots, server_total_shown_slots=24,
                        server_pro_slots=25, server_legend_slots=26, freshness="fresh")
            row, = s.normalize("warmup", {"ok":True,"cards":[dict(ip="1.1.1.1:27015",live=live)]})
            self.assertEqual((row["players"],row["capacity"],row["bots"],row["legendSlots"]), (users,24,bots,26))
        for bad in (False, -1, 1.5, None, "x"):
            self.assertIsNone(s.number(bad))

    async def test_partial_outage(self):
        async def respond(req):
            if req.url.host == "cybershoke.net": return httpx.Response(403)
            if req.url.host == "xplay.gg": raise httpx.ReadTimeout("timeout")
            if req.url.host == "warmupserver.net": return httpx.Response(200,json=[])
            return httpx.Response(200,json=[dict(Game="cs2",Address="1.1.1.1:27015")])
        with patch.object(s,"_cache",{}), patch.object(s,"_checked",0):
            async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as c:
                await asyncio.gather(*(s.refresh(c,k) for k in s.PROVIDERS))
            s._checked=time.monotonic()
            result=await s.server_directory("xplay")
            self.assertEqual(len(result["servers"]),1)
            self.assertIn("403",s._cache["cybershoke"]["error"])
            self.assertIn("zamanında",s._cache["xplay"]["error"])
            self.assertTrue(s._cache["warmup"]["stale"])
            with self.assertRaises(s.HTTPException): await s.server_directory("unknown")

    async def test_refresh_all_respects_recent_checks(self):
        async def respond(request):
            self.assertEqual(request.url.host, "pracc.com")
            return httpx.Response(200,json=[dict(Game="cs2",Address="1.1.1.1:27015")])
        cache={key: {"checkedAt":time.time()} for key in s.PROVIDERS}
        cache["pracc"]["checkedAt"] -= 21
        client=httpx.AsyncClient(transport=httpx.MockTransport(respond))
        with patch.object(s,"_cache",cache), patch.object(s,"_checked",time.monotonic()), patch.object(s.httpx,"AsyncClient",return_value=client):
            result=await s.server_directory("all")
            self.assertEqual(len(result["servers"]),1)
            await s.server_directory("all")

    async def test_targeted_retry(self):
        called=[]
        async def respond(request):
            called.append(request.url.host)
            return httpx.Response(200,json=[dict(Game="cs2",Address="1.1.1.1:27015")])
        cache={"pracc":{"stale":True,"error":"timeout","checkedAt":time.time()-21}}
        client=httpx.AsyncClient(transport=httpx.MockTransport(respond))
        with patch.object(s,"_cache",cache), patch.object(s,"_checked",time.monotonic()), patch.object(s.httpx,"AsyncClient",return_value=client):
            result=await s.server_directory("pracc")
            await s.server_directory("pracc")
            self.assertEqual(called,["pracc.com"])
            self.assertEqual(len(result["servers"]),1)
            self.assertNotIn("error",cache["pracc"])

    async def test_failure_retains_then_expires(self):
        s._cache={'warmup':{'servers':[{'stale':False,'address':'1.1.1.1:27015'}],'updatedAt':time.time(),'stale':False}}
        async def fail(request): return httpx.Response(503)
        async with httpx.AsyncClient(transport=httpx.MockTransport(fail)) as c:
            await s.refresh(c,'warmup')
        self.assertTrue(s._cache['warmup']['stale'])
        s._checked=time.monotonic()
        result=await s.server_directory()
        self.assertTrue(result['servers'][0]['stale'])
        s._cache['warmup']['updatedAt']=time.time()-86401
        self.assertEqual((await s.server_directory())['servers'][0]['map'],'')
        s._cache['warmup']['updatedAt']=time.time()-30*86400-1
        self.assertEqual((await s.server_directory())['servers'],[])
    def test_actual_slots_and_submodes(self):
        self.assertEqual(s.steam_capacity("DM #12 (20 SLOTS)", 64), 20)
        self.assertIsNone(s.steam_capacity("DM #12", 64))
        self.assertEqual(s.steam_capacity("DM #12", 19), 19)
        self.assertEqual(s.steam_mode("CS2 CUSTOM MATCHES [KZ]"), "Custom Matches")
        self.assertEqual(s.steam_mode("CS2 PISTOLDM | FFA"), "Pistol DM")

    async def test_steam_requires_provider_game_endpoint_and_cs2(self):
        rows = [dict(addr="1.1.1.1:27020", gameport=27015, appid=730, name="XPLAY.GG | Retake #1",
                     players=5, max_players=10, bots=1, map="de_cache", password=False)]
        for fields in (dict(gameport=27016), dict(appid=440), dict(password=True),
                       dict(name="Other"), dict(addr="10.0.0.1:27020"), dict(gameport=None)):
            rows.append({**rows[0], **fields})
        async def respond(req):
            if req.url.host == "xplay.gg":
                self.assertNotIn("x-webapi-key", req.headers)
                return httpx.Response(403)
            self.assertEqual(req.url.host, "api.steampowered.com")
            self.assertNotIn("private_key", str(req.url))
            self.assertEqual(req.headers["x-webapi-key"], "private_key")
            self.assertEqual(req.url.params["filter"], r"\appid\730\name_match\*xplay.gg*")
            return httpx.Response(200, json={"response": {"servers": rows}})
        entry = {"city":"Istanbul", "country":"tr", "mode":"Surf"}
        with patch.dict(s.os.environ, STEAM_API_KEY="private_key"), patch.object(s, "_cache", {}), \
                patch.dict(s._catalog, xplay={"1.1.1.1:27015":entry}), patch.object(s, "_checked", time.monotonic()):
            async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as c:
                await s.refresh(c, "xplay")
            result = await s.server_directory()
            self.assertNotIn("private_key", str(result))
            provider = next(p for p in result["providers"] if p["id"]=="xplay")
            self.assertEqual(provider["source"], "steam")
            self.assertIn("403", provider["directError"])
            row, = result["servers"]
            self.assertEqual((row["players"], row["capacity"], row["map"], row["mode"]), (5,10,"de_cache","Retake"))

    async def test_failed_steam_lookup_clears_old_numbers(self):
        async def respond(req):
            return httpx.Response(403)
        entry = dict(updatedAt=time.time(), servers=[dict(stale=False, map="de_nuke", players=1, capacity=12, bots=5)])
        with patch.dict(s.os.environ, STEAM_API_KEY="test"), patch.object(s,"_cache",{"cybershoke":entry}), \
                patch.object(s, "_checked", time.monotonic()):
            async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as c:
                await s.refresh(c, "cybershoke")
            row, = (await s.server_directory())["servers"]
            self.assertTrue(row["stale"])
            self.assertEqual((row["players"],row["capacity"],row["bots"],row["map"]), (None,None,None,""))

if __name__=='__main__':unittest.main()