import { describe, expect, test } from "nsh/test";
import { diffSourceBookmarks, pruneSnapshots } from "./sync-diff";
import type { RawBookmark } from "./types";

describe("diffSourceBookmarks", () => {
  const prev: RawBookmark[] = [
    {
      sourceId: "chrome:Profile 1",
      guid: "g1",
      title: "Unchanged",
      url: "https://example.com/same",
      folderPath: ["书签栏"],
      dateAdded: 1000,
    },
    {
      sourceId: "chrome:Profile 1",
      guid: "g2",
      title: "Old Title",
      url: "https://www.nsh.dev/docs/?utm_source=x",
      folderPath: ["书签栏", "旧目录"],
      dateAdded: 2000,
    },
    {
      sourceId: "chrome:Profile 1",
      guid: "g3",
      title: "Will Be Removed",
      url: "https://removed.example.com/",
      folderPath: ["书签栏"],
      dateAdded: 3000,
    },
    {
      sourceId: "edge:Default",
      guid: "g1",
      title: "Same GUID in Another Source",
      url: "https://edge-only.example.com",
      folderPath: ["Favorites"],
      dateAdded: 4000,
    },
  ];

  const next: RawBookmark[] = [
    {
      sourceId: "chrome:Profile 1",
      guid: "g1",
      title: "Unchanged",
      url: "https://example.com/same",
      folderPath: ["书签栏"],
      dateAdded: 1000,
    },
    {
      sourceId: "chrome:Profile 1",
      guid: "g2",
      title: "New Title",
      url: "https://nsh.dev/guide#top",
      folderPath: ["书签栏", "新目录"],
      dateAdded: 2000,
    },
    {
      sourceId: "chrome:Profile 1",
      guid: "g4",
      title: "Brand New",
      url: "https://github.com/longbridge/nsh/",
      folderPath: ["书签栏", "开发"],
      dateAdded: 5000,
    },
    {
      sourceId: "edge:Default",
      guid: "g1",
      title: "Same GUID in Another Source",
      url: "https://edge-only.example.com",
      folderPath: ["Favorites"],
      dateAdded: 4000,
    },
  ];

  test("computes added, removed, updated, unchangedCount, and affectedCanonicalUrls by sourceId+guid", () => {
    const diff = diffSourceBookmarks(prev, next);

    expect(diff.unchangedCount).toBe(2);
    expect(diff.added.map((b) => b.guid)).toEqual(["g4"]);
    expect(diff.removed.map((b) => b.guid)).toEqual(["g3"]);
    expect(diff.updated).toHaveLength(1);
    expect(diff.updated[0]?.before.title).toBe("Old Title");
    expect(diff.updated[0]?.after.title).toBe("New Title");

    // Includes added, removed, and BOTH before & after canonical URLs for updated bookmark
    expect(diff.affectedCanonicalUrls).toContain("https://nsh.dev/docs");
    expect(diff.affectedCanonicalUrls).toContain("https://nsh.dev/guide");
    expect(diff.affectedCanonicalUrls).toContain("https://github.com/longbridge/nsh");
    expect(diff.affectedCanonicalUrls).toContain("https://removed.example.com");
    expect(diff.affectedCanonicalUrls).not.toContain("https://example.com/same");
  });

  test("detects folderPath and dateLastUsed updates", () => {
    const a: RawBookmark = {
      sourceId: "chrome:Default",
      guid: "x",
      title: "Docs",
      url: "https://nsh.dev",
      folderPath: ["A"],
      dateAdded: 1000,
    };
    const moved: RawBookmark = { ...a, folderPath: ["A", "B"] };
    const visited: RawBookmark = { ...a, dateLastUsed: 9000 };

    expect(diffSourceBookmarks([a], [moved]).updated).toHaveLength(1);
    expect(diffSourceBookmarks([a], [visited]).updated).toHaveLength(1);
    expect(diffSourceBookmarks([a], [{ ...a }]).unchangedCount).toBe(1);
  });
});

describe("pruneSnapshots", () => {
  test("keeps newest maxKeep snapshots without mutating input", () => {
    const snapshots = [
      { id: "s2", createdAt: 200 },
      { id: "s4", createdAt: 400 },
      { id: "s1", createdAt: 100 },
      { id: "s3", createdAt: 300 },
    ];

    const kept = pruneSnapshots(snapshots, 2);
    expect(kept.map((s) => s.id)).toEqual(["s4", "s3"]);
    // Original order preserved
    expect(snapshots.map((s) => s.id)).toEqual(["s2", "s4", "s1", "s3"]);

    expect(pruneSnapshots(snapshots, 0)).toEqual([]);
    expect(pruneSnapshots(snapshots, -3)).toEqual([]);
    expect(pruneSnapshots(snapshots, 10).map((s) => s.id)).toEqual([
      "s4",
      "s3",
      "s2",
      "s1",
    ]);
  });
});
