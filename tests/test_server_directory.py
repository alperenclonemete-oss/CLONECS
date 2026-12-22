import json
from pathlib import Path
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
            return httpx.Response(200,json=[dict(Game="cs2",Address="1.1.1.1:27015",Mode="retake",MapName="de_mirage",Region="eu-de",NumPlayersLive=2,MaxPlayers=10)])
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
            return httpx.Response(200,json=[dict(Game="cs2",Address="1.1.1.1:27015",Mode="retake",MapName="de_mirage",Region="eu-de",NumPlayersLive=2,MaxPlayers=10)])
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
            return httpx.Response(200,json=[dict(Game="cs2",Address="1.1.1.1:27015",Mode="retake",MapName="de_mirage",Region="eu-de",NumPlayersLive=2,MaxPlayers=10)])
        cache={"pracc":{"stale":True,"error":"timeout","checkedAt":time.time()-21}}
        client=httpx.AsyncClient(transport=httpx.MockTransport(respond))
        with patch.object(s,"_cache",cache), patch.object(s,"_checked",time.monotonic()), patch.object(s.httpx,"AsyncClient",return_value=client):
            result=await s.server_directory("pracc")
            await s.server_directory("pracc")
            self.assertEqual(called,["pracc.com"])
            self.assertEqual(len(result["servers"]),1)
            self.assertNotIn("error",cache["pracc"])

    async def test_failure_drops_the_provider(self):
        row = dict(stale=False, address="1.1.1.1:27015", provider="warmup", mode="MultiCFG", map="de_nuke", city="Warsaw", country="PO", players=3, capacity=24)
        cache = {"warmup": {"servers": [row, dict(row, stale=True)], "updatedAt": time.time(), "stale": False}}
        async def fail(request): return httpx.Response(503)
        with patch.object(s, "_cache", cache), patch.object(s, "_checked", time.monotonic()):
            self.assertEqual(len((await s.server_directory())["servers"]), 1)
            async with httpx.AsyncClient(transport=httpx.MockTransport(fail)) as c:
                await s.refresh(c, "warmup")
            result = await s.server_directory()
            self.assertEqual(result["servers"], [])
            self.assertEqual(result["providers"][0]["status"], "unavailable")

    def test_listing_uses_one_name_per_mode_map_and_place(self):
        def row(mode, game_map, city="Istanbul", country="tr", players=1):
            found = s.listing(dict(address="1.1.1.1:27015", provider="p", mode=mode, map=game_map, city=city, country=country, players=players, capacity=9))
            return found and (found["group"], found["style"], found["map"], found["city"], found["country"])
        self.assertEqual(row("MULTICFGDM", "de_dust2_fps", "San Paulo", "br"), ("dm", "MultiCFG", "dust2", "Sao Paulo", "BR"))
        self.assertEqual(row("dm · single_all_weapons", "de_mirage", "eu-de", ""), ("dm", "", "mirage", "", "DE"))
        self.assertEqual(row("Duels", "duels_mirage_1x1", "HongKong", "cn"), ("duel", "", "mirage", "Hong Kong", "HK"))
        for mode, game_map in (("SURF", "surf_utopia"), ("KZ", "de_mirage"), ("Deathmatch", "aim_map"), ("", "de_mirage")):
            self.assertIsNone(row(mode, game_map))
        self.assertIsNone(row("Retake", "de_mirage", players=None))

    def test_every_known_city_has_a_position(self):
        places = (Path(s.__file__).parent / "static/server-places.js").read_text(encoding="utf-8")
        snapshot = json.loads((Path(s.__file__).parent / "static/server-directory-snapshot.json").read_text(encoding="utf-8"))
        for provider in snapshot.values():
            for row in filter(None, map(s.listing, provider["servers"])):
                name = f"{row['city']},{row['country']}," if row["city"] else f"{row['country']}:'"
                self.assertIn(name, places)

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
            self.assertEqual((row["players"], row["capacity"], row["map"], row["group"]), (5,10,"cache","retake"))

    async def test_failed_steam_lookup_clears_old_numbers(self):
        async def respond(req):
            return httpx.Response(403)
        entry = dict(updatedAt=time.time(), servers=[dict(stale=False, map="de_nuke", players=1, capacity=12, bots=5)])
        with patch.dict(s.os.environ, STEAM_API_KEY="test"), patch.object(s,"_cache",{"cybershoke":entry}), \
                patch.object(s, "_checked", time.monotonic()):
            async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as c:
                await s.refresh(c, "cybershoke")
            self.assertEqual((await s.server_directory())["servers"], [])

if __name__=='__main__':unittest.main()