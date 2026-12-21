import { describe, expect, open, test } from "nsh/test";

const SHARED_NETSCAPE_HEADER = [
  "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
  "<!-- This is an automatically generated file.",
  "     It will be read and overwritten.",
  "     DO NOT EDIT! -->",
  '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
  "<TITLE>Bookmarks</TITLE>",
  "<H1>Bookmarks</H1>",
  "<DL><p>",
].join("\n");

function makeBookmarksHtml(
  items: readonly { url: string; title: string }[],
): Uint8Array {
  const body = items
    .map(
      (i, idx) =>
        `  <DT><A HREF="${i.url}" ADD_DATE="${1797604200 + idx}">${i.title}</A>`,
    )
    .join("\n");
  return new TextEncoder().encode(
    `${SHARED_NETSCAPE_HEADER}\n${body}\n</DL><p>\n`,
  );
}

describe("Issue #21 (D02): 同名书签文件导入冲突与批量回报 E2E", () => {
  test("T7: 从两个目录依次导入同名同头不同正文文件，默认保留独立来源且重载后两组独有记录仍可搜索", async () => {
    const app = await open("./App.tsx", {
      width: 1200,
      height: 760,
      platform: "macos",
      locale: "zh-CN",
    });

    await app.waitUntil(() => app.shows("id:pick-import-btn"), {
      timeout: 5000,
    });

    const workBytes = makeBookmarksHtml([
      { url: "https://work.internal.example/roadmap", title: "工作季度路线图" },
      { url: "https://github.com/shared/hub", title: "共同参考仓库" },
    ]);
    const personalBytes = makeBookmarksHtml([
      { url: "https://personal.home.example/recipes", title: "私人周末食谱" },
      { url: "https://github.com/shared/hub", title: "共同参考仓库" },
    ]);

    // 1. Import work/bookmarks.html
    app.onPick(() => [
      {
        name: "bookmarks.html",
        relativePath: "work/bookmarks.html",
        type: "text/html",
        data: workBytes,
      },
    ]);
    await app.press("id:pick-import-btn");
    await app.waitUntil(
      () => app.texts().some((s) => s.includes("工作季度路线图")),
      { timeout: 5000 },
    );

    // 2. Import personal/bookmarks.html (same name & same >128-char header, different body)
    await app.press("id:nav-sources-page");
    if (app.shows("id:sources-add-source-btn")) {
      await app.press("id:sources-add-source-btn");
    } else if (app.shows("id:first-sync-add-btn")) {
      await app.press("id:first-sync-add-btn");
    }
    await app.waitUntil(() => app.shows("id:sources-pick-file-btn"), {
      timeout: 5000,
    });
    app.onPick(() => [
      {
        name: "bookmarks.html",
        relativePath: "personal/bookmarks.html",
        type: "text/html",
        data: personalBytes,
      },
    ]);
    await app.press("id:sources-pick-file-btn");

    // Conflict dialog opens BEFORE import, defaulting to Keep as Separate Source
    await app.waitUntil(() => app.shows("id:import-conflict-dialog"), {
      timeout: 5000,
    });
    expect(app.texts().some((s) => s.includes("同名不同内容"))).toBe(true);
    expect(app.texts().some((s) => s.includes("personal"))).toBe(true);

    // Confirm default ("保留为独立来源")
    await app.press("id:import-conflict-confirm-btn");
    await app.waitUntil(() => !app.shows("id:import-conflict-dialog"), {
      timeout: 5000,
    });

    // Both unique records are searchable immediately
    await app.type("id:main-search-input", "工作季度路线图");
    await app.waitUntil(
      () => app.texts().some((s) => s.includes("工作季度路线图")),
      { timeout: 5000 },
    );

    await app.clear("id:main-search-input");
    await app.type("id:main-search-input", "私人周末食谱");
    await app.waitUntil(
      () => app.texts().some((s) => s.includes("私人周末食谱")),
      { timeout: 5000 },
    );

    // Start a fresh engine with only the previous app's persisted storage.
    const restarted = await open("./App.tsx", {
      width: 1200, height: 760, platform: "macos", locale: "zh-CN",
      storage: app.storage(),
    });
    await restarted.waitUntil(() => restarted.shows("id:main-search-input"));
    for (const title of ["工作季度路线图", "私人周末食谱"]) {
      await restarted.clear("id:main-search-input");
      await restarted.type("id:main-search-input", title);
      await restarted.waitUntil(() => restarted.texts().includes(title));
    }
  });

  test("批量全部成功时可直接操作书签，在来源页逐文件查看结果", async () => {
    const app = await open("./App.tsx", {
      width: 1200, height: 760, platform: "macos", locale: "zh-CN",
    });
    await app.waitUntil(() => app.shows("id:pick-import-btn"));
    app.onPick(() => ["work", "personal"].map((folder) => ({
      name: "bookmarks.html",
      relativePath: folder + "/bookmarks.html",
      type: "text/html",
      data: makeBookmarksHtml([{ url: "https://" + folder + ".example", title: folder }]),
    })));
    await app.press("id:pick-import-btn");
    await app.waitUntil(() => app.shows("id:bookmark-list"));
    expect(app.shows("id:import-report-overlay")).toBe(false);
    await app.press("id:nav-sources-page");
    expect(app.shows("id:sources-import-report-item-0")).toBe(true);
    expect(app.shows("id:sources-import-report-item-1")).toBe(true);
    expect(app.texts()).toContain("成功 2 · 跳过 0 · 失败 0");
  });

  test("重复导入完全相同内容时明确提示，批量导入逐文件显示成功/跳过/失败", async () => {
    const app = await open("./App.tsx", {
      width: 1200,
      height: 760,
      platform: "macos",
      locale: "zh-CN",
    });

    await app.waitUntil(() => app.shows("id:pick-import-btn"), {
      timeout: 5000,
    });

    const baseBytes = makeBookmarksHtml([
      { url: "https://nsh.dev/docs", title: "NSH 官方文档" },
    ]);
    const extraBytes = makeBookmarksHtml([
      { url: "https://doc.rust-lang.org/book/", title: "Rust 官方手册" },
    ]);
    const invalidBytes = new TextEncoder().encode("plain broken content");

    // 1. Initial import
    app.onPick(() => [
      { name: "bookmarks.html", type: "text/html", data: baseBytes },
    ]);
    await app.press("id:pick-import-btn");
    await app.waitUntil(
      () => app.texts().some((s) => s.includes("NSH 官方文档")),
      { timeout: 5000 },
    );

    // 2. Re-import exact same content -> explicit duplicate skipped notification
    await app.press("id:nav-sources-page");
    if (app.shows("id:sources-add-source-btn")) {
      await app.press("id:sources-add-source-btn");
    } else if (app.shows("id:first-sync-add-btn")) {
      await app.press("id:first-sync-add-btn");
    }
    app.onPick(() => [
      { name: "bookmarks.html", type: "text/html", data: baseBytes },
    ]);
    await app.press("id:sources-pick-file-btn");
    await app.waitUntil(() => app.shows("id:import-report-overlay"), {
      timeout: 5000,
    });
    expect(app.texts().some((s) => s.includes("完全相同"))).toBe(true);
    expect(app.texts()).toContain("跳过");
    await app.press("id:import-report-close-btn");
    await app.waitUntil(() => !app.shows("id:import-report-overlay"), {
      timeout: 5000,
    });

    // 3. Batch import: 1 new valid + 1 exact duplicate + 1 invalid file
    app.onPick(() => [
      { name: "dev_tools.html", type: "text/html", data: extraBytes },
      { name: "bookmarks.html", type: "text/html", data: baseBytes },
      { name: "broken.txt", type: "text/plain", data: invalidBytes },
    ]);
    await app.press("id:sources-pick-file-btn");
    await app.waitUntil(() => app.shows("id:import-report-overlay"), {
      timeout: 5000,
    });

    expect(app.shows("id:import-report-item-0")).toBe(true);
    expect(app.shows("id:import-report-item-1")).toBe(true);
    expect(app.shows("id:import-report-item-2")).toBe(true);
    const reportText = app.texts().join("\n");
    expect(reportText).toContain("dev_tools.html");
    expect(reportText).toContain("bookmarks.html");
    expect(reportText).toContain("broken.txt");
    expect(reportText).toContain("成功 1 · 跳过 1 · 失败 1");
    expect(app.texts()).toContain("成功");
    expect(app.texts()).toContain("跳过");
    expect(app.texts()).toContain("失败");

    await app.press("id:import-report-close-btn");
    await app.waitUntil(() => !app.shows("id:import-report-overlay"), {
      timeout: 5000,
    });
    expect(app.texts()).toContain("Rust 官方手册");
  });

  test("替换已有来源前预览增减数量、支持取消替换，确认替换后留存恢复点并可一键恢复", async () => {
    const app = await open("./App.tsx", {
      width: 1200,
      height: 760,
      platform: "macos",
      locale: "zh-CN",
    });

    await app.waitUntil(() => app.shows("id:pick-import-btn"), {
      timeout: 5000,
    });

    const v1Bytes = makeBookmarksHtml([
      { url: "https://old.example.com/only", title: "旧版本独有条目" },
      { url: "https://keep.example.com/shared", title: "保留共享条目" },
    ]);
    const v2Bytes = makeBookmarksHtml([
      { url: "https://new.example.com/a", title: "新版本条目甲" },
      { url: "https://new.example.com/b", title: "新版本条目乙" },
      { url: "https://keep.example.com/shared", title: "保留共享条目" },
    ]);

    // 1. Import v1
    app.onPick(() => [
      { name: "bookmarks.html", type: "text/html", data: v1Bytes },
    ]);
    await app.press("id:pick-import-btn");
    await app.waitUntil(
      () => app.texts().some((s) => s.includes("旧版本独有条目")),
      { timeout: 5000 },
    );

    // 2. Import v2 -> switch to Replace -> inspect +/- diff preview -> Cancel!
    await app.press("id:nav-sources-page");
    if (app.shows("id:sources-add-source-btn")) {
      await app.press("id:sources-add-source-btn");
    } else if (app.shows("id:first-sync-add-btn")) {
      await app.press("id:first-sync-add-btn");
    }
    app.onPick(() => [
      { name: "bookmarks.html", type: "text/html", data: v2Bytes },
    ]);
    await app.press("id:sources-pick-file-btn");
    await app.waitUntil(() => app.shows("id:import-conflict-dialog"), {
      timeout: 5000,
    });

    await app.press("替换已有来源");
    await app.waitUntil(
      () => app.texts().some((s) => s.includes("新增 +2")),
      { timeout: 5000 },
    );
    const previewText = app.texts().join("\n");
    expect(previewText).toContain("原有 2 条 → 新文件 3 条");
    expect(previewText).toContain("新增 +2");
    expect(previewText).toContain("移除 -1");
    expect(previewText).toContain("不变 1");
    expect(previewText).toContain("留存恢复点");

    // Cancel replacement -> nothing modified
    await app.press("id:import-conflict-cancel-btn");
    await app.waitUntil(() => !app.shows("id:import-conflict-dialog"), {
      timeout: 5000,
    });
    await app.press("id:nav-all");
    expect(app.texts()).toContain("旧版本独有条目");
    expect(app.texts()).not.toContain("新版本条目甲");

    // 3. Re-try v2 -> Replace -> Confirm -> creates recovery point -> one-click Restore!
    await app.press("id:nav-sources-page");
    if (app.shows("id:sources-add-source-btn")) {
      await app.press("id:sources-add-source-btn");
    } else if (app.shows("id:first-sync-add-btn")) {
      await app.press("id:first-sync-add-btn");
    }
    app.onPick(() => [
      { name: "bookmarks.html", type: "text/html", data: v2Bytes },
    ]);
    await app.press("id:sources-pick-file-btn");
    await app.waitUntil(() => app.shows("id:import-conflict-dialog"), {
      timeout: 5000,
    });
    await app.press("替换已有来源");
    await app.press("id:import-conflict-confirm-btn");

    await app.waitUntil(() => app.shows("id:import-report-overlay"), {
      timeout: 5000,
    });
    expect(app.texts().some((s) => s.includes("已创建恢复点"))).toBe(true);
    await app.press("id:import-report-close-btn");
    await app.waitUntil(() => !app.shows("id:import-report-overlay"), {
      timeout: 5000,
    });

    // Replacement took effect
    expect(app.texts()).toContain("新版本条目甲");
    expect(app.texts()).not.toContain("旧版本独有条目");

    // Restore in a new engine so the test also exercises recovery point loading.
    const restarted = await open("./App.tsx", {
      width: 1200, height: 760, platform: "macos", locale: "zh-CN",
      storage: app.storage(),
    });
    await restarted.waitUntil(() => restarted.texts().includes("新版本条目甲"));
    await restarted.press("id:nav-sources-page");
    await restarted.waitUntil(() => restarted.shows("id:sources-recovery-points"), {
      timeout: 5000,
    });
    await restarted.press("id:sources-recovery-points >> ↩ 恢复替换前快照");
    await restarted.waitUntil(() => !restarted.shows("id:sources-recovery-points"), {
      timeout: 5000,
    });

    await restarted.press("id:nav-all");
    await restarted.waitUntil(
      () => restarted.texts().some((s) => s.includes("旧版本独有条目")),
      { timeout: 5000 },
    );
    expect(restarted.texts()).toContain("旧版本独有条目");
    expect(restarted.texts()).not.toContain("新版本条目甲");
  });

  test("主动更新来源（Update File）在英文界面与最小窗口 860x520 下无溢出且无中文泄漏", async () => {
    const app = await open("./App.tsx", {
      width: 860,
      height: 520,
      platform: "macos",
      locale: "en-US",
    });

    await app.waitUntil(() => app.shows("id:pick-import-btn"), {
      timeout: 5000,
    });

    const v1Bytes = makeBookmarksHtml([
      { url: "https://alpha.example.com", title: "Alpha Docs" },
    ]);
    const v2Bytes = makeBookmarksHtml([
      { url: "https://alpha.example.com", title: "Alpha Docs" },
      { url: "https://beta.example.com", title: "Beta Guide" },
      { url: "https://gamma.example.com", title: "Gamma Spec" },
    ]);

    app.onPick(() => [
      { name: "work_links.html", type: "text/html", data: v1Bytes },
    ]);
    await app.press("id:pick-import-btn");
    await app.waitUntil(
      () => app.texts().some((s) => s.includes("Alpha Docs")),
      { timeout: 5000 },
    );

    await app.press("id:nav-sources-page");
    await app.waitUntil(
      () => app.texts().some((s) => s.includes("Update File")),
      { timeout: 5000 },
    );

    app.onPick(() => [
      { name: "work_links_v2.html", type: "text/html", data: v2Bytes },
    ]);
    await app.press("Update File");
    await app.waitUntil(() => app.shows("id:import-conflict-dialog"), {
      timeout: 5000,
    });

    const allTexts = app.texts();
    expect(allTexts.join("\n")).toContain("Confirm Source Replacement");
    expect(allTexts.join("\n")).toContain("Added +2");
    expect(allTexts.join("\n")).toContain("Removed -0");
    expect(allTexts.join("\n")).toContain("Unchanged 1");
    expect(allTexts.filter((s) => /[\u3400-\u9fff]/.test(s))).toEqual([]);
    expect(allTexts.filter((s) => /%\{/.test(s))).toEqual([]);

    for (const id of [
      "import-conflict-cancel-btn",
      "import-conflict-confirm-btn",
    ]) {
      const box = app.layout(`id:${id}`)!;
      expect([
        id,
        box.clipped,
        box.x >= 0 && box.x + box.width <= 860,
        box.y >= 0 && box.y + box.height <= 520,
      ]).toEqual([id, false, true, true]);
    }

    await app.press("id:import-conflict-cancel-btn");
    await app.waitUntil(() => !app.shows("id:import-conflict-dialog"), {
      timeout: 5000,
    });
  });
});
