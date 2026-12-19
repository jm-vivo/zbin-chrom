import { describe, expect, test } from "nsh/test";
import { toNetscapeHtml } from "./exporter";
import { decodeHtmlEntities, parseNetscapeHtml } from "./html-importer";
import { buildLibrary } from "./library";
import { normalizeUrl } from "./normalize";
import type { RawBookmark } from "./types";

describe("decodeHtmlEntities", () => {
  test("decodes named, decimal, and hex entities without double-decoding", () => {
    expect(
      decodeHtmlEntities("A &amp; B &lt;C&gt; &quot;D&quot; &#39;E&#39;"),
    ).toBe('A & B <C> "D" \'E\'');
    expect(decodeHtmlEntities("&#169; 2026 &#x2014; &#x1F4DA;")).toBe(
      "© 2026 — 📚",
    );
    expect(decodeHtmlEntities("&amp;lt;not-a-tag&amp;gt;")).toBe(
      "&lt;not-a-tag&gt;",
    );
    expect(decodeHtmlEntities("&unknown; stays intact")).toBe(
      "&unknown; stays intact",
    );
  });
});

describe("parseNetscapeHtml", () => {
  test("parses nested folders, timestamps, tags, entities, comments, and DD descriptions", () => {
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<!-- Exported by Firefox -->
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><H3 ADD_DATE="1700000000" PERSONAL_TOOLBAR_FOLDER="true">书签栏</H3>
    <DL><p>
        <DT><H3 ADD_DATE="1700000010">开发 &amp; 工具</H3>
        <DL><p>
            <DT><A HREF="https://github.com/longbridge/nsh?utm_source=x&amp;tab=readme" ADD_DATE="1700000100" LAST_MODIFIED="1700000500" TAGS="dev, rust , nsh, dev">GitHub &lt;NSH&gt;</A>
            <DD>Native Shell repo
        </DL><p>
        <DT><H3>Empty Folder</H3>
        <DL><p>
        </DL><p>
        <DT><A HREF="https://nsh.dev/docs" ADD_DATE="1700000200" TAGS="docs">Docs &#39;Guide&#39;</A>
    </DL><p>
    <DT><A HREF="https://example.com" ADD_DATE="1700000300">Root Link</A>
</DL><p>`;

    const result = parseNetscapeHtml(html, "html:import-1");
    expect(result.bookmarks).toHaveLength(3);

    const [gh, docs, root] = result.bookmarks;
    expect(gh?.sourceId).toBe("html:import-1");
    expect(gh?.title).toBe("GitHub <NSH>");
    expect(gh?.url).toBe("https://github.com/longbridge/nsh?utm_source=x&tab=readme");
    expect(gh?.folderPath).toEqual(["书签栏", "开发 & 工具"]);
    expect(gh?.dateAdded).toBe(1700000100 * 1000);
    expect(gh?.dateLastUsed).toBe(1700000500 * 1000);
    expect(gh?.guid.startsWith("html:")).toBe(true);

    expect(docs?.title).toBe("Docs 'Guide'");
    expect(docs?.folderPath).toEqual(["书签栏"]);
    expect(docs?.dateAdded).toBe(1700000200 * 1000);
    expect(docs?.dateLastUsed).toBeUndefined();

    expect(root?.title).toBe("Root Link");
    expect(root?.folderPath).toEqual([]);

    const ghCanonical = normalizeUrl(gh!.url);
    expect(result.tagsByCanonicalUrl[ghCanonical]).toEqual([
      "dev",
      "rust",
      "nsh",
    ]);
    expect(result.tagsByCanonicalUrl["https://nsh.dev/docs"]).toEqual(["docs"]);
    expect(result.tagsByCanonicalUrl["https://example.com"]).toBeUndefined();
  });

  test("generates deterministic guids and differentiates duplicate occurrences", () => {
    const html = `<DL><p>
      <DT><H3>Folder A</H3>
      <DL><p>
        <DT><A HREF="https://nsh.dev" ADD_DATE="1700000000">NSH</A>
        <DT><A HREF="https://nsh.dev" ADD_DATE="1700000000">NSH</A>
      </DL><p>
      <DT><H3>Folder B</H3>
      <DL><p>
        <DT><A HREF="https://nsh.dev" ADD_DATE="1700000000">NSH</A>
      </DL><p>
    </DL><p>`;

    const first = parseNetscapeHtml(html, "html:src");
    const second = parseNetscapeHtml(html, "html:src");

    expect(first.bookmarks).toHaveLength(3);
    expect(first.bookmarks.map((b) => b.guid)).toEqual(
      second.bookmarks.map((b) => b.guid),
    );
    expect(new Set(first.bookmarks.map((b) => b.guid)).size).toBe(3);
  });

  test("round-trips cleanly with toNetscapeHtml", () => {
    const raw: RawBookmark[] = [
      {
        sourceId: "chrome:Profile 1",
        guid: "g1",
        title: 'Docs & "Guides" <NSH>',
        url: "https://nsh.dev/docs?a=1&b=2",
        folderPath: ["书签栏", "开发", "前端"],
        dateAdded: 1797604200000,
      },
      {
        sourceId: "edge:Default",
        guid: "g2",
        title: "GitHub · longbridge/nsh",
        url: "https://github.com/longbridge/nsh",
        folderPath: ["其他书签"],
        dateAdded: 1797605000000,
      },
    ];

    const library = buildLibrary(raw);
    const nshItem = library.find((i) => i.host === "nsh.dev")!;
    nshItem.tags = ["dev", "docs"];
    const ghItem = library.find((i) => i.host === "github.com")!;
    ghItem.tags = ["dev"];

    const html = toNetscapeHtml(library);
    const imported = parseNetscapeHtml(html, "html:roundtrip");

    expect(imported.bookmarks).toHaveLength(2);

    const importedNsh = imported.bookmarks.find(
      (b) => b.url === "https://nsh.dev/docs?a=1&b=2",
    );
    expect(importedNsh).toBeDefined();
    expect(importedNsh?.title).toBe('Docs & "Guides" <NSH>');
    expect(importedNsh?.folderPath).toEqual(["书签栏", "开发", "前端"]);
    expect(importedNsh?.dateAdded).toBe(1797604200000);
    expect(
      imported.tagsByCanonicalUrl[normalizeUrl("https://nsh.dev/docs?a=1&b=2")],
    ).toEqual(["dev", "docs"]);

    const importedGh = imported.bookmarks.find(
      (b) => b.url === "https://github.com/longbridge/nsh",
    );
    expect(importedGh?.title).toBe("GitHub · longbridge/nsh");
    expect(importedGh?.folderPath).toEqual(["其他书签"]);
    expect(
      imported.tagsByCanonicalUrl["https://github.com/longbridge/nsh"],
    ).toEqual(["dev"]);
  });

  test("handles empty input, missing href, empty anchor text, and orphan H3", () => {
    expect(parseNetscapeHtml("   ", "html:empty")).toEqual({
      bookmarks: [],
      tagsByCanonicalUrl: {},
    });

    const malformed = `<DL><p>
      <DT><H3>Orphan Folder</H3>
      <DT><A HREF="">Empty Href</A>
      <DT><A HREF="https://only-url.example"></A>
    </DL><p>`;

    const res = parseNetscapeHtml(malformed, "html:m");
    expect(res.bookmarks).toHaveLength(1);
    expect(res.bookmarks[0]?.title).toBe("https://only-url.example");
    expect(res.bookmarks[0]?.folderPath).toEqual([]);
  });
});
