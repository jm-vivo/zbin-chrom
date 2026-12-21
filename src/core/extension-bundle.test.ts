import { token } from "nsh";
import { describe, expect, test } from "nsh/test";
import { loadExtensionBundle, needsExtensionUpdate } from "./extension-bundle";

describe("extension-bundle", () => {
  test("upgrades only older, matching extensions and compares version numbers numerically", () => {
    const bundled = { name: "书签中枢", version: "0.2.10" };
    const needsUpdate = (version: string, name = bundled.name) =>
      needsExtensionUpdate({ name, version }, bundled);
    expect(needsUpdate("0.2.9")).toBe(true);
    expect(needsUpdate("0.2.10.0")).toBe(false);
    expect(needsUpdate("0.2.10.1")).toBe(false);
    expect(needsExtensionUpdate({ ...bundled, version: "0.3.1" }, { ...bundled, version: "0.3.1.2" })).toBe(true);
    expect(needsUpdate("0.3.0")).toBe(false);
    expect(needsUpdate("invalid")).toBe(false);
    expect(needsUpdate("0.2.0", "another extension")).toBe(false);
  });

  test("ships the working MV3 popup and its local assets in the desktop app", async () => {
    const files = Object.fromEntries(await loadExtensionBundle());
    const text = (name: string) => new TextDecoder().decode(files[name]);
    const manifest = JSON.parse(text("manifest.json"));

    expect(manifest.manifest_version).toBe(3);
    expect(needsExtensionUpdate({ name: "书签中枢 · 多账号一键同步", version: "0.2.1" }, manifest)).toBe(true);
    expect(needsExtensionUpdate({ name: manifest.name, version: "0.3.0" }, manifest)).toBe(true);
    expect(manifest.permissions).toContain("bookmarks");
    expect(manifest.permissions).toContain("identity");
    expect(manifest.permissions).toContain("identity.email");
    expect(manifest.permissions).toContain("activeTab");
    expect(manifest.permissions).toContain("scripting");
    expect(manifest.host_permissions).toEqual(["http://127.0.0.1:49271/*"]);
    expect(manifest.optional_host_permissions).toEqual(["https://x.com/*"]);
    expect(text("background.js")).toContain("getOrCreateProfileId");
    expect(text("background.js")).toContain("schemaVersion: 2");
    expect(text("popup.js")).toContain("account.profileId !== current.profileId");
    expect(manifest.background.service_worker).toBe("background.js");
    expect(text(manifest.background.service_worker)).toContain("GET_STATUS");
    expect(text(manifest.background.service_worker)).toContain('importScripts("x-bookmarks.js")');
    expect(text("x-bookmarks.js")).toContain("/api/x-bookmarks");
    expect(text("popup.js")).toContain("START_X_SYNC");
    expect(text("popup.js")).toContain("STOP_X_SYNC");
    expect(text("使用说明.txt")).toContain("同步 X 书签");
    for (const size of [16, 24, 32, 48, 128]) {
      const path = `icon${size}.png`;
      if (size !== 128) expect(manifest.action.default_icon[size]).toBe(path);
      if (size !== 24) expect(manifest.icons[size]).toBe(path);
      const icon = files[path];
      expect([...icon.slice(0, 4)]).toEqual([137, 80, 78, 71]);
      const header = new DataView(icon.buffer, icon.byteOffset, icon.byteLength);
      expect(header.getUint32(16)).toBe(size);
      expect(header.getUint32(20)).toBe(size);
    }

    const html = text(manifest.action.default_popup);
    expect(html).toContain('href="popup.css"');
    expect(html).toContain('src="icon128.png"');
    expect(html).toContain('src="popup.js"');
    expect(text("popup.js")).toContain("SYNC_NOW");
    expect(text("使用说明.txt")).toContain("同步当前账号书签");
    const css = text("popup.css");
    for (const key of ["primary", "background", "card", "foreground", "border", "muted-foreground", "input", "accent", "accent-foreground", "mist"] as const) {
      const color = css.match(new RegExp(`--${key}:\\s*(#[0-9a-f]{6});`, "i"))?.[1];
      // NSH adds an opaque alpha channel to theme colors.
      expect(color?.toLowerCase()).toBe(token(key).slice(0, 7).toLowerCase());
    }
    expect(css).toContain(`--radius: ${token("radius")}px`);

    // Install guide lists only verified Chrome/Edge paths and file-import fallback for other browsers
    const guide = text("使用说明.txt");
    expect(guide).toContain("chrome://extensions");
    expect(guide).toContain("edge://extensions");
    expect(guide).toContain("其他浏览器（未验证）");
    expect(guide).toContain(".html");
    expect(guide).toContain("已收到第一批书签");

    // Background worker reports extension connection heartbeat with browser kind
    expect(text("background.js")).toContain(
      "/health?client=extension&browser=",
    );
  });

  test("uses unified Issue #28 terminology and one-way read-only local scope", async () => {
    const files = Object.fromEntries(await loadExtensionBundle());
    const manifest = JSON.parse(new TextDecoder().decode(files["manifest.json"]));
    expect(manifest.action.default_title).toContain("同步当前账号书签");
    const combined = Object.entries(files)
      .filter(([name]) => !name.endsWith(".png"))
      .map(([, buf]) => new TextDecoder().decode(buf))
      .join("\n");
    expect(combined).toContain("同步当前账号书签");
    expect(combined).toContain("刷新书签库");
    expect(combined).toContain("单向");
    expect(combined).toContain("只读");
    expect(combined).toContain("127.0.0.1:49271");
    expect(combined).not.toContain("一键注入");
    expect(combined).not.toContain("联网实时同步");
  });

  test("background.js verifies receiver identity, reports explicit autoSync, and records sync errors", async () => {
    const files = Object.fromEntries(await loadExtensionBundle());
    const bg = new TextDecoder().decode(files["background.js"]);
    expect(bg).toContain('const BRIDGE_APP_ID = "zbin-chrom";');
    expect(bg).toContain("data.app === BRIDGE_APP_ID");
    expect(bg).toContain("autoSync: Boolean(prefs.autoSync)");
    expect(bg).toContain("recordSyncError");
    expect(bg).toContain('"lastError"');
  });

  test("clearly labels extension auto-send separately from desktop library visibility with failure rollback", async () => {
    const files = Object.fromEntries(await loadExtensionBundle());
    const text = (name: string) => new TextDecoder().decode(files[name]);
    const popupHtml = text("popup.html");
    const popupJs = text("popup.js");
    const backgroundJs = text("background.js");

    expect(popupHtml).toContain("自动发送更新");
    expect(popupHtml).toContain("在书签库中显示");
    expect(popupHtml).not.toContain("书签变动自动联网同步");

    expect(popupJs).toContain("SET_AUTO_SYNC");
    expect(popupJs).toContain("autoSyncCheck.checked = prevEnabled");
    expect(popupJs).toContain("切换「自动发送更新」失败");

    expect(backgroundJs).toContain("SET_AUTO_SYNC");
    expect(backgroundJs).toContain(".catch((err) =>");
  });

  test("bundles disconnect and manual reconnect protocol", async () => {
    const files = Object.fromEntries(await loadExtensionBundle());
    const text = (name: string) => new TextDecoder().decode(files[name]);
    const bg = text("background.js");
    expect(bg).toContain("disconnectedSources");
    expect(bg).toContain("manualReconnect");
    expect(bg).toContain("resp.status === 409");
    expect(bg).toContain("source_disconnected");

    const popup = text("popup.js");
    expect(popup).toContain("accountDisconnected");
    expect(popup).toContain("manualReconnect");
    expect(popup).toContain("重新连接并同步书签");
  });

  test("bundles MV3 _locales with key parity and reports extensionVersion", async () => {
    const files = Object.fromEntries(await loadExtensionBundle());
    const text = (name: string) => new TextDecoder().decode(files[name]);
    const manifest = JSON.parse(text("manifest.json"));
    expect(manifest.default_locale).toBe("zh_CN");

    const zhMsg = JSON.parse(text("_locales/zh_CN/messages.json")) as Record<
      string,
      { message: string }
    >;
    const enMsg = JSON.parse(text("_locales/en/messages.json")) as Record<
      string,
      { message: string }
    >;
    expect(Object.keys(zhMsg).sort()).toEqual(Object.keys(enMsg).sort());

    const bg = text("background.js");
    expect(bg).toContain("getExtensionVersion()");
    expect(bg).toContain("extVersion");
    expect(bg).toContain("extensionVersion");
  });
});
