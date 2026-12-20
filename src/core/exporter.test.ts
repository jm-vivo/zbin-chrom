import { describe, expect, test } from "nsh/test";
import { toNetscapeHtml } from "./exporter";
import { buildLibrary } from "./library";
import type { RawBookmark } from "./types";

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
});
