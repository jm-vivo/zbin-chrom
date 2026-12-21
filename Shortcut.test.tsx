import { describe, expect, open, test } from "nsh/test";
import { SHORTCUT_STORAGE_KEY } from "./src/core/shortcut";

interface RecordedTrayMenuItem {
  label?: string;
  shortcut?: string;
  onSelect?: () => void;
}

interface DesktopMockState {
  registered: Map<string, () => void>;
  registerCalls: string[];
  unregisterCalls: string[];
  lastTray: { menu?: RecordedTrayMenuItem[]; onClick?: () => void } | null;
  shouldAccept: (shortcut: string) => boolean;
}

function createDesktopMock(shouldAccept: (shortcut: string) => boolean) {
  const state: DesktopMockState = {
    registered: new Map(),
    registerCalls: [],
    unregisterCalls: [],
    lastTray: null,
    shouldAccept,
  };

  const modules = {
    "nsh/desktop": {
      "GlobalShortcut.register": (shortcut: string, onPress: () => void) => {
        state.registerCalls.push(shortcut);
        if (!state.shouldAccept(shortcut)) {
          return false;
        }
        state.registered.set(shortcut, onPress);
        return true;
      },
      "GlobalShortcut.unregister": (shortcut: string) => {
        state.unregisterCalls.push(shortcut);
        state.registered.delete(shortcut);
      },
      "GlobalShortcut.unregisterAll": () => {
        state.registered.clear();
      },
      "Tray.set": (options: { menu?: RecordedTrayMenuItem[]; onClick?: () => void } | null) => {
        state.lastTray = options;
      },
    },
  };

  return { state, modules };
}

describe("Issue #33 (F03): global shortcut conflict recovery and sync", () => {
  test("recovers from startup conflict via tray, rebinds cleanly, rolls back on failure, and persists across restart", async () => {
    const blocked = new Set<string>(["alt+space", "ctrl+space"]);
    const mock1 = createDesktopMock((key) => !blocked.has(key));

    const app = await open("./App.tsx", {
      width: 1200,
      height: 760,
      platform: "macos",
      locale: "zh-CN",
      modules: mock1.modules,
    });

    // Startup attempted alt+space and detected conflict
    await app.waitUntil(() => app.shows("id:statusbar-shortcut-status"), {
      timeout: 5000,
    });
    expect(mock1.state.registerCalls).toContain("alt+space");
    expect(app.texts()).toContain("⚠ 未绑定");

    // Verify tray does NOT advertise the failed shortcut, keeps quick search enabled, and adds rebind entry
    const trayQuickItem1 = mock1.state.lastTray?.menu?.find(
      (item) => item.label === "快速搜索",
    );
    const trayRebindItem1 = mock1.state.lastTray?.menu?.find((item) =>
      item.label?.includes("前往设置重绑"),
    );
    expect(trayQuickItem1).toBeTruthy();
    expect(trayQuickItem1?.shortcut).toBeUndefined();
    expect(trayRebindItem1).toBeTruthy();

    // Open Quick Search via toolbar (in-app fallback while global shortcut is unbound)
    await app.press("id:open-quick-search-btn");
    await app.waitUntil(() => app.windowIds().includes("quick"), {
      timeout: 5000,
    });
    expect(app.shows("id:quick-shortcut-conflict-banner")).toBe(true);
    expect(app.shows("id:quick-rebind-shortcut-btn")).toBe(true);

    // Jump directly from Quick Search conflict banner to Settings → Shortcuts
    await app.press("id:quick-rebind-shortcut-btn");
    await app.waitUntil(() => !app.windowIds().includes("quick"), {
      timeout: 5000,
    });
    await app.waitUntil(() => app.shows("id:settings-quick-shortcut-kbd"), {
      timeout: 5000,
    });
    expect(app.shows("id:shortcut-error-banner")).toBe(true);
    expect(app.texts().some((t) => t.includes("⚠ 未绑定"))).toBe(true);

    // Open rebind panel and choose a free preset (mod+shift+space)
    await app.press("id:rebind-shortcut-btn");
    await app.waitUntil(() => app.shows("id:shortcut-rebind-panel"), {
      timeout: 5000,
    });
    await app.press("id:shortcut-preset-mod+shift+space");
    await app.waitUntil(
      () => app.storage()[SHORTCUT_STORAGE_KEY] === "shift+mod+space",
      { timeout: 5000 },
    );

    // Verify Settings, StatusBar, Tray, and QuickSearch all stay synced to ⇧⌘Space
    expect(app.texts().some((t) => t.includes("● 已生效"))).toBe(true);
    expect(app.shows("id:shortcut-error-banner")).toBe(false);
    expect(app.texts()).toContain("⇧⌘Space");

    const trayQuickItem2 = mock1.state.lastTray?.menu?.find(
      (item) => item.label === "快速搜索",
    );
    expect(trayQuickItem2?.shortcut).toBe("shift+mod+space");
    expect(
      mock1.state.lastTray?.menu?.some((item) =>
        item.label?.includes("前往设置重绑"),
      ),
    ).toBe(false);

    // Open QuickSearch and verify badge displays ⇧⌘Space without conflict banner
    await app.press("id:open-quick-search-btn");
    await app.waitUntil(() => app.windowIds().includes("quick"), {
      timeout: 5000,
    });
    expect(app.shows("id:quick-shortcut-conflict-banner")).toBe(false);
    expect(app.shows("id:quick-search-shortcut-kbd")).toBe(true);
    await app.window("quick").pressClose();

    // Attempting to rebind to a conflicting key (ctrl+space) rolls back to shift+mod+space
    await app.press("id:rebind-shortcut-btn");
    await app.press("id:shortcut-preset-ctrl+space");
    await app.waitUntil(() => app.shows("id:shortcut-error-banner"), {
      timeout: 5000,
    });
    expect(app.storage()[SHORTCUT_STORAGE_KEY]).toBe("shift+mod+space");
    expect(mock1.state.registered.has("shift+mod+space")).toBe(true);
    expect(mock1.state.registered.has("ctrl+space")).toBe(false);
    expect(app.texts().some((t) => t.includes("已保留原快捷键"))).toBe(true);

    // Validation rejects reserved in-app shortcut (mod+k) without breaking active key
    await app.clear("id:shortcut-custom-input");
    await app.type("id:shortcut-custom-input", "mod+k");
    await app.press("id:shortcut-apply-btn");
    await app.waitUntil(
      () => app.texts().some((t) => t.includes("冲突")),
      { timeout: 5000 },
    );
    expect(mock1.state.registered.has("shift+mod+space")).toBe(true);

    // Rebinding to another valid free key unregisters the old key so only the new key fires
    await app.press("id:shortcut-preset-alt+shift+space");
    await app.waitUntil(
      () => app.storage()[SHORTCUT_STORAGE_KEY] === "alt+shift+space",
      { timeout: 5000 },
    );
    expect(mock1.state.unregisterCalls).toContain("shift+mod+space");
    expect(mock1.state.registered.has("shift+mod+space")).toBe(false);
    expect(mock1.state.registered.has("alt+shift+space")).toBe(true);

    // Simulate app restart with persisted storage
    const savedStorage = { ...app.storage() };
    const mock2 = createDesktopMock(() => true);
    const app2 = await open("./App.tsx", {
      width: 1200,
      height: 760,
      platform: "macos",
      locale: "zh-CN",
      storage: savedStorage,
      modules: mock2.modules,
    });

    await app2.waitUntil(
      () => mock2.state.registered.has("alt+shift+space"),
      { timeout: 5000 },
    );
    // Old default key was never registered on restart
    expect(mock2.state.registerCalls).toEqual(["alt+shift+space"]);
    expect(app2.texts()).toContain("⌥⇧Space");

    const restartedTrayQuick = mock2.state.lastTray?.menu?.find(
      (item) => item.label === "快速搜索",
    );
    expect(restartedTrayQuick?.shortcut).toBe("alt+shift+space");

    // Wait for QuickSearch to register and verify both main/quick surfaces display ⌥⇧Space
    await app2.press("id:open-quick-search-btn");
    await app2.waitUntil(() => app2.windowIds().includes("quick"), {
      timeout: 5000,
    });
    expect(app2.shows("id:quick-search-shortcut-kbd")).toBe(true);
    expect(app2.shows("id:quick-shortcut-conflict-banner")).toBe(false);
    await app2.window("quick").pressClose();
    await app2.waitUntil(() => !app2.windowIds().includes("quick"), {
      timeout: 5000,
    });

    // Settings also reflects the persisted active shortcut after restart
    await app2.press("id:nav-settings-page");
    await app2.press("id:settings-tab-general");
    await app2.waitUntil(() => app2.shows("id:settings-quick-shortcut-kbd"), {
      timeout: 5000,
    });
    expect(app2.texts()).toContain("⌥⇧Space");
    expect(app2.texts().some((t) => t.includes("● 已生效"))).toBe(true);
    expect(app2.shows("id:shortcut-error-banner")).toBe(false);
  });

  test("renders English conflict recovery copy cleanly without untranslated keys", async () => {
    const mock = createDesktopMock(() => false);
    const app = await open("./App.tsx", {
      width: 1200,
      height: 760,
      platform: "macos",
      locale: "en-US",
      modules: mock.modules,
    });

    await app.waitUntil(() => app.shows("id:statusbar-shortcut-status"), {
      timeout: 5000,
    });
    expect(app.texts()).toContain("⚠ Unbound");
    expect(
      app.texts().filter((s) => /[\u3400-\u9fff]/.test(s) && s !== "简体中文"),
    ).toEqual([]);

    await app.press("id:nav-settings-page");
    await app.press("id:settings-tab-general");
    await app.waitUntil(() => app.shows("id:shortcut-error-banner"), {
      timeout: 5000,
    });
    expect(app.texts().some((t) => t.includes("in use by another app"))).toBe(
      true,
    );
    expect(
      app.texts().filter((s) => /[\u3400-\u9fff]/.test(s) && s !== "简体中文"),
    ).toEqual([]);
  });
});
