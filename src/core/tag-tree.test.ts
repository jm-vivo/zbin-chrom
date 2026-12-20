import { setLocale } from "nsh/i18n";
import { beforeEach, describe, expect, test } from "nsh/test";
import {
  buildTagTree,
  matchesTagGroup,
  matchesTagToneGroup,
  parseTagPath,
  renameTagGroupInUserData,
  renameTagInUserData,
} from "./tag-tree";
import type { LibraryItem, UserData } from "./types";

function makeItem(id: string, title: string, tags: string[]): LibraryItem {
  return {
    id,
    url: `https://example.com/${id}`,
    canonicalUrl: `https://example.com/${id}`,
    title,
    host: "example.com",
    occurrences: [],
    tags,
    starred: false,
    dateAdded: 1700000000000,
  };
}

beforeEach(() => setLocale("zh-CN"));

describe("parseTagPath", () => {
  test("parses 2-level, multi-level, and flat tags cleanly", () => {
    expect(parseTagPath("AI/智能体开发学习")).toEqual({
      raw: "AI/智能体开发学习",
      primary: "AI",
      primaryLower: "ai",
      secondary: "智能体开发学习",
      isHierarchical: true,
    });

    // Multi-level path collapses into 1st-level + remainder 2nd-level
    expect(parseTagPath("#开发 / 前端 / React")).toEqual({
      raw: "开发 / 前端 / React",
      primary: "开发",
      primaryLower: "开发",
      secondary: "前端/React",
      isHierarchical: true,
    });

    expect(parseTagPath("macOS")).toEqual({
      raw: "macOS",
      primary: "macOS",
      primaryLower: "macos",
      secondary: null,
      isHierarchical: false,
    });
  });
});

describe("buildTagTree", () => {
  const sampleItems: LibraryItem[] = [
    makeItem("1", "Agent Course", ["AI/智能体开发学习", "AI/应用构建", "ChatGPT"]),
    makeItem("2", "AI Studio", ["AI/应用构建", "AI"]),
    makeItem("3", "Claude Docs", ["AI/提示词资源", "Claude"]),
    makeItem("4", "UI Pro", ["设计/界面设计参考", "提示词"]),
    makeItem("5", "Old Wiki", ["待清理/失效链接"]),
    makeItem("6", "React Docs", ["开发/前端框架", "dev"]),
    makeItem("7", "Rust Book", ["开发/底层语言", "读书"]),
    makeItem("8", "Untagged", []),
  ];

  test("groups 1st/2nd-level tags, deduplicates bookmark counts, merges direct primary tags, and pins cleanup last", () => {
    const tree = buildTagTree(sampleItems, "count");

    expect(tree.taggedBookmarkCount).toBe(7);
    expect(tree.totalTags).toBe(13);

    // Explicit categories: AI (3 unique items, not 4!), 开发 (2), 设计 (1), 待清理 (1, pinned last)
    expect(tree.categories.map((c) => c.label)).toEqual([
      "AI",
      "开发",
      "设计",
      "待清理",
    ]);

    const aiGroup = tree.categories[0]!;
    expect(aiGroup.bookmarkCount).toBe(3);
    expect(aiGroup.tagCount).toBe(4);
    expect(aiGroup.children.map((c) => [c.fullTag, c.label, c.count, c.isDirect])).toEqual([
      ["AI/应用构建", "应用构建", 2, false],
      ["AI", "AI（直接标签）", 1, true],
      ["AI/提示词资源", "提示词资源", 1, false],
      ["AI/智能体开发学习", "智能体开发学习", 1, false],
    ]);

    // Standalone flat tags (excluding `AI` which merged into category `AI`) are grouped cleanly by domain
    const flatTags = tree.domainGroups.flatMap((g) => g.children.map((c) => c.fullTag));
    expect(flatTags).not.toContain("AI");
    expect(flatTags).toContain("ChatGPT");
    expect(flatTags).toContain("Claude");
    expect(flatTags).toContain("dev");
    expect(flatTags).toContain("读书");
  });

  test("supports stable name sorting using pinyin / alphabetical order while keeping cleanup last", () => {
    const tree = buildTagTree(sampleItems, "name");
    // Pinyin: AI -> 开发(kf) -> 设计(sj) -> 待清理(pinned last)
    expect(tree.categories.map((c) => c.label)).toEqual([
      "AI",
      "开发",
      "设计",
      "待清理",
    ]);
    // Inside AI: direct tag first, then 提示词资源(tsczy), 应用构建(yygj), 智能体开发学习(zntkfxx)
    expect(tree.categories[0]!.children.map((c) => c.label)).toEqual([
      "AI（直接标签）",
      "提示词资源",
      "应用构建",
      "智能体开发学习",
    ]);
  });

  test("matchesTagGroup and matchesTagToneGroup match exact counts reported by the tree", () => {
    const tree = buildTagTree(sampleItems, "count");
    const aiMatched = sampleItems.filter((item) => matchesTagGroup(item.tags, "AI"));
    expect(aiMatched.length).toBe(tree.categories[0]!.bookmarkCount);

    const aiFlatGroup = tree.domainGroups.find((g) => g.tone === "ai")!;
    const aiFlatMatched = sampleItems.filter((item) =>
      matchesTagToneGroup(item.tags, "ai", tree.explicitPrimaryKeys),
    );
    expect(aiFlatMatched.length).toBe(aiFlatGroup.bookmarkCount);
  });
});

describe("renameTagInUserData & renameTagGroupInUserData", () => {
  test("moves a flat tag into a 2-level directory and merges duplicates cleanly", () => {
    const items = [
      makeItem("1", "Prompt Hub", ["提示词", "AI/提示词资源"]),
      makeItem("2", "Prompt Guide", ["提示词"]),
    ];
    const userData: UserData = {
      "1": { tags: ["提示词", "AI/提示词资源"], note: "keep note" },
      "2": { tags: ["提示词"], starred: true },
    };

    const res = renameTagInUserData(items, userData, "提示词", "AI/提示词资源");
    expect(res.touched).toBe(2);
    expect(res.merged).toBe(true);
    expect(res.nextUserData["1"]!.tags).toEqual(["AI/提示词资源"]);
    expect(res.nextUserData["1"]!.note).toBe("keep note");
    expect(res.nextUserData["2"]!.tags).toEqual(["AI/提示词资源"]);
    expect(res.nextUserData["2"]!.starred).toBe(true);
  });

  test("renames an entire 1st-level directory across direct and child tags", () => {
    const items = [
      makeItem("1", "A", ["AI", "AI/Agent"]),
      makeItem("2", "B", ["AI/工具", "设计/灵感"]),
    ];
    const userData: UserData = {
      "1": { tags: ["AI", "AI/Agent"] },
      "2": { tags: ["AI/工具", "设计/灵感"] },
    };

    const res = renameTagGroupInUserData(items, userData, "AI", "大模型");
    expect(res.touched).toBe(2);
    expect(res.nextUserData["1"]!.tags).toEqual(["大模型", "大模型/Agent"]);
    expect(res.nextUserData["2"]!.tags).toEqual(["大模型/工具", "设计/灵感"]);
  });
});
