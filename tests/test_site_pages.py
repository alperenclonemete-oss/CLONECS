"""Addresses that search engines, link previews and uptime checks ask for."""
import ast
import re
import unittest
from pathlib import Path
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
