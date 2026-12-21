import { describe, expect, test } from "nsh/test";
import { exportBackupJson } from "./backup";
import { detectAndImportFile } from "./smart-import";

describe("detectAndImportFile", () => {
  test("auto-detects Chrome Bookmarks JSON", () => {
    const json = JSON.stringify({
      version: 1,
      roots: {
        bookmark_bar: {
          type: "folder",
          name: "Bookmarks bar",
          children: [
            {
              type: "url",
              guid: "g1",
              name: "GitHub",
              url: "https://github.com/jm-vivo/zbin-chrom",
              date_added: "13442077800000000",
            },
          ],
        },
      },
    });
    const res = detectAndImportFile("Bookmarks", json);
    expect(res.kind).toBe("chrome-bookmarks");
    expect(res.bookmarks).toHaveLength(1);
    expect(res.source?.origin).toBe("imported");
  });

  test("auto-detects Netscape HTML export with tags", () => {
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
  <DT><H3>工作</H3>
  <DL><p>
    <DT><A HREF="https://nsh.dev/" ADD_DATE="1797604200" TAGS="dev,docs">NSH</A>
  </DL><p>
</DL><p>`;
    const res = detectAndImportFile("chrome_export.html", html);
    expect(res.kind).toBe("netscape-html");
    expect(res.bookmarks).toHaveLength(1);
    expect(res.tagsByCanonicalUrl["https://nsh.dev"]).toEqual(["dev", "docs"]);
  });

  test("auto-detects 书签中枢 JSON metadata backup and exposes source descriptors", () => {
    const backup = exportBackupJson({
      sources: [
        {
          id: "chrome:Default",
          browser: "chrome",
          profileDir: "Default",
          name: "工作",
          account: "work@example.com",
          bookmarksPath: "/Users/me/Chrome/Default/Bookmarks",
          enabled: true,
        },
      ],
      userData: {
        abcd1234: { tags: ["ai"], starred: true },
        emptyMeta: { note: "   ", starred: false },
      },
    });
    const res = detectAndImportFile("backup.json", backup);
    expect(res.kind).toBe("json-backup");
    expect(res.bookmarks).toEqual([]);
    expect(res.userData?.abcd1234?.starred).toBe(true);
    expect(res.backupSources).toHaveLength(1);
    expect(res.backupSources?.[0]?.account).toBe("work@example.com");
    expect(res.summary).toContain("1");
  });

  test("T7: assigns distinct full-content sourceIds for same-name HTML files sharing an identical >128-char header", () => {
    const sharedHeader = [
      "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
      "<!-- This is an automatically generated file.",
      "     It will be read and overwritten.",
      "     DO NOT EDIT! -->",
      '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
      "<TITLE>Bookmarks</TITLE>",
      "<H1>Bookmarks</H1>",
      "<DL><p>",
    ].join("\n");
    expect(sharedHeader.length).toBeGreaterThan(128);

    const workHtml = `${sharedHeader}
  <DT><A HREF="https://work.example.com/roadmap" ADD_DATE="1797604200">Work Roadmap</A>
</DL><p>`;
    const personalHtml = `${sharedHeader}
  <DT><A HREF="https://personal.example.com/recipes" ADD_DATE="1797604300">Personal Recipes</A>
</DL><p>`;

    const workRes = detectAndImportFile("/Users/alice/work/bookmarks.html", workHtml);
    const personalRes = detectAndImportFile("/Users/alice/personal/bookmarks.html", personalHtml);

    expect(workRes.source?.id).not.toBe(personalRes.source?.id);
    expect(workRes.contentHash).not.toBe(personalRes.contentHash);
    expect(workRes.contentHash).toHaveLength(64);
    expect(workRes.fileName).toBe("bookmarks.html");
    expect(personalRes.fileName).toBe("bookmarks.html");
    expect(workRes.parentDir).toBe("work");
    expect(personalRes.parentDir).toBe("personal");
    expect(workRes.source?.importFileName).toBe("bookmarks.html");
    expect(workRes.source?.importFilePath).toBe("/Users/alice/work/bookmarks.html");
    expect(personalRes.source?.importFilePath).toBe("/Users/alice/personal/bookmarks.html");
  });

  test("assigns distinct full-content sourceIds for same-name Chrome Bookmarks JSON sharing an identical >128-char prefix", () => {
    const prefix = `{
  "checksum": "00000000000000000000000000000000",
  "version": 1,
  "roots": {
    "bookmark_bar": {
      "type": "folder",
      "name": "Bookmarks bar",
      "children": [`;
    expect(prefix.length).toBeGreaterThan(128);

    const jsonA = `${prefix}
        {"type":"url","guid":"g1","name":"Work Portal","url":"https://work.example.com","date_added":"13442077800000000"}
      ]
    }
  }
}`;
    const jsonB = `${prefix}
        {"type":"url","guid":"g2","name":"Home Lab","url":"https://home.example.com","date_added":"13442077800000000"}
      ]
    }
  }
}`;

    const resA = detectAndImportFile("Bookmarks", jsonA);
    const resB = detectAndImportFile("Bookmarks", jsonB);
    expect(resA.source?.id).not.toBe(resB.source?.id);
    expect(resA.contentHash).not.toBe(resB.contentHash);
  });

  test("produces identical contentHash for identical content across CRLF/LF and BOM variations", () => {
    const lf = `<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<DL><p>\n  <DT><A HREF="https://nsh.dev/" ADD_DATE="1797604200">NSH</A>\n</DL><p>\n`;
    const crlfWithBom = `\uFEFF${lf.replace(/\n/g, "\r\n")}`;

    const r1 = detectAndImportFile("bookmarks.html", lf);
    const r2 = detectAndImportFile("bookmarks.html", crlfWithBom);
    expect(r1.contentHash).toBe(r2.contentHash);
    expect(r1.source?.id).toBe(r2.source?.id);
  });
});
