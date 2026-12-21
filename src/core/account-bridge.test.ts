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
    expect(source.origin).toBe("extension");
    expect(bookmarks).toHaveLength(3);

    // Same Google email produces identical deterministic key even if profile label changes
    const k1 = sanitizeAccountKey("chrome", "Alice@Company.dev", undefined, "A");
    const k2 = sanitizeAccountKey("chrome", "alice@company.dev", undefined, "B");
    expect(k1).toBe(k2);
  });

  test("preserves distinct syncedAt/receivedAt and uses fallbackSyncedAt for legacy payloads", () => {
    const sentAt = 1797673200000;
    const receivedAt = 1797673205000;
    const payload = parseInjectedPayload(
      JSON.stringify({
        schemaVersion: 1,
        browser: "chrome",
        profileName: "工作账号",
        accountEmail: "alice@company.dev",
        syncedAt: sentAt,
        receivedAt,
        bookmarks: sampleTree,
      }),
    );
    const { source } = buildInjectedSource(payload);
    expect(source.syncedAt).toBe(sentAt);
    expect(source.receivedAt).toBe(receivedAt);
    expect(source.lastSyncedAt).toBe(receivedAt);

    // Missing syncedAt falls back to provided fallbackSyncedAt instead of advancing to Date.now()
    const legacy = parseInjectedPayload(
      JSON.stringify({
        schemaVersion: 1,
        browser: "chrome",
        profileName: "旧快照",
        bookmarks: sampleTree,
      }),
      sentAt,
    );
    expect(legacy.syncedAt).toBe(sentAt);
    expect(legacy.receivedAt).toBe(sentAt);
  });
});
