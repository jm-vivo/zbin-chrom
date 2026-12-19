import { describe, expect, test } from "nsh/test";
import {
  analyzeDuplicates,
  applyMergePlan,
  buildMergePlan,
  revertMergePlan,
} from "./dedupe";
import { buildLibrary } from "./library";
import type { RawBookmark, UserData } from "./types";

describe("analyzeDuplicates", () => {
  test("detects all diff reasons and excludes non-duplicate items", () => {
    const raw: RawBookmark[] = [
      {
        sourceId: "chrome:Profile 1",
        guid: "g1",
        title: "Native Shell Docs",
        url: "https://nsh.dev/docs/?b=2&a=1",
        folderPath: ["书签栏", "开发"],
        dateAdded: 2000,
      },
      {
        sourceId: "edge:Default",
        guid: "g2",
        title: "NSH 旧标题",
        url: "https://www.nsh.dev/docs?a=1&b=2&utm_source=hn#intro",
        folderPath: ["书签栏", "前端"],
        dateAdded: 1000,
      },
      {
        sourceId: "chrome:Default",
        guid: "g3",
        title: "Unique Bookmark",
        url: "https://unique.example.com",
        folderPath: ["书签栏"],
        dateAdded: 3000,
      },
    ];

    const items = buildLibrary(raw);
    const groups = analyzeDuplicates(items);

    expect(groups).toHaveLength(1);
    const group = groups[0]!;
    expect(group.host).toBe("nsh.dev");
    expect(group.canonicalUrl).toBe("https://nsh.dev/docs?a=1&b=2");
    expect(group.recommendedTitle).toBe("Native Shell Docs");
    expect(group.variants).toHaveLength(2);

    const v1 = group.variants.find((v) => v.guid === "g1")!;
    expect(v1.diffReasons).toContain("trailing-slash");
    expect(v1.diffReasons).toContain("query-order");
    expect(v1.diffReasons).toContain("cross-source");
    expect(v1.diffReasons).not.toContain("title-diff");

    const v2 = group.variants.find((v) => v.guid === "g2")!;
    expect(v2.diffReasons).toContain("www");
    expect(v2.diffReasons).toContain("tracking");
    expect(v2.diffReasons).toContain("fragment");
    expect(v2.diffReasons).toContain("title-diff");
    expect(v2.diffReasons).toContain("cross-source");
  });

  test("smart recommendedTitle prefers clean descriptive title over raw URLs and noisy suffixes", () => {
    const raw: RawBookmark[] = [
      // Group 1: newer raw URL vs older descriptive title
      {
        sourceId: "chrome:Default",
        guid: "u1",
        title: "React Official Documentation",
        url: "https://react.dev/learn",
        folderPath: ["前端"],
        dateAdded: 1000,
      },
      {
        sourceId: "edge:Default",
        guid: "u2",
        title: "https://react.dev/learn",
        url: "https://www.react.dev/learn/",
        folderPath: ["未整理"],
        dateAdded: 5000,
      },
      // Group 2: noisy browser/copy suffix vs clean title
      {
        sourceId: "chrome:Default",
        guid: "n1",
        title: "GitHub · longbridge/nsh",
        url: "https://github.com/longbridge/nsh",
        folderPath: ["开发"],
        dateAdded: 1000,
      },
      {
        sourceId: "edge:Default",
        guid: "n2",
        title: "GitHub · longbridge/nsh - Google Chrome",
        url: "https://github.com/longbridge/nsh/",
        folderPath: ["收藏夹"],
        dateAdded: 4000,
      },
      // Group 3: all variants have unread prefix -> cleaned title recommended
      {
        sourceId: "chrome:Default",
        guid: "c1",
        title: "(3) Linear Inbox",
        url: "https://linear.app/inbox",
        folderPath: ["工作"],
        dateAdded: 1000,
      },
      {
        sourceId: "brave:Default",
        guid: "c2",
        title: "(12) Linear Inbox",
        url: "https://linear.app/inbox/",
        folderPath: ["工作"],
        dateAdded: 2000,
      },
    ];

    const groups = analyzeDuplicates(buildLibrary(raw));
    const reactGroup = groups.find((g) => g.host === "react.dev");
    const ghGroup = groups.find((g) => g.host === "github.com");
    const linearGroup = groups.find((g) => g.host === "linear.app");

    expect(reactGroup?.recommendedTitle).toBe("React Official Documentation");
    expect(ghGroup?.recommendedTitle).toBe("GitHub · longbridge/nsh");
    expect(linearGroup?.recommendedTitle).toBe("Linear Inbox");
  });
});

describe("buildMergePlan, applyMergePlan, and revertMergePlan", () => {
  test("produces non-destructive UserData patches with choices and clean undo support", () => {
    const raw: RawBookmark[] = [
      {
        sourceId: "chrome:Profile 1",
        guid: "a1",
        title: "MDN Web Docs",
        url: "https://developer.mozilla.org/en-US/",
        folderPath: ["开发"],
        dateAdded: 2000,
      },
      {
        sourceId: "edge:Default",
        guid: "a2",
        title: "MDN",
        url: "https://developer.mozilla.org/en-US",
        folderPath: ["文档"],
        dateAdded: 1000,
      },
      {
        sourceId: "brave:Default",
        guid: "a3",
        title: "MDN Docs (1)",
        url: "https://developer.mozilla.org/en-US#top",
        folderPath: ["其他"],
        dateAdded: 1500,
      },
      {
        sourceId: "chrome:Profile 1",
        guid: "b1",
        title: "Figma Workspace",
        url: "https://figma.com/files",
        folderPath: ["设计"],
        dateAdded: 2000,
      },
      {
        sourceId: "arc:Default",
        guid: "b2",
        title: "Figma",
        url: "https://www.figma.com/files/",
        folderPath: ["设计"],
        dateAdded: 1000,
      },
    ];

    const items = buildLibrary(raw);
    const groups = analyzeDuplicates(items);
    const mdnGroup = groups.find((g) => g.host === "developer.mozilla.org")!;
    const figmaGroup = groups.find((g) => g.host === "figma.com")!;

    const currentUserData: UserData = {
      [mdnGroup.itemId]: {
        tags: ["docs"],
        starred: true,
        title: "我的旧 MDN 标题",
      },
    };

    const plan = buildMergePlan(
      groups,
      { [figmaGroup.itemId]: "Figma · 设计协作" },
      currentUserData,
    );

    expect(plan.mergedCount).toBe(2);
    // 3 variants -> 2 redundant; 2 variants -> 1 redundant => 3 total
    expect(plan.redundantOccurrences).toBe(3);

    expect(plan.userDataPatch[mdnGroup.itemId]).toEqual({
      tags: ["docs"],
      starred: true,
      title: "MDN Web Docs",
    });
    expect(plan.userDataPatch[figmaGroup.itemId]).toEqual({
      title: "Figma · 设计协作",
    });

    const applied = applyMergePlan(currentUserData, plan);
    expect(applied[mdnGroup.itemId]?.title).toBe("MDN Web Docs");
    expect(applied[mdnGroup.itemId]?.tags).toEqual(["docs"]);
    expect(applied[figmaGroup.itemId]?.title).toBe("Figma · 设计协作");

    // Rebuilding library with applied UserData reflects merged titles
    const rebuilt = buildLibrary(raw, applied);
    expect(rebuilt.find((i) => i.id === figmaGroup.itemId)?.title).toBe(
      "Figma · 设计协作",
    );

    // Reverting restores exact prior state
    const reverted = revertMergePlan(applied, plan);
    expect(reverted).toEqual(currentUserData);
  });
});
