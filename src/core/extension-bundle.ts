import fs from "fs/promises";
import { join } from "path";
import process from "process";
import background from "../../extension/background.js?url";
import xBookmarks from "../../extension/x-bookmarks.js?url";
import icon16 from "../../extension/icon16.png?url";
import icon24 from "../../extension/icon24.png?url";
import icon32 from "../../extension/icon32.png?url";
import icon48 from "../../extension/icon48.png?url";
import icon128 from "../../extension/icon128.png?url";
import manifest from "../../extension/manifest.json?url";
import styles from "../../extension/popup.css?url";
import popup from "../../extension/popup.html?url";
import script from "../../extension/popup.js?url";
import instructions from "../../extension/install.txt?url";
import localeZh from "../../extension/_locales/zh_CN/messages.json?url";
import localeEn from "../../extension/_locales/en/messages.json?url";

export const EXTENSION_BUNDLE_VERSION = "0.4.0";

// NSH ships these files as local assets, including in the standalone .app.
// Write the manifest last so an interrupted upgrade can be retried.
const assets = {
  "background.js": background,
  "x-bookmarks.js": xBookmarks,
  "icon16.png": icon16,
  "icon24.png": icon24,
  "icon32.png": icon32,
  "icon48.png": icon48,
  "icon128.png": icon128,
  "popup.css": styles,
  "popup.html": popup,
  "popup.js": script,
  "_locales/zh_CN/messages.json": localeZh,
  "_locales/en/messages.json": localeEn,
  "使用说明.txt": instructions,
  "manifest.json": manifest,
};

export async function loadExtensionBundle() {
  return Promise.all(Object.entries(assets).map(async ([name, url]) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Missing extension asset: ${name}`);
    return [name, new Uint8Array(await response.arrayBuffer())] as const;
  }));
}

export async function materializeExtensionBundle(
  dataDirOverride?: string | null,
): Promise<string | null> {
  const base = dataDirOverride ?? process.dataDir;
  if (!base?.trim()) return null;

  const files = await loadExtensionBundle();
  const targetDir = join(base, "chrome-extension");
  // Opening the install folder must not downgrade a separately updated plugin.
  const file = join(targetDir, "manifest.json");
  if (await fs.exists(file)) {
    const installed = JSON.parse(await fs.readFile(file, "utf8"));
    const bundled = JSON.parse(new TextDecoder().decode(Object.fromEntries(files)["manifest.json"]));
    if (needsExtensionUpdate(bundled, installed)) return targetDir;
  }
  await fs.mkdir(targetDir, { recursive: true });
  for (const [name, content] of files) {
    const dest = join(targetDir, name);
    const parent = join(dest, "..");
    await fs.mkdir(parent, { recursive: true });
    await fs.writeFile(dest, content);
  }
  return targetDir;
}

export async function readDiskExtensionVersion(
  dataDirOverride?: string | null,
): Promise<string | null> {
  const base = dataDirOverride ?? process.dataDir;
  if (!base?.trim()) return null;
  try {
    const manifestPath = join(base, "chrome-extension", "manifest.json");
    if (!(await fs.exists(manifestPath))) return null;
    const parsed = JSON.parse(await fs.readFile(manifestPath, "utf8")) as {
      version?: unknown;
    };
    return typeof parsed.version === "string" && parsed.version.trim()
      ? parsed.version.trim()
      : null;
  } catch {
    return null;
  }
}

interface ExtensionManifest {
  name: string;
  version: string;
}

export function needsExtensionUpdate(installed: ExtensionManifest, bundled: ExtensionManifest) {
  if (installed.name !== bundled.name || ![installed.version, bundled.version].every(v => /^\d+(\.\d+){0,3}$/.test(v))) {
    return false;
  }
  const current = installed.version.split(".").map(Number);
  const next = bundled.version.split(".").map(Number);
  for (let i = 0; i < 4; i++) {
    const diff = (next[i] ?? 0) - (current[i] ?? 0);
    if (diff !== 0) return diff > 0;
  }
  return false;
}

// Only refresh an existing copy in our own data directory. First install stays opt-in.
export async function refreshInstalledExtension() {
  if (!process.dataDir) return;
  const file = join(process.dataDir, "chrome-extension", "manifest.json");
  if (!(await fs.exists(file))) return;
  const installed = JSON.parse(await fs.readFile(file, "utf8"));
  const bundled = await (await fetch(manifest)).json() as ExtensionManifest;
  if (needsExtensionUpdate(installed, bundled)) await materializeExtensionBundle();
}
