import { describe, expect, test } from "nsh/test";
import { buildLibrary } from "./library";
import {
  addItemToCollection,
  applyRulesToLibrary,
  createCollection,
  DEFAULT_AUTO_TAG_RULES,
  evaluateRules,
  removeItemFromCollection,
  type AutoTagRule,
} from "./rules";
import type { RawBookmark, Source, UserData } from "./types";

const SOURCES: Source[] = [
  {
    id: "chrome:Profile 1",
    browser: "chrome",
    profileDir: "Profile 1",
    name: "工作",
    bookmarksPath: "/tmp/chrome",
    enabled: true,
  },
  {
    id: "arc:Default",
    browser: "arc",
    profileDir: "Default",
    name: "设计",
    bookmarksPath: "/tmp/arc",
    enabled: true,
  },
];

describe("auto-tag rules", () => {
  test("DEFAULT_AUTO_TAG_RULES categorizes dev, docs, design, ai, and reading sites", () => {
    const raw: RawBookmark[] = [
      {
        sourceId: "chrome:Profile 1",
        guid: "1",
        title: "longbridge/nsh",
        url: "https://github.com/longbridge/nsh",
        folderPath: [],
        dateAdded: 1000,
      },
      {
        sourceId: "chrome:Profile 1",
        guid: "2",
        title: "Fetch API - MDN",
        url: "https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API",
        folderPath: [],
        dateAdded: 1000,
      },
      {
        sourceId: "arc:Default",
        guid: "3",
        title: "Design System",
        url: "https://www.figma.com/file/abc",
        folderPath: [],
        dateAdded: 1000,
      },
      {
        sourceId: "chrome:Profile 1",
        guid: "4",
        title: "Claude Docs",
        url: "https://docs.anthropic.com/en/docs/welcome",
        folderPath: [],
        dateAdded: 1000,
      },
      {
        sourceId: "chrome:Profile 1",
        guid: "5",
        title: "OpenAI API",
        url: "https://platform.openai.com/docs",
        folderPath: [],
        dateAdded: 1000,
      },
      {
        sourceId: "chrome:Profile 1",
        guid: "6",
        title: "Gemini API",
        url: "https://ai.google.dev/gemini-api/docs",
        folderPath: [],
        dateAdded: 1000,
      },
      {
        sourceId: "chrome:Profile 1",
        guid: "7",
        title: "微信读书",
        url: "https://weread.qq.com/web/reader/123",
        folderPath: [],
        dateAdded: 1000,
      },
      {
        sourceId: "chrome:Profile 1",
        guid: "8",
        title: "设计心理学",
        url: "https://book.douban.com/subject/1013208/",
        folderPath: [],
        dateAdded: 1000,
      },
    ];

    const items = buildLibrary(raw);
    const byHost = (host: string) => items.find((i) => i.host === host)!;

    expect(evaluateRules(byHost("github.com"), DEFAULT_AUTO_TAG_RULES)).toContain(
      "dev",
    );
    expect(
      evaluateRules(byHost("developer.mozilla.org"), DEFAULT_AUTO_TAG_RULES),
    ).toContain("docs");
    expect(evaluateRules(byHost("figma.com"), DEFAULT_AUTO_TAG_RULES)).toContain(
      "design",
    );
    expect(
      evaluateRules(byHost("docs.anthropic.com"), DEFAULT_AUTO_TAG_RULES),
    ).toContain("ai");
    expect(
      evaluateRules(byHost("platform.openai.com"), DEFAULT_AUTO_TAG_RULES),
    ).toContain("ai");
    expect(
      evaluateRules(byHost("ai.google.dev"), DEFAULT_AUTO_TAG_RULES),
    ).toContain("ai");
    expect(
      evaluateRules(byHost("weread.qq.com"), DEFAULT_AUTO_TAG_RULES),
    ).toContain("读书");
    expect(
      evaluateRules(byHost("book.douban.com"), DEFAULT_AUTO_TAG_RULES),
    ).toContain("读书");
  });

  test("evaluateRules combines host, pathIncludes, titleIncludes, sourceBrowser, and skips existing/disabled", () => {
    const items = buildLibrary([
      {
        sourceId: "arc:Default",
        guid: "1",
        title: "NSH API Reference",
        url: "https://docs.nsh.dev/api/window",
        folderPath: ["工作"],
        dateAdded: 2000,
      },
    ]);
    const item = items[0]!;
    item.tags = ["docs"];

    const rules: AutoTagRule[] = [
      {
        id: "r1",
        name: "Combined match",
        enabled: true,
        match: {
          host: "nsh.dev",
          pathIncludes: "/api/",
          titleIncludes: "reference",
          sourceBrowser: "arc",
        },
        addTags: ["docs", "api", "nsh"],
      },
      {
        id: "r2",
        name: "Disabled rule",
        enabled: false,
        match: { host: "nsh.dev" },
        addTags: ["should-not-add"],
      },
      {
        id: "r3",
        name: "Wrong browser",
        enabled: true,
        match: { host: "nsh.dev", sourceBrowser: "edge" },
        addTags: ["edge-only"],
      },
      {
        id: "r4",
        name: "Empty match ignored",
        enabled: true,
        match: {},
        addTags: ["catch-all"],
      },
    ];

    // Already has "docs", so only newly suggested tags are returned
    expect(evaluateRules(item, rules, SOURCES)).toEqual(["api", "nsh"]);
  });

  test("applyRulesToLibrary updates userData non-destructively and is idempotent", () => {
    const raw: RawBookmark[] = [
      {
        sourceId: "chrome:Profile 1",
        guid: "1",
        title: "NSH",
        url: "https://github.com/longbridge/nsh",
        folderPath: [],
        dateAdded: 1000,
      },
      {
        sourceId: "arc:Default",
        guid: "2",
        title: "Cyanotype Mockup",
        url: "https://figma.com/file/999",
        folderPath: [],
        dateAdded: 2000,
      },
    ];
    const items = buildLibrary(raw);
    const gh = items.find((i) => i.host === "github.com")!;

    const baseUserData: UserData = {
      [gh.id]: {
        tags: ["favorite"],
        note: "keep me",
        starred: true,
      },
    };

    const firstRun = applyRulesToLibrary(
      items,
      DEFAULT_AUTO_TAG_RULES,
      baseUserData,
      SOURCES,
    );
    expect(firstRun.taggedCount).toBe(2);
    expect(firstRun.tagsAdded).toBe(2);
    expect(firstRun.userData[gh.id]).toEqual({
      tags: ["favorite", "dev"],
      note: "keep me",
      starred: true,
    });
    // Base userData not mutated
    expect(baseUserData[gh.id]?.tags).toEqual(["favorite"]);

    // Second run with resulting userData adds nothing
    const secondRun = applyRulesToLibrary(
      items,
      DEFAULT_AUTO_TAG_RULES,
      firstRun.userData,
      SOURCES,
    );
    expect(secondRun.taggedCount).toBe(0);
    expect(secondRun.tagsAdded).toBe(0);
  });
});

describe("virtual collections helpers", () => {
  test("createCollection, addItemToCollection, and removeItemFromCollection are pure and deduplicated", () => {
    const root = createCollection("  设计灵感  ", {
      itemIds: ["id1", "id2", "id1"],
      createdAt: 1700000000000,
    });
    expect(root.name).toBe("设计灵感");
    expect(root.id.startsWith("col:")).toBe(true);
    expect(root.itemIds).toEqual(["id1", "id2"]);
    expect(root.parentId).toBeUndefined();

    const child = createCollection("蓝晒参考", {
      parentId: root.id,
      createdAt: 1700000005000,
    });
    expect(child.parentId).toBe(root.id);

    const added = addItemToCollection(child, "id3");
    expect(added.itemIds).toEqual(["id3"]);
    expect(child.itemIds).toEqual([]); // original unmutated

    const dupAdd = addItemToCollection(added, "id3");
    expect(dupAdd).toBe(added);

    const removed = removeItemFromCollection(added, "id3");
    expect(removed.itemIds).toEqual([]);
    expect(added.itemIds).toEqual(["id3"]);

    expect(() => createCollection("   ")).toThrow();
  });
});
