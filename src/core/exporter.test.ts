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
});
