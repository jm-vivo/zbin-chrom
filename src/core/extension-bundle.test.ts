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
  });

  test("clearly labels extension auto-send separately from desktop library visibility with failure rollback", () => {
    const popupHtml = EXTENSION_TEXT_FILES["popup.html"]!;
    const popupJs = EXTENSION_TEXT_FILES["popup.js"]!;
    const backgroundJs = EXTENSION_TEXT_FILES["background.js"]!;

    expect(popupHtml).toContain("自动发送更新");
    expect(popupHtml).toContain("在书签库中显示");
    expect(popupHtml).not.toContain("书签变动自动联网同步");

    expect(popupJs).toContain("SET_AUTO_SYNC");
    expect(popupJs).toContain("autoSyncCheck.checked = prevEnabled");
    expect(popupJs).toContain("切换「自动发送更新」失败");

    expect(backgroundJs).toContain("SET_AUTO_SYNC");
    expect(backgroundJs).toContain(".catch((err) =>");
  });
});
