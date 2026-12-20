"""Offline AI worker failover guard tests. Run with python3 tests/test_ai_failover.py."""
import http.server
import json
import os
from pathlib import Path
import re
import socketserver
import subprocess
import sys
import tempfile
import threading
import unittest

SOURCE = (Path(__file__).resolve().parents[1] / "src/core/ai-runner.ts").read_text()
# Match the JS template literal's decoding of quotes as well as backslashes.
# Otherwise a broken Python string can pass here while the desktop worker fails to start.
TEMPLATE = re.search(r"const UNIFIED_AI_WORKER_PY = `(.*?)`\.trim", SOURCE, re.S)[1]
WORKER = re.sub(r'\\(["\\])', r'\1', TEMPLATE).strip()


def start_mock_openai_server(fail=False, redirect=None):
    hits = []

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):
            pass

        def do_GET(self):
            hits.append(self.path)
            self.send_error(405)

        def do_POST(self):
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length).decode("utf-8", errors="replace")
            body = json.loads(raw) if raw else {}
            prompt = (((body.get("messages") or [{}])[0]).get("content") or "")
            hits.append(prompt)
            if redirect:
                self.send_response(302)
                self.send_header("Location", redirect)
                self.end_headers()
                return
            if fail:
                err = b'{"error":"primary failed"}'
                self.send_response(500)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(err)))
                self.end_headers()
                self.wfile.write(err)
                return

            resp = json.dumps({
                "choices": [{"message": {"content": "item1|开发/工具|开发,工具|内部文档"}}]
            }).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(resp)))
            self.end_headers()
            self.wfile.write(resp)

    srv = socketserver.TCPServer(("127.0.0.1", 0), Handler)
    port = srv.server_address[1]
    thread = threading.Thread(target=srv.serve_forever, daemon=True)
    thread.start()
    return srv, port, hits


class AiFailoverGuardTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def run_batches(self, job):
        job_path = self.root / "job.json"
        job_path.write_text(json.dumps(job), encoding="utf-8")
        out = subprocess.check_output(
            [sys.executable, "-c", WORKER, "batches", str(job_path)],
            cwd=self.root,
            env=dict(os.environ),
            text=True,
            timeout=12,
        )
        return [json.loads(line) for line in out.splitlines() if line.strip()]

    def test_x_organizer_uses_stdin_and_tool_restrictions_with_five_column_output(self):
        cli = self.root / "fake-gemini"
        cli.write_text('''#!/usr/bin/env python3
import json, sys
from pathlib import Path
assert "--admin-policy" in sys.argv and "--extensions" in sys.argv
assert Path(sys.argv[sys.argv.index("--admin-policy")+1]).is_file()
assert "pipe-delimited" in sys.argv[sys.argv.index("-p")+1]
assert sys.stdin.read() == 'x1|X|"Warehouse costs fell"'
print(json.dumps({"response":"x1|运营/仓储|费用|仓储成本下降|对比费用"}))
''')
        cli.chmod(0o700)
        job = dict(workDir=str(self.root), textOnly=True, pipeOutput=True,
                   instances=[dict(id="fake", kind="google", binaryPath=str(cli),
                                   configDir=str(self.root))],
                   batches=[dict(index=0, prompt='x1|X|"Warehouse costs fell"')])
        out = subprocess.check_output(
            [sys.executable, "-c", WORKER, "batches", "-"],
            input=json.dumps(job), cwd=self.root, text=True, timeout=12,
        )
        batch = json.loads(out.splitlines()[0])
        self.assertTrue(batch["ok"])
        self.assertEqual(json.loads(batch["output"])["response"].split("|")[3], "仓储成本下降")
        self.assertEqual(list(self.root.iterdir()), [cli])

    def test_fetch_cache_cannot_reuse_personal_url_for_work(self):
        # Loopback is skipped by fetch_one, so a cache miss needs no network.
        canonical = "http://127.0.0.1/doc"
        target = dict(canonicalUrl=canonical, url=canonical + "?utm_source=work")
        targets, cache = self.root / "targets.json", self.root / "cache.json"
        targets.write_text(json.dumps([target]))
        cache.write_text(json.dumps({canonical: dict(
            url=canonical + "?utm_source=personal", fetchedAt=4102444800000,
            description="personal secret",
        )}))
        result = subprocess.check_output(
            [sys.executable, "-c", WORKER, "fetch", str(targets), str(cache), "60000"],
            cwd=self.root, text=True, timeout=12,
        )
        self.assertNotIn("personal", result)
        self.assertEqual(json.loads(result.splitlines()[-1])["results"][canonical]["url"], target["url"])

    def test_model_redirect_never_contacts_unconfirmed_endpoint(self):
        other, port, hits = start_mock_openai_server()
        self.addCleanup(other.server_close)
        self.addCleanup(other.shutdown)
        primary, primary_port, primary_hits = start_mock_openai_server(
            redirect=f"http://127.0.0.1:{port}/other")
        self.addCleanup(primary.server_close)
        self.addCleanup(primary.shutdown)
        events = self.run_batches(dict(
            workDir=str(self.root),
            instances=[dict(id="primary", kind="openai-compatible", displayName="Primary",
                            apiBaseUrl=f"http://127.0.0.1:{primary_port}/v1", defaultModel="m")],
            batches=[dict(index=0, prompt="work")],
        ))
        self.assertFalse(next(e for e in events if e["event"] == "batch")["ok"])
        self.assertEqual(primary_hits, ["work"])
        self.assertEqual(hits, [])

    def test_default_disallows_silent_failover_to_second_provider(self):
        primary_srv, p_port, p_hits = start_mock_openai_server(fail=True)
        backup_srv, b_port, b_hits = start_mock_openai_server(fail=False)
        self.addCleanup(primary_srv.shutdown)
        self.addCleanup(primary_srv.server_close)
        self.addCleanup(backup_srv.shutdown)
        self.addCleanup(backup_srv.server_close)

        instances = [
            dict(
                id="local-ollama",
                kind="openai-compatible",
                displayName="Local Ollama",
                apiBaseUrl=f"http://127.0.0.1:{p_port}/v1",
                defaultModel="qwen2.5:7b",
            ),
            dict(
                id="external-deepseek",
                kind="openai-compatible",
                displayName="External DeepSeek",
                apiBaseUrl=f"http://127.0.0.1:{b_port}/v1",
                defaultModel="deepseek-chat",
            ),
        ]

        # When allowFailover is omitted or False, worker MUST NOT call backup_srv!
        for flag in (None, False):
            p_hits.clear()
            b_hits.clear()
            job = dict(
                workDir=str(self.root),
                instances=instances,
                batches=[dict(index=0, prompt="item1|Work Doc|company.dev")],
            )
            if flag is not None:
                job["allowFailover"] = flag
            events = self.run_batches(job)
            batch_evt = next(e for e in events if e["event"] == "batch")
            self.assertFalse(batch_evt["ok"])
            self.assertEqual(len(p_hits), 1)
            self.assertEqual(len(b_hits), 0)

    def test_explicit_allow_failover_uses_authorized_backup(self):
        primary_srv, p_port, p_hits = start_mock_openai_server(fail=True)
        backup_srv, b_port, b_hits = start_mock_openai_server(fail=False)
        self.addCleanup(primary_srv.shutdown)
        self.addCleanup(primary_srv.server_close)
        self.addCleanup(backup_srv.shutdown)
        self.addCleanup(backup_srv.server_close)

        job = dict(
            workDir=str(self.root),
            allowFailover=True,
            instances=[
                dict(
                    id="primary",
                    kind="openai-compatible",
                    displayName="Primary",
                    apiBaseUrl=f"http://127.0.0.1:{p_port}/v1",
                    defaultModel="m1",
                ),
                dict(
                    id="authorized-backup",
                    kind="openai-compatible",
                    displayName="Authorized Backup",
                    apiBaseUrl=f"http://127.0.0.1:{b_port}/v1",
                    defaultModel="m2",
                ),
            ],
            batches=[dict(index=0, prompt="item1|Work Doc|company.dev")],
        )
        events = self.run_batches(job)
        batch_evt = next(e for e in events if e["event"] == "batch")
        self.assertTrue(batch_evt["ok"])
        self.assertEqual(batch_evt["providerInstanceId"], "authorized-backup")
        self.assertEqual(len(p_hits), 1)
        self.assertEqual(len(b_hits), 1)


if __name__ == "__main__":
    unittest.main()
