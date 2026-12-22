import { effect } from "nsh";
import { setLocale } from "nsh/i18n";
import { describe, expect, test } from "nsh/test";
import { formatRelativeTime, tickRelativeTimeClock } from "./components/format";
import {
  buildInjectedSource,
  type AccountInjectPayload,
} from "./core/account-bridge";
import type { RawBookmark, Source } from "./core/types";
import {
  clearToast,
  items,
  lastRefreshedAt,
  openAddSourceFlow,
  pollInjectedChanges,
  refreshLibrary,
  refreshStatus,
  resetStoreForTesting,
  results,
  setActivePage,
  setActiveView,
  setQuery,
  setSourceFilter,
  showMainWindow,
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

  test("no-op background poll causes zero signal churn and never flashes refreshing state", async () => {
    resetStoreForTesting();
    setLocale("zh-CN");

    const baseT = 1_700_030_000_000;
    const ext = makePayload(baseT, baseT, [
      { id: "n1", title: "No-op Item", url: "https://noop.example.com" },
    ]);
    let sig = "chrome_noop.json:1700030000:128";
    const deps = {
      discover: async () => ({ sources: [], errors: [] }),
      loadInjected: async () => {
        const built = buildInjectedSource(ext);
        return {
          sources: [built.source],
          rawBookmarks: built.bookmarks,
          signature: sig,
        };
      },
      loadImported: async () => ({ sources: [], rawBookmarks: [] }),
      readInjectedSig: async () => sig,
    };

    await refreshLibrary({ ...deps, reason: "startup", now: baseT });
    expect(refreshStatus()).toBe("ready");

    let sourcesRuns = 0;
    let itemsRuns = 0;
    let resultsRuns = 0;
    const seenStatuses: string[] = [];

    effect(() => {
      sources();
      sourcesRuns += 1;
    });
    effect(() => {
      items();
      itemsRuns += 1;
    });
    effect(() => {
      results();
      resultsRuns += 1;
    });
    effect(() => {
      seenStatuses.push(refreshStatus());
    });

    const baseSourcesRuns = sourcesRuns;
    const baseItemsRuns = itemsRuns;
    const baseResultsRuns = resultsRuns;
    seenStatuses.length = 0;

    // 1. Touch signature without changing payload content -> zero reactive churn & never "refreshing"
    sig = "chrome_noop.json:1700030005:128";
    await pollInjectedChanges({ ...deps, now: baseT + 5_000 });
    expect(sourcesRuns).toBe(baseSourcesRuns);
    expect(itemsRuns).toBe(baseItemsRuns);
    expect(resultsRuns).toBe(baseResultsRuns);
    expect(seenStatuses).not.toContain("refreshing");
    expect(refreshStatus()).toBe("ready");
    expect(lastRefreshedAt()).toBe(baseT);

    // 2. Real background change still updates data silently without flashing "refreshing"
    const nextExt = makePayload(baseT + 10_000, baseT + 10_000, [
      { id: "n1", title: "No-op Item", url: "https://noop.example.com" },
      { id: "n2", title: "Added Item", url: "https://added.example.com" },
    ]);
    sig = "chrome_noop.json:1700030010:256";
    await pollInjectedChanges({
      ...deps,
      loadInjected: async () => {
        const built = buildInjectedSource(nextExt);
        return {
          sources: [built.source],
          rawBookmarks: built.bookmarks,
          signature: sig,
        };
      },
      now: baseT + 10_000,
    });
    expect(seenStatuses).not.toContain("refreshing");
    expect(results().some((h) => h.item.canonicalUrl === "https://added.example.com")).toBe(true);
    expect(toastMessage()).toBeNull();
  });

  test("manual refresh queued during an in-flight background poll runs instead of being dropped", async () => {
    resetStoreForTesting();
    setLocale("zh-CN");

    const baseT = 1_700_040_000_000;
    const manualT = baseT + 15_000;
    const ext1 = makePayload(baseT, baseT, [
      { id: "q1", title: "Initial", url: "https://queue1.example.com" },
    ]);
    const ext2 = makePayload(baseT + 5_000, baseT + 5_000, [
      { id: "q1", title: "Initial", url: "https://queue1.example.com" },
      { id: "q2", title: "From Poll", url: "https://queue2.example.com" },
    ]);

    await refreshLibrary({
      reason: "startup",
      now: baseT,
      discover: async () => ({ sources: [], errors: [] }),
      loadInjected: async () => {
        const built = buildInjectedSource(ext1);
        return { sources: [built.source], rawBookmarks: built.bookmarks, signature: "q-sig-1" };
      },
      loadImported: async () => ({ sources: [], rawBookmarks: [] }),
    });
    clearToast();

    let releaseBg!: () => void;
    const bgGate = new Promise<void>((resolve) => {
      releaseBg = resolve;
    });
    let bgStarted = false;

    const bgPromise = pollInjectedChanges({
      now: baseT + 5_000,
      readInjectedSig: async () => "q-sig-2",
      discover: async () => ({ sources: [], errors: [] }),
      loadInjected: async () => {
        bgStarted = true;
        await bgGate;
        const built = buildInjectedSource(ext2);
        return { sources: [built.source], rawBookmarks: built.bookmarks, signature: "q-sig-2" };
      },
      loadImported: async () => ({ sources: [], rawBookmarks: [] }),
    });

    // Wait for background loadInjected to start
    await new Promise((r) => setTimeout(r, 10));
    expect(bgStarted).toBe(true);

    // User clicks manual refresh while background poll is still reading disk
    const manualPromise = refreshLibrary({
      reason: "manual",
      now: manualT,
      discover: async () => ({ sources: [], errors: [] }),
      loadInjected: async () => {
        const built = buildInjectedSource(ext2);
        return { sources: [built.source], rawBookmarks: built.bookmarks, signature: "q-sig-2" };
      },
      loadImported: async () => ({ sources: [], rawBookmarks: [] }),
    });

    releaseBg();
    await Promise.all([bgPromise, manualPromise]);

    // Manual refresh MUST have executed after background poll completed
    expect(lastRefreshedAt()).toBe(manualT);
    expect(toastMessage()).toContain("已刷新书签库");
    clearToast();
  });

  test("failed background poll does not advance signature and retries cleanly on next tick", async () => {
    resetStoreForTesting();
    setLocale("zh-CN");

    const baseT = 1_700_050_000_000;
    const ext1 = makePayload(baseT, baseT, [
      { id: "r1", title: "Before", url: "https://retry1.example.com" },
    ]);
    const ext2 = makePayload(baseT + 5_000, baseT + 5_000, [
      { id: "r1", title: "Before", url: "https://retry1.example.com" },
      { id: "r2", title: "Recovered", url: "https://retry2.example.com" },
    ]);

    await refreshLibrary({
      reason: "startup",
      now: baseT,
      discover: async () => ({ sources: [], errors: [] }),
      loadInjected: async () => {
        const built = buildInjectedSource(ext1);
        return { sources: [built.source], rawBookmarks: built.bookmarks, signature: "retry-sig-1" };
      },
      loadImported: async () => ({ sources: [], rawBookmarks: [] }),
    });

    // Transient failure on new signature: returns false and must NOT lose signature
    const failedPoll = await pollInjectedChanges({
      now: baseT + 5_000,
      readInjectedSig: async () => "retry-sig-2",
      discover: async () => ({ sources: [], errors: [] }),
      loadInjected: async () => {
        throw new Error("EIO transient");
      },
      loadImported: async () => ({ sources: [], rawBookmarks: [] }),
    });
    expect(failedPoll).toBe(false);
    // Healthy status preserved on background transient failure
    expect(refreshStatus()).toBe("ready");

    // Next tick with the SAME signature retries and succeeds
    const retriedPoll = await pollInjectedChanges({
      now: baseT + 7_500,
      readInjectedSig: async () => "retry-sig-2",
      discover: async () => ({ sources: [], errors: [] }),
      loadInjected: async () => {
        const built = buildInjectedSource(ext2);
        return { sources: [built.source], rawBookmarks: built.bookmarks, signature: "retry-sig-2" };
      },
      loadImported: async () => ({ sources: [], rawBookmarks: [] }),
    });
    expect(retriedPoll).toBe(true);
    expect(results().some((h) => h.item.canonicalUrl === "https://retry2.example.com")).toBe(true);
  });

  test("background extension-received never pops partial-error toast even when another source fails", async () => {
    resetStoreForTesting();
    setLocale("zh-CN");

    const baseT = 1_700_060_000_000;
    const brokenLocal: Source = {
      id: "chrome:Broken",
      browser: "chrome",
      profileDir: "Broken",
      name: "Broken Local",
      origin: "local",
      bookmarksPath: "/definitely/missing/Bookmarks",
      enabled: true,
    };
    const ext1 = makePayload(baseT, baseT, [
      { id: "e1", title: "Ext 1", url: "https://ext1.example.com" },
    ]);
    const ext2 = makePayload(baseT + 5_000, baseT + 5_000, [
      { id: "e1", title: "Ext 1", url: "https://ext1.example.com" },
      { id: "e2", title: "Ext 2", url: "https://ext2.example.com" },
    ]);

    await refreshLibrary({
      silent: true,
      reason: "startup",
      now: baseT,
      discover: async () => ({ sources: [brokenLocal], errors: [] }),
      loadInjected: async () => {
        const built = buildInjectedSource(ext1);
        return { sources: [built.source], rawBookmarks: built.bookmarks, signature: "part-1" };
      },
      loadImported: async () => ({ sources: [], rawBookmarks: [] }),
    });
    clearToast();

    await pollInjectedChanges({
      now: baseT + 5_000,
      readInjectedSig: async () => "part-2",
      discover: async () => ({ sources: [brokenLocal], errors: [] }),
      loadInjected: async () => {
        const built = buildInjectedSource(ext2);
        return { sources: [built.source], rawBookmarks: built.bookmarks, signature: "part-2" };
      },
      loadImported: async () => ({ sources: [], rawBookmarks: [] }),
    });

    // Background poll must stay completely silent even when another source is in error
    expect(toastMessage()).toBeNull();
    expect(results().some((h) => h.item.canonicalUrl === "https://ext2.example.com")).toBe(true);
  });

  test("navigation shortcuts (showMainWindow / openAddSourceFlow) clear transient toasts and relative time clock updates without touching results", () => {
    resetStoreForTesting();
    setLocale("zh-CN");

    showToast("Transient toast");
    openAddSourceFlow();
    expect(toastMessage()).toBeNull();

    showToast("Another transient");
    showMainWindow("organize");
    expect(toastMessage()).toBeNull();

    // Actionable toast survives navigation
    showToast("Actionable", { action: { label: "Undo", onPress: () => {} } });
    showMainWindow("library");
    expect(toastMessage()).toBe("Actionable");
    clearToast();

    // Relative time clock updates formatted text without touching items()/results()
    const base = Date.now() - 10_000;
    let relLabel = "";
    let resultsTicks = 0;
    effect(() => {
      results();
      resultsTicks += 1;
    });
    effect(() => {
      relLabel = formatRelativeTime(base);
    });
    const beforeTicks = resultsTicks;
    expect(relLabel).toBe("刚刚");

    tickRelativeTimeClock(base + 5 * 60_000);
    expect(relLabel).toBe("5 分钟前");
    expect(resultsTicks).toBe(beforeTicks);
  });
});
