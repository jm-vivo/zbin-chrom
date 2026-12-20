import { describe, expect, test } from "nsh/test";
import {
  EXTENSION_ICON_PNG_BASE64,
  EXTENSION_TEXT_FILES,
} from "./extension-bundle";

describe("extension-bundle", () => {
  test("embeds a complete valid Manifest V3 extension package with persistent profile identity", () => {
    const fileNames = Object.keys(EXTENSION_TEXT_FILES);
    expect(fileNames).toContain("manifest.json");
    expect(fileNames).toContain("background.js");
    expect(fileNames).toContain("popup.html");
    expect(fileNames).toContain("popup.js");
    expect(fileNames).toContain("使用说明.txt");

    const manifest = JSON.parse(EXTENSION_TEXT_FILES["manifest.json"]!) as {
      manifest_version: number;
      version: string;
      permissions: string[];
      host_permissions: string[];
      background: { service_worker: string };
    };
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.version).toBe("0.3.0");
    expect(manifest.permissions).toContain("bookmarks");
    expect(manifest.permissions).toContain("identity");
    expect(manifest.permissions).toContain("identity.email");
    expect(manifest.permissions).toContain("storage");
    expect(manifest.host_permissions).toContain("http://127.0.0.1:49271/*");
    expect(manifest.background.service_worker).toBe("background.js");

    const bg = EXTENSION_TEXT_FILES["background.js"]!;
    expect(bg).toContain("getOrCreateProfileId");
    expect(bg).toContain("schemaVersion: 2");
    expect(bg).toContain("profileId");
    expect(bg).toContain("chrome.storage.local");

    const popupHtml = EXTENSION_TEXT_FILES["popup.html"]!;
    expect(popupHtml).toContain("profileIdLabel");
    expect(popupHtml).toContain("status-msg.warn");

    const popupJs = EXTENSION_TEXT_FILES["popup.js"]!;
    expect(popupJs).toContain("formatShortProfileId");
    expect(popupJs).toContain("needs_review");
    expect(popupJs).toContain("pendingMigrationsCount");

    // Embedded icon128.png starts with PNG magic header in base64 ("iVBORw")
    expect(EXTENSION_ICON_PNG_BASE64.startsWith("iVBORw")).toBe(true);
  });
});
