import { setLocale } from "nsh/i18n";
import { beforeEach, describe, expect, test } from "nsh/test";
import { join } from "path";
import {
  buildProviderDiagnosticsText,
  createDefaultProviderInstances,
  createProviderInstance,
  parsePersistedProviderInstances,
  serializeProviderInstancesForDisk,
  stripProviderSecrets,
  type AiProviderInstance,
} from "./ai-providers";
import { exportBackupJson } from "./backup";
import {
  createCredentialManager,
  createCredentialRef,
  createMockCredentialBackend,
  isValidCredentialRef,
  redactSecrets,
  sanitizeUrlForDisplay,
} from "./credential-store";
import {
  loadAndMigrateProviderInstances,
  loadProviderInstances,
  saveProviderInstances,
  type PersistenceFs,
} from "./persistence";

// Simulated test values only (never real credentials)
const MOCK_KEY_A = "sk-mock-alpha-1234567890abcdef";
const MOCK_KEY_B = "sk-mock-beta-9988776655443322";
const MOCK_KEY_SESSION = "sk-mock-session-only-77665544";
const MOCK_KEY_LEGACY_1 = "sk-mock-legacy-migrate-11112222";
const MOCK_KEY_LEGACY_2 = "sk-mock-legacy-failed-33334444";
const MOCK_CUSTOM_SECRET = "mock-custom-gateway-token-xyz789";

const DATA_DIR = "/virtual/app-data";
const PROVIDERS_PATH = join(DATA_DIR, "ai-providers.json");

function createVirtualFs(initial?: Record<string, string>) {
  const files = new Map<string, string>(Object.entries(initial ?? {}));
  let writeCount = 0;

  const fsImpl: PersistenceFs = {
    exists: async path => files.has(path),
    readdir: async () => [...files.keys()],
    stat: async path => ({size: files.get(path)?.length ?? 0, mtimeMs: 0}),
    async readFile(path: string) {
      if (!files.has(path)) {
        const err = new Error(`ENOENT: ${path}`) as Error & { code: string };
        err.code = "ENOENT";
        throw err;
      }
      return files.get(path)!;
    },
    async writeFile(path: string, data: string) {
      files.set(path, data);
    },
    async mkdir() {
      // Virtual dir creation always succeeds
    },
    async rename(from: string, to: string) {
      const content = files.get(from);
      if (content === undefined) {
        const err = new Error(`ENOENT: ${from}`) as Error & { code: string };
        err.code = "ENOENT";
        throw err;
      }
      files.delete(from);
      files.set(to, content);
      writeCount += 1;
    },
    async unlink(path: string) {
      files.delete(path);
    },
  };

  return {
    fs: fsImpl,
    files,
    getWriteCount: () => writeCount,
  };
}

beforeEach(() => {
  setLocale("zh-CN");
});

describe("Issue #24 (A03): credential-store, persistence & migration", () => {
  test("validates opaque credential references and rejects plaintext keys or unsafe values", () => {
    const ref1 = createCredentialRef("api");
    const ref2 = createCredentialRef("api");
    expect(ref1).not.toBe(ref2);
    expect(isValidCredentialRef(ref1)).toBe(true);
    expect(isValidCredentialRef(ref2)).toBe(true);
    expect(ref1).not.toContain("sk-");

    expect(isValidCredentialRef(MOCK_KEY_A)).toBe(false);
    expect(isValidCredentialRef("")).toBe(false);
    expect(isValidCredentialRef("ai-provider:../etc/passwd")).toBe(false);
    expect(isValidCredentialRef("ai-provider:api:has spaces")).toBe(false);
    expect(isValidCredentialRef(null)).toBe(false);
  });

  test("redacts explicit secrets, URL credentials, Bearer headers, and JSON fields", () => {
    const raw = [
      `Authorization: Bearer ${MOCK_KEY_A}`,
      `x-api-key: ${MOCK_CUSTOM_SECRET}`,
      `endpoint=https://alice:${MOCK_CUSTOM_SECRET}@gateway.example.test/v1?api_key=${MOCK_KEY_B}`,
      `payload={"apiKey":"${MOCK_KEY_A}","token":"${MOCK_CUSTOM_SECRET}"}`,
      `echoed=${encodeURIComponent(MOCK_CUSTOM_SECRET)}`,
    ].join("\n");

    const redacted = redactSecrets(raw, [MOCK_KEY_A, MOCK_KEY_B, MOCK_CUSTOM_SECRET]);
    expect(redacted).not.toContain(MOCK_KEY_A);
    expect(redacted).not.toContain(MOCK_KEY_B);
    expect(redacted).not.toContain(MOCK_CUSTOM_SECRET);
    expect(redacted).toContain("[REDACTED]");

    const cleanUrl = sanitizeUrlForDisplay(
      `https://user:mockpass@api.example.test/v1?api_key=${MOCK_KEY_A}`,
    );
    expect(cleanUrl).not.toContain("mockpass");
    expect(cleanUrl).not.toContain(MOCK_KEY_A);
    expect(cleanUrl).toContain("api.example.test/v1");
  });

  test("stores key in OS credential store, persists only credentialRef to JSON, and works after simulated restart", async () => {
    const vfs = createVirtualFs();
    const mock = createMockCredentialBackend({ backendKind: "macos-keychain" });
    const manager1 = createCredentialManager(mock.backend);
    await manager1.checkAvailability(true);

    const defaults = createDefaultProviderInstances();
    const api = createProviderInstance("openai-compatible", defaults, "Mock Gateway");
    api.apiBaseUrl = "https://mock.gateway.test/v1";
    api.defaultModel = "gpt-4o-mini";

    const saveRes = await manager1.saveSecret(api.id, MOCK_KEY_A, {
      mode: "keychain",
    });
    expect(saveRes.ok).toBe(true);
    expect(saveRes.mode).toBe("keychain");
    expect(isValidCredentialRef(saveRes.credentialRef)).toBe(true);
    expect(saveRes.credentialRef).not.toContain(MOCK_KEY_A);

    api.credentialRef = saveRes.credentialRef;
    const saved = await saveProviderInstances([...defaults, api], DATA_DIR, {
      fs: vfs.fs,
    });
    expect(saved).toBe(true);

    // Plain config JSON must NOT contain the plaintext secret
    const rawJson = vfs.files.get(PROVIDERS_PATH)!;
    expect(rawJson).toContain(saveRes.credentialRef!);
    expect(rawJson).not.toContain(MOCK_KEY_A);
    expect(rawJson).not.toContain('"apiKey"');

    // Simulated restart: fresh CredentialManager sharing the same OS keychain store
    const manager2 = createCredentialManager(mock.backend);
    const reloaded = await loadAndMigrateProviderInstances({
      dataDirOverride: DATA_DIR,
      credentialManager: manager2,
      fs: vfs.fs,
    });
    expect(reloaded.migratedIds).toEqual([]);
    expect(reloaded.failedMigrations).toEqual([]);

    const reloadedApi = reloaded.instances.find((i) => i.id === api.id)!;
    expect(reloadedApi.credentialRef).toBe(saveRes.credentialRef);
    expect(
      manager2.getStorageState(reloadedApi.id, reloadedApi.credentialRef).mode,
    ).toBe("keychain");

    const resolved = await manager2.resolveSecret(
      reloadedApi.id,
      reloadedApi.credentialRef,
    );
    expect(resolved).toEqual({ secret: MOCK_KEY_A, source: "keychain" });
  });

  test("replaces and deletes stored credentials; deleted credentials are never automatically used again", async () => {
    const vfs = createVirtualFs();
    const mock = createMockCredentialBackend({ backendKind: "macos-keychain" });
    const manager = createCredentialManager(mock.backend);

    const api = createProviderInstance("openai-compatible", [], "Mock API");
    const first = await manager.saveSecret(api.id, MOCK_KEY_A, {
      mode: "keychain",
    });
    expect(first.ok).toBe(true);
    const oldRef = first.credentialRef!;

    // Replace with MOCK_KEY_B -> old keychain entry deleted, new ref stored
    const second = await manager.saveSecret(api.id, MOCK_KEY_B, {
      existingRef: oldRef,
      mode: "keychain",
    });
    expect(second.ok).toBe(true);
    const newRef = second.credentialRef!;
    expect(newRef).not.toBe(oldRef);
    expect(mock.store.has(oldRef)).toBe(false);
    expect(mock.store.get(newRef)).toBe(MOCK_KEY_B);

    api.credentialRef = newRef;
    await saveProviderInstances([api], DATA_DIR, { fs: vfs.fs });

    // Delete credential -> keychain cleared, ref removed, disk updated
    const del = await manager.deleteSecret(api.id, api.credentialRef);
    expect(del.ok).toBe(true);
    expect(del.keychainDeleted).toBe(true);
    expect(mock.store.size).toBe(0);

    api.credentialRef = undefined;
    await saveProviderInstances([api], DATA_DIR, { fs: vfs.fs });

    const afterDeleteDisk = vfs.files.get(PROVIDERS_PATH)!;
    expect(afterDeleteDisk).not.toContain(MOCK_KEY_A);
    expect(afterDeleteDisk).not.toContain(MOCK_KEY_B);
    expect(afterDeleteDisk).not.toContain(newRef);

    // Simulate restart after delete -> must NOT resolve any credential
    const afterRestart = createCredentialManager(mock.backend);
    const loaded = await loadAndMigrateProviderInstances({
      dataDirOverride: DATA_DIR,
      credentialManager: afterRestart,
      fs: vfs.fs,
    });
    const reloadedApi = loaded.instances.find((i) => i.id === api.id)!;
    expect(reloadedApi.credentialRef).toBeUndefined();
    const resolved = await afterRestart.resolveSecret(
      reloadedApi.id,
      reloadedApi.credentialRef,
    );
    expect(resolved).toEqual({ secret: null, source: "none" });
  });

  test("unlinks deleted credential even if OS keychain delete fails so it is never automatically used again", async () => {
    const vfs = createVirtualFs();
    const mock = createMockCredentialBackend({ backendKind: "macos-keychain" });
    const manager = createCredentialManager(mock.backend);

    const api = createProviderInstance("openai-compatible", [], "Mock API");
    const saved = await manager.saveSecret(api.id, MOCK_KEY_A, {
      mode: "keychain",
    });
    expect(saved.ok).toBe(true);
    api.credentialRef = saved.credentialRef;
    await saveProviderInstances([api], DATA_DIR, { fs: vfs.fs });

    // Simulate locked keychain during delete
    mock.setFailDeletes("osstatus_-25308");
    const del = await manager.deleteSecret(api.id, api.credentialRef);
    expect(del.ok).toBe(true);
    expect(del.keychainDeleted).toBe(false);
    expect(del.keychainError).toBe("osstatus_-25308");

    api.credentialRef = undefined;
    await saveProviderInstances([api], DATA_DIR, { fs: vfs.fs });

    // Even after keychain unlocks on restart, the app never auto-uses the old unlinked entry
    mock.setFailDeletes(null);
    const afterRestart = createCredentialManager(mock.backend);
    const loaded = await loadAndMigrateProviderInstances({
      dataDirOverride: DATA_DIR,
      credentialManager: afterRestart,
      fs: vfs.fs,
    });
    const reloadedApi = loaded.instances.find((i) => i.id === api.id)!;
    expect(reloadedApi.credentialRef).toBeUndefined();
    expect(
      await afterRestart.resolveSecret(reloadedApi.id, reloadedApi.credentialRef),
    ).toEqual({ secret: null, source: "none" });
  });

  test("falls back to session-only memory mode when OS credential store is unavailable and clears on restart", async () => {
    const vfs = createVirtualFs();
    const mock = createMockCredentialBackend({
      available: false,
      unavailableReason: "keychain_locked",
    });
    const manager = createCredentialManager(mock.backend);
    const avail = await manager.checkAvailability(true);
    expect(avail.available).toBe(false);

    const api = createProviderInstance("openai-compatible", [], "Session API");

    // Keychain save fails cleanly and advertises session-only fallback
    const failedSave = await manager.saveSecret(api.id, MOCK_KEY_SESSION, {
      mode: "keychain",
    });
    expect(failedSave.ok).toBe(false);
    expect(failedSave.canUseSessionFallback).toBe(true);

    // Session-only save succeeds in RAM and writes zero secrets or refs to disk
    const sessionSave = await manager.saveSecret(api.id, MOCK_KEY_SESSION, {
      mode: "session",
    });
    expect(sessionSave.ok).toBe(true);
    expect(sessionSave.mode).toBe("session");
    expect(sessionSave.credentialRef).toBeUndefined();

    await saveProviderInstances([api], DATA_DIR, { fs: vfs.fs });
    const rawJson = vfs.files.get(PROVIDERS_PATH)!;
    expect(rawJson).not.toContain(MOCK_KEY_SESSION);
    expect(rawJson).not.toContain("credentialRef");
    expect(rawJson).not.toContain("apiKey");

    // Works during current session
    expect(await manager.resolveSecret(api.id, api.credentialRef)).toEqual({
      secret: MOCK_KEY_SESSION,
      source: "session",
    });

    // Simulated restart clears session-only secret
    const afterRestart = createCredentialManager(mock.backend);
    const loaded = await loadAndMigrateProviderInstances({
      dataDirOverride: DATA_DIR,
      credentialManager: afterRestart,
      fs: vfs.fs,
    });
    const reloadedApi = loaded.instances.find((i) => i.id === api.id)!;
    expect(
      await afterRestart.resolveSecret(reloadedApi.id, reloadedApi.credentialRef),
    ).toEqual({ secret: null, source: "none" });
  });

  test("migrates legacy plaintext apiKey into OS credential store and clears old JSON field only after verified write", async () => {
    const legacyConfig = [
      ...createDefaultProviderInstances(),
      {
        id: "api",
        kind: "openai-compatible",
        displayName: "Legacy Gateway",
        enabled: true,
        apiBaseUrl: "https://legacy.example.test/v1",
        defaultModel: "deepseek-chat",
        apiKey: MOCK_KEY_LEGACY_1,
      },
    ];
    const vfs = createVirtualFs({
      [PROVIDERS_PATH]: JSON.stringify(legacyConfig, null, 2),
    });

    const mock = createMockCredentialBackend({ backendKind: "macos-keychain" });
    const manager = createCredentialManager(mock.backend);
    const res = await loadAndMigrateProviderInstances({
      dataDirOverride: DATA_DIR,
      credentialManager: manager,
      fs: vfs.fs,
    });

    expect(res.migratedIds).toEqual(["api"]);
    expect(res.failedMigrations).toEqual([]);

    const migratedApi = res.instances.find((i) => i.id === "api")!;
    expect(isValidCredentialRef(migratedApi.credentialRef)).toBe(true);
    expect("apiKey" in migratedApi).toBe(false);

    // Old JSON field is cleared ONLY after verified keychain storage
    const diskAfter = vfs.files.get(PROVIDERS_PATH)!;
    expect(diskAfter).not.toContain(MOCK_KEY_LEGACY_1);
    expect(diskAfter).not.toContain('"apiKey"');
    expect(diskAfter).toContain(migratedApi.credentialRef!);

    // Restart resolves migrated key cleanly from keychain
    const managerAfterRestart = createCredentialManager(mock.backend);
    const reloaded = await loadAndMigrateProviderInstances({
      dataDirOverride: DATA_DIR,
      credentialManager: managerAfterRestart,
      fs: vfs.fs,
    });
    const reloadedApi = reloaded.instances.find((i) => i.id === "api")!;
    expect(
      await managerAfterRestart.resolveSecret(
        reloadedApi.id,
        reloadedApi.credentialRef,
      ),
    ).toEqual({ secret: MOCK_KEY_LEGACY_1, source: "keychain" });
  });

  test("preserves recoverable legacy config on migration failure, survives unrelated saves, and clears after retry or delete", async () => {
    const legacyConfig = [
      ...createDefaultProviderInstances(),
      {
        id: "api-1",
        kind: "openai-compatible",
        displayName: "API One",
        enabled: true,
        apiBaseUrl: "https://one.example.test/v1",
        defaultModel: "gpt-4o-mini",
        apiKey: MOCK_KEY_LEGACY_1,
      },
      {
        id: "api-2",
        kind: "openai-compatible",
        displayName: "API Two",
        enabled: true,
        apiBaseUrl: "https://two.example.test/v1",
        defaultModel: "deepseek-chat",
        apiKey: MOCK_KEY_LEGACY_2,
      },
    ];
    const vfs = createVirtualFs({
      [PROVIDERS_PATH]: JSON.stringify(legacyConfig, null, 2),
    });

    const mock = createMockCredentialBackend({ backendKind: "macos-keychain" });
    // Simulate partial failure: api-1 migrates, api-2 fails write
    mock.setFailSetForIds(new Set(["api-2"]), "osstatus_-25308");

    const manager = createCredentialManager(mock.backend);
    const res = await loadAndMigrateProviderInstances({
      dataDirOverride: DATA_DIR,
      credentialManager: manager,
      fs: vfs.fs,
    });

    expect(res.migratedIds).toEqual(["api-1"]);
    expect(res.failedMigrations).toEqual([
      { id: "api-2", displayName: "API Two", errorCode: "osstatus_-25308" },
    ]);
    expect(manager.getStorageState("api-2").mode).toBe("legacy-failed");
    expect(await manager.resolveSecret("api-2")).toEqual({
      secret: null,
      source: "legacy-failed",
      errorCode: "osstatus_-25308",
    });

    // api-1's plaintext is cleared while api-2's recoverable plaintext remains intact on disk
    const diskPartial = vfs.files.get(PROVIDERS_PATH)!;
    expect(diskPartial).not.toContain(MOCK_KEY_LEGACY_1);
    expect(diskPartial).toContain(MOCK_KEY_LEGACY_2);

    // Unrelated edit to Codex must NOT silently wipe api-2's recoverable legacy key
    const edited = res.instances.map((i) =>
      i.id === "codex" ? { ...i, displayName: "Codex Work" } : i,
    );
    await saveProviderInstances(edited, DATA_DIR, {
      fs: vfs.fs,
      preserveLegacyKeys: manager.getPendingLegacyMap(),
    });
    const diskAfterEdit = vfs.files.get(PROVIDERS_PATH)!;
    expect(diskAfterEdit).toContain("Codex Work");
    expect(diskAfterEdit).toContain(MOCK_KEY_LEGACY_2);

    // Unlock keychain and retry migration for api-2 -> clears old field cleanly
    mock.setFailSetForIds(null);
    const retryRes = await manager.migrateLegacyKey(
      "api-2",
      manager.getPendingLegacySecret("api-2")!,
    );
    expect(retryRes.ok).toBe(true);
    const updated = edited.map((i) =>
      i.id === "api-2" ? { ...i, credentialRef: retryRes.credentialRef } : i,
    );
    await saveProviderInstances(updated, DATA_DIR, {
      fs: vfs.fs,
      preserveLegacyKeys: manager.getPendingLegacyMap(),
    });

    const diskClean = vfs.files.get(PROVIDERS_PATH)!;
    expect(diskClean).not.toContain(MOCK_KEY_LEGACY_1);
    expect(diskClean).not.toContain(MOCK_KEY_LEGACY_2);
    expect(diskClean).not.toContain('"apiKey"');
    expect(diskClean).toContain(retryRes.credentialRef!);
  });

  test("does not touch original file when all migrations fail or read-back verification fails", async () => {
    const originalJson = JSON.stringify(
      [
        {
          id: "api",
          kind: "openai-compatible",
          displayName: "Verify Fail API",
          enabled: true,
          apiBaseUrl: "https://vf.example.test/v1",
          defaultModel: "gpt-4o-mini",
          apiKey: MOCK_KEY_LEGACY_1,
        },
      ],
      null,
      2,
    );
    const vfs = createVirtualFs({ [PROVIDERS_PATH]: originalJson });

    const mock = createMockCredentialBackend({ backendKind: "macos-keychain" });
    mock.setFailReads("verify_read_denied");
    const manager = createCredentialManager(mock.backend);

    const res = await loadAndMigrateProviderInstances({
      dataDirOverride: DATA_DIR,
      credentialManager: manager,
      fs: vfs.fs,
    });

    expect(res.migratedIds).toEqual([]);
    expect(res.failedMigrations).toEqual([
      { id: "api", displayName: "Verify Fail API", errorCode: "verify_read_denied" },
    ]);
    // Temporary keychain entry was cleaned up after failed verification
    expect(mock.store.size).toBe(0);
    // Original file on disk was NOT rewritten at all
    expect(vfs.getWriteCount()).toBe(0);
    expect(vfs.files.get(PROVIDERS_PATH)).toBe(originalJson);
  });

  test("rolls back keychain entry and preserves recoverable state if cleaned JSON write fails", async () => {
    const originalJson = JSON.stringify(
      [
        {
          id: "api",
          kind: "openai-compatible",
          displayName: "Rollback API",
          enabled: true,
          apiBaseUrl: "https://rb.example.test/v1",
          defaultModel: "gpt-4o-mini",
          apiKey: MOCK_KEY_LEGACY_1,
        },
      ],
      null,
      2,
    );
    const vfs = createVirtualFs({ [PROVIDERS_PATH]: originalJson });

    const mock = createMockCredentialBackend({ backendKind: "macos-keychain" });
    const manager = createCredentialManager(mock.backend);

    const res = await loadAndMigrateProviderInstances({
      dataDirOverride: DATA_DIR,
      credentialManager: manager,
      fs: vfs.fs,
      writeProviders: async () => false,
    });

    expect(res.migratedIds).toEqual([]);
    expect(res.failedMigrations).toEqual([
      { id: "api", displayName: "Rollback API", errorCode: "config_save_failed" },
    ]);
    // Newly created keychain item was rolled back cleanly
    expect(mock.store.size).toBe(0);
    expect(manager.getStorageState("api").mode).toBe("legacy-failed");
    // Original file remains untouched on disk
    expect(vfs.files.get(PROVIDERS_PATH)).toBe(originalJson);
  });

  test("detects externally deleted keychain entries as keychain-missing after restart", async () => {
    const vfs = createVirtualFs();
    const mock = createMockCredentialBackend({ backendKind: "macos-keychain" });
    const manager1 = createCredentialManager(mock.backend);
    const api = createProviderInstance("openai-compatible", [], "External Delete API");
    const saved = await manager1.saveSecret(api.id, MOCK_KEY_A, { mode: "keychain" });
    api.credentialRef = saved.credentialRef;
    await saveProviderInstances([api], DATA_DIR, { fs: vfs.fs });

    // Simulate user removing item externally in Keychain Access
    mock.store.clear();

    const manager2 = createCredentialManager(mock.backend);
    const reloaded = await loadAndMigrateProviderInstances({
      dataDirOverride: DATA_DIR,
      credentialManager: manager2,
      fs: vfs.fs,
    });
    const reloadedApi = reloaded.instances.find((i) => i.id === api.id)!;
    expect(
      manager2.getStorageState(reloadedApi.id, reloadedApi.credentialRef).mode,
    ).toBe("keychain-missing");
    expect(
      await manager2.resolveSecret(reloadedApi.id, reloadedApi.credentialRef),
    ).toEqual({
      secret: null,
      source: "keychain-missing",
      errorCode: "credential_not_found",
    });
  });

  test("config serialization, JSON backup, and diagnostic text never contain plaintext secrets", async () => {
    const api = createProviderInstance("openai-compatible", [], "Prod Gateway");
    api.apiBaseUrl = "https://api.example.test/v1";
    api.defaultModel = "gpt-4o-mini";
    api.credentialRef = createCredentialRef(api.id);

    // Defensive check even if an untyped object carries apiKey
    const dirtyInstance = {
      ...api,
      apiKey: MOCK_KEY_A,
    } as AiProviderInstance;

    const stripped = stripProviderSecrets([dirtyInstance]);
    expect("apiKey" in stripped[0]!).toBe(false);

    const diskJson = JSON.stringify(
      serializeProviderInstancesForDisk([dirtyInstance]),
      null,
      2,
    );
    expect(diskJson).not.toContain(MOCK_KEY_A);
    expect(diskJson).not.toContain('"apiKey"');
    expect(diskJson).toContain(api.credentialRef);

    // Loading directly with loadProviderInstances also strips legacy plaintext keys
    const vfs = createVirtualFs({
      [PROVIDERS_PATH]: JSON.stringify([dirtyInstance]),
    });
    const loadedPlain = await loadProviderInstances(DATA_DIR, vfs.fs);
    expect("apiKey" in loadedPlain[0]!).toBe(false);

    const backupJson = exportBackupJson({
      sources: [],
      userData: {
        item1: { tags: ["dev"], note: "Bookmark note" },
      },
      collections: [],
      rules: [],
    });
    expect(backupJson).not.toContain(MOCK_KEY_A);
    expect(backupJson).not.toContain(MOCK_CUSTOM_SECRET);
    expect(backupJson).not.toContain("credentialRef");

    // Even if a user pasted credentials inside apiBaseUrl or a gateway echoed the key in an error
    const dirtyDiagInstance: AiProviderInstance = {
      ...api,
      apiBaseUrl: `https://ops:${MOCK_CUSTOM_SECRET}@api.example.test/v1?api_key=${MOCK_KEY_A}`,
    };
    const diagnostics = buildProviderDiagnosticsText({
      instances: [dirtyDiagInstance],
      statuses: {
        [api.id]: {
          instanceId: api.id,
          kind: "openai-compatible",
          installed: true,
          ready: false,
          authStatus: "check_failed",
          hint: `HTTP 401: Invalid API key ${MOCK_KEY_A} with Bearer ${MOCK_KEY_B}`,
          checkedAt: 1,
        },
      },
      credentialStates: {
        [api.id]: {
          mode: "keychain",
          hasSecret: true,
          backend: "macos-keychain",
          credentialRef: api.credentialRef,
        },
      },
      availability: { available: true, backend: "macos-keychain" },
      lastError: `Authorization: Bearer ${MOCK_KEY_A} / ${MOCK_CUSTOM_SECRET}`,
      extraSecrets: [MOCK_KEY_A, MOCK_KEY_B, MOCK_CUSTOM_SECRET],
    });

    expect(diagnostics).not.toContain(MOCK_KEY_A);
    expect(diagnostics).not.toContain(MOCK_KEY_B);
    expect(diagnostics).not.toContain(MOCK_CUSTOM_SECRET);
    expect(diagnostics).toContain("credentialMode=keychain");
    expect(diagnostics).toContain("[REDACTED]");
  });

  test("parsePersistedProviderInstances separates legacy apiKey without exposing it on AiProviderInstance", () => {
    const parsed = parsePersistedProviderInstances([
      {
        id: "api",
        kind: "openai-compatible",
        displayName: "Old API",
        enabled: true,
        apiBaseUrl: "https://old.example.test/v1",
        defaultModel: "gpt-4o-mini",
        apiKey: MOCK_KEY_LEGACY_1,
        credentialRef: "not-a-valid-ref",
      },
    ]);
    expect(parsed.instances).toHaveLength(1);
    expect("apiKey" in parsed.instances[0]!).toBe(false);
    expect(parsed.instances[0]!.credentialRef).toBeUndefined();
    expect(parsed.legacyApiKeys).toEqual({ api: MOCK_KEY_LEGACY_1 });
  });
});
