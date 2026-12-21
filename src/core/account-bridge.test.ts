import { describe, expect, test } from "nsh/test";
import {
  buildInjectedSource,
  flattenExtensionTree,
  isValidBridgeHealthPayload,
  parseInjectedPayload,
  sanitizeAccountKey,
  startLocalBridge,
  stopLocalBridge,
  type BridgeDiagnostics,
  type BridgeSpawnLike,
  type BridgeStatus,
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

  test("preserves autoSync only when explicitly reported in injected payload", () => {
    const legacy = parseInjectedPayload(
      JSON.stringify({ browser: "chrome", profileName: "Legacy", bookmarks: [] }),
    );
    expect(legacy.autoSync).toBeUndefined();
    expect(buildInjectedSource(legacy).source.autoSync).toBeUndefined();

    const enabled = parseInjectedPayload(
      JSON.stringify({ browser: "chrome", profileName: "Auto", autoSync: true, bookmarks: [] }),
    );
    expect(enabled.autoSync).toBe(true);
    expect(buildInjectedSource(enabled).source.autoSync).toBe(true);

    const disabled = parseInjectedPayload(
      JSON.stringify({ browser: "chrome", profileName: "Manual", autoSync: false, bookmarks: [] }),
    );
    expect(disabled.autoSync).toBe(false);
    expect(buildInjectedSource(disabled).source.autoSync).toBe(false);
  });

  test("validates bridge /health payloads strictly against app id and port", () => {
    expect(
      isValidBridgeHealthPayload({ ok: true, app: "zbin-chrom", port: 49271 }, 49271),
    ).toBe(true);
    expect(isValidBridgeHealthPayload({ ok: true }, 49271)).toBe(false);
    expect(
      isValidBridgeHealthPayload({ ok: true, app: "other-app", port: 49271 }, 49271),
    ).toBe(false);
    expect(
      isValidBridgeHealthPayload({ ok: true, app: "zbin-chrom", port: 12345 }, 49271),
    ).toBe(false);
    expect(
      isValidBridgeHealthPayload({ ok: false, app: "zbin-chrom", port: 49271 }, 49271),
    ).toBe(false);
    expect(isValidBridgeHealthPayload("ok", 49271)).toBe(false);
  });

  test("startLocalBridge only reports ready after real health verification and rejects occupied ports", async () => {
    const createMockChild = () => {
      const listeners: Record<string, ((arg: string) => void)[]> = {};
      const child: BridgeSpawnLike = {
        on(event, listener) {
          (listeners[event] ??= []).push(listener as (arg: string) => void);
          return child;
        },
        kill() {},
      };
      return {
        child,
        emit(event: "stdout" | "exit", value = "") {
          for (const fn of listeners[event] ?? []) fn(value);
        },
      };
    };

    const flush = () => new Promise((r) => setTimeout(r, 10));

    // Case 1: spawning alone must NOT report ready; health check failure -> unavailable
    const events1: Array<{ status: BridgeStatus; reason?: string }> = [];
    const mock1 = createMockChild();
    await startLocalBridge(
      (status: BridgeStatus, diag: BridgeDiagnostics) => {
        events1.push({ status, reason: diag.reason });
      },
      "/tmp/zbin-test-1",
      {
        mkdir: async () => {},
        spawn: () => mock1.child,
        probeHealth: async () => ({
          ok: false,
          checkedAt: Date.now(),
          reason: "connection_refused",
        }),
      },
    );
    expect(events1.map((e) => e.status)).toEqual(["starting"]);
    mock1.emit("stdout", '{"status":"listening","port":49271}');
    await flush();
    expect(events1.at(-1)).toMatchObject({
      status: "unavailable",
      reason: "connection_refused",
    });
    stopLocalBridge();

    // Case 2: port_in_use occupied by unrelated service -> unavailable (port_occupied)
    const events2: Array<{ status: BridgeStatus; reason?: string }> = [];
    const mock2 = createMockChild();
    await startLocalBridge(
      (status, diag) => {
        events2.push({ status, reason: diag.reason });
      },
      "/tmp/zbin-test-2",
      {
        mkdir: async () => {},
        spawn: () => mock2.child,
        probeHealth: async () => ({
          ok: false,
          checkedAt: Date.now(),
          reason: "unexpected_service",
        }),
      },
    );
    mock2.emit("stdout", '{"status":"port_in_use","error":"Address already in use"}');
    mock2.emit("exit");
    await flush();
    expect(events2.at(-1)).toMatchObject({
      status: "unavailable",
      reason: "port_occupied",
    });
    stopLocalBridge();

    // Case 3: listening + valid zbin-chrom health response -> ready
    const events3: BridgeStatus[] = [];
    const mock3 = createMockChild();
    await startLocalBridge(
      (status) => {
        events3.push(status);
      },
      "/tmp/zbin-test-3",
      {
        mkdir: async () => {},
        spawn: () => mock3.child,
        probeHealth: async () => ({ ok: true, checkedAt: Date.now(), accountsCount: 2 }),
      },
    );
    mock3.emit("stdout", '{"status":"listening","port":49271}');
    await flush();
    expect(events3).toEqual(["starting", "ready"]);
    stopLocalBridge();

    // Case 4: port_in_use where existing zbin-chrom receiver responds healthy -> ready
    const events4: BridgeStatus[] = [];
    const mock4 = createMockChild();
    await startLocalBridge(
      (status) => {
        events4.push(status);
      },
      "/tmp/zbin-test-4",
      {
        mkdir: async () => {},
        spawn: () => mock4.child,
        probeHealth: async () => ({ ok: true, checkedAt: Date.now(), accountsCount: 1 }),
      },
    );
    mock4.emit("stdout", '{"status":"port_in_use","error":"Address already in use"}');
    mock4.emit("exit");
    await flush();
    expect(events4).toEqual(["starting", "ready"]);
    stopLocalBridge();
  });
});
