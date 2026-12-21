import { describe, expect, test } from "nsh/test";
import {
  applyAiOrganizePlan,
  buildAiOrganizePlan,
  buildAiOrganizePrompt,
  buildCompactPromptUnits,
  expandUnitSuggestions,
  filterAiPlanItems,
  filterAiPlanItemsIndexed,
  isSiteMetaDead,
  parseAiOrganizeResponse,
  removeItemsFromAiPlan,
  revertAiOrganizePlan,
  selectAiOrganizePlan,
  type SiteMeta,
} from "./ai-organize";
import { buildLibrary } from "./library";
import type { RawBookmark, UserData } from "./types";

const RAW_BOOKMARKS: RawBookmark[] = [
  {
    sourceId: "chrome:Profile 1",
    guid: "b1",
    title: "(5) nsh - GitHub",
    url: "https://github.com/longbridge/nsh",
    folderPath: ["书签栏", "开发"],
    dateAdded: 1797600000000,
  },
  {
    sourceId: "chrome:Profile 1",
    guid: "b2",
    title: "Figma",
    url: "https://www.figma.com/",
    folderPath: ["书签栏"],
    dateAdded: 1797601000000,
  },
  {
    sourceId: "edge:Default",
    guid: "b3",
    title: "旧接口文档",
    url: "https://dead-api.example.com/v1",
    folderPath: ["其他书签"],
    dateAdded: 1797500000000,
  },
];

describe("ai-organize", () => {
  test("buildAiOrganizePrompt embeds user NL instruction and real fetched website metadata", () => {
    const items = buildLibrary(RAW_BOOKMARKS);
    const nsh = items.find((i) => i.url.includes("longbridge/nsh"))!;
    const siteMeta: Record<string, SiteMeta> = {
      [nsh.canonicalUrl]: {
        url: nsh.url,
        canonicalUrl: nsh.canonicalUrl,
        status: 200,
        ok: true,
        siteTitle: "longbridge/nsh: Rust-first native UI framework",
        description: "Build one app in TSX for macOS, iOS, Android, Windows and Linux.",
        h1: "Native Shell",
        fetchedAt: 1797673200000,
      },
    };

    const prompt = buildAiOrganizePrompt(
      [nsh],
      siteMeta,
      "按技术栈细分二级分类，并生成一句话中文用途说明",
    );

    expect(prompt).toContain("按技术栈细分二级分类，并生成一句话中文用途说明");
    expect(prompt).toContain(nsh.id);
    expect(prompt).toContain("Build one app in TSX");
  });

  test("keeps a distinct Chinese title per page on the same host and accepts older four-column output", () => {
    const raw: RawBookmark[] = [
      ...Array.from({ length: 5 }, (_, idx) => ({
        sourceId: "chrome:Profile 1",
        guid: `f${idx}`,
        title: `Figma Page ${idx + 1}`,
        url: `https://www.figma.com/file/proj-${idx + 1}`,
        folderPath: ["设计"],
        dateAdded: 1797600000000 + idx,
      })),
      {
        sourceId: "chrome:Profile 1",
        guid: "gh1",
        title: "longbridge/nsh",
        url: "https://github.com/longbridge/nsh",
        folderPath: ["开发"],
        dateAdded: 1797600010000,
      },
    ];
    const items = buildLibrary(raw);
    const units = buildCompactPromptUnits(items, {});

    expect(units).toHaveLength(6);
    const gh = units.find(u => u.line.includes("github.com"))!;
    const figma = units.filter(u => u.line.includes("figma.com"));
    const pipeOutput = [
      ...figma.map((u, i) => `${u.unitId}|设计/UI协作|Figma,原型设计|Figma 界面设计第${i + 1}版|在线多人协作`),
      `${gh.unitId}|开发/跨端框架|Rust,NativeShell|Rust驱动跨平台原生UI框架`,
    ].join("\n");

    const parsed = parseAiOrganizeResponse(
      pipeOutput,
      new Set(units.map((u) => u.unitId)),
    );
    const expanded = expandUnitSuggestions(parsed, units);

    expect(expanded).toHaveLength(6);
    expect(new Set(expanded.map(i => i.cleanTitle)).size).toBe(6);
    expect(expanded[0].summary).toBe("在线多人协作");
    expect(expanded.find(e => e.id === gh.itemId)?.cleanTitle).toBe("Rust驱动跨平台原生UI框架");
    expect(expanded.filter((e) => e.category === "设计/UI协作")).toHaveLength(5);
    expect(expanded.find((e) => e.id === gh.unitId)?.category).toBe(
      "开发/跨端框架",
    );
  });

  test("accepts a Chinese title without a summary, rejects untitled rows and falls back to a Chinese summary", () => {
    const parsed = parseAiOrganizeResponse([
      "a|开发/文档|文档|接口调用指南|",
      "b|开发/文档|文档|English only|English summary",
      "c|开发/文档|文档|https://example.org/示例|如何部署网站。",
    ].join("\n"));
    expect(parsed.map(row => [row.id, row.cleanTitle, row.summary])).toEqual([
      ["a", "接口调用指南", ""], ["c", "如何部署网站", "如何部署网站。"],
    ]);
  });

  test("parseAiOrganizeResponse handles raw JSON, markdown fences, and Gemini CLI envelope", () => {
    const allowed = new Set(["id1", "id2"]);

    // 1. Raw JSON with category separator normalization + unknown id filtering
    const raw = JSON.stringify({
      items: [
        {
          id: "id1",
          category: "开发 > 跨端框架",
          tags: ["#Rust", "开发/跨端框架", "TSX"],
          cleanTitle: "Native Shell 跨端原生框架",
          summary: "基于 Rust 的跨平台原生 UI 框架，支持用 TSX 编写桌面与移动应用。",
        },
        {
          id: "hallucinated-id",
          category: "其他",
          tags: [],
          cleanTitle: "Fake",
          summary: "Should be ignored",
        },
      ],
    });
    const parsed1 = parseAiOrganizeResponse(raw, allowed);
    expect(parsed1).toHaveLength(1);
    expect(parsed1[0]).toEqual({
      id: "id1",
      category: "开发/跨端框架",
      tags: ["开发/跨端框架", "Rust", "TSX"],
      cleanTitle: "Native Shell 跨端原生框架",
      summary: "基于 Rust 的跨平台原生 UI 框架，支持用 TSX 编写桌面与移动应用。",
    });

    // 2. Gemini CLI JSON envelope wrapping a fenced markdown JSON response
    const geminiEnvelope = JSON.stringify({
      session_id: "s-123",
      response:
        '```json\n{"items":[{"id":"id2","category":"设计/UI协作","tags":["原型设计","设计系统"],"cleanTitle":"Figma 在线界面设计","summary":"主流多人实时协作 UI 与原型设计平台。"}]}\n```',
    });
    const parsed2 = parseAiOrganizeResponse(geminiEnvelope, allowed);
    expect(parsed2).toHaveLength(1);
    expect(parsed2[0]?.category).toBe("设计/UI协作");
    expect(parsed2[0]?.tags).toEqual(["设计/UI协作", "原型设计", "设计系统"]);
  });

  test("buildAiOrganizePlan, applyAiOrganizePlan, and revertAiOrganizePlan preserve manual notes, detect 404 dead links, and revert cleanly", () => {
    const items0 = buildLibrary(RAW_BOOKMARKS);
    const nsh = items0.find((i) => i.url.includes("longbridge/nsh"))!;
    const figma = items0.find((i) => i.host === "figma.com")!;
    const dead = items0.find((i) => i.host === "dead-api.example.com")!;

    const initialUserData: UserData = {
      [nsh.id]: {
        starred: true,
        tags: ["dev"],
        note: "团队选型重点关注",
      },
    };
    const items = buildLibrary(RAW_BOOKMARKS, initialUserData);

    const siteMeta: Record<string, SiteMeta> = {
      [nsh.canonicalUrl]: {
        url: nsh.url,
        canonicalUrl: nsh.canonicalUrl,
        status: 200,
        ok: true,
        siteTitle: "Native Shell",
        fetchedAt: 1000,
      },
      [dead.canonicalUrl]: {
        url: dead.url,
        canonicalUrl: dead.canonicalUrl,
        status: 404,
        ok: false,
        error: "HTTP 404",
        fetchedAt: 1000,
      },
    };

    expect(isSiteMetaDead(siteMeta[nsh.canonicalUrl])).toBe(false);
    expect(isSiteMetaDead(siteMeta[dead.canonicalUrl])).toBe(true);

    const plan = buildAiOrganizePlan({
      providerUsed: "openai",
      instruction: "标准化二级分类",
      items,
      suggestions: [
        {
          id: nsh.id,
          category: "开发/跨端框架",
          tags: ["开发/跨端框架", "Rust", "TSX"],
          cleanTitle: "Native Shell (NSH)",
          summary: "Rust 驱动的跨平台原生 UI 开发框架。",
        },
        {
          id: figma.id,
          category: "设计/UI协作",
          tags: ["设计/UI协作", "原型"],
          cleanTitle: "Figma 协作设计平台",
          summary: "在线界面设计、原型制作与设计系统协作工具。",
        },
        {
          id: dead.id,
          category: "开发/接口文档",
          tags: ["开发/接口文档"],
          cleanTitle: "旧版 API 文档",
          summary: "历史接口参考文档（页面已返回 404）。",
        },
      ],
      siteMetaByCanonical: siteMeta,
      currentUserData: initialUserData,
    });

    expect(plan.items).toHaveLength(3);
    expect(plan.deadCanonicalUrls).toEqual([dead.canonicalUrl]);
    expect(plan.fetchedSiteCount).toBe(2);

    const applied = applyAiOrganizePlan(initialUserData, plan);

    // Existing star & manual note preserved alongside [AI摘要]
    expect(applied[nsh.id]?.starred).toBe(true);
    expect(applied[nsh.id]?.title).toBe("Native Shell (NSH)");
    expect(applied[nsh.id]?.tags).toEqual(["开发/跨端框架", "Rust", "TSX"]);
    expect(applied[nsh.id]?.note).toBe(
      "[AI摘要] Rust 驱动的跨平台原生 UI 开发框架。\n团队选型重点关注",
    );

    // 404 dead bookmark automatically gets #待清理 tag
    expect(applied[dead.id]?.tags).toContain("待清理");

    // Clean lossless revert back to exact initial UserData
    const reverted = revertAiOrganizePlan(applied, plan);
    expect(reverted).toEqual(initialUserData);
  });

  test("Issue #37: supports reviewing all 30 AI suggestions, locating #30, excluding 3, applying 27, and exact batch undo", () => {
    const raw30: RawBookmark[] = Array.from({ length: 30 }, (_, idx) => {
      const n = idx + 1;
      return {
        sourceId: n % 2 === 0 ? "edge:Default" : "chrome:Profile 1",
        guid: `ai-${n}`,
        title: `Bookmark ${n}${n % 3 === 0 ? " - Google Chrome" : ""}`,
        url: `https://site-${n}.example.com/page/${n}`,
        folderPath: ["书签栏"],
        dateAdded: 1797600000000 - n * 1000,
      };
    });

    const baseItems = buildLibrary(raw30);
    const byNum = (n: number) =>
      baseItems.find((i) => i.url === `https://site-${n}.example.com/page/${n}`)!;
    const initialUserData: UserData = {
      [byNum(2).id]: { starred: true, tags: ["legacy"], note: "Keep manual note" },
      [byNum(30).id]: { starred: true, tags: ["vip"], note: "Last item manual note" },
    };
    const items = buildLibrary(raw30, initialUserData);
    const itemByNum = (n: number) =>
      items.find((i) => i.url === `https://site-${n}.example.com/page/${n}`)!;

    const deadItem = itemByNum(3); // #3 (excluded dead link)
    const siteMeta: Record<string, SiteMeta> = {
      [deadItem.canonicalUrl]: {
        url: deadItem.url,
        canonicalUrl: deadItem.canonicalUrl,
        status: 404,
        ok: false,
        error: "HTTP 404",
        fetchedAt: 1000,
      },
    };

    const orderedItems = Array.from({ length: 30 }, (_, idx) => itemByNum(idx + 1));
    const suggestions = orderedItems.map((item, idx) => {
      const n = idx + 1;
      return {
        id: item.id,
        category: n === 30 ? "开发/核心架构" : "工具/效率",
        tags: n === 30 ? ["开发/核心架构", "终极条目"] : ["工具/效率", `tag-${n}`],
        cleanTitle: `Clean Title ${n}`,
        summary: `第 ${n} 条书签中文用途摘要`,
      };
    });

    const fullPlan = buildAiOrganizePlan({
      providerUsed: "openai",
      instruction: "批量整理 30 条",
      items: orderedItems,
      suggestions,
      siteMetaByCanonical: siteMeta,
      currentUserData: initialUserData,
    });

    // Full 30 suggestions retained (no 16-item truncation)
    expect(fullPlan.items).toHaveLength(30);

    // Locate #30 via index search and inspect full before/after diff
    const locatedLast = filterAiPlanItemsIndexed(fullPlan.items, { query: "#30" });
    expect(locatedLast).toHaveLength(1);
    expect(locatedLast[0]?.index).toBe(30);
    expect(locatedLast[0]?.item.beforeTitle).toBe("Bookmark 30 - Google Chrome");
    expect(locatedLast[0]?.item.afterTitle).toBe("Clean Title 30");
    expect(locatedLast[0]?.item.beforeTags).toEqual(["vip"]);
    expect(locatedLast[0]?.item.afterTags).toEqual(["开发/核心架构", "终极条目"]);
    expect(locatedLast[0]?.item.removedTags).toEqual(["vip"]);
    expect(locatedLast[0]?.item.beforeNote).toBe("Last item manual note");
    expect(locatedLast[0]?.item.afterNote).toContain("[AI摘要] 第 30 条书签中文用途摘要");
    expect(locatedLast[0]?.item.changeTypes).toContain("title");
    expect(locatedLast[0]?.item.changeTypes).toContain("tags");
    expect(locatedLast[0]?.item.changeTypes).toContain("summary");

    // Filter by sourceId and changeType
    expect(
      filterAiPlanItems(fullPlan.items, { sourceId: "edge:Default" }),
    ).toHaveLength(15);
    expect(
      filterAiPlanItems(fullPlan.items, { changeType: "dead" }),
    ).toHaveLength(1);

    // Exclude 3 items: #2 (existing metadata), #3 (dead link), #30 (last item)
    const item1 = itemByNum(1);
    const item2 = itemByNum(2);
    const item3 = itemByNum(3);
    const item29 = itemByNum(29);
    const item30 = itemByNum(30);
    const excludedIds = new Set([item2.id, item3.id, item30.id]);
    expect(
      filterAiPlanItems(fullPlan.items, { selectionState: "excluded", excludedIds }),
    ).toHaveLength(3);
    expect(
      filterAiPlanItems(fullPlan.items, { selectionState: "selected", excludedIds }),
    ).toHaveLength(27);

    const selected27Ids = fullPlan.items
      .map((item) => item.itemId)
      .filter((id) => !excludedIds.has(id));
    const batch27 = selectAiOrganizePlan(fullPlan, selected27Ids, initialUserData);

    expect(batch27.items).toHaveLength(27);
    expect(batch27.deadCanonicalUrls).toEqual([]);
    expect(Object.keys(batch27.userDataPatch)).toHaveLength(27);

    // Apply only 27 items
    const applied = applyAiOrganizePlan(initialUserData, batch27);

    // Excluded 3 items remain untouched
    expect(applied[item2.id]).toEqual(initialUserData[item2.id]);
    expect(applied[item3.id]).toBeUndefined();
    expect(applied[item30.id]).toEqual(initialUserData[item30.id]);

    // Selected 27 items are updated
    expect(applied[item1.id]?.title).toBe("Clean Title 1");
    expect(applied[item29.id]?.title).toBe("Clean Title 29");

    // Remaining pending plan retains exactly the 3 excluded items
    const remaining = removeItemsFromAiPlan(fullPlan, selected27Ids);
    expect(remaining?.items.map((i) => i.itemId)).toEqual([
      item2.id,
      item3.id,
      item30.id,
    ]);

    // Simulate a manual edit to an excluded item (#30) after applying batch
    const afterManualEdit: UserData = {
      ...applied,
      [item30.id]: {
        starred: true,
        tags: ["vip", "manual-after-batch"],
        note: "Updated after batch",
      },
    };

    // Undo batch reverts ONLY the 27 applied items; excluded items (including manual edit) stay untouched
    const reverted = revertAiOrganizePlan(afterManualEdit, batch27);
    expect(reverted[item1.id]).toBeUndefined();
    expect(reverted[item29.id]).toBeUndefined();
    expect(reverted[item2.id]).toEqual(initialUserData[item2.id]);
    expect(reverted[item3.id]).toBeUndefined();
    expect(reverted[item30.id]).toEqual({
      starred: true,
      tags: ["vip", "manual-after-batch"],
      note: "Updated after batch",
    });
  });
});
