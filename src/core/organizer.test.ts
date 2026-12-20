import { setLocale } from "nsh/i18n";
import { beforeEach, describe, expect, test } from "nsh/test";
import { buildLibrary } from "./library";
import {
  analyzeOrganizePlan,
  applyOrganizePlan,
  classifyStaleItem,
  cleanBookmarkTitle,
  revertOrganizePlan,
} from "./organizer";
import type { HealthState, RawBookmark, Source, UserData } from "./types";

const SOURCES: Source[] = [
  {
    id: "chrome:Profile 1",
    browser: "chrome",
    profileDir: "Profile 1",
    name: "工作",
    account: "work@company.dev",
    bookmarksPath: "/tmp/chrome-work",
    enabled: true,
  },
  {
    id: "edge:Default",
    browser: "edge",
    profileDir: "Default",
    name: "个人",
    account: "me@gmail.com",
    bookmarksPath: "/tmp/edge-home",
    enabled: true,
  },
];

beforeEach(() => setLocale("zh-CN"));

describe("cleanBookmarkTitle", () => {
  test("strips unread counts, browser/copy suffixes, and humanizes raw URL titles", () => {
    expect(
      cleanBookmarkTitle(
        "(12) 飞书项目看板 - Google Chrome",
        "feishu.cn",
        "https://feishu.cn/board/1",
      )?.cleaned,
    ).toBe("飞书项目看板");

    expect(
      cleanBookmarkTitle(
        "TypeScript 手册 (副本)",
        "typescriptlang.org",
        "https://typescriptlang.org/docs",
      )?.cleaned,
    ).toBe("TypeScript 手册");

    expect(
      cleanBookmarkTitle(
        "https://nsh.dev/docs/project-structure/",
        "nsh.dev",
        "https://nsh.dev/docs/project-structure",
      )?.cleaned,
    ).toBe("nsh.dev · docs / project structure");

    expect(
      cleanBookmarkTitle("Native Shell 文档", "nsh.dev", "https://nsh.dev"),
    ).toBeNull();
  });
});

describe("classifyStaleItem", () => {
  test("detects dead links, localhost, chrome://, and transient search pages", () => {
    const raw: RawBookmark[] = [
      {
        sourceId: "chrome:Profile 1",
        guid: "s1",
        title: "Local Dev",
        url: "http://localhost:3000/dashboard",
        folderPath: [],
        dateAdded: 1000,
      },
      {
        sourceId: "chrome:Profile 1",
        guid: "s2",
        title: "Google Search",
        url: "https://www.google.com/search?q=nsh+framework",
        folderPath: [],
        dateAdded: 1000,
      },
      {
        sourceId: "chrome:Profile 1",
        guid: "s3",
        title: "Old Dead Link",
        url: "https://old-dead.example.com/404",
        folderPath: [],
        dateAdded: 1000,
      },
      {
        sourceId: "chrome:Profile 1",
        guid: "s4",
        title: "Healthy Site",
        url: "https://github.com/jm-vivo/zbin-chrom",
        folderPath: [],
        dateAdded: 1000,
      },
    ];
    const health: Record<string, HealthState> = {
      "https://old-dead.example.com/404": "dead",
    };
    const items = buildLibrary(raw, {}, undefined, health);
    const byUrl = (u: string) => items.find((i) => i.url === u)!;

    expect(classifyStaleItem(byUrl("http://localhost:3000/dashboard"))).toBe(
      "本地开发临时地址",
    );
    expect(
      classifyStaleItem(byUrl("https://www.google.com/search?q=nsh+framework")),
    ).toBe("搜索结果临时页");
    expect(
      classifyStaleItem(byUrl("https://old-dead.example.com/404")),
    ).toBe("已标记失效链接");
    expect(
      classifyStaleItem(byUrl("https://github.com/jm-vivo/zbin-chrom")),
    ).toBeNull();
  });
});

describe("analyzeOrganizePlan, applyOrganizePlan, and revertOrganizePlan", () => {
  const sampleRaw: RawBookmark[] = [
    // Duplicate across Chrome & Edge with noisy title + utm params
    {
      sourceId: "chrome:Profile 1",
      guid: "d1",
      title: "Native Shell · Project structure",
      url: "https://nsh.dev/docs/project-structure/",
      folderPath: ["书签栏", "前端框架"],
      dateAdded: 2000,
    },
    {
      sourceId: "edge:Default",
      guid: "d2",
      title: "(3) Native Shell · Project structure - Google Chrome",
      url: "https://www.nsh.dev/docs/project-structure?utm_source=twitter",
      folderPath: ["收藏夹栏"],
      dateAdded: 1000,
    },
    // Noisy title + auto-tag via site rule (ChatGPT -> ai)
    {
      sourceId: "chrome:Profile 1",
      guid: "c1",
      title: "(5) ChatGPT 工作流 - 副本",
      url: "https://chatgpt.com/c/abc",
      folderPath: ["书签栏"],
      dateAdded: 3000,
    },
    // Unknown domain but semantic folder path ("设计灵感" -> design)
    {
      sourceId: "edge:Default",
      guid: "f1",
      title: "蓝晒版画精选",
      url: "https://archive.example.org/prints",
      folderPath: ["收藏夹栏", "设计灵感"],
      dateAdded: 4000,
    },
    // Localhost temp link
    {
      sourceId: "chrome:Profile 1",
      guid: "t1",
      title: "Preview",
      url: "http://localhost:5173/",
      folderPath: ["书签栏"],
      dateAdded: 5000,
    },
  ];

  test("builds comprehensive plan, raises health score, is idempotent, and reverts cleanly", () => {
    const initialUserData: UserData = {};
    const items = buildLibrary(sampleRaw, initialUserData);
    const plan = analyzeOrganizePlan(items, SOURCES, initialUserData);

    expect(plan.summary.duplicateMergeCount).toBe(1);
    expect(plan.summary.titleCleanCount).toBe(1);
    expect(plan.summary.autoTagCount).toBeGreaterThanOrEqual(3);
    expect(plan.summary.staleCount).toBe(1);
    expect(plan.summary.healthAfter).toBeGreaterThan(plan.summary.healthBefore);

    // Apply plan
    const appliedUserData = applyOrganizePlan(initialUserData, plan);
    const afterItems = buildLibrary(sampleRaw, appliedUserData);

    const chatItem = afterItems.find((i) => i.host === "chatgpt.com")!;
    expect(chatItem.title).toBe("ChatGPT 工作流");
    expect(chatItem.tags).toContain("ai");

    const archiveItem = afterItems.find((i) => i.host === "archive.example.org")!;
    expect(archiveItem.tags).toContain("design");

    const localItem = afterItems.find((i) => i.host === "localhost")!;
    expect(localItem.tags).toContain("待清理");

    // Second pass is 100% idempotent (0 changes)
    const secondPlan = analyzeOrganizePlan(afterItems, SOURCES, appliedUserData);
    expect(secondPlan.summary.totalAffectedItems).toBe(0);
    expect(secondPlan.summary.duplicateMergeCount).toBe(0);
    expect(secondPlan.summary.titleCleanCount).toBe(0);
    expect(secondPlan.summary.autoTagCount).toBe(0);
    expect(secondPlan.summary.staleCount).toBe(0);

    // Revert restores UserData back to exact initial empty object
    const reverted = revertOrganizePlan(appliedUserData, plan);
    expect(reverted).toEqual(initialUserData);
  });

  test("supports staleAction = 'hide' and preserves existing user notes/stars on revert", () => {
    const items0 = buildLibrary(sampleRaw);
    const chatId = items0.find((i) => i.host === "chatgpt.com")!.id;
    const baseData: UserData = {
      [chatId]: { starred: true, note: "important prompt", tags: ["vip"] },
    };
    const items = buildLibrary(sampleRaw, baseData);

    const plan = analyzeOrganizePlan(items, SOURCES, baseData, {
      staleAction: "hide",
    });
    const nextData = applyOrganizePlan(baseData, plan);
    const afterItems = buildLibrary(sampleRaw, nextData);

    // Localhost hidden from library
    expect(afterItems.some((i) => i.host === "localhost")).toBe(false);
    // Existing star, note, and tags preserved
    const chatAfter = afterItems.find((i) => i.id === chatId)!;
    expect(chatAfter.starred).toBe(true);
    expect(chatAfter.note).toBe("important prompt");
    expect(chatAfter.tags).toContain("vip");
    expect(chatAfter.tags).toContain("ai");

    // Revert brings localhost back and restores exact previous userData
    const reverted = revertOrganizePlan(nextData, plan);
    expect(reverted).toEqual(baseData);
  });
});
