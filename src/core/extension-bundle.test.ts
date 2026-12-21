import fs from "fs/promises";
import { join } from "path";
import process from "process";
import { describe, expect, test } from "nsh/test";
import {
  EXTENSION_BUNDLE_VERSION,
  EXTENSION_ICON_PNG_BASE64,
  EXTENSION_TEXT_FILES,
  materializeExtensionBundle,
  readDiskExtensionVersion,
} from "./extension-bundle";
import { compareVersions, DESKTOP_APP_VERSION } from "./extension-compat";

function extractPopupI18nKeys(popupJs: string, locale: "zh-CN" | "en"): string[] {
  const blockMatch =
    locale === "zh-CN"
      ? /"zh-CN":\s*\{([\s\S]*?)\n  \},\n  en:/.exec(popupJs)
      : /\n  en:\s*\{([\s\S]*?)\n  \},\n\};/.exec(popupJs);
  if (!blockMatch) return [];
  const keys: string[] = [];
  for (const line of blockMatch[1]!.split(/\r?\n/)) {
    const m = /^    ([A-Za-z0-9_]+):/.exec(line);
    if (m) keys.push(m[1]!);
  }
  return keys.sort();
}

describe("extension-bundle", () => {
  test("embeds a complete valid Manifest V3 extension package with localization", () => {
    const fileNames = Object.keys(EXTENSION_TEXT_FILES);
    expect(fileNames).toContain("manifest.json");
    expect(fileNames).toContain("background.js");
    expect(fileNames).toContain("popup.html");
    expect(fileNames).toContain("popup.js");
    expect(fileNames).toContain("_locales/zh_CN/messages.json");
    expect(fileNames).toContain("_locales/en/messages.json");
    expect(fileNames).toContain("使用说明.txt");

    const manifest = JSON.parse(EXTENSION_TEXT_FILES["manifest.json"]!) as {
      manifest_version: number;
      version: string;
      default_locale: string;
      permissions: string[];
      host_permissions: string[];
      background: { service_worker: string };
      action: { default_icon?: Record<string, string> };
      icons: Record<string, string>;
    };
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.version).toBe(EXTENSION_BUNDLE_VERSION);
    expect(manifest.default_locale).toBe("zh_CN");
    expect(manifest.permissions).toContain("bookmarks");
    expect(manifest.permissions).toContain("identity");
    expect(manifest.permissions).toContain("identity.email");
    expect(manifest.host_permissions).toContain("http://127.0.0.1:49271/*");
    expect(manifest.background.service_worker).toBe("background.js");
    expect(manifest.icons["128"]).toBe("icon128.png");
    expect(manifest.action.default_icon?.["128"]).toBe("icon128.png");

    // Embedded icon128.png starts with PNG magic header in base64 ("iVBORw")
    expect(EXTENSION_ICON_PNG_BASE64.startsWith("iVBORw")).toBe(true);
    expect(compareVersions(EXTENSION_BUNDLE_VERSION, DESKTOP_APP_VERSION)).not.toBe(
      Number.NaN,
    );
  });

  test("enforces theme colors, icon reference, version reporting, and bilingual key parity", () => {
    const popupHtml = EXTENSION_TEXT_FILES["popup.html"]!;
    const popupJs = EXTENSION_TEXT_FILES["popup.js"]!;
    const backgroundJs = EXTENSION_TEXT_FILES["background.js"]!;

    // Current light blue-white & dark slate-blue theme colors
    expect(popupHtml).toContain("#EAF1FC");
    expect(popupHtml).toContain("#FFFFFF");
    expect(popupHtml).toContain("#2F66F6");
    expect(popupHtml).toContain("#111827");
    expect(popupHtml).toContain("#1E293B");
    expect(popupHtml).toContain("#60A5FA");
    expect(popupHtml).toContain('src="icon128.png"');
    expect(backgroundJs).toContain('BADGE_COLOR = "#2F66F6"');

    // Legacy Cyanotype colors must not reappear in active extension files
    for (const legacyHex of ["#083884", "#F8F2E4", "#D4C7AA", "#FBF7EC"]) {
      expect(popupHtml).not.toContain(legacyHex);
      expect(backgroundJs).not.toContain(legacyHex);
    }

    // Background worker reports loaded extension version on /health and /api/inject
    expect(backgroundJs).toContain("getExtensionVersion()");
    expect(backgroundJs).toContain("extVersion");
    expect(backgroundJs).toContain("extensionVersion");

    // MV3 _locales key parity
    const zhMsg = JSON.parse(
      EXTENSION_TEXT_FILES["_locales/zh_CN/messages.json"]!,
    ) as Record<string, { message: string }>;
    const enMsg = JSON.parse(
      EXTENSION_TEXT_FILES["_locales/en/messages.json"]!,
    ) as Record<string, { message: string }>;
    expect(Object.keys(zhMsg).sort()).toEqual(Object.keys(enMsg).sort());

    // Popup I18N dictionary key parity
    const popupZhKeys = extractPopupI18nKeys(popupJs, "zh-CN");
    const popupEnKeys = extractPopupI18nKeys(popupJs, "en");
    expect(popupZhKeys.length).toBeGreaterThan(20);
    expect(popupZhKeys).toEqual(popupEnKeys);
  });

  test("materializes extension bundle including _locales and reads disk version", async () => {
    const tmpBase = process.dataDir
      ? join(process.dataDir, `ext-test-${Date.now()}`)
      : null;
    if (!tmpBase) {
      expect(await readDiskExtensionVersion(null)).toBeNull();
      return;
    }
    const target = await materializeExtensionBundle(tmpBase);
    expect(target).toBe(join(tmpBase, "chrome-extension"));
    expect(await readDiskExtensionVersion(tmpBase)).toBe(EXTENSION_BUNDLE_VERSION);
    expect(await fs.exists(join(target!, "_locales", "zh_CN", "messages.json"))).toBe(
      true,
    );
    expect(await fs.exists(join(target!, "_locales", "en", "messages.json"))).toBe(
      true,
    );
    expect(await fs.exists(join(target!, "icon128.png"))).toBe(true);
  });
});
