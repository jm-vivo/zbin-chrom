import { join } from "path";
import { describe, expect, test } from "nsh/test";
import {
  buildInjectedSource,
  buildXSource,
  flattenExtensionTree,
  formatShortProfileId,
  ingestInjectedAccount,
  loadInjectedAccounts,
  normalizeProfileId,
  parseInjectedPayload,
  readInjectedSignature,
  removeInjectedAccount,
  resolveLegacyMigrationReview,
  resolveSourceIdentity,
  sanitizeAccountKey,
  type AccountInjectPayload,
  type BridgeFsLike,
  loadImportRecoveryPoints,
  loadImportedSources,
  removeImportRecoveryPoint,
  removeImportedSource,
  saveImportRecoveryPoint,
  saveImportedSource,
  type ImportRecoveryPoint,
  type ImportedFsLike,
} from "./account-bridge";
import { fnv1aHex } from "./hash";
import { buildLibrary, findDuplicates } from "./library";
import { createIndex, search } from "./search";
import { detectAndImportFile } from "./smart-import";

function makeMemoryFs(): {
  fs: ImportedFsLike;
  files: Map<string, string>;
  dirs: Set<string>;
} {
  const files = new Map<string, string>();
  const dirs = new Set<string>();

  const memFs: ImportedFsLike = {
    async mkdir(p) {
      dirs.add(p);
    },
    async writeFile(p, data) {
      files.set(p, data);
    },
    async readFile(p) {
      const val = files.get(p);
      if (val === undefined) throw new Error(`ENOENT: ${p}`);
      return val;
    },
    async readdir(dir) {
      const prefix = dir.endsWith("/") ? dir : `${dir}/`;
      const out: string[] = [];
      for (const key of files.keys()) {
        if (key.startsWith(prefix)) {
          const rest = key.slice(prefix.length);
          if (!rest.includes("/")) out.push(rest);
        }
      }
      return out;
    },
    async exists(p) {
      return files.has(p) || dirs.has(p);
    },
    async unlink(p) {
      files.delete(p);
    },
  };

  return { fs: memFs, files, dirs };
}

function normalizePath(p: string): string {
  return p.replace(/\/+/g, "/").replace(/\/$/, "") || "/";
}

function makeMemBridgeFs(): {
  fs: BridgeFsLike;
  files: Map<string, { content: string; mtimeMs: number }>;
  dirs: Set<string>;
} {
  const files = new Map<string, { content: string; mtimeMs: number }>();
  const dirs = new Set<string>(["/"]);
  let clock = 1797673200000;

  const ensureParents = (p: string) => {
    const parts = normalizePath(p).split("/").filter(Boolean);
    let cur = "";
    for (let i = 0; i < parts.length - 1; i += 1) {
      cur += `/${parts[i]}`;
      dirs.add(cur);
    }
  };

  const fsImpl: BridgeFsLike = {
    async exists(p: string) {
      const np = normalizePath(p);
      return files.has(np) || dirs.has(np);
    },
    async readFile(p: string) {
      const np = normalizePath(p);
      const entry = files.get(np);
      if (!entry) {
        const err = new Error(`ENOENT: ${np}`) as Error & { code: string };
        err.code = "ENOENT";
        throw err;
      }
      return entry.content;
    },
    async writeFile(p: string, data: string) {
      const np = normalizePath(p);
      ensureParents(np);
      clock += 1;
      files.set(np, { content: data, mtimeMs: clock });
    },
    async readdir(p: string) {
      const np = normalizePath(p);
      if (!dirs.has(np)) {
        const err = new Error(`ENOENT: ${np}`) as Error & { code: string };
        err.code = "ENOENT";
        throw err;
      }
      const prefix = np === "/" ? "/" : `${np}/`;
      const names = new Set<string>();
      for (const fp of files.keys()) {
        if (!fp.startsWith(prefix)) continue;
        const rest = fp.slice(prefix.length);
        const seg = rest.split("/")[0];
        if (seg) names.add(seg);
      }
      for (const dp of dirs) {
        if (!dp.startsWith(prefix)) continue;
        const rest = dp.slice(prefix.length);
        const seg = rest.split("/")[0];
        if (seg) names.add(seg);
      }
      return Array.from(names).sort();
    },
    async stat(p: string) {
      const np = normalizePath(p);
      const entry = files.get(np);
      if (entry) {
        return {
          mtimeMs: entry.mtimeMs,
          size: new TextEncoder().encode(entry.content).length,
          isFile: () => true,
        };
      }
      if (dirs.has(np)) {
        return { mtimeMs: clock, size: 0, isFile: () => false };
      }
      const err = new Error(`ENOENT: ${np}`) as Error & { code: string };
      err.code = "ENOENT";
      throw err;
    },
    async mkdir(p: string) {
      const parts = normalizePath(p).split("/").filter(Boolean);
      let cur = "";
      for (const seg of parts) {
        cur += `/${seg}`;
        dirs.add(cur);
      }
    },
    async unlink(p: string) {
      const np = normalizePath(p);
      if (!files.delete(np)) {
        const err = new Error(`ENOENT: ${np}`) as Error & { code: string };
        err.code = "ENOENT";
        throw err;
      }
    },
    async rename(from: string, to: string) {
      const nf = normalizePath(from);
      const nt = normalizePath(to);
      const entry = files.get(nf);
      if (!entry) {
        const err = new Error(`ENOENT: ${nf}`) as Error & { code: string };
        err.code = "ENOENT";
        throw err;
      }
      ensureParents(nt);
      files.delete(nf);
      clock += 1;
      files.set(nt, { content: entry.content, mtimeMs: clock });
    },
  };

  return { fs: fsImpl, files, dirs };
}

function makeTree(urls: { id: string; title: string; url: string }[]) {
  return [
    {
      id: "0",
      title: "",
      children: [
        {
          id: "1",
          title: "Bookmarks bar",
          children: urls.map((u, idx) => ({
            id: u.id,
            title: u.title,
            url: u.url,
            dateAdded: 1797604200000 + idx * 1000,
          })),
        },
      ],
    },
  ];
}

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
    expect(source.identityKind).toBe("account_email");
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

  const post = {
    id: "1876543210456789012", author: "writer_1",
    text: "The full post\n" + "🌱".repeat(100), publishedAt: 1750000000123,
  };
  const xSnapshot = {
    schemaVersion: 1, browser: "edge", handle: "Me_2", syncedAt: 1797673200000,
    bookmarks: [post, { ...post, id: "123", text: "", publishedAt: 0 }],
  };

  test("loads X history under the signed-in handle and keeps complete text and exact post IDs", () => {
    const { source, bookmarks } = buildXSource(JSON.stringify(xSnapshot));
    expect(source).toMatchObject({
      origin: "x", browser: "edge", id: "ext:x_me_2", account: "@Me_2",
      name: "X · @Me_2", bookmarksPath: "https://x.com/i/bookmarks",
      lastSyncedAt: xSnapshot.syncedAt,
    });
    expect(bookmarks[0]).toMatchObject({
      sourceId: source.id, dateAdded: post.publishedAt, xPost: post,
      url: "https://x.com/writer_1/status/1876543210456789012",
      title: "@writer_1 · The full post " + "🌱".repeat(66) + "…",
    });
    expect(bookmarks[1]).toMatchObject({ title: "@writer_1 · 123", dateAdded: 0 });
    const otherBrowser = buildXSource(JSON.stringify({ ...xSnapshot, browser: "chrome", handle: "me_2" }));
    expect(otherBrowser.source.id).toBe(source.id);
    expect(otherBrowser.bookmarks[0]?.guid).toBe(bookmarks[0]?.guid);
  });

  test("loads only committed X changes, updates polling and removes the journal with the account", async () => {
    const mem = makeMemBridgeFs();
    const opts = { dataDir: "/data", fs: mem.fs };
    const path = "/data/injected/x_me_2.json";
    await mem.fs.writeFile(path, JSON.stringify(xSnapshot));
    const before = await readInjectedSignature(opts);
    const change = { ...xSnapshot, syncedAt: xSnapshot.syncedAt + 1,
      bookmarks: [{ ...post, text: "updated" }, { ...post, id: "678" }] };
    await mem.fs.writeFile(path + ".delta", JSON.stringify(change) + "\n{");
    const loaded = await loadInjectedAccounts(opts);
    expect(loaded.signature).not.toBe(before);
    expect(loaded.signature).toBe(await readInjectedSignature(opts));
    expect(loaded.sources[0]?.lastSyncedAt).toBe(change.syncedAt);
    expect(loaded.rawBookmarks.length).toBe(3);
    expect(loaded.rawBookmarks[0]?.xPost?.text).toBe("updated");
    expect(await removeInjectedAccount("ext:x_me_2", opts)).toBe(true);
    expect(await mem.fs.exists(path + ".delta")).toBe(false);
  });

  test("rejects invalid handles, non-string post IDs and malformed authors before building X links", () => {
    for (const changes of [
      { handle: "../someone" }, { browser: "other" },
      { bookmarks: [{ ...post, id: 123 }] },
      { bookmarks: [{ ...post, author: "writer/status/123" }] },
    ]) {
      expect(() => buildXSource(JSON.stringify({ ...xSnapshot, ...changes }))).toThrow();
    }
  });

  test("normalizes persistent profile IDs, formats short tags, and enforces identity priority", () => {
    expect(normalizeProfileId("  Prof_8F1C9A2E-4B7D  ")).toBe("prof_8f1c9a2e-4b7d");
    expect(normalizeProfileId("   ")).toBeUndefined();
    expect(formatShortProfileId("prof_8f1c9a2e-4b7d-4e21")).toBe("8f1c9a2e");

    // profileId takes precedence over accountId, accountEmail, and display name
    const p1 = resolveSourceIdentity({
      browser: "chrome",
      profileId: "prof_same",
      profileName: "默认账号",
    });
    const p2 = resolveSourceIdentity({
      browser: "chrome",
      profileId: "prof_same",
      accountId: "gaia-1",
      accountEmail: "alice@example.com",
      profileName: "工作配置",
    });
    expect(p1.sourceId).toBe("ext:chrome_p_prof_same");
    expect(p1.kind).toBe("profile");
    expect(p2.kind).toBe("profile");
    expect(p1.sourceId).toBe(p2.sourceId);

    // Legacy fallbacks when profileId is absent
    expect(
      resolveSourceIdentity({
        browser: "chrome",
        accountId: "gaia-1",
        accountEmail: "a@b.com",
        profileName: "A",
      }).kind,
    ).toBe("account_id");
    expect(
      resolveSourceIdentity({
        browser: "chrome",
        accountEmail: "a@b.com",
        profileName: "A",
      }).kind,
    ).toBe("account_email");
    expect(
      resolveSourceIdentity({
        browser: "chrome",
        profileName: "默认账号",
      }).kind,
    ).toBe("legacy_label");
  });

  test("Issue #17 (S10): two no-email same-name Chrome profiles alternate sync without overwriting each other", async () => {
    const mem = makeMemBridgeFs();
    const opts = { dataDir: "/data", fs: mem.fs };

    const profileA1: AccountInjectPayload = {
      schemaVersion: 2,
      browser: "chrome",
      profileId: "prof_1111aaaa-0000-4000-8000-000000000001",
      profileName: "默认账号",
      syncedAt: 1797673201000,
      bookmarks: makeTree([
        { id: "a1", title: "Profile A Docs", url: "https://a.example.com/docs" },
      ]),
    };

    const profileB1: AccountInjectPayload = {
      schemaVersion: 2,
      browser: "chrome",
      profileId: "prof_2222bbbb-0000-4000-8000-000000000002",
      profileName: "默认账号",
      syncedAt: 1797673202000,
      bookmarks: makeTree([
        { id: "b1", title: "Profile B Design", url: "https://b.example.com/design" },
      ]),
    };

    const rA1 = await ingestInjectedAccount(profileA1, opts);
    const rB1 = await ingestInjectedAccount(profileB1, opts);
    expect(rA1?.sourceId).toBeTruthy();
    expect(rB1?.sourceId).toBeTruthy();
    expect(rA1?.sourceId).not.toBe(rB1?.sourceId);
    expect(rA1?.identityKind).toBe("profile");
    expect(rB1?.identityKind).toBe("profile");

    // Alternating second round: A updates, then B updates
    const rA2 = await ingestInjectedAccount(
      {
        ...profileA1,
        syncedAt: 1797673203000,
        bookmarks: makeTree([
          { id: "a1", title: "Profile A Docs", url: "https://a.example.com/docs" },
          { id: "a2", title: "Profile A Repo", url: "https://a.example.com/repo" },
        ]),
      },
      opts,
    );
    const rB2 = await ingestInjectedAccount(
      {
        ...profileB1,
        syncedAt: 1797673204000,
        bookmarks: makeTree([
          { id: "b1", title: "Profile B Design", url: "https://b.example.com/design" },
          { id: "b2", title: "Profile B Spec", url: "https://b.example.com/spec" },
        ]),
      },
      opts,
    );

    expect(rA2?.sourceId).toBe(rA1?.sourceId);
    expect(rB2?.sourceId).toBe(rB1?.sourceId);

    const loaded = await loadInjectedAccounts(opts);
    expect(loaded.sources).toHaveLength(2);
    expect(loaded.pendingMigrations).toHaveLength(0);

    const srcA = loaded.sources.find((s) => s.id === rA1!.sourceId);
    const srcB = loaded.sources.find((s) => s.id === rB1!.sourceId);
    expect(srcA?.name).toBe("默认账号");
    expect(srcB?.name).toBe("默认账号");
    expect(srcA?.account).toBeUndefined();
    expect(srcB?.account).toBeUndefined();

    const bmA = loaded.rawBookmarks.filter((b) => b.sourceId === rA1!.sourceId);
    const bmB = loaded.rawBookmarks.filter((b) => b.sourceId === rB1!.sourceId);
    expect(bmA.map((b) => b.url)).toEqual([
      "https://a.example.com/docs",
      "https://a.example.com/repo",
    ]);
    expect(bmB.map((b) => b.url)).toEqual([
      "https://b.example.com/design",
      "https://b.example.com/spec",
    ]);
  });

  test("Issue #17 (S10): rename, reload/restart, sign-in, sign-out and re-login all track the exact same source", async () => {
    const mem = makeMemBridgeFs();
    const opts = { dataDir: "/data", fs: mem.fs };
    const pid = "prof_9999cafe-1234-4000-8000-abcdef012345";

    // 1. Initial sync with no email & default name
    const s1 = await ingestInjectedAccount(
      {
        schemaVersion: 2,
        browser: "chrome",
        profileId: pid,
        profileName: "默认账号",
        syncedAt: 1797673200000,
        bookmarks: makeTree([
          { id: "1", title: "Initial", url: "https://example.com/1" },
        ]),
      },
      opts,
    );

    // 2. User renames display name
    const s2 = await ingestInjectedAccount(
      {
        schemaVersion: 2,
        browser: "chrome",
        profileId: pid,
        profileName: "公司研发配置",
        syncedAt: 1797673210000,
        bookmarks: makeTree([
          { id: "1", title: "Initial", url: "https://example.com/1" },
          { id: "2", title: "Renamed", url: "https://example.com/2" },
        ]),
      },
      opts,
    );

    // 3. Simulated app restart reload
    const afterRestart = await loadInjectedAccounts(opts);
    expect(afterRestart.sources).toHaveLength(1);
    expect(afterRestart.sources[0]?.id).toBe(s1?.sourceId);
    expect(afterRestart.sources[0]?.name).toBe("公司研发配置");

    // 4. User signs into Google account inside the same profile
    const s3 = await ingestInjectedAccount(
      {
        schemaVersion: 2,
        browser: "chrome",
        profileId: pid,
        profileName: "公司研发配置",
        accountEmail: "dev@company.com",
        accountId: "gaia-8888",
        syncedAt: 1797673220000,
        bookmarks: makeTree([
          { id: "1", title: "Initial", url: "https://example.com/1" },
          { id: "3", title: "Signed In", url: "https://example.com/3" },
        ]),
      },
      opts,
    );

    // 5. User signs out, then signs back in
    const s4 = await ingestInjectedAccount(
      {
        schemaVersion: 2,
        browser: "chrome",
        profileId: pid,
        profileName: "公司研发配置",
        syncedAt: 1797673230000,
        bookmarks: makeTree([
          { id: "3", title: "Signed In", url: "https://example.com/3" },
        ]),
      },
      opts,
    );

    const s5 = await ingestInjectedAccount(
      {
        schemaVersion: 2,
        browser: "chrome",
        profileId: pid,
        profileName: "工作主账号",
        accountEmail: "dev@company.com",
        accountId: "gaia-8888",
        syncedAt: 1797673240000,
        bookmarks: makeTree([
          { id: "3", title: "Signed In", url: "https://example.com/3" },
          { id: "4", title: "Re-logged In", url: "https://example.com/4" },
        ]),
      },
      opts,
    );

    expect(s2?.sourceId).toBe(s1?.sourceId);
    expect(s3?.sourceId).toBe(s1?.sourceId);
    expect(s4?.sourceId).toBe(s1?.sourceId);
    expect(s5?.sourceId).toBe(s1?.sourceId);

    const finalLoaded = await loadInjectedAccounts(opts);
    expect(finalLoaded.sources).toHaveLength(1);
    expect(finalLoaded.sources[0]).toMatchObject({
      id: s1?.sourceId,
      profileId: pid,
      account: "dev@company.com",
      accountId: "gaia-8888",
      name: "工作主账号",
      identityKind: "profile",
    });
  });

  test("Issue #17 (S10): upgrades unique legacy email snapshot after preserving an untouched backup copy", async () => {
    const mem = makeMemBridgeFs();
    const opts = { dataDir: "/data", fs: mem.fs };
    const injectedDir = join("/data", "injected");
    await mem.fs.mkdir(injectedDir, { recursive: true });

    const legacyRaw = JSON.stringify({
      schemaVersion: 1,
      browser: "chrome",
      profileName: "工作",
      accountEmail: "alice@company.dev",
      syncedAt: 1797600000000,
      bookmarks: makeTree([
        { id: "old1", title: "Legacy Bookmark", url: "https://legacy.example.com" },
      ]),
    });
    const legacyKey = "chrome_oldemail1";
    const legacyPath = join(injectedDir, `${legacyKey}.json`);
    await mem.fs.writeFile(legacyPath, legacyRaw);

    const upgraded = await ingestInjectedAccount(
      {
        schemaVersion: 2,
        browser: "chrome",
        profileId: "prof_alice001-0000-4000-8000-000000000001",
        profileName: "工作",
        accountEmail: "alice@company.dev",
        accountId: "gaia-alice",
        syncedAt: 1797673250000,
        bookmarks: makeTree([
          { id: "new1", title: "Upgraded Bookmark", url: "https://upgraded.example.com" },
        ]),
      },
      opts,
    );

    expect(upgraded?.migration.status).toBe("migrated");
    expect(upgraded?.migration.migratedFrom).toEqual([`ext:${legacyKey}`]);
    expect(upgraded?.migration.backupPaths).toHaveLength(1);

    // Backup copy exists with exact untouched legacy content
    const backupPath = upgraded!.migration.backupPaths![0]!;
    expect(await mem.fs.exists(backupPath)).toBe(true);
    expect(await mem.fs.readFile(backupPath, "utf8")).toBe(legacyRaw);

    // Legacy file removed, single upgraded source exists with migratedFrom history
    expect(await mem.fs.exists(legacyPath)).toBe(false);
    const loaded = await loadInjectedAccounts(opts);
    expect(loaded.sources).toHaveLength(1);
    expect(loaded.sources[0]?.migratedFrom).toEqual([`ext:${legacyKey}`]);
    expect(loaded.pendingMigrations).toHaveLength(0);
  });

  test("Issue #17 (S10): preserves backup and does NOT auto-merge ambiguous legacy label-only snapshot until user confirms", async () => {
    const mem = makeMemBridgeFs();
    const opts = { dataDir: "/data", fs: mem.fs };
    const injectedDir = join("/data", "injected");
    await mem.fs.mkdir(injectedDir, { recursive: true });

    const legacyRaw = JSON.stringify({
      schemaVersion: 1,
      browser: "chrome",
      profileName: "默认账号",
      syncedAt: 1797600000000,
      bookmarks: makeTree([
        { id: "leg1", title: "Legacy Unnamed", url: "https://legacy-unnamed.example.com" },
      ]),
    });
    const legacyKey = "chrome_legacydft";
    const legacyPath = join(injectedDir, `${legacyKey}.json`);
    await mem.fs.writeFile(legacyPath, legacyRaw);

    // Profile A (no email, same name "默认账号") syncs
    const resA = await ingestInjectedAccount(
      {
        schemaVersion: 2,
        browser: "chrome",
        profileId: "prof_aaaa1111-0000-4000-8000-000000000001",
        profileName: "默认账号",
        syncedAt: 1797673260000,
        bookmarks: makeTree([
          { id: "a1", title: "Profile A", url: "https://a.example.com" },
        ]),
      },
      opts,
    );

    expect(resA?.migration.status).toBe("needs_review");
    expect(resA?.migration.review?.reason).toBe("legacy_label_ambiguous");
    expect(resA?.migration.review?.candidates).toHaveLength(1);
    expect(resA?.migration.backupPaths).toHaveLength(1);
    expect(await mem.fs.readFile(resA!.migration.backupPaths![0]!, "utf8")).toBe(legacyRaw);

    // Legacy file MUST still exist (not auto-merged!)
    expect(await mem.fs.exists(legacyPath)).toBe(true);

    // Profile B (no email, same name "默认账号") also syncs
    const resB = await ingestInjectedAccount(
      {
        schemaVersion: 2,
        browser: "chrome",
        profileId: "prof_bbbb2222-0000-4000-8000-000000000002",
        profileName: "默认账号",
        syncedAt: 1797673270000,
        bookmarks: makeTree([
          { id: "b1", title: "Profile B", url: "https://b.example.com" },
        ]),
      },
      opts,
    );

    expect(resB?.migration.status).toBe("needs_review");
    expect(resB?.sourceId).not.toBe(resA?.sourceId);

    const loadedBefore = await loadInjectedAccounts(opts);
    expect(loadedBefore.sources).toHaveLength(3);
    expect(loadedBefore.pendingMigrations).toHaveLength(2);
    expect(await readInjectedSignature(opts)).toContain("migrations:");

    // User chooses "keep_separate" on Profile B
    const keepRes = await resolveLegacyMigrationReview(
      {
        reviewId: resB!.migration.review!.id,
        legacySourceId: `ext:${legacyKey}`,
        action: "keep_separate",
      },
      opts,
    );
    expect(keepRes.ok).toBe(true);
    expect(await mem.fs.exists(legacyPath)).toBe(true);

    // Re-syncing Profile B does NOT re-trigger the dismissed legacy review
    const resBAgain = await ingestInjectedAccount(
      {
        schemaVersion: 2,
        browser: "chrome",
        profileId: "prof_bbbb2222-0000-4000-8000-000000000002",
        profileName: "默认账号",
        syncedAt: 1797673280000,
        bookmarks: makeTree([
          { id: "b1", title: "Profile B", url: "https://b.example.com" },
        ]),
      },
      opts,
    );
    expect(resBAgain?.migration.status).toBe("none");

    // User confirms Profile A owns the legacy snapshot ("claim")
    const claimRes = await resolveLegacyMigrationReview(
      {
        reviewId: resA!.migration.review!.id,
        legacySourceId: `ext:${legacyKey}`,
        action: "claim",
      },
      opts,
    );
    expect(claimRes.ok).toBe(true);
    expect(await mem.fs.exists(legacyPath)).toBe(false);
    expect(await mem.fs.exists(claimRes.backupPath!)).toBe(true);

    const loadedAfter = await loadInjectedAccounts(opts);
    expect(loadedAfter.sources).toHaveLength(2);
    expect(loadedAfter.pendingMigrations).toHaveLength(0);
    const claimedTarget = loadedAfter.sources.find((s) => s.id === resA!.sourceId);
    expect(claimedTarget?.migratedFrom).toEqual([`ext:${legacyKey}`]);

    // Removing a source cleans disk cleanly
    const removed = await removeInjectedAccount(resB!.sourceId, opts);
    expect(removed).toBe(true);
    const afterRemove = await loadInjectedAccounts(opts);
    expect(afterRemove.sources).toHaveLength(1);
  });

  test("Issue #17 (S10): flags multiple same-email legacy files, accountId conflicts, and post-signin legacy matches for review", async () => {
    // Case A: Multiple legacy snapshots sharing the same email -> never auto-merge
    const memMulti = makeMemBridgeFs();
    const optsMulti = { dataDir: "/multi", fs: memMulti.fs };
    const injMulti = join("/multi", "injected");
    await memMulti.fs.mkdir(injMulti, { recursive: true });
    await memMulti.fs.writeFile(
      join(injMulti, "chrome_dup1.json"),
      JSON.stringify({
        schemaVersion: 1,
        browser: "chrome",
        profileName: "Work 1",
        accountEmail: "dup@example.com",
        syncedAt: 1000,
        bookmarks: makeTree([{ id: "1", title: "One", url: "https://one.example.com" }]),
      }),
    );
    await memMulti.fs.writeFile(
      join(injMulti, "chrome_dup2.json"),
      JSON.stringify({
        schemaVersion: 1,
        browser: "chrome",
        profileName: "Work 2",
        accountEmail: "dup@example.com",
        syncedAt: 2000,
        bookmarks: makeTree([{ id: "2", title: "Two", url: "https://two.example.com" }]),
      }),
    );

    const resMulti = await ingestInjectedAccount(
      {
        schemaVersion: 2,
        browser: "chrome",
        profileId: "prof_multi001",
        profileName: "Work",
        accountEmail: "dup@example.com",
        syncedAt: 3000,
        bookmarks: makeTree([{ id: "3", title: "Three", url: "https://three.example.com" }]),
      },
      optsMulti,
    );
    expect(resMulti?.migration.status).toBe("needs_review");
    expect(resMulti?.migration.review?.reason).toBe("multiple_account_email");
    expect(resMulti?.migration.review?.candidates).toHaveLength(2);
    expect(await memMulti.fs.exists(join(injMulti, "chrome_dup1.json"))).toBe(true);
    expect(await memMulti.fs.exists(join(injMulti, "chrome_dup2.json"))).toBe(true);

    // Case B: Email matches, but accountId conflicts -> never auto-merge
    const memConflict = makeMemBridgeFs();
    const optsConflict = { dataDir: "/conflict", fs: memConflict.fs };
    const injConflict = join("/conflict", "injected");
    await memConflict.fs.mkdir(injConflict, { recursive: true });
    await memConflict.fs.writeFile(
      join(injConflict, "chrome_oldaid.json"),
      JSON.stringify({
        schemaVersion: 1,
        browser: "chrome",
        profileName: "Corp",
        accountEmail: "team@example.com",
        accountId: "gaia-old-account",
        syncedAt: 1000,
        bookmarks: makeTree([{ id: "1", title: "Old", url: "https://old.example.com" }]),
      }),
    );

    const resConflict = await ingestInjectedAccount(
      {
        schemaVersion: 2,
        browser: "chrome",
        profileId: "prof_conflict01",
        profileName: "Corp",
        accountEmail: "team@example.com",
        accountId: "gaia-different-account",
        syncedAt: 2000,
        bookmarks: makeTree([{ id: "2", title: "New", url: "https://new.example.com" }]),
      },
      optsConflict,
    );
    expect(resConflict?.migration.status).toBe("needs_review");
    expect(resConflict?.migration.review?.reason).toBe("account_id_conflict");
    expect(await memConflict.fs.exists(join(injConflict, "chrome_oldaid.json"))).toBe(true);

    // Case C: Profile already existed signed-out, later logs in matching a legacy email snapshot
    const memPost = makeMemBridgeFs();
    const optsPost = { dataDir: "/post", fs: memPost.fs };
    const injPost = join("/post", "injected");
    await memPost.fs.mkdir(injPost, { recursive: true });
    await memPost.fs.writeFile(
      join(injPost, "chrome_oldsignin.json"),
      JSON.stringify({
        schemaVersion: 1,
        browser: "chrome",
        profileName: "Existing",
        accountEmail: "relogin@example.com",
        syncedAt: 1000,
        bookmarks: makeTree([{ id: "1", title: "Old", url: "https://old.example.com" }]),
      }),
    );

    const firstAnon = await ingestInjectedAccount(
      {
        schemaVersion: 2,
        browser: "chrome",
        profileId: "prof_anon_then_login",
        profileName: "本地配置",
        syncedAt: 2000,
        bookmarks: makeTree([{ id: "2", title: "Anon", url: "https://anon.example.com" }]),
      },
      optsPost,
    );
    expect(firstAnon?.migration.status).toBe("none");

    const afterSignIn = await ingestInjectedAccount(
      {
        schemaVersion: 2,
        browser: "chrome",
        profileId: "prof_anon_then_login",
        profileName: "本地配置",
        accountEmail: "relogin@example.com",
        syncedAt: 3000,
        bookmarks: makeTree([{ id: "3", title: "Signed", url: "https://signed.example.com" }]),
      },
      optsPost,
    );
    expect(afterSignIn?.sourceId).toBe(firstAnon?.sourceId);
    expect(afterSignIn?.migration.status).toBe("needs_review");
    expect(afterSignIn?.migration.review?.reason).toBe("existing_profile_account_match");
    expect(await memPost.fs.exists(join(injPost, "chrome_oldsignin.json"))).toBe(true);
  });

  test("Issue #45: email, account ID and profile snapshots count once before and after a changed sync", async () => {
    const { fs } = makeMemBridgeFs();
    const opts = { dataDir: "/copies", fs };
    const dir = "/copies/injected";
    const legacy: AccountInjectPayload = {
      schemaVersion: 1, browser: "chrome", profileName: "Work",
      accountId: "google-45", accountEmail: "Work@Example.com", syncedAt: 1,
      bookmarks: makeTree([{ id: "7", title: "Work", url: "https://work.example.com" }]),
    };
    const old = JSON.stringify(legacy);
    const recent = JSON.stringify({ ...legacy, accountEmail: " work@example.com ", syncedAt: 2 });
    await fs.writeFile(join(dir, "chrome_email.json"), old);
    await fs.writeFile(join(dir, "chrome_aid.json"), recent);
    const before = await loadInjectedAccounts(opts);
    expect(before.sources.map(s => s.id)).toEqual(["ext:chrome_aid"]);
    expect(before.rawBookmarks).toHaveLength(1);

    const profile: AccountInjectPayload = {
      ...legacy, schemaVersion: 2, profileId: "prof_issue45", syncedAt: 3,
    };
    // Visiting a bookmark updates dateLastUsed, and a new sibling shifts its index.
    const visited = { ...legacy.bookmarks[0]!.children![0]!.children![0]!, dateLastUsed: 42 };
    profile.bookmarks = [{ id: "0", title: "", children: [
      { id: "1", title: "Bookmarks bar", children: [
        { id: "9", title: "Extra", url: "https://extra.example.com" }, visited,
      ] },
    ] }];
    const key = "chrome_p_prof_issue45";
    await fs.writeFile(join(dir, key + ".json"), JSON.stringify(profile));
    await fs.writeFile(join(dir, "migrations/state.json"), JSON.stringify({
      schemaVersion: 1, dismissedPairs: [], pending: [{
        id: "mig:" + key, targetStorageKey: key, reason: "multiple_account_id",
        candidates: [{ storageKey: "chrome_email" }, { storageKey: "chrome_aid" }],
      }],
    }));
    const loaded = await loadInjectedAccounts(opts);
    expect(loaded.sources.map(s => s.id)).toEqual(["ext:" + key]);
    expect(loaded.signature).toBe(await readInjectedSignature(opts));
    expect(loaded.pendingMigrations).toHaveLength(0);
    const items = buildLibrary(loaded.rawBookmarks);
    expect(items).toHaveLength(2);
    expect(items.find(i => i.title === "Work")?.occurrences.map(o => o.sourceId)).toEqual(["ext:" + key]);
    expect(items.find(i => i.title === "Work")?.dateLastUsed).toBe(42);
    expect(findDuplicates(items)).toHaveLength(0);

    // A real edit can arrive before the first sync with the fixed receiver.
    const changed = { ...profile, syncedAt: 4, bookmarks: makeTree([
      { id: "8", title: "New", url: "https://new.example.com" },
    ]) };
    const result = await ingestInjectedAccount(changed, opts);
    expect(result?.migration.status).toBe("migrated");
    expect(result?.migration.migratedFrom?.sort()).toEqual(["ext:chrome_aid", "ext:chrome_email"]);
    const backups = await Promise.all(result!.migration.backupPaths!.map(p => fs.readFile(p, "utf8")));
    expect(backups.sort()).toEqual([old, recent].sort());
    expect((await ingestInjectedAccount(changed, opts))?.migration.status).toBe("none");
    const reloaded = await loadInjectedAccounts(opts);
    expect(reloaded.sources).toHaveLength(1);
    expect(reloaded.rawBookmarks.map(b => b.title)).toEqual(["New"]);
    expect(reloaded.pendingMigrations).toHaveLength(0);
    expect(await fs.readdir(dir)).toEqual([key + ".json", "legacy-backup", "migrations"]);
  });

  test("Issue #45: backup failure on the second alias leaves both originals and the profile untouched", async () => {
    const { fs } = makeMemBridgeFs();
    const opts = { dataDir: "/failure", fs };
    const base: AccountInjectPayload = {
      schemaVersion: 1, browser: "chrome", profileName: "Work", syncedAt: 1,
      accountEmail: "work@example.com",
      bookmarks: makeTree([{ id: "7", title: "Work", url: "https://work.example.com" }]),
    };
    const raw = JSON.stringify(base);
    for (const key of ["chrome_a", "chrome_b"]) await fs.writeFile("/failure/injected/" + key + ".json", raw);
    const write = fs.writeFile;
    fs.writeFile = async (path, data) => {
      if (path.includes("/legacy-backup/chrome_b_")) throw new Error("disk full");
      await write(path, data);
    };
    const next = { ...base, schemaVersion: 2 as const, profileId: "prof_45", accountId: "gaia-one" };
    let error = "";
    try {
      await ingestInjectedAccount(next, opts);
    } catch (err) {
      error = (err as Error).message;
    }
    expect(error).toBe("disk full");
    expect(await fs.exists("/failure/injected/chrome_p_prof_45.json")).toBe(false);
    for (const key of ["chrome_a", "chrome_b"]) {
      expect(await fs.readFile("/failure/injected/" + key + ".json", "utf8")).toBe(raw);
    }
    fs.writeFile = write;
    expect((await ingestInjectedAccount(next, opts))?.migration.backupPaths).toHaveLength(2);
  });

  test("Issue #45: identical trees cannot override account conflicts, profiles or keep-separate decisions", async () => {
    const { fs } = makeMemBridgeFs();
    const opts = { dataDir: "/distinct", fs };
    const dir = "/distinct/injected";
    const snapshot: AccountInjectPayload = {
      schemaVersion: 1, browser: "chrome", profileName: "Work", syncedAt: 1,
      accountId: "gaia-one", accountEmail: "work@example.com",
      bookmarks: makeTree([{ id: "7", title: "Work", url: "https://work.example.com" }]),
    };
    const put = (key: string, fields: Partial<AccountInjectPayload>) =>
      fs.writeFile(join(dir, key + ".json"), JSON.stringify({ ...snapshot, ...fields }));
    await put("chrome_keep", {});
    await put("chrome_p_prof_first", { schemaVersion: 2, profileId: "prof_first" });
    await fs.writeFile(join(dir, "migrations/state.json"), JSON.stringify({
      pending: [], dismissedPairs: ["chrome_p_prof_first::chrome_keep"],
    }));
    expect((await loadInjectedAccounts(opts)).sources).toHaveLength(2);
    await put("chrome_conflict", { accountId: "gaia-two" });
    await put("edge_other", { browser: "edge" });
    await put("chrome_different", {
      bookmarks: makeTree([{ id: "7", title: "Different", url: "https://work.example.com" }]),
    });
    const profile = { ...snapshot, schemaVersion: 2 as const, profileId: "prof_first" };
    expect((await ingestInjectedAccount(profile, opts))?.migration.status).toBe("needs_review");
    expect((await loadInjectedAccounts(opts)).sources).toHaveLength(5);
    await put("chrome_p_prof_second", { schemaVersion: 2, profileId: "prof_second" });
    expect((await loadInjectedAccounts(opts)).sources).toHaveLength(6);
  });

  test("Issue #45: removing a source before sync archives its copies without reviving them on reload", async () => {
    const { fs } = makeMemBridgeFs();
    const opts = { dataDir: "/remove", fs };
    const dir = "/remove/injected";
    const legacy = {
      schemaVersion: 1, browser: "chrome", profileName: "Work", syncedAt: 1,
      accountEmail: "work@example.com", accountId: "google-45",
      bookmarks: makeTree([{ id: "7", title: "Work", url: "https://work.example.com" }]),
    };
    await fs.writeFile(join(dir, "chrome_old.json"), JSON.stringify(legacy));
    await fs.writeFile(join(dir, "chrome_p_prof_45.json"),
      JSON.stringify({ ...legacy, schemaVersion: 2, profileId: "prof_45" }));
    await fs.writeFile(join(dir, "chrome_other.json"), JSON.stringify({ ...legacy, accountId: "other" }));
    expect(await removeInjectedAccount("ext:chrome_p_prof_45", opts)).toBe(true);
    expect((await loadInjectedAccounts(opts)).sources.map(s => s.id)).toEqual(["ext:chrome_other"]);
    const backup = (await fs.readdir(join(dir, "legacy-backup")))[0]!;
    expect(await fs.readFile(join(dir, "legacy-backup", backup), "utf8")).toBe(JSON.stringify(legacy));
  });

  test("T7 persistence: two same-name same-header different-body HTML files persist separately and both remain searchable after reload", async () => {
    const testDir = "/virtual-data-dir/t7";
    const { fs: memFs } = makeMemoryFs();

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

    const workHtml = `${sharedHeader}
  <DT><A HREF="https://work.internal.dev/q4-plan" ADD_DATE="1797604200">工作内部规划</A>
  <DT><A HREF="https://github.com/shared/hub" ADD_DATE="1797604201">Shared Hub</A>
</DL><p>`;
    const personalHtml = `${sharedHeader}
  <DT><A HREF="https://personal.life.dev/coffee" ADD_DATE="1797604300">私人手冲咖啡指南</A>
  <DT><A HREF="https://github.com/shared/hub" ADD_DATE="1797604301">Shared Hub</A>
</DL><p>`;

    const work = detectAndImportFile("/Users/alice/work/bookmarks.html", workHtml);
    const personal = detectAndImportFile(
      "/Users/alice/personal/bookmarks.html",
      personalHtml,
    );

    const workPath = await saveImportedSource(
      work.source!,
      work.bookmarks,
      testDir,
      memFs,
    );
    const personalPath = await saveImportedSource(
      {
        ...personal.source!,
        name: `${personal.source!.name} (personal)`,
      },
      personal.bookmarks,
      testDir,
      memFs,
    );

    expect(workPath).not.toBeNull();
    expect(personalPath).not.toBeNull();
    expect(workPath).not.toBe(personalPath);

    // Simulate restart: reload from disk and search both unique records
    const reloaded = await loadImportedSources(testDir, memFs);
    expect(reloaded.sources).toHaveLength(2);
    expect(reloaded.rawBookmarks).toHaveLength(4);

    const library = buildLibrary(reloaded.rawBookmarks, {});
    const index = createIndex(library, reloaded.sources);

    const workHits = search(index, "工作内部规划");
    expect(workHits).toHaveLength(1);
    expect(workHits[0]?.item.url).toBe("https://work.internal.dev/q4-plan");

    const personalHits = search(index, "私人手冲咖啡指南");
    expect(personalHits).toHaveLength(1);
    expect(personalHits[0]?.item.url).toBe("https://personal.life.dev/coffee");

    const sharedHits = search(index, "Shared Hub");
    expect(sharedHits).toHaveLength(1);
    expect(sharedHits[0]?.item.occurrences).toHaveLength(2);

    // Clean up legacy fnv1a file if present & verify removal deletes persisted snapshot
    const legacyFile = join(
      testDir,
      "imported",
      `${fnv1aHex(work.source!.id)}.json`,
    );
    await memFs.writeFile(
      legacyFile,
      JSON.stringify({
        schemaVersion: 1,
        source: work.source!,
        bookmarks: work.bookmarks,
      }),
    );
    await saveImportedSource(work.source!, work.bookmarks, testDir, memFs);
    expect(await memFs.exists(legacyFile)).toBe(false);

    expect(await removeImportedSource(work.source!.id, testDir, memFs)).toBe(true);
    const afterRemove = await loadImportedSources(testDir, memFs);
    expect(afterRemove.sources).toHaveLength(1);
    expect(afterRemove.sources[0]?.id).toBe(personal.source!.id);
  });

  test("persists, prunes, loads, and removes import recovery points", async () => {
    const testDir = "/virtual-data-dir/recovery";
    const { fs: memFs } = makeMemoryFs();

    const makePoint = (seq: number): ImportRecoveryPoint => ({
      id: `rec_${seq}`,
      schemaVersion: 1,
      createdAt: 1797600000000 + seq * 1000,
      reason: "replace-imported-source",
      replacedSource: {
        id: `imported:html-old-${seq}`,
        browser: "chrome",
        profileDir: "work",
        name: `Work ${seq}`,
        origin: "imported",
        bookmarksPath: "imported://bookmarks.html",
        enabled: true,
      },
      replacedBookmarks: [
        {
          sourceId: `imported:html-old-${seq}`,
          guid: `g-${seq}`,
          title: `Old Bookmark ${seq}`,
          url: `https://old${seq}.example.com`,
          folderPath: ["Work"],
          dateAdded: 1797600000000,
        },
      ],
      replacementSourceId: `imported:html-new-${seq}`,
      replacementSourceName: `Work ${seq}`,
      addedCount: 2,
      removedCount: 1,
      updatedCount: 0,
      unchangedCount: 0,
    });

    await saveImportRecoveryPoint(makePoint(1), testDir, 2, memFs);
    await saveImportRecoveryPoint(makePoint(2), testDir, 2, memFs);
    await saveImportRecoveryPoint(makePoint(3), testDir, 2, memFs);

    const loaded = await loadImportRecoveryPoints(testDir, memFs);
    expect(loaded).toHaveLength(2);
    expect(loaded.map((p) => p.id)).toEqual(["rec_3", "rec_2"]);
    expect(loaded[0]?.replacedBookmarks[0]?.title).toBe("Old Bookmark 3");

    expect(await removeImportRecoveryPoint("rec_3", testDir, memFs)).toBe(true);
    const remaining = await loadImportRecoveryPoints(testDir, memFs);
    expect(remaining.map((p) => p.id)).toEqual(["rec_2"]);
  });

  test("readInjectedSignature matches loadInjectedAccounts identically with fractional sub-ms mtimeMs (macOS APFS)", async () => {
    const { fs: memFs, files } = makeMemBridgeFs();
    const opts = { dataDir: "/apfs", fs: memFs };
    const dir = "/apfs/injected";
    const chromeFile = join(dir, "chrome_p_prof_apfs.json");
    const xBaseFile = join(dir, "x_zbin.json");
    const xDeltaFile = join(dir, "x_zbin.json.delta");
    const migrationFile = join(dir, "migrations", "state.json");

    await memFs.writeFile(
      chromeFile,
      JSON.stringify({
        schemaVersion: 2,
        browser: "chrome",
        profileId: "prof_apfs",
        profileName: "APFS Profile",
        accountEmail: "apfs@example.com",
        syncedAt: 1797700000000,
        bookmarks: makeTree([{ id: "1", title: "APFS", url: "https://apfs.example.com" }]),
      }),
    );
    await memFs.writeFile(
      xBaseFile,
      JSON.stringify({
        schemaVersion: 1,
        handle: "zbin",
        browser: "chrome",
        syncedAt: 1797700001000,
        bookmarks: [{ id: "100", author: "alice", text: "Hello APFS", publishedAt: 1797700001000 }],
      }),
    );
    await memFs.writeFile(
      xDeltaFile,
      JSON.stringify({
        schemaVersion: 1,
        handle: "zbin",
        browser: "chrome",
        syncedAt: 1797700002000,
        bookmarks: [{ id: "101", author: "bob", text: "Delta APFS", publishedAt: 1797700002000 }],
      }) + "\n",
    );
    await memFs.writeFile(
      migrationFile,
      JSON.stringify({ schemaVersion: 1, pending: [], dismissedPairs: [] }),
    );

    // Inject fractional sub-millisecond mtimeMs values like macOS APFS returns
    files.get(chromeFile)!.mtimeMs = 1797764794197.7891;
    files.get(xBaseFile)!.mtimeMs = 1797764794210.4562;
    files.get(xDeltaFile)!.mtimeMs = 1797764794300.9994;
    files.get(migrationFile)!.mtimeMs = 1797764794400.1235;

    const sig = await readInjectedSignature(opts);
    const loaded = await loadInjectedAccounts(opts);
    expect(sig).not.toBe("");
    expect(loaded.signature).toBe(sig);
    expect(sig).not.toMatch(/:\d+\.\d+:/);

    // Even if X base JSON is corrupted while a .delta exists, signatures stay identical (no polling loop)
    files.get(xBaseFile)!.content = "{corrupted";
    const sigBroken = await readInjectedSignature(opts);
    const loadedBroken = await loadInjectedAccounts(opts);
    expect(loadedBroken.errors.length).toBeGreaterThan(0);
    expect(loadedBroken.signature).toBe(sigBroken);
  });
});
