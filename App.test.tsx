import { describe, expect, open, test } from "nsh/test";
import { sanitizeAccountKey, type AccountInjectPayload } from "./src/core/account-bridge";
import { exportBackupJson } from "./src/core/backup";
import { fnv1aHex } from "./src/core/hash";
import { parseNetscapeHtml } from "./src/core/html-importer";
import { normalizeUrl } from "./src/core/normalize";
import {
  buildSampleImportFiles,
  SAMPLE_IMPORTED_SOURCE_IDS,
  type PickedFixtureFile,
} from "./tests/sample-fixture";

const CHROME_WORK_ID = SAMPLE_IMPORTED_SOURCE_IDS["chrome:Profile 1"]!;
const CHROME_PERSONAL_ID = SAMPLE_IMPORTED_SOURCE_IDS["chrome:Default"]!;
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
    await app.press("id:bookmark-list >> GitHub · longbridge/nsh");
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
    await app.waitUntil(() => app.shows("id:rule-apply-confirm"), { timeout: 5000 });
    await app.press("id:confirm-apply-rule-btn");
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
    expect(app.shows("id:account-connect-wizard")).toBe(false);
    expect(app.shows("id:sources-list-section")).toBe(true);
    expect(app.texts()).not.toContain("使用演示数据");
    expect(app.texts().some((t) => t.includes("zbin@company.dev") || t.includes("工作"))).toBe(true);
    // Issue #29: no fake live-sync label and port number stays hidden until diagnostics opened
    expect(app.texts().some((t) => t.includes("联网实时同步"))).toBe(false);
    expect(app.texts().some((t) => t.includes("49271"))).toBe(false);
    expect(app.shows("id:bridge-diagnostics-panel")).toBe(false);
    await app.press("id:bridge-diagnostics-toggle");
    await app.waitUntil(() => app.shows("id:bridge-diagnostics-panel"), {
      timeout: 5000,
    });
    expect(app.texts().some((t) => t.includes("49271"))).toBe(true);
    await app.press("id:bridge-diagnostics-toggle");

    // Open the add-source wizard from the single visible add entry
    const openAddId = app.shows("id:first-sync-add-btn")
      ? "id:first-sync-add-btn"
      : "id:sources-add-source-btn";
    await app.press(openAddId);
    await app.waitUntil(() => app.shows("id:account-connect-wizard"), { timeout: 5000 });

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

  test("Issue #24 (A03): API key input is masked by default, explains storage, and supports session-only, replace, and delete", async () => {
    const MOCK_KEY_1 = "sk-mock-ui-first-1234567890";
    const MOCK_KEY_2 = "sk-mock-ui-second-0987654321";

    for (const locale of ["zh-CN", "en-US"] as const) {
      const app = await open("./App.tsx", {
        width: 860,
        height: 680,
        platform: "macos",
        locale,
      });

      await app.press("id:nav-settings-page");
      await app.waitUntil(() => app.shows("id:settings-providers-section"), {
        timeout: 5000,
      });
      await app.press("id:add-provider-btn");
      await app.press("id:add-provider-kind-openai-compatible");
      await app.waitUntil(() => app.shows("id:provider-api-key-section"), {
        timeout: 5000,
      });

      // Default state: Not Set, input is masked by default (toggle says Show / 显示)
      expect(app.shows("id:provider-api-key-input")).toBe(true);
      expect(app.texts()).toContain(locale === "zh-CN" ? "未设置" : "Not Set");
      expect(app.texts()).toContain(locale === "zh-CN" ? "显示" : "Show");

      // Enter simulated key: raw key never surfaces in visible text list
      await app.type("id:provider-api-key-input", MOCK_KEY_1);
      expect(app.texts().join("\n")).not.toContain(MOCK_KEY_1);

      // Save in session-only mode (also available when OS credential store is unavailable)
      await app.press("id:save-api-key-session-btn");
      await app.waitUntil(() => app.shows("id:provider-api-key-masked"), {
        timeout: 5000,
      });
      expect(app.texts()).toContain("••••••••••••");
      expect(app.texts()).toContain(
        locale === "zh-CN" ? "仅本次会话" : "Session Only",
      );
      expect(app.texts().join("\n")).not.toContain(MOCK_KEY_1);

      // Replace opens an empty, masked draft input (never prefills saved secret)
      await app.press("id:replace-api-key-btn");
      await app.waitUntil(() => app.shows("id:provider-api-key-input"), {
        timeout: 5000,
      });
      expect(app.value("id:provider-api-key-input")).toBe("");
      expect(app.texts()).toContain(locale === "zh-CN" ? "显示" : "Show");
      await app.type("id:provider-api-key-input", MOCK_KEY_2);
      await app.press("id:save-api-key-session-btn");
      await app.waitUntil(() => app.shows("id:provider-api-key-masked"), {
        timeout: 5000,
      });
      expect(app.texts().join("\n")).not.toContain(MOCK_KEY_2);

      // Delete removes key and resets status to Not Set
      await app.press("id:delete-api-key-btn");
      await app.waitUntil(() => app.shows("id:provider-api-key-input"), {
        timeout: 5000,
      });
      expect(app.shows("id:provider-api-key-masked")).toBe(false);
      expect(app.texts()).toContain(locale === "zh-CN" ? "未设置" : "Not Set");

      // Verify zero untranslated keys and zero Chinese characters in en-US
      for (const text of app.texts()) {
        if (!text.trim() || text === "简体中文") continue;
        expect(/^((zh-CN|en|worker|settings|toast)\.|.*%\{)/.test(text)).toBe(false);
        if (locale === "en-US") {
          expect(/[\u3400-\u9fff]/.test(text)).toBe(false);
        }
      }
    }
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

  test("Issue #17 (S10): displays and isolates two no-email same-name Chrome profiles in SourceBar and SourcesPage", async () => {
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

    const enc = new TextEncoder();
    const pidA = "prof_1111aaaa-0000-4000-8000-000000000001";
    const pidB = "prof_2222bbbb-0000-4000-8000-000000000002";
    const idA = `ext:${sanitizeAccountKey("chrome", undefined, undefined, "默认账号", pidA)}`;
    const idB = `ext:${sanitizeAccountKey("chrome", undefined, undefined, "默认账号", pidB)}`;
    expect(idA).not.toBe(idB);

    app.onPick(() => [
      {
        name: "chrome_profile_a.json",
        type: "application/json",
        data: enc.encode(
          JSON.stringify({
            schemaVersion: 2,
            browser: "chrome",
            profileId: pidA,
            profileName: "默认账号",
            syncedAt: 1797673201000,
            bookmarks: [
              {
                id: "0",
                title: "",
                children: [
                  {
                    id: "1",
                    title: "Bookmarks bar",
                    children: [
                      {
                        id: "a1",
                        title: "Alpha Only Bookmark",
                        url: "https://alpha-only.example.com",
                        dateAdded: 1797673201000,
                      },
                    ],
                  },
                ],
              },
            ],
          }),
        ),
      },
      {
        name: "chrome_profile_b.json",
        type: "application/json",
        data: enc.encode(
          JSON.stringify({
            schemaVersion: 2,
            browser: "chrome",
            profileId: pidB,
            profileName: "默认账号",
            syncedAt: 1797673202000,
            bookmarks: [
              {
                id: "0",
                title: "",
                children: [
                  {
                    id: "1",
                    title: "Bookmarks bar",
                    children: [
                      {
                        id: "b1",
                        title: "Beta Only Bookmark",
                        url: "https://beta-only.example.com",
                        dateAdded: 1797673202000,
                      },
                    ],
                  },
                ],
              },
            ],
          }),
        ),
      },
    ]);

    if (app.shows("id:pick-import-btn")) {
      await app.press("id:pick-import-btn");
    } else {
      await app.press("id:nav-sources-page");
      await app.press("id:sources-pick-file-btn");
    }

    await app.waitUntil(
      () =>
        app.shows(`id:source-chip-${idA}`) &&
        app.shows(`id:source-chip-${idB}`),
      { timeout: 5000 },
    );

    const barTexts = app.texts().join(" ");
    expect(barTexts).toContain("#1111aaaa");
    expect(barTexts).toContain("#2222bbbb");

    // Filtering by Profile A shows only Alpha's bookmark
    await app.press(`id:source-chip-${idA}`);
    await app.waitUntil(
      () => app.texts().some((t) => t.includes("Alpha Only Bookmark")),
      { timeout: 5000 },
    );
    expect(app.texts().some((t) => t.includes("Beta Only Bookmark"))).toBe(false);

    // Filtering by Profile B shows only Beta's bookmark
    await app.press(`id:source-chip-${idB}`);
    await app.waitUntil(
      () => app.texts().some((t) => t.includes("Beta Only Bookmark")),
      { timeout: 5000 },
    );
    expect(app.texts().some((t) => t.includes("Alpha Only Bookmark"))).toBe(false);
  });

  test("Issue #17 (S10): SourcesPage renders ambiguous legacy snapshot review in zh-CN & en-US and resolves Keep Separate / Link & Replace", async () => {
    const pidA = "prof_1111aaaa-0000-4000-8000-000000000001";
    const keyA = sanitizeAccountKey("chrome", undefined, undefined, "默认账号", pidA);
    const legacyKey = "chrome_legacydft";

    const vFiles = new Map<string, string>();
    const vDirs = new Set<string>([
      "/",
      "/s10",
      "/s10/injected",
      "/s10/injected/legacy-backup",
      "/s10/injected/migrations",
    ]);

    const legacyRaw = JSON.stringify({
      schemaVersion: 1,
      browser: "chrome",
      profileName: "默认账号",
      syncedAt: 1797600000000,
      bookmarks: [
        {
          id: "0",
          title: "",
          children: [
            {
              id: "1",
              title: "Bookmarks bar",
              children: [
                {
                  id: "l1",
                  title: "Legacy Bookmark",
                  url: "https://legacy-review.example.com",
                  dateAdded: 1797600000000,
                },
              ],
            },
          ],
        },
      ],
    });
    vFiles.set(`/s10/injected/${legacyKey}.json`, legacyRaw);
    vFiles.set(`/s10/injected/legacy-backup/${legacyKey}_deadbeef.json`, legacyRaw);
    vFiles.set(
      `/s10/injected/${keyA}.json`,
      JSON.stringify({
        schemaVersion: 2,
        browser: "chrome",
        profileId: pidA,
        profileName: "默认账号",
        syncedAt: 1797673201000,
        bookmarks: [
          {
            id: "0",
            title: "",
            children: [
              {
                id: "1",
                title: "Bookmarks bar",
                children: [
                  {
                    id: "a1",
                    title: "Upgraded Profile Bookmark",
                    url: "https://upgraded-profile.example.com",
                    dateAdded: 1797673201000,
                  },
                ],
              },
            ],
          },
        ],
      }),
    );
    vFiles.set(
      "/s10/injected/migrations/state.json",
      JSON.stringify({
        schemaVersion: 1,
        pending: [
          {
            id: `mig:${keyA}`,
            browser: "chrome",
            targetSourceId: `ext:${keyA}`,
            targetStorageKey: keyA,
            targetProfileId: pidA,
            targetProfileName: "默认账号",
            targetBookmarkCount: 1,
            reason: "legacy_label_ambiguous",
            candidates: [
              {
                sourceId: `ext:${legacyKey}`,
                storageKey: legacyKey,
                browser: "chrome",
                profileName: "默认账号",
                bookmarkCount: 1,
                syncedAt: 1797600000000,
                backupPath: `/s10/injected/legacy-backup/${legacyKey}_deadbeef.json`,
              },
            ],
            createdAt: 1797673201000,
            updatedAt: 1797673201000,
          },
        ],
        dismissedPairs: [],
      }),
    );

    const norm = (p: string) => p.replace(/\/+/g, "/").replace(/\/$/, "") || "/";
    const ensureParents = (p: string) => {
      const segs = norm(p).split("/").filter(Boolean);
      let cur = "";
      for (let i = 0; i < segs.length - 1; i += 1) {
        cur += `/${segs[i]}`;
        vDirs.add(cur);
      }
    };

    const fsStub = {
      exists: async (p: string) => vFiles.has(norm(p)) || vDirs.has(norm(p)),
      readFile: async (p: string) => {
        const val = vFiles.get(norm(p));
        if (val === undefined) {
          const e = new Error(`ENOENT: ${p}`) as Error & { code: string };
          e.code = "ENOENT";
          throw e;
        }
        return val;
      },
      writeFile: async (p: string, data: string) => {
        const np = norm(p);
        ensureParents(np);
        vFiles.set(np, String(data));
      },
      readdir: async (p: string) => {
        const np = norm(p);
        const prefix = np === "/" ? "/" : `${np}/`;
        const names = new Set<string>();
        for (const k of vFiles.keys()) {
          if (k.startsWith(prefix)) {
            const seg = k.slice(prefix.length).split("/")[0];
            if (seg) names.add(seg);
          }
        }
        for (const d of vDirs) {
          if (d.startsWith(prefix)) {
            const seg = d.slice(prefix.length).split("/")[0];
            if (seg) names.add(seg);
          }
        }
        return Array.from(names).sort();
      },
      stat: async (p: string) => {
        const np = norm(p);
        if (vFiles.has(np)) {
          return {
            mtimeMs: 1797673201000,
            size: vFiles.get(np)!.length,
            isFile: () => true,
            isDirectory: () => false,
          };
        }
        if (vDirs.has(np)) {
          return {
            mtimeMs: 1797673201000,
            size: 0,
            isFile: () => false,
            isDirectory: () => true,
          };
        }
        const e = new Error(`ENOENT: ${p}`) as Error & { code: string };
        e.code = "ENOENT";
        throw e;
      },
      mkdir: async (p: string) => {
        const segs = norm(p).split("/").filter(Boolean);
        let cur = "";
        for (const s of segs) {
          cur += `/${s}`;
          vDirs.add(cur);
        }
      },
      unlink: async (p: string) => {
        vFiles.delete(norm(p));
      },
      rename: async (from: string, to: string) => {
        const nf = norm(from);
        const nt = norm(to);
        const val = vFiles.get(nf);
        if (val !== undefined) {
          ensureParents(nt);
          vFiles.delete(nf);
          vFiles.set(nt, val);
        }
      },
    };

    const app = await open("./App.tsx", {
      width: 860,
      height: 520,
      platform: "macos",
      locale: "zh-CN",
      modules: {
        "fs/promises": {
          "default.exists": fsStub.exists,
          "default.readFile": fsStub.readFile,
          "default.writeFile": fsStub.writeFile,
          "default.readdir": fsStub.readdir,
          "default.stat": fsStub.stat,
          "default.mkdir": fsStub.mkdir,
          "default.unlink": fsStub.unlink,
          "default.rename": fsStub.rename,
        },
        process: {
          "default.dataDir": "/s10",
          "default.platform": "macos",
          "default.spawn": () => ({ on: () => {}, kill: () => {} }),
        },
      },
    });

    await app.press("id:nav-sources-page");
    await app.waitUntil(() => app.shows("id:legacy-migration-panel"), {
      timeout: 5000,
    });
    expect(app.texts().some((t) => t.includes("旧版同步快照待核对"))).toBe(true);
    expect(app.texts().some((t) => t.includes("已保留原始备份副本"))).toBe(true);
    expect(app.texts().some((t) => t.includes("配置 #1111aaaa"))).toBe(true);
    expect(app.texts().some((t) => t.includes("旧版快照"))).toBe(true);

    // Switch to English and verify zero untranslated keys / Chinese UI leaks in review panel
    await app.press("id:nav-settings-page");
    await app.press("id:settings-tab-general");
    await app.press("id:locale-en");
    await app.press("id:nav-sources-page");
    await app.waitUntil(() => app.shows("id:legacy-migration-panel"), {
      timeout: 5000,
    });
    expect(app.texts().some((t) => t.includes("Legacy Snapshots Need Review"))).toBe(true);
    expect(app.texts().some((t) => t.includes("Link & Replace Legacy"))).toBe(true);
    expect(app.texts().some((t) => t.includes("Keep Separate"))).toBe(true);

    // Claim & replace legacy snapshot -> panel resolves, legacy file removed, backup preserved
    await app.press(`id:migration-claim-mig:${keyA}-${legacyKey}`);
    await app.waitUntil(() => !app.shows("id:legacy-migration-panel"), {
      timeout: 5000,
    });
    expect(vFiles.has(`/s10/injected/${legacyKey}.json`)).toBe(false);
    const upgraded = JSON.parse(vFiles.get(`/s10/injected/${keyA}.json`)!) as {
      migratedFrom?: string[];
    };
    expect(upgraded.migratedFrom).toEqual([`ext:${legacyKey}`]);
    const backupFiles = Array.from(vFiles.keys()).filter((k) =>
      k.startsWith("/s10/injected/legacy-backup/"),
    );
    expect(backupFiles.length).toBeGreaterThan(0);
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
        for (const id of ["sidebar-brand-logo", "sidebar-brand-logo-image", "nav-all", "nav-settings-page", "source-chip-all",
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
    await app.press("id:inspector-copy-btn");
    expect(app.clipboard()).toBe("https://nsh.dev/docs/project-structure/");
    await app.press(`id:source-chip-${EDGE_DEFAULT_ID}`);
    expect(app.value("id:main-search-input")).toBe("site:nsh.dev");
    expect(app.texts()).toContain("打开 Edge");
    expect(app.texts()).toContain("2 来源");
    await app.press("id:inspector-copy-btn");
    expect(app.clipboard()).toBe(
      "https://nsh.dev/docs/project-structure?utm_source=hn&utm_campaign=launch",
    );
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
    expect(app.shows(`id:source-enabled-label-${CHROME_WORK_ID}`)).toBe(true);
    expect(app.texts()).toContain("在书签库中显示");
    expect(app.shows(`id:source-hidden-note-${CHROME_WORK_ID}`)).toBe(false);
    await app.press(`id:source-enabled-${CHROME_WORK_ID}`);
    await app.waitUntil(() => app.shows(`id:source-hidden-note-${CHROME_WORK_ID}`), {
      timeout: 3000,
    });
    expect(app.texts().some((s) => s.includes("自动发送更新"))).toBe(true);
    const savedPrefs = JSON.parse(app.storage()["source-prefs"] ?? "{}") as Record<string, boolean>;
    expect(savedPrefs[CHROME_WORK_ID]).toBe(false);
    await app.press("id:nav-all");
    expect(app.shows(`id:source-chip-${CHROME_WORK_ID}`)).toBe(false);
    expect(app.viewStyle("id:source-chip-all")?.backgroundColor).toBe("#1e293bff");
    expect(app.shows("id:inspector-open-btn")).toBe(true);

    // Cold-start recovery: reopening with persisted source prefs restores hidden state and excludes unique bookmarks
    const restarted = await open("./App.tsx", {
      width: 1200,
      height: 760,
      platform: "macos",
      locale: "zh-CN",
      storage: app.storage(),
    });
    await restarted.waitUntil(
      () => restarted.shows("id:pick-import-btn") || restarted.shows("id:inspector-open-btn"),
    );
    if (restarted.shows("id:pick-import-btn")) {
      restarted.onPick(() => buildSampleImportFiles());
      await restarted.press("id:pick-import-btn");
    }
    await restarted.waitUntil(() => restarted.shows("id:inspector-open-btn"));
    expect(restarted.shows(`id:source-chip-${CHROME_WORK_ID}`)).toBe(false);
    expect(restarted.shows(`id:source-chip-${EDGE_DEFAULT_ID}`)).toBe(true);
    await restarted.press("id:nav-sources-page");
    await restarted.waitUntil(
      () => restarted.shows(`id:source-hidden-note-${CHROME_WORK_ID}`),
      { timeout: 3000 },
    );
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

  test("Issue #23 (A01): defaults to filtered work scope, distinguishes modes & costs, and cancel triggers no calls", async () => {
    const app = await openLibrary(1200, 960, "zh-CN");

    // 1. Filter library to Work account before opening Organize
    await app.press(`id:source-chip-${CHROME_WORK_ID}`);
    await app.press("id:nav-organize-page");
    await app.waitUntil(() => app.shows("id:organize-page"), { timeout: 5000 });

    // Default scope is Current List (filtered work account = 13 items, NOT full 27-item library),
    // with mixed-record isolation active and website fetch OFF by default.
    expect(app.shows("id:ai-scope-filter-banner")).toBe(true);
    expect(app.shows("id:offline-disclosure-card")).toBe(true);
    const workText = app.texts().join("\n");
    expect(workText).toContain("待处理：13 条书签");
    expect(workText).toContain("已优先采用当前筛选结果");
    expect(workText).toContain("跨账号混合书签隔离");
    expect(workText).toContain("不访问书签原网站");
    // Offline rules card clearly distinguishes offline rules / no website access / no cost
    expect(workText).toContain("离线规则 · 本机计算");
    expect(workText).toContain("无费用（完全离线）");
    // Default Codex CLI provider clearly discloses cloud service + unknown cost (not local/offline)
    expect(workText).toContain("云端模型 · 本机已登录账号");
    expect(workText).toContain("OpenAI 云端服务");
    expect(workText).toContain("未知（无法预先估价");
    expect(workText).toContain("失败后不自动切换至其他未确认服务方");

    // 2. Add a Local Model (loopback Ollama) and an External API (DeepSeek) in Settings
    await app.press("id:nav-settings-page");
    await app.press("id:add-provider-btn");
    await app.press("id:add-provider-kind-openai-compatible");
    await app.clear("id:provider-display-name-input");
    await app.type("id:provider-display-name-input", "Ollama 本机");

    await app.press("id:add-provider-btn");
    await app.press("id:add-provider-kind-openai-compatible");
    await app.clear("id:provider-display-name-input");
    await app.type("id:provider-display-name-input", "DeepSeek 外部");
    await app.clear("id:provider-api-url-input");
    await app.type("id:provider-api-url-input", "https://api.deepseek.com/v1");
    await app.clear("id:provider-model-input");
    await app.type("id:provider-model-input", "deepseek-chat");
    await app.type("id:provider-api-key-input", "sk-demo-key");

    // 3. Return to OrganizePage (still filtered to Work account -> defaults back to filtered!)
    await app.press("id:nav-organize-page");
    await app.waitUntil(() => app.shows("id:organize-provider-btn-api"), { timeout: 5000 });
    expect(app.texts().join("\n")).toContain("待处理：13 条书签");

    // Drill Local Model
    await app.press("id:organize-provider-btn-api");
    const localText = app.texts().join("\n");
    expect(localText).toContain("本地模型 · 本机接口");
    expect(localText).toContain("127.0.0.1:11434");
    expect(localText).toContain("本机推理无云端费用，转发费用未知");

    // Open pre-execution confirmation panel — MUST NOT start running yet!
    await app.press("id:start-ai-organize-btn");
    await app.waitUntil(() => app.shows("id:ai-confirm-panel"), { timeout: 5000 });
    expect(app.shows("id:confirm-ai-cancel-btn")).toBe(true);
    expect(app.shows("id:confirm-ai-execute-btn")).toBe(true);
    // Only Work source is present in confirmation panel; Personal source is NOT included!
    expect(app.shows(`id:confirm-exclude-source-${CHROME_WORK_ID}`)).toBe(true);
    expect(app.shows(`id:confirm-exclude-source-${CHROME_PERSONAL_ID}`)).toBe(false);

    // Toggle website fetch ON and back OFF independently inside confirmation panel
    await app.press("id:confirm-fetch-switch");
    expect(app.texts().join("\n")).toContain("将联网访问 13 条书签原网站");
    expect(app.texts().join("\n")).toContain("抓回的网页标题/简介");
    await app.press("id:confirm-fetch-switch");
    expect(app.texts().join("\n")).toContain("不访问书签原网站");

    // Exclude a domain inside confirmation panel -> count decreases immediately
    await app.press("id:confirm-exclude-domain-github.com");
    expect(app.texts().join("\n")).toContain("确认并开始执行（11 条）");
    await app.press("id:confirm-reset-exclusions-btn");
    expect(app.texts().join("\n")).toContain("确认并开始执行（13 条）");

    // Cancel while fetching is selected. Reopening must not retain network consent.
    await app.press("id:confirm-fetch-switch");
    await app.press("id:confirm-ai-cancel-btn");
    await app.press("id:start-ai-organize-btn");
    expect(app.texts().join("\n")).toContain("不访问书签原网站");
    // Cancel confirmation -> closes panel with ZERO fetch/model calls
    await app.press("id:confirm-ai-cancel-btn");
    await app.waitUntil(() => !app.shows("id:ai-confirm-panel"), { timeout: 5000 });
    expect(app.shows("id:ai-preview-panel")).toBe(false);

    // Drill External API
    await app.press("id:organize-provider-btn-api-2");
    const extText = app.texts().join("\n");
    expect(extText).toContain("外部 API 服务");
    expect(extText).toContain("api.deepseek.com");
    expect(extText).toContain("未知（无法预先估价");

    // Actively choose All Bookmarks -> widens to full library with warning & shows Personal source to exclude
    await app.press("id:organize-scope-btn-all");
    expect(app.texts().join("\n")).toContain("已主动扩大至全库范围");
    await app.press("id:start-ai-organize-btn");
    await app.waitUntil(() => app.shows("id:ai-confirm-panel"), { timeout: 5000 });
    expect(app.shows(`id:confirm-exclude-source-${CHROME_PERSONAL_ID}`)).toBe(true);
    await app.press("id:confirm-ai-cancel-btn");
    await app.waitUntil(() => !app.shows("id:ai-confirm-panel"), { timeout: 5000 });
  });

  test("Issue #37: locates last rule suggestion past 8, excludes 3, applies exact batch, and undoes cleanly", async () => {
    const app = await open("./App.tsx", {
      width: 1200,
      height: 820,
      platform: "macos",
      locale: "zh-CN",
    });
    await app.waitUntil(() => app.shows("id:pick-import-btn"));

    const links = Array.from({ length: 12 }, (_, idx) => {
      const n = idx + 1;
      return `    <DT><A HREF="https://github.com/org/repo-${n}" ADD_DATE="${1797600000 + n}">(${n}) Repo ${n} - Google Chrome</A>`;
    }).join("\n");
    const html12 = `<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<DL><p>\n  <DT><H3>开发</H3>\n  <DL><p>\n${links}\n  </DL><p>\n</DL><p>`;

    app.onPick(() => [
      {
        name: "batch12.html",
        type: "text/html",
        data: new TextEncoder().encode(html12),
      },
    ]);
    await app.press("id:pick-import-btn");
    await app.waitUntil(() => app.texts().some((t) => t.includes("Repo 1")), {
      timeout: 5000,
    });

    await app.press("id:nav-organize-page");
    await app.waitUntil(() => app.shows("id:rule-review-toolbar"), {
      timeout: 5000,
    });

    expect(app.shows("id:rule-tag-last-page-btn")).toBe(true);
    expect(app.shows("id:rule-tag-row-12")).toBe(false);

    await app.press("id:rule-tag-last-page-btn");
    await app.waitUntil(() => app.shows("id:rule-tag-row-12"), {
      timeout: 5000,
    });
    expect(app.texts().some((t) => t.includes("Repo 12"))).toBe(true);

    await app.press("id:rule-tag-show-all-btn");
    await app.waitUntil(() => app.shows("id:rule-tag-row-1") && app.shows("id:rule-tag-row-12"), {
      timeout: 5000,
    });

    await app.type("id:rule-review-search", "#12");
    await app.waitUntil(() => app.shows("id:rule-tag-row-12") && !app.shows("id:rule-tag-row-1"), {
      timeout: 5000,
    });
    await app.press("id:rule-clear-filter-btn");
    await app.waitUntil(() => app.shows("id:rule-tag-row-1"), {
      timeout: 5000,
    });

    const id1 = fnv1aHex("https://github.com/org/repo-1");
    const id2 = fnv1aHex("https://github.com/org/repo-2");
    const id12 = fnv1aHex("https://github.com/org/repo-12");

    await app.press(`id:rule-toggle-tag-${id1}`);
    await app.press(`id:rule-toggle-tag-${id2}`);
    await app.press(`id:rule-toggle-tag-${id12}`);

    await app.waitUntil(
      () => app.texts().some((t) => t.includes("已选 9 / 12 条")),
      { timeout: 5000 },
    );
    expect(app.texts().some((t) => t.includes("已排除 3 条"))).toBe(true);

    await app.press("id:run-auto-organize-btn");
    await app.waitUntil(() => app.shows("id:rule-apply-confirm"), {
      timeout: 5000,
    });
    expect(app.texts().some((t) => t.includes("将优化 9 条书签"))).toBe(true);
    expect(app.texts().some((t) => t.includes("排除 3 条保持原样"))).toBe(true);

    await app.press("id:confirm-apply-rule-btn");
    await app.waitUntil(() => app.shows("id:organize-report-banner"), {
      timeout: 5000,
    });
    expect(app.texts().some((t) => t.includes("已自动整理 9 条书签"))).toBe(true);
    expect(app.texts().some((t) => t.includes("保留 3 条未应用"))).toBe(true);
    expect(app.texts().some((t) => t.includes("撤销上次批次（9 条）"))).toBe(true);

    await app.press("id:undo-auto-organize-btn");
    await app.waitUntil(() => !app.shows("id:organize-report-banner"), {
      timeout: 5000,
    });
    expect(app.texts().some((t) => t.includes("已选 9 / 12 条"))).toBe(true);
  });

  test("Issue #36: previews dedupe rule changes, supports cancel, apply, and rollback preserving stars and notes", async () => {
    const app = await openLibrary(1200, 760, "zh-CN");
    await app.press("id:nav-starred");
    await app.waitUntil(() => app.texts().some((t) => t.includes("Native Shell")), {
      timeout: 5000,
    });

    await app.press("id:nav-settings-page");
    await app.press("id:settings-tab-sync");
    await app.waitUntil(() => app.shows("id:dedupe-switch-fragment"), {
      timeout: 5000,
    });

    // Turn off stripFragment+stripTrailingSlash -> preview shows split & conflict count
    await app.press("id:dedupe-switch-fragment");
    await app.waitUntil(() => app.shows("id:dedupe-preview-panel"), {
      timeout: 5000,
    });
    expect(app.shows("id:dedupe-stat-splits")).toBe(true);
    expect(app.shows("id:dedupe-stat-conflicts")).toBe(true);
    expect(app.texts().some((t) => t.includes("去重规则变更预览"))).toBe(true);
    expect(app.texts().some((t) => t.includes("一对多拆分"))).toBe(true);

    // Cancel leaves state untouched and hides preview panel
    await app.press("id:dedupe-cancel-btn");
    await app.waitUntil(() => !app.shows("id:dedupe-preview-panel"), {
      timeout: 5000,
    });
    expect(app.shows("id:dedupe-rollback-banner")).toBe(false);

    // Toggle off again and apply -> rollback snapshot banner appears
    await app.press("id:dedupe-switch-fragment");
    await app.waitUntil(() => app.shows("id:dedupe-apply-btn"), { timeout: 5000 });
    await app.press("id:dedupe-apply-btn");
    await app.waitUntil(() => app.shows("id:dedupe-rollback-banner"), {
      timeout: 5000,
    });

    // Starred bookmarks and notes remain preserved after rule change
    await app.press("id:nav-all");
    await app.press("id:nav-starred");
    await app.waitUntil(
      () => app.texts().some((t) => t.includes("GitHub · longbridge/nsh")),
      { timeout: 5000 },
    );
    await app.press("GitHub · longbridge/nsh");
    await app.waitUntil(
      () =>
        app.value("id:inspector-note") ===
        "Native Shell 源码仓库与 release 页面",
      { timeout: 5000 },
    );

    // Roll back rule change -> restores prior rule and keeps original star & note
    await app.press("id:nav-settings-page");
    await app.press("id:settings-tab-sync");
    await app.waitUntil(() => app.shows("id:dedupe-rollback-btn"), {
      timeout: 5000,
    });
    await app.press("id:dedupe-rollback-btn");
    await app.waitUntil(() => !app.shows("id:dedupe-rollback-banner"), {
      timeout: 5000,
    });

    await app.press("id:nav-all");
    await app.press("id:nav-starred");
    await app.waitUntil(
      () => app.texts().some((t) => t.includes("GitHub · longbridge/nsh")),
      { timeout: 5000 },
    );
    await app.press("GitHub · longbridge/nsh");
    expect(app.value("id:inspector-note")).toBe(
      "Native Shell 源码仓库与 release 页面",
    );
  });
});

describe("Issue #19 (F02) · 按来源与原始记录打开及复制原始网址", () => {
  const WORK_EMAIL = "work@company.example";
  const PERSONAL_EMAIL = "personal@gmail.example";
  const WORK_SOURCE_ID = `ext:${sanitizeAccountKey("chrome", WORK_EMAIL, undefined, "工作")}`;
  const PERSONAL_SOURCE_ID = `ext:${sanitizeAccountKey("chrome", PERSONAL_EMAIL, undefined, "个人")}`;
  const DOC_ITEM_ID = fnv1aHex(normalizeUrl("https://docs.example.com/document"));
  const GUIDE_ITEM_ID = fnv1aHex(normalizeUrl("https://docs.example.com/guide"));
  const WORK_DOC_URL = "https://docs.example.com/document#work";
  const PERSONAL_DOC_URL = "https://docs.example.com/document#personal";
  const GUIDE_ALPHA_URL = "https://docs.example.com/guide#alpha";
  const GUIDE_BETA_URL = "https://docs.example.com/guide#beta";

  function buildIssue19ImportFiles() {
    const enc = new TextEncoder();
    const workPayload: AccountInjectPayload = {
      schemaVersion: 1,
      browser: "chrome",
      profileName: "工作",
      accountEmail: WORK_EMAIL,
      syncedAt: 1797673200000,
      bookmarks: [
        {
          id: "0",
          title: "",
          children: [
            {
              title: "书签栏",
              children: [
                {
                  id: "work-doc",
                  title: "项目文档",
                  url: WORK_DOC_URL,
                  dateAdded: 1797500000000,
                  dateLastUsed: 1797510000000,
                },
                {
                  id: "guide-alpha",
                  title: "研发手册 · 第一章",
                  url: GUIDE_ALPHA_URL,
                  dateAdded: 1797520000000,
                  dateLastUsed: 1797530000000,
                },
                {
                  id: "guide-beta",
                  title: "研发手册 · 第二章",
                  url: GUIDE_BETA_URL,
                  dateAdded: 1797540000000,
                  dateLastUsed: 1797550000000,
                },
              ],
            },
          ],
        },
      ],
    };

    const personalPayload: AccountInjectPayload = {
      schemaVersion: 1,
      browser: "chrome",
      profileName: "个人",
      accountEmail: PERSONAL_EMAIL,
      syncedAt: 1797673200000,
      bookmarks: [
        {
          id: "0",
          title: "",
          children: [
            {
              title: "书签栏",
              children: [
                {
                  id: "personal-doc",
                  title: "项目文档（个人）",
                  url: PERSONAL_DOC_URL,
                  // Newer than work-doc so aggregated item.url points to #personal
                  dateAdded: 1797600000000,
                  dateLastUsed: 1797610000000,
                },
              ],
            },
          ],
        },
      ],
    };

    return [
      {
        name: "work_account.json",
        type: "application/json",
        data: enc.encode(JSON.stringify(workPayload)),
      },
      {
        name: "personal_account.json",
        type: "application/json",
        data: enc.encode(JSON.stringify(personalPayload)),
      },
    ];
  }

  async function openIssue19App() {
    const app = await open("./App.tsx", {
      width: 1200,
      height: 760,
      platform: "linux",
      modules: {process: {platform: "linux"}},
      locale: "zh-CN",
    });
    await app.waitUntil(() => app.shows("id:pick-import-btn"));
    app.onPick(() => buildIssue19ImportFiles());
    await app.press("id:pick-import-btn");
    await app.waitUntil(() => app.shows(`id:bookmark-row-${DOC_ITEM_ID}`), {
      timeout: 5000,
    });
    return app;
  }

  test("AC1: filtering Work vs Personal opens and copies verbatim /document#work and /document#personal in Library and Quick Search", async () => {
    const app = await openIssue19App();

    // 1. Filter Work source -> inspect, copy URL, copy Markdown, and open all match /document#work verbatim
    await app.press(`id:source-chip-${WORK_SOURCE_ID}`);
    await app.press(`id:bookmark-row-${DOC_ITEM_ID}`);
    await app.waitUntil(() => app.texts().includes(WORK_DOC_URL));
    expect(app.texts()).not.toContain(PERSONAL_DOC_URL);

    await app.press("id:inspector-copy-btn");
    expect(app.clipboard()).toBe(WORK_DOC_URL);

    await app.press("复制 Markdown");
    expect(app.clipboard()).toContain(`(${WORK_DOC_URL})`);

    await app.press("id:inspector-open-btn");
    expect(app.openedUrls().at(-1)).toBe(WORK_DOC_URL);

    // 2. Filter Personal source -> inspect, copy URL, and open all match /document#personal verbatim
    await app.press(`id:source-chip-${PERSONAL_SOURCE_ID}`);
    await app.press(`id:bookmark-row-${DOC_ITEM_ID}`);
    await app.waitUntil(() => app.texts().includes(PERSONAL_DOC_URL));

    await app.press("id:inspector-copy-btn");
    expect(app.clipboard()).toBe(PERSONAL_DOC_URL);

    await app.press("id:inspector-open-btn");
    expect(app.openedUrls().at(-1)).toBe(PERSONAL_DOC_URL);

    // 3. Quick Search narrowed by in:工作 vs in:个人 opens the exact same verbatim URLs
    await app.press("id:open-quick-search-btn");
    await app.waitUntil(() => app.shows("id:quick-search-panel"));
    await app.type("id:quick-search-panel", "in:工作 document");
    await app.waitUntil(() => app.shows(`id:quick-item-${DOC_ITEM_ID}`));
    await app.press(`id:quick-item-${DOC_ITEM_ID}`);
    await app.waitUntil(() => app.openedUrls().at(-1) === WORK_DOC_URL);

    await app.press("id:open-quick-search-btn");
    await app.waitUntil(() => app.shows("id:quick-search-panel"));
    await app.type("id:quick-search-panel", "in:个人 document");
    await app.waitUntil(() => app.shows(`id:quick-item-${DOC_ITEM_ID}`));
    await app.press(`id:quick-item-${DOC_ITEM_ID}`);
    await app.waitUntil(() => app.openedUrls().at(-1) === PERSONAL_DOC_URL);
  });

  test("AC2: two anchors in the same source preserve exact fragment across Inspector, Main Library expansion, and Quick Search", async () => {
    const app = await openIssue19App();
    const alphaGuid = `ext:${WORK_SOURCE_ID}:guide-alpha`;
    const betaGuid = `ext:${WORK_SOURCE_ID}:guide-beta`;

    // Filter to Work source (which contains both #alpha and #beta on /guide)
    await app.press(`id:source-chip-${WORK_SOURCE_ID}`);
    await app.press(`id:bookmark-row-${GUIDE_ITEM_ID}`);

    // 1. Inspector shows both anchors; clicking either occurrence preserves its exact fragment on open & copy
    const alphaOccId = `id:inspector-occurrence-${WORK_SOURCE_ID}-${alphaGuid}`;
    const betaOccId = `id:inspector-occurrence-${WORK_SOURCE_ID}-${betaGuid}`;
    expect(app.shows(alphaOccId)).toBe(true);
    expect(app.shows(betaOccId)).toBe(true);

    await app.press(alphaOccId);
    expect(app.openedUrls().at(-1)).toBe(GUIDE_ALPHA_URL);
    await app.waitUntil(() => app.texts().includes(GUIDE_ALPHA_URL));
    await app.press("id:inspector-copy-btn");
    expect(app.clipboard()).toBe(GUIDE_ALPHA_URL);

    await app.press(betaOccId);
    expect(app.openedUrls().at(-1)).toBe(GUIDE_BETA_URL);
    await app.waitUntil(() => app.texts().includes(GUIDE_BETA_URL));
    await app.press("id:inspector-copy-btn");
    expect(app.clipboard()).toBe(GUIDE_BETA_URL);

    // Inline copy button on an occurrence copies without firing an extra open
    const opensBeforeCopy = app.openedUrls().length;
    await app.press(
      `id:inspector-occurrence-copy-${WORK_SOURCE_ID}-${alphaGuid}`,
    );
    expect(app.clipboard()).toBe(GUIDE_ALPHA_URL);
    expect(app.openedUrls().length).toBe(opensBeforeCopy);

    // 2. Main Library row expands multiple variants under the same source and preserves chosen anchor
    const listToggleId = `id:bookmark-variants-toggle-${GUIDE_ITEM_ID}`;
    expect(app.shows(listToggleId)).toBe(true);
    await app.press(listToggleId);

    const alphaVariantRow = `id:bookmark-variant-${GUIDE_ITEM_ID}-${WORK_SOURCE_ID}-${alphaGuid}`;
    const alphaVariantOpen = `id:bookmark-variant-open-${GUIDE_ITEM_ID}-${WORK_SOURCE_ID}-${alphaGuid}`;
    const betaVariantOpen = `id:bookmark-variant-open-${GUIDE_ITEM_ID}-${WORK_SOURCE_ID}-${betaGuid}`;
    expect(app.shows(alphaVariantRow)).toBe(true);
    expect(app.shows(alphaVariantOpen)).toBe(true);
    expect(app.shows(betaVariantOpen)).toBe(true);

    // Selecting a variant sub-row updates Inspector URL, Copy, and keyboard Enter open
    await app.press(alphaVariantRow);
    await app.waitUntil(() => app.texts().includes(GUIDE_ALPHA_URL));
    await app.press("id:inspector-copy-btn");
    expect(app.clipboard()).toBe(GUIDE_ALPHA_URL);
    await app.keyboard.press("enter");
    await app.waitUntil(() => app.openedUrls().at(-1) === GUIDE_ALPHA_URL);

    await app.press(betaVariantOpen);
    expect(app.openedUrls().at(-1)).toBe(GUIDE_BETA_URL);
    await app.press(alphaVariantOpen);
    expect(app.openedUrls().at(-1)).toBe(GUIDE_ALPHA_URL);

    // 3. Quick Search behaves consistently: expands both anchors and opens/copies each verbatim
    await app.press("id:open-quick-search-btn");
    await app.waitUntil(() => app.shows("id:quick-search-panel"));
    await app.type("id:quick-search-panel", "guide");
    const quickToggleId = `id:quick-variants-toggle-${GUIDE_ITEM_ID}`;
    await app.waitUntil(() => app.shows(quickToggleId));
    const opensBeforeExpand = app.openedUrls().length;
    await app.press(quickToggleId);

    const quickAlphaId = `id:quick-variant-${GUIDE_ITEM_ID}-${WORK_SOURCE_ID}-${alphaGuid}`;
    const quickBetaId = `id:quick-variant-${GUIDE_ITEM_ID}-${WORK_SOURCE_ID}-${betaGuid}`;
    const quickAlphaCopyId = `id:quick-variant-copy-${GUIDE_ITEM_ID}-${WORK_SOURCE_ID}-${alphaGuid}`;
    await app.waitUntil(() => app.shows(quickAlphaId) && app.shows(quickBetaId));
    expect(app.openedUrls().length).toBe(opensBeforeExpand);

    await app.press(quickAlphaCopyId);
    expect(app.clipboard()).toBe(GUIDE_ALPHA_URL);
    expect(app.openedUrls().length).toBe(opensBeforeExpand);

    await app.press(quickAlphaId);
    await app.waitUntil(() => app.openedUrls().at(-1) === GUIDE_ALPHA_URL);

    // Re-open Quick Search, expand, and open #beta
    await app.press("id:open-quick-search-btn");
    await app.waitUntil(() => app.shows("id:quick-search-panel"));
    await app.type("id:quick-search-panel", "guide");
    await app.waitUntil(() => app.shows(quickToggleId));
    await app.press(quickToggleId);
    await app.waitUntil(() => app.shows(quickBetaId));
    await app.press(quickBetaId);
    await app.waitUntil(() => app.openedUrls().at(-1) === GUIDE_BETA_URL);

    // Direct fragment search in Quick Search resolves matching anchor immediately
    await app.press("id:open-quick-search-btn");
    await app.waitUntil(() => app.shows("id:quick-search-panel"));
    await app.type("id:quick-search-panel", "guide #alpha");
    await app.waitUntil(() => app.shows(`id:quick-item-${GUIDE_ITEM_ID}`));
    await app.press(`id:quick-item-${GUIDE_ITEM_ID}`);
    await app.waitUntil(() => app.openedUrls().at(-1) === GUIDE_ALPHA_URL);
  });

  test("variant controls fit minimum 860x520 viewport in English without clipping or untranslated text", async () => {
    const app = await open("./App.tsx", {
      width: 860,
      height: 520,
      platform: "linux",
      locale: "en-US",
    });
    await app.waitUntil(() => app.shows("id:pick-import-btn"));
    app.onPick(() => buildIssue19ImportFiles());
    await app.press("id:pick-import-btn");
    await app.waitUntil(() => app.shows(`id:bookmark-row-${GUIDE_ITEM_ID}`));

    await app.press(`id:source-chip-${WORK_SOURCE_ID}`);
    await app.press(`id:bookmark-row-${GUIDE_ITEM_ID}`);
    const toggleId = `id:bookmark-variants-toggle-${GUIDE_ITEM_ID}`;
    expect(app.shows(toggleId)).toBe(true);
    expect(app.texts()).toContain("2 URLs ▾");
    await app.press(toggleId);

    const alphaGuid = `ext:${WORK_SOURCE_ID}:guide-alpha`;
    for (const id of [
      toggleId,
      `id:bookmark-variant-${GUIDE_ITEM_ID}-${WORK_SOURCE_ID}-${alphaGuid}`,
      `id:bookmark-variant-copy-${GUIDE_ITEM_ID}-${WORK_SOURCE_ID}-${alphaGuid}`,
      `id:bookmark-variant-open-${GUIDE_ITEM_ID}-${WORK_SOURCE_ID}-${alphaGuid}`,
      `id:inspector-occurrence-${WORK_SOURCE_ID}-${alphaGuid}`,
      `id:inspector-occurrence-copy-${WORK_SOURCE_ID}-${alphaGuid}`,
    ]) {
      const box = app.layout(id)!;
      expect([id, box.clipped, box.x + box.width <= 860, box.y + box.height <= 520]).toEqual([
        id,
        false,
        true,
        true,
      ]);
    }
  });
});

function buildWorkPersonalImportFiles(): {
  files: PickedFixtureFile[];
  workSourceId: string;
  personalSourceId: string;
} {
  const enc = new TextEncoder();
  const personalPayload: AccountInjectPayload = {
    schemaVersion: 1,
    browser: "chrome",
    profileName: "个人",
    accountEmail: "me@personal.me",
    syncedAt: 1700000300000,
    bookmarks: [
      {
        id: "0",
        title: "",
        children: [
          {
            title: "个人私密",
            children: [
              {
                id: "p-only",
                title: "私人日记",
                url: "https://personal.me/diary",
                dateAdded: 1700000300000,
              },
              {
                id: "p-shared",
                title: "私人共享标题",
                url: "https://shared.example/guide?utm_source=personal#secret",
                dateAdded: 1700000250000,
              },
            ],
          },
        ],
      },
    ],
  };

  const workPayload: AccountInjectPayload = {
    schemaVersion: 1,
    browser: "chrome",
    profileName: "工作",
    accountEmail: "work@corp.com",
    syncedAt: 1700000200000,
    bookmarks: [
      {
        id: "0",
        title: "",
        children: [
          {
            title: "工作书签",
            children: [
              {
                id: "w-only",
                title: "公司 RFC 文档",
                url: "https://work.internal/rfc",
                dateAdded: 1700000200000,
              },
              {
                id: "w-shared",
                title: "工作指南",
                url: "https://shared.example/guide?utm_source=work",
                dateAdded: 1700000100000,
              },
            ],
          },
        ],
      },
    ],
  };

  const sharedId = fnv1aHex(
    normalizeUrl("https://shared.example/guide?utm_source=work"),
  );
  const backupJson = exportBackupJson({
    userData: {
      [sharedId]: {
        title: "本地私有自定义标题",
        tags: ["个人/隐私", "工作/文档"],
        note: "私人备注不要外泄",
      },
    },
    exportedAt: 1700000300000,
  });

  const personalSourceId = `ext:${sanitizeAccountKey("chrome", "me@personal.me", undefined, "个人")}`;
  const workSourceId = `ext:${sanitizeAccountKey("chrome", "work@corp.com", undefined, "工作")}`;

  return {
    workSourceId,
    personalSourceId,
    files: [
      {
        name: "personal.json",
        type: "application/json",
        data: enc.encode(JSON.stringify(personalPayload)),
      },
      {
        name: "work.json",
        type: "application/json",
        data: enc.encode(JSON.stringify(workPayload)),
      },
      {
        name: "meta-backup.json",
        type: "application/json",
        data: enc.encode(backupJson),
      },
    ],
  };
}

describe("Issue #20 / D01 · 导出前确认", () => {
  test("confirms scope, accounts, count and fields before export; isolates Work, updates all-visible count, blocks empty fallback and cancel", async () => {
    const { files, workSourceId, personalSourceId } =
      buildWorkPersonalImportFiles();
    const writtenExports: { path: string; content: string }[] = [];
    const memoryFiles = new Map<string, string>();

    const app = await open("./App.tsx", {
      width: 1200,
      height: 760,
      platform: "macos",
      locale: "zh-CN",
      modules: {
        process: {
          "default.dataDir": "/mock-data",
        },
        "fs/promises": {
          mkdir: async () => {},
          writeFile: async (path: string, content: string) => {
            memoryFiles.set(path, content);
            if (path.includes("/exports/") && path.endsWith(".html")) {
              writtenExports.push({ path, content });
            }
          },
          readFile: async (path: string) => {
            const v = memoryFiles.get(path);
            if (v === undefined) {
              const err = new Error("ENOENT") as Error & { code?: string };
              err.code = "ENOENT";
              throw err;
            }
            return v;
          },
          readdir: async () => [],
          rename: async (from: string, path: string) => {
            const content = memoryFiles.get(from)!;
            memoryFiles.set(path, content);
            memoryFiles.delete(from);
            if (path.endsWith(".html")) writtenExports.push({path, content});
          },
          exists: async (path: string) => memoryFiles.has(path),
          stat: async () => ({ mtimeMs: 0 }),
          unlink: async (path: string) => {
            memoryFiles.delete(path);
          },
        },
        "nsh/desktop": {
          revealPath: async () => {},
        },
      },
    });

    await app.waitUntil(() => app.shows("id:pick-import-btn"));
    app.onPick(() => files);
    await app.press("id:pick-import-btn");
    await app.waitUntil(() => app.shows(`id:source-chip-${workSourceId}`));

    // Filter to Work source (shows 2 items out of 3 total visible)
    await app.press(`id:source-chip-${workSourceId}`);
    await app.waitUntil(() => app.texts().includes("2 条"));

    // Open export confirmation dialog from StatusBar
    await app.press("id:statusbar-export-html-btn");
    await app.waitUntil(() => app.shows("id:export-confirm-dialog"));

    // Defaults to Current Results (Work), count = 2, shows only Work account, tags/notes off
    expect(app.accessibility("id:export-scope-current")?.selected).toBe(true);
    expect(app.texts()).toContain("将导出 2 条书签");
    expect(app.shows(`id:export-preview-source-${workSourceId}`)).toBe(true);
    expect(app.shows(`id:export-preview-source-${personalSourceId}`)).toBe(false);
    expect(
      app.accessibility(`id:export-preview-source-${workSourceId}`)?.label,
    ).toContain("work@corp.com");
    expect(app.texts()).toContain("原标题");
    expect(app.texts()).toContain("原始链接");
    expect(app.texts()).toContain("原目录");
    expect(app.accessibility("id:export-include-tags-switch")?.checked).toBe(
      "false",
    );
    expect(app.accessibility("id:export-include-notes-switch")?.checked).toBe(
      "false",
    );

    // Cancel closes dialog without writing any file
    await app.press("id:export-cancel-btn");
    await app.waitUntil(() => !app.shows("id:export-confirm-dialog"));
    expect(writtenExports).toHaveLength(0);
    expect(app.texts().some((s) => s.includes("已导出"))).toBe(false);

    // Open again from SettingsPage -> General & Backup -> Export Netscape HTML
    await app.press("id:nav-settings-page");
    await app.press("id:settings-tab-general");
    await app.press("id:settings-export-html-btn");
    await app.waitUntil(() => app.shows("id:export-confirm-dialog"));
    expect(app.texts()).toContain("将导出 2 条书签");

    // Switch to All Visible -> preview count updates to 3 and lists both accounts
    await app.press("id:export-scope-all");
    expect(app.accessibility("id:export-scope-all")?.selected).toBe(true);
    expect(app.texts()).toContain("将导出 3 条书签");
    expect(app.shows(`id:export-preview-source-${workSourceId}`)).toBe(true);
    expect(app.shows(`id:export-preview-source-${personalSourceId}`)).toBe(true);

    // Confirm All Visible export -> exact 3 records written matching preview count
    await app.press("id:export-confirm-btn");
    await app.waitUntil(() => !app.shows("id:export-confirm-dialog"));
    await app.waitUntil(() => app.texts().some((s) => s.includes("已导出 3 条书签")));
    expect(writtenExports).toHaveLength(1);
    expect(
      parseNetscapeHtml(writtenExports[0]!.content, "verify:all").bookmarks,
    ).toHaveLength(3);

    // Reopen, switch to Specific Source (Personal), verify switches toggle tags/notes fields, then close without writing
    await app.press("id:settings-export-html-btn");
    await app.waitUntil(() => app.shows("id:export-confirm-dialog"));
    await app.press("id:export-scope-source");
    await app.waitUntil(() => app.shows("id:export-source-picker"));
    await app.press(`id:export-source-option-${personalSourceId}`);
    expect(app.texts()).toContain("将导出 2 条书签");
    expect(app.shows(`id:export-preview-source-${personalSourceId}`)).toBe(true);
    expect(app.shows(`id:export-preview-source-${workSourceId}`)).toBe(false);

    await app.press("id:export-include-tags-switch");
    expect(app.accessibility("id:export-include-tags-switch")?.checked).toBe(
      "true",
    );
    await app.press("id:export-include-notes-switch");
    expect(app.accessibility("id:export-include-notes-switch")?.checked).toBe(
      "true",
    );
    expect(app.texts()).toContain("标签");
    expect(app.texts()).toContain("备注");

    // Close via close button -> no extra export written
    await app.press("id:export-dialog-close");
    await app.waitUntil(() => !app.shows("id:export-confirm-dialog"));
    expect(writtenExports).toHaveLength(1);

    // Return to library and test empty search result guard (no fallback to all, confirm disabled, no write)
    await app.press("id:nav-all");
    await app.type("id:main-search-input", "unmatched-empty-filter-xyz");
    await app.waitUntil(() => app.texts().includes("0 条"));

    await app.press("id:statusbar-export-html-btn");
    await app.waitUntil(() => app.shows("id:export-confirm-dialog"));
    expect(app.accessibility("id:export-scope-current")?.selected).toBe(true);
    expect(app.texts()).toContain("将导出 0 条书签");
    expect(app.shows("id:export-empty-warning")).toBe(true);
    expect(app.enabled("id:export-confirm-btn")).toBe(false);
    expect(writtenExports).toHaveLength(1);

    // Clear search -> reopen under Work filter -> confirm export writes strictly Work's 2 records
    await app.press("id:export-cancel-btn");
    await app.waitUntil(() => !app.shows("id:export-confirm-dialog"));
    await app.clear("id:main-search-input");
    await app.waitUntil(() => app.texts().includes("2 条"));
    await app.press("id:statusbar-export-html-btn");
    await app.waitUntil(() => app.shows("id:export-confirm-dialog"));
    expect(app.enabled("id:export-confirm-btn")).toBe(true);
    await app.press("id:export-confirm-btn");
    await app.waitUntil(() => !app.shows("id:export-confirm-dialog"));
    await app.waitUntil(() => app.texts().some((s) => s.includes("已导出 2 条书签")));

    expect(writtenExports).toHaveLength(2);
    const workHtml = writtenExports[1]!.content;
    const workParsed = parseNetscapeHtml(workHtml, "verify:e2e-work");
    expect(workParsed.bookmarks).toHaveLength(2);
    expect(workHtml).toContain("https://work.internal/rfc");
    expect(workHtml).toContain("https://shared.example/guide?utm_source=work");
    expect(workHtml).toContain("工作指南");
    expect(workHtml).toContain("<DT><H3>工作书签</H3>");
    expect(workHtml).not.toContain("personal.me");
    expect(workHtml).not.toContain("私人日记");
    expect(workHtml).not.toContain("个人私密");
    expect(workHtml).not.toContain("私人共享标题");
    expect(workHtml).not.toContain("本地私有自定义标题");
    expect(workHtml).not.toContain("utm_source=personal");
    expect(workHtml).not.toContain("个人/隐私");
    expect(workHtml).not.toContain("TAGS=");
    expect(workHtml).not.toContain("私人备注不要外泄");
  });

  test("renders ExportDialog cleanly in English at minimum window width (860x520) with no overflow, untranslated keys, or Chinese text", async () => {
    const app = await open("./App.tsx", {
      width: 860,
      height: 520,
      platform: "macos",
      locale: "en-US",
    });

    await app.waitUntil(() => app.shows("id:statusbar-export-html-btn"));
    // Empty library check: no Chinese characters, no untranslated keys, confirm disabled
    await app.press("id:statusbar-export-html-btn");
    await app.waitUntil(() => app.shows("id:export-confirm-dialog"));
    const emptyTexts = app.texts();
    expect(emptyTexts).toContain("Export Netscape HTML");
    expect(emptyTexts).toContain("Current Results");
    expect(emptyTexts).toContain("Specific Source");
    expect(emptyTexts).toContain("All Visible");
    expect(emptyTexts).toContain("Nothing to Export");
    expect(app.enabled("id:export-confirm-btn")).toBe(false);
    expect(emptyTexts.filter((s) => /[\u3400-\u9fff]/.test(s))).toEqual([]);
    expect(
      emptyTexts.filter((s) => /^((zh-CN|en|exportDialog)\.|.*%\{)/.test(s)),
    ).toEqual([]);

    // Escape closes dialog cleanly
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows("id:export-confirm-dialog"));

    // Import fixtures, reopen, switch to Specific Source with 5 sources, and verify layout bounds
    app.onPick(() => buildSampleImportFiles());
    await app.press("id:pick-import-btn");
    await app.waitUntil(() => app.shows("id:inspector-open-btn"));

    await app.press("id:statusbar-export-html-btn");
    await app.waitUntil(() => app.shows("id:export-confirm-dialog"));
    await app.press("id:export-scope-source");
    await app.waitUntil(() => app.shows("id:export-source-picker"));

    for (const id of [
      "export-confirm-dialog",
      "export-scope-current",
      "export-scope-source",
      "export-scope-all",
      "export-cancel-btn",
      "export-confirm-btn",
    ]) {
      const box = app.layout("id:" + id)!;
      expect([
        id,
        box.clipped,
        box.x >= 0,
        box.y >= 0,
        box.x + box.width <= 860,
        box.y + box.height <= 520,
      ]).toEqual([id, false, true, true, true, true]);
    }
  });
});

describe("Issue #22 (D04) · 备份版本化与写入失败保护 E2E", () => {
  test("keeps distinct same-day backups and HTML exports, lists recovery points by time, and restores earliest version", async () => {
    const app = await open("./App.tsx", {
      width: 1200,
      height: 760,
      platform: "macos",
      locale: "zh-CN",
    });
    await app.waitUntil(() => app.shows("id:pick-import-btn"));
    app.onPick(() => buildSampleImportFiles());
    await app.press("id:pick-import-btn");
    await app.waitUntil(() => app.shows("id:inspector-open-btn"));

    // 1. Manual backup + 2 HTML exports on the same day
    await app.press("id:nav-settings-page");
    await app.press("id:settings-tab-general");
    await app.waitUntil(() => app.shows("id:backup-records-section"));

    await app.press("id:settings-export-json-btn");
    await app.waitUntil(
      () => app.texts().some((t) => t.includes("手动备份")),
      { timeout: 5000 },
    );

    await app.press("id:settings-export-html-btn");
    await app.press("id:export-confirm-btn");
    await app.press("id:settings-export-html-btn");
    await app.press("id:export-confirm-btn");
    const htmlKeys = Object.keys(app.storage()).filter((k) =>
      /bookmarks-\d{4}-\d{2}-\d{2}_.*\.html$/.test(k),
    );
    expect(htmlKeys.length).toBe(2);

    // 2. Run rule organize on the same day -> creates distinct rule-organize recovery point
    await app.press("id:nav-organize-page");
    await app.waitUntil(() => app.shows("id:run-auto-organize-btn"));
    await app.press("id:run-auto-organize-btn");
    await app.waitUntil(() => app.shows("id:rule-apply-confirm"), { timeout: 5000 });
    await app.press("id:confirm-apply-rule-btn");
    await app.waitUntil(() => app.shows("id:organize-report-banner"));
    expect(app.texts().some((t) => t.includes("rule-organize.json"))).toBe(true);

    // 3. Jump to Recovery Points from OrganizePage -> both distinct recovery points are listed
    await app.press("id:organize-open-backups-btn");
    await app.waitUntil(() => app.shows("id:backup-records-section"));
    const backupKeys = Object.keys(app.storage())
      .filter((k) => /backup-.*\.json$/.test(k))
      .sort();
    expect(backupKeys.length).toBe(2);
    const manualFileName = backupKeys.find((k) => k.endsWith("-manual.json"))!.split("/").pop()!;
    const ruleFileName = backupKeys.find((k) => k.endsWith("-rule-organize.json"))!.split("/").pop()!;
    expect(app.shows(`id:backup-record-${manualFileName}`)).toBe(true);
    expect(app.shows(`id:backup-record-${ruleFileName}`)).toBe(true);
    expect(app.texts()).toContain("手动备份");
    expect(app.texts()).toContain("规则整理前");

    // 4. Restore earliest manual backup (2-step confirm) and verify rule organize items return
    await app.press(`id:restore-backup-btn-${manualFileName}`);
    await app.waitUntil(() => app.shows(`id:confirm-restore-btn-${manualFileName}`));
    await app.press(`id:confirm-restore-btn-${manualFileName}`);
    await app.waitUntil(
      () => app.texts().some((t) => t.includes("还原前快照")),
      { timeout: 5000 },
    );

    await app.press("id:nav-organize-page");
    await app.waitUntil(() => app.shows("id:run-auto-organize-btn"));
    expect(app.enabled("id:run-auto-organize-btn")).toBe(true);
  });

  test("shows unsaved and batch-aborted UI with direct retry on write failure, and persists after restart", async () => {
    const store = new Map<string, string>();
    let failWritesWith: string | null = null;

    const storageModules = {
      nsh: {
        "Storage.getItem": async (key: string) => store.get(key) ?? null,
        "Storage.setItem": async (key: string, value: string) => {
          if (failWritesWith) {
            const err = new Error(`${failWritesWith}: write blocked`) as Error & { code: string };
            err.code = failWritesWith;
            throw err;
          }
          store.set(key, value);
        },
        "Storage.removeItem": async (key: string) => {
          store.delete(key);
        },
        "Storage.keys": async () => Array.from(store.keys()).sort(),
        "Storage.clear": async () => {
          store.clear();
        },
      },
    };

    const app = await open("./App.tsx", {
      width: 1200,
      height: 760,
      platform: "macos",
      locale: "zh-CN",
      modules: storageModules,
    });
    await app.waitUntil(() => app.shows("id:pick-import-btn"));
    app.onPick(() => buildSampleImportFiles());
    await app.press("id:pick-import-btn");
    await app.waitUntil(() => app.shows("id:inspector-open-btn"));

    // Select a bookmark and wait for initial import persist to settle
    await app.press(`id:bookmark-row-${fnv1aHex(normalizeUrl("https://github.com/longbridge/nsh"))}`);
    await app.waitUntil(() => app.texts().includes("https://github.com/longbridge/nsh"));

    // 1. Simulate unwritable directory (EACCES) during star + note edit
    const expectedStarred = !app.accessibility("id:inspector-star")?.selected;
    failWritesWith = "EACCES";
    await app.press("id:inspector-star");
    await app.waitUntil(() => app.shows("id:unsaved-changes-banner"), { timeout: 5000 });
    expect(app.shows("id:inspector-unsaved-badge")).toBe(true);
    expect(app.shows("id:inspector-save-error")).toBe(true);
    expect(app.shows("id:retry-save-btn")).toBe(true);
    expect(app.texts().some((t) => t.includes("目录不可写（权限不足）"))).toBe(true);

    await app.type("id:inspector-note", "离线重试验证备注");

    // 2. Simulate ENOSPC during batch rule organize -> aborts, preserves preview, shows retry
    failWritesWith = "ENOSPC";
    await app.press("id:nav-organize-page");
    await app.waitUntil(() => app.shows("id:run-auto-organize-btn"));
    await app.press("id:run-auto-organize-btn");
    await app.waitUntil(() => app.shows("id:rule-apply-confirm"), { timeout: 5000 });
    await app.press("id:confirm-apply-rule-btn");
    await app.waitUntil(() => app.shows("id:rule-organize-error-banner"), { timeout: 5000 });
    expect(app.shows("id:organize-report-banner")).toBe(false);
    expect(app.shows("id:retry-rule-organize-btn")).toBe(true);
    expect(app.texts().some((t) => t.includes("磁盘空间不足"))).toBe(true);

    // 3. Restore writable storage and retry rule organize -> succeeds once
    failWritesWith = null;
    await app.press("id:retry-rule-organize-btn");
    await app.waitUntil(() => app.shows("id:organize-report-banner"), { timeout: 5000 });
    expect(app.shows("id:rule-organize-error-banner")).toBe(false);
    expect(app.shows("id:unsaved-changes-banner")).toBe(false);

    // 4. Test direct retry button on a fresh note edit failure under ENOSPC
    await app.press("id:nav-all");
    await app.press(`id:bookmark-row-${fnv1aHex(normalizeUrl("https://github.com/longbridge/nsh"))}`);
    failWritesWith = "ENOSPC";
    await app.clear("id:inspector-note");
    await app.type("id:inspector-note", "重启后应保留的备注");
    await app.waitUntil(() => app.shows("id:unsaved-changes-banner"), { timeout: 5000 });
    expect(app.texts().some((t) => t.includes("磁盘空间不足"))).toBe(true);

    failWritesWith = null;
    await app.press("id:retry-save-btn");
    await app.waitUntil(() => !app.shows("id:unsaved-changes-banner"), { timeout: 5000 });

    // 5. Simulate full app restart with the same persisted storage and verify state consistency
    const restartedApp = await open("./App.tsx", {
      width: 1200,
      height: 760,
      platform: "macos",
      locale: "zh-CN",
      storage: Object.fromEntries(store.entries()),
    });
    // #21 restores the imported sources from storage without a second file pick.
    await restartedApp.waitUntil(() => restartedApp.shows("id:inspector-open-btn"));
    await restartedApp.press(`id:bookmark-row-${fnv1aHex(normalizeUrl("https://github.com/longbridge/nsh"))}`);
    await restartedApp.waitUntil(
      () => restartedApp.value("id:inspector-note") === "重启后应保留的备注",
      { timeout: 5000 },
    );
    expect(restartedApp.value("id:inspector-note")).toBe("重启后应保留的备注");
    expect(restartedApp.accessibility("id:inspector-star")?.selected).toBe(expectedStarred);
  });
});

describe("Issue #25 · S01 来源管理首屏与去重入口", () => {
  test("zero sources shows a single extension connect path without duplicate toolbar actions", async () => {
    const app = await open("./App.tsx", {
      width: 1200,
      height: 760,
      platform: "macos",
      locale: "zh-CN",
    });

    await app.press("id:nav-sources-page");
    await app.waitUntil(() => app.shows("id:sources-page"), { timeout: 5000 });

    // Wizard is shown automatically with file import as secondary option
    expect(app.shows("id:account-connect-wizard")).toBe(true);
    expect(app.shows("id:sources-install-ext-btn")).toBe(true);
    expect(app.shows("id:sources-pick-file-btn")).toBe(true);
    expect(app.shows("id:sources-list-section")).toBe(false);

    // Strictly one add entry (wizard primary CTA) and one refresh entry (header sync button)
    expect(app.shows("id:sidebar-connect-accounts-btn")).toBe(false);
    expect(app.shows("id:statusbar-sync-btn")).toBe(false);
    expect(app.shows("id:sources-add-source-btn")).toBe(false);
    expect(app.shows("id:sources-sync-btn")).toBe(true);
    expect(app.texts().some((t) => t.includes("接入/导入"))).toBe(false);
  });

  test("first data arrival shows added count with Search Bookmarks and Add Another Account", async () => {
    const app = await open("./App.tsx", {
      width: 1200,
      height: 760,
      platform: "macos",
      locale: "zh-CN",
    });

    await app.waitUntil(() => app.shows("id:pick-import-btn"), { timeout: 5000 });
    const [firstAccount] = buildSampleImportFiles();
    app.onPick(() => [firstAccount!]);
    await app.press("id:pick-import-btn");

    await app.waitUntil(() => app.shows("id:first-sync-banner"), { timeout: 5000 });
    expect(app.texts().some((t) => /首次收到数据 · 新增 \d+ 条书签/.test(t))).toBe(true);
    expect(app.shows("id:first-sync-search-btn")).toBe(true);
    expect(app.shows("id:first-sync-add-btn")).toBe(true);
    // While the banner's Add Another Account button is visible, StatusBar hides its duplicate
    expect(app.shows("id:sidebar-connect-accounts-btn")).toBe(false);
    expect(app.shows("id:statusbar-sync-btn")).toBe(true);

    // Navigate to SourcesPage with 1 source while banner is still active
    await app.press("id:nav-sources-page");
    await app.waitUntil(() => app.shows("id:sources-list-section"), { timeout: 5000 });
    expect(app.shows("id:account-connect-wizard")).toBe(false);
    expect(app.shows(`id:source-card-${CHROME_WORK_ID}`)).toBe(true);
    expect(app.shows(`id:source-status-${CHROME_WORK_ID}`)).toBe(true);
    expect(app.shows("id:sources-next-step")).toBe(true);
    expect(app.texts().some((t) => t.includes("已接入 1 个账号"))).toBe(true);
    // Single add entry in view (banner's Add Another Account) and single refresh entry (header)
    expect(app.shows("id:sources-add-source-btn")).toBe(false);
    expect(app.shows("id:first-sync-add-btn")).toBe(true);
    expect(app.shows("id:sources-sync-btn")).toBe(true);

    // Clicking Add Another Account dismisses banner and opens the wizard
    await app.press("id:first-sync-add-btn");
    await app.waitUntil(() => app.shows("id:account-connect-wizard"), { timeout: 5000 });
    expect(app.shows("id:first-sync-banner")).toBe(false);
    expect(app.shows("id:sources-close-add-btn")).toBe(true);
    expect(app.shows("id:sources-add-source-btn")).toBe(false);
  });

  test("with two sources, both accounts and statuses fit above the fold at 860x520 and 1200x760", async () => {
    for (const locale of ["zh-CN", "en-US"]) {
      const app = await open("./App.tsx", {
        width: 860,
        height: 520,
        platform: "macos",
        locale,
      });

      await app.waitUntil(() => app.shows("id:pick-import-btn"), { timeout: 5000 });
      const files = buildSampleImportFiles();
      app.onPick(() => [files[0]!, files[1]!]);
      await app.press("id:pick-import-btn");
      await app.waitUntil(() => app.shows("id:first-sync-banner"), { timeout: 5000 });

      // Search Bookmarks dismisses banner and lands on library
      await app.press("id:first-sync-search-btn");
      await app.waitUntil(() => !app.shows("id:first-sync-banner"), { timeout: 5000 });

      // StatusBar connect button navigates directly into SourcesPage with the wizard open
      await app.press("id:sidebar-connect-accounts-btn");
      await app.waitUntil(() => app.shows("id:account-connect-wizard"), { timeout: 5000 });
      await app.press("id:sources-close-add-btn");
      await app.waitUntil(() => !app.shows("id:account-connect-wizard"), { timeout: 5000 });

      // Leaving and returning via sidebar nav shows accounts first (wizard collapsed)
      await app.press("id:nav-all");
      await app.press("id:nav-sources-page");
      await app.waitUntil(() => app.shows("id:sources-list-section"), { timeout: 5000 });
      expect(app.shows("id:account-connect-wizard")).toBe(false);

      // Strictly one add entry and one refresh entry
      expect(app.shows("id:sidebar-connect-accounts-btn")).toBe(false);
      expect(app.shows("id:statusbar-sync-btn")).toBe(false);
      expect(app.shows("id:sources-add-source-btn")).toBe(true);
      expect(app.shows("id:sources-sync-btn")).toBe(true);

      for (const [width, height] of [[860, 520], [1200, 760]] as const) {
        await app.setViewport(width, height);
        const scroll = app.layout("id:sources-scroll")!;
        for (const id of [CHROME_WORK_ID, CHROME_PERSONAL_ID]) {
          const card = app.layout(`id:source-card-${id}`)!;
          const status = app.layout(`id:source-status-${id}`)!;
          expect([locale, width, id, card.clipped, card.y >= scroll.y, card.y + card.height <= scroll.y + scroll.height]).toEqual(
            [locale, width, id, false, true, true],
          );
          expect([locale, width, `status-${id}`, status.clipped, status.y + status.height <= scroll.y + scroll.height]).toEqual(
            [locale, width, `status-${id}`, false, true],
          );
        }
        const nextStep = app.layout("id:sources-next-step")!;
        expect([locale, width, "next-step", nextStep.clipped, nextStep.y + nextStep.height <= scroll.y + scroll.height]).toEqual(
          [locale, width, "next-step", false, true],
        );
      }

      // Disabling a source reflects status immediately on the card
      await app.press(`id:source-enabled-${CHROME_WORK_ID}`);
      const disabledLabel = locale === "zh-CN" ? "已停用" : "Disabled";
      expect(app.texts()).toContain(disabledLabel);
    }
  });
});
