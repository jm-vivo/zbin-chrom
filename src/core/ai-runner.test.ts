import { describe, expect, test } from "nsh/test";
import type { AiProviderInstance } from "./ai-providers";
import {
  AiRunError,
  buildItemAiCacheKey,
  selectRunnableInstances,
  startAiBookmarkOrganize,
} from "./ai-runner";
import { buildLibrary } from "./library";
import type { RawBookmark } from "./types";

const P1: AiProviderInstance = {
  id: "api-local",
  kind: "openai-compatible",
  displayName: "Local Ollama",
  enabled: true,
  apiBaseUrl: "http://127.0.0.1:11434/v1",
  defaultModel: "qwen2.5:7b",
};

const P2: AiProviderInstance = {
  id: "codex",
  kind: "codex",
  displayName: "Codex Cloud",
  enabled: true,
};

const P3: AiProviderInstance = {
  id: "api-external",
  kind: "openai-compatible",
  displayName: "DeepSeek External",
  enabled: true,
  apiBaseUrl: "https://api.deepseek.com/v1",
  defaultModel: "deepseek-chat",
};

describe("Issue #23 (A01): ai-runner failover guard, cache isolation & cancellation", () => {
  test("selectRunnableInstances restricts execution to confirmed primary unless failover is explicitly authorized", () => {
    // Default (omitted allowFailover): ONLY primary provider runs; backup is stripped.
    expect(selectRunnableInstances([P1, P2, P3]).map((i) => i.id)).toEqual(["api-local"]);
    expect(
      selectRunnableInstances([P1, P2, P3], { allowFailover: false }).map((i) => i.id),
    ).toEqual(["api-local"]);

    expect(selectRunnableInstances([P1, P2], { allowFailover: true })).toEqual([P1]);

    // With allowFailover=true and explicit authorizedInstanceIds: skips unconfirmed P2.
    expect(
      selectRunnableInstances([P1, P2, P3], {
        allowFailover: true,
        authorizedInstanceIds: ["api-local", "api-external"],
      }).map((i) => i.id),
    ).toEqual(["api-local", "api-external"]);

    expect(selectRunnableInstances([P1, P2], { authorizedInstanceIds: [P2.id] })).toEqual([]);

    // No matching instances.
    expect(
      selectRunnableInstances([P1, P2], {
        allowFailover: true,
        authorizedInstanceIds: ["unknown"],
      }),
    ).toEqual([]);
  });

  test("buildItemAiCacheKey isolates cache entries across projected mixed-record titles, fetch modes, and providers", () => {
    const workView = {
      canonicalUrl: "https://github.com/longbridge/nsh",
      title: "GitHub · longbridge/nsh",
      url: "https://github.com/longbridge/nsh",
    };
    const personalView = {
      canonicalUrl: "https://github.com/longbridge/nsh",
      title: "私人副业秘密计划",
      url: "https://www.github.com/longbridge/nsh?utm_source=personal",
    };

    const kWorkNoFetch = buildItemAiCacheKey("整理", P1, false, workView);
    const kPersonalNoFetch = buildItemAiCacheKey("整理", P1, false, personalView);
    const kWorkWithFetch = buildItemAiCacheKey("整理", P1, true, workView);
    const kWorkExternal = buildItemAiCacheKey("整理", P3, false, workView);

    expect(kWorkNoFetch).not.toBe(kPersonalNoFetch);
    expect(kWorkNoFetch).not.toBe(kWorkWithFetch);
    expect(kWorkNoFetch).not.toBe(kWorkExternal);
  });

  test("startAiBookmarkOrganize rejects immediately on cancel or unauthorized empty allowlist without spawning workers", async () => {
    const raw: RawBookmark[] = [
      {
        sourceId: "chrome:work",
        guid: "b1",
        title: "Company Docs",
        url: "https://docs.company.example/guide",
        folderPath: ["工作"],
        dateAdded: 1797600000000,
      },
    ];
    const items = buildLibrary(raw);

    // 1. Immediate cancel aborts before any fetch or model call
    const cancelled = startAiBookmarkOrganize({
      items,
      currentUserData: {},
      instruction: "按二级分类整理",
      instances: [P1],
      fetchSiteInfo: true,
      dataDirOverride: "/tmp/unused",
    });
    cancelled.cancel();
    let cancelMsg = "";
    try {
      await cancelled.promise;
    } catch (err) {
      cancelMsg = err instanceof Error ? err.message : String(err);
    }
    expect(cancelMsg).toBe("worker.cancelled");

    // 2. Unauthorized allowlist rejects cleanly before touching disk/workers
    const unauthorized = startAiBookmarkOrganize({
      items,
      currentUserData: {},
      instruction: "按二级分类整理",
      instances: [P1, P2],
      authorizedInstanceIds: ["not-present"],
      fetchSiteInfo: false,
      dataDirOverride: "/tmp/unused",
    });
    let unauthFailed = false;
    try {
      await unauthorized.promise;
    } catch (err) {
      unauthFailed = err instanceof AiRunError;
    }
    expect(unauthFailed).toBe(true);
  });
});
