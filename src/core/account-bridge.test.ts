import { describe, expect, test } from "nsh/test";
import {
  buildInjectedSource,
  flattenExtensionTree,
  parseInjectedPayload,
  sanitizeAccountKey,
} from "./account-bridge";

describe("account-bridge", () => {
  const sampleTree = [
    {
      id: "0",
      title: "",
      children: [
        {
          id: "1",
          title: "Bookmarks bar",
          children: [
            {
              id: "10",
              title: "开发文档",
              children: [
                {
                  id: "101",
                  title: "Native Shell",
                  url: "https://nsh.dev/docs/project-structure/",
                  dateAdded: 1797604200000,
                },
              ],
            },
            {
              id: "102",
              title: "",
              url: "https://github.com/jm-vivo/zbin-chrom",
              dateAdded: 1797605200000,
            },
          ],
        },
        {
          id: "2",
          title: "Other bookmarks",
          children: [
            {
              id: "201",
              title: "Gmail",
              url: "https://mail.google.com/",
              dateAdded: 1797600000000,
            },
          ],
        },
      ],
    },
  ];

  test("flattens Chrome MV3 bookmark tree and maps root folder names", () => {
    const flat = flattenExtensionTree(sampleTree, "ext:chrome_work");
    expect(flat).toHaveLength(3);
    expect(flat[0]).toMatchObject({
      sourceId: "ext:chrome_work",
      title: "Native Shell",
      url: "https://nsh.dev/docs/project-structure/",
      folderPath: ["书签栏", "开发文档"],
      dateAdded: 1797604200000,
    });
    // Empty title falls back to URL
    expect(flat[1]?.title).toBe("https://github.com/jm-vivo/zbin-chrom");
    expect(flat[2]?.folderPath).toEqual(["其他书签"]);
  });

  test("parses injected payload and builds stable Source keyed by Google account email", () => {
    const raw = JSON.stringify({
      schemaVersion: 1,
      browser: "chrome",
      profileName: "工作账号",
      accountEmail: "alice@company.dev",
      syncedAt: 1797673200000,
      bookmarks: sampleTree,
    });

    const payload = parseInjectedPayload(raw);
    const { source, bookmarks } = buildInjectedSource(payload);

    expect(source.browser).toBe("chrome");
    expect(source.account).toBe("alice@company.dev");
    expect(source.name).toBe("工作账号");
    expect(source.profileDir).toBe("工作账号");
    expect(source.profileDir).not.toBe(source.account);
    expect(source.bookmarksPath).not.toContain("alice@company.dev");
    expect(source.origin).toBe("extension");
    expect(bookmarks).toHaveLength(3);

    // When profileName is omitted or equals accountEmail, profileDir does not duplicate the email
    const emailAsProfile = buildInjectedSource(
      parseInjectedPayload(
        JSON.stringify({
          schemaVersion: 1,
          browser: "chrome",
          profileName: "alice@company.dev",
          accountEmail: "alice@company.dev",
          syncedAt: 1797673200000,
          bookmarks: [],
        }),
      ),
    );
    expect(emailAsProfile.source.profileDir).toBe("extension");
    expect(emailAsProfile.source.bookmarksPath).not.toContain(
      "alice@company.dev",
    );

    // Same Google email produces identical deterministic key even if profile label changes
    const k1 = sanitizeAccountKey("chrome", "Alice@Company.dev", undefined, "A");
    const k2 = sanitizeAccountKey("chrome", "alice@company.dev", undefined, "B");
    expect(k1).toBe(k2);
  });
});
