import { describe, expect, open, test, type OpenOptions } from "nsh/test";

function buildManyBookmarksSnapshot(count: number, syncedAt: number): string {
  const baseTs = 1_780_000_000_000;
  const children = Array.from({ length: count }, (_, idx) => {
    const num = String(idx + 1).padStart(2, "0");
    return {
      id: `bm-${num}`,
      title: `Bookmark Item ${num}`,
      url: `https://example.com/item-${num}`,
      // Newest first so Bookmark Item 01 sits at the top of the list.
      dateAdded: baseTs - idx * 60_000,
    };
  });

  return JSON.stringify({
    schemaVersion: 2,
    browser: "chrome",
    profileId: "prof_scroll_test",
    profileName: "Scroll Test",
    accountEmail: "scroll@example.com",
    syncedAt,
    receivedAt: syncedAt,
    bookmarks: [
      {
        id: "0",
        title: "",
        children: [
          {
            id: "1",
            title: "Bookmarks bar",
            children,
          },
        ],
      },
    ],
  });
}

function mockManyBookmarks(
  count = 40,
  opts?: { fractionalMtime?: boolean },
): {
  modules: OpenOptions["modules"];
  bumpSnapshot: () => void;
  prependNewBookmark: (title: string, url: string) => void;
  getSnapshotReadCount: () => number;
} {
  let version = 1;
  let syncedAt = 1_780_000_000_000;
  let extraTopItems: Array<{ id: string; title: string; url: string; dateAdded: number }> = [];
  let snapshotReadCount = 0;
  const snapshotPath = "/mock/injected/chrome_p_prof_scroll_test.json";
  const buildSnapshot = () => {
    const base = JSON.parse(buildManyBookmarksSnapshot(count, syncedAt));
    if (extraTopItems.length > 0) {
      base.bookmarks[0].children[0].children = [
        ...extraTopItems,
        ...base.bookmarks[0].children[0].children,
      ];
    }
    return JSON.stringify(base);
  };
  const files: Record<string, string> = {
    [snapshotPath]: buildSnapshot(),
  };

  return {
    modules: {
      process: {
        "default.dataDir": "/mock",
        "default.platform": "macos",
      },
      "fs/promises": {
        exists: (path: string) => path === "/mock/injected" || path in files,
        readdir: (path: string) =>
          path === "/mock/injected"
            ? Object.keys(files)
                .filter((f) => f.startsWith(path + "/"))
                .map((f) => f.slice(path.length + 1))
            : [],
        stat: (path: string) => ({
          mtimeMs:
            1_780_000_001_000 +
            version * 100 +
            (opts?.fractionalMtime ? 0.7891 : 0),
          size: files[path]?.length ?? 0,
        }),
        readFile: (path: string) => {
          if (path === snapshotPath) snapshotReadCount += 1;
          return files[path] ?? "{}";
        },
        mkdir: () => {},
        writeFile: (path: string, text: string) => {
          files[path] = text;
        },
      },
    },
    bumpSnapshot() {
      version += 1;
      syncedAt += 5_000;
      files[snapshotPath] = buildSnapshot();
    },
    prependNewBookmark(title: string, url: string) {
      version += 1;
      syncedAt += 5_000;
      extraTopItems = [
        {
          id: `bm-new-${version}`,
          title,
          url,
          dateAdded: 1_780_000_000_000 + version * 60_000,
        },
        ...extraTopItems,
      ];
      files[snapshotPath] = buildSnapshot();
    },
    getSnapshotReadCount() {
      return snapshotReadCount;
    },
  };
}

describe("Issue #52 & refresh stability: BookmarkList scroll, polling, and focus", () => {
  test("scrolling to top does not bounce back to previously selected row on refresh, while keyboard navigation still scrolls", async () => {
    const mock = mockManyBookmarks(40);
    const app = await open("./App.tsx", {
      width: 1200,
      height: 760,
      platform: "macos",
      locale: "zh-CN",
      modules: mock.modules,
    });

    await app.waitUntil(
      () => app.shows("id:bookmark-list") && app.texts().includes("Bookmark Item 01"),
      { timeout: 5000 },
    );

    // Scroll down and select a row well below the first viewport.
    await app.scroll("id:bookmark-list", 1400);
    await app.waitUntil(() => app.texts().includes("Bookmark Item 22"), { timeout: 3000 });
    await app.press("id:bookmark-list >> Bookmark Item 22");
    await app.waitUntil(
      () => app.shows("id:inspector-panel") && app.texts().includes("https://example.com/item-22"),
      { timeout: 3000 },
    );

    const isInListViewport = (itemTitle: string) => {
      const listBox = app.layout("id:bookmark-list");
      const rowBox = app.layout(`id:bookmark-list >> ${itemTitle}`);
      if (!listBox || !rowBox) return false;
      return rowBox.y >= listBox.y - 2 && rowBox.y + rowBox.height <= listBox.y + listBox.height + 2;
    };

    // Scroll back all the way to the top of the list.
    await app.scroll("id:bookmark-list", -2000);
    await app.waitUntil(() => isInListViewport("Bookmark Item 01"), { timeout: 3000 });
    expect(isInListViewport("Bookmark Item 01")).toBe(true);
    expect(isInListViewport("Bookmark Item 22")).toBe(false);

    // Trigger a library refresh with updated snapshot metadata (causes displayRows recomputation).
    mock.bumpSnapshot();
    await app.press("id:statusbar-sync-btn");
    await app.waitUntil(
      () => app.texts().some((text) => text.includes("已刷新书签库")),
      { timeout: 3000 },
    );

    // The list must remain at the top instead of bouncing back to Bookmark Item 22.
    expect(isInListViewport("Bookmark Item 01")).toBe(true);
    expect(isInListViewport("Bookmark Item 22")).toBe(false);

    // Explicit keyboard navigation must still scroll the newly selected item into view.
    await app.keyboard.press("ArrowDown");
    await app.waitUntil(() => isInListViewport("Bookmark Item 23"), { timeout: 3000 });
    expect(isInListViewport("Bookmark Item 23")).toBe(true);
  });

  test("fractional macOS APFS mtimeMs does not trigger spurious 2.5s refresh loops", async () => {
    const mock = mockManyBookmarks(40, { fractionalMtime: true });
    const app = await open("./App.tsx", {
      width: 1200,
      height: 760,
      platform: "macos",
      locale: "zh-CN",
      modules: mock.modules,
    });

    await app.waitUntil(
      () => app.shows("id:bookmark-list") && app.texts().includes("Bookmark Item 01"),
      { timeout: 5000 },
    );

    const readsAfterStartup = mock.getSnapshotReadCount();
    // Wait across a full 2.5s background poll interval with NO file changes
    await new Promise((resolve) => setTimeout(resolve, 3100));

    // Zero additional snapshot reads should have occurred despite fractional mtimeMs
    expect(mock.getSnapshotReadCount()).toBe(readsAfterStartup);
    expect(app.shows("id:toast-banner")).toBe(false);
  });

  test("selecting a lower row, scrolling to top, then receiving a new top item via background poll stays at top without snapping", async () => {
    const mock = mockManyBookmarks(40, { fractionalMtime: true });
    const app = await open("./App.tsx", {
      width: 1200,
      height: 760,
      platform: "macos",
      locale: "zh-CN",
      modules: mock.modules,
    });

    await app.waitUntil(
      () => app.shows("id:bookmark-list") && app.texts().includes("Bookmark Item 01"),
      { timeout: 5000 },
    );

    const isInListViewport = (itemTitle: string) => {
      const listBox = app.layout("id:bookmark-list");
      const rowBox = app.layout(`id:bookmark-list >> ${itemTitle}`);
      if (!listBox || !rowBox) return false;
      return rowBox.y >= listBox.y - 2 && rowBox.y + rowBox.height <= listBox.y + listBox.height + 2;
    };

    await app.scroll("id:bookmark-list", 1400);
    await app.waitUntil(() => isInListViewport("Bookmark Item 22"), { timeout: 3000 });
    await app.press("id:bookmark-list >> Bookmark Item 22");
    await app.scroll("id:bookmark-list", -2000);
    await app.waitUntil(() => isInListViewport("Bookmark Item 01"), { timeout: 3000 });

    mock.prependNewBookmark("Arrived While At Top", "https://example.com/arrived-top");
    await app.waitUntil(() => app.texts().includes("Arrived While At Top"), { timeout: 5000 });

    expect(isInListViewport("Arrived While At Top")).toBe(true);
    expect(isInListViewport("Bookmark Item 22")).toBe(false);
    expect(app.shows("id:toast-banner")).toBe(false);
  });

  test("background extension poll prepending a new top item keeps user at top AND preserves active Inspector edits", async () => {
    const mock = mockManyBookmarks(40, { fractionalMtime: true });
    const app = await open("./App.tsx", {
      width: 1200,
      height: 760,
      platform: "macos",
      locale: "zh-CN",
      modules: mock.modules,
    });

    await app.waitUntil(
      () => app.shows("id:bookmark-list") && app.texts().includes("Bookmark Item 01"),
      { timeout: 5000 },
    );

    // Without clicking a row first (_selectedId is null, Inspector shows default Bookmark Item 01),
    // start editing its title in Inspector.
    await app.press("id:inspector-title");
    await app.waitUntil(() => app.shows("id:inspector-title-input"), { timeout: 3000 });
    await app.type("id:inspector-title-input", " - Pinned Edit");

    // Background poll prepends a brand-new bookmark at index 0 while editing is in progress
    mock.prependNewBookmark("Fresh Top Bookmark", "https://example.com/fresh-top");
    await app.waitUntil(() => app.texts().includes("Fresh Top Bookmark"), { timeout: 5000 });

    // Editing input must remain open with our draft intact and must NOT be hijacked by Fresh Top Bookmark
    expect(app.shows("id:inspector-title-input")).toBe(true);
    expect(app.value("id:inspector-title-input")).toBe("Bookmark Item 01 - Pinned Edit");
    expect(app.texts()).toContain("https://example.com/item-01");
    expect(app.shows("id:toast-banner")).toBe(false);

    // Committing saves the custom title onto Bookmark Item 01 (not Fresh Top Bookmark)
    await app.press("id:inspector-title-save");
    await app.waitUntil(() => app.texts().includes("Bookmark Item 01 - Pinned Edit"), { timeout: 3000 });
    expect(app.texts()).toContain("Fresh Top Bookmark");
  });

  test("switching sort resets list scroll to top while background poll keeps mid-list scroll and SourcesPage alias editor alive", async () => {
    const mock = mockManyBookmarks(40, { fractionalMtime: true });
    const app = await open("./App.tsx", {
      width: 1200,
      height: 760,
      platform: "macos",
      locale: "zh-CN",
      modules: mock.modules,
    });

    await app.waitUntil(
      () => app.shows("id:bookmark-list") && app.texts().includes("Bookmark Item 01"),
      { timeout: 5000 },
    );

    const isInListViewport = (itemTitle: string) => {
      const listBox = app.layout("id:bookmark-list");
      const rowBox = app.layout(`id:bookmark-list >> ${itemTitle}`);
      if (!listBox || !rowBox) return false;
      return rowBox.y >= listBox.y - 2 && rowBox.y + rowBox.height <= listBox.y + listBox.height + 2;
    };

    // Scroll down to Bookmark Item 22
    await app.scroll("id:bookmark-list", 1400);
    await app.waitUntil(() => isInListViewport("Bookmark Item 22"), { timeout: 3000 });

    // Switching sort resets list to the top cleanly
    await app.press("id:sort-title");
    await app.waitUntil(() => isInListViewport("Bookmark Item 01"), { timeout: 3000 });
    expect(isInListViewport("Bookmark Item 01")).toBe(true);

    // Navigate to SourcesPage and open the alias editor while a background poll updates the source
    await app.press("id:nav-sources-page");
    await app.waitUntil(() => app.shows("id:sources-list-section"), { timeout: 3000 });
    await app.press("id:source-edit-alias-ext:chrome_p_prof_scroll_test");
    await app.waitUntil(() => app.shows("id:source-alias-input-ext:chrome_p_prof_scroll_test"), { timeout: 3000 });
    await app.type("id:source-alias-input-ext:chrome_p_prof_scroll_test", "Work Chrome");

    // Trigger real background snapshot update during active alias editing
    mock.prependNewBookmark("Background Alias Test", "https://example.com/bg-alias");
    await new Promise((resolve) => setTimeout(resolve, 3100));

    // Keyed <Each> preserves the mounted alias input and draft value
    expect(app.shows("id:source-alias-input-ext:chrome_p_prof_scroll_test")).toBe(true);
    expect(app.value("id:source-alias-input-ext:chrome_p_prof_scroll_test")).toBe("Work Chrome");
  });
});
