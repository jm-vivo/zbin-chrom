import { describe, expect, test } from "nsh/test";
import { fnv1aHex } from "./hash";
import {
  deriveOverallSyncStatus,
  describeSourceStatus,
  rawBookmarksEqual,
  reconcileSources,
  sourcesEqual,
} from "./source-sync";
import type { RawBookmark, Source } from "./types";

function makeLocalSource(id: string, path: string, lastSyncedAt: number): Source {
  return {
    id,
    browser: id.startsWith("edge") ? "edge" : "chrome",
    profileDir: "Default",
    name: id,
    origin: "local",
    bookmarksPath: path,
    enabled: true,
    lastSyncedAt,
    mtimeMs: lastSyncedAt,
    syncStatus: {
      state: "ok",
      lastSuccessAt: lastSyncedAt,
    },
  };
}

function makeBookmark(sourceId: string, guid: string, url: string): RawBookmark {
  return {
    sourceId,
    guid,
    title: guid,
    url,
    folderPath: ["书签栏"],
    dateAdded: 1000,
  };
}

describe("source-sync reconciler", () => {
  const T1 = 1_700_000_000_000;
  const T2 = T1 + 60_000;
  const T3 = T2 + 60_000;

  test("partial failure: 1 succeeds and 1 fails -> keeps old snapshot & old time, then replaces on recovery", () => {
    const prevChrome = makeLocalSource("chrome:Default", "/chrome/Default/Bookmarks", T1);
    const prevEdge = makeLocalSource("edge:Default", "/edge/Default/Bookmarks", T1);
    const prevRaw = [
      makeBookmark("chrome:Default", "c1", "https://chrome-old.example"),
      makeBookmark("edge:Default", "e1", "https://edge-old-1.example"),
      makeBookmark("edge:Default", "e2", "https://edge-old-2.example"),
    ];

    // Pass 1 (T2): chrome succeeds with updated bookmark, edge fails to parse
    const pass1 = reconcileSources({
      now: T2,
      prevSources: [prevChrome, prevEdge],
      prevRawBookmarks: prevRaw,
      discoveredLocalSources: [
        { ...prevChrome, mtimeMs: T2 },
        { ...prevEdge, mtimeMs: T2 },
      ],
      localReadResults: new Map([
        [
          "chrome:Default",
          {
            ok: true as const,
            bookmarks: [
              makeBookmark("chrome:Default", "c1", "https://chrome-new.example"),
              makeBookmark("chrome:Default", "c2", "https://chrome-added.example"),
            ],
          },
        ],
        [
          "edge:Default",
          {
            ok: false as const,
            error: {
              code: "E_BOOKMARKS_PARSE",
              message: "Invalid Bookmarks JSON for edge:Default",
              at: T2,
            },
          },
        ],
      ]),
      discoveryErrors: [],
      injectedSources: [],
      injectedRawBookmarks: [],
      importedSources: [],
      importedRawBookmarks: [],
    });

    expect(pass1.overallStatus).toBe("partial");
    expect(pass1.anySucceeded).toBe(true);
    expect(pass1.summary.succeededCount).toBe(1);
    expect(pass1.summary.failedCount).toBe(1);
    expect(pass1.summary.failedSourceIds).toEqual(["edge:Default"]);

    const chrome1 = pass1.sources.find((s) => s.id === "chrome:Default")!;
    const edge1 = pass1.sources.find((s) => s.id === "edge:Default")!;
    expect(chrome1.lastSyncedAt).toBe(T2);
    expect(chrome1.syncStatus?.state).toBe("ok");
    expect(chrome1.syncStatus?.lastError).toBeUndefined();

    // Failed source keeps old timestamp T1 and old bookmarks
    expect(edge1.lastSyncedAt).toBe(T1);
    expect(edge1.mtimeMs).toBe(T1);
    expect(edge1.syncStatus?.state).toBe("error");
    expect(edge1.syncStatus?.lastSuccessAt).toBe(T1);
    expect(edge1.syncStatus?.lastError?.code).toBe("E_BOOKMARKS_PARSE");

    expect(pass1.rawBookmarks.filter((b) => b.sourceId === "chrome:Default")).toHaveLength(2);
    expect(
      pass1.rawBookmarks
        .filter((b) => b.sourceId === "edge:Default")
        .map((b) => b.url),
    ).toEqual(["https://edge-old-1.example", "https://edge-old-2.example"]);

    // Pass 2 (T3): edge recovers -> replaces old data and timestamp
    const pass2 = reconcileSources({
      now: T3,
      prevSources: pass1.sources,
      prevRawBookmarks: pass1.rawBookmarks,
      discoveredLocalSources: [
        { ...chrome1, mtimeMs: T3 },
        { ...edge1, mtimeMs: T3 },
      ],
      localReadResults: new Map([
        [
          "chrome:Default",
          {
            ok: true as const,
            bookmarks: pass1.rawBookmarks.filter((b) => b.sourceId === "chrome:Default"),
          },
        ],
        [
          "edge:Default",
          {
            ok: true as const,
            bookmarks: [makeBookmark("edge:Default", "e3", "https://edge-recovered.example")],
          },
        ],
      ]),
      discoveryErrors: [],
      injectedSources: [],
      injectedRawBookmarks: [],
      importedSources: [],
      importedRawBookmarks: [],
    });

    expect(pass2.overallStatus).toBe("ready");
    expect(pass2.summary.succeededCount).toBe(2);
    expect(pass2.summary.failedCount).toBe(0);
    const edge2 = pass2.sources.find((s) => s.id === "edge:Default")!;
    expect(edge2.lastSyncedAt).toBe(T3);
    expect(edge2.syncStatus?.state).toBe("ok");
    expect(edge2.syncStatus?.lastError).toBeUndefined();
    expect(
      pass2.rawBookmarks
        .filter((b) => b.sourceId === "edge:Default")
        .map((b) => b.url),
    ).toEqual(["https://edge-recovered.example"]);
  });

  test("preserves local source and old bookmarks when discovery fails with EPERM", () => {
    const prevChrome = makeLocalSource("chrome:Default", "/Users/a/Library/Application Support/Google/Chrome/Default/Bookmarks", T1);
    const prevRaw = [makeBookmark("chrome:Default", "c1", "https://saved.example")];

    const res = reconcileSources({
      now: T2,
      prevSources: [prevChrome],
      prevRawBookmarks: prevRaw,
      discoveredLocalSources: [],
      localReadResults: new Map(),
      discoveryErrors: [
        {
          browser: "chrome",
          path: "/Users/a/Library/Application Support/Google/Chrome/Local State",
          code: "EPERM",
          message: "Operation not permitted",
        },
      ],
      injectedSources: [],
      injectedRawBookmarks: [],
      importedSources: [],
      importedRawBookmarks: [],
    });

    expect(res.overallStatus).toBe("error");
    expect(res.anySucceeded).toBe(false);
    expect(res.summary.failedCount).toBe(1);
    expect(res.sources).toHaveLength(1);
    expect(res.sources[0]?.lastSyncedAt).toBe(T1);
    expect(res.sources[0]?.syncStatus?.state).toBe("error");
    expect(res.rawBookmarks).toEqual(prevRaw);
  });

  test("preserves extension and imported snapshots when reload hits corrupted JSON", () => {
    const extSrc: Source = {
      id: "ext:chrome_work",
      browser: "chrome",
      profileDir: "a@b.com",
      name: "Work",
      account: "a@b.com",
      origin: "extension",
      bookmarksPath: "sync://chrome/a@b.com",
      enabled: true,
      lastSyncedAt: T1,
    };
    const impSrc: Source = {
      id: "import:my-export.html",
      browser: "chrome",
      profileDir: "my-export.html",
      name: "Export",
      origin: "imported",
      bookmarksPath: "/tmp/my-export.html",
      enabled: true,
      lastSyncedAt: T1,
    };
    const prevRaw = [
      makeBookmark(extSrc.id, "ex1", "https://ext.example"),
      makeBookmark(impSrc.id, "im1", "https://imp.example"),
    ];

    const res = reconcileSources({
      now: T2,
      prevSources: [extSrc, impSrc],
      prevRawBookmarks: prevRaw,
      discoveredLocalSources: [],
      localReadResults: new Map(),
      discoveryErrors: [],
      injectedSources: [],
      injectedRawBookmarks: [],
      injectedErrors: [
        {
          sourceId: extSrc.id,
          path: "/data/injected/chrome_work.json",
          code: "E_INJECTED_PARSE",
          message: "Unexpected token",
        },
      ],
      importedSources: [],
      importedRawBookmarks: [],
      importedErrors: [
        {
          path: `/data/imported/${fnv1aHex(impSrc.id)}.json`,
          code: "E_IMPORTED_PARSE",
          message: "Unexpected end of JSON",
        },
      ],
    });

    expect(res.summary.succeededCount).toBe(0);
    expect(res.summary.failedCount).toBe(2);
    expect(res.overallStatus).toBe("error");
    expect(res.sources).toHaveLength(2);
    expect(res.rawBookmarks).toHaveLength(2);
    for (const s of res.sources) {
      expect(s.lastSyncedAt).toBe(T1);
      expect(s.syncStatus?.state).toBe("error");
    }
    expect(deriveOverallSyncStatus(res.sources)).toBe("error");
  });

  test("16 hours without update is NOT treated as disconnected; missing autoSync evidence stays undefined", () => {
    const sixteenHoursAgo = Date.now() - 16 * 60 * 60 * 1000;
    const extNoEvidence: Source = {
      id: "ext:chrome_old",
      browser: "chrome",
      profileDir: "old@example.com",
      name: "Old",
      origin: "extension",
      bookmarksPath: "sync://chrome/old@example.com",
      enabled: true,
      lastSyncedAt: sixteenHoursAgo,
    };

    const desc = describeSourceStatus(extNoEvidence);
    expect(desc.origin).toBe("extension");
    expect(desc.state).toBe("ok");
    expect(desc.autoSync).toBeUndefined();
    expect(desc.retainingSnapshot).toBe(false);
    expect(desc.lastSuccessAt).toBe(sixteenHoursAgo);

    // Explicit autoSync: true is preserved as evidence
    const withEvidence = describeSourceStatus({ ...extNoEvidence, autoSync: true });
    expect(withEvidence.autoSync).toBe(true);
    expect(withEvidence.state).toBe("ok");

    // Actual recorded error sets state="error" and retainingSnapshot=true
    const failed = describeSourceStatus({
      ...extNoEvidence,
      syncStatus: {
        state: "error",
        lastSuccessAt: sixteenHoursAgo,
        lastError: { code: "E_PARSE", message: "bad json", at: Date.now() },
      },
    });
    expect(failed.state).toBe("error");
    expect(failed.retainingSnapshot).toBe(true);
    expect(failed.lastError?.message).toBe("bad json");
  });

  test("preserveUnchangedLocalTimestamps keeps unchanged local source timestamps stable on background passes", () => {
    const prevChrome = makeLocalSource("chrome:Default", "/chrome/Default/Bookmarks", T1);
    const prevEdge = makeLocalSource("edge:Default", "/edge/Default/Bookmarks", T1);
    const bmChrome = makeBookmark("chrome:Default", "c1", "https://chrome.example");
    const bmEdge = makeBookmark("edge:Default", "e1", "https://edge.example");

    const pass = reconcileSources({
      now: T2,
      prevSources: [prevChrome, prevEdge],
      prevRawBookmarks: [bmChrome, bmEdge],
      discoveredLocalSources: [
        { ...prevChrome, mtimeMs: T1 + 0.456 },
        { ...prevEdge, mtimeMs: T2 },
      ],
      localReadResults: new Map([
        ["chrome:Default", { ok: true as const, bookmarks: [bmChrome] }],
        [
          "edge:Default",
          {
            ok: true as const,
            bookmarks: [
              bmEdge,
              makeBookmark("edge:Default", "e2", "https://edge-new.example"),
            ],
          },
        ],
      ]),
      discoveryErrors: [],
      injectedSources: [],
      injectedRawBookmarks: [],
      importedSources: [],
      importedRawBookmarks: [],
      preserveUnchangedLocalTimestamps: true,
    });

    const chrome = pass.sources.find((s) => s.id === "chrome:Default")!;
    const edge = pass.sources.find((s) => s.id === "edge:Default")!;
    expect(chrome.lastSyncedAt).toBe(T1);
    expect(chrome.lastReadAt).toBe(T1);
    expect(edge.lastSyncedAt).toBe(T2);
    expect(edge.lastReadAt).toBe(T2);

    // Structural equality helpers detect identical vs changed sources and bookmarks accurately
    expect(sourcesEqual([chrome, edge], [{ ...chrome }, { ...edge }])).toBe(true);
    expect(sourcesEqual([chrome], [{ ...chrome, alias: "Custom" }])).toBe(false);
    expect(rawBookmarksEqual([bmChrome], [{ ...bmChrome, folderPath: ["书签栏"] }])).toBe(true);
    expect(rawBookmarksEqual([bmChrome], [{ ...bmChrome, title: "Edited" }])).toBe(false);
  });
});
