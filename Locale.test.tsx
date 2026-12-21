import { expect, open, test } from "nsh/test";
import { buildSampleImportFiles } from "./tests/sample-fixture";

test("Issue #12: switching languages updates existing controls and newly opened pages", async () => {
  const app = await open("./App.tsx", {
    width: 1200, height: 760, platform: "macos", locale: "zh-CN",
  });
  const general = async () => {
    await app.press("id:nav-settings-page");
    await app.press("id:settings-tab-general");
  };
  const check = (...labels: string[]) => {
    const text = app.texts().join("\n");
    for (const label of labels) expect(text).toContain(label);
  };

  await general();
  check("常规与备份", "快捷键与语言", "全部标签");
  await app.press("id:locale-en");
  check("Settings", "General & Backup", "Interface Language", "Back to Bookmarks",
    "Shortcuts & Language", "Apply Tag Rules", "Export Metadata Backup (JSON)", "All Tags", "Add Account",
    "Quick Search", "Auto Organize");
  expect(app.texts().join("\n")).not.toContain("Add / Import");
  expect(app.texts().filter((s) => /[\u3400-\u9fff]/.test(s) && s !== "简体中文")).toEqual([]);
  await app.press("id:settings-tab-sync");
  check("Sync Interval", "URL Normalization & Deduplication");
  await app.press("id:settings-tab-providers");
  check("Model Providers", "Display Name", "Default Model");
  await app.press("id:add-provider-btn");
  check("OpenAI-compatible API");
  await app.press("id:nav-sources-page");
  check("Connect your Google accounts in three steps");
  expect(app.texts()).not.toContain("Load Demo Data");
  app.onPick(() => buildSampleImportFiles());
  await app.press("id:sources-pick-file-btn");
  await app.press("id:nav-tags-page");
  check("Tag Directory", "By Name", "Expand All");
  await app.press("id:nav-organize-page");
  check("AI Semantic Organization", "Uncategorized Only", "Tag by technology");
  expect(app.value("id:ai-instruction-input")).toContain("Group by category");
  await app.clear("id:ai-instruction-input");
  await app.type("id:ai-instruction-input", "保留 my draft");
  await app.press("Back to Bookmarks");
  check("Last Visited", "Recently Added", "Title", "Quick Search");
  await app.press("GitHub · longbridge/nsh");
  check("Copy URL", "Copy Markdown", "Hide from Library");
  await general();
  await app.press("id:locale-zh");
  check("设置", "常规与备份", "界面语言", "返回书签", "快捷键与语言", "导出整理信息备份（JSON）",
    "全部标签", "接入账号", "快速搜索", "刷新书签库", "书签库刷新于");
  expect(app.texts().join(" ")).not.toContain("接入/导入");
  expect(app.texts().join(" ")).not.toContain("General & Backup");
  await app.press("id:nav-organize-page");
  check("仅未分类", "按技术栈精细打标");
  expect(app.value("id:ai-instruction-input")).toBe("保留 my draft");
  await app.press("返回书签");
  check("最近访问", "标题", "复制链接", "复制 Markdown", "从库中隐藏");
  await general();
  await app.press("id:locale-en");
  check("General & Backup", "Export Metadata Backup (JSON)");
});

test("Issue #12: language selection and quick search follow an English start at minimum width", async () => {
  const app = await open("./App.tsx", {
    width: 860, height: 520, platform: "macos", locale: "en-US",
  });
  await app.press("id:nav-settings-page");
  await app.press("id:settings-tab-general");
  const selected = (id: string) => app.viewStyle("id:locale-" + id)?.backgroundColor;
  const primary = selected("en");
  expect(primary).not.toBe(selected("zh"));
  expect(app.texts()).toContain("Interface Language");
  for (const id of ["locale-en", "locale-zh", "settings-tab-general", "open-quick-search-btn", "statusbar-organize-btn"]) {
    const box = app.layout("id:" + id)!;
    expect([id, box.clipped, box.x + box.width <= 860]).toEqual([id, false, true]);
  }
  await app.press("id:open-quick-search-btn");
  expect(app.windowIds()).toContain("quick");
  expect(app.texts()).toContain("Select");
  await app.window("quick").pressClose();
  await app.press("id:locale-zh");
  await app.waitUntil(() => selected("zh") === primary, { timeout: 700 });
  expect(app.texts()).toContain("界面语言");
  await app.press("id:open-quick-search-btn");
  expect(app.texts()).toContain("选择");
});

test("Issue #12: built-in page text fits the minimum width and has no untranslated keys", async () => {
  for (const locale of ["en-US", "zh-CN"]) {
    const app = await open("./App.tsx", { width: 860, height: 520, platform: "macos", locale });
    // Use an empty library so names, tags and notes cannot be mistaken for interface text.
    for (const id of ["nav-settings-page", "settings-tab-general", "settings-tab-sync",
      "nav-sources-page", "nav-organize-page", "nav-tags-page"]) {
      await app.press("id:" + id);
      const issues: string[] = [];
      for (const text of app.texts()) {
        if (!text.trim() || text === "简体中文") continue;
        if (/^((zh-CN|en|worker)\.|.*%\{)/.test(text) ||
          (locale === "en-US" && /[\u3400-\u9fff]/.test(text))) {
          issues.push(text);
        }
        const selector = "text:" + text;
        if (text.length < 3 || app.count(selector) !== 1) continue;
        const box = app.layout(selector);
        if (box && (box.x < -1 || box.x + box.width > 861)) issues.push(text);
      }
      expect({ locale, id, issues }).toEqual({ locale, id, issues: [] });
    }
  }
});
