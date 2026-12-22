import { expect, open, test, type OpenOptions } from "nsh/test";
import { fnv1aHex } from "./src/core/hash";

const url = "https://x.com/analyst/status/1112223334445556667";
const post = {
  id: "1112223334445556667", author: "analyst", publishedAt: 1735603200000,
  text: "Monthly performance across product categories and countries has improved significantly. Warehousing costs fell.",
};
const snapshot = (handle: string) => JSON.stringify({
  schemaVersion: 1, handle, browser: "chrome", syncedAt: 1780000000000,
  bookmarks: [handle === "team" ? post : {
    id: "2112223334445556667", author: "maker", text: "Design for everyone.", publishedAt: 1700000000000,
  }],
});

// Drive the actual sync code against isolated snapshots, with no browser or model access.
function mockLibrary(launched: string[][] = [], chromeUrl?: string): OpenOptions["modules"] {
  const files: Record<string, string> = {
    "/mock/injected/x_team.json": snapshot("team"),
    "/mock/injected/x_personal.json": snapshot("personal"),
    "/mock/library.json": JSON.stringify({
      [fnv1aHex(url)]: {
        tags: ["运营/成本"], note: "Q4",
        xTitles: { [fnv1aHex(post.text)]: "各地区仓储成本下降" },
        xTranslations: { [fnv1aHex(post.text)]: "各品类和地区的月度表现有显著改善。仓储成本下降了。" },
      },
    }),
  };
  if (chromeUrl) {
    files["/mock/injected/work.json"] = JSON.stringify({
      schemaVersion: 1, browser: "chrome", profileName: "Work", syncedAt: 1780000000000,
      bookmarks: [{ id: "mixed", title: "Saved page", url: chromeUrl, dateAdded: 1770000000000 }],
    });
  }
  return {
    process: {
      "default.dataDir": "/mock",
      "default.platform": "macos",
      "default.run": (_cmd: string, args: string[]) => {
        launched.push(args);
        return { code: 0, stdout: "", stderr: "" };
      },
    },
    "fs/promises": {
      exists: (path: string) => path === "/mock/injected",
      readdir: (path: string) => path === "/mock/injected"
        ? Object.keys(files).filter(f => f.startsWith(path + "/")).map(f => f.slice(path.length + 1))
        : [],
      stat: (path: string) => ({ mtimeMs: 1234, size: files[path]?.length ?? 0 }),
      readFile: (path: string) => files[path] ?? "{}",
      mkdir: () => {},
      writeFile: (path: string, text: string) => { files[path] = text; },
    },
  };
}

test("X first run explains sync and opens the X bookmarks page without an account", async () => {
  const app = await open("./App.tsx", { width: 860, height: 520, platform: "macos", locale: "zh-CN" });
  await app.press("id:nav-x");
  expect(app.shows("id:x-guide")).toBe(true);
  expect(app.layout("id:x-start")?.clipped).toBe(false);
  await app.press("id:x-start");
  expect(app.openedUrls()).toEqual(["https://x.com/i/bookmarks"]);
  await app.press("id:nav-all");
  expect(app.shows("id:pick-import-btn")).toBe(true);
});

test("X history filters by account, post body, translated text and tags and opens exact links", async () => {
  const launched: string[][] = [];
  const app = await open("./App.tsx", {
    width: 1200, height: 760, platform: "macos", locale: "zh-CN", modules: mockLibrary(launched),
  });
  await app.press("id:nav-x");
  await app.waitUntil(() => app.shows("id:x-detail"), { timeout: 1000 });
  expect(app.texts()).toContain("各品类和地区的月度表现有显著改善。仓储成本下降了。");
  await app.press("id:x-toggle-language");
  expect(app.texts()).toContain(post.text);
  await app.press("id:source-chip-ext:x_personal");
  expect(app.texts()).toContain("Design for everyone.");
  await app.press("id:x-translate");
  expect(app.shows("id:x-translate-codex")).toBe(true);
  await app.press("id:source-chip-ext:x_team");
  expect(app.shows("id:x-translate-codex")).toBe(false);
  await app.press("id:x-auto");
  expect(app.shows("id:x-tag-codex")).toBe(true);
  expect(app.texts().join(" ")).toContain("为 @team 开启");
  await app.press("id:x-auto");
  await app.press("id:filter-toggle");
  await app.press("id:x-filter-运营/成本");
  expect(app.value("id:main-search-input")).toBe('tag:"运营/成本"');
  expect(app.shows("id:x-toolbar")).toBe(true);
  await app.press("id:filter-toggle");
  await app.clear("id:main-search-input");
  await app.type("id:main-search-input", "仓储 Warehousing tag:运营");
  expect(app.shows("id:x-toggle-language")).toBe(true);
  await app.press("id:inspector-copy-btn");
  expect(app.clipboard()).toBe(url);
  await app.press("id:inspector-open-btn");
  expect(app.shows("id:launch-dialog")).toBe(false);
  expect(launched).toEqual([["-a", "Google Chrome", url]]);
  await app.clear("id:main-search-input");
  await app.type("id:main-search-input", "AI & 供应链");
  await app.press("id:x-search");
  expect(app.openedUrls()).toContain("https://x.com/search?q=AI%20%26%20%E4%BE%9B%E5%BA%94%E9%93%BE&src=typed_query");
  await app.press("id:clear-library-filters");
  expect(app.shows("id:x-toolbar")).toBe(true);
  await app.press("id:open-quick-search-btn");
  await app.type("id:quick-search-panel", "仓储");
  expect(app.texts().join(" ")).toContain("@analyst");
  await app.keyboard.press("enter");
  await app.waitUntil(() => !app.shows("id:quick-search-panel"));
  expect(launched).toEqual([["-a", "Google Chrome", url], ["-a", "Google Chrome", url]]);
  expect(app.shows("id:launch-dialog")).toBe(false);
});

test("merged X and Chrome sources keep the exact URL for each choice", async () => {
  const launched: string[][] = [];
  const chromeUrl = url + "?utm_source=work#reply";
  const app = await open("./App.tsx", {
    width: 1200, height: 760, platform: "macos", locale: "zh-CN", modules: mockLibrary(launched, chromeUrl),
  });
  await app.waitUntil(() => app.shows("id:bookmark-row-" + fnv1aHex(url)));
  await app.press("id:bookmark-open-" + fnv1aHex(url));
  await app.press("id:inspector-open-menu");
  await app.press("id:inspector-open-option-ext:x_team");
  expect(launched).toEqual([["-a", "Google Chrome", chromeUrl], ["-a", "Google Chrome", url]]);
  expect(app.shows("id:launch-dialog")).toBe(false);
});

test("X titles match in Bookmarks and Tags, and one-click confirmation respects the selected account", async () => {
  const app = await open("./App.tsx", {
    width: 1200, height: 760, platform: "macos", locale: "zh-CN", modules: mockLibrary(),
  });
  await app.waitUntil(() => app.shows("id:bookmark-row-" + fnv1aHex(url)));
  expect(app.texts().join(" ")).toContain("各地区仓储成本下降");
  await app.press("id:nav-tags-page");
  await app.press("id:tag-tree-child-运营/成本");
  expect(app.texts().join(" ")).toContain("各地区仓储成本下降");
  await app.press("id:nav-x");
  await app.press("id:source-chip-ext:x_team");
  expect(app.shows("id:x-post-title")).toBe(true);
  await app.type("id:main-search-input", "各地区仓储成本下降");
  expect(app.shows("id:x-detail")).toBe(true);
  await app.press("id:nav-organize-page");
  expect(app.enabled("id:start-ai-organize-btn")).toBe(true);
  expect(app.texts().join(" ")).toContain("待处理：1 条书签");
  expect(app.texts().join(" ")).toContain("1 条 X 帖子正文");
  expect(app.enabled("id:ai-fetch-site-switch")).toBe(false);
  expect(app.enabled("id:run-auto-organize-btn")).toBe(false);
  await app.press("id:organize-scope-btn-all");
  expect(app.texts().join(" ")).toContain("2 条 X 帖子正文");
});

test("small X view keeps model choices in reach and never silently falls back to a different account", async () => {
  const app = await open("./App.tsx", {
    width: 860, height: 520, platform: "macos", locale: "en-US", modules: mockLibrary(),
    storage: { "x.autoTag.providers": JSON.stringify({ "ext:x_personal": "removed" }) },
  });
  await app.press("id:nav-x");
  await app.press("id:source-chip-ext:x_personal");
  await app.press("id:x-auto");
  expect(app.shows("id:x-retry")).toBe(true);
  await app.press("id:x-stop");
  expect(JSON.parse(app.storage()["x.autoTag.providers"])).toEqual({});
  await app.press("id:x-translate");
  for (const id of ["nav-x", "nav-settings-page", "x-open-history", "x-auto",
    "x-tag-codex", "x-translate-codex", "inspector-open-btn"]) {
    const box = app.layout("id:" + id)!;
    expect([id, box.clipped, box.x + box.width <= 860]).toEqual([id, false, true]);
  }
  expect(app.texts().join(" ")).toContain("Enable for @personal");
  expect(app.texts().join(" ")).not.toContain("运营/成本");
});

test("Issue #48 (Scheme A): Title / AI Summary / pure Note are cleanly separated, click-to-edit inline, migrated from legacy [AI 摘要], persisted, and unlocked", async () => {
  const id = fnv1aHex(url);
  const hash = fnv1aHex(post.text);
  const files: Record<string, string> = {
    "/mock/injected/x_team.json": snapshot("team"),
    "/mock/library.json": JSON.stringify({
      [id]: {
        tags: ["运营/成本"],
        note: "[AI 摘要] 全球仓储单件成本同比下降\n个人收藏备注",
      },
    }),
  };
  const modules: OpenOptions["modules"] = {
    process: {
      "default.dataDir": "/mock",
      "default.platform": "macos",
      "default.run": () => ({ code: 0, stdout: "", stderr: "" }),
    },
    "fs/promises": {
      exists: (path: string) => path === "/mock/injected" || path in files,
      readdir: (path: string) => path === "/mock/injected"
        ? Object.keys(files).filter((f) => f.startsWith(path + "/")).map((f) => f.slice(path.length + 1))
        : [],
      stat: (path: string) => ({ mtimeMs: 1234, size: files[path]?.length ?? 0 }),
      readFile: (path: string) => files[path] ?? "{}",
      mkdir: () => {},
      writeFile: (path: string, text: string) => { files[path] = text; },
      rename: (src: string, dst: string) => {
        if (src in files) {
          files[dst] = files[src]!;
          delete files[src];
        }
      },
    },
  };

  const app = await open("./App.tsx", {
    width: 1200, height: 760, platform: "macos", locale: "zh-CN", modules,
  });
  await app.press("id:nav-x");
  await app.press("id:source-chip-ext:x_team");
  await app.waitUntil(() => app.shows("id:x-post-title"));

  // Legacy `[AI 摘要]` splits cleanly into lightweight `AI 总结` + pure `备注`, and raw English title falls back to Chinese summary
  expect(app.shows("id:inspector-title-edit")).toBe(false);
  expect(app.shows("id:inspector-summary-text")).toBe(true);
  expect(app.texts().join(" ")).toContain("全球仓储单件成本同比下降");
  expect(app.value("id:inspector-note")).toBe("个人收藏备注");

  // Click title itself directly to edit inline (no standalone button row)
  await app.press("id:x-post-title");
  await app.clear("id:inspector-title-input");
  await app.type("id:inspector-title-input", "各地区仓储成本变化复盘");
  await app.press("id:inspector-title-save");
  await app.waitUntil(() => app.shows("id:inspector-title-manual-badge"));
  expect(app.texts().join(" ")).toContain("各地区仓储成本变化复盘");

  // Click lightweight AI summary text directly to edit inline (migrates legacy `[AI 摘要]` out of `note`)
  await app.press("id:inspector-summary-text");
  await app.clear("id:inspector-summary-input");
  await app.type("id:inspector-summary-input", "华东华南仓储单件成本持续下降。");
  await app.press("id:inspector-summary-save");
  await app.waitUntil(() => app.shows("id:inspector-summary-manual-badge"));
  expect(app.value("id:inspector-note")).toBe("个人收藏备注");

  // Wait for immediate persistence to flush separated Scheme A fields into /mock/library.json
  await app.waitUntil(() => {
    const saved = JSON.parse(files["/mock/library.json"] ?? "{}");
    return saved[id]?.xManualTitleHashes?.includes(hash) &&
      saved[id]?.xManualSummaryHashes?.includes(hash) &&
      saved[id]?.xTitles?.[hash] === "各地区仓储成本变化复盘" &&
      saved[id]?.xSummaries?.[hash] === "华东华南仓储单件成本持续下降。" &&
      saved[id]?.note === "个人收藏备注";
  });

  // Restart app against same persisted files -> all 3 distinct fields and locks survive
  const restarted = await open("./App.tsx", {
    width: 1200, height: 760, platform: "macos", locale: "zh-CN", modules,
  });
  await restarted.press("id:nav-x");
  await restarted.press("id:source-chip-ext:x_team");
  await restarted.waitUntil(() => restarted.shows("id:inspector-title-manual-badge"));
  expect(restarted.shows("id:inspector-summary-manual-badge")).toBe(true);
  expect(restarted.texts().join(" ")).toContain("各地区仓储成本变化复盘");
  expect(restarted.texts().join(" ")).toContain("华东华南仓储单件成本持续下降。");
  expect(restarted.value("id:inspector-note")).toBe("个人收藏备注");

  // Unlock summary & reset title back to original/summary fallback
  await restarted.press("id:inspector-summary-unlock");
  await restarted.waitUntil(() => !restarted.shows("id:inspector-summary-manual-badge"));
  await restarted.press("id:inspector-title-reset");
  await restarted.waitUntil(() => !restarted.shows("id:inspector-title-manual-badge"));
});
