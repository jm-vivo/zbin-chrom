import { describe, expect, test } from "nsh/test";
import {
  hasActiveLibraryFilter,
  renderExportPlanToNetscapeHtml,
  resolveDefaultExportScope,
  resolveExportPlan,
  resolveSourceOriginalUrl,
  selectSourceOccurrence,
  toNetscapeHtml,
} from "./exporter";
import { parseNetscapeHtml } from "./html-importer";
import { buildLibrary } from "./library";
import { fnv1aHex } from "./hash";
import { normalizeUrl } from "./normalize";
import type { RawBookmark, Source, UserData } from "./types";

const WORK_SOURCE: Source = {
  id: "chrome:work",
  browser: "chrome",
  profileDir: "Profile 1",
  name: "工作",
  account: "work@corp.com",
  bookmarksPath: "/tmp/chrome-work/Bookmarks",
  enabled: true,
};

const PERSONAL_SOURCE: Source = {
  id: "chrome:personal",
  browser: "chrome",
  profileDir: "Default",
  name: "个人",
  account: "me@personal.me",
  bookmarksPath: "/tmp/chrome-personal/Bookmarks",
  enabled: true,
};

const EMPTY_SOURCE: Source = {
  id: "edge:empty",
  browser: "edge",
  profileDir: "Profile 2",
  name: "空配置",
  account: "empty@example.com",
  bookmarksPath: "/tmp/edge-empty/Bookmarks",
  enabled: true,
};

function createWorkPersonalFixture() {
  // Deliberately place Personal BEFORE Work and give Personal a NEWER timestamp on the shared link
  // so `occurrences[0]`, `item.title`, and `item.url` in buildLibrary all default to Personal.
  const raw: RawBookmark[] = [
    {
      sourceId: PERSONAL_SOURCE.id,
      guid: "p-only",
      title: "私人日记",
      url: "https://personal.me/diary",
      folderPath: ["个人私密", "生活"],
      dateAdded: 1700000300000,
    },
    {
      sourceId: PERSONAL_SOURCE.id,
      guid: "p-shared",
      title: "私人共享标题",
      url: "https://shared.example/guide?utm_source=personal#secret",
      folderPath: ["个人私密", "收藏"],
      dateAdded: 1700000250000,
    },
    {
      sourceId: WORK_SOURCE.id,
      guid: "w-only",
      title: "公司 RFC 文档",
      url: "https://work.internal/rfc",
      folderPath: ["工作书签", "研发"],
      dateAdded: 1700000200000,
    },
    {
      sourceId: WORK_SOURCE.id,
      guid: "w-shared",
      title: "工作指南",
      url: "https://shared.example/guide?utm_source=work",
      folderPath: ["工作书签", "参考"],
      dateAdded: 1700000100000,
    },
  ];

  const sharedId = fnv1aHex(
    normalizeUrl("https://shared.example/guide?utm_source=work"),
  );
  const workOnlyId = fnv1aHex(normalizeUrl("https://work.internal/rfc"));

  const userData: UserData = {
    [sharedId]: {
      title: "本地私有自定义标题",
      tags: ["个人/隐私", "工作/文档"],
      note: "私人备注\n不要发给同事",
    },
    [workOnlyId]: {
      tags: ["工作/研发"],
      note: "内部评审记录",
    },
  };

  const allItems = buildLibrary(raw, userData);
  const workItems = allItems.filter((item) =>
    item.occurrences.some((o) => o.sourceId === WORK_SOURCE.id),
  );
  const sources = [PERSONAL_SOURCE, WORK_SOURCE, EMPTY_SOURCE];

  return { allItems, workItems, sources, sharedId, workOnlyId };
}

describe("toNetscapeHtml", () => {
  test("exports valid Netscape HTML with nested folders, tags and escaped characters", () => {
    const raw: RawBookmark[] = [
      {
        sourceId: "chrome:Profile 1",
        guid: "1",
        title: 'Docs & "Guides" <NSH>',
        url: "https://nsh.dev/docs?a=1&b=2",
        folderPath: ["书签栏", "开发"],
        dateAdded: 1797604200000,
      },
    ];
    const items = buildLibrary(raw);
    items[0]!.tags = ["dev", "docs"];

    const html = toNetscapeHtml(items);
    expect(html).toContain("<!DOCTYPE NETSCAPE-Bookmark-file-1>");
    expect(html).toContain("<DT><H3>书签栏</H3>");
    expect(html).toContain("<DT><H3>开发</H3>");
    expect(html).toContain(
      'HREF="https://nsh.dev/docs?a=1&amp;b=2" ADD_DATE="1797604200" TAGS="dev,docs"',
    );
    expect(html).toContain("Docs &amp; &quot;Guides&quot; &lt;NSH&gt;</A>");
  });

  test("uses source-specific verbatim URLs and preserves multiple anchors when exporting by source", () => {
    const raw: RawBookmark[] = [
      {
        sourceId: "chrome:work",
        guid: "w1",
        title: "Spec",
        url: "https://docs.example.com/document#work",
        folderPath: ["书签栏", "工作"],
        dateAdded: 1797604000000,
      },
      {
        sourceId: "chrome:personal",
        guid: "p1",
        title: "Spec",
        url: "https://docs.example.com/document#personal",
        folderPath: ["书签栏", "个人"],
        dateAdded: 1797605000000,
      },
      {
        sourceId: "chrome:work",
        guid: "w2",
        title: "Guide - Intro",
        url: "https://docs.example.com/guide#intro",
        folderPath: ["书签栏", "工作"],
        dateAdded: 1797604100000,
      },
      {
        sourceId: "chrome:work",
        guid: "w3",
        title: "Guide - API",
        url: "https://docs.example.com/guide#api",
        folderPath: ["书签栏", "工作"],
        dateAdded: 1797604200000,
      },
    ];
    const items = buildLibrary(raw);

    const workHtml = toNetscapeHtml(items, { sourceId: "chrome:work" });
    expect(workHtml).toContain('HREF="https://docs.example.com/document#work"');
    expect(workHtml).not.toContain("#personal");
    expect(workHtml).toContain('HREF="https://docs.example.com/guide#intro"');
    expect(workHtml).toContain('HREF="https://docs.example.com/guide#api"');
    expect(workHtml).toContain("<DT><H3>工作</H3>");

    const personalHtml = toNetscapeHtml(items, { sourceId: "chrome:personal" });
    expect(personalHtml).toContain(
      'HREF="https://docs.example.com/document#personal"',
    );
    expect(personalHtml).not.toContain("#work");
    expect(personalHtml).not.toContain("/guide#");
    expect(personalHtml).toContain("<DT><H3>个人</H3>");
  });

  test("excludes tags when includeTags is false and includes <DD> notes when includeNotes is true", () => {
    const { allItems } = createWorkPersonalFixture();

    const withoutMeta = toNetscapeHtml(allItems, {
      sourceId: WORK_SOURCE.id,
      includeTags: false,
      includeNotes: false,
    });
    expect(withoutMeta).not.toContain("TAGS=");
    expect(withoutMeta).not.toContain("<DD>");
    expect(withoutMeta).not.toContain("个人/隐私");
    expect(withoutMeta).not.toContain("私人备注");

    const withMeta = toNetscapeHtml(allItems, {
      sourceId: WORK_SOURCE.id,
      includeTags: true,
      includeNotes: true,
    });
    expect(withMeta).toContain('TAGS="个人/隐私,工作/文档"');
    expect(withMeta).toContain("<DD>私人备注 不要发给同事");
    expect(withMeta).toContain("<DD>内部评审记录");
  });

  test("exports zero links when allowedSourceIds is explicitly empty or sourceId does not match", () => {
    const { allItems } = createWorkPersonalFixture();
    const emptyAllowed = parseNetscapeHtml(
      toNetscapeHtml(allItems, { allowedSourceIds: [] }),
      "test:empty",
    );
    expect(emptyAllowed.bookmarks).toHaveLength(0);

    const unknownSource = parseNetscapeHtml(
      toNetscapeHtml(allItems, { sourceId: "chrome:unknown" }),
      "test:unknown",
    );
    expect(unknownSource.bookmarks).toHaveLength(0);
  });
});

describe("selectSourceOccurrence & resolveSourceOriginalUrl", () => {
  test("selects the target source occurrence and breaks same-source ties by recency and folder presence", () => {
    const raw: RawBookmark[] = [
      {
        sourceId: PERSONAL_SOURCE.id,
        guid: "p1",
        title: "Personal Title",
        url: "https://example.com/a?utm_source=personal",
        folderPath: ["个人"],
        dateAdded: 1700000500000,
      },
      {
        sourceId: WORK_SOURCE.id,
        guid: "w-old",
        title: "Work Older",
        url: "https://example.com/a?utm_source=work_old",
        folderPath: [],
        dateAdded: 1700000100000,
      },
      {
        sourceId: WORK_SOURCE.id,
        guid: "w-new",
        title: "Work Newer",
        url: "https://example.com/a?utm_source=work_new",
        folderPath: ["工作", "核心"],
        dateAdded: 1700000100000,
        dateLastUsed: 1700000400000,
      },
    ];
    const [item] = buildLibrary(raw);
    expect(item).toBeDefined();

    const occ = selectSourceOccurrence(item!, { sourceId: WORK_SOURCE.id });
    expect(occ?.guid).toBe("w-new");
    expect(occ?.url).toBe("https://example.com/a?utm_source=work_new");
    expect(occ?.folderPath).toEqual(["工作", "核心"]);

    expect(resolveSourceOriginalUrl(item!, WORK_SOURCE.id)).toBe(
      "https://example.com/a?utm_source=work_new",
    );
    expect(resolveSourceOriginalUrl(item!, PERSONAL_SOURCE.id)).toBe(
      "https://example.com/a?utm_source=personal",
    );
    expect(
      selectSourceOccurrence(item!, { sourceId: EMPTY_SOURCE.id }),
    ).toBeUndefined();
  });
});

describe("resolveDefaultExportScope & resolveExportPlan (Issue #20 / D01)", () => {
  test("defaults to current results whenever any filter is active, otherwise all visible", () => {
    expect(
      hasActiveLibraryFilter({ query: "", activeView: "all", sourceFilter: null }),
    ).toBe(false);
    expect(
      resolveDefaultExportScope({ query: "", activeView: "all", sourceFilter: null }),
    ).toBe("all");

    expect(
      resolveDefaultExportScope({
        query: "",
        activeView: "all",
        sourceFilter: WORK_SOURCE.id,
      }),
    ).toBe("current");
    expect(
      resolveDefaultExportScope({
        query: "in:work@corp.com",
        activeView: "all",
        sourceFilter: null,
      }),
    ).toBe("current");
    expect(
      resolveDefaultExportScope({
        query: "",
        activeView: "starred",
        sourceFilter: null,
      }),
    ).toBe("current");
  });

  test("under Work filter, exports only Work records with Work original URL/title/folder and excludes personal data & tags", () => {
    const { allItems, workItems, sources } = createWorkPersonalFixture();
    expect(allItems).toHaveLength(3);
    expect(workItems).toHaveLength(2);

    const plan = resolveExportPlan({
      mode: "current",
      allVisibleItems: allItems,
      currentItems: workItems,
      sources,
      activeSourceFilter: WORK_SOURCE.id,
      activeQuery: "",
      activeView: "all",
    });

    expect(plan.isSourceScoped).toBe(true);
    expect(plan.targetSourceId).toBe(WORK_SOURCE.id);
    expect(plan.count).toBe(2);
    expect(plan.includedSources).toEqual([
      {
        id: WORK_SOURCE.id,
        browser: WORK_SOURCE.browser,
        name: WORK_SOURCE.name,
        account: WORK_SOURCE.account,
        profileDir: WORK_SOURCE.profileDir,
        itemCount: 2,
      },
    ]);
    // Safe default for single-source sharing: local tags & notes excluded unless opted in
    expect(plan.fields.includeTags).toBe(false);
    expect(plan.fields.includeNotes).toBe(false);
    expect(plan.taggedItemCount).toBe(2);
    expect(plan.notedItemCount).toBe(2);

    const html = renderExportPlanToNetscapeHtml(plan);
    const parsed = parseNetscapeHtml(html, "verify:work");
    expect(parsed.bookmarks).toHaveLength(2);

    // Zero personal-only URL, personal folder, personal title, local custom title, personal tags, or notes
    expect(html).not.toContain("personal.me");
    expect(html).not.toContain("私人日记");
    expect(html).not.toContain("个人私密");
    expect(html).not.toContain("私人共享标题");
    expect(html).not.toContain("本地私有自定义标题");
    expect(html).not.toContain("utm_source=personal");
    expect(html).not.toContain("#secret");
    expect(html).not.toContain("TAGS=");
    expect(html).not.toContain("个人/隐私");
    expect(html).not.toContain("私人备注");

    // Shared link uses strictly Work's original URL, title, folder, and dateAdded
    const shared = parsed.bookmarks.find((b) =>
      b.url.includes("shared.example/guide"),
    );
    expect(shared).toBeDefined();
    expect(shared?.url).toBe("https://shared.example/guide?utm_source=work");
    expect(shared?.title).toBe("工作指南");
    expect(shared?.folderPath).toEqual(["工作书签", "参考"]);
    expect(shared?.dateAdded).toBe(1700000100000);

    const workOnly = parsed.bookmarks.find((b) =>
      b.url.includes("work.internal/rfc"),
    );
    expect(workOnly).toBeDefined();
    expect(workOnly?.title).toBe("公司 RFC 文档");
    expect(workOnly?.folderPath).toEqual(["工作书签", "研发"]);
  });

  test("isolates source original URL/title/folder when narrowed by in:<account> query or explicit source mode", () => {
    const { allItems, workItems, sources } = createWorkPersonalFixture();

    const byQueryPlan = resolveExportPlan({
      mode: "current",
      allVisibleItems: allItems,
      currentItems: workItems,
      sources,
      activeSourceFilter: null,
      activeQuery: "in:work@corp.com",
      activeView: "all",
    });
    expect(byQueryPlan.isSourceScoped).toBe(true);
    expect(byQueryPlan.targetSourceId).toBe(WORK_SOURCE.id);
    expect(byQueryPlan.count).toBe(2);
    const byQueryHtml = renderExportPlanToNetscapeHtml(byQueryPlan);
    expect(byQueryHtml).not.toContain("个人私密");
    expect(byQueryHtml).not.toContain("私人共享标题");
    expect(byQueryHtml).toContain("https://shared.example/guide?utm_source=work");

    const personalSourcePlan = resolveExportPlan({
      mode: "source",
      sourceId: PERSONAL_SOURCE.id,
      allVisibleItems: allItems,
      currentItems: workItems,
      sources,
      activeSourceFilter: WORK_SOURCE.id,
    });
    expect(personalSourcePlan.count).toBe(2);
    expect(personalSourcePlan.includedSources.map((s) => s.id)).toEqual([
      PERSONAL_SOURCE.id,
    ]);
    const personalHtml = renderExportPlanToNetscapeHtml(personalSourcePlan);
    expect(personalHtml).toContain("https://personal.me/diary");
    expect(personalHtml).toContain(
      "https://shared.example/guide?utm_source=personal#secret",
    );
    expect(personalHtml).toContain("私人共享标题");
    expect(personalHtml).toContain("<DT><H3>个人私密</H3>");
    expect(personalHtml).not.toContain("work.internal");
    expect(personalHtml).not.toContain("工作书签");
  });

  test("switching to all visible matches preview count with actual exported count and lists all accounts", () => {
    const { allItems, workItems, sources } = createWorkPersonalFixture();

    const allPlan = resolveExportPlan({
      mode: "all",
      allVisibleItems: allItems,
      currentItems: workItems,
      sources,
      activeSourceFilter: WORK_SOURCE.id,
    });

    expect(allPlan.isSourceScoped).toBe(false);
    expect(allPlan.count).toBe(3);
    expect(allPlan.fields.includeTags).toBe(true);
    expect(allPlan.includedSources.map((s) => [s.id, s.itemCount])).toEqual([
      [PERSONAL_SOURCE.id, 2],
      [WORK_SOURCE.id, 2],
    ]);

    const html = renderExportPlanToNetscapeHtml(allPlan);
    const parsed = parseNetscapeHtml(html, "verify:all");
    expect(parsed.bookmarks).toHaveLength(allPlan.count);
  });

  test("empty current results or empty source never silently fall back to exporting the full library", () => {
    const { allItems, sources } = createWorkPersonalFixture();

    const emptyCurrent = resolveExportPlan({
      mode: "current",
      allVisibleItems: allItems,
      currentItems: [],
      sources,
      activeSourceFilter: WORK_SOURCE.id,
      activeQuery: "no-match-xyz",
    });
    expect(emptyCurrent.count).toBe(0);
    expect(emptyCurrent.records).toEqual([]);
    expect(emptyCurrent.includedSources).toEqual([]);
    expect(
      parseNetscapeHtml(renderExportPlanToNetscapeHtml(emptyCurrent), "v:1")
        .bookmarks,
    ).toHaveLength(0);

    const emptySource = resolveExportPlan({
      mode: "source",
      sourceId: EMPTY_SOURCE.id,
      allVisibleItems: allItems,
      currentItems: allItems,
      sources,
    });
    expect(emptySource.count).toBe(0);
    expect(emptySource.records).toEqual([]);
    expect(emptySource.targetSource?.id).toBe(EMPTY_SOURCE.id);
    expect(emptySource.includedSources).toEqual([]);

    const missingSource = resolveExportPlan({
      mode: "source",
      sourceId: null,
      allVisibleItems: allItems,
      currentItems: allItems,
      sources,
    });
    expect(missingSource.count).toBe(0);
    expect(missingSource.records).toEqual([]);
  });
});
