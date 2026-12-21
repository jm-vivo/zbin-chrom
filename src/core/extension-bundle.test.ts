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
      action: { default_title: string };
    };
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.permissions).toContain("bookmarks");
    expect(manifest.permissions).toContain("identity");
    expect(manifest.permissions).toContain("identity.email");
    expect(manifest.host_permissions).toContain("http://127.0.0.1:49271/*");
    expect(manifest.background.service_worker).toBe("background.js");
    expect(manifest.action.default_title).toContain("同步当前账号书签");

    // Embedded icon128.png starts with PNG magic header in base64 ("iVBORw")
    expect(EXTENSION_ICON_PNG_BASE64.startsWith("iVBORw")).toBe(true);
  });

  test("uses unified Issue #28 terminology and one-way read-only local scope", () => {
    const combined = Object.values(EXTENSION_TEXT_FILES).join("\n");
    expect(combined).toContain("同步当前账号书签");
    expect(combined).toContain("刷新书签库");
    expect(combined).toContain("单向");
    expect(combined).toContain("只读");
    expect(combined).toContain("127.0.0.1:49271");
    expect(combined).not.toContain("一键注入");
    expect(combined).not.toContain("联网实时同步");
  });
});
