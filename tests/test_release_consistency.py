import base64
import hashlib
import json
import os
import re
import socket
import subprocess
import tempfile
import time
import unittest
from pathlib import Path
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent.parent


def parse_yaml_leaf_keys(text: str) -> list[str]:
    keys: list[str] = []
    stack: list[str] = []
    for raw in text.splitlines():
        if not raw.strip() or raw.lstrip().startswith("#"):
            continue
        m = re.match(r"^( *)([A-Za-z0-9_-]+):(.*)$", raw)
        if not m:
            continue
        level = len(m.group(1)) // 2
        stack = stack[:level]
        stack.append(m.group(2))
        if m.group(3).strip():
            keys.append(".".join(stack))
    return sorted(keys)


def extract_popup_keys(popup_js: str, locale: str) -> list[str]:
    if locale == "zh-CN":
        m = re.search(r'"zh-CN":\s*\{([\s\S]*?)\n  \},\n  en:', popup_js)
    else:
        m = re.search(r"\n  en:\s*\{([\s\S]*?)\n  \},\n\};", popup_js)
    assert m, f"Missing {locale} dictionary in extension/popup.js"
    return sorted(re.findall(r"^    ([A-Za-z0-9_]+):", m.group(1), re.M))


def extract_ts_string_dict(bundle_ts: str) -> dict[str, str]:
    block = re.search(
        r"export const EXTENSION_TEXT_FILES: Record<string, string> = \{([\s\S]*?)\n\};",
        bundle_ts,
    )
    assert block, "Missing EXTENSION_TEXT_FILES in src/core/extension-bundle.ts"
    entries: dict[str, str] = {}
    for line in block.group(1).splitlines():
        line = line.strip()
        if not line:
            continue
        if line.endswith(","):
            line = line[:-1]
        sep = line.index('": ')
        key = json.loads(line[: sep + 1])
        val = json.loads(line[sep + 3 :])
        entries[key] = val
    return entries


def extract_bridge_python_script() -> str:
    src = (ROOT / "src/core/account-bridge.ts").read_text(encoding="utf-8")
    m = re.search(r"export const BRIDGE_PYTHON_SCRIPT = `\n([\s\S]*?)\n`\.trim\(\);", src)
    assert m, "Missing BRIDGE_PYTHON_SCRIPT"
    return m.group(1)


def find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


class ReleaseConsistencyTest(unittest.TestCase):
    def test_extension_bundle_matches_disk_files_and_icon_sha256(self):
        bundle_ts = (ROOT / "src/core/extension-bundle.ts").read_text(encoding="utf-8")
        embedded = extract_ts_string_dict(bundle_ts)

        mirrored = [
            "manifest.json",
            "background.js",
            "popup.html",
            "popup.js",
            "_locales/zh_CN/messages.json",
            "_locales/en/messages.json",
        ]
        for rel in mirrored:
            disk_text = (ROOT / "extension" / rel).read_text(encoding="utf-8")
            self.assertEqual(disk_text, embedded.get(rel), f"Bundle drift in {rel}")

        m_ver = re.search(r'export const EXTENSION_BUNDLE_VERSION = "([^"]+)";', bundle_ts)
        self.assertIsNotNone(m_ver)
        manifest = json.loads((ROOT / "extension/manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(manifest["version"], m_ver.group(1))
        self.assertEqual(manifest["manifest_version"], 3)
        self.assertEqual(manifest["default_locale"], "zh_CN")

        m_icon = re.search(r'export const EXTENSION_ICON_PNG_BASE64 = "([^"]+)";', bundle_ts)
        self.assertIsNotNone(m_icon)
        disk_icon = (ROOT / "extension/icon128.png").read_bytes()
        emb_icon = base64.b64decode(m_icon.group(1))
        self.assertEqual(
            hashlib.sha256(disk_icon).hexdigest(),
            hashlib.sha256(emb_icon).hexdigest(),
        )
        self.assertTrue(disk_icon.startswith(b"\x89PNG\r\n\x1a\n"))

    def test_theme_tokens_brand_names_and_docs_alignment(self):
        theme = json.loads((ROOT / "theme.json").read_text(encoding="utf-8"))
        light = theme["cssVars"]["light"]
        dark = theme["cssVars"]["dark"]
        radius = theme["cssVars"]["theme"]["radius"]

        nsh = json.loads((ROOT / "nsh.json").read_text(encoding="utf-8"))
        compat_ts = (ROOT / "src/core/extension-compat.ts").read_text(encoding="utf-8")
        m_desktop = re.search(r'export const DESKTOP_APP_VERSION = "([^"]+)";', compat_ts)
        self.assertIsNotNone(m_desktop)
        self.assertEqual(nsh["version"], m_desktop.group(1))
        self.assertEqual(nsh["icon"], "assets/icon.png")
        self.assertTrue((ROOT / "assets/icon.svg").exists())
        self.assertTrue((ROOT / "assets/icon.png").exists())

        popup_html = (ROOT / "extension/popup.html").read_text(encoding="utf-8")
        background_js = (ROOT / "extension/background.js").read_text(encoding="utf-8")
        for token_val in (
            light["primary"],
            light["background"],
            light["card"],
            dark["primary"],
            dark["background"],
            dark["card"],
        ):
            self.assertIn(token_val, popup_html)
        self.assertIn(f'BADGE_COLOR = "{light["primary"]}"', background_js)
        self.assertIn('src="icon128.png"', popup_html)

        for legacy in ("#083884", "#F8F2E4", "#D4C7AA", "#FBF7EC"):
            self.assertNotIn(legacy, popup_html)
            self.assertNotIn(legacy, background_js)

        design_doc = (ROOT / "docs/DESIGN_SYSTEM.md").read_text(encoding="utf-8")
        for expected in (light["primary"], light["background"], light["sidebar"], radius):
            self.assertIn(expected, design_doc)

        checklist = (ROOT / "docs/RELEASE_CHECKLIST.md").read_text(encoding="utf-8")
        for expected in ("全新安装", "原地升级", "Dock", "侧边栏", "工具栏", "弹窗", "扩展管理页", "Retina"):
            self.assertIn(expected, checklist)

    def test_locale_key_parity_desktop_and_extension(self):
        zh_yaml = parse_yaml_leaf_keys((ROOT / "locales/zh-CN.yml").read_text(encoding="utf-8"))
        en_yaml = parse_yaml_leaf_keys((ROOT / "locales/en.yml").read_text(encoding="utf-8"))
        self.assertEqual(zh_yaml, en_yaml)

        zh_msg = json.loads((ROOT / "extension/_locales/zh_CN/messages.json").read_text(encoding="utf-8"))
        en_msg = json.loads((ROOT / "extension/_locales/en/messages.json").read_text(encoding="utf-8"))
        self.assertEqual(sorted(zh_msg.keys()), sorted(en_msg.keys()))

        popup_js = (ROOT / "extension/popup.js").read_text(encoding="utf-8")
        self.assertEqual(extract_popup_keys(popup_js, "zh-CN"), extract_popup_keys(popup_js, "en"))

    def test_bridge_script_exposes_locale_and_tracks_extension_version(self):
        script = extract_bridge_python_script()
        port = find_free_port()
        with tempfile.TemporaryDirectory() as tmp:
            injected_dir = Path(tmp) / "injected"
            injected_dir.mkdir()
            cfg_path = Path(tmp) / "bridge-config.json"
            cfg_path.write_text(
                json.dumps(
                    {
                        "locale": "en",
                        "desktopVersion": "0.1.0",
                        "diskExtensionVersion": "0.2.3",
                        "minExtensionVersion": "0.2.0",
                        "schemaVersion": 1,
                    }
                ),
                encoding="utf-8",
            )
            proc = subprocess.Popen(
                ["python3", "-c", script, str(injected_dir), str(port)],
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
            )
            try:
                line = proc.stdout.readline()
                self.assertIn('"listening"', line)

                with urlopen(f"http://127.0.0.1:{port}/health?extVersion=0.2.0&browser=chrome", timeout=5) as resp:
                    health = json.loads(resp.read().decode("utf-8"))
                self.assertTrue(health["ok"])
                self.assertEqual(health["locale"], "en")
                self.assertEqual(health["desktopVersion"], "0.1.0")
                self.assertEqual(health["diskExtensionVersion"], "0.2.3")
                self.assertEqual(health["minExtensionVersion"], "0.2.0")

                rt_path = Path(tmp) / "extension-runtime.json"
                self.assertTrue(rt_path.exists())
                rt = json.loads(rt_path.read_text(encoding="utf-8"))
                self.assertEqual(rt["version"], "0.2.0")
                self.assertEqual(rt["browser"], "chrome")

                inject_payload = json.dumps(
                    {
                        "schemaVersion": 1,
                        "extensionVersion": "0.2.3",
                        "browser": "chrome",
                        "profileName": "Work",
                        "accountEmail": "alice@example.com",
                        "syncedAt": int(time.time() * 1000),
                        "bookmarks": [
                            {"id": "0", "title": "", "children": [{"id": "1", "title": "Bookmarks bar", "children": [{"id": "2", "title": "Example", "url": "https://example.com"}]}]}
                        ],
                    }
                ).encode("utf-8")
                req = Request(
                    f"http://127.0.0.1:{port}/api/inject",
                    data=inject_payload,
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urlopen(req, timeout=5) as resp:
                    res = json.loads(resp.read().decode("utf-8"))
                self.assertTrue(res["ok"])
                self.assertEqual(res["bookmarkCount"], 1)

                rt_after = json.loads(rt_path.read_text(encoding="utf-8"))
                self.assertEqual(rt_after["version"], "0.2.3")

                with urlopen(f"http://127.0.0.1:{port}/health", timeout=5) as resp:
                    health_after = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(health_after["accounts"][0]["extensionVersion"], "0.2.3")
            finally:
                proc.terminate()
                proc.wait(timeout=5)


if __name__ == "__main__":
    unittest.main()
