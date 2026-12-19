import { describe, expect, test } from "nsh/test";
import { fnv1aHex } from "./hash";
import { buildLibrary, findDuplicates } from "./library";
import { normalizeUrl } from "./normalize";
import type { RawBookmark, UserData } from "./types";

describe("library aggregation", () => {
  const raw: RawBookmark[] = [
    {
      sourceId: "chrome:Profile 1",
      guid: "g1",
      title: "Native Shell · Project structure",
      url: "https://nsh.dev/docs/project-structure/",
      folderPath: ["书签栏", "开发"],
      dateAdded: 2000,
      dateLastUsed: 5000,
    },
    {
      sourceId: "edge:Default",
      guid: "g2",
      title: "NSH 项目结构旧标题",
      url: "https://www.nsh.dev/docs/project-structure?utm_source=hn#top",
      folderPath: ["书签栏", "前端"],
      dateAdded: 1000,
      dateLastUsed: 8000,
    },
    {
      sourceId: "chrome:Default",
      guid: "g3",
      title: "GitHub",
      url: "https://github.com",
      folderPath: ["书签栏"],
      dateAdded: 3000,
    },
  ];

  test("merges duplicates by canonical URL with earliest dateAdded and latest dateLastUsed", () => {
    const items = buildLibrary(raw);
    expect(items).toHaveLength(2);

    const nshItem = items.find((i) => i.host === "nsh.dev");
    expect(nshItem).toBeDefined();
    expect(nshItem?.occurrences).toHaveLength(2);
    // Latest added non-empty title wins when user hasn't customized
    expect(nshItem?.title).toBe("Native Shell · Project structure");
    // Earliest dateAdded across occurrences
    expect(nshItem?.dateAdded).toBe(1000);
    // Latest dateLastUsed across occurrences
    expect(nshItem?.dateLastUsed).toBe(8000);

    const dups = findDuplicates(items);
    expect(dups).toHaveLength(1);
    expect(dups[0]?.id).toBe(nshItem?.id);
  });

  test("overlays local userData (custom title, tags, note, star, hidden)", () => {
    const nshId = fnv1aHex(
      normalizeUrl("https://nsh.dev/docs/project-structure/"),
    );
    const ghId = fnv1aHex(normalizeUrl("https://github.com"));
    const userData: UserData = {
      [nshId]: {
        title: "自定义标题 · NSH",
        tags: ["dev", "docs", "dev"],
        note: "桌面框架文档",
        starred: true,
      },
      [ghId]: {
        hidden: true,
      },
    };

    const items = buildLibrary(raw, userData);
    expect(items).toHaveLength(1);
    expect(items[0]?.title).toBe("自定义标题 · NSH");
    expect(items[0]?.tags).toEqual(["dev", "docs"]);
    expect(items[0]?.note).toBe("桌面框架文档");
    expect(items[0]?.starred).toBe(true);
  });
});
