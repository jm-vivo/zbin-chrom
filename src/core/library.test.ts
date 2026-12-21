import { describe, expect, test } from "nsh/test";
import { exportBackupJson, parseBackupJson } from "./backup";
import { fnv1aHex } from "./hash";
import {
  buildHiddenLibrary,
  buildLibrary,
  findDuplicates,
  partitionLibrary,
} from "./library";
import { normalizeUrl } from "./normalize";
import { createIndex, search } from "./search";
import type { RawBookmark, Source, UserData } from "./types";

describe("library aggregation", () => {
  const raw: RawBookmark[] = [
    {
      sourceId: "chrome:Profile 1",
      guid: "g1",
      title: "Native Shell · Project structure",
      url: "https://nsh.dev/docs/project-structure/",
      folderPath: ["书签栏", "开发"],
      dateAdded: 2000,
      dateLastUsed: 5000,
    },
    {
      sourceId: "edge:Default",
      guid: "g2",
      title: "NSH 项目结构旧标题",
      url: "https://www.nsh.dev/docs/project-structure?utm_source=hn#top",
      folderPath: ["书签栏", "前端"],
      dateAdded: 1000,
      dateLastUsed: 8000,
    },
    {
      sourceId: "chrome:Default",
      guid: "g3",
      title: "GitHub",
      url: "https://github.com",
      folderPath: ["书签栏"],
      dateAdded: 3000,
    },
  ];

  test("merges duplicates by canonical URL with earliest dateAdded and latest dateLastUsed", () => {
    const items = buildLibrary(raw);
    expect(items).toHaveLength(2);

    const nshItem = items.find((i) => i.host === "nsh.dev");
    expect(nshItem).toBeDefined();
    expect(nshItem?.occurrences).toHaveLength(2);
    // Latest added non-empty title wins when user hasn't customized
    expect(nshItem?.title).toBe("Native Shell · Project structure");
    // Earliest dateAdded across occurrences
    expect(nshItem?.dateAdded).toBe(1000);
    // Latest dateLastUsed across occurrences
    expect(nshItem?.dateLastUsed).toBe(8000);

    const dups = findDuplicates(items);
    expect(dups).toHaveLength(1);
    expect(dups[0]?.id).toBe(nshItem?.id);
  });

  test("overlays local userData (custom title, tags, note, star, hidden)", () => {
    const nshId = fnv1aHex(
      normalizeUrl("https://nsh.dev/docs/project-structure/"),
    );
    const ghId = fnv1aHex(normalizeUrl("https://github.com"));
    const userData: UserData = {
      [nshId]: {
        title: "自定义标题 · NSH",
        tags: ["dev", "docs", "dev"],
        note: "桌面框架文档",
        starred: true,
      },
      [ghId]: {
        hidden: true,
      },
    };

    const items = buildLibrary(raw, userData);
    expect(items).toHaveLength(1);
    expect(items[0]?.title).toBe("自定义标题 · NSH");
    expect(items[0]?.tags).toEqual(["dev", "docs"]);
    expect(items[0]?.note).toBe("桌面框架文档");
    expect(items[0]?.starred).toBe(true);
  });

  test("Issue #35: partitions hidden cross-source bookmarks, preserves metadata across serialization/restart, and searches hidden items by title/URL/source", () => {
    const nshId = fnv1aHex(
      normalizeUrl("https://nsh.dev/docs/project-structure/"),
    );
    const sources: Source[] = [
      {
        id: "chrome:Profile 1",
        browser: "chrome",
        profileDir: "Profile 1",
        name: "工作",
        account: "zbin@company.dev",
        bookmarksPath: "/tmp/chrome-bookmarks",
        enabled: true,
      },
      {
        id: "edge:Default",
        browser: "edge",
        profileDir: "Default",
        name: "默认",
        account: "zbin@outlook.com",
        bookmarksPath: "/tmp/edge-bookmarks",
        enabled: true,
      },
      {
        id: "chrome:Default",
        browser: "chrome",
        profileDir: "Default",
        name: "个人",
        bookmarksPath: "/tmp/chrome-default-bookmarks",
        enabled: true,
      },
    ];

    const initialUserData: UserData = {
      [nshId]: {
        title: "自定义标题 · NSH",
        tags: ["dev", "docs"],
        note: "桌面框架官方文档",
        starred: true,
        hidden: true,
      },
    };

    // Simulate library.json + backup JSON round-trip across restart
    const reloadedUserData = JSON.parse(JSON.stringify(initialUserData)) as UserData;
    const backupRoundTrip = parseBackupJson(
      exportBackupJson({ userData: initialUserData }),
    ).userData;
    expect(backupRoundTrip[nshId]?.hidden).toBe(true);

    const { visible, hidden } = partitionLibrary(raw, reloadedUserData);
    expect(visible).toHaveLength(1);
    expect(visible[0]?.host).toBe("github.com");

    expect(hidden).toHaveLength(1);
    expect(buildHiddenLibrary(raw, reloadedUserData)).toHaveLength(1);
    const hiddenItem = hidden[0]!;
    expect(hiddenItem.id).toBe(nshId);
    expect(hiddenItem.hidden).toBe(true);
    expect(hiddenItem.occurrences).toHaveLength(2);
    expect(hiddenItem.title).toBe("自定义标题 · NSH");
    expect(hiddenItem.tags).toEqual(["dev", "docs"]);
    expect(hiddenItem.note).toBe("桌面框架官方文档");
    expect(hiddenItem.starred).toBe(true);

    // Search hidden items by title, full URL, and source
    const hiddenIndex = createIndex(hidden, sources);
    expect(search(hiddenIndex, "自定义标题")).toHaveLength(1);
    expect(search(hiddenIndex, "https://nsh.dev/docs/project-structure")).toHaveLength(1);
    expect(search(hiddenIndex, "in:edge")).toHaveLength(1);
    expect(search(hiddenIndex, "in:zbin@company.dev")).toHaveLength(1);

    // Restore item by clearing hidden flag while preserving all other metadata
    const { hidden: _removed, ...restMeta } = reloadedUserData[nshId]!;
    const afterRestoreData: UserData = {
      ...reloadedUserData,
      [nshId]: restMeta,
    };
    const afterPartition = partitionLibrary(raw, afterRestoreData);
    expect(afterPartition.hidden).toHaveLength(0);
    expect(afterPartition.visible).toHaveLength(2);
    const restored = afterPartition.visible.find((i) => i.id === nshId)!;
    expect(restored.hidden).toBeUndefined();
    expect(restored.title).toBe("自定义标题 · NSH");
    expect(restored.tags).toEqual(["dev", "docs"]);
    expect(restored.note).toBe("桌面框架官方文档");
    expect(restored.starred).toBe(true);
    expect(restored.occurrences).toHaveLength(2);
  });
});
