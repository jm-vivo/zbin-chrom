import { describe, expect, open, test } from "nsh/test";

const SAMPLE_HTML = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
  <DT><H3>试读导出</H3>
  <DL><p>
    <DT><A HREF="https://example.com/guide" ADD_DATE="1797604200">安装指南测试书签</A>
  </DL><p>
</DL><p>`;

describe("Issue #26 (S02) browser-guided install & failure recovery", () => {
  test("shows verified addresses for Chrome & Edge and fallback import for Other browsers", async () => {
    const app = await open("./App.tsx", {
      width: 1200,
      height: 760,
      platform: "macos",
      locale: "zh-CN",
    });

    await app.press("id:nav-sources-page");
    await app.waitUntil(() => app.shows("id:install-browser-picker"), {
      timeout: 5000,
    });

    // Default Chrome shows verified chrome://extensions and copies it accurately
    expect(app.shows("id:install-stage-prepare")).toBe(true);
    expect(app.shows("id:install-stage-connect")).toBe(true);
    expect(app.shows("id:install-stage-first_batch")).toBe(true);
    expect(app.texts()).toContain("chrome://extensions");
    await app.press("id:sources-copy-ext-url-btn");
    await app.waitUntil(() => app.clipboard() === "chrome://extensions", {
      timeout: 5000,
    });

    // Switch to Edge -> shows edge://extensions and copies edge://extensions
    await app.press("id:install-browser-edge");
    await app.waitUntil(() => app.texts().includes("edge://extensions"), {
      timeout: 5000,
    });
    expect(app.texts().some((t) => t.includes("开发人员模式"))).toBe(true);
    await app.press("id:sources-copy-ext-url-btn");
    await app.waitUntil(() => app.clipboard() === "edge://extensions", {
      timeout: 5000,
    });

    // Switch to Other -> hides unverified URL, shows only verified Chrome/Edge paths and file import fallback
    await app.press("id:install-browser-other");
    await app.waitUntil(() => app.shows("id:install-unverified-notice"), {
      timeout: 5000,
    });
    expect(app.shows("id:install-target-url")).toBe(false);
    expect(app.shows("id:switch-verified-chrome")).toBe(true);
    expect(app.shows("id:switch-verified-edge")).toBe(true);
    expect(app.shows("id:sources-unverified-import-btn")).toBe(true);
    expect(app.shows("id:onboarding-metrics-bar")).toBe(true);
    expect(app.texts().some((t) => t.includes("记录卡点：1"))).toBe(true);
  });

  test("handles clipboard denial honestly and recovers on retry", async () => {
    let denyClipboard = true;
    const app = await open("./App.tsx", {
      width: 1200,
      height: 760,
      platform: "macos",
      locale: "zh-CN",
      modules: {
        nsh: {
          "Clipboard.writeText": async () => {
            if (denyClipboard) {
              throw new Error("clipboard permission denied");
            }
          },
        },
      },
    });

    await app.press("id:nav-sources-page");
    await app.waitUntil(() => app.shows("id:install-browser-edge"), {
      timeout: 5000,
    });
    await app.press("id:install-browser-edge");
    await app.press("id:sources-copy-ext-url-btn");

    await app.waitUntil(() => app.shows("id:install-error-copy-url"), {
      timeout: 5000,
    });
    expect(app.texts()).toContain("剪贴板复制失败");
    expect(app.texts().some((t) => t.includes("edge://extensions"))).toBe(true);
    expect(app.shows("id:retry-copy-url-btn")).toBe(true);
    expect(app.texts().some((t) => t.includes("已复制 edge://extensions"))).toBe(false);

    // Retry once clipboard permission is granted
    denyClipboard = false;
    await app.press("id:retry-copy-url-btn");
    await app.waitUntil(() => !app.shows("id:install-error-copy-url"), {
      timeout: 5000,
    });
  });

  test("handles missing dataDir / bridge failure honestly with retry and file import fallback", async () => {
    const app = await open("./App.tsx", {
      width: 1200,
      height: 760,
      platform: "macos",
      locale: "zh-CN",
    });

    await app.press("id:nav-sources-page");
    await app.waitUntil(() => app.shows("id:sources-install-ext-btn"), {
      timeout: 5000,
    });
    await app.press("id:sources-install-ext-btn");

    await app.waitUntil(() => app.shows("id:install-error-prepare"), {
      timeout: 5000,
    });
    expect(app.texts()).toContain("插件文件夹准备失败");
    expect(app.texts()).toContain("当前环境暂无本地数据目录，无法生成插件文件夹");
    expect(app.shows("id:retry-prepare-btn")).toBe(true);
    expect(app.shows("id:install-error-bridge")).toBe(true);
    expect(app.shows("id:retry-bridge-btn")).toBe(true);
    expect(app.texts().some((t) => t.includes("已准备文件、打开文件夹并复制"))).toBe(false);
  });

  test("detects missing first batch on check and completes onboarding via trial file import", async () => {
    const app = await open("./App.tsx", {
      width: 1200,
      height: 760,
      platform: "macos",
      locale: "zh-CN",
    });

    await app.press("id:nav-sources-page");
    await app.waitUntil(() => app.shows("id:sources-check-batch-btn"), {
      timeout: 5000,
    });
    await app.press("id:sources-check-batch-btn");

    await app.waitUntil(() => app.shows("id:install-error-first-batch"), {
      timeout: 5000,
    });
    expect(app.texts()).toContain("暂未收到第一批书签");
    expect(app.shows("id:retry-first-batch-btn")).toBe(true);
    expect(app.shows("id:fallback-import-first-batch-btn")).toBe(true);
    expect(app.shows("id:onboarding-metrics-bar")).toBe(true);

    // Fallback: import file to try first -> records completion and elapsed duration
    app.onPick(() => [
      {
        name: "trial_bookmarks.html",
        type: "text/html",
        data: new TextEncoder().encode(SAMPLE_HTML),
      },
    ]);
    await app.press("id:fallback-import-first-batch-btn");
    await app.waitUntil(
      () => app.texts().some((t) => t.includes("安装指南测试书签")),
      { timeout: 5000 },
    );

    // Return to Sources page -> expand wizard if collapsed after trial import
    await app.press("id:nav-sources-page");
    if (app.shows("id:sources-add-source-btn")) {
      await app.press("id:sources-add-source-btn");
    } else if (app.shows("id:first-sync-add-btn")) {
      await app.press("id:first-sync-add-btn");
    }
    await app.waitUntil(() => app.shows("id:onboarding-metrics-bar"), {
      timeout: 5000,
    });
    expect(app.texts().some((t) => t.includes("首个账号接入完成"))).toBe(true);
    expect(app.texts().some((t) => t.includes("已导入文件试用"))).toBe(true);
  });
});
