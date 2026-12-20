"""Exercise the embedded bridge on an ephemeral loopback port with isolated fixtures."""
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest


SOURCE = (Path(__file__).resolve().parents[1] / "src/core/account-bridge.ts").read_text()
BRIDGE = re.search(r"const BRIDGE_PYTHON_SCRIPT = `(.*?)`\.trim", SOURCE, re.S)[1]
ORIGIN = "chrome-extension://" + "a" * 32
POST = dict(id="1876543210456789012", author="tester", text="Hello 👋", publishedAt=1750000000123)
BATCH = dict(schemaVersion=1, browser="chrome", handle="Reader", bookmarks=[POST])


class XBridgeTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.target = self.root / "x_reader.json"
        bridge = subprocess.Popen([sys.executable, "-c", BRIDGE, str(self.root), "0"],
                                  cwd=self.root, text=True, stdout=subprocess.PIPE)
        self.addCleanup(bridge.stdout.close)
        self.addCleanup(bridge.wait, timeout=4)
        self.addCleanup(bridge.terminate)
        info = json.loads(bridge.stdout.readline())
        self.assertEqual(info["status"], "listening")
        self.port = info["port"]

    def request(self, data=None, path="/api/x-bookmarks", status=200, **headers):
        conn = HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            body = json.dumps(data).encode() if data is not None else None
            conn.request("POST" if body else "GET", path, body, {
                "Origin": ORIGIN, "Content-Type": "application/json", **headers,
            })
            res = conn.getresponse()
            result = json.loads(res.read())
            self.assertEqual(res.status, status, result)
            self.assertEqual(result["ok"], status == 200)
            if status == 403 and "Origin" in headers:
                self.assertIsNone(res.getheader("Access-Control-Allow-Origin"))
            elif status == 200:
                self.assertEqual(res.getheader("Access-Control-Allow-Origin"), ORIGIN)
            return result
        finally:
            conn.close()

    def test_history_merges_by_handle_and_post_and_keeps_browser_sync_separate(self):
        self.assertEqual(self.request(BATCH)["bookmarkCount"], 1)
        partial = dict(POST, text="", publishedAt=0)
        another = dict(POST, id="2", text="新的收藏")
        result = self.request(dict(BATCH, browser="edge", handle="reader", bookmarks=[partial, another, another]))
        self.assertEqual(result["bookmarkCount"], 2)
        self.request(dict(BATCH, handle="Someone_Else"))
        saved = json.loads(self.target.read_text())
        self.assertEqual(saved["browser"], "edge")
        self.assertEqual(saved["bookmarks"], [POST, another])
        browser = self.request({"browser": "chrome", "profileName": "Reader",
                                "bookmarks": [{"url": "https://example.org/"}]}, path="/api/inject")
        self.assertEqual(browser["accountsCount"], 1)
        health = self.request(path="/health")
        self.assertTrue(health["xBookmarks"])
        self.assertEqual(health["accountsCount"], 1)
        self.assertEqual(health["accounts"][0]["profileName"], "Reader")
        self.assertEqual([(x["handle"], x["bookmarkCount"]) for x in health["xAccounts"]],
                         [("reader", 2), ("Someone_Else", 1)])
        self.assertEqual(health["xAccounts"][0]["syncedAt"], saved["syncedAt"])
        self.assertNotIn("Hello", json.dumps(health))

    def test_incremental_journal_preserves_base_and_retries_only_missing_ids(self):
        def send(items):
            return self.request(dict(BATCH, incremental=True, bookmarks=items))

        posts = [dict(POST, id=str(i)) for i in range(1, 1001)]
        for start in range(0, 1000, 100):
            self.assertEqual(send(posts[start:start+100])["written"], 100)
        delta = self.root / "x_reader.json.delta"
        base = self.target.read_bytes()
        before = delta.read_bytes()
        stamps = [f.stat().st_mtime_ns for f in (self.target, delta)]
        self.assertEqual(send(posts[:3])["written"], 0)
        self.assertEqual([f.stat().st_mtime_ns for f in (self.target, delta)], stamps)
        new = [dict(POST, id=str(n)) for n in (1001, 1002, 1003)]
        self.assertEqual(send(new)["written"], 3)
        self.assertEqual(self.target.read_bytes(), base)
        self.assertTrue(delta.read_bytes().startswith(before))
        self.assertEqual(json.loads(delta.read_bytes()[len(before):])["bookmarks"], new)
        idx = self.request(path="/api/x-index/Reader")
        self.assertEqual(len(idx["signatures"]), 1003)
        self.assertNotIn("Hello", json.dumps(idx))
        self.assertEqual(self.request(path="/health")["xAccounts"][0]["bookmarkCount"], 1003)
        self.assertEqual(send([dict(POST, id="1", text="updated")])["written"], 1)
        self.assertEqual(self.request(path="/api/x-index/reader")["signatures"]["2"], idx["signatures"]["2"])
        with delta.open("ab") as f:
            f.write(b'{"partial":')
        failed = send([dict(POST, id="1004"), dict(POST, id="1005", author="")])
        self.assertEqual(failed["failedIds"], ["1005"])
        self.assertEqual(failed["bookmarkCount"], 1004)
        self.assertEqual(send([dict(POST, id="1005")])["bookmarkCount"], 1005)
        self.assertEqual(len(self.request(path="/api/x-index/reader")["signatures"]), 1005)
        self.request(path="/api/x-index/reader", Origin="https://example.org", status=403)

    def test_simultaneous_batches_preserve_all_pages(self):
        def page(i):
            return self.request(dict(BATCH, bookmarks=[dict(POST, id=str(i))]))["bookmarkCount"]

        with ThreadPoolExecutor(max_workers=4) as pool:
            counts = list(pool.map(page, range(1, 13)))
        self.assertEqual(sorted(counts), list(range(1, 13)))
        self.assertEqual(len(json.loads(self.target.read_text())["bookmarks"]), 12)
        self.assertEqual(list(self.root.iterdir()), [self.target])

    def test_bad_batches_and_untrusted_web_origins_do_not_change_saved_history(self):
        self.request(BATCH)
        baseline = self.target.read_bytes()
        for patch in [
            dict(handle="../Reader"), dict(browser="unknown"), dict(schemaVersion=2),
            dict(bookmarks=[]), dict(bookmarks=[POST] * 101), dict(bookmarks=[dict(POST, id=123)]),
            dict(bookmarks=[dict(POST, id="2"), dict(POST, author="bad/name")]),
            dict(bookmarks=[dict(POST, publishedAt=-1)]), dict(bookmarks=[dict(POST, text="x" * 30001)]),
        ]:
            self.request(dict(BATCH, **patch), status=400)
        self.request(BATCH, Origin="https://example.org", status=403)
        self.request(path="/health", Origin="null", status=403)
        self.request(BATCH, Host="example.org", status=403)
        self.request(BATCH, **{"Content-Type": "text/plain"}, status=415)
        self.assertEqual(self.target.read_bytes(), baseline)
        self.target.write_text("{broken")
        self.assertEqual(self.request(BATCH, status=409)["error"], "invalid_snapshot")
        self.assertEqual(self.target.read_text(), "{broken")


if __name__ == "__main__":
    unittest.main()
