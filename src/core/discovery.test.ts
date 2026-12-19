import { describe, expect, test } from "nsh/test";
import { discoverSources, type FsLike } from "./discovery";
import { parseLocalState, parsePreferencesAccount } from "./local-state";

function makeVirtualFs(
  files: Record<string, string>,
  dirs: Record<string, string[]>,
  deniedPrefixes: string[] = [],
): FsLike {
  const checkDenied = (p: string) => {
    if (deniedPrefixes.some((prefix) => p.startsWith(prefix))) {
      const err = new Error(`EPERM: operation not permitted, open '${p}'`) as Error & {
        code: string;
      };
      err.code = "EPERM";
      throw err;
    }
  };

  return {
    async exists(p: string) {
      checkDenied(p);
      return p in files || p in dirs;
    },
    async readFile(p: string) {
      checkDenied(p);
      if (!(p in files)) {
        const err = new Error(`ENOENT: ${p}`) as Error & { code: string };
        err.code = "ENOENT";
        throw err;
      }
      return files[p]!;
    },
    async readdir(p: string) {
      checkDenied(p);
      return dirs[p] ?? [];
    },
    async stat(p: string) {
      checkDenied(p);
      return { mtimeMs: 1797673200000 };
    },
  };
}

describe("discovery & local-state", () => {
  test("discovers multiple Chrome profiles, Chrome Beta, and falls back to Preferences for Google email", async () => {
    const home = "/Users/tester";
    const chromeRoot = `${home}/Library/Application Support/Google/Chrome`;
    const betaRoot = `${home}/Library/Application Support/Google/Chrome Beta`;
    const edgeRoot = `${home}/Library/Application Support/Microsoft Edge`;

    const vfs = makeVirtualFs(
      {
        [`${chromeRoot}/Local State`]: JSON.stringify({
          profile: {
            info_cache: {
              Default: {
                name: "个人",
                user_name: "personal@gmail.com",
                gaia_name: "Alice Personal",
              },
              "Profile 1": {
                name: "工作",
                // Deliberately missing user_name to test Preferences fallback
              },
            },
          },
        }),
        [`${chromeRoot}/Default/Bookmarks`]: '{"version":1,"roots":{}}',
        [`${chromeRoot}/Profile 1/Bookmarks`]: '{"version":1,"roots":{}}',
        [`${chromeRoot}/Profile 1/Preferences`]: JSON.stringify({
          account_info: [
            { email: "alice@company.dev", full_name: "Alice Work" },
          ],
        }),
        // Profile 2 exists on disk even though Local State didn't list it
        [`${chromeRoot}/Profile 2/Bookmarks`]: '{"version":1,"roots":{}}',
        [`${chromeRoot}/Profile 2/Preferences`]: JSON.stringify({
          profile: { name: "测试账号" },
          account_info: [{ email: "qa@company.dev" }],
        }),
        // Chrome Beta channel
        [`${betaRoot}/Default/Bookmarks`]: '{"version":1,"roots":{}}',
      },
      {
        [chromeRoot]: ["Default", "Profile 1", "Profile 2", "Crashpad"],
        [betaRoot]: ["Default"],
      },
      [edgeRoot],
    );

    const res = await discoverSources({
      platform: "macos",
      homeDir: home,
      fs: vfs,
    });

    expect(res.sources).toHaveLength(4);
    expect(res.sources.map((s) => s.id)).toEqual([
      "chrome:Default",
      "chrome:Profile 1",
      "chrome:Profile 2",
      "chrome-beta:Default",
    ]);

    expect(res.sources[0]?.account).toBe("personal@gmail.com");
    expect(res.sources[1]?.account).toBe("alice@company.dev");
    expect(res.sources[2]?.account).toBe("qa@company.dev");
    expect(res.sources[2]?.name).toBe("测试账号");
    expect(res.sources[3]?.channel).toBe("Chrome Beta");

    // EPERM on Edge is recorded gracefully without failing Chrome discovery
    expect(res.errors).toHaveLength(1);
    expect(res.errors[0]?.browser).toBe("edge");
    expect(res.errors[0]?.code).toBe("EPERM");
  });

  test("parseLocalState and parsePreferencesAccount handle malformed JSON gracefully", () => {
    expect(parseLocalState("not json")).toEqual([]);
    expect(parsePreferencesAccount("{broken")).toEqual({});
  });
});
