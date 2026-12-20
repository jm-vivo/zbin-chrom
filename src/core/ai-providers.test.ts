import { setLocale } from "nsh/i18n";
import { beforeEach, describe, expect, test } from "nsh/test";
import {
  buildLoginCommand,
  createDefaultProviderInstances,
  createProviderInstance,
  describeProviderService,
  formatCheckedAgo,
  googleConfigIssue,
  formatProviderRowSubtitle,
  maskIdentity,
  normalizeSemver,
  providerLogoKey,
  providerText,
  resolveAuthorizedInstances,
  resolveExecutionOrder,
  sanitizeProviderInstances,
  type AiProviderProbeStatus,
} from "./ai-providers";

beforeEach(() => setLocale("zh-CN"));

describe("Issue #15: provider logos", () => {
  test("keeps built-in driver branding even with a model override", () => {
    expect(providerLogoKey("codex", "gpt-5.4-mini")).toBe("codex");
    expect(providerLogoKey("claude")).toBe("claude");
    expect(providerLogoKey("google")).toBe("gemini");
  });

  test("uses the model family for compatible APIs, independent of account name", () => {
    const api = createProviderInstance("openai-compatible", [], "codex key");
    const logo = (model?: string) => providerLogoKey(api.kind, model);
    expect(logo(api.defaultModel)).toBe("qwen");
    expect(logo("Qwen/Qwen3-8B")).toBe("qwen");
    expect(logo("qwen-plus")).toBe("qwen");
    expect(logo("deepseek-chat")).toBe("deepseek");
    expect(logo("deepseek-ai/DeepSeek-R1-Distill-Qwen-7B")).toBe("deepseek");
    expect(logo("gpt-6.1-sol")).toBe("openai");
    expect(logo("openai/o4-mini")).toBe("openai");
    expect(logo(" Google/GEMINI-2.5-flash ")).toBe("gemini");
    expect(logo("anthropic/claude-sonnet-4-5")).toBe("claude");
    expect(logo("codex-mini-latest")).toBe("codex");
    for (const model of [undefined, "  ", "qwenish", "gemini/unknown", "my-gpt", "claudette"]) {
      expect(logo(model)).toBe("api");
    }
  });
});

describe("ai-providers core registry", () => {
  test("creates starter instances and adds multi-account instances with unique IDs", () => {
    const defaults = createDefaultProviderInstances();
    expect(defaults.map((p) => p.id)).toEqual(["codex", "claude", "google"]);

    const g2 = createProviderInstance("google", defaults, "google one-jm");
    expect(g2.id).toBe("google-2");
    expect(g2.displayName).toBe("google one-jm");
    expect(g2.builtIn).toBe(false);
    expect(g2.configDir).toContain("~/.zbin-chrom/accounts/google-2-");
    expect(googleConfigIssue(g2, [...defaults, g2])).toBe(undefined);
    expect(googleConfigIssue({ ...g2, configDir: undefined }, defaults)).toContain("独立目录");

    const g3 = createProviderInstance("google", [...defaults, g2]);
    expect(g3.id).toBe("google-3");
    expect(g3.displayName).toBe("Google 账号 3");

    const api = createProviderInstance("openai-compatible", [...defaults, g2]);
    expect(api.id).toBe("api");
    expect(api.apiBaseUrl).toContain("http://");
  });

  test("sanitizes persisted payloads and falls back safely on empty/corrupt data", () => {
    expect(sanitizeProviderInstances(null).length).toBe(3);
    expect(sanitizeProviderInstances([]).length).toBe(3);

    const clean = sanitizeProviderInstances([
      {
        id: "google-jm",
        kind: "google",
        displayName: "google one-jm",
        enabled: true,
        configDir: " ~/.gemini-jm ",
      },
      { id: "bad", kind: "unknown", displayName: "Invalid" },
      { id: "google-jm", kind: "google", displayName: "Duplicate ID" },
    ]);
    expect(clean.length).toBe(1);
    expect(clean[0]!.displayName).toBe("google one-jm");
    expect(clean[0]!.configDir).toBe("~/.gemini-jm");
  });

  test("normalizes CLI versions, masks identities, and formats row subtitles & timestamps", () => {
    expect(normalizeSemver("codex-cli 0.177.4")).toBe("v0.177.4");
    expect(normalizeSemver("2.1.278 (Claude Code)")).toBe("v2.1.278");
    expect(normalizeSemver("0.74.1")).toBe("v0.74.1");

    expect(maskIdentity("zbin92231@gmail.com")).toBe("zb***31@gmail.com");
    expect(maskIdentity("ab@x.io")).toBe("a***@x.io");

    const now = 1_800_000_000_000;
    expect(formatCheckedAgo(null, now)).toBe("尚未检测");
    expect(formatCheckedAgo(now - 20_000, now)).toBe("检查于 刚刚");
    expect(formatCheckedAgo(now - 35 * 60_000, now)).toBe("检查于 35 分钟前");
    expect(formatCheckedAgo(now - 3 * 3600_000, now)).toBe("检查于 3 小时前");

    const [codex, claude] = createDefaultProviderInstances();
    const codexStatus: AiProviderProbeStatus = {
      instanceId: "codex",
      kind: "codex",
      installed: true,
      ready: true,
      authStatus: "authenticated",
      authMethodLabel: "ChatGPT Pro Subscription",
      checkedAt: now,
    };
    expect(formatProviderRowSubtitle(codex!, codexStatus)).toBe(
      "已认证 · ChatGPT Pro Subscription",
    );
    expect(formatProviderRowSubtitle(claude!, undefined)).toBe("已停用");
  });

  test("resolves auto execution order preferring ready enabled instances and honors explicit instanceId", () => {
    const base = createDefaultProviderInstances();
    const g2 = createProviderInstance("google", base, "google two-zb");
    const list = [...base, g2];

    const statuses: Record<string, AiProviderProbeStatus> = {
      codex: {
        instanceId: "codex",
        kind: "codex",
        installed: true,
        ready: false,
        authStatus: "unauthenticated",
        checkedAt: 1,
      },
      google: {
        instanceId: "google",
        kind: "google",
        installed: true,
        ready: true,
        authStatus: "authenticated",
        checkedAt: 1,
      },
      "google-2": {
        instanceId: "google-2",
        kind: "google",
        installed: true,
        ready: true,
        authStatus: "authenticated",
        checkedAt: 1,
      },
    };

    // Auto excludes disabled `claude` and orders ready (`google`, `google-2`) ahead of unready (`codex`)
    const autoOrder = resolveExecutionOrder(list, statuses, "auto");
    expect(autoOrder.map((p) => p.id)).toEqual(["google", "google-2", "codex"]);

    // Specific instance selection targets exact account
    const exactOrder = resolveExecutionOrder(list, statuses, "google-2");
    expect(exactOrder.map((p) => p.id)).toEqual(["google-2"]);

    // Legacy "openai" maps to enabled `codex`
    const legacyOpenAi = resolveExecutionOrder(list, statuses, "openai");
    expect(legacyOpenAi.map((p) => p.id)).toEqual(["codex"]);
  });

  test("builds isolated login commands when custom configDir is configured", () => {
    const inst = {
      id: "google-2",
      kind: "google" as const,
      displayName: "google two-zb",
      enabled: true,
      configDir: "~/.gemini-two",
    };
    expect(buildLoginCommand(inst)).toContain(`GEMINI_CLI_HOME="$HOME"/'.gemini-two'`);
    expect(buildLoginCommand(inst, "/Applications/Some Tool/gemini")).toContain("'/Applications/Some Tool/gemini'");
    expect(buildLoginCommand({ ...inst, configDir: "relative" })).toBe(undefined);
    expect(buildLoginCommand({ ...inst, binaryPath: "-i" })).toBe(undefined);
    expect(buildLoginCommand({ ...inst, configDir: "~/a'b$(echo bad)" })).toContain("'a'\\''b$(echo bad)'");
  });

  test("distinguishes Google probe failures from missing login and never reroutes a disabled account", () => {
    const list = createDefaultProviderInstances();
    const google = list[2]!;
    const status: AiProviderProbeStatus = { instanceId: google.id, kind: "google",
      ready: false, installed: true, checkedAt: 0, authStatus: "check_failed" };
    expect(formatProviderRowSubtitle(google, status)).toContain("检测失败");
    expect(formatProviderRowSubtitle(google, { ...status, authStatus: "configured" })).toContain("待验证");
    expect(resolveExecutionOrder(list, {}, "google-9")).toEqual([]);
    expect(resolveExecutionOrder(list, {}, "api-missing")).toEqual([]);
    expect(resolveExecutionOrder(list, {}, "claude-9")).toEqual([]);
    google.enabled = false;
    expect(resolveExecutionOrder(list, {}, "google")).toEqual([]);
  });

  test("Issue #23: resolveAuthorizedInstances never includes unconfirmed fallback providers", () => {
    const list = createDefaultProviderInstances().map((p) => ({ ...p, enabled: true }));
    // Default: only primary provider is authorized
    expect(resolveAuthorizedInstances(list).map((p) => p.id)).toEqual(["codex"]);
    expect(
      resolveAuthorizedInstances(list, { allowFallback: false, authorizedFallbackIds: ["google"] }).map((p) => p.id),
    ).toEqual(["codex"]);
    // Opt-in: only explicitly authorized fallback IDs are included
    expect(
      resolveAuthorizedInstances(list, { allowFallback: true, authorizedFallbackIds: ["google"] }).map((p) => p.id),
    ).toEqual(["codex", "google"]);
  });

  test("Issue #23: signed-in CLI provider labels avoid misleading offline/local-account wording", () => {
    const [codex] = createDefaultProviderInstances();
    const readyNoMethod: AiProviderProbeStatus = {
      instanceId: "codex",
      kind: "codex",
      installed: true,
      ready: true,
      authStatus: "authenticated",
      checkedAt: 1,
    };
    setLocale("zh-CN");
    const zhSub = formatProviderRowSubtitle(codex!, readyNoMethod);
    expect(zhSub).toContain("云端");
    expect(zhSub).not.toContain("本地账号");
    expect(describeProviderService(codex!, readyNoMethod).costEstimateLabel).toContain("未知");

    setLocale("en");
    const enSub = formatProviderRowSubtitle(codex!, readyNoMethod);
    expect(enSub).toContain("cloud");
    expect(enSub).not.toContain("Local account");
    expect(describeProviderService(codex!, readyNoMethod).costEstimateLabel).toContain("Unknown");
  });
});

test("Issue #12: cached provider diagnostics follow the active language", () => {
  const code = "worker.expired";
  setLocale("en");
  expect(providerText(code)).toContain("Google sign-in");
  expect(formatCheckedAgo(1, 120001)).toBe("Checked 2 min ago");
  expect(providerText("ChatGPT Pro")).toBe("ChatGPT Pro");
  setLocale("zh-CN");
  expect(providerText(code)).toContain("Google 授权");
  expect(formatCheckedAgo(1, 120001)).toBe("检查于 2 分钟前");
});

test("Issue #24: sanitizeProviderInstances strips plaintext apiKey and validates credentialRef", () => {
  const clean = sanitizeProviderInstances([
    {
      id: "api",
      kind: "openai-compatible",
      displayName: "Compat",
      enabled: true,
      apiBaseUrl: "https://mock.example.test/v1",
      defaultModel: "gpt-4o-mini",
      apiKey: "sk-mock-plaintext-should-not-stick",
      credentialRef: "ai-provider:api:mocktoken_1",
    },
    {
      id: "api-2",
      kind: "openai-compatible",
      displayName: "Bad Ref",
      enabled: true,
      credentialRef: "sk-mock-not-a-ref",
    },
  ]);
  expect(clean).toHaveLength(2);
  expect("apiKey" in clean[0]!).toBe(false);
  expect(clean[0]!.credentialRef).toBe("ai-provider:api:mocktoken_1");
  expect(clean[1]!.credentialRef).toBeUndefined();
});
