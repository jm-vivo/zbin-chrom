import { describe, expect, test } from "nsh/test";
import { BookmarksParseError, parseBookmarksJson } from "./chrome-parser";
import { discoverSources, type FsLike } from "./discovery";
import { parseLocalState } from "./local-state";

const SAMPLE_BOOKMARKS_JSON = JSON.stringify({
  checksum: "a1b2c3",
  version: 1,
  roots: {
    bookmark_bar: {
      type: "folder",
      name: "Bookmarks bar",
      children: [
        {
          type: "folder",
          name: "开发",
          children: [
            {
              type: "url",
              guid: "guid-1",
              name: "Native Shell",
              url: "https://nsh.dev/docs/project-structure/",
              date_added: "13442077800000000",
              date_last_used: "13442144400000000",
            },
          ],
        },
        {
          type: "url",
          guid: "guid-2",
          name: "",
          url: "https://github.com/longbridge/nsh",
          date_added: "13441802400000000",
        },
      ],
    },
    other: {
      type: "folder",
      name: "Other bookmarks",
      children: [
        {
          type: "url",
          id: "40",
          name: "OpenAI",
          url: "https://platform.openai.com/docs",
          date_added: "13440556800000000",
        },
      ],
    },
    synced: {
      type: "folder",
      name: "Mobile bookmarks",
      children: [],
    },
  },
});

const SAMPLE_LOCAL_STATE = JSON.stringify({
  profile: {
    info_cache: {
      Default: { name: "个人", user_name: "zbin.personal@gmail.com" },
      "Profile 1": { name: "工作", user_name: "zbin@company.dev" },
    },
  },
});

describe("chrome-parser & local-state & discovery", () => {
  test("parses nested folders and maps root names", () => {
    const list = parseBookmarksJson(SAMPLE_BOOKMARKS_JSON, "chrome:Profile 1");
    expect(list).toHaveLength(3);
    expect(list[0]).toMatchObject({
      sourceId: "chrome:Profile 1",
      guid: "guid-1",
      title: "Native Shell",
      url: "https://nsh.dev/docs/project-structure/",
      folderPath: ["书签栏", "开发"],
      dateAdded: 1797604200000,
      dateLastUsed: 1797670800000,
    });
    // Empty title falls back to URL
    expect(list[1]?.title).toBe("https://github.com/longbridge/nsh");
    // Missing guid falls back to id
    expect(list[2]?.folderPath).toEqual(["其他书签"]);
    expect(list[2]?.guid).toContain("40");
  });

  test("throws E_BOOKMARKS_PARSE on malformed JSON or missing roots", () => {
    let errCode = "";
    try {
      parseBookmarksJson("{bad json", "chrome:Default");
    } catch (e) {
      expect(e instanceof BookmarksParseError).toBe(true);
      errCode = (e as BookmarksParseError).code;
    }
    expect(errCode).toBe("E_BOOKMARKS_PARSE");

    let missingRootsCode = "";
    try {
      parseBookmarksJson("{}", "chrome:Default");
    } catch (e) {
      missingRootsCode = (e as BookmarksParseError).code;
    }
    expect(missingRootsCode).toBe("E_BOOKMARKS_PARSE");
  });

  test("parseLocalState extracts profiles sorted with Default first", () => {
    const profiles = parseLocalState(SAMPLE_LOCAL_STATE);
    expect(profiles).toHaveLength(2);
    expect(profiles[0]).toEqual({
      profileDir: "Default",
      name: "个人",
      account: "zbin.personal@gmail.com",
    });
    expect(profiles[1]).toEqual({
      profileDir: "Profile 1",
      name: "工作",
      account: "zbin@company.dev",
    });
  });

  test("discoverSources collects valid profiles and records EPERM errors without throwing", async () => {
    const chromeRoot = "/Users/tester/Library/Application Support/Google/Chrome";
    const edgeRoot = "/Users/tester/Library/Application Support/Microsoft Edge";
    const files: Record<string, string> = {
      [`${chromeRoot}/Local State`]: SAMPLE_LOCAL_STATE,
      [`${chromeRoot}/Default/Bookmarks`]: SAMPLE_BOOKMARKS_JSON,
      [`${chromeRoot}/Profile 1/Bookmarks`]: SAMPLE_BOOKMARKS_JSON,
    };

    const mockFs: FsLike = {
      async exists(path) {
        if (path === chromeRoot || path === edgeRoot) return true;
        return path in files;
      },
      async readFile(path) {
        if (path.startsWith(edgeRoot)) {
          const err = new Error("Operation not permitted") as Error & {
            code: string;
          };
          err.code = "EPERM";
          throw err;
        }
        return files[path] ?? "";
      },
      async readdir(path) {
        if (path === edgeRoot) {
          const err = new Error("Operation not permitted") as Error & {
            code: string;
          };
          err.code = "EPERM";
          throw err;
        }
        return ["Default", "Profile 1"];
      },
      async stat() {
        return { mtimeMs: 1797673200000 };
      },
    };

    const result = await discoverSources({
      platform: "macos",
      homeDir: "/Users/tester",
      fs: mockFs,
    });

    expect(result.sources).toHaveLength(2);
    expect(result.sources[0]?.id).toBe("chrome:Default");
    expect(result.sources[0]?.name).toBe("个人");
    expect(result.sources[1]?.id).toBe("chrome:Profile 1");
    expect(result.sources[1]?.name).toBe("工作");
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.browser).toBe("edge");
    expect(result.errors[0]?.code).toBe("EPERM");
  });
});
