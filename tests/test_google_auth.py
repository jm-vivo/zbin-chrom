"""Offline Gemini fixtures. Run with python3 tests/test_google_auth.py."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest

SOURCE = (Path(__file__).resolve().parents[1] / "src/core/ai-runner.ts").read_text()
WORKER = re.search(r"const UNIFIED_AI_WORKER_PY = `(.*?)`\.trim", SOURCE, re.S)[1].replace("\\\\", "\\")

CLI = r'''#!/usr/bin/env python3
import json, os, sys
from pathlib import Path

profile = Path(os.environ["GEMINI_CLI_HOME"])
assert "GEMINI_API_KEY" not in os.environ
assert "GOOGLE_APPLICATION_CREDENTIALS" not in os.environ
assert os.environ["NO_BROWSER"] == "true"
if "--version" in sys.argv:
    print("0.74.1")
elif "--list-models" in sys.argv:
    assert "--debug" in sys.argv
    if profile.name == "invalid":
        print("Failed to refresh auth for models list, falling back to default catalog: invalid_grant PRIVATE", file=sys.stderr)
    elif profile.name == "offline":
        print("Failed to refresh auth for models list: ENOTFOUND PRIVATE", file=sys.stderr)
    elif profile.name != "unknown":
        print("Loaded cached credentials.", file=sys.stderr)
    print("[]")
else:
    assert "-p" in sys.argv
    assert sys.stdin.read() == "example.org"
    if profile.name == "revoked":
        print(json.dumps({"error": {"code": 41, "message": "PRIVATE"}}))
    else:
        print(json.dumps({"response": "1|test|web|" + profile.name + "|example"}))
'''


class GoogleAuthTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.cli = self.root / "Gemini CLI"
        self.cli.write_text(CLI)
        self.cli.chmod(0o700)

    def instance(self, name, token=True):
        home = self.root / name
        folder = home / ".gemini"
        folder.mkdir(parents=True)
        (folder / "settings.json").write_text('{"security":{"auth":{"selectedType":"oauth-personal"}}}')
        (folder / "google_accounts.json").write_text(json.dumps({"active": name + "@example.org"}))
        if token:
            (folder / "oauth_creds.json").write_text('{"refresh_token":"PRIVATE"}')
        return dict(id=name, kind="google", binaryPath=str(self.cli), configDir=str(home))

    def worker(self, mode, arg):
        env = dict(HOME=str(self.root), PATH=os.environ["PATH"],
                   GEMINI_API_KEY="PRIVATE", GOOGLE_APPLICATION_CREDENTIALS="PRIVATE")
        output = subprocess.check_output([sys.executable, "-c", WORKER, mode, arg],
                                         cwd=self.root, env=env, text=True, timeout=12)
        self.assertNotIn("PRIVATE", output)
        return [json.loads(line) for line in output.splitlines()]

    def test_profiles_and_fallback_catalog(self):
        instances = [self.instance(name) for name in ("one", "two", "invalid", "offline", "unknown")]
        missing = self.instance("cancelled", token=False)
        # A credential at the wrong level must not count.
        (self.root / "cancelled/oauth_creds.json").write_text('{"refresh_token":"PRIVATE"}')
        instances.append(missing)
        results, = self.worker("probe", json.dumps(instances))
        self.assertEqual([r["authStatus"] for r in results], [
            "authenticated", "authenticated", "unauthenticated", "check_failed",
            "check_failed", "unauthenticated"])
        self.assertEqual([r["identity"] for r in results if r["ready"]],
                         ["one@example.org", "two@example.org"])

    def test_explicit_instance_and_runtime_revocation(self):
        for name in ("two", "revoked"):
            job = dict(workDir=str(self.root), instances=[self.instance(name)],
                       batches=[dict(index=0, prompt="example.org")])
            path = self.root / "job.json"
            path.write_text(json.dumps(job))
            events = self.worker("batches", str(path))
            if name == "two":
                self.assertTrue(events[0]["ok"])
                self.assertIn("|two|", events[0]["output"])
            else:
                self.assertEqual(events[0]["event"], "google-auth-error")
                self.assertEqual(events[0]["id"], "revoked")
                self.assertFalse(events[1]["ok"])


if __name__ == "__main__":
    unittest.main()
