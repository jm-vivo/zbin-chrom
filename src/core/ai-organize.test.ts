import { describe, expect, test } from "nsh/test";
import {
  applyAiOrganizePlan,
  buildAiOrganizePlan,
  buildAiOrganizePrompt,
  buildCompactPromptUnits,
  expandUnitSuggestions,
  extractAiSummary,
  filterAiPlanItems,
  filterAiPlanItemsIndexed,
  hasAiSummaryLine,
  isSiteMetaDead,
  parseAiOrganizeResponse,
  prepareAiChanges,
  removeItemsFromAiPlan,
  revertAiOrganizePlan,
  selectAiOrganizePlan,
  setManualAiSummary,
  type SiteMeta,
} from "./ai-organize";
import { hasMeaningfulXPostText } from "./ai-title";
import { exportBackupJson, mergeUserData, parseBackupJson } from "./backup";
import { fnv1aHex } from "./hash";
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

    // Existing star & private manual note remain 100% untouched; AI summary stored cleanly in `summary`
    expect(applied[nsh.id]?.starred).toBe(true);
    expect(applied[nsh.id]?.title).toBe("Native Shell (NSH)");
    expect(applied[nsh.id]?.tags).toEqual(["开发/跨端框架", "Rust", "TSX"]);
    expect(applied[nsh.id]?.summary).toBe("Rust 驱动的跨平台原生 UI 开发框架。");
    expect(applied[nsh.id]?.note).toBe("团队选型重点关注");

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
    expect(locatedLast[0]?.item.afterNote).toBe("Last item manual note");
    expect(locatedLast[0]?.item.afterSummary).toBe("第 30 条书签中文用途摘要");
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

  test("Issue #46: filters placeholder AI titles/summaries, skips URL-only X posts, and protects manually edited titles/summaries", () => {
    // 1. Placeholder phrases rejected while real contextual sentences remain allowed
    const parsed = parseAiOrganizeResponse([
      "bad1|信息管理/待识别链接|网址,信息缺失|未提供具体内容的网址记录|待补充网址及用途",
      "bad2|信息管理/待识别链接|网址|内容缺失|信息缺失，待补充内容",
      "mixed|开发/工具|开源,CLI|暂无官方中文文档的 Rust 框架|待补充网址及用途",
      "good|开发/本地AI|大模型,配置|本地部署大模型的配置要点|未提供 API 密钥时使用本地模式",
    ].join("\n"));

    expect(parsed.map((r) => [r.id, r.cleanTitle, r.summary])).toEqual([
      ["mixed", "暂无官方中文文档的 Rust 框架", ""],
      ["good", "本地部署大模型的配置要点", "未提供 API 密钥时使用本地模式"],
    ]);

    // 2. Empty / URL-only X posts excluded from prompt text
    expect(hasMeaningfulXPostText("")).toBe(false);
    expect(hasMeaningfulXPostText("https://x.com/vista8/status/2135050350482825296")).toBe(false);
    expect(hasMeaningfulXPostText("@vista8 · 网址")).toBe(false);
    expect(hasMeaningfulXPostText("本地部署 Qwen 模型的显存估算")).toBe(true);

    const xUrlOnlyRaw: RawBookmark = {
      sourceId: "ext:x_zbinlq",
      guid: "x-empty",
      title: "@vista8 · 网址",
      url: "https://x.com/vista8/status/2135050350482825296",
      folderPath: ["X 书签"],
      dateAdded: 1797900000000,
      xPost: {
        id: "2135050350482825296",
        author: "vista8",
        text: "https://x.com/vista8/status/2135050350482825296",
        publishedAt: 1797900000000,
      },
    };
    const itemsWithX = buildLibrary([...RAW_BOOKMARKS, xUrlOnlyRaw]);
    const xItem = itemsWithX.find((i) => i.xPost?.id === "2135050350482825296")!;
    const prompt = buildAiOrganizePrompt([xItem, itemsWithX[0]!], {}, "整理书签");
    expect(prompt).not.toContain("2135050350482825296");

    // 3. `[AI 摘要]` (with space) is extracted, manually edited, and cleared cleanly without losing private notes
    expect(hasAiSummaryLine("[AI 摘要] 待补充网址及用途\n个人收藏备注")).toBe(true);
    expect(extractAiSummary("[AI 摘要] 待补充网址及用途\n个人收藏备注")).toBe("待补充网址及用途");
    expect(setManualAiSummary("[AI 摘要] 待补充网址及用途\n个人收藏备注", "AI 编程工作流实操")).toBe(
      "[AI摘要] AI 编程工作流实操\n个人收藏备注",
    );
    expect(setManualAiSummary("[AI 摘要] 待补充网址及用途\n个人收藏备注", "")).toBe("个人收藏备注");

    // 4. Manual locks block AI overwrite on both normal bookmarks and X bookmarks (Scheme A: separated summary & pure note)
    const nsh = itemsWithX.find((i) => i.url.includes("longbridge/nsh"))!;
    const postHash = fnv1aHex(xItem.xPost!.text);
    const lockedData: UserData = {
      [nsh.id]: {
        title: "我手动定的 NSH 标题",
        titleManual: true,
        summary: "我手动写的 NSH 总结",
        summaryManual: true,
        note: "保留的私人备注",
        tags: ["旧标签"],
      },
      [xItem.id]: {
        xTitles: { [postHash]: "人工修正后的 @vista8 帖子标题" },
        xManualTitleHashes: [postHash],
        xSummaries: { [postHash]: "人工修正后的摘要" },
        xManualSummaryHashes: [postHash],
        note: "X 私人笔记",
      },
    };
    const lockedItems = buildLibrary([...RAW_BOOKMARKS, xUrlOnlyRaw], lockedData);
    const plan = buildAiOrganizePlan({
      providerUsed: "openai",
      instruction: "重跑 AI 整理",
      items: lockedItems,
      suggestions: [
        {
          id: nsh.id,
          category: "开发/框架",
          tags: ["开发/框架"],
          cleanTitle: "AI 想覆盖的标题",
          summary: "AI 想覆盖的摘要",
        },
        {
          id: xItem.id,
          category: "信息管理/待识别链接",
          tags: ["信息管理/待识别链接"],
          cleanTitle: "未提供具体内容的网址记录",
          summary: "待补充网址及用途",
        },
      ],
      siteMetaByCanonical: {},
      currentUserData: lockedData,
    });

    const nshDiff = plan.items.find((d) => d.itemId === nsh.id)!;
    expect(nshDiff.afterTitle).toBe("我手动定的 NSH 标题");
    expect(nshDiff.afterSummary).toBe("我手动写的 NSH 总结");
    expect(nshDiff.afterNote).toBe("保留的私人备注");
    expect(nshDiff.changeTypes).toEqual(["tags"]);

    const xDiff = plan.items.find((d) => d.itemId === xItem.id)!;
    expect(xDiff.afterTitle).toBe("人工修正后的 @vista8 帖子标题");
    expect(xDiff.afterSummary).toBe("人工修正后的摘要");
    expect(xDiff.afterNote).toBe("X 私人笔记");
    expect(xDiff.changeTypes).toEqual(["tags"]);

    const applied = applyAiOrganizePlan(lockedData, plan);
    expect(applied[nsh.id]?.title).toBe("我手动定的 NSH 标题");
    expect(applied[nsh.id]?.summary).toBe("我手动写的 NSH 总结");
    expect(applied[nsh.id]?.note).toBe("保留的私人备注");
    expect(applied[xItem.id]?.xTitles?.[postHash]).toBe("人工修正后的 @vista8 帖子标题");
    expect(applied[xItem.id]?.xSummaries?.[postHash]).toBe("人工修正后的摘要");
    expect(applied[xItem.id]?.note).toBe("X 私人笔记");

    // Live edits arriving between preview and apply also respect manual locks
    const livePatch = prepareAiChanges(
      [
        {
          ...nshDiff,
          afterTitle: "预览时的 AI 标题",
          summary: "预览时的 AI 摘要",
        },
      ],
      lockedData,
    );
    expect(livePatch.userDataPatch[nsh.id]?.title).toBe("我手动定的 NSH 标题");
    expect(livePatch.userDataPatch[nsh.id]?.summary).toBe("我手动写的 NSH 总结");
    expect(livePatch.userDataPatch[nsh.id]?.note).toBe("保留的私人备注");

    // 5. Legacy `[AI 摘要]` in note cleanly splits into `aiSummary` + pure `note`, and X raw English falls back to Chinese summary title
    const legacySamraaj: RawBookmark = {
      sourceId: "ext:x_zbinlq",
      guid: "x-samraaj",
      title: "@samraaj · OpenAI undersold skydive. It's actually the greatest phone assistant ever...",
      url: "https://x.com/samraaj/status/2133274246801707243",
      folderPath: ["X 书签"],
      dateAdded: 1797901000000,
      xPost: {
        id: "2133274246801707243",
        author: "samraaj",
        text: "OpenAI undersold skydive. I built a relay called pocketdive to control my mac with my voice.",
        publishedAt: 1797901000000,
      },
    };
    const samId = fnv1aHex(legacySamraaj.url);
    const samItems = buildLibrary([legacySamraaj], {
      [samId]: {
        tags: ["AI/智能助手", "Pocketdive"],
        note: "[AI 摘要] 通过手机语音控制电脑\n我的测试计划",
      },
    });
    expect(samItems[0]?.title).toBe("通过手机语音控制电脑");
    expect(samItems[0]?.aiSummary).toBe("通过手机语音控制电脑");
    expect(samItems[0]?.note).toBe("我的测试计划");

    // 6. Backup round-trip and merge preserve separated summary, xSummaries, and manual lock flags
    const roundTripped = parseBackupJson(exportBackupJson({ userData: lockedData })).userData;
    expect(roundTripped[nsh.id]?.titleManual).toBe(true);
    expect(roundTripped[nsh.id]?.summary).toBe("我手动写的 NSH 总结");
    expect(roundTripped[nsh.id]?.summaryManual).toBe(true);
    expect(roundTripped[xItem.id]?.xManualTitleHashes).toEqual([postHash]);
    expect(roundTripped[xItem.id]?.xSummaries?.[postHash]).toBe("人工修正后的摘要");
    expect(roundTripped[xItem.id]?.xManualSummaryHashes).toEqual([postHash]);

    const merged = mergeUserData(
      { [nsh.id]: lockedData[nsh.id]! },
      {
        [nsh.id]: {
          title: "远端未锁定标题",
          summary: "远端未锁定总结",
          note: "远端补充私人备注",
        },
      },
    );
    expect(merged[nsh.id]?.title).toBe("我手动定的 NSH 标题");
    expect(merged[nsh.id]?.summary).toBe("我手动写的 NSH 总结");
    expect(merged[nsh.id]?.titleManual).toBe(true);
    expect(merged[nsh.id]?.summaryManual).toBe(true);
  });
});
