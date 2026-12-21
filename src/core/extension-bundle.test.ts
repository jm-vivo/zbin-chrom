import { describe, expect, test } from "nsh/test";
import {
  EXTENSION_ICON_PNG_BASE64,
  EXTENSION_TEXT_FILES,
} from "./extension-bundle";

describe("extension-bundle", () => {
  test("embeds a complete valid Manifest V3 extension package", () => {
    const fileNames = Object.keys(EXTENSION_TEXT_FILES);
    expect(fileNames).toContain("manifest.json");
    expect(fileNames).toContain("background.js");
    expect(fileNames).toContain("popup.html");
    expect(fileNames).toContain("popup.js");
    expect(fileNames).toContain("使用说明.txt");

    const manifest = JSON.parse(EXTENSION_TEXT_FILES["manifest.json"]!) as {
      manifest_version: number;
      permissions: string[];
      host_permissions: string[];
      background: { service_worker: string };
    };
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.permissions).toContain("bookmarks");
    expect(manifest.permissions).toContain("identity");
    expect(manifest.permissions).toContain("identity.email");
    expect(manifest.host_permissions).toContain("http://127.0.0.1:49271/*");
    expect(manifest.background.service_worker).toBe("background.js");

    // Embedded icon128.png starts with PNG magic header in base64 ("iVBORw")
    expect(EXTENSION_ICON_PNG_BASE64.startsWith("iVBORw")).toBe(true);

    // Install guide lists only verified Chrome/Edge paths and file-import fallback for other browsers
    const guide = EXTENSION_TEXT_FILES["使用说明.txt"]!;
    expect(guide).toContain("chrome://extensions");
    expect(guide).toContain("edge://extensions");
    expect(guide).toContain("其他浏览器（未验证）");
    expect(guide).toContain(".html");
    expect(guide).toContain("已收到第一批书签");

    // Background worker reports extension connection heartbeat with browser kind
    expect(EXTENSION_TEXT_FILES["background.js"]).toContain(
      "/health?client=extension&browser=",
    );
  });
});
