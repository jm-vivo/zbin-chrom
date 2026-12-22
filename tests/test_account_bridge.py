"""Offline & live-HTTP tests for Issue #17 (S10) persistent profile identity,
Python sync bridge, extension bundle parity, and extension background.js runtime.
Run with: python3 tests/test_account_bridge.py
"""
import base64
import json
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import urllib.error
import time
import unittest
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
BRIDGE_TS = (ROOT / "src/core/account-bridge.ts").read_text("utf-8")
BUNDLE_TS = (ROOT / "src/core/extension-bundle.ts").read_text("utf-8")

match = re.search(r"export const BRIDGE_PYTHON_SCRIPT = `(.*?)`\.trim\(\);", BRIDGE_TS, re.S)
assert match is not None, "Could not locate BRIDGE_PYTHON_SCRIPT in src/core/account-bridge.ts"
BRIDGE_PY = match.group(1)


def find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def http_json(url: str, payload=None):
    if payload is None:
        req = urllib.request.Request(url, method="GET")
    else:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=body,
            method="POST",
            headers={"Content-Type": "application/json"},
        )
    with urllib.request.urlopen(req, timeout=5) as resp:
        return resp.status, json.loads(resp.read().decode("utf-8"))


def make_tree(items):
    return [
        {
            "id": "0",
            "title": "",
            "children": [
                {
                    "id": "1",
                    "title": "Bookmarks bar",
                    "children": [
                        {
                            "id": item["id"],
                            "title": item["title"],
                            "url": item["url"],
                            "dateAdded": 1797604200000 + i * 1000,
                        }
                        for i, item in enumerate(items)
                    ],
                }
            ],
        }
    ]


class AccountBridgeParityAndHttpTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.injected_dir = Path(tmp.name) / "injected"
        self.injected_dir.mkdir(parents=True)

    def start_bridge_server(self):
        port = find_free_port()
        proc = subprocess.Popen(
            [sys.executable, "-c", BRIDGE_PY, str(self.injected_dir), str(port)],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        self.addCleanup(self._stop_proc, proc)
        line = proc.stdout.readline().strip()
        ready = json.loads(line)
        self.assertEqual(ready.get("status"), "listening")
        self.assertEqual(ready.get("port"), port)
        return f"http://127.0.0.1:{port}", proc

    @staticmethod
    def _stop_proc(proc):
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=3)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(timeout=2)
        if proc.stdout:
            proc.stdout.close()
        if proc.stderr:
            proc.stderr.close()

    def test_extension_bundle_uses_original_extension_assets(self):
        for name in ("manifest.json", "background.js", "popup.html", "popup.js", "icon128.png", "x-bookmarks.js", "popup.css"):
            asset = re.search(rf'import (\w+) from "../../extension/{re.escape(name)}\?url";', BUNDLE_TS)
            self.assertIsNotNone(asset, name)
            self.assertIn(f'"{name}": {asset.group(1)},', BUNDLE_TS)
            self.assertTrue((ROOT / "extension" / name).is_file())

    def test_utf8_fnv1a_and_identity_resolution_parity(self):
        # Execute BRIDGE_PY in --no-serve mode to verify exact keys against TS FNV-1a UTF-8
        vectors = [
            ("chrome", "Prof_8F1C9A2E-4B7D", "", "", "默认账号"),
            ("edge", "prof_cn_测试_01", "gaia-1", "User@Example.com", "工作 🚀"),
            ("chrome", "", "gaia-12345", "a@b.com", "My Profile"),
            ("brave", "", "", "Alice@Company.dev", "Work"),
            ("arc", "", "", "", "默认账号"),
            ("chrome", "", "", "", "工作 🚀 Profile"),
        ]
        probe = BRIDGE_PY + "\nprint(json.dumps([resolve_identity(*v) for v in json.loads(sys.argv[4])], ensure_ascii=False))\n"
        out = subprocess.check_output(
            [sys.executable, "-c", probe, str(self.injected_dir), "0", "--no-serve", json.dumps(vectors)],
            text=True,
        )
        py_results = json.loads(out.strip())

        # Compute identical JS UTF-8 FNV-1a reference in Python & verify via Node if installed
        def ref_fnv1a_utf8(s: str) -> str:
            h = 0x811C9DC5
            for b in s.encode("utf-8"):
                h ^= b
                h = (h * 0x01000193) & 0xFFFFFFFF
            return f"{h:08x}"

        self.assertEqual(py_results[0]["kind"], "profile")
        self.assertEqual(py_results[0]["key"], "chrome_p_prof_8f1c9a2e-4b7d")
        self.assertEqual(py_results[1]["kind"], "profile")
        self.assertEqual(py_results[2]["kind"], "account_id")
        self.assertEqual(py_results[2]["key"], f"chrome_aid_{ref_fnv1a_utf8('account_id:gaia-12345')}")
        self.assertEqual(py_results[3]["kind"], "account_email")
        self.assertEqual(py_results[3]["key"], f"brave_{ref_fnv1a_utf8('alice@company.dev')}")
        self.assertEqual(py_results[4]["kind"], "legacy_label")
        self.assertEqual(py_results[4]["key"], f"arc_legacy_{ref_fnv1a_utf8('label:默认账号')}")
        self.assertEqual(py_results[5]["kind"], "legacy_label")
        self.assertEqual(py_results[5]["key"], f"chrome_legacy_{ref_fnv1a_utf8('label:工作 🚀 Profile')}")

    def test_v2_never_falls_back_to_display_name(self):
        base_url, _ = self.start_bridge_server()
        for route in ("/api/v2/inject", "/api/inject"):
            with self.assertRaises(urllib.error.HTTPError) as caught:
                http_json(base_url + route, {"schemaVersion": 2, "profileName": "默认账号", "bookmarks": []})
            self.assertEqual(caught.exception.code, 400)
            caught.exception.close()
        self.assertEqual(list(self.injected_dir.glob("*.json")), [])

    def test_http_two_no_email_same_name_profiles_and_lifecycle(self):
        base_url, _ = self.start_bridge_server()

        pid_a = "prof_1111aaaa-0000-4000-8000-000000000001"
        pid_b = "prof_2222bbbb-0000-4000-8000-000000000002"

        # Round 1: Two no-email Chrome profiles both named "默认账号" sync
        s1, r_a1 = http_json(f"{base_url}/api/inject", {
            "schemaVersion": 2,
            "browser": "chrome",
            "profileId": pid_a,
            "profileName": "默认账号",
            "syncedAt": 1797673201000,
            "bookmarks": make_tree([{"id": "a1", "title": "A1", "url": "https://a.example.com/1"}]),
        })
        self.assertEqual(s1, 200)

        s2, r_b1 = http_json(f"{base_url}/api/inject", {
            "schemaVersion": 2,
            "browser": "chrome",
            "profileId": pid_b,
            "profileName": "默认账号",
            "syncedAt": 1797673202000,
            "bookmarks": make_tree([{"id": "b1", "title": "B1", "url": "https://b.example.com/1"}]),
        })
        self.assertEqual(s2, 200)
        self.assertNotEqual(r_a1["sourceId"], r_b1["sourceId"])
        self.assertEqual(r_b1["accountsCount"], 2)

        # Round 2: Concurrent alternating updates + rename + login on Profile A
        results = {}
        errors = []

        def push(tag, payload):
            try:
                _, resp = http_json(f"{base_url}/api/inject", payload)
                results[tag] = resp
            except Exception as exc:
                errors.append(exc)

        t1 = threading.Thread(target=push, args=("a2", {
            "schemaVersion": 2,
            "browser": "chrome",
            "profileId": pid_a,
            "profileName": "已改名配置A",
            "accountEmail": "alice@work.dev",
            "accountId": "gaia-alice",
            "syncedAt": 1797673203000,
            "bookmarks": make_tree([
                {"id": "a1", "title": "A1", "url": "https://a.example.com/1"},
                {"id": "a2", "title": "A2", "url": "https://a.example.com/2"},
            ]),
        }))
        t2 = threading.Thread(target=push, args=("b2", {
            "schemaVersion": 2,
            "browser": "chrome",
            "profileId": pid_b,
            "profileName": "默认账号",
            "syncedAt": 1797673204000,
            "bookmarks": make_tree([
                {"id": "b1", "title": "B1", "url": "https://b.example.com/1"},
                {"id": "b2", "title": "B2", "url": "https://b.example.com/2"},
                {"id": "b3", "title": "B3", "url": "https://b.example.com/3"},
            ]),
        }))
        t1.start()
        t2.start()
        t1.join()
        t2.join()
        self.assertEqual(errors, [])

        self.assertEqual(results["a2"]["sourceId"], r_a1["sourceId"])
        self.assertEqual(results["b2"]["sourceId"], r_b1["sourceId"])

        _, health = http_json(f"{base_url}/health")
        self.assertEqual(health["accountsCount"], 2)
        self.assertEqual(health["pendingMigrationsCount"], 0)
        by_id = {a["sourceId"]: a for a in health["accounts"]}
        self.assertEqual(by_id[r_a1["sourceId"]]["profileName"], "已改名配置A")
        self.assertEqual(by_id[r_a1["sourceId"]]["accountEmail"], "alice@work.dev")
        self.assertEqual(by_id[r_a1["sourceId"]]["bookmarkCount"], 2)
        self.assertEqual(by_id[r_b1["sourceId"]]["profileName"], "默认账号")
        self.assertEqual(by_id[r_b1["sourceId"]]["bookmarkCount"], 3)

    def test_http_legacy_backup_unique_upgrade_and_ambiguous_no_auto_merge(self):
        # Seed legacy snapshots before starting bridge
        legacy_email_raw = json.dumps({
            "schemaVersion": 1,
            "browser": "chrome",
            "profileName": "Work",
            "accountEmail": "unique@company.dev",
            "syncedAt": 1797600000000,
            "bookmarks": make_tree([{"id": "u1", "title": "Old Work", "url": "https://old-work.dev"}]),
        }, ensure_ascii=False)
        (self.injected_dir / "chrome_legacy_unique.json").write_text(legacy_email_raw, "utf-8")

        legacy_label_raw = json.dumps({
            "schemaVersion": 1,
            "browser": "chrome",
            "profileName": "默认账号",
            "syncedAt": 1797600001000,
            "bookmarks": make_tree([{"id": "l1", "title": "Old Unnamed", "url": "https://old-unnamed.dev"}]),
        }, ensure_ascii=False)
        (self.injected_dir / "chrome_legacy_unnamed.json").write_text(legacy_label_raw, "utf-8")

        base_url, _ = self.start_bridge_server()

        # 1. Unique email upgrade: backs up legacy file FIRST, writes new profile, removes old file
        _, res_u = http_json(f"{base_url}/api/inject", {
            "schemaVersion": 2,
            "browser": "chrome",
            "profileId": "prof_unique_001",
            "profileName": "Work",
            "accountEmail": "unique@company.dev",
            "syncedAt": 1797673210000,
            "bookmarks": make_tree([{"id": "u2", "title": "New Work", "url": "https://new-work.dev"}]),
        })
        self.assertEqual(res_u["migration"]["status"], "migrated")
        self.assertEqual(res_u["migration"]["migratedFrom"], ["ext:chrome_legacy_unique"])
        self.assertFalse((self.injected_dir / "chrome_legacy_unique.json").exists())
        backup_u = Path(res_u["migration"]["backupPaths"][0])
        self.assertTrue(backup_u.exists())
        self.assertEqual(backup_u.read_text("utf-8"), legacy_email_raw)

        # 2. Ambiguous label-only upgrade: backs up legacy file, NEVER auto-merges, returns needs_review
        _, res_amb = http_json(f"{base_url}/api/inject", {
            "schemaVersion": 2,
            "browser": "chrome",
            "profileId": "prof_unnamed_001",
            "profileName": "默认账号",
            "syncedAt": 1797673220000,
            "bookmarks": make_tree([{"id": "n1", "title": "New Unnamed", "url": "https://new-unnamed.dev"}]),
        })
        self.assertEqual(res_amb["migration"]["status"], "needs_review")
        self.assertEqual(res_amb["migration"]["reason"], "legacy_label_ambiguous")
        self.assertEqual(res_amb["migration"]["candidateSourceIds"], ["ext:chrome_legacy_unnamed"])
        self.assertTrue((self.injected_dir / "chrome_legacy_unnamed.json").exists())
        backup_l = Path(res_amb["migration"]["backupPaths"][0])
        self.assertTrue(backup_l.exists())
        self.assertEqual(backup_l.read_text("utf-8"), legacy_label_raw)

        _, health = http_json(f"{base_url}/health")
        self.assertEqual(health["accountsCount"], 3)  # upgraded email + new unnamed + preserved legacy unnamed
        self.assertEqual(health["pendingMigrationsCount"], 1)

    def test_http_duplicate_google_snapshots_and_first_changed_sync(self):
        account = {
            "schemaVersion": 1, "browser": "chrome", "profileName": "Work",
            "accountEmail": "Work@Example.com", "accountId": "gaia-work", "syncedAt": 100,
            "bookmarks": make_tree([{"id": "7", "title": "Work", "url": "https://work.dev"}]),
        }
        originals = [json.dumps(account), json.dumps(dict(account, accountEmail=" work@example.com ", syncedAt=200))]
        for name, raw in zip(["chrome_email", "chrome_aid"], originals):
            (self.injected_dir / (name + ".json")).write_text(raw, "utf-8")
        base_url, _ = self.start_bridge_server()
        _, health = http_json(base_url + "/health")
        self.assertEqual([a["storageKey"] for a in health["accounts"]], ["chrome_aid"])
        self.assertNotIn("bookmarks", health["accounts"][0])

        profile = dict(account, schemaVersion=2, profileId="prof_issue45", syncedAt=300)
        children = profile["bookmarks"][0]["children"][0]["children"]
        children[0]["dateLastUsed"] = 42
        children.insert(0, {"id": "9", "title": "Extra", "url": "https://extra.dev"})
        key = "chrome_p_prof_issue45"
        (self.injected_dir / (key + ".json")).write_text(json.dumps(profile), "utf-8")
        state = self.injected_dir / "migrations" / "state.json"
        state.parent.mkdir(exist_ok=True)
        state.write_text(json.dumps({"pending": [{
            "id": "mig:" + key, "targetStorageKey": key, "reason": "multiple_account_id",
            "candidates": [{"storageKey": "chrome_email"}, {"storageKey": "chrome_aid"}],
        }]}), "utf-8")
        _, accounts = http_json(base_url + "/api/accounts")
        self.assertEqual([a["storageKey"] for a in accounts["accounts"]], [key])
        self.assertEqual(accounts["accounts"][0]["bookmarkCount"], 2)
        self.assertEqual(accounts["pendingMigrationsCount"], 0)

        profile.update(syncedAt=400, bookmarks=make_tree([{"id": "8", "title": "New", "url": "https://new.dev"}]))
        _, result = http_json(base_url + "/api/v2/inject", profile)
        self.assertEqual(result["accountsCount"], 1)
        self.assertEqual(result["migration"]["status"], "migrated")
        self.assertCountEqual(result["migration"]["migratedFrom"], ["ext:chrome_email", "ext:chrome_aid"])
        self.assertCountEqual([Path(p).read_text("utf-8") for p in result["migration"]["backupPaths"]], originals)
        self.assertEqual(json.loads(state.read_text("utf-8"))["pending"], [])
        _, again = http_json(base_url + "/api/v2/inject", profile)
        self.assertEqual(again["migration"]["status"], "none")
        self.assertEqual(again["accountsCount"], 1)
        self.assertEqual([p.stem for p in self.injected_dir.glob("*.json")], [key])
        self.assertEqual(json.loads((self.injected_dir / (key + ".json")).read_text("utf-8"))["bookmarks"],
                         profile["bookmarks"])

    def test_http_same_email_with_conflicting_ids_or_different_bookmarks_keeps_review(self):
        base_url, _ = self.start_bridge_server()
        data = {
            "schemaVersion": 1, "browser": "chrome", "profileName": "Work",
            "accountEmail": "work@example.com", "accountId": "gaia-one",
            "bookmarks": make_tree([{"id": "7", "title": "Work", "url": "https://work.dev"}]),
        }
        for name, snapshot in [
            ("chrome_conflict", dict(data, accountId="gaia-two")),
            ("chrome_unknown", dict(data, accountId="")),
            ("chrome_unique", dict(data, bookmarks=make_tree([{"id": "7", "title": "Other", "url": "https://work.dev"}]))),
        ]:
            (self.injected_dir / (name + ".json")).write_text(json.dumps(snapshot), "utf-8")
        _, result = http_json(base_url + "/api/v2/inject", dict(data, schemaVersion=2, profileId="prof_issue45"))
        self.assertEqual(result["migration"]["status"], "needs_review")
        self.assertEqual(result["accountsCount"], 4)
        self.assertEqual(result["pendingMigrationsCount"], 1)

    def test_extension_background_js_end_to_end_in_node_against_live_bridge(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("node not installed")

        base_url, _ = self.start_bridge_server()
        bg_source = (ROOT / "extension/background.js").read_text("utf-8")
        # Point BRIDGE_BASE to our ephemeral test bridge port
        bg_patched = bg_source.replace("http://127.0.0.1:49271", base_url, 1)

        node_script = r"""
const assert = require("assert");
const bgCode = process.env.BG_CODE;

function bootProfile(storage, account, bookmarks, request = global.fetch) {
  let onMsg = null;
  const chrome = {
    runtime: {
      lastError: null,
      onInstalled: { addListener() {} },
      onStartup: { addListener() {} },
      onMessage: { addListener(fn) { onMsg = fn; } },
    },
    alarms: { create() {}, onAlarm: { addListener() {} } },
    bookmarks: {
      onCreated: { addListener() {} },
      onChanged: { addListener() {} },
      onRemoved: { addListener() {} },
      onMoved: { addListener() {} },
      getTree(cb) { cb(bookmarks); },
    },
    identity: {
      getProfileUserInfo(a, b) {
        const cb = typeof a === "function" ? a : b;
        cb({ email: account.email, id: account.id });
      },
    },
    storage: {
      local: {
        async get(keys) {
          const out = {};
          for (const k of keys) if (k in storage) out[k] = storage[k];
          return out;
        },
        async set(patch) { Object.assign(storage, patch); },
      },
    },
    action: {
      async setBadgeBackgroundColor() {},
      async setBadgeText() {},
    },
  };
  const fn = new Function("chrome", "navigator", "fetch", "setTimeout", "clearTimeout", "importScripts", "getXStatus", bgCode);
  fn(chrome, { userAgent: "Mozilla/5.0 Chrome/131.0.0.0" }, request, () => 1, () => {}, () => {}, async () => null);
  return (msg) => new Promise((resolve) => onMsg(msg, {}, resolve));
}

(async () => {
  const storageA = {};
  const storageB = {};
  const accA = { email: "", id: "" };
  const accB = { email: "", id: "" };
  const treeA = [{ id: "0", title: "", children: [{ id: "1", title: "Bookmarks bar", children: [{ id: "a1", title: "A", url: "https://a.test" }] }] }];
  const treeB = [{ id: "0", title: "", children: [{ id: "1", title: "Bookmarks bar", children: [{ id: "b1", title: "B", url: "https://b.test" }] }] }];

  // A v1 desktop ignores profileId on /api/inject. Never retry that endpoint.
  const requests = [];
  const oldDesktop = bootProfile({}, accA, treeA, async url => {
    requests.push(new URL(url).pathname);
    return {ok: false, status: 404};
  });
  const refused = await oldDesktop({type: "SYNC_NOW"});
  assert.strictEqual(refused.ok, false);
  assert.match(refused.error, /升级/);
  assert.deepStrictEqual(requests, ["/api/v2/inject"]);

  const sendA = bootProfile(storageA, accA, treeA);
  const sendB = bootProfile(storageB, accB, treeB);

  const rA1 = await sendA({ type: "SYNC_NOW", customLabel: "" });
  const rB1 = await sendB({ type: "SYNC_NOW", customLabel: "" });
  assert.strictEqual(rA1.ok, true);
  assert.strictEqual(rB1.ok, true);
  assert.strictEqual(rA1.profileName, "默认账号");
  assert.strictEqual(rB1.profileName, "默认账号");
  assert.notStrictEqual(rA1.profileId, rB1.profileId);
  assert.notStrictEqual(rA1.sourceId, rB1.sourceId);

  // Rename Profile A
  const rA2 = await sendA({ type: "SYNC_NOW", customLabel: "研发配置" });
  assert.strictEqual(rA2.sourceId, rA1.sourceId);
  assert.strictEqual(rA2.profileName, "研发配置");

  // Restart service worker (fresh runtime, persisted storageA) + login to Google
  accA.email = "alice@work.dev";
  accA.id = "gaia-alice-1";
  const sendARestarted = bootProfile(storageA, accA, treeA);
  const rA3 = await sendARestarted({ type: "SYNC_NOW" });
  assert.strictEqual(rA3.profileId, rA1.profileId);
  assert.strictEqual(rA3.sourceId, rA1.sourceId);
  assert.strictEqual(rA3.accountEmail, "alice@work.dev");

  // Sign out and sign back in
  accA.email = "";
  accA.id = "";
  const rA4 = await sendARestarted({ type: "SYNC_NOW" });
  assert.strictEqual(rA4.sourceId, rA1.sourceId);
  accA.email = "alice@work.dev";
  accA.id = "gaia-alice-1";
  const rA5 = await sendARestarted({ type: "SYNC_NOW" });
  assert.strictEqual(rA5.sourceId, rA1.sourceId);

  console.log(JSON.stringify({ ok: true, idA: rA1.sourceId, idB: rB1.sourceId }));
})().catch((e) => { console.error(e); process.exit(1); });
"""
        env = dict(os.environ, BG_CODE=bg_patched)
        out = subprocess.check_output([node, "-e", node_script], env=env, text=True, timeout=15)
        parsed = json.loads(out.strip())
        self.assertTrue(parsed["ok"])

        # Verify both independent profiles are persisted on disk and reported by /health
        _, health = http_json(f"{base_url}/health")
        self.assertEqual(health["accountsCount"], 2)
        ids = {a["sourceId"] for a in health["accounts"]}
        self.assertEqual(ids, {parsed["idA"], parsed["idB"]})

    def test_http_background_triggers_skip_unchanged_snapshot_writes(self):
        base_url, _ = self.start_bridge_server()

        # 1. Initial v2 write
        base_payload = {
            "schemaVersion": 2,
            "browser": "chrome",
            "profileId": "prof_issue50_noop",
            "profileName": "Work",
            "accountEmail": "issue50@example.com",
            "accountId": "gaia-50",
            "autoSync": True,
            "extensionVersion": "0.2.0",
            "syncedAt": 1797673300000,
            "bookmarks": make_tree([{"id": "1", "title": "One", "url": "https://one.dev"}]),
        }
        _, first = http_json(f"{base_url}/api/v2/inject", {**base_payload, "trigger": "manual"})
        self.assertFalse(first["unchanged"])
        snap_path = self.injected_dir / f"{first['storageKey']}.json"
        mtime_1 = snap_path.stat().st_mtime_ns
        recv_1 = first["receivedAt"]
        sync_1 = first["syncedAt"]

        time.sleep(0.02)

        # 2. Background triggers (auto / startup / alarm) with identical semantics must NOT rewrite or advance timestamps
        for trig in ("auto", "startup", "alarm"):
            _, resp = http_json(
                f"{base_url}/api/v2/inject",
                {**base_payload, "trigger": trig, "syncedAt": sync_1 + 60_000},
            )
            self.assertTrue(resp["unchanged"], trig)
            self.assertEqual(resp["syncedAt"], sync_1, trig)
            self.assertEqual(resp["receivedAt"], recv_1, trig)
            self.assertEqual(snap_path.stat().st_mtime_ns, mtime_1, trig)

        # 3. Manual trigger with identical semantics still refreshes timestamps
        _, manual_again = http_json(
            f"{base_url}/api/v2/inject",
            {**base_payload, "trigger": "manual", "syncedAt": sync_1 + 120_000},
        )
        self.assertFalse(manual_again["unchanged"])
        self.assertEqual(manual_again["syncedAt"], sync_1 + 120_000)
        mtime_2 = snap_path.stat().st_mtime_ns
        sync_2 = manual_again["syncedAt"]

        time.sleep(0.02)

        # 4. Background trigger with an actual bookmark change writes normally
        _, changed = http_json(
            f"{base_url}/api/v2/inject",
            {
                **base_payload,
                "trigger": "auto",
                "syncedAt": sync_2 + 60_000,
                "bookmarks": make_tree([
                    {"id": "1", "title": "One", "url": "https://one.dev"},
                    {"id": "2", "title": "Two", "url": "https://two.dev"},
                ]),
            },
        )
        self.assertFalse(changed["unchanged"])
        self.assertEqual(changed["bookmarkCount"], 2)
        self.assertEqual(changed["syncedAt"], sync_2 + 60_000)
        self.assertGreaterEqual(snap_path.stat().st_mtime_ns, mtime_2)

        # 5. Legacy v1 payload with alarm trigger and identical content skips rewrite
        v1_payload = {
            "schemaVersion": 1,
            "browser": "chrome",
            "profileName": "Legacy",
            "accountEmail": "legacy50@example.com",
            "syncedAt": 1797673400000,
            "bookmarks": make_tree([{"id": "l1", "title": "L1", "url": "https://l1.dev"}]),
        }
        _, v1_first = http_json(f"{base_url}/api/inject", {**v1_payload, "trigger": "manual"})
        v1_path = self.injected_dir / f"{v1_first['storageKey']}.json"
        v1_mtime = v1_path.stat().st_mtime_ns
        time.sleep(0.02)
        _, v1_alarm = http_json(f"{base_url}/api/inject", {**v1_payload, "trigger": "alarm", "syncedAt": 1797673500000})
        self.assertTrue(v1_alarm["unchanged"])
        self.assertEqual(v1_path.stat().st_mtime_ns, v1_mtime)

        # 6. Pending needs_review with unchanged alarm trigger does NOT rewrite snapshot or migrations/state.json
        legacy_amb = {
            "schemaVersion": 1,
            "browser": "chrome",
            "profileName": "默认账号",
            "syncedAt": 1797673000000,
            "bookmarks": make_tree([{"id": "amb1", "title": "Amb", "url": "https://amb.dev"}]),
        }
        (self.injected_dir / "chrome_legacy_amb50.json").write_text(json.dumps(legacy_amb), "utf-8")
        amb_v2 = {
            "schemaVersion": 2,
            "browser": "chrome",
            "profileId": "prof_amb50",
            "profileName": "默认账号",
            "syncedAt": 1797673600000,
            "bookmarks": make_tree([{"id": "n1", "title": "New", "url": "https://new.dev"}]),
        }
        _, amb_1 = http_json(f"{base_url}/api/v2/inject", {**amb_v2, "trigger": "manual"})
        self.assertEqual(amb_1["migration"]["status"], "needs_review")
        amb_path = self.injected_dir / f"{amb_1['storageKey']}.json"
        state_path = self.injected_dir / "migrations" / "state.json"
        amb_mtime = amb_path.stat().st_mtime_ns
        state_mtime = state_path.stat().st_mtime_ns
        time.sleep(0.02)
        _, amb_2 = http_json(f"{base_url}/api/v2/inject", {**amb_v2, "trigger": "alarm", "syncedAt": 1797673700000})
        self.assertTrue(amb_2["unchanged"])
        self.assertEqual(amb_path.stat().st_mtime_ns, amb_mtime)
        self.assertEqual(state_path.stat().st_mtime_ns, state_mtime)

        # 7. Unchanged background triggers and repeated /health pings do NOT churn extension-connection.json or extension-runtime.json
        conn_path = self.injected_dir.parent / "extension-connection.json"
        rt_path = self.injected_dir.parent / "extension-runtime.json"
        _, _ = http_json(f"{base_url}/health?client=extension&browser=chrome&extVersion=0.2.0")
        conn_mtime_1 = conn_path.stat().st_mtime_ns
        rt_mtime_1 = rt_path.stat().st_mtime_ns
        conn_before = json.loads(conn_path.read_text("utf-8"))
        time.sleep(0.02)
        _, _ = http_json(f"{base_url}/health?client=extension&browser=chrome&extVersion=0.2.0")
        _, noop_alarm = http_json(
            f"{base_url}/api/v2/inject",
            {
                **base_payload,
                "trigger": "alarm",
                "syncedAt": sync_2 + 180_000,
                "bookmarks": make_tree([
                    {"id": "1", "title": "One", "url": "https://one.dev"},
                    {"id": "2", "title": "Two", "url": "https://two.dev"},
                ]),
            },
        )
        self.assertTrue(noop_alarm["unchanged"])
        self.assertEqual(conn_path.stat().st_mtime_ns, conn_mtime_1)
        self.assertEqual(rt_path.stat().st_mtime_ns, rt_mtime_1)
        self.assertEqual(json.loads(conn_path.read_text("utf-8")), conn_before)

    def test_extension_background_triggers_for_startup_and_alarm(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("node not installed")
        bg_source = (ROOT / "extension/background.js").read_text("utf-8")
        node_script = r"""
const assert = require("assert");
const bgCode = process.env.BG_CODE;
let onStartup = null;
let onAlarm = null;
const triggers = [];
const badgeCalls = [];
const stored = { profileId: "prof_trig", autoSync: true, lastSyncAt: 1000 };
const chrome = {
  runtime: {
    lastError: null,
    getManifest: () => ({ version: "0.2.0" }),
    onInstalled: { addListener() {} },
    onStartup: { addListener(fn) { onStartup = fn; } },
    onMessage: { addListener() {} },
  },
  alarms: { create() {}, onAlarm: { addListener(fn) { onAlarm = fn; } } },
  bookmarks: {
    onCreated: { addListener() {} },
    onChanged: { addListener() {} },
    onRemoved: { addListener() {} },
    onMoved: { addListener() {} },
    getTree(cb) { cb([]); },
  },
  identity: { getProfileUserInfo(a, b) { (typeof a === "function" ? a : b)({ email: "", id: "" }); } },
  storage: {
    local: {
      async get() { return { ...stored }; },
      async set(patch) { Object.assign(stored, patch); },
    },
  },
  action: {
    async setBadgeBackgroundColor() {},
    async setBadgeText(arg) { badgeCalls.push(arg.text); },
  },
};
const fakeFetch = async (_url, init) => {
  const body = JSON.parse(init.body);
  triggers.push(body.trigger);
  return {
    ok: true,
    status: 200,
    async json() {
      return {
        ok: true,
        unchanged: true,
        syncedAt: 1000,
        bookmarkCount: 0,
        migration: { status: "none" },
      };
    },
  };
};
const fn = new Function("chrome", "navigator", "fetch", "setTimeout", "clearTimeout", "importScripts", "getXStatus", bgCode);
fn(chrome, { userAgent: "Mozilla/5.0 Chrome/131.0.0.0" }, fakeFetch, () => 1, () => {}, () => {}, async () => null);
(async () => {
  await onStartup();
  await onAlarm({ name: "zbin-chrom-periodic-sync" });
  assert.deepStrictEqual(triggers, ["startup", "alarm"]);
  // Unchanged background triggers must preserve prior lastSyncAt and never flash toolbar badge
  assert.strictEqual(stored.lastSyncAt, 1000);
  assert.deepStrictEqual(badgeCalls, []);
})().catch((e) => { console.error(e); process.exit(1); });
"""
        subprocess.check_output([node, "-e", node_script], env=dict(os.environ, BG_CODE=bg_source), text=True, timeout=10)


if __name__ == "__main__":
    unittest.main()
