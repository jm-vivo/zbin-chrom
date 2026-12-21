import { describe, expect, test } from "nsh/test";
import { buildLibrary } from "./library";
import { loadSampleLibraryFixture } from "../../tests/sample-fixture";
import {
  createIndex,
  highlightTextRanges,
  matchSourceIdsForQuery,
  search,
  sourceMatchesTerms,
} from "./search";

describe("search engine", () => {
  const demo = loadSampleLibraryFixture();
  const items = buildLibrary(
    demo.rawBookmarks,
    demo.userData,
    undefined,
    demo.healthByCanonicalUrl,
  );
  const index = createIndex(items, demo.sources);

  test("filters with site:github.com tag:dev", () => {
    const hits = search(index, "site:github.com tag:dev");
    expect(hits.length).toBeGreaterThanOrEqual(2);
    for (const hit of hits) {
      expect(hit.item.host).toBe("github.com");
      expect(hit.item.tags).toContain("dev");
    }
  });

  test("filters by source (in:), folder:, flags (is:dup, is:dead, is:starred) and exclusions", () => {
    const edgeHits = search(index, "in:edge");
    expect(edgeHits.length).toBeGreaterThan(0);
    for (const h of edgeHits) {
      expect(h.item.occurrences.some((o) => o.sourceId === "edge:Default")).toBe(
        true,
      );
    }

    const dupHits = search(index, "is:dup");
    expect(dupHits.length).toBeGreaterThanOrEqual(4);
    for (const h of dupHits) {
      expect(h.item.occurrences.length).toBeGreaterThanOrEqual(2);
    }

    const deadHits = search(index, "is:dead");
    expect(deadHits.length).toBe(2);

    const excluded = search(index, "github -pulls");
    expect(excluded.length).toBe(1);
    expect(excluded[0]?.item.url).toContain("longbridge/nsh");
  });

  test("ranks title matches higher and returns highlight ranges", () => {
    const hits = search(index, "Native Shell", { now: 1797673200000 });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]?.item.title).toContain("Native Shell");
    expect(hits[0]?.titleRanges.length).toBeGreaterThan(0);
  });

  test("supports multi-keyword AND and empty query dateAdded descending order", () => {
    const multi = search(index, "nsh project");
    expect(multi.length).toBe(1);
    expect(multi[0]?.item.canonicalUrl).toBe(
      "https://nsh.dev/docs/project-structure",
    );

    const empty = search(index, "");
    expect(empty.length).toBe(items.length);
    for (let i = 1; i < empty.length; i += 1) {
      expect(empty[i - 1]!.item.dateAdded).toBeGreaterThanOrEqual(
        empty[i]!.item.dateAdded,
      );
    }
  });

  test("matches Chinese bookmark titles via pinyin initials", () => {
    const feishu = search(index, "fs");
    expect(feishu.some((h) => h.item.title.includes("飞书"))).toBe(true);

    const weread = search(index, "wxds");
    expect(weread.some((h) => h.item.title.includes("微信读书"))).toBe(true);
  });

  test("filters bookmarks by Google account email via in:<email>", () => {
    const workHits = search(index, "in:zbin@company.dev");
    expect(workHits.length).toBeGreaterThan(0);
    for (const h of workHits) {
      expect(
        h.item.occurrences.some((o) => o.sourceId === "chrome:Profile 1"),
      ).toBe(true);
    }

    const personalHits = search(index, "in:zbin.personal@gmail.com");
    expect(personalHits.length).toBeGreaterThan(0);
    expect(
      personalHits.every((h) =>
        h.item.occurrences.some((o) => o.sourceId === "chrome:Default"),
      ),
    ).toBe(true);
  });

  test("matches full URLs and host/path queries directly", () => {
    const fullUrlHits = search(
      index,
      "https://github.com/longbridge/nsh",
    );
    expect(fullUrlHits.length).toBeGreaterThanOrEqual(1);
    expect(fullUrlHits[0]?.item.canonicalUrl).toBe(
      "https://github.com/longbridge/nsh",
    );

    const hostPathHits = search(index, "nsh.dev/docs");
    expect(hostPathHits.length).toBeGreaterThanOrEqual(1);
    expect(hostPathHits[0]?.item.host).toBe("nsh.dev");
  });

  test("sourceMatchesTerms matches distinct profiles of the same browser by name, email, and profileDir", () => {
    const work = demo.sources.find((s) => s.id === "chrome:Profile 1");
    const personal = demo.sources.find((s) => s.id === "chrome:Default");
    expect(sourceMatchesTerms("chrome:Profile 1", work, ["工作"])).toBe(true);
    expect(sourceMatchesTerms("chrome:Default", personal, ["工作"])).toBe(false);
    expect(sourceMatchesTerms("chrome:Default", personal, ["zbin.personal"])).toBe(true);
    expect(sourceMatchesTerms("chrome:Profile 1", work, ["chrome", "profile 1"])).toBe(true);
    expect(sourceMatchesTerms("chrome:Default", personal, ["chrome", "profile 1"])).toBe(false);
  });

  test("resolves matching source IDs for in: queries and indexes occurrence URL fragments", () => {
    expect(matchSourceIdsForQuery("github", demo.sources)).toBeNull();
    expect(matchSourceIdsForQuery("in:工作 document", demo.sources)).toEqual([
      "chrome:Profile 1",
    ]);
    expect(
      matchSourceIdsForQuery("in:zbin.personal@gmail.com", demo.sources),
    ).toEqual(["chrome:Default"]);
    expect(matchSourceIdsForQuery("in:chrome in:个人", demo.sources)).toEqual([
      "chrome:Default",
    ]);

    // Fragment on a non-primary occurrence (#guides on edge:Default, #readme on chrome:Default) is searchable
    const guidesHits = search(index, "#guides");
    expect(
      guidesHits.some((h) => h.item.canonicalUrl.includes("CSS_flexible_box_layout")),
    ).toBe(true);
    const readmeHits = search(index, "#readme");
    expect(
      readmeHits.some((h) => h.item.canonicalUrl.includes("longbridge/nsh")),
    ).toBe(true);

    // highlightTextRanges works against resolved verbatim URLs
    expect(
      highlightTextRanges("docs.example.com/document#work", ["#work"]),
    ).toEqual([[25, 30]]);
  });
});
