import json
import pathlib
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent


def extract_bridge_python_script() -> str:
    source = (ROOT / "src/core/account-bridge.ts").read_text(encoding="utf-8")
    marker = "export const BRIDGE_PYTHON_SCRIPT = `"
    start = source.index(marker) + len(marker)
    end = source.index("`.trim();", start)
    return source[start:end]


class BridgeDisconnectTest(unittest.TestCase):
    def test_disconnect_blocks_auto_sync_and_allows_manual_reconnect(self):
        script = extract_bridge_python_script()
        port = 49611
        with tempfile.TemporaryDirectory(prefix="zbin-s09-bridge-") as tmp:
            tmp_path = pathlib.Path(tmp)
            injected_dir = tmp_path / "injected"
            disc_file = tmp_path / "disconnected-sources.json"
            injected_dir.mkdir(parents=True, exist_ok=True)

            proc = subprocess.Popen(
                [sys.executable, "-c", script, str(injected_dir), str(port), str(disc_file)],
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
            )
            try:
                line = proc.stdout.readline().strip()
                self.assertIn('"listening"', line, f"unexpected startup output: {line}")

                base = f"http://127.0.0.1:{port}"
                payload = {
                    "schemaVersion": 1,
                    "browser": "chrome",
                    "profileName": "工作账号",
                    "accountEmail": "alice@company.dev",
                    "syncedAt": int(time.time() * 1000),
                    "bookmarks": [
                        {
                            "id": "0",
                            "title": "",
                            "children": [
                                {
                                    "id": "1",
                                    "title": "Bookmarks bar",
                                    "children": [
                                        {
                                            "id": "10",
                                            "title": "Example",
                                            "url": "https://example.com/",
                                        }
                                    ],
                                }
                            ],
                        }
                    ],
                }

                def post_inject(body):
                    req = urllib.request.Request(
                        f"{base}/api/inject",
                        data=json.dumps(body).encode("utf-8"),
                        headers={"Content-Type": "application/json"},
                        method="POST",
                    )
                    try:
                        with urllib.request.urlopen(req, timeout=5) as resp:
                            return resp.status, json.loads(resp.read().decode("utf-8"))
                    except urllib.error.HTTPError as e:
                        try:
                            return e.code, json.loads(e.read().decode("utf-8"))
                        finally:
                            e.close()

                # 1. Initial sync succeeds
                status, data = post_inject(payload)
                self.assertEqual(status, 200)
                self.assertTrue(data["ok"])
                source_id = data["sourceId"]
                injected_files = list(injected_dir.glob("*.json"))
                self.assertEqual(len(injected_files), 1)

                # 2. Desktop disconnects account: record persisted + local copy removed
                disc_file.write_text(
                    json.dumps(
                        {
                            "schemaVersion": 1,
                            "sources": [
                                {
                                    "sourceId": source_id,
                                    "browser": "chrome",
                                    "accountEmail": "alice@company.dev",
                                    "profileName": "工作账号",
                                    "disconnectedAt": int(time.time() * 1000),
                                }
                            ],
                        }
                    ),
                    encoding="utf-8",
                )
                injected_files[0].unlink()

                # 3. /health exposes disconnectedSources and omits disconnected account
                with urllib.request.urlopen(f"{base}/health", timeout=5) as resp:
                    health = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(health["accountsCount"], 0)
                self.assertEqual(
                    [r["sourceId"] for r in health["disconnectedSources"]],
                    [source_id],
                )

                # 4. Auto-sync (without manualReconnect) returns 409 and does NOT recreate file
                status, body = post_inject({**payload, "manualReconnect": False})
                self.assertEqual(status, 409)
                self.assertFalse(body["ok"])
                self.assertTrue(body["disconnected"])
                self.assertEqual(body["error"], "source_disconnected")
                self.assertEqual(list(injected_dir.glob("*.json")), [])

                # 5. Manual reconnect clears disconnect list and restores account
                status, body = post_inject({**payload, "manualReconnect": True})
                self.assertEqual(status, 200)
                self.assertTrue(body["ok"])
                self.assertTrue(body["reconnected"])
                self.assertEqual(len(list(injected_dir.glob("*.json"))), 1)
                remaining = json.loads(disc_file.read_text(encoding="utf-8"))["sources"]
                self.assertEqual(remaining, [])

                # 6. Subsequent auto-sync works normally again
                status, body = post_inject({**payload, "manualReconnect": False})
                self.assertEqual(status, 200)
                self.assertTrue(body["ok"])
                self.assertFalse(body["reconnected"])
            finally:
                proc.terminate()
                proc.wait(timeout=5)
                if proc.stdout:
                    proc.stdout.close()
                if proc.stderr:
                    proc.stderr.close()


if __name__ == "__main__":
    unittest.main()
