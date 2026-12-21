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
});
