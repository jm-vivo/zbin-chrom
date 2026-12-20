export type AiProviderKind =
  | "codex"
  | "claude"
  | "google"
  | "openai-compatible";

export type AiProviderAuthStatus =
  | "authenticated"
  | "unauthenticated"
  | "disabled"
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
  /** Only for `openai-compatible`: bearer API key (optional for local Ollama). */
  apiKey?: string;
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
  shortGlyph: string;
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
      shortGlyph: "◎",
      defaultName: "Codex",
      configEnvVar: "CODEX_HOME",
      configDirPlaceholder: "留空使用 ~/.codex，多账号可填如 ~/.codex-work",
      modelPlaceholder: "留空使用默认，如 gpt-5.4-mini",
      description: "复用本机 Codex CLI 的 ChatGPT / OpenAI 登录态，免填 API Key",
      defaultLoginCommand: "codex login",
    },
    claude: {
      kind: "claude",
      label: "Claude (Anthropic)",
      shortGlyph: "✳",
      defaultName: "Claude",
      configEnvVar: "CLAUDE_CONFIG_DIR",
      configDirPlaceholder: "留空使用 ~/.claude，多账号可填如 ~/.claude-work",
      modelPlaceholder: "留空使用默认，如 claude-sonnet-4-5",
      description: "复用本机 Claude Code CLI 登录态，支持多配置目录隔离",
      defaultLoginCommand: "claude auth login",
    },
    google: {
      kind: "google",
      label: "Google (Gemini)",
      shortGlyph: "▲",
      defaultName: "Google",
      configEnvVar: "GEMINI_CLI_HOME",
      configDirPlaceholder: "留空使用 ~/.gemini，多账号可填如 ~/.gemini-two",
      modelPlaceholder: "留空使用默认，如 gemini-2.5-flash",
      description: "复用本机 Google 账号 OAuth 认证，支持添加多个 Google 账号实例",
      defaultLoginCommand: "gemini",
    },
    "openai-compatible": {
      kind: "openai-compatible",
      label: "OpenAI 兼容 API",
      shortGlyph: "⌘",
      defaultName: "自定义 API",
      modelPlaceholder: "例如 gpt-4o-mini / deepseek-chat / qwen2.5",
      description: "接入任意 OpenAI 兼容接口（如 Ollama、DeepSeek、OpenRouter 或自建网关）",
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
        ? `Google 账号 ${seq}`
        : `${meta.defaultName} ${seq}`);

  const base: AiProviderInstance = {
    id,
    kind,
    displayName,
    enabled: true,
    builtIn: false,
  };

  if (kind === "openai-compatible") {
    base.apiBaseUrl = "http://127.0.0.1:11434/v1";
    base.defaultModel = "qwen2.5:7b";
  }

  return base;
}

/**
 * Sanitizes persisted provider instances, preserving user customizations while guaranteeing
 * valid kinds, non-empty IDs, and fallback defaults if empty/corrupt.
 */
export function sanitizeProviderInstances(
  raw: unknown,
): AiProviderInstance[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return createDefaultProviderInstances();
  }
  const validKinds = new Set<string>(AI_PROVIDER_KINDS);
  const seen = new Set<string>();
  const out: AiProviderInstance[] = [];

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
      ...(typeof rec.apiKey === "string" && rec.apiKey.trim()
        ? { apiKey: rec.apiKey.trim() }
        : {}),
    });
  }

  return out.length > 0 ? out : createDefaultProviderInstances();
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
  if (!instance.enabled) return "已停用";
  if (!status) return "待检测…";
  if (status.ready) {
    const method =
      status.authMethodLabel ||
      (instance.kind === "openai-compatible"
        ? instance.apiBaseUrl || "自定义端点"
        : "本地账号");
    return `已认证 · ${method}`;
  }
  if (!status.installed && instance.kind !== "openai-compatible") {
    return "未检测到 CLI";
  }
  if (instance.kind === "openai-compatible") {
    return status.hint || "请填写 API 地址与模型名";
  }
  return "未认证 · 需登录授权";
}

/**
 * Formats the relative last-checked label (e.g. `检查于 刚刚` / `检查于 35 分钟前`).
 */
export function formatCheckedAgo(
  checkedAt: number | null | undefined,
  now: number = Date.now(),
): string {
  if (!checkedAt || checkedAt <= 0) return "尚未检测";
  const diffSec = Math.max(0, Math.floor((now - checkedAt) / 1000));
  if (diffSec < 60) return "检查于 刚刚";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `检查于 ${diffMin} 分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `检查于 ${diffHr} 小时前`;
  const diffDay = Math.floor(diffHr / 24);
  return `检查于 ${diffDay} 天前`;
}

/**
 * Builds the ordered fallback list of runnable provider instances for an AI organize job.
 * - `"auto"`: all enabled instances, ordering `ready` instances first (in user list order), followed by other enabled instances.
 * - Legacy `"openai"` / `"google"`: maps to matching enabled kind instances.
 * - Specific `instanceId`: places that instance first (if enabled), without forcing disabled ones.
 */
export function resolveExecutionOrder(
  instances: readonly AiProviderInstance[],
  statuses: Readonly<Record<string, AiProviderProbeStatus>>,
  choice: string,
): AiProviderInstance[] {
  const enabled = instances.filter((i) => i.enabled);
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

  return enabled;
}

/**
 * Returns a copyable login command that respects any custom isolated `configDir`.
 */
export function buildLoginCommand(instance: AiProviderInstance): string | undefined {
  const meta = AI_PROVIDER_KIND_META[instance.kind];
  if (!meta.defaultLoginCommand) return undefined;
  const dir = instance.configDir?.trim();
  if (dir && meta.configEnvVar) {
    return `${meta.configEnvVar}="${dir}" ${meta.defaultLoginCommand}`;
  }
  return meta.defaultLoginCommand;
}
