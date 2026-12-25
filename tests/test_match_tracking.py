import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

temp = tempfile.TemporaryDirectory(dir=Path(__file__).parent)
os.environ['DATABASE_URL'] = ''
os.environ['APP_DATABASE_PATH'] = str(Path(temp.name) / 'test.sqlite3')
from cryptography.fernet import Fernet
os.environ['MATCH_TRACKING_KEY'] = Fernet.generate_key().decode()
import account_store as store
from account_store import init_database, connection, db_cursor, create_user, create_session, link_steam_account
from match_tracking import init_tracking, connect_tracking, tracking_status, disconnect_tracking, cipher, summarize_matches
from match_worker import enqueue, poll_tracking, process_one, validate_demo_url
from match_analysis import analyze
from fastapi import FastAPI
from fastapi.testclient import TestClient
from match_routes import router

CODE = 'CSGO-GADqf-jjyJ8-cSP2r-smZRo-TO2xK'
NEXT = 'CSGO-aaaaa-bbbbb-ccccc-ddddd-eeeee'
AUTH = 'ABCD-ABCDE-ABCD'


class TrackingTests(unittest.TestCase):
    def test_summary_weighted_missing_and_limit(self):
        def match(**result):
            return {"status": "complete", "result": result}
        rows = [match(kills=10,deaths=5,headshots=8,damage=1000,rounds=10),
                match(kills=30,deaths=15,headshots=12,damage=3000,rounds=20)]
        summary = summarize_matches(rows)
        self.assertEqual(summary['hs_percent'], 50)
        self.assertEqual(summary['kd'], 2)
        self.assertEqual(summary['adr'], 133.33)
        self.assertEqual(summarize_matches(rows * 8)['count'], 10)
        self.assertIsNone(summarize_matches([match(kills=0,deaths=0,rounds=0)])['adr'])
        self.assertEqual(summarize_matches(rows + [match(rounds=20)])['adr'], 133.33)
        self.assertEqual(summarize_matches([{'status':'retry','result':None}])['count'], 0)

    @classmethod
    def setUpClass(cls):
        db = cls.enterClassContext(tempfile.TemporaryDirectory())
        cls.enterClassContext(patch.object(store, 'DB_PATH', Path(db) / 'tracking.sqlite3'))
        init_database(); init_tracking()
        cls.a = create_user('test_one', 'long_password_123')['user_id']
        cls.b = create_user('test_two', 'long_password_123')['user_id']
        link_steam_account(cls.a, '76561199158267709', 'CLONE', '')
        link_steam_account(cls.b, '76561198265366770', 'Fixture', '')
        cls.app = FastAPI();cls.app.include_router(router)

    def setUp(self):
        with connection() as conn, db_cursor(conn) as cur:
            cur.execute('DELETE FROM cs2_matches');cur.execute('DELETE FROM cs2_tracking')

    def test_encrypt_isolate_and_dedupe(self):
        connect_tracking(self.a, '76561199158267709', AUTH, CODE)
        connect_tracking(self.a, '76561199158267709', AUTH, CODE)
        state=tracking_status(self.a,'76561199158267709')
        self.assertEqual(len(state['matches']),1)
        self.assertEqual(tracking_status(self.b,'76561198265366770')['matches'],[])
        with connection() as conn, db_cursor(conn) as cur:
            cur.execute('SELECT auth_cipher FROM cs2_tracking'); encrypted=cur.fetchone()['auth_cipher']
        self.assertNotIn(AUTH,encrypted);self.assertEqual(cipher().decrypt(encrypted.encode()).decode(),AUTH)
        self.assertNotIn('auth_cipher',str(state))

    def test_api_requires_login_and_linked_account(self):
        client=TestClient(self.app)
        self.assertEqual(client.get('/api/cs2/tracking').status_code,401)
        client.cookies.set('cs2coach_session',create_session(self.a))
        self.assertEqual(client.post('/api/cs2/tracking',json={'auth_code':AUTH,'share_code':'bad'}).status_code,400)
        self.assertEqual(client.post('/api/cs2/tracking',json={'auth_code':AUTH,'share_code':CODE}).status_code,200)
        self.assertEqual(client.delete('/api/cs2/tracking').status_code,200)
        self.assertIsNone(client.get('/api/cs2/tracking').json()['tracking'])

    def test_cursor_and_queue_advance_atomically(self):
        import httpx
        connect_tracking(self.a,'76561199158267709',AUTH,CODE)
        responses=[httpx.Response(200,json={'result':{'nextcode':NEXT}},request=httpx.Request('GET','https://example.com')),httpx.Response(202)]
        with patch('match_worker.httpx.get',side_effect=responses),patch.dict(os.environ,{'STEAM_API_KEY':'test'}):poll_tracking()
        state=tracking_status(self.a,'76561199158267709')
        self.assertEqual(len(state['matches']),2);self.assertEqual(state['tracking']['status'],'active')

    def test_failure_does_not_drop_job(self):
        connect_tracking(self.a,'76561199158267709',AUTH,CODE)
        with patch('match_worker.resolve_demo',side_effect=RuntimeError('secret must not leak')):self.assertTrue(process_one())
        item=tracking_status(self.a,'76561199158267709')['matches'][0]
        self.assertEqual(item['status'],'retry');self.assertNotIn('secret',item['error'])

    def test_one_player_does_not_hold_up_the_others(self):
        import httpx
        codes=[CODE[:-1]+c for c in 'ABCDEFGH']
        connect_tracking(self.a,'76561199158267709',AUTH,CODE)
        with connection() as conn, db_cursor(conn) as cur:
            for code in codes:enqueue(cur,self.a,'76561199158267709',code)
        connect_tracking(self.b,'76561198265366770',AUTH,NEXT)
        with connection() as conn, db_cursor(conn) as cur:cur.execute('UPDATE cs2_matches SET created_at=created_at+100 WHERE user_id=?',(self.b,))
        seen=[]
        with patch('match_worker.resolve_demo',side_effect=lambda code:seen.append(code) or 1/0):
            for _ in range(2):process_one()
        self.assertIn(NEXT,seen)
        # A demo that Valve no longer keeps is not asked for again.
        gone=httpx.HTTPStatusError('',request=httpx.Request('GET','https://example.com'),response=httpx.Response(404))
        failed=lambda:[m['status'] for m in tracking_status(self.a,'76561199158267709')['matches']].count('failed')
        with patch('match_worker.resolve_demo',return_value='x'),patch('match_worker.download_demo',side_effect=gone):
            process_one();self.assertEqual(failed(),0)  # It may only be late.
            with connection() as conn, db_cursor(conn) as cur:cur.execute("UPDATE cs2_matches SET retry_at=0,attempts=1 WHERE user_id=?",(self.a,))
            process_one();self.assertEqual(failed(),1)
        # Connecting again leaves one waiting match, and the history stops when enough are waiting.
        connect_tracking(self.a,'76561199158267709',AUTH,CODE)
        self.assertEqual(len(tracking_status(self.a,'76561199158267709')['matches']),1)
        with patch('match_worker.WAITING',1),patch('match_worker.httpx.get',side_effect=AssertionError),patch.dict(os.environ,{'STEAM_API_KEY':'test'}):poll_tracking()
        self.assertEqual(tracking_status(self.a,'76561199158267709')['tracking']['status'],'active')

    def test_an_answer_for_an_earlier_job_is_dropped(self):
        connect_tracking(self.a,'76561199158267709',AUTH,CODE)
        def again(code):
            connect_tracking(self.a,'76561199158267709',AUTH,CODE)
            raise ValueError
        with patch('match_worker.resolve_demo',side_effect=again):process_one()
        self.assertEqual(tracking_status(self.a,'76561199158267709')['matches'][0]['status'],'queued')

    def test_typing_mistakes_do_not_use_up_the_tries(self):
        from security import forget_counts
        forget_counts();client=TestClient(self.app);client.cookies.set('cs2coach_session',create_session(self.a))
        send=lambda code:client.post('/api/cs2/tracking',json={'auth_code':AUTH,'share_code':code}).status_code
        self.assertEqual([send('bad') for _ in range(12)]+[send(CODE) for _ in range(11)],[400]*12+[200]*10+[429])
        forget_counts()

    def test_helper_programs_get_no_other_keys(self):
        from match_worker import only
        with patch.dict(os.environ,{'DATABASE_URL':'x','STEAM_API_KEY':'x','STEAM_WORKER_REFRESH_TOKEN':'x'}):
            self.assertFalse({'DATABASE_URL','STEAM_API_KEY','MATCH_TRACKING_KEY','STEAM_WORKER_REFRESH_TOKEN'}&set(only()))
            self.assertIn('STEAM_WORKER_REFRESH_TOKEN',only('STEAM_WORKER_REFRESH_TOKEN'))

    def test_reject_non_valve_downloads(self):
        for url in ['http://127.0.0.1/x.dem.bz2','https://replay1.valve.net.evil.com/x.dem.bz2','https://replay1.valve.net:3000/x.dem.bz2']:
            with self.assertRaises(ValueError):validate_demo_url(url)
        self.assertEqual(validate_demo_url('http://replay1.valve.net/730/x.dem.bz2'),'http://replay1.valve.net/730/x.dem.bz2')

    def test_real_demo_and_wrong_player(self):
        fixture=Path(__file__).with_name('fixture.dem')
        if not fixture.exists():self.skipTest('Set up upstream fixture.dem to run parser integration test')
        result=analyze(str(fixture),'76561198265366770')
        self.assertEqual(result['kills'],11);self.assertEqual(result['deaths'],4)
        self.assertEqual(result['hs_percent'],72.73);self.assertEqual(result['adr'],116.3)
        with self.assertRaises(ValueError):analyze(str(fixture),'76561199158267709')


if __name__=='__main__':unittest.main()
