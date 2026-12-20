"""Offline & isolated keychain integration tests for Issue #24 (A03).
Run with: python3 tests/test_credential_bridge.py
"""
import http.server
import json
from pathlib import Path
import platform
import re
import subprocess
import sys
import tempfile
import threading
import unittest

ROOT = Path(__file__).resolve().parents[1]
CRED_SOURCE = (ROOT / "src/core/credential-store.ts").read_text(encoding="utf-8")
RUNNER_SOURCE = (ROOT / "src/core/ai-runner.ts").read_text(encoding="utf-8")

CRED_BRIDGE = re.search(
    r"export const CREDENTIAL_BRIDGE_PY = `(.*?)`\.trim", CRED_SOURCE, re.S
)[1].replace("\\\\", "\\")

AI_WORKER = re.search(
    r"const UNIFIED_AI_WORKER_PY = `(.*?)`\.trim", RUNNER_SOURCE, re.S
)[1].replace("\\\\", "\\")

MOCK_SECRET_1 = "sk-mock-bridge-alpha-1234567890"
MOCK_SECRET_2 = "sk-mock-特殊字符-\"'$!@#-987654"


class CredentialBridgeAndWorkerTest(unittest.TestCase):
    def run_bridge(self, payload):
        proc = subprocess.run(
            [sys.executable, "-c", CRED_BRIDGE],
            input=json.dumps(payload) + "\n",
            capture_output=True,
            text=True,
            timeout=10,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        return json.loads(proc.stdout.strip())

    def test_macos_isolated_keychain_roundtrip_update_delete(self):
        if platform.system() != "Darwin":
            self.skipTest("macOS-only Security.framework test")
        with tempfile.TemporaryDirectory() as td:
            kc = str(Path(td) / "isolated.keychain-db")
            subprocess.run(
                ["/usr/bin/security", "create-keychain", "-p", "mockpass", kc],
                check=True,
            )
            subprocess.run(
                ["/usr/bin/security", "unlock-keychain", "-p", "mockpass", kc],
                check=True,
            )
            try:
                svc = "dev.zbin.chrom.ai-provider.test"
                acc = "ai-provider:api:mocktest1"

                chk = self.run_bridge(
                    {"action": "check", "service": svc, "keychainPath": kc}
                )
                self.assertTrue(chk["available"])
                self.assertEqual(chk["backend"], "macos-keychain")

                w1 = self.run_bridge(
                    {
                        "action": "set",
                        "service": svc,
                        "account": acc,
                        "secret": MOCK_SECRET_1,
                        "keychainPath": kc,
                    }
                )
                self.assertTrue(w1["ok"])

                h1 = self.run_bridge(
                    {"action": "has", "service": svc, "account": acc, "keychainPath": kc}
                )
                self.assertTrue(h1["ok"] and h1["exists"])

                g1 = self.run_bridge(
                    {"action": "get", "service": svc, "account": acc, "keychainPath": kc}
                )
                self.assertTrue(g1["ok"] and g1["found"])
                self.assertEqual(g1["value"], MOCK_SECRET_1)

                # Update with Unicode + punctuation
                w2 = self.run_bridge(
                    {
                        "action": "set",
                        "service": svc,
                        "account": acc,
                        "secret": MOCK_SECRET_2,
                        "keychainPath": kc,
                    }
                )
                self.assertTrue(w2["ok"])
                g2 = self.run_bridge(
                    {"action": "get", "service": svc, "account": acc, "keychainPath": kc}
                )
                self.assertEqual(g2["value"], MOCK_SECRET_2)

                # Delete -> no longer found
                d1 = self.run_bridge(
                    {
                        "action": "delete",
                        "service": svc,
                        "account": acc,
                        "keychainPath": kc,
                    }
                )
                self.assertTrue(d1["ok"] and d1["deleted"])

                g3 = self.run_bridge(
                    {"action": "get", "service": svc, "account": acc, "keychainPath": kc}
                )
                self.assertTrue(g3["ok"] and not g3["found"] and g3["value"] is None)
            finally:
                subprocess.run(
                    ["/usr/bin/security", "delete-keychain", kc], check=False
                )

    def test_worker_passes_secret_via_stdin_only_and_redacts_401_echo(self):
        seen_auth = []
        mode_flag = {"reject": False}

        class MockOpenAiHandler(http.server.BaseHTTPRequestHandler):
            def log_message(self, format, *args):
                pass

            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0"))
                _ = self.rfile.read(length)
                auth = self.headers.get("Authorization")
                seen_auth.append(auth)
                if mode_flag["reject"]:
                    body = json.dumps(
                        {
                            "error": {
                                "message": f"Incorrect API key provided: {MOCK_SECRET_1}"
                            }
                        }
                    ).encode("utf-8")
                    self.send_response(401)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                    return

                body = json.dumps(
                    {
                        "choices": [
                            {
                                "message": {
                                    "content": "1|开发/工具|dev,api|Mock Title|Mock summary"
                                }
                            }
                        ]
                    }
                ).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), MockOpenAiHandler)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(server.shutdown)
        self.addCleanup(server.server_close)

        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            job = {
                "workDir": str(root),
                "concurrency": 1,
                "instances": [
                    {
                        "id": "api",
                        "kind": "openai-compatible",
                        "displayName": "Mock API",
                        "enabled": True,
                        "apiBaseUrl": f"http://127.0.0.1:{port}/v1",
                        "defaultModel": "gpt-4o-mini",
                        "credentialRef": "ai-provider:api:mockref1",
                    }
                ],
                "batches": [{"index": 0, "prompt": "classify 1"}],
            }
            job_path = root / "job.json"
            job_text = json.dumps(job)
            job_path.write_text(job_text, encoding="utf-8")
            # Disk job file must never carry plaintext secrets
            self.assertNotIn(MOCK_SECRET_1, job_text)

            # 1) Authorized call: secret passed exclusively via stdin pipe
            r1 = subprocess.run(
                [sys.executable, "-c", AI_WORKER, "batches", str(job_path), "--secrets-stdin"],
                input=json.dumps({"secrets": {"api": MOCK_SECRET_1}}) + "\n",
                capture_output=True,
                text=True,
                timeout=10,
            )
            self.assertEqual(r1.returncode, 0, r1.stderr)
            events1 = [json.loads(line) for line in r1.stdout.splitlines() if line.strip()]
            self.assertTrue(events1[0]["ok"])
            self.assertEqual(seen_auth[-1], f"Bearer {MOCK_SECRET_1}")

            # 2) After key deletion: empty stdin secrets -> no Authorization header sent
            r2 = subprocess.run(
                [sys.executable, "-c", AI_WORKER, "batches", str(job_path), "--secrets-stdin"],
                input=json.dumps({"secrets": {}}) + "\n",
                capture_output=True,
                text=True,
                timeout=10,
            )
            self.assertEqual(r2.returncode, 0, r2.stderr)
            self.assertIsNone(seen_auth[-1])

            # 3) HTTP 401 echoing secret -> completely redacted in emitted diagnostic output
            mode_flag["reject"] = True
            r3 = subprocess.run(
                [sys.executable, "-c", AI_WORKER, "batches", str(job_path), "--secrets-stdin"],
                input=json.dumps({"secrets": {"api": MOCK_SECRET_1}}) + "\n",
                capture_output=True,
                text=True,
                timeout=10,
            )
            self.assertEqual(r3.returncode, 0, r3.stderr)
            self.assertNotIn(MOCK_SECRET_1, r3.stdout)
            self.assertNotIn(MOCK_SECRET_1, r3.stderr)
            events3 = [json.loads(line) for line in r3.stdout.splitlines() if line.strip()]
            self.assertFalse(events3[0]["ok"])
            self.assertIn("[REDACTED]", json.dumps(events3[0]))

    def test_probe_strips_userinfo_from_api_base_url_identity(self):
        instances = [
            {
                "id": "api",
                "kind": "openai-compatible",
                "displayName": "Cred URL API",
                "enabled": True,
                "apiBaseUrl": f"https://alice:{MOCK_SECRET_1}@gateway.example.test:8443/v1",
                "defaultModel": "gpt-4o-mini",
            }
        ]
        r = subprocess.run(
            [sys.executable, "-c", AI_WORKER, "probe", json.dumps(instances)],
            capture_output=True,
            text=True,
            timeout=10,
        )
        self.assertEqual(r.returncode, 0, r.stderr)
        results = json.loads(r.stdout.strip())
        self.assertEqual(results[0]["identity"], "gateway.example.test:8443")
        self.assertNotIn(MOCK_SECRET_1, results[0]["identity"])


if __name__ == "__main__":
    unittest.main()
