"""Offline CLI integration checks: python3 scripts/test_jev_rank.py"""
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import shutil
import subprocess
import tempfile
import threading
import unittest

CLI = Path(__file__).resolve().with_name('jev-rank')
NAMES = ['http_requests_total', 'alpha_info'] + [f'fixture_{i}' for i in range(42)]
NAMES_ENVELOPE = {'status': 'success', 'data': NAMES + [NAMES[0]]}
META = {'status': 'success', 'data': {NAMES[0]: [{'type': 'counter', 'help': 'Count https://private.example/', 'unit': 'requests', 'ignore': 'secret'}]}}


class Fixture(BaseHTTPRequestHandler):
    def reply(self, data):
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.end_headers()
        self.wfile.write(json.dumps(data).encode())

    def do_GET(self):
        data = {'/bootdata': {}, '/api/datasources/uid/fixture/resources/api/v1/label/__name__/values': NAMES_ENVELOPE,
                '/api/datasources/uid/fixture/resources/api/v1/metadata?metric=http_requests_total': META}
        self.reply(data[self.path])

    def do_POST(self):
        request = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        self.server.seen.append((self.path, self.headers, request))
        if self.server.redirect:
            self.send_response(307)
            self.send_header('Location', '/unexpected')
            self.end_headers()
        else:
            score = {'utility': 999, 'probabilities': {'high_value': 1, 'supporting': 0, 'low_value': 0, 'unknown': 0}}
            self.reply({'status': 'partial', 'scores': {'c02': score, 'bogus': score, 'c03': {'utility': 1}}})

    def log_message(self, *_):
        pass


class RankTest(unittest.TestCase):
    def setUp(self):
        self.server = ThreadingHTTPServer(('127.0.0.1', 0), Fixture)
        self.server.seen = []
        self.server.redirect = False
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        self.url = f'http://127.0.0.1:{self.server.server_port}'
        self.env = {'PATH': os.environ['PATH'], 'HOME': tmp.name, 'GRAFANA_SERVER': self.url,
                    'GRAFANA_ORG_ID': '1', 'GRAFANA_TOKEN': 'fixture-token', 'NO_PROXY': '*'}

    def run_cli(self, *args, stdin=None, check=True):
        return subprocess.run([CLI, '--port', str(self.server.server_port), *args], cwd=self.home,
                              input=json.dumps(NAMES_ENVELOPE) if stdin is None else stdin, check=check,
                              env=self.env, text=True, capture_output=True, timeout=15)

    def test_preview_is_offline_and_validates_input(self):
        report = json.loads(self.run_cli('--top', '1').stdout)
        self.assertEqual((report['mode'], report['discovered'], report['shortlisted'], report['scored']), ('baseline', 44, 40, 0))
        self.assertEqual(report['rows'][0]['name'], NAMES[0])
        self.assertEqual(report['rows'][0]['reasons'], ['health-signal'])
        self.assertEqual(json.loads(self.run_cli('--jev', '--datasource', 'fixture', stdin='{"status":"success","data":[]}').stdout)['rows'], [])
        for args, stdin in [(('--jev',), None), (('--top', '0'), None), ((), '{"status":"error","data":[]}'), ((), 'bad')]:
            self.assertNotEqual(self.run_cli(*args, stdin=stdin, check=False).returncode, 0)
        self.assertFalse(self.server.seen)

    def test_one_bounded_redacted_post_and_validated_scores(self):
        meta = self.home / 'metadata.json'
        meta.write_text(json.dumps(META))
        out = json.loads(self.run_cli('--jev', '--datasource', 'fixture', '--metadata', str(meta)).stdout)
        self.assertEqual(len(self.server.seen), 1)
        path, headers, req = self.server.seen[0]
        self.assertEqual(path, '/jev/v1/catalog-metrics/rank')
        self.assertFalse(headers.get('Authorization') or headers.get('Cookie'))
        self.assertEqual(set(req), {'candidates', 'datasourceUid', 'schemaVersion'})
        self.assertEqual(len(req['candidates']), 40)
        self.assertEqual(req['candidates'][0]['help'], 'Count [link omitted]')
        self.assertNotIn('secret', json.dumps(req))
        self.assertEqual((out['mode'], out['status'], out['scored']), ('jev', 'partial', 1))
        first = out['rows'][0]
        self.assertEqual((first['name'], first['rank'], first['utility']), (req['candidates'][1]['name'], 1, 1))
        self.assertGreater(first['baselineRank'], 1)

    def test_redirect_falls_back_without_follow_or_retry(self):
        self.server.redirect = True
        out = json.loads(self.run_cli('--jev', '--datasource', 'fixture').stdout)
        self.assertEqual((out['mode'], out['scored']), ('fallback', 0))
        self.assertTrue(all(row['rank'] == row['baselineRank'] for row in out['rows']))
        self.assertEqual(len(self.server.seen), 1)

    @unittest.skipUnless(shutil.which('gcx'), 'optional installed gcx smoke')
    def test_real_gcx_pipeline(self):
        def gcx(*args):
            return subprocess.run(['gcx', *args], check=True, env=self.env, text=True, capture_output=True, timeout=10).stdout
        gcx('config', 'set', 'contexts.fixture.grafana.server', self.url)
        gcx('config', 'use-context', 'fixture')
        names = gcx('metrics', 'labels', '-d', 'fixture', '-l', '__name__', '-o', 'json')
        meta = self.home / 'metadata.json'
        meta.write_text(gcx('metrics', 'metadata', '-d', 'fixture', '-m', NAMES[0], '-o', 'json'))
        out = json.loads(self.run_cli('--jev', '--datasource', 'fixture', '--metadata', str(meta), stdin=names).stdout)
        self.assertEqual((out['discovered'], out['shortlisted'], out['scored']), (44, 40, 1))


if __name__ == '__main__':
    unittest.main()
