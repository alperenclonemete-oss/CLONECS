import json
import os
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

os.environ['DATABASE_URL'] = ''
import account_store as store
from account_store import connection, db_cursor, create_user, init_database, link_steam_account
from match_tracking import init_tracking
import match_notices as notices
from steam_bot import Bridge

A, B, BOT = '76561199158267709', '76561198265366770', '76561198000000001'
CODE = 'CSGO-GADqf-jjyJ8-cSP2r-smZRo-TO2xK'
RESULT = {"map": "de_mirage", "kills": 21.0, "deaths": 14.0, "adr": 92.4, "hs_percent": 47.6,
          "mistakes": {"status": "available", "eligible_deaths": 14, "traded_deaths": 5}}


class NoticeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        folder = cls.enterClassContext(tempfile.TemporaryDirectory())
        cls.enterClassContext(patch.object(store, 'DB_PATH', Path(folder) / 'notices.sqlite3'))
        cls.enterClassContext(patch.dict(os.environ, {'STEAM_BOT_ID': BOT}))
        init_database(); init_tracking(); notices.init_notices()
        cls.a = create_user('notice_one', 'long_password_123')['user_id']
        cls.b = create_user('notice_two', 'long_password_123')['user_id']
        link_steam_account(cls.a, A, 'One', ''); link_steam_account(cls.b, B, 'Two', '')

    def setUp(self):
        with connection() as conn, db_cursor(conn) as cur:
            for table in ('match_notices', 'match_notice_settings', 'cs2_matches'):
                cur.execute('DELETE FROM ' + table)

    def match(self, user, steam, code=CODE, age=0, status='complete'):
        with connection() as conn, db_cursor(conn) as cur:
            cur.execute('INSERT INTO cs2_matches(user_id,share_code,steam_id,status,result_json,created_at) VALUES(?,?,?,?,?,?)',
                        (user, code, steam, status, json.dumps(RESULT) if status == 'complete' else None, int(time.time()) - age))

    def test_text(self):
        text = notices.message(RESULT, 'tr', True)
        self.assertEqual(text.split('\n'), ['Mirage maçın analiz edildi.', '21 kill, 14 ölüm, ADR 92, HS %48',
            '14 ölümünün 9 tanesi trade’lenmedi.', 'Detaylar: https://vantap.app/#/steam', 'Mesaj istemiyorsan DUR yaz.'])
        for lang in notices.TEXT:
            self.assertNotIn('{', notices.message(RESULT, lang, True))
        odd = notices.message({"map": "http://evil.example", "kills": None}, 'en')
        self.assertNotIn('evil', odd)

    def test_only_people_who_asked_and_are_friends(self):
        self.match(self.a, A); self.match(self.b, B)
        self.assertEqual(notices.claim(), [])
        notices.turn_on(self.a, A, 'tr')
        self.assertEqual(notices.allowed(), [A])
        self.assertEqual(notices.claim(), [])
        notices.set_friend(A, True)
        self.assertEqual([job['to'] for job in notices.claim()], [A])

    def test_sent_once_and_retried_three_times(self):
        notices.turn_on(self.a, A, 'tr'); notices.set_friend(A, True); self.match(self.a, A)
        self.assertEqual(len(notices.claim()), 1)
        self.assertEqual(notices.claim(), [])
        for expected in (1, 1, 0):
            notices.settle(self.a, CODE, False)
            with connection() as conn, db_cursor(conn) as cur:
                cur.execute('UPDATE match_notices SET retry_at=0')
            self.assertEqual(len(notices.claim()), expected)
        self.setUp()
        notices.turn_on(self.a, A, 'tr'); notices.set_friend(A, True); self.match(self.a, A)
        job = notices.claim()[0]; notices.settle(self.a, job['code'], True)
        with connection() as conn, db_cursor(conn) as cur:
            cur.execute('UPDATE match_notices SET retry_at=0')
        self.assertEqual(notices.claim(), [])

    def test_old_and_unfinished_matches_stay_silent(self):
        notices.turn_on(self.a, A, 'tr'); notices.set_friend(A, True)
        self.match(self.a, A, age=3600); self.match(self.a, A, CODE[:-1] + 'L', status='queued')
        self.assertEqual(notices.claim(), [])

    def test_stop_word_ends_it(self):
        for word in ('dur', 'DUR!', 'Stop', ' СТОП '):
            notices.turn_on(self.a, A, 'tr')
            self.assertIn('yazmayacağım', notices.stop_by_reply(A, word))
            self.assertEqual(notices.allowed(), [])
        notices.turn_on(self.a, A, 'tr')
        self.assertIsNone(notices.stop_by_reply(A, 'durum nasıl'))
        self.assertEqual(notices.allowed(), [A])

    def test_bridge(self):
        sent = []
        bridge = Bridge(sent.append)
        notices.turn_on(self.a, A, 'tr'); self.match(self.a, A)
        bridge.receive({"friend": A, "on": True}); bridge.tick()
        self.assertEqual(sent, [{"allow": [A]}])
        bridge.receive({"ready": True}); bridge.tick()
        self.assertEqual(sent[-1]["to"], A)
        bridge.receive({"sent": sent[-1]["send"]}); bridge.tick()
        self.assertEqual(sent[-1], {"allow": [A]})

    def test_off_without_a_bot(self):
        with patch.dict(os.environ, {'STEAM_BOT_ID': ''}):
            self.assertEqual(notices.notice_state(self.a, A), {"available": False})
            with self.assertRaises(ValueError):
                notices.turn_on(self.a, A, 'tr')


if __name__ == '__main__':
    unittest.main()
