"""Addresses that search engines, link previews and uptime checks ask for."""
import ast
import re
import unittest
from pathlib import Path
from unittest.mock import patch
from xml.etree import ElementTree
from fastapi.testclient import TestClient
import main

STATIC = Path(main.__file__).parent / 'static'


class SitePages(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.site = TestClient(main.app)

    def test_get_and_head(self):
        for path, kind in (('/', 'text/html'), ('/robots.txt', 'text/plain'), ('/sitemap.xml', 'application/xml')):
            for ask in (self.site.get, self.site.head):
                answer = ask(path)
                self.assertEqual(answer.status_code, 200, path)
                self.assertTrue(answer.headers['content-type'].startswith(kind), path)

    def test_sitemap_lists_pages_that_open(self):
        self.assertIn('Sitemap: https://vantap.app/sitemap.xml', self.site.get('/robots.txt').text)
        places = [node.text for node in ElementTree.fromstring(self.site.get('/sitemap.xml').content).iter() if node.tag.endswith('loc')]
        self.assertIn('https://vantap.app/', places)
        for place in places:
            self.assertEqual(self.site.get(place.removeprefix('https://vantap.app')).status_code, 200, place)

    def test_no_link_leads_to_a_closed_page(self):
        known = {'OPERATOR_NAME': 'Test Owner', 'CONTACT_EMAIL': 'hello@vantap.example'}
        legal = ('/privacy', '/terms', '/refunds', '/contact')
        for settings, pages in ((dict.fromkeys(known, ''), ()), (known, legal)):
            with patch.dict('os.environ', {**settings, 'BILLING_PROVIDER': '', 'GOOGLE_MAIL_URL': '', 'RESEND_API_KEY': ''}):
                for place in ('/', '/plus', '/admin', '/no-such-page', *pages):
                    seen = re.sub(r'<(\w+)[^>]*\shidden\b[^>]*>.*?</\1>', '', self.site.get(place).text, flags=re.S)
                    links = set(re.findall(r'<a [^>]*href="(/(?!api/)[^"#?]*)', seen))
                    if place in ('/', '/plus'):
                        self.assertEqual(links.issuperset(legal), bool(pages), place)
                    for link in links:
                        self.assertNotEqual(self.site.get(link).status_code, 404, f'{place} -> {link}')

    def test_the_privacy_page_names_who_carries_our_letters(self):
        ways = {'google': {'GOOGLE_MAIL_URL': 'https://script.google.com/macros/s/AKfycb' + 'x' * 60 + '/exec'},
                'resend': {'RESEND_API_KEY': 'key', 'MAIL_FROM': 'vantap <a@vantap.example>'}, '': {}}
        for way, settings in ways.items():
            empty = {'GOOGLE_MAIL_URL': '', 'RESEND_API_KEY': '', 'MAIL_FROM': ''}
            with patch.dict('os.environ', {'OPERATOR_NAME': 'Test Owner', 'CONTACT_EMAIL': 'hello@vantap.example', **empty, **settings}):
                page = self.site.get('/privacy').text
            self.assertIn('<b>Google</b>', page)  # The company's own mail is there in any case.
            self.assertEqual('biz sana mail gönderdiğimizde' in page, way == 'google', way)
            self.assertEqual('<b>Resend</b>' in page, way == 'resend', way)
            self.assertNotIn('<!--', page)

    def test_link_preview(self):
        page = self.site.get('/').text
        tags = dict(re.findall(r'<meta (?:property|name)="((?:og|twitter):[^"]+)" content="([^"]*)"', page))
        for name in ('og:title', 'og:description', 'og:image', 'og:url', 'twitter:card'):
            self.assertTrue(tags.get(name), name)
        picture = STATIC / tags['og:image'].split('?')[0].rpartition('/static/')[2]
        self.assertTrue(picture.is_file())
        self.assertLess(picture.stat().st_size, 300_000)  # WhatsApp leaves out larger pictures.

    def test_account_messages_exist_in_every_language(self):
        known = (STATIC / 'i18n-extra.js').read_text(encoding='utf8')
        for name in ('account_store.py', 'match_tracking.py', 'billing.py'):
            for node in ast.walk(ast.parse((STATIC.parent / name).read_text(encoding='utf8'))):
                if isinstance(node, ast.Call) and getattr(node.func, 'id', '') in ('ValueError', 'BillingError'):
                    for text in (part.value for part in ast.walk(node) if isinstance(part, ast.Constant)):
                        self.assertTrue(f'"{text}":' in known, f'{name}: {text}')


if __name__ == '__main__':
    unittest.main()
