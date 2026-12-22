import { describe, expect, open, test } from "nsh/test";
import { fnv1aHex } from "./src/core/hash";
import {
  buildSampleImportFiles,
  SAMPLE_IMPORTED_SOURCE_IDS,
} from "./tests/sample-fixture";

const FAKE_HOME = "/fake-home";
const CHROME_ROOT = `${FAKE_HOME}/Library/Application Support/Google/Chrome`;

const LOCAL_STATE_JSON = JSON.stringify({
  profile: {
    info_cache: {
      Default: {
        name: "个人",
        user_name: "zbin.personal@gmail.com",
        is_using_default_name: false,
      },
      "Profile 1": {
        name: "工作",
        user_name: "zbin@company.dev",
        is_using_default_name: false,
      },
    },
  },
});

const PROFILE_1_BOOKMARKS = JSON.stringify({
  checksum: "work-1",
  version: 1,
  roots: {
    bookmark_bar: {
      id: "1",
      name: "书签栏",
      type: "folder",
      date_added: "13430000000000000",
      children: [
        {
          id: "10",
          guid: "work-github-nsh",
          name: "GitHub · longbridge/nsh",
          type: "url",
          url: "https://github.com/longbridge/nsh",
          date_added: "13442000000000000",
          date_last_used: "13442144400000000",
        },
        {
          id: "11",
          guid: "work-linear",
          name: "Linear · Sprint 看板",
          type: "url",
          url: "https://linear.app/",
          date_added: "13441000000000000",
          date_last_used: "13442120000000000",
        },
      ],
    },
    other: { id: "2", name: "其他书签", type: "folder", children: [] },
    synced: { id: "3", name: "移动设备书签", type: "folder", children: [] },
  },
});

const DEFAULT_BOOKMARKS = JSON.stringify({
  checksum: "personal-1",
  version: 1,
  roots: {
    bookmark_bar: {
      id: "1",
      name: "书签栏",
      type: "folder",
      date_added: "13430000000000000",
      children: [
        {
          id: "20",
          guid: "personal-github-nsh",
          name: "longbridge/nsh: Native Shell",
          type: "url",
          url: "https://www.github.com/longbridge/nsh/?utm_source=twitter#readme",
          date_added: "13441700000000000",
          date_last_used: "13442010000000000",
        },
        {
          id: "21",
          guid: "personal-notion",
          name: "Notion · 个人知识库",
          type: "url",
          url: "https://www.notion.so/",
          date_added: "13440800000000000",
          date_last_used: "13441950000000000",
        },
      ],
    },
    other: { id: "2", name: "其他书签", type: "folder", children: [] },
    synced: { id: "3", name: "移动设备书签", type: "folder", children: [] },
  },
});

interface LaunchSpy {
  runs: Array<{ command: string; args: string[] }>;
  defaultOpens: string[];
  setRunImpl: (
    impl: (
      command: string,
      args: string[],
    ) => { code: number; stdout: string; stderr: string },
  ) => void;
  setDefaultImpl: (impl: (url: string) => { opened: boolean }) => void;
}

function createLocalChromeModules(options?: {
  withLocalProfiles?: boolean;
  platform?: "macos" | "linux";
}): { modules: Record<string, Record<string, any>>; spy: LaunchSpy } {
  const runs: Array<{ command: string; args: string[] }> = [];
  const defaultOpens: string[] = [];
  let runImpl = (_command: string, _args: string[]) => ({
    code: 0,
    stdout: "",
    stderr: "",
  });
  let defaultImpl = (_url: string) => ({ opened: true });

  const files = new Map<string, string>();
  const dirs = new Map<string, string[]>();

  if (options?.withLocalProfiles !== false) {
    files.set(`${CHROME_ROOT}/Local State`, LOCAL_STATE_JSON);
    files.set(`${CHROME_ROOT}/Profile 1/Bookmarks`, PROFILE_1_BOOKMARKS);
    files.set(`${CHROME_ROOT}/Default/Bookmarks`, DEFAULT_BOOKMARKS);
    dirs.set(CHROME_ROOT, ["Default", "Profile 1"]);
  }

  const modules: Record<string, Record<string, any>> = {
    os: {
      homedir: FAKE_HOME,
    },
    "fs/promises": {
      exists: async (p: string) => files.has(p) || dirs.has(p),
      readFile: async (p: string) => {
        const content = files.get(p);
        if (content === undefined) {
          const err = new Error(`ENOENT: ${p}`) as Error & { code: string };
          err.code = "ENOENT";
          throw err;
        }
        return content;
      },
      readdir: async (p: string) => dirs.get(p) ?? [],
      stat: async (p: string) => {
        if (!files.has(p) && !dirs.has(p)) {
          const err = new Error(`ENOENT: ${p}`) as Error & { code: string };
          err.code = "ENOENT";
          throw err;
        }
        return { mtimeMs: 1797673200000, size: files.get(p)?.length ?? 0 };
      },
      mkdir: async () => undefined,
      writeFile: async () => undefined,
      unlink: async () => undefined,
    },
    process: {
      platform: options?.platform ?? "macos",
      run: async (command: string, args: string[] = []) => {
        runs.push({ command, args: [...args] });
        return runImpl(command, args);
      },
    },
    nsh: {
      openUrl: async (url: string) => {
        defaultOpens.push(url);
        return defaultImpl(url);
      },
    },
  };

  return {
    modules,
    spy: {
      runs,
      defaultOpens,
      setRunImpl: (fn) => {
        runImpl = fn;
      },
      setDefaultImpl: (fn) => {
        defaultImpl = fn;
      },
    },
  };
}

const EXT_CHROME_WORK_ID = SAMPLE_IMPORTED_SOURCE_IDS["chrome:Profile 1"]!;
const EXT_CHROME_PERSONAL_ID = SAMPLE_IMPORTED_SOURCE_IDS["chrome:Default"]!;

describe("Issues #18 / #44 · 自动打开、目标定位与失败提示", () => {
  test("same-browser two local profiles open exact profile across Main Library, Inspector, and Quick Search with pre-Enter multi-source target visibility", async () => {
    const { modules, spy } = createLocalChromeModules({
      withLocalProfiles: true,
      platform: "macos",
    });

    const app = await open("./App.tsx", {
      width: 1200,
      height: 760,
      platform: "macos",
      locale: "zh-CN",
      modules,
    });

    await app.waitUntil(
      () => app.texts().some((t) => t.includes("GitHub · longbridge/nsh")),
      { timeout: 5000 },
    );

    // Multi-source bookmark row shows both source count AND pre-Enter actual launch target
    expect(app.texts()).toContain("2 来源");
    expect(app.texts().some((t) => t.includes("↵ Chrome·工作"))).toBe(true);

    // Inspector clearly displays exact profile target and directory before opening
    expect(app.texts()).toContain("打开 Chrome·工作");
    expect(
      app.texts().some((t) => t.includes("按配置打开：Chrome·工作（Profile 1）")),
    ).toBe(true);

    // 1. Main Library: filter to Chrome·工作 -> Enter opens Profile 1
    await app.press("id:source-chip-chrome:Profile 1");
    await app.keyboard.press("enter");
    await app.waitUntil(() => spy.runs.length === 1, { timeout: 5000 });
    expect(spy.runs[0]).toEqual({
      command: "open",
      args: [
        "-na",
        "Google Chrome",
        "--args",
        "--profile-directory=Profile 1",
        "https://github.com/longbridge/nsh",
      ],
    });
    expect(spy.defaultOpens).toEqual([]);

    // 2. Main Library: switch to Chrome·个人 -> pre-Enter target updates -> Enter opens Default
    await app.press("id:source-chip-chrome:Default");
    expect(app.texts()).toContain("打开 Chrome·个人");
    expect(
      app.texts().some((t) => t.includes("按配置打开：Chrome·个人（Default）")),
    ).toBe(true);
    expect(app.texts().some((t) => t.includes("↵ Chrome·个人"))).toBe(true);
    await app.keyboard.press("enter");
    await app.waitUntil(() => spy.runs.length === 2, { timeout: 5000 });
    expect(spy.runs[1]).toEqual({
      command: "open",
      args: [
        "-na",
        "Google Chrome",
        "--args",
        "--profile-directory=Default",
        "https://www.github.com/longbridge/nsh/?utm_source=twitter#readme",
      ],
    });

    // 3. Inspector: clicking specific profile locations opens each profile directly
    await app.press("id:source-chip-all");
    await app.press("id:inspector-occurrence-chrome:Profile 1-work-github-nsh");
    await app.waitUntil(() => spy.runs.length === 3, { timeout: 5000 });
    expect(spy.runs[2]?.args).toContain("--profile-directory=Profile 1");

    await app.press("id:inspector-occurrence-chrome:Default-personal-github-nsh");
    await app.waitUntil(() => spy.runs.length === 4, { timeout: 5000 });
    expect(spy.runs[3]?.args).toContain("--profile-directory=Default");

    // 4. Quick Search: shows pre-Enter target & multi-source switcher before pressing Enter
    await app.press("id:open-quick-search-btn");
    await app.waitUntil(() => app.shows("id:quick-search-panel"), {
      timeout: 5000,
    });
    expect(app.shows("id:quick-target-bar")).toBe(true);
    expect(
      app.texts().some((t) => t.includes("回车打开：Chrome·工作（Profile 1）")),
    ).toBe(true);
    expect(app.shows("id:quick-source-choice-chrome:Profile 1")).toBe(true);
    expect(app.shows("id:quick-source-choice-chrome:Default")).toBe(true);

    // Switch target to Chrome·个人 right before Enter
    await app.press("id:quick-source-choice-chrome:Default");
    expect(
      app.texts().some((t) => t.includes("回车打开：Chrome·个人（Default）")),
    ).toBe(true);

    await app.keyboard.press("enter");
    await app.waitUntil(() => spy.runs.length === 5, { timeout: 5000 });
    expect(spy.runs[4]).toEqual({
      command: "open",
      args: [
        "-na",
        "Google Chrome",
        "--args",
        "--profile-directory=Default",
        "https://www.github.com/longbridge/nsh/?utm_source=twitter#readme",
      ],
    });
    expect(spy.defaultOpens).toEqual([]);

    // 5. Quick Search `in:` filter automatically aligns pre-Enter target with matching Chrome profile
    await app.press("id:open-quick-search-btn");
    await app.waitUntil(() => app.shows("id:quick-search-panel"), {
      timeout: 5000,
    });
    await app.type("id:quick-search-panel", "in:个人 nsh");
    await app.waitUntil(
      () =>
        app.texts().some((t) => t.includes("回车打开：Chrome·个人（Default）")),
      { timeout: 5000 },
    );
    await app.keyboard.press("enter");
    await app.waitUntil(() => spy.runs.length === 6, { timeout: 5000 });
    expect(spy.runs[5]?.args).toContain("--profile-directory=Default");

    // 6. Quick Search Tab switches multi-source target before Enter
    await app.press("id:open-quick-search-btn");
    await app.waitUntil(() => app.shows("id:quick-search-panel"), {
      timeout: 5000,
    });
    expect(
      app.texts().some((t) => t.includes("回车打开：Chrome·工作（Profile 1）")),
    ).toBe(true);
    await app.keyboard.press("tab");
    expect(
      app.texts().some((t) => t.includes("回车打开：Chrome·个人（Default）")),
    ).toBe(true);
    await app.keyboard.press("escape");
  });

  test("imported bookmarks open immediately and a failed launch offers a local profile for the same URL", async () => {
    const { modules, spy } = createLocalChromeModules({
      withLocalProfiles: true,
      platform: "macos",
    });

    const app = await open("./App.tsx", {
      width: 1200,
      height: 760,
      platform: "macos",
      locale: "zh-CN",
      modules,
    });

    await app.waitUntil(
      () => app.texts().some((t) => t.includes("GitHub · longbridge/nsh")),
      { timeout: 5000 },
    );

    // Import an HTML file (origin: "imported", capability: "browser") alongside local Chrome profiles
    const sampleHtml = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
  <DT><A HREF="https://docs.python.org/3/" ADD_DATE="1797604200">Python 官方文档</A>
</DL><p>`;
    app.onPick(() => [
      {
        name: "work_export.html",
        type: "text/html",
        data: new TextEncoder().encode(sampleHtml),
      },
    ]);
    await app.press("id:nav-sources-page");
    if (app.shows("id:sources-add-source-btn")) {
      await app.press("id:sources-add-source-btn");
    }
    await app.press("id:sources-pick-file-btn");
    await app.waitUntil(
      () => app.texts().some((t) => t.includes("Python 官方文档")),
      { timeout: 5000 },
    );

    await app.press("id:bookmark-list >> Python 官方文档");
    await app.press("id:inspector-open-btn");
    expect(spy.runs).toEqual([{ command: "open", args: ["-a", "Google Chrome", "https://docs.python.org/3/"] }]);
    expect(app.shows("id:launch-dialog")).toBe(false);

    spy.setRunImpl(() => ({ code: 1, stdout: "", stderr: "launch blocked" }));
    await app.press("id:inspector-open-btn");
    await app.waitUntil(() => app.shows("id:launch-dialog"));
    expect(app.texts()).toContain("打开失败");
    expect(app.shows("id:launch-local-alternatives")).toBe(true);
    expect(app.shows("id:launch-choose-profile-chrome:Default")).toBe(true);
    expect(spy.runs).toHaveLength(2);
    expect(spy.defaultOpens).toEqual([]);

    spy.setRunImpl(() => ({ code: 0, stdout: "", stderr: "" }));
    await app.press("id:launch-choose-profile-chrome:Profile 1");
    await app.waitUntil(() => !app.shows("id:launch-dialog"));
    expect(spy.runs[2]).toEqual({
      command: "open",
      args: ["-na", "Google Chrome", "--args", "--profile-directory=Profile 1", "https://docs.python.org/3/"],
    });
    expect(spy.defaultOpens).toEqual([]);
  });

  test("extension links open once per action with no prompt and keep the selected source URL", async () => {
    const { modules, spy } = createLocalChromeModules({ withLocalProfiles: false });
    const app = await open("./App.tsx", {
      width: 1200, height: 760, platform: "macos", locale: "zh-CN", modules,
    });
    await app.waitUntil(() => app.shows("id:pick-import-btn"));
    app.onPick(() => buildSampleImportFiles());
    await app.press("id:pick-import-btn");
    await app.waitUntil(() => app.shows("id:inspector-open-btn"));
    const work = "https://github.com/longbridge/nsh";
    const personal = "https://www.github.com/longbridge/nsh/?utm_source=twitter#readme";
    const chrome = (url: string) => ({ command: "open", args: ["-a", "Google Chrome", url] });

    await app.press(`id:source-chip-${EXT_CHROME_WORK_ID}`);
    await app.press("GitHub · longbridge/nsh");
    expect(app.texts()).toContain("打开 Chrome");
    expect(app.texts()).not.toContain("打开 Chrome·工作");
    expect(app.texts().join(" ")).not.toContain("无法定位");
    await app.press("id:inspector-open-btn");
    await app.press("id:inspector-open-btn");
    await app.keyboard.press("enter");
    expect(spy.runs).toEqual([chrome(work), chrome(work), chrome(work)]);
    expect(app.shows("id:launch-dialog")).toBe(false);

    await app.press("id:inspector-open-menu");
    await app.press(`id:inspector-open-option-${EXT_CHROME_PERSONAL_ID}`);
    expect(spy.runs[3]).toEqual(chrome(personal));
    await app.press("id:inspector-open-btn");
    expect(spy.runs[4]).toEqual(chrome(work));

    await app.press("id:open-quick-search-btn");
    await app.waitUntil(() => app.shows("id:quick-search-panel"));
    expect(app.texts().join(" ")).not.toContain("回车前确认");
    await app.press(`id:quick-source-choice-${EXT_CHROME_PERSONAL_ID}`);
    await app.keyboard.press("enter");
    await app.waitUntil(() => !app.shows("id:quick-search-panel"));
    expect(spy.runs[5]).toEqual(chrome(personal));
    expect(spy.runs).toHaveLength(6);
    expect(spy.defaultOpens).toEqual([]);
  });

  test("three Chrome sources open the same local #routes bookmark on first launch and restart", async () => {
    const url = "file:///tmp/AI-Agent-%E5%AD%A6%E4%B9%A0.html#routes";
    const files = ["first", "second", "third"].map((name) => ({
      name: name + ".json",
      data: JSON.stringify({
        schemaVersion: 1, browser: "chrome", profileName: name, accountEmail: name + "@example.com",
        syncedAt: 1797673200000, bookmarks: [{ id: "1", title: "AI Agent 学习地图", url, dateAdded: 1797673200000 }],
      }),
    }));
    for (const session of [1, 2]) {
      const { modules, spy } = createLocalChromeModules({ withLocalProfiles: false });
      modules.process!["default.dataDir"] = "/mock";
      modules["fs/promises"] = {
        ...modules["fs/promises"],
        exists: (path: string) => path === "/mock/injected",
        readdir: (path: string) => path === "/mock/injected" ? files.map(f => f.name) : [],
        stat: () => ({ mtimeMs: 1797673200000, size: 1234 }),
        readFile: (path: string) => {
          const file = files.find(f => path === "/mock/injected/" + f.name);
          return file?.data ?? "{}";
        },
      };
      const app = await open("./App.tsx", {
        width: 860, height: 520, platform: "macos", locale: "zh-CN", modules,
      });
      await app.waitUntil(() => app.shows("id:inspector-open-btn"));
      expect(app.texts()).toContain("3 来源");
      if (session === 1) {
        await app.press(`id:bookmark-open-${fnv1aHex(url)}`);
        await app.press("id:inspector-open-btn");
        await app.press("id:open-quick-search-btn");
        await app.waitUntil(() => app.shows("id:quick-search-panel"));
        expect(app.shows("id:quick-source-choices")).toBe(false);
        expect(app.texts()).toContain("回车用 Chrome 打开，不指定账号");
        await app.keyboard.press("enter");
        await app.waitUntil(() => !app.shows("id:quick-search-panel"));
      } else {
        await app.keyboard.press("enter");
      }
      expect(spy.runs).toHaveLength(session === 1 ? 3 : 1);
      for (const call of spy.runs) {
        expect(call).toEqual({ command: "open", args: ["-na", "Google Chrome", "--args", url] });
      }
      expect(app.shows("id:launch-dialog")).toBe(false);
      expect(spy.defaultOpens).toEqual([]);
      if (session === 2) {
        spy.setRunImpl(() => ({ code: 1, stdout: "", stderr: "launch blocked" }));
        await app.press("id:inspector-open-btn");
        expect(app.shows("id:launch-retry-btn")).toBe(true);
        expect(app.shows("id:launch-default-browser-btn")).toBe(false);
        await app.press("id:launch-copy-btn");
        expect(app.clipboard()).toBe(url);
      }
    }
  });

  test("forced launch failure shows no success toast, adds no recent-opened entry, and supports immediate copy and retry", async () => {
    const { modules, spy } = createLocalChromeModules({
      withLocalProfiles: true,
      platform: "macos",
    });

    // Force failure on launch command
    spy.setRunImpl(() => ({
      code: 1,
      stdout: "",
      stderr: "Unable to find application named 'Google Chrome'",
    }));

    const app = await open("./App.tsx", {
      width: 1200,
      height: 760,
      platform: "macos",
      locale: "zh-CN",
      modules,
    });

    await app.waitUntil(
      () => app.texts().some((t) => t.includes("GitHub · longbridge/nsh")),
      { timeout: 5000 },
    );

    // Trigger launch -> fails
    await app.press("id:inspector-open-btn");
    await app.waitUntil(() => app.shows("id:launch-dialog"), { timeout: 5000 });

    // No success toast, no silent fallback to default browser, error detail shown
    expect(app.shows("id:toast-banner")).toBe(false);
    expect(spy.defaultOpens).toEqual([]);
    expect(app.texts()).toContain("打开失败");
    expect(app.shows("id:launch-error-detail")).toBe(true);
    expect(
      app
        .texts()
        .some((t) => t.includes("Unable to find application named 'Google Chrome'")),
    ).toBe(true);

    // Immediate Copy URL works right from the failure dialog
    await app.press("id:launch-copy-btn");
    expect(app.clipboard()).toBe("https://github.com/longbridge/nsh");
    expect(app.shows("id:launch-copied-badge")).toBe(true);

    // Close dialog and check Quick Search -> NO "最近打开" group was added!
    await app.press("id:launch-cancel-btn");
    await app.waitUntil(() => !app.shows("id:launch-dialog"), {
      timeout: 5000,
    });
    await app.press("id:open-quick-search-btn");
    await app.waitUntil(() => app.shows("id:quick-search-panel"), {
      timeout: 5000,
    });
    expect(app.texts()).not.toContain("最近打开");
    expect(app.texts()).toContain("常用书签");

    // Force failure inside Quick Search -> Quick Search stays open with failure dialog, then Retry succeeds
    await app.keyboard.press("enter");
    await app.waitUntil(() => app.shows("id:launch-dialog"), { timeout: 5000 });
    expect(app.texts()).toContain("打开失败");

    // Flip launch command to succeed and click immediate Retry
    spy.setRunImpl(() => ({ code: 0, stdout: "", stderr: "" }));
    await app.press("id:launch-retry-btn");
    await app.waitUntil(() => !app.shows("id:launch-dialog"), {
      timeout: 5000,
    });

    // Now Quick Search shows "最近打开" because the retry genuinely succeeded!
    await app.press("id:open-quick-search-btn");
    await app.waitUntil(() => app.shows("id:quick-search-panel"), {
      timeout: 5000,
    });
    expect(app.texts()).toContain("最近打开");
    expect(spy.defaultOpens).toEqual([]);
  });

  test("a default-only platform opens directly and reports failure in English", async () => {
    const { modules, spy } = createLocalChromeModules({
      withLocalProfiles: false,
      platform: "linux",
    });

    const app = await open("./App.tsx", {
      width: 1200,
      height: 760,
      platform: "linux",
      locale: "en-US",
      modules,
    });

    await app.waitUntil(() => app.shows("id:pick-import-btn"), {
      timeout: 5000,
    });
    app.onPick(() => buildSampleImportFiles());
    await app.press("id:pick-import-btn");
    await app.waitUntil(() => app.shows("id:inspector-open-btn"), {
      timeout: 5000,
    });

    expect(app.texts()).toContain("Opens in the system default browser");
    await app.press("id:inspector-open-btn");
    expect(app.shows("id:launch-dialog")).toBe(false);
    expect(spy.defaultOpens).toHaveLength(1);
    expect(spy.defaultOpens[0]).toMatch(/^https:\/\//);
    expect(spy.runs).toEqual([]);

    spy.setDefaultImpl(() => ({ opened: false }));
    await app.press("id:inspector-open-btn");
    expect(spy.defaultOpens).toHaveLength(2);
    expect(app.shows("id:launch-default-browser-btn")).toBe(false);
    await app.waitUntil(() => app.shows("id:launch-retry-btn"), {
      timeout: 5000,
    });
    expect(app.shows("id:toast-banner")).toBe(false);
    expect(app.texts()).toContain("Failed to Open");
    expect(app.texts()).toContain("Retry");
    expect(app.texts()).toContain("Copy URL");
    for (const txt of app.texts()) {
      expect(txt).not.toMatch(/%\{/);
    }

    // Escape dismisses launch dialog cleanly
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows("id:launch-dialog"), {
      timeout: 5000,
    });
  });

  test("LaunchDialog stays within viewport bounds at minimum width (860x520) and supports explicit default browser from Inspector menu", async () => {
    const { modules, spy } = createLocalChromeModules({
      withLocalProfiles: true,
      platform: "macos",
    });

    spy.setRunImpl(() => ({ code: 1, stdout: "", stderr: "launch blocked" }));

    const app = await open("./App.tsx", {
      width: 860,
      height: 520,
      platform: "macos",
      locale: "zh-CN",
      modules,
    });

    await app.waitUntil(
      () => app.texts().some((t) => t.includes("GitHub · longbridge/nsh")),
      { timeout: 5000 },
    );

    // Trigger failure dialog and check bounds at 860x520
    await app.press("id:inspector-open-btn");
    await app.waitUntil(() => app.shows("id:launch-dialog"), { timeout: 5000 });
    for (const id of [
      "launch-dialog",
      "launch-retry-btn",
      "launch-default-browser-btn",
      "launch-copy-btn",
      "launch-cancel-btn",
    ]) {
      const box = app.layout(`id:${id}`)!;
      expect([
        id,
        box.clipped,
        box.x >= 0 && box.x + box.width <= 860,
        box.y >= 0 && box.y + box.height <= 520,
      ]).toEqual([id, false, true, true]);
    }
    expect(spy.defaultOpens).toEqual([]);
    await app.press("id:launch-default-browser-btn");
    await app.waitUntil(() => !app.shows("id:launch-dialog"));
    expect(spy.defaultOpens).toEqual(["https://github.com/longbridge/nsh"]);

    // Explicit opt-in via Inspector dropdown -> System Default Browser invokes openUrl
    await app.press("id:inspector-open-menu");
    await app.waitUntil(() => app.shows("id:inspector-open-default-item"), {
      timeout: 5000,
    });
    await app.press("id:inspector-open-default-item");
    await app.waitUntil(() => spy.defaultOpens.length === 2, { timeout: 5000 });
    expect(spy.defaultOpens[1]).toBe("https://github.com/longbridge/nsh");
  });
});
