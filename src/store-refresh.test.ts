import { setLocale } from "nsh/i18n";
import { describe, expect, test } from "nsh/test";
import {
  buildInjectedSource,
  type AccountInjectPayload,
} from "./core/account-bridge";
import type { RawBookmark, Source } from "./core/types";
import {
  clearToast,
  lastRefreshedAt,
  pollInjectedChanges,
  refreshLibrary,
  results,
  setActivePage,
  setActiveView,
  setQuery,
  setSourceFilter,
  showToast,
  sources,
  toastMessage,
} from "./store";

function makePayload(
  syncedAt: number,
  receivedAt: number,
  urls: Array<{ id: string; title: string; url: string; dateAdded?: number }>,
): AccountInjectPayload {
  return {
    schemaVersion: 1,
    browser: "chrome",
    profileName: "工作账号",
    accountEmail: "alice@company.dev",
    syncedAt,
    receivedAt,
    bookmarks: [
      {
        id: "0",
        title: "",
        children: [
          {
            id: "1",
            title: "Bookmarks bar",
            children: urls.map((u) => ({
              id: u.id,
              title: u.title,
              url: u.url,
              dateAdded: u.dateAdded ?? 1_700_000_000_000,
            })),
          },
        ],
      },
    ],
  };
}

describe("Issue #28 (S04): refresh library vs send from browser", () => {
  test("desktop refresh advances global library time without advancing extension receivedAt or file importedAt", async () => {
    setLocale("zh-CN");

    const extSentT1 = 1_700_000_000_000;
    const extRecvT1 = 1_700_000_002_000;
    const fileImportedT0 = 1_699_000_000_000;
    const refreshT2 = 1_700_000_600_000;
    const extSentT3 = 1_700_000_900_000;
    const extRecvT3 = 1_700_000_905_000;

    let currentExt = makePayload(extSentT1, extRecvT1, [
      { id: "10", title: "Old Bookmark", url: "https://example.com/old" },
    ]);
    let currentSig = "chrome_alice.json:1000:256";
    const extSourceId = buildInjectedSource(currentExt).source.id;

    const importedSource: Source = {
      id: "imported:archive",
      browser: "chrome",
      profileDir: "imported:archive",
      name: "静态导入文件",
      origin: "imported",
      bookmarksPath: "imported://archive.html",
      enabled: true,
      importedAt: fileImportedT0,
      lastSyncedAt: fileImportedT0,
    };
    const importedBookmarks: RawBookmark[] = [
      {
        sourceId: "imported:archive",
        guid: "archive-1",
        title: "Archived Doc",
        url: "https://example.org/doc",
        folderPath: ["书签栏"],
        dateAdded: fileImportedT0,
      },
    ];

    const deps = {
      discover: async () => ({ sources: [], errors: [] }),
      loadInjected: async () => {
        const built = buildInjectedSource(currentExt);
        return {
          sources: [built.source],
          rawBookmarks: built.bookmarks,
          signature: currentSig,
        };
      },
      loadImported: async () => ({
        sources: [importedSource],
        rawBookmarks: importedBookmarks,
      }),
      readInjectedSig: async () => currentSig,
    };

    // Seed initial state and signature (cold start must NOT emit extensionReceived toast)
    await pollInjectedChanges({ ...deps, now: extRecvT1 });
    expect(toastMessage()).toBeNull();
    expect(lastRefreshedAt()).toBe(extRecvT1);

    // Manual desktop refresh (e.g. after user turned off auto-sync and bookmarked a page in Chrome)
    await refreshLibrary({ ...deps, reason: "manual", now: refreshT2 });

    // Global library refresh time moves to T2
    expect(lastRefreshedAt()).toBe(refreshT2);

    // Extension account timestamp MUST stay at T1 (never advanced by desktop refresh)
    const extAfterRefresh = sources().find((s) => s.id === extSourceId)!;
    expect(extAfterRefresh.origin).toBe("extension");
    expect(extAfterRefresh.syncedAt).toBe(extSentT1);
    expect(extAfterRefresh.receivedAt).toBe(extRecvT1);
    expect(extAfterRefresh.lastSyncedAt).toBe(extRecvT1);

    // File import timestamp MUST stay at T0 (refresh never acts as a new import)
    const fileAfterRefresh = sources().find((s) => s.id === "imported:archive")!;
    expect(fileAfterRefresh.origin).toBe("imported");
    expect(fileAfterRefresh.importedAt).toBe(fileImportedT0);
    expect(fileAfterRefresh.lastSyncedAt).toBe(fileImportedT0);

    // Manual refresh toast directs user to send from the extension
    expect(toastMessage()).toContain("同步当前账号书签");
    clearToast();

    // Unchanged injected directory: polling returns false and does not advance timestamps
    const polledUnchanged = await pollInjectedChanges({
      ...deps,
      now: refreshT2 + 30_000,
    });
    expect(polledUnchanged).toBe(false);
    expect(sources().find((s) => s.id === extSourceId)?.receivedAt).toBe(extRecvT1);

    // Background refresh also must NOT advance global lastRefreshedAt, extension receivedAt, or file importedAt
    await refreshLibrary({
      ...deps,
      silent: true,
      reason: "background",
      now: refreshT2 + 60_000,
    });
    expect(lastRefreshedAt()).toBe(refreshT2);
    expect(sources().find((s) => s.id === extSourceId)?.receivedAt).toBe(extRecvT1);
    expect(sources().find((s) => s.id === "imported:archive")?.importedAt).toBe(fileImportedT0);

    // Extension sends a new snapshot containing a newly bookmarked page
    currentExt = makePayload(extSentT3, extRecvT3, [
      { id: "10", title: "Old Bookmark", url: "https://example.com/old" },
      { id: "11", title: "Freshly Saved Page", url: "https://example.com/fresh" },
    ]);
    currentSig = "chrome_alice.json:2000:512";

    const polledNew = await pollInjectedChanges({ ...deps, now: extRecvT3 });
    expect(polledNew).toBe(true);

    // Extension account timestamp advances to T3, global library refresh time stays at T2,
    // and search results include the new bookmark
    expect(lastRefreshedAt()).toBe(refreshT2);
    const extAfterSend = sources().find((s) => s.id === extSourceId)!;
    expect(extAfterSend.syncedAt).toBe(extSentT3);
    expect(extAfterSend.receivedAt).toBe(extRecvT3);
    expect(extAfterSend.lastSyncedAt).toBe(extRecvT3);

    // File source importedAt MUST remain unchanged at T0
    const fileAfterSend = sources().find((s) => s.id === "imported:archive")!;
    expect(fileAfterSend.importedAt).toBe(fileImportedT0);
    expect(fileAfterSend.lastSyncedAt).toBe(fileImportedT0);

    // Search results immediately expose the new bookmark
    setQuery("Freshly Saved Page");
    expect(
      results().some((hit) => hit.item.canonicalUrl === "https://example.com/fresh"),
    ).toBe(true);
    setQuery("");

    // Issue #53: background snapshot receipt updates data silently without a global toast
    expect(toastMessage()).toBeNull();
  });

  test("Issue #50 & #53: background poll updates data silently without popping snapshot toast or bumping refresh time", async () => {
    setLocale("zh-CN");

    const baseT = 1_700_010_000_000;
    const manualT = baseT + 10_000;
    const touchT = baseT + 20_000;
    const updateT = baseT + 30_000;

    let extA = {
      ...makePayload(baseT, baseT, [
        { id: "a1", title: "Alpha", url: "https://alpha.example.com" },
      ]),
      profileName: "Chrome A",
      accountEmail: "a@company.dev",
    };
    let extB = {
      ...makePayload(baseT, baseT, [
        { id: "b1", title: "Beta", url: "https://beta.example.com" },
      ]),
      profileName: "Chrome B",
      accountEmail: "b@company.dev",
    };
    const xSource: Source = {
      id: "x:zbinlq",
      browser: "chrome",
      profileDir: "x:zbinlq",
      name: "X · @zbinlq",
      origin: "x",
      bookmarksPath: "x://zbinlq",
      enabled: true,
      syncedAt: baseT,
      receivedAt: baseT,
      lastSyncedAt: baseT,
    };
    const xBookmarks: RawBookmark[] = [
      {
        sourceId: "x:zbinlq",
        guid: "post-1",
        title: "X Post",
        url: "https://x.com/zbinlq/status/1",
        folderPath: ["X"],
        dateAdded: baseT,
        xPost: { id: "1", author: "zbinlq", text: "hello", publishedAt: baseT },
      },
    ];
    let currentSig = "sig-v1";

    const deps = {
      discover: async () => ({ sources: [], errors: [] }),
      loadInjected: async () => {
        const builtA = buildInjectedSource(extA);
        const builtB = buildInjectedSource(extB);
        return {
          sources: [builtA.source, builtB.source, xSource],
          rawBookmarks: [...builtA.bookmarks, ...builtB.bookmarks, ...xBookmarks],
          signature: currentSig,
        };
      },
      loadImported: async () => ({ sources: [], rawBookmarks: [] }),
      readInjectedSig: async () => currentSig,
    };

    await refreshLibrary({ ...deps, reason: "manual", now: manualT });
    expect(lastRefreshedAt()).toBe(manualT);
    clearToast();

    // 1. Signature changed (e.g. file touched or migrations rewritten) with identical bookmarks -> silent, no refresh timestamp bump
    currentSig = "sig-v2-touched";
    await pollInjectedChanges({ ...deps, now: touchT });
    expect(lastRefreshedAt()).toBe(manualT);
    expect(toastMessage()).toBeNull();

    // 2. Only dateLastUsed changed (visiting a bookmark in Chrome) -> silent, no refresh timestamp bump
    extA = {
      ...extA,
      syncedAt: touchT + 1_000,
      receivedAt: touchT + 1_000,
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
                  title: "Alpha",
                  url: "https://alpha.example.com",
                  dateAdded: 1_700_000_000_000,
                  dateLastUsed: touchT + 1_000,
                },
              ],
            },
          ],
        },
      ],
    };
    currentSig = "sig-v3-visited";
    await pollInjectedChanges({ ...deps, now: touchT + 1_000 });
    expect(lastRefreshedAt()).toBe(manualT);
    expect(toastMessage()).toBeNull();

    // 3. Account adds 1 bookmark -> data & search update silently without popping a global toast;
    // global lastRefreshedAt stays at manualT
    extB = {
      ...makePayload(updateT, updateT, [
        { id: "b1", title: "Beta", url: "https://beta.example.com" },
        { id: "b2", title: "Beta Two", url: "https://beta2.example.com" },
      ]),
      profileName: "Chrome B",
      accountEmail: "b@company.dev",
    };
    currentSig = "sig-v4-one-added";
    await pollInjectedChanges({ ...deps, now: updateT });
    expect(lastRefreshedAt()).toBe(manualT);
    expect(toastMessage()).toBeNull();
    expect(results().some((hit) => hit.item.canonicalUrl === "https://beta2.example.com")).toBe(true);
  });

  test("Issue #53: switching accounts, X view, or pages clears transient toasts but keeps actionable toasts", async () => {
    const baseT = 1_700_015_000_000;
    const extPayload = {
      ...makePayload(baseT, baseT, [
        { id: "a1", title: "Alpha", url: "https://alpha.example.com" },
      ]),
      profileName: "Chrome A",
      accountEmail: "a@company.dev",
    };
    const builtA = buildInjectedSource(extPayload);
    const xSource: Source = {
      id: "x:zbinlq",
      browser: "chrome",
      profileDir: "x:zbinlq",
      name: "X · @zbinlq",
      origin: "x",
      bookmarksPath: "x://zbinlq",
      enabled: true,
      syncedAt: baseT,
      receivedAt: baseT,
      lastSyncedAt: baseT,
    };

    await refreshLibrary({
      reason: "manual",
      now: baseT,
      discover: async () => ({ sources: [], errors: [] }),
      loadInjected: async () => ({
        sources: [builtA.source, xSource],
        rawBookmarks: builtA.bookmarks,
        signature: "sig-switch-test",
      }),
      loadImported: async () => ({ sources: [], rawBookmarks: [] }),
    });
    expect(toastMessage()).not.toBeNull();

    // Switching to a specific Chrome account clears the transient refresh toast
    setSourceFilter(builtA.source.id);
    expect(toastMessage()).toBeNull();

    // Switching to X bookmarks view clears a transient toast
    showToast("Transient info");
    expect(toastMessage()).toBe("Transient info");
    setActiveView("x");
    expect(toastMessage()).toBeNull();

    // Switching to another page clears a transient toast
    showToast("Another transient info");
    setActivePage("sources");
    expect(toastMessage()).toBeNull();

    // Actionable toasts (e.g. Undo hide) are preserved across view switches
    showToast("Hidden item", { action: { label: "Undo", onPress: () => {} } });
    setActiveView("starred");
    expect(toastMessage()).toBe("Hidden item");
    clearToast();
  });

  test("Issue #50: refreshLibrary background reason preserves existing lastRefreshedAt", async () => {
    const manualT = 1_700_020_000_000;
    const bgT = manualT + 60_000;
    const deps = {
      discover: async () => ({ sources: [], errors: [] }),
      loadInjected: async () => ({ sources: [], rawBookmarks: [], signature: "" }),
      loadImported: async () => ({ sources: [], rawBookmarks: [] }),
    };

    await refreshLibrary({ ...deps, reason: "manual", now: manualT });
    expect(lastRefreshedAt()).toBe(manualT);

    await refreshLibrary({ ...deps, silent: true, reason: "background", now: bgT });
    expect(lastRefreshedAt()).toBe(manualT);
  });

  test("local source read failure does not fabricate a new lastReadAt timestamp", async () => {
    const prevReadAt = 1_698_000_000_000;
    const nowT = 1_700_000_123_000;
    const localSource: Source = {
      id: "chrome:Profile 9",
      browser: "chrome",
      profileDir: "Profile 9",
      name: "Unreadable Profile",
      origin: "local",
      bookmarksPath: "/nonexistent/Bookmarks",
      enabled: true,
      lastReadAt: prevReadAt,
      lastSyncedAt: prevReadAt,
    };

    await refreshLibrary({
      silent: true,
      reason: "background",
      now: nowT,
      discover: async () => ({ sources: [localSource], errors: [] }),
      loadInjected: async () => ({ sources: [], rawBookmarks: [], signature: "" }),
      loadImported: async () => ({ sources: [], rawBookmarks: [] }),
    });

    const loaded = sources().find((s) => s.id === "chrome:Profile 9")!;
    expect(loaded.origin).toBe("local");
    // On failure without prior in-memory timestamp, lastReadAt must NOT be fabricated to nowT
    expect(loaded.lastReadAt).toBeUndefined();
  });
});
