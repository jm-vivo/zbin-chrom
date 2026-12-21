import { describe, expect, open, test } from "nsh/test";
import {
  buildSampleImportFiles,
  SAMPLE_IMPORTED_SOURCE_IDS,
} from "./tests/sample-fixture";

const CHROME_WORK_ID = SAMPLE_IMPORTED_SOURCE_IDS["chrome:Profile 1"]!;
const EDGE_DEFAULT_ID = SAMPLE_IMPORTED_SOURCE_IDS["edge:Default"]!;
const ARC_DESIGN_ID = SAMPLE_IMPORTED_SOURCE_IDS["arc:Default"]!;

describe("书签中枢 App E2E", () => {
  test("imports bookmark fixtures, filters with search query, and shows URL in inspector", async () => {
    const app = await open("./App.tsx", {
      width: 1200,
      height: 760,
      platform: "macos",
      locale: "zh-CN",
    });

    await app.waitUntil(
      () => app.shows("id:pick-import-btn") || app.shows("id:bookmark-list"),
      { timeout: 5000 },
    );
    expect(app.shows("id:load-demo-btn")).toBe(false);

    app.onPick(() => buildSampleImportFiles());
    if (app.shows("id:pick-import-btn")) {
      await app.press("id:pick-import-btn");
    } else {
      await app.press("id:nav-sources-page");
      await app.press("id:sources-pick-file-btn");
    }

    await app.waitUntil(
      () => app.texts().some((t) => t.includes("Native Shell")),
      { timeout: 5000 },
    );

    // Search with structured syntax
    await app.type("id:main-search-input", "site:github.com tag:dev");

    await app.waitUntil(
      () => app.texts().some((t) => t.includes("longbridge/nsh")),
      { timeout: 5000 },
    );

    // Select GitHub row and verify inspector displays URL
    await app.press("GitHub · longbridge/nsh");
    await app.waitUntil(
      () =>
        app
          .texts()
          .some((t) => t.includes("https://github.com/longbridge/nsh")),
      { timeout: 5000 },
    );

    expect(app.texts()).toContain("https://github.com/longbridge/nsh");

    // Clear search and test smart view + sources & settings navigation
    await app.clear("id:main-search-input");
    await app.press("id:nav-dup");
    await app.waitUntil(
      () => app.texts().some((t) => t.includes("Native Shell")),
      { timeout: 5000 },
    );

    // Test dedicated TagsPage 1st/2nd-level directory tree (Issues #8 & #9)
    // Sidebar has compact `nav-tags-page` entry and no cluttered flat tag pill list
    expect(app.shows("id:nav-tags-page")).toBe(true);
    await app.press("id:nav-tags-page");
    await app.waitUntil(() => app.shows("id:tags-page"), { timeout: 5000 });
    expect(app.texts().some((t) => t.includes("标签目录与分类管理"))).toBe(
      true,
    );
    expect(app.shows("id:tags-directory-tree")).toBe(true);
    expect(app.shows("id:tags-directory-detail")).toBe(true);

    // Switch sort order between name & count without error
    await app.press("id:tags-sort-name");
    await app.press("id:tags-sort-count");

    // Rename/categorize a flat tag into a 1st/2nd-level directory and verify tree hierarchy + 1st-level group filter
    await app.press("id:tag-edit-btn-dev");
    await app.waitUntil(() => app.shows("id:tag-rename-input-dev"), {
      timeout: 5000,
    });
    await app.clear("id:tag-rename-input-dev");
    await app.type("id:tag-rename-input-dev", "开发/核心工程");
    await app.press("id:tag-rename-save-dev");
    await app.waitUntil(() => app.shows("id:tag-dir-cat:开发"), {
      timeout: 5000,
    });
    expect(app.shows("id:tag-tree-child-开发/核心工程")).toBe(true);

    // Click 1st-level directory aggregated bookmark filter -> shows active-tag-banner for 一级目录
    await app.press("id:overview-view-group-cat:开发");
    await app.waitUntil(() => app.shows("id:active-tag-banner"), {
      timeout: 5000,
    });
    expect(app.texts().some((t) => t.includes("一级目录"))).toBe(true);
    expect(app.texts().some((t) => t.includes("开发 / 全部子分类"))).toBe(true);

    // Return to TagsPage and test clicking a single tag pill
    await app.press("id:nav-tags-page");
    await app.waitUntil(() => app.shows("id:tags-page"), { timeout: 5000 });
    await app.press("id:tag-pill-docs");
    await app.waitUntil(() => app.shows("id:active-tag-banner"), {
      timeout: 5000,
    });
    expect(app.texts().some((t) => t.includes("标签筛选"))).toBe(true);

    // Test One-Click Automated Organize & Undo flow (+ AI NL workspace rendered)
    await app.press("id:nav-organize-page");
    await app.waitUntil(() => app.shows("id:organize-page"), { timeout: 5000 });
    expect(app.shows("id:ai-organize-section")).toBe(true);
    expect(app.shows("id:ai-instruction-input")).toBe(true);
    expect(app.shows("id:start-ai-organize-btn")).toBe(true);
    expect(app.texts().some((t) => t.includes("一键自动化整理书签"))).toBe(
      true,
    );
    await app.press("id:run-auto-organize-btn");
    await app.waitUntil(() => app.shows("id:organize-report-banner"), {
      timeout: 5000,
    });
    expect(app.shows("id:undo-auto-organize-btn")).toBe(true);
    await app.press("id:undo-auto-organize-btn");
    await app.waitUntil(() => !app.shows("id:organize-report-banner"), {
      timeout: 5000,
    });

    await app.press("id:nav-sources-page");
    await app.waitUntil(() => app.shows("id:sources-page"), { timeout: 5000 });
    expect(app.shows("id:account-connect-wizard")).toBe(true);
    expect(app.texts()).not.toContain("使用演示数据");
    expect(app.texts().some((t) => t.includes("Google Chrome"))).toBe(true);

    // Test 1-click file picker import on SourcesPage
    const sampleHtml = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
  <DT><H3>账号导出</H3>
  <DL><p>
    <DT><A HREF="https://docs.python.org/3/" ADD_DATE="1797604200">Python 官方文档</A>
  </DL><p>
</DL><p>`;
    app.onPick(() => [
      {
        name: "work_google_bookmarks.html",
        type: "text/html",
        data: new TextEncoder().encode(sampleHtml),
      },
    ]);
    await app.press("id:sources-pick-file-btn");
    await app.waitUntil(
      () => app.texts().some((t) => t.includes("Python 官方文档")),
      { timeout: 5000 },
    );
    expect(app.texts()).toContain("Python 官方文档");

    // Test T3-Code-style Settings / AI Model Providers management (Issue #10)
    await app.press("id:nav-settings-page");
    await app.waitUntil(() => app.shows("id:settings-page"), { timeout: 5000 });
    expect(app.shows("id:settings-providers-section")).toBe(true);
    expect(app.shows("id:provider-row-codex")).toBe(true);
    expect(app.shows("id:provider-row-claude")).toBe(true);
    expect(app.shows("id:provider-row-google")).toBe(true);
    expect(app.shows("id:provider-detail-card")).toBe(true);

    // Add a 2nd Google account instance, rename it, and verify it dynamically syncs to OrganizePage
    await app.press("id:add-provider-btn");
    await app.waitUntil(() => app.shows("id:add-provider-picker"), {
      timeout: 5000,
    });
    await app.press("id:add-provider-kind-google");
    await app.waitUntil(() => app.shows("id:provider-row-google-2"), {
      timeout: 5000,
    });
    expect(app.shows("id:google-login-btn")).toBe(true);
    expect(app.shows("id:provider-check-btn")).toBe(true);
    expect(app.shows("id:copy-provider-login-btn")).toBe(true);
    expect(app.texts().some((t) => t.includes(".zbin-chrom/accounts/google-2-"))).toBe(true);
    await app.clear("id:provider-display-name-input");
    await app.type("id:provider-display-name-input", "google two-zb");
    await app.waitUntil(
      () => app.texts().some((t) => t.includes("google two-zb")),
      { timeout: 5000 },
    );

    // Switch back to OrganizePage and confirm new custom provider instance appears dynamically
    await app.press("id:nav-organize-page");
    await app.waitUntil(() => app.shows("id:organize-page"), { timeout: 5000 });
    expect(app.shows("id:organize-manage-providers-btn")).toBe(true);
    expect(app.shows("id:organize-provider-btn-google-2")).toBe(true);
    expect(app.texts().some((t) => t.includes("google two-zb"))).toBe(true);

    await app.press("id:organize-provider-btn-google-2");
    await app.press("id:start-ai-organize-btn");
    await app.waitUntil(() => app.texts().some((t) => t.includes("查看此 Google 账号的授权状态")), { timeout: 5000 });
    await app.press("id:provider-status-google-2");
    await app.waitUntil(() => app.shows("id:google-login-btn"), { timeout: 5000 });
    expect(app.texts().some((t) => t.includes(".zbin-chrom/accounts/google-2-"))).toBe(true);
    await app.press("id:nav-organize-page");
    // Jump straight back to Settings via OrganizePage shortcut & check Sync tab
    await app.press("id:organize-manage-providers-btn");
    await app.waitUntil(() => app.shows("id:settings-providers-section"), {
      timeout: 5000,
    });
    await app.press("id:settings-tab-sync");
    await app.waitUntil(
      () => app.texts().some((t) => t.includes("URL 规范化与去重规则")),
      { timeout: 5000 },
    );
    expect(app.texts().some((t) => t.includes("URL 规范化与去重规则"))).toBe(
      true,
    );
  });

  test("Issue #15: model logos follow the configured model across Settings and Organize", async () => {
    const app = await open("./App.tsx", {
      width: 1200, height: 1080, platform: "macos", locale: "zh-CN",
    });
    const checkLogo = (id: string, brand: string) => {
      expect(app.accessibility("id:" + id)?.label).toBe(brand);
      const box = app.layout("id:" + id)!;
      expect(box.width > 0 && box.width === box.height && !box.clipped).toBe(true);
    };
    await app.press("id:nav-settings-page");
    checkLogo("provider-logo-codex", "Codex");
    checkLogo("provider-logo-claude", "Claude");
    checkLogo("provider-logo-google", "Gemini");
    await app.press("id:add-provider-btn");
    checkLogo("add-provider-logo-google", "Gemini");
    checkLogo("add-provider-logo-openai-compatible", "API");
    await app.press("id:add-provider-kind-openai-compatible");
    checkLogo("provider-logo-api", "Qwen");
    await app.clear("id:provider-display-name-input");
    await app.type("id:provider-display-name-input", "codex key");
    await app.clear("id:provider-model-input");
    checkLogo("provider-logo-api", "API");
    for (const [model, brand] of [["gpt-6.1-sol", "OpenAI"], ["google/gemini-2.5-flash", "Gemini"]]) {
      await app.clear("id:provider-model-input");
      await app.type("id:provider-model-input", model);
      checkLogo("provider-logo-api", brand);
      checkLogo("provider-detail-logo", brand);
    }
    await app.press("id:nav-organize-page");
    await app.press("id:organize-provider-btn-api");
    checkLogo("organize-provider-logo-api", "Gemini");
    expect(app.texts()).toContain("codex key");
    await app.press("id:provider-status-api");
    await app.press("id:provider-switch-api");
    checkLogo("provider-logo-api", "Gemini");
    await app.press("id:nav-organize-page");
    expect(app.shows("id:organize-provider-btn-api")).toBe(false);
  });

  test("reopens main window on macOS reopen after closing it (Issue #4)", async () => {
    const app = await open("./App.tsx", {
      width: 1200,
      height: 760,
      platform: "macos",
      locale: "zh-CN",
    });

    await app.waitUntil(() => app.windowIds().includes("main"), {
      timeout: 5000,
    });
    expect(app.window("main").state()).not.toBeNull();

    // First close -> app stays alive on macOS, main window closes
    await app.window("main").pressClose();
    await app.waitUntil(() => !app.windowIds().includes("main"), {
      timeout: 5000,
    });
    expect(app.quit()).toBe(false);

    // Dock / Finder reopen -> main window immediately reopens and displays UI
    await app.reopen();
    await app.waitUntil(() => app.windowIds().includes("main"), {
      timeout: 5000,
    });
    expect(app.window("main").state()).not.toBeNull();
    await app.waitUntil(
      () => app.shows("id:nav-organize-page") && app.shows("id:bookmark-list"),
      { timeout: 5000 },
    );

    // Second close & reopen cycle confirms controlled signal stays synced
    await app.window("main").pressClose();
    await app.waitUntil(() => !app.windowIds().includes("main"), {
      timeout: 5000,
    });
    await app.reopen();
    await app.waitUntil(() => app.windowIds().includes("main"), {
      timeout: 5000,
    });
    expect(app.window("main").state()).not.toBeNull();
  });
});

describe("方案 16 · 书签库", () => {
  async function openLibrary(width: number, height: number, locale = "zh-CN") {
    const app = await open("./App.tsx", { width, height, platform: "macos", locale });
    await app.waitUntil(() => app.shows("id:pick-import-btn"));
    expect(app.shows("id:load-demo-btn")).toBe(false);
    expect(app.layout("id:pick-import-btn")?.clipped).toBe(false);
    app.onPick(() => buildSampleImportFiles());
    await app.press("id:pick-import-btn");
    await app.waitUntil(() => app.shows("id:inspector-open-btn"));
    return app;
  }

  test("keeps the rail, source selector, selected row and inspector actions in bounds", async () => {
    for (const locale of ["zh-CN", "en-US"]) {
      const app = await openLibrary(860, 520, locale);
      const box = (id: string) => app.layout("id:" + id)!;
      for (const [width, height] of [[860, 520], [1200, 760], [1440, 900]]) {
        await app.setViewport(width, height);
        const rail = box("navigation-rail");
        const search = box("search-shell");
        const bar = box("source-bar");
        const list = box("bookmark-list");
        const sheet = box("inspector-panel");
        const stripe = box("selection-stripe");
        expect(rail.width).toBe(60);
        expect(rail.y).toBe(search.y);
        expect(sheet.y).toBe(search.y);
        expect(rail.x + rail.width + 10 <= search.x).toBe(true);
        expect(search.x + search.width + 10 <= sheet.x).toBe(true);
        expect(search.y + search.height <= bar.y && bar.y + bar.height <= list.y).toBe(true);
        expect(stripe.x > list.x && stripe.x < list.x + 10).toBe(true);
        expect(stripe.width).toBe(3);
        expect(app.viewStyle("id:selection-stripe")?.backgroundColor).toBe("#2f66f6ff");
        expect(box("inspector-copy-btn").y).toBe(box("inspector-open-btn").y);
        expect(sheet.y + sheet.height - box("inspector-open-btn").y < 65).toBe(true);
        for (const id of ["sidebar-brand-logo", "sidebar-brand-logo-image", "nav-all", "nav-hidden", "nav-settings-page", "source-chip-all",
          `source-chip-${CHROME_WORK_ID}`, "source-menu", "sort-bar", "inspector-open-btn", "inspector-copy-btn"]) {
          const b = box(id);
          expect([id, b.clipped, b.x + b.width <= width, b.y + b.height <= height]).toEqual([id, false, true, true]);
        }
      }
    }
  });

  test("combines profile, star and search, then shows the right profile and copies the selected URL", async () => {
    const app = await openLibrary(1200, 760);
    await app.press("id:nav-starred");
    await app.type("id:main-search-input", "site:nsh.dev");
    await app.press(`id:source-chip-${CHROME_WORK_ID}`);
    expect(app.texts()).toContain("打开 Chrome");
    await app.press(`id:source-chip-${EDGE_DEFAULT_ID}`);
    expect(app.value("id:main-search-input")).toBe("site:nsh.dev");
    expect(app.texts()).toContain("打开 Edge");
    expect(app.texts()).toContain("2 来源");
    await app.press("id:inspector-copy-btn");
    expect(app.clipboard()).toBe("https://nsh.dev/docs/project-structure/");
    await app.press("id:inspector-star");
    expect(app.shows("id:inspector-open-btn")).toBe(false);
    await app.press("id:nav-all");
    expect(app.texts()).toContain("打开 Edge");
    await app.press("id:source-chip-all");
    expect(app.texts()).toContain("打开 Chrome");
    expect(app.value("id:main-search-input")).toBe("site:nsh.dev");
  });

  test("makes offscreen profiles accessible and resets a disabled source", async () => {
    const app = await openLibrary(860, 520);
    await app.press("id:source-menu");
    await app.press(`id:source-option-${ARC_DESIGN_ID}`);
    expect(app.layout(`id:source-chip-${ARC_DESIGN_ID}`)?.clipped).toBe(false);
    expect(app.texts()).toContain("打开 Arc");
    await app.press("id:source-chip-all");
    expect(app.layout(`id:source-chip-${CHROME_WORK_ID}`)?.clipped).toBe(false);
    await app.press(`id:source-chip-${CHROME_WORK_ID}`);
    await app.press("id:nav-sources-page");
    await app.press(`id:source-enabled-${CHROME_WORK_ID}`);
    await app.press("id:nav-all");
    expect(app.shows(`id:source-chip-${CHROME_WORK_ID}`)).toBe(false);
    expect(app.viewStyle("id:source-chip-all")?.backgroundColor).toBe("#1e293bff");
    expect(app.shows("id:inspector-open-btn")).toBe(true);
  });

  test("keeps tag drafts local to a selection and supports clearing an empty combined filter", async () => {
    const app = await openLibrary(1200, 760);
    await app.type("id:inspector-tag-input", "draft");
    await app.press("Native Shell · Project structure");
    expect(app.value("id:inspector-tag-input")).toBe("");
    await app.type("id:inspector-tag-input", "临时目录/界面");
    await app.press("id:inspector-tag-add");
    expect(app.texts()).toContain("#临时目录/界面");
    await app.press("#临时目录/界面");
    expect(app.shows("id:active-tag-banner")).toBe(true);
    await app.press(`id:source-chip-${ARC_DESIGN_ID}`);
    expect(app.shows("id:inspector-open-btn")).toBe(false);
    await app.press("id:clear-library-filters");
    expect(app.shows("id:active-tag-banner")).toBe(false);
    expect(app.shows("id:inspector-open-btn")).toBe(true);
    expect(app.viewStyle("id:source-chip-all")?.backgroundColor).toBe("#1e293bff");
  });

  test("scrolls the selection with the keyboard and keeps extra views reachable", async () => {
    const app = await openLibrary(860, 520, "en-US");
    for (let i = 0; i < 9; i++) await app.keyboard.press("down");
    expect(app.layout("id:selection-stripe")?.clipped).toBe(false);
    await app.press("id:filter-toggle");
    await app.press("id:nav-dead");
    expect(app.texts()).toContain("Dead Links");
    expect(app.texts()).toContain("Dead Links · 0");
    await app.press("id:nav-all");
    await app.press("id:nav-inbox");
    expect(app.shows("id:inspector-open-btn")).toBe(true);
    await app.press("id:nav-recent");
    expect(app.shows("id:bookmark-list")).toBe(true);
  });

  test("Issue #35: warns cross-source scope before hiding, supports immediate undo, and recovers from Hidden view by title/URL/source", async () => {
    const app = await openLibrary(1200, 760, "zh-CN");

    // Select a cross-source duplicate bookmark with star, tags, and note
    await app.press("GitHub · longbridge/nsh");
    await app.waitUntil(
      () => app.texts().includes("https://github.com/longbridge/nsh"),
      { timeout: 5000 },
    );
    expect(app.value("id:inspector-note")).toBe("Native Shell 源码仓库与 release 页面");
    expect(app.texts()).toContain("#opensource");

    // 1. Click Hide -> must show confirmation dialog with multi-source impact scope & browser safety note
    await app.press("id:inspector-hide-btn");
    await app.waitUntil(() => app.shows("id:hide-confirm-dialog"), { timeout: 5000 });
    const dialogText = app.texts().join("\n");
    expect(dialogText).toContain("3 个来源");
    expect(dialogText).toContain("Chrome·工作");
    expect(dialogText).toContain("Chrome·个人");
    expect(dialogText).toContain("Brave·测试");
    expect(dialogText).toContain("绝不改动原浏览器书签");

    // Cancel keeps the bookmark visible
    await app.press("id:hide-confirm-cancel");
    await app.waitUntil(() => !app.shows("id:hide-confirm-dialog"), { timeout: 5000 });
    expect(app.texts()).toContain("GitHub · longbridge/nsh");

    // Confirm hide -> removes from unified list and shows immediate Undo action in toast
    await app.press("id:inspector-hide-btn");
    await app.waitUntil(() => app.shows("id:hide-confirm-submit"), { timeout: 5000 });
    await app.press("id:hide-confirm-submit");
    await app.waitUntil(() => app.shows("id:toast-undo-hide-btn"), { timeout: 5000 });
    expect(app.texts()).not.toContain("GitHub · longbridge/nsh");
    expect(app.shows("id:nav-hidden-badge")).toBe(true);

    // 2. Immediate Undo restores the bookmark right away with star, tags, and note intact
    await app.press("id:toast-undo-hide-btn");
    await app.waitUntil(
      () => app.texts().includes("GitHub · longbridge/nsh"),
      { timeout: 5000 },
    );
    expect(app.value("id:inspector-note")).toBe("Native Shell 源码仓库与 release 页面");
    expect(app.texts()).toContain("#opensource");
    expect(app.shows("id:nav-hidden-badge")).toBe(false);

    // 3. Hide two bookmarks (GitHub [Chrome/Brave] & Figma [Edge/Arc]) and recover via Hidden view
    await app.press("id:inspector-hide-btn");
    await app.waitUntil(() => app.shows("id:hide-confirm-submit"), { timeout: 5000 });
    await app.press("id:hide-confirm-submit");
    await app.waitUntil(() => app.shows("id:nav-hidden-badge"), { timeout: 5000 });

    await app.type("id:main-search-input", "Figma");
    await app.waitUntil(
      () => app.texts().some((text) => text.includes("Figma")),
      { timeout: 5000 },
    );
    await app.press("id:inspector-hide-btn");
    await app.waitUntil(() => app.shows("id:hide-confirm-submit"), { timeout: 5000 });
    await app.press("id:hide-confirm-submit");
    await app.clear("id:main-search-input");

    // Open persistent Hidden view from Sidebar
    await app.press("id:nav-hidden");
    await app.waitUntil(() => app.shows("id:hidden-view-banner"), { timeout: 5000 });
    expect(app.texts().some((text) => text.includes("已隐藏书签 · 2 条"))).toBe(true);

    // Filter hidden list by title
    await app.type("id:main-search-input", "Figma");
    await app.waitUntil(
      () => !app.texts().includes("GitHub · longbridge/nsh"),
      { timeout: 5000 },
    );
    expect(app.texts().some((text) => text.includes("Figma"))).toBe(true);

    // Filter hidden list by full URL
    await app.clear("id:main-search-input");
    await app.type("id:main-search-input", "https://github.com/longbridge/nsh");
    await app.waitUntil(
      () => app.texts().includes("GitHub · longbridge/nsh"),
      { timeout: 5000 },
    );
    expect(app.texts()).not.toContain("Figma Recents");
    expect(app.texts()).toContain("1 条");

    // Filter hidden list by source chip (Arc only has Figma)
    await app.clear("id:main-search-input");
    await app.press(`id:source-chip-${ARC_DESIGN_ID}`);
    await app.waitUntil(
      () => !app.texts().includes("GitHub · longbridge/nsh"),
      { timeout: 5000 },
    );
    expect(app.texts().some((text) => text.includes("Figma"))).toBe(true);

    // Restore Figma individually via Inspector restore button
    await app.press("id:inspector-restore-btn");
    await app.press("id:source-chip-all");
    await app.waitUntil(
      () => app.texts().includes("GitHub · longbridge/nsh"),
      { timeout: 5000 },
    );
    expect(app.texts().some((text) => text.includes("已隐藏书签 · 1 条"))).toBe(true);

    // Restore remaining hidden bookmark via batch restore button
    await app.press("id:hidden-restore-all-btn");
    await app.waitUntil(() => app.shows("id:hidden-empty-state"), { timeout: 5000 });
    expect(app.texts()).toContain("暂无已隐藏的书签");

    // Return to All Bookmarks and confirm GitHub metadata (note, tags, star) is intact
    await app.press("id:hidden-empty-back-btn");
    await app.press("GitHub · longbridge/nsh");
    await app.waitUntil(
      () => app.value("id:inspector-note") === "Native Shell 源码仓库与 release 页面",
      { timeout: 5000 },
    );
    expect(app.texts()).toContain("#dev");
    expect(app.texts()).toContain("#opensource");
    expect(app.accessibility("id:inspector-star")?.selected).toBe(true);
  });

  test("Issue #35: English locale renders hide confirmation and Hidden view cleanly at minimum width", async () => {
    const app = await openLibrary(860, 520, "en-US");
    await app.press("GitHub · longbridge/nsh");
    await app.press("id:inspector-hide-btn");
    await app.waitUntil(() => app.shows("id:hide-confirm-dialog"), { timeout: 5000 });
    const dialogText = app.texts().join("\n");
    expect(dialogText).toContain("Hide this bookmark?");
    expect(dialogText).toContain("merges 3 sources");
    expect(dialogText).toContain("original browser bookmarks are never modified");
    await app.press("id:hide-confirm-submit");
    await app.waitUntil(() => app.shows("id:toast-undo-hide-btn"), { timeout: 5000 });
    expect(app.texts()).toContain("Undo");
    await app.press("id:nav-hidden");
    await app.waitUntil(() => app.shows("id:hidden-view-banner"), { timeout: 5000 });
    expect(app.texts().some((text) => text.includes("Hidden Bookmarks · 1"))).toBe(true);
    expect(app.shows("id:inspector-restore-btn")).toBe(true);
    expect(app.texts().some((text) => /^((zh-CN|en)\.|.*%\{)/.test(text))).toBe(false);
  });

  test("Issue #35: persists hidden bookmark across full app restart and restores original tags, note, and star without touching browser files", async () => {
    const virtualDataDir = "/virtual-data";
    const files = new Map<string, string>();
    const writtenPaths: string[] = [];

    const fsStub = {
      mkdir: async () => {},
      writeFile: async (p: string, data: string | Uint8Array) => {
        writtenPaths.push(p);
        const text = typeof data === "string" ? data : new TextDecoder().decode(data);
        files.set(p, text);
      },
      readFile: async (p: string) => {
        const val = files.get(p);
        if (val === undefined) {
          const err = new Error(`ENOENT: ${p}`) as Error & { code?: string };
          err.code = "ENOENT";
          throw err;
        }
        return val;
      },
      readdir: async (dir: string) => {
        const prefix = dir.endsWith("/") ? dir : `${dir}/`;
        const names = new Set<string>();
        for (const key of files.keys()) {
          if (key.startsWith(prefix)) {
            const rest = key.slice(prefix.length);
            const first = rest.split("/")[0];
            if (first) names.add(first);
          }
        }
        return Array.from(names).sort();
      },
      stat: async (p: string) => {
        if (!files.has(p)) {
          const err = new Error(`ENOENT: ${p}`) as Error & { code?: string };
          err.code = "ENOENT";
          throw err;
        }
        return { mtimeMs: 1797673200000, size: files.get(p)!.length };
      },
      unlink: async (p: string) => {
        files.delete(p);
      },
      exists: async (p: string) => {
        if (files.has(p)) return true;
        const prefix = p.endsWith("/") ? p : `${p}/`;
        for (const key of files.keys()) {
          if (key.startsWith(prefix)) return true;
        }
        return false;
      },
    };

    const sharedModules = {
      "fs/promises": {
        "default.mkdir": fsStub.mkdir,
        "default.writeFile": fsStub.writeFile,
        "default.readFile": fsStub.readFile,
        "default.readdir": fsStub.readdir,
        "default.stat": fsStub.stat,
        "default.unlink": fsStub.unlink,
        "default.exists": fsStub.exists,
      },
      process: {
        "default.dataDir": virtualDataDir,
      },
    };

    // Session 1: import fixtures, hide a starred+tagged+noted cross-source bookmark
    const app1 = await open("./App.tsx", {
      width: 1200,
      height: 760,
      platform: "macos",
      locale: "zh-CN",
      modules: sharedModules,
    });
    await app1.waitUntil(() => app1.shows("id:pick-import-btn"), { timeout: 5000 });
    app1.onPick(() => buildSampleImportFiles());
    await app1.press("id:pick-import-btn");
    await app1.waitUntil(() => app1.shows("id:inspector-open-btn"), { timeout: 5000 });

    await app1.press("GitHub · longbridge/nsh");
    await app1.press("id:inspector-hide-btn");
    await app1.waitUntil(() => app1.shows("id:hide-confirm-submit"), { timeout: 5000 });
    await app1.press("id:hide-confirm-submit");
    await app1.waitUntil(
      () => files.has(`${virtualDataDir}/library.json`),
      { timeout: 5000 },
    );

    // Every write stayed inside virtualDataDir — never touching any browser profile file
    expect(writtenPaths.every((p) => p.startsWith(virtualDataDir))).toBe(true);

    // Session 2: cold restart with the same persisted virtualDataDir
    const app2 = await open("./App.tsx", {
      width: 1200,
      height: 760,
      platform: "macos",
      locale: "zh-CN",
      modules: sharedModules,
    });
    await app2.waitUntil(() => app2.shows("id:inspector-open-btn"), { timeout: 5000 });

    // Hidden bookmark stays hidden after restart and badge shows 1
    expect(app2.texts()).not.toContain("GitHub · longbridge/nsh");
    expect(app2.shows("id:nav-hidden-badge")).toBe(true);

    // Navigate to Hidden view, verify metadata is intact, and restore
    await app2.press("id:nav-hidden");
    await app2.waitUntil(
      () => app2.texts().includes("GitHub · longbridge/nsh"),
      { timeout: 5000 },
    );
    expect(app2.value("id:inspector-note")).toBe("Native Shell 源码仓库与 release 页面");
    expect(app2.texts()).toContain("#dev");
    expect(app2.texts()).toContain("#opensource");
    expect(app2.accessibility("id:inspector-star")?.selected).toBe(true);

    await app2.press("id:inspector-restore-btn");
    await app2.waitUntil(() => app2.shows("id:hidden-empty-state"), { timeout: 5000 });

    // Switch back to All Bookmarks and confirm restored item + full metadata
    await app2.press("id:nav-all");
    await app2.press("GitHub · longbridge/nsh");
    await app2.waitUntil(
      () => app2.value("id:inspector-note") === "Native Shell 源码仓库与 release 页面",
      { timeout: 5000 },
    );
    expect(app2.texts()).toContain("#dev");
    expect(app2.texts()).toContain("#opensource");
    expect(app2.accessibility("id:inspector-star")?.selected).toBe(true);
    expect(writtenPaths.every((p) => p.startsWith(virtualDataDir))).toBe(true);
  });
});
