import { t, type TranslationKey } from "nsh/i18n";
import os from "os";
import { normalize } from "path";
import {
  isValidCredentialRef,
  redactSecrets,
  sanitizeUrlForDisplay,
  type CredentialAvailability,
  type ProviderCredentialState,
} from "./credential-store";

// Translate worker codes at render time. Preserve external errors and product names.
const WORKER_MESSAGES = [
  "worker.network",
  "worker.project",
  "worker.quota",
  "worker.expired",
  "worker.failed",
  "worker.keyCheck",
  "worker.vertexCheck",
  "worker.credentials",
  "worker.chooseAuth",
  "worker.confirmAuth",
  "worker.notConfirmed",
  "worker.account",
  "worker.checkTimeout",
  "worker.config",
  "worker.api",
  "worker.needsModel",
  "worker.codexLogin",
  "worker.noCodex",
  "worker.claudeLogin",
  "worker.noClaude",
  "worker.noGemini",
  "worker.geminiStart",
  "worker.cached",
  "worker.geminiMissing",
  "worker.timeout",
  "worker.launch",
  "worker.missingApi",
  "worker.empty",
  "worker.batchTimeout",
  "worker.noResult",
  "worker.codexConfig",
  "worker.claudeAccount",
  "worker.claudeOAuth",
  "worker.cancelled",
  "worker.noSuggestions",
  "worker.signIn",
  "worker.credentialMissing",
  "worker.credentialMigrationFailed",
  "worker.credentialReadFailed",
] as const satisfies readonly TranslationKey[];

export function providerText(value: string): string {
  const key = WORKER_MESSAGES.find((key) => key === value);
  return key ? t(key) : value;
}

export type AiProviderKind =
  | "codex"
  | "claude"
  | "google"
  | "openai-compatible";

export type ProviderLogoKey =
  | "codex"
  | "claude"
  | "gemini"
  | "openai"
  | "qwen"
  | "deepseek"
  | "api";

export function providerLogoKey(kind: AiProviderKind, model?: string): ProviderLogoKey {
  if (kind !== "openai-compatible") return kind === "google" ? "gemini" : kind;

  // Gateways can prefix a model ID with a namespace, e.g. google/gemini-2.5-flash.
  const id = model?.trim().toLowerCase().split("/").pop() ?? "";
  const [family] = id.split(/[-_.:]/, 1);
  if (family === "claude" || family === "gemini" || family === "codex" || family === "deepseek") {
    return family;
  }
  if (/^qwen\d*$/.test(family)) return "qwen";
  if (/^(?:gpt|chatgpt|o\d+)$/.test(family)) return "openai";
  return "api";
}

export type AiProviderAuthStatus =
  | "authenticated"
  | "unauthenticated"
  | "disabled"
  | "check_failed"
  | "not_installed"
  | "configured";

export interface AiProviderInstance {
  /** Stable unique ID (e.g. `codex`, `claude`, `google`, `google-2`). */
  id: string;
  /** Underlying driver kind. */
  kind: AiProviderKind;
  /** User-facing editable label (e.g. `Codex`, `google one-jm`, `google two-zb`). */
  displayName: string;
  /** Whether this provider instance is enabled for AI tasks. */
  enabled: boolean;
  /** True for the starter built-in entries (can be disabled/reset, custom instances can be deleted). */
  builtIn?: boolean;
  /** Optional explicit CLI executable path override. */
  binaryPath?: string;
  /** Optional isolated config/auth home directory (e.g. `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `GEMINI_CLI_HOME`) for multi-account isolation. */
  configDir?: string;
  /** Optional model override (leave blank for driver default). */
  defaultModel?: string;
  /** Only for `openai-compatible`: API base URL (e.g. `https://api.openai.com/v1` or local Ollama). */
  apiBaseUrl?: string;
  /** Only for `openai-compatible`: opaque reference to a secret stored in the OS credential store (never plaintext). */
  credentialRef?: string;
}

export interface AiProviderProbeStatus {
  instanceId: string;
  kind: AiProviderKind;
  installed: boolean;
  ready: boolean;
  authStatus: AiProviderAuthStatus;
  /** Masked or readable authenticated identity (e.g. `zb***31@gmail.com`). */
  identity?: string;
  /** Human-readable auth/subscription summary (e.g. `ChatGPT Pro Subscription`, `Google account`, `Claude OAuth`). */
  authMethodLabel?: string;
  /** Resolved CLI binary path on disk. */
  path?: string;
  /** Clean semantic version (e.g. `v0.177.4`, `v2.1.278`, `v0.74.1`). */
  version?: string;
  /** Actionable setup or auth hint when not ready. */
  hint?: string;
  /** Copyable terminal login command when unauthenticated. */
  loginCommand?: string;
  /** Unix ms timestamp of the probe. */
  checkedAt: number;
}

export interface AiProviderKindMeta {
  kind: AiProviderKind;
  label: string;
  defaultName: string;
  configEnvVar?: string;
  configDirPlaceholder?: string;
  modelPlaceholder: string;
  description: string;
  defaultLoginCommand?: string;
}

export const AI_PROVIDER_KIND_META: Record<AiProviderKind, AiProviderKindMeta> =
  {
    codex: {
      kind: "codex",
      label: "Codex (OpenAI)",
      defaultName: "Codex",
      configEnvVar: "CODEX_HOME",
      get configDirPlaceholder() { return t("providers.codexConfig"); },
      get modelPlaceholder() { return t("providers.codexModel"); },
      get description() { return t("providers.codexDesc"); },
      defaultLoginCommand: "codex login",
    },
    claude: {
      kind: "claude",
      label: "Claude (Anthropic)",
      defaultName: "Claude",
      configEnvVar: "CLAUDE_CONFIG_DIR",
      get configDirPlaceholder() { return t("providers.claudeConfig"); },
      get modelPlaceholder() { return t("providers.claudeModel"); },
      get description() { return t("providers.claudeDesc"); },
      defaultLoginCommand: "claude auth login",
    },
    google: {
      kind: "google",
      label: "Google (Gemini)",
      defaultName: "Google",
      configEnvVar: "GEMINI_CLI_HOME",
      get configDirPlaceholder() { return t("providers.googleConfig"); },
      get modelPlaceholder() { return t("providers.googleModel"); },
      get description() { return t("providers.googleDesc"); },
      defaultLoginCommand: "gemini",
    },
    "openai-compatible": {
      kind: "openai-compatible",
      get label() { return t("providers.compatible"); },
      get defaultName() { return t("providers.custom"); },
      get modelPlaceholder() { return t("providers.apiModel"); },
      get description() { return t("providers.apiDesc"); },
    },
  };

export const AI_PROVIDER_KINDS: readonly AiProviderKind[] = [
  "codex",
  "claude",
  "google",
  "openai-compatible",
];

/**
 * Starter provider list modeled after T3 Code's Settings / Providers panel:
 * Codex, Claude, and Google ready to toggle, inspect, or clone into multi-account instances.
 */
export function createDefaultProviderInstances(): AiProviderInstance[] {
  return [
    {
      id: "codex",
      kind: "codex",
      displayName: "Codex",
      enabled: true,
      builtIn: true,
    },
    {
      id: "claude",
      kind: "claude",
      displayName: "Claude",
      enabled: false,
      builtIn: true,
    },
    {
      id: "google",
      kind: "google",
      displayName: "Google",
      enabled: true,
      builtIn: true,
    },
  ];
}

/**
 * Creates a brand-new provider instance with a collision-free ID and readable display name
 * (e.g. adding a second Google account creates `google-2` / `Google 账号 2`).
 */
export function createProviderInstance(
  kind: AiProviderKind,
  existing: readonly AiProviderInstance[],
  customName?: string,
): AiProviderInstance {
  const sameKindCount = existing.filter((p) => p.kind === kind).length;
  const usedIds = new Set(existing.map((p) => p.id));
  const prefix = kind === "openai-compatible" ? "api" : kind;
  let seq = sameKindCount + 1;
  let id = seq === 1 && !usedIds.has(prefix) ? prefix : `${prefix}-${seq}`;
  while (usedIds.has(id)) {
    seq += 1;
    id = `${prefix}-${seq}`;
  }

  const meta = AI_PROVIDER_KIND_META[kind];
  const displayName =
    customName?.trim() ||
    (sameKindCount === 0
      ? meta.defaultName
      : kind === "google"
        ? t("providers.googleName", { number: seq })
        : `${meta.defaultName} ${seq}`);

  const base: AiProviderInstance = {
    id,
    kind,
    displayName,
    enabled: true,
    builtIn: false,
  };

  if (kind === "google" && sameKindCount > 0) {
    // Never implicitly reuse another account, even after removing and re-adding a row.
    base.configDir = `~/.zbin-chrom/accounts/${id}-${Date.now()}`;
  }
  if (kind === "openai-compatible") {
    base.apiBaseUrl = "http://127.0.0.1:11434/v1";
    base.defaultModel = "qwen2.5:7b";
  }

  return base;
}

export interface ParsedProviderConfig {
  instances: AiProviderInstance[];
  /** Legacy plaintext API keys detected in pre-migration JSON, keyed by provider ID. */
  legacyApiKeys: Record<string, string>;
}

/**
 * Parses persisted provider JSON into clean `AiProviderInstance[]` (never carrying plaintext secrets)
 * while extracting any legacy `apiKey` fields separately so startup migration can safely move them
 * into the OS credential store before clearing the old fields on disk.
 */
export function parsePersistedProviderInstances(
  raw: unknown,
): ParsedProviderConfig {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { instances: createDefaultProviderInstances(), legacyApiKeys: {} };
  }
  const validKinds = new Set<string>(AI_PROVIDER_KINDS);
  const seen = new Set<string>();
  const out: AiProviderInstance[] = [];
  const legacyApiKeys: Record<string, string> = {};

  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === "string" ? rec.id.trim() : "";
    const kind = typeof rec.kind === "string" ? rec.kind.trim() : "";
    if (!id || !validKinds.has(kind) || seen.has(id)) continue;
    seen.add(id);

    const k = kind as AiProviderKind;
    const meta = AI_PROVIDER_KIND_META[k];
    const displayName =
      typeof rec.displayName === "string" && rec.displayName.trim()
        ? rec.displayName.trim()
        : meta.defaultName;

    const credentialRef =
      k === "openai-compatible" && isValidCredentialRef(rec.credentialRef)
        ? rec.credentialRef
        : undefined;

    if (
      k === "openai-compatible" &&
      typeof rec.apiKey === "string" &&
      rec.apiKey.trim()
    ) {
      legacyApiKeys[id] = rec.apiKey.trim();
    }

    out.push({
      id,
      kind: k,
      displayName,
      enabled: typeof rec.enabled === "boolean" ? rec.enabled : true,
      builtIn: Boolean(rec.builtIn),
      ...(typeof rec.binaryPath === "string" && rec.binaryPath.trim()
        ? { binaryPath: rec.binaryPath.trim() }
        : {}),
      ...(typeof rec.configDir === "string" && rec.configDir.trim()
        ? { configDir: rec.configDir.trim() }
        : {}),
      ...(typeof rec.defaultModel === "string" && rec.defaultModel.trim()
        ? { defaultModel: rec.defaultModel.trim() }
        : {}),
      ...(typeof rec.apiBaseUrl === "string" && rec.apiBaseUrl.trim()
        ? { apiBaseUrl: rec.apiBaseUrl.trim() }
        : {}),
      ...(credentialRef ? { credentialRef } : {}),
    });
  }

  return out.length > 0
    ? { instances: out, legacyApiKeys }
    : { instances: createDefaultProviderInstances(), legacyApiKeys: {} };
}

/**
 * Sanitizes persisted provider instances, preserving user customizations while guaranteeing
 * valid kinds, non-empty IDs, zero plaintext `apiKey` fields, and fallback defaults if empty/corrupt.
 */
export function sanitizeProviderInstances(
  raw: unknown,
): AiProviderInstance[] {
  return parsePersistedProviderInstances(raw).instances;
}

/**
 * Strips any accidental secret properties from provider instances before serialization
 * or passing into worker metadata files.
 */
export function stripProviderSecrets(
  instances: readonly AiProviderInstance[],
): AiProviderInstance[] {
  return instances.map((inst) => {
    const clean: AiProviderInstance = {
      id: inst.id,
      kind: inst.kind,
      displayName: inst.displayName,
      enabled: inst.enabled,
      ...(inst.builtIn ? { builtIn: true } : {}),
      ...(inst.binaryPath?.trim() ? { binaryPath: inst.binaryPath.trim() } : {}),
      ...(inst.configDir?.trim() ? { configDir: inst.configDir.trim() } : {}),
      ...(inst.defaultModel?.trim()
        ? { defaultModel: inst.defaultModel.trim() }
        : {}),
      ...(inst.apiBaseUrl?.trim() ? { apiBaseUrl: inst.apiBaseUrl.trim() } : {}),
      ...(inst.kind === "openai-compatible" &&
      isValidCredentialRef(inst.credentialRef)
        ? { credentialRef: inst.credentialRef }
        : {}),
    };
    return clean;
  });
}

/**
 * Prepares provider instances for persisting to `ai-providers.json`:
 * - Normal configs store ONLY opaque `credentialRef`, never plaintext API keys.
 * - Only providers with an explicitly preserved failed legacy migration retain
 *   their old recoverable `apiKey` field until migration succeeds or the user deletes/replaces it.
 */
export function serializeProviderInstancesForDisk(
  instances: readonly AiProviderInstance[],
  preserveLegacyKeys?: ReadonlyMap<string, string>,
): Array<AiProviderInstance & { apiKey?: string }> {
  return stripProviderSecrets(instances).map((clean) => {
    const legacy =
      clean.kind === "openai-compatible" && !clean.credentialRef
        ? preserveLegacyKeys?.get(clean.id)?.trim()
        : undefined;
    return legacy ? { ...clean, apiKey: legacy } : clean;
  });
}

/**
 * Builds a sanitized, support-safe diagnostic summary of AI providers and credential
 * storage modes. Guarantees zero plaintext API keys or credentials appear in output.
 */
export function buildProviderDiagnosticsText(params: {
  instances: readonly AiProviderInstance[];
  statuses?: Readonly<Record<string, AiProviderProbeStatus>>;
  credentialStates?: Readonly<Record<string, ProviderCredentialState>>;
  availability?: CredentialAvailability;
  lastError?: string | null;
  extraSecrets?: readonly (string | null | undefined)[];
}): string {
  const lines: string[] = [
    `credentialStore: available=${Boolean(params.availability?.available)} backend=${params.availability?.backend ?? "unknown"}${params.availability?.reason ? ` reason=${params.availability.reason}` : ""}`,
  ];

  for (const inst of stripProviderSecrets(params.instances)) {
    const st = params.statuses?.[inst.id];
    const cred = params.credentialStates?.[inst.id];
    const parts: string[] = [
      `id=${inst.id}`,
      `kind=${inst.kind}`,
      `enabled=${inst.enabled}`,
    ];
    if (inst.defaultModel) parts.push(`model=${inst.defaultModel}`);
    if (inst.apiBaseUrl) {
      parts.push(`apiBaseUrl=${sanitizeUrlForDisplay(inst.apiBaseUrl) ?? ""}`);
    }
    if (inst.kind === "openai-compatible") {
      const mode = cred?.mode ?? (inst.credentialRef ? "keychain" : "none");
      parts.push(`credentialMode=${mode}`);
      if (inst.credentialRef) parts.push(`credentialRef=${inst.credentialRef}`);
      if (cred?.migrationError) parts.push(`migrationError=${cred.migrationError}`);
    }
    if (st) {
      parts.push(`authStatus=${st.authStatus}`);
      parts.push(`ready=${st.ready}`);
      if (st.hint) parts.push(`hint=${providerText(st.hint)}`);
    }
    lines.push(parts.join(" "));
  }

  if (params.lastError) {
    lines.push(`lastError: ${params.lastError}`);
  }

  return redactSecrets(lines.join("\n"), params.extraSecrets);
}

/**
 * Extracts a crisp `vX.Y.Z` version string from raw CLI `--version` output
 * (e.g. `codex-cli 0.177.4` -> `v0.177.4`, `2.1.278 (Claude Code)` -> `v2.1.278`).
 */
export function normalizeSemver(raw: string | undefined | null): string | undefined {
  if (!raw) return undefined;
  const match = raw.match(/v?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)/);
  if (match?.[1]) return `v${match[1]}`;
  const trimmed = raw.trim();
  return trimmed ? trimmed.slice(0, 28) : undefined;
}

/**
 * Privacy-friendly identity masking for display in the provider detail panel
 * (e.g. `zbin92231@gmail.com` -> `zb***31@gmail.com`).
 */
export function maskIdentity(raw: string | undefined | null): string | undefined {
  if (!raw) return undefined;
  const s = raw.trim();
  if (!s) return undefined;
  const atIdx = s.indexOf("@");
  if (atIdx > 0) {
    const local = s.slice(0, atIdx);
    const domain = s.slice(atIdx + 1);
    if (local.length <= 2) return `${local[0]}***@${domain}`;
    if (local.length <= 5) return `${local.slice(0, 2)}***@${domain}`;
    return `${local.slice(0, 2)}***${local.slice(-2)}@${domain}`;
  }
  if (s.length <= 4) return `${s[0]}***`;
  return `${s.slice(0, 2)}***${s.slice(-2)}`;
}

/**
 * Formats the subtitle shown beneath each provider row in T3 Code's style:
 * e.g. `已停用`, `已认证 · ChatGPT Pro Subscription`, `已认证 · Google account`, `未安装 CLI`.
 */
export function formatProviderRowSubtitle(
  instance: AiProviderInstance,
  status: AiProviderProbeStatus | undefined,
): string {
  if (!instance.enabled) return t("providers.disabled");
  if (!status) return t("providers.pending");
  if (status.authStatus === "check_failed") return t("providers.failed");
  if (instance.kind === "google" && status.authStatus === "configured") {
    return t("providers.configured", { method: providerText(status.authMethodLabel || t("providers.unverified")) });
  }
  if (status.ready) {
    const method =
      status.authMethodLabel ||
      (instance.kind === "openai-compatible"
        ? instance.apiBaseUrl || t("providers.endpoint")
        : t("providers.local"));
    return t("providers.authenticated", { method: providerText(method) });
  }
  if (!status.installed && instance.kind !== "openai-compatible") {
    return t("providers.missing");
  }
  if (instance.kind === "openai-compatible") {
    return status.hint ? providerText(status.hint) : t("providers.api");
  }
  return t("providers.signedOut");
}

/**
 * Formats the relative last-checked label (e.g. `检查于 刚刚` / `检查于 35 分钟前`).
 */
export function formatCheckedAgo(
  checkedAt: number | null | undefined,
  now: number = Date.now(),
): string {
  if (!checkedAt || checkedAt <= 0) return t("providers.never");
  const diffSec = Math.max(0, Math.floor((now - checkedAt) / 1000));
  if (diffSec < 60) return t("providers.now");
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return t("providers.minutes", { count: diffMin });
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return t("providers.hours", { count: diffHr });
  const diffDay = Math.floor(diffHr / 24);
  return t("providers.days", { count: diffDay });
}

export type AiServiceCategory =
  | "offline-rules"
  | "local-model"
  | "cli-cloud-account"
  | "external-api";

export type AiCostEstimateKind = "none" | "local-compute" | "unknown";

export interface AiProviderDisclosure {
  category: AiServiceCategory;
  categoryLabel: string;
  sendsToRemoteModel: boolean;
  serviceTarget: string;
  endpointHost?: string;
  modelName?: string;
  quotaSource: string;
  costEstimateKind: AiCostEstimateKind;
  costEstimateLabel: string;
}

export interface FailoverAuthorization {
  /** Must be explicitly enabled by the user before execution; defaults to false. */
  allowFallback?: boolean;
  /** Explicit provider instance IDs authorized as fallbacks (beyond the primary provider). */
  authorizedFallbackIds?: readonly string[];
}

export function isLocalLoopbackUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl?.trim()) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    return (
      host === "localhost" ||
      host === "::1" ||
      host === "127.0.0.1" ||
      /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)
    );
  } catch {
    return false;
  }
}

export function extractEndpointHost(rawUrl: string | undefined): string | undefined {
  if (!rawUrl?.trim()) return undefined;
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.host || undefined;
  } catch {
    return undefined;
  }
}

export function describeOfflineRulesDisclosure(): AiProviderDisclosure {
  return {
    category: "offline-rules",
    categoryLabel: t("consent.catOfflineRules"),
    sendsToRemoteModel: false,
    serviceTarget: t("consent.targetOfflineRules"),
    quotaSource: t("consent.quotaOfflineRules"),
    costEstimateKind: "none",
    costEstimateLabel: t("consent.costOfflineRules"),
  };
}

/**
 * Classifies an AI provider instance into a clear execution category
 * (local on-device model vs signed-in CLI cloud account vs external custom API),
 * identifying destination service, quota bearer, and cost estimate (explicitly unknown when unestimable).
 */
export function describeProviderService(
  instance: AiProviderInstance,
  status?: AiProviderProbeStatus,
): AiProviderDisclosure {
  const modelName = instance.defaultModel?.trim() || undefined;
  const modelSuffix = modelName ? ` · ${modelName}` : "";

  if (instance.kind === "openai-compatible") {
    const endpointHost = extractEndpointHost(instance.apiBaseUrl);
    const endpointLabel = endpointHost || t("consent.unsetEndpoint");
    if (isLocalLoopbackUrl(instance.apiBaseUrl)) {
      return {
        category: "local-model",
        categoryLabel: t("consent.catLocalModel"),
        sendsToRemoteModel: false,
        serviceTarget: t("consent.targetLocalModel", {
          name: instance.displayName,
          endpoint: endpointLabel,
          model: modelName || t("consent.defaultModel"),
        }),
        endpointHost,
        modelName,
        quotaSource: t("consent.quotaLocalModel"),
        costEstimateKind: "local-compute",
        costEstimateLabel: t("consent.costLocalModel"),
      };
    }

    return {
      category: "external-api",
      categoryLabel: t("consent.catExternalApi"),
      sendsToRemoteModel: true,
      serviceTarget: t("consent.targetExternalApi", {
        name: instance.displayName,
        endpoint: endpointLabel,
        model: modelName || t("consent.defaultModel"),
      }),
      endpointHost,
      modelName,
      quotaSource: instance.credentialRef?.trim()
        ? t("consent.quotaExternalApiKey", { endpoint: endpointLabel })
        : t("consent.quotaExternalApi", { endpoint: endpointLabel }),
      costEstimateKind: "unknown",
      costEstimateLabel: t("consent.costUnknown"),
    };
  }

  const identityPart = status?.identity ? ` (${status.identity})` : "";
  const methodLabel = status?.authMethodLabel
    ? providerText(status.authMethodLabel)
    : undefined;

  if (instance.kind === "codex") {
    const quotaSource =
      status?.authMethodLabel === "OpenAI API Key"
        ? t("consent.quotaOpenAiKey")
        : methodLabel
          ? t("consent.quotaSignedInMethod", {
              provider: "OpenAI",
              method: methodLabel,
              identity: identityPart,
            })
          : t("consent.quotaCodexDefault", { identity: identityPart });
    return {
      category: "cli-cloud-account",
      categoryLabel: t("consent.catCliCloud"),
      sendsToRemoteModel: true,
      serviceTarget: t("consent.targetCodex", {
        name: instance.displayName,
        model: modelSuffix,
        identity: identityPart,
      }),
      modelName,
      quotaSource,
      costEstimateKind: "unknown",
      costEstimateLabel: t("consent.costUnknown"),
    };
  }

  if (instance.kind === "claude") {
    const quotaSource =
      status?.authMethodLabel === "Anthropic API Key"
        ? t("consent.quotaAnthropicKey")
        : methodLabel
          ? t("consent.quotaSignedInMethod", {
              provider: "Anthropic Claude",
              method: methodLabel,
              identity: identityPart,
            })
          : t("consent.quotaClaudeDefault", { identity: identityPart });
    return {
      category: "cli-cloud-account",
      categoryLabel: t("consent.catCliCloud"),
      sendsToRemoteModel: true,
      serviceTarget: t("consent.targetClaude", {
        name: instance.displayName,
        model: modelSuffix,
        identity: identityPart,
      }),
      modelName,
      quotaSource,
      costEstimateKind: "unknown",
      costEstimateLabel: t("consent.costUnknown"),
    };
  }

  // Google (Gemini CLI)
  const quotaSource =
    status?.authMethodLabel === "Gemini API Key"
      ? t("consent.quotaGeminiKey")
      : status?.authMethodLabel === "Vertex AI"
        ? t("consent.quotaVertexAi")
        : t("consent.quotaGoogleDefault", { identity: identityPart });
  return {
    category: "cli-cloud-account",
    categoryLabel: t("consent.catCliCloud"),
    sendsToRemoteModel: true,
    serviceTarget: t("consent.targetGoogle", {
      name: instance.displayName,
      model: modelSuffix,
      identity: identityPart,
    }),
    modelName,
    quotaSource,
    costEstimateKind: "unknown",
    costEstimateLabel: t("consent.costUnknown"),
  };
}

/**
 * Builds the ordered candidate list of runnable provider instances for an AI organize job.
 * - `"auto"`: all enabled instances, ordering `ready` instances first (in user list order), followed by other enabled instances.
 * - Legacy `"openai"` / `"google"`: maps to matching enabled kind instances.
 * - Specific `instanceId`: returns ONLY that instance (if enabled), never silently falling back to unrelated providers.
 */
export function resolveExecutionOrder(
  instances: readonly AiProviderInstance[],
  statuses: Readonly<Record<string, AiProviderProbeStatus>>,
  choice: string,
): AiProviderInstance[] {
  const enabled = instances.filter((i) => i.enabled);
  if (choice !== "auto" && instances.some((i) => i.id === choice && !i.enabled)) return [];
  if (enabled.length === 0) return [];

  if (choice === "auto" || !choice) {
    const readyFirst = enabled.filter((i) => statuses[i.id]?.ready);
    const others = enabled.filter((i) => !statuses[i.id]?.ready);
    return [...readyFirst, ...others];
  }

  // Exact instance ID match
  const exact = enabled.find((i) => i.id === choice);
  if (exact) return [exact];

  // Backward-compatible legacy kind alias (`openai` -> `codex`)
  const targetKind: AiProviderKind | null =
    choice === "openai"
      ? "codex"
      : choice === "google" || choice === "codex" || choice === "claude"
        ? choice
        : null;
  if (targetKind) {
    const matching = enabled.filter((i) => i.kind === targetKind);
    if (matching.length > 0) return matching;
  }

  // Never silently fall back to unrelated providers when an explicit choice does not match.
  return [];
}

/**
 * Restricts candidate provider instances strictly to the confirmed primary provider
 * plus any fallback providers explicitly authorized by the user.
 */
export function resolveAuthorizedInstances(
  candidates: readonly AiProviderInstance[],
  auth?: FailoverAuthorization,
): AiProviderInstance[] {
  if (candidates.length === 0) return [];
  const primary = candidates[0]!;
  if (!auth?.allowFallback || !auth.authorizedFallbackIds?.length) {
    return [primary];
  }
  const allowed = new Set(auth.authorizedFallbackIds);
  const fallbacks = candidates
    .slice(1)
    .filter((inst) => inst.id !== primary.id && allowed.has(inst.id));
  return [primary, ...fallbacks];
}

// Single quotes keep user-entered paths literal, except for an explicit ~/ prefix.
function shellPath(value: string): string {
  const quote = (part: string) => "'" + part.replace(/'/g, "'\\''") + "'";
  if (value === "~") return '"$HOME"';
  if (value.startsWith("~/")) return '"$HOME"/' + quote(value.slice(2));
  return quote(value);
}

export function googleConfigIssue(instance: AiProviderInstance, list: readonly AiProviderInstance[]): string | undefined {
  if (instance.kind !== "google") return;
  if (!buildLoginCommand(instance)) return t("providers.invalidPath");
  const home = (i: AiProviderInstance) => {
    const dir = (i.configDir || "~").replace(/^~(?=\/|$)/, () => os.homedir());
    return normalize(dir).replace(/\/+$/, "");
  };
  if (list.some((other) => other.kind === "google" && other.id !== instance.id &&
      home(other) === home(instance) && (!instance.builtIn || other.builtIn))) {
    return t("providers.duplicateDir");
  }
}

export function buildLoginCommand(instance: AiProviderInstance, resolvedPath?: string): string | undefined {
  const meta = AI_PROVIDER_KIND_META[instance.kind];
  if (!meta.defaultLoginCommand) return undefined;
  const dir = instance.configDir?.trim();
  if (instance.kind === "google") {
    const bin = resolvedPath || instance.binaryPath?.trim() || "gemini";
    if (dir && !/^(?:~\/|\/|~$)/.test(dir)) return undefined;
    if (!/^(?:~\/|\/|[a-zA-Z0-9_][a-zA-Z0-9_.-]*$)/.test(bin)) return undefined;
    if (/[\r\n\0]/.test(bin + (dir || ""))) return undefined;
    const isolated = dir
      ? "-u GEMINI_API_KEY -u GOOGLE_API_KEY -u GOOGLE_GENAI_USE_VERTEXAI -u GOOGLE_APPLICATION_CREDENTIALS -u GOOGLE_CLOUD_ACCESS_TOKEN "
      : "";
    return `env ${isolated}GEMINI_CLI_HOME=${shellPath(dir || "~")} GEMINI_DEFAULT_AUTH_TYPE=oauth-personal ${shellPath(bin)}`;
  }
  if (dir && meta.configEnvVar) {
    return `${meta.configEnvVar}="${dir}" ${meta.defaultLoginCommand}`;
  }
  return meta.defaultLoginCommand;
}
