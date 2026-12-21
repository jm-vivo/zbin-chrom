import fs from "fs/promises";
import { join } from "path";
import process from "process";
import { describe, expect, test } from "nsh/test";
import {
  loadSourceAliases,
  sanitizeSourceAliases,
  saveSourceAliases,
} from "./persistence";
import {
  buildSourceDisplayList,
  maskEmail,
  resolveSourceTitle,
} from "./source-display";
import type { Source } from "./types";

describe("source-display", () => {
  test("masks short, standard, and very long email addresses cleanly", () => {
    expect(maskEmail("a@b.com")).toBe("a***@b.com");
    expect(maskEmail("bob@work.dev")).toBe("b***@work.dev");
    expect(maskEmail("alice@company.dev")).toBe("al***@company.dev");
    expect(maskEmail("zbin.personal@gmail.com")).toBe("zbi***al@gmail.com");

    const longEmail =
      "very.long.enterprise.engineering.account.name+work@subsidiary.example-company.co.uk";
    const maskedLong = maskEmail(longEmail);
    expect(maskedLong).toBe("ver***rk@subsidiary…pany.co.uk");
    expect(maskedLong).not.toBe(longEmail);
    expect(maskedLong.length).toBeLessThan(36);
  });

  test("distinguishes long email, same-name, and no-email accounts with no duplicate email, sync://, or port", () => {
    const longA =
      "very.long.enterprise.engineering.account.01@subsidiary.example-company.co.uk";
    const longB =
      "very.long.enterprise.engineering.account.02@subsidiary.example-company.co.uk";

    const sources: Source[] = [
      {
        id: "ext:chrome_long1",
        browser: "chrome",
        profileDir: "extension",
        name: longA,
        account: longA,
        origin: "extension",
        bookmarksPath: "sync://chrome/chrome_long1",
        enabled: true,
      },
      {
        id: "ext:chrome_long2",
        browser: "chrome",
        profileDir: "extension",
        name: longB,
        account: longB,
        origin: "extension",
        bookmarksPath: "sync://chrome/chrome_long2",
        enabled: true,
      },
      {
        id: "ext:chrome_same1",
        browser: "chrome",
        profileDir: "工作",
        name: "工作",
        account: "alice@company.dev",
        origin: "extension",
        bookmarksPath: "sync://chrome/chrome_same1",
        enabled: true,
      },
      {
        id: "ext:chrome_same2",
        browser: "chrome",
        profileDir: "工作",
        name: "工作",
        account: "bob@company.dev",
        origin: "extension",
        bookmarksPath: "sync://chrome/chrome_same2",
        enabled: true,
      },
      {
        id: "ext:chrome_noemail1",
        browser: "chrome",
        profileDir: "extension",
        name: "临时窗口",
        origin: "extension",
        bookmarksPath: "sync://chrome/chrome_noemail1",
        enabled: true,
      },
      {
        id: "ext:chrome_noemail2",
        browser: "chrome",
        profileDir: "extension",
        name: "临时窗口",
        origin: "extension",
        bookmarksPath: "sync://chrome/chrome_noemail2",
        enabled: true,
      },
      {
        id: "brave:Default",
        browser: "brave",
        profileDir: "Default",
        name: "测试",
        origin: "local",
        bookmarksPath: "~/Library/Application Support/BraveSoftware/Brave-Browser/Default/Bookmarks",
        enabled: true,
      },
    ];

    const list = buildSourceDisplayList(sources);
    expect(list).toHaveLength(7);

    // Every source gets a distinct badge text code (C1..C6, B1)
    const badgeTexts = new Set(list.map((x) => x.badgeText));
    expect(badgeTexts.size).toBe(7);

    // Sibling Chrome accounts do not share the same color tone
    expect(list[0]!.tone).not.toBe(list[1]!.tone);
    expect(list[2]!.tone).not.toBe(list[3]!.tone);
    expect(list[4]!.tone).not.toBe(list[5]!.tone);

    // Long email accounts are masked in title, never leak full email, and are not repeated in subtitle
    expect(list[0]!.displayName).not.toBe(longA);
    expect(list[0]!.displayName).toContain("***");
    expect(list[0]!.displayName).not.toBe(list[1]!.displayName);
    expect(list[0]!.subtitle).not.toContain(longA);
    expect(list[0]!.subtitle).not.toContain(list[0]!.displayName);

    // Same-name accounts with different emails have explicit disambiguators and unique subtitles
    expect(list[2]!.displayName).toBe("工作");
    expect(list[3]!.displayName).toBe("工作");
    expect(list[2]!.disambiguator).toBe("账号 1");
    expect(list[3]!.disambiguator).toBe("账号 2");
    expect(list[2]!.subtitle).toContain("al***@company.dev");
    expect(list[3]!.subtitle).toContain("b***@company.dev");

    // Same-name accounts with NO email remain distinguishable via fallback hash tags
    expect(list[4]!.missingEmail).toBe(true);
    expect(list[5]!.missingEmail).toBe(true);
    expect(list[4]!.subtitle).toContain("未绑定邮箱");
    expect(list[5]!.subtitle).toContain("未绑定邮箱");
    expect(list[4]!.subtitle).not.toBe(list[5]!.subtitle);

    // Local profile without email shows profileDir cleanly
    expect(list[6]!.missingEmail).toBe(true);
    expect(list[6]!.subtitle).toContain("未绑定邮箱 · Default");

    // No default row contains internal sync:// protocol or port number
    for (const item of list) {
      expect(item.displayName).not.toContain("sync://");
      expect(item.subtitle).not.toContain("sync://");
      expect(item.subtitle).not.toContain("49271");
      expect(item.accessibilityLabel).not.toContain("sync://");
    }
  });

  test("resolves custom alias over raw email and falls back cleanly when blank", () => {
    const src = {
      name: "alice@company.dev",
      account: "alice@company.dev",
    };
    const withAlias = resolveSourceTitle(src, "  公司主号  ");
    expect(withAlias).toEqual({ title: "公司主号", hasCustomAlias: true });

    const blankAlias = resolveSourceTitle(src, "   ");
    expect(blankAlias).toEqual({
      title: "al***@company.dev",
      hasCustomAlias: false,
    });

    const unnamed = resolveSourceTitle({ name: "  " }, "", "Unnamed");
    expect(unnamed).toEqual({ title: "Unnamed", hasCustomAlias: false });
  });

  test("sanitizes, saves, and loads persisted source aliases", async () => {
    expect(
      sanitizeSourceAliases({
        "ext:chrome_a": "  工作号  ",
        "ext:chrome_b": "   ",
        "": "ignored",
        bad: 123,
      }),
    ).toEqual({
      "ext:chrome_a": "工作号",
    });

    if (process.dataDir) {
      const tmpDir = join(
        process.dataDir,
        `test-aliases-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      );
      await fs.mkdir(tmpDir, { recursive: true });
      try {
        const saved = await saveSourceAliases(
          {
            "ext:chrome_a": "公司主号",
            "ext:chrome_b": "  个人账号  ",
            "ext:chrome_empty": "   ",
          },
          tmpDir,
        );
        expect(saved).toBe(true);

        const loaded = await loadSourceAliases(tmpDir);
        expect(loaded).toEqual({
          "ext:chrome_a": "公司主号",
          "ext:chrome_b": "个人账号",
        });
      } finally {
        await fs.unlink(join(tmpDir, "source-aliases.json")).catch(() => {});
        await fs.rmdir(tmpDir).catch(() => {});
      }
    } else {
      expect(await saveSourceAliases({ a: "b" }, null)).toBe(false);
      expect(await loadSourceAliases(null)).toEqual({});
    }
  });
});
