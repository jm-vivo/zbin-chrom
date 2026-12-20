import { openUrl } from "nsh";
import process from "process";
import { getBrowserAppName, getBrowserMeta, normalizePlatform } from "./browsers";
import type { Source } from "./types";

export type LaunchCapability = "profile" | "browser" | "default";
export type LaunchMode = "profile" | "browser" | "default";
export type LaunchFailureReason =
  | "command_failed"
  | "command_error"
  | "profile_unavailable"
  | "unsupported_platform"
  | "default_failed";

export type LaunchSource = Pick<Source, "browser" | "profileDir" | "origin"> &
  Partial<Pick<Source, "id" | "name" | "account" | "channel">>;

export interface LaunchSpec {
  command: string;
  args: string[];
}

export interface LaunchPlan {
  capability: LaunchCapability;
  appName?: string;
  browserLabel?: string;
  profileDir?: string;
  spec: LaunchSpec | null;
}

/**
 * Resolves a concrete local Chromium profile directory when the source can
 * reliably target a specific profile on disk.
 *
 * Extension-synced and imported sources currently lack a verified local profile
 * directory binding (future S10 persistent bindings can hook in here).
 */
export function resolveProfileDirectory(
  source: Pick<Source, "profileDir" | "origin"> | undefined,
): string | null {
  if (!source) return null;
  if (source.origin === "extension" || source.origin === "imported" || source.origin === "x") {
    return null;
  }
  const dir = source.profileDir?.trim();
  if (!dir) return null;
  if (
    dir.startsWith("-") ||
    dir.includes("/") ||
    dir.includes("\\") ||
    dir.includes("\0")
  ) {
    return null;
  }
  return dir;
}

/**
 * Classifies how accurately a launch target can be addressed on `platform`:
 * - `"profile"`: can pass `--profile-directory=<dir>` to the exact browser profile.
 * - `"browser"`: can open the browser application only; active account is NOT guaranteed.
 * - `"default"`: no specific browser/profile command on this platform (or no source given).
 */
export function launchCapability(
  source: LaunchSource | undefined,
  platform: string = process.platform,
): LaunchCapability {
  if (!source) return "default";
  const os = normalizePlatform(platform);
  if (os !== "macos") return "default";
  return resolveProfileDirectory(source) ? "profile" : "browser";
}

export function canTargetProfile(
  source: LaunchSource | undefined,
  platform: string = process.platform,
): boolean {
  return launchCapability(source, platform) === "profile";
}

/**
 * Builds the OS command to open `url` for `source` when supported on `platform`.
 * On macOS:
 * - For local disk profiles with a valid directory:
 *   `open -na "<App Name>" --args --profile-directory=<dir> <url>`
 * - For extension-synced or imported sources (no local profile directory):
 *   `open -a "<App Name>" <url>` (targets browser app only, NOT a specific account)
 * On other platforms (v0.1): returns `null`.
 */
export function launchCommand(
  source: LaunchSource,
  url: string,
  platform: string = process.platform,
): LaunchSpec | null {
  const os = normalizePlatform(platform);
  if (os !== "macos") return null;

  const appName = getBrowserAppName(source.browser, source.channel);
  const profileDir = resolveProfileDirectory(source);
  if (!profileDir) {
    return {
      command: "open",
      args: ["-a", appName, url],
    };
  }

  return {
    command: "open",
    args: [
      "-na",
      appName,
      "--args",
      `--profile-directory=${profileDir}`,
      url,
    ],
  };
}

/**
 * Computes a complete, inspectable launch plan before spawning any process.
 */
export function planLaunch(
  source: LaunchSource | undefined,
  url: string,
  platform: string = process.platform,
): LaunchPlan {
  if (!source) {
    return { capability: "default", spec: null };
  }
  const meta = getBrowserMeta(source.browser);
  const appName = getBrowserAppName(source.browser, source.channel);
  const browserLabel = source.channel ?? meta.shortLabel;
  const capability = launchCapability(source, platform);
  const profileDir =
    capability === "profile"
      ? (resolveProfileDirectory(source) ?? undefined)
      : undefined;
  const spec = launchCommand(source, url, platform);
  return {
    capability,
    appName,
    browserLabel,
    profileDir,
    spec,
  };
}

export interface OpenInSourceOptions {
  /**
   * Explicit launch mode. Pass `"default"` only when the user explicitly chooses
   * the system default browser (or when no source is targeted). Targeted launches
   * NEVER silently fall back to `openUrl` on failure or unsupported platforms.
   */
  mode?: LaunchMode;
  platform?: string;
  runCommand?: (
    command: string,
    args: string[],
  ) => Promise<{ code?: number | null; stderr?: string }>;
  openDefaultUrl?: (url: string) => Promise<{ opened: boolean }>;
}

export interface OpenInSourceResult {
  method: LaunchMode;
  capability: LaunchCapability;
  opened: boolean;
  reason?: LaunchFailureReason;
  error?: string;
  command?: LaunchSpec;
}

/**
 * Opens `url` in the requested browser profile/app (or explicitly in the system
 * default browser when `source` is undefined or `options.mode === "default"`).
 *
 * Never silently falls back to the system default browser when a targeted launch
 * fails or is unsupported on the current platform.
 */
export async function openInSource(
  source: LaunchSource | undefined,
  url: string,
  options: OpenInSourceOptions = {},
): Promise<OpenInSourceResult> {
  const platform = options.platform ?? process.platform;
  const runCmd =
    options.runCommand ??
    ((command: string, args: string[]) => process.run(command, args));
  const openDefault = options.openDefaultUrl ?? ((u: string) => openUrl(u));

  const capability = launchCapability(source, platform);
  const explicitDefault = options.mode === "default" || !source;

  if (explicitDefault) {
    try {
      const res = await openDefault(url);
      if (res.opened) {
        return { method: "default", capability, opened: true };
      }
      return {
        method: "default",
        capability,
        opened: false,
        reason: "default_failed",
      };
    } catch (err) {
      return {
        method: "default",
        capability,
        opened: false,
        reason: "default_failed",
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  if (capability === "default") {
    return {
      method: options.mode ?? "default",
      capability: "default",
      opened: false,
      reason: "unsupported_platform",
    };
  }

  if (options.mode === "profile" && capability !== "profile") {
    return {
      method: "profile",
      capability,
      opened: false,
      reason: "profile_unavailable",
    };
  }

  const requestedMode: "profile" | "browser" =
    options.mode === "browser" ? "browser" : capability;

  const spec: LaunchSpec | null =
    requestedMode === "browser"
      ? {
          command: "open",
          args: ["-a", getBrowserAppName(source.browser, source.channel), url],
        }
      : launchCommand(source, url, platform);

  if (!spec) {
    return {
      method: "default",
      capability: "default",
      opened: false,
      reason: "unsupported_platform",
    };
  }

  try {
    const output = await runCmd(spec.command, spec.args);
    if (output.code === 0) {
      return {
        method: requestedMode,
        capability,
        opened: true,
        command: spec,
      };
    }
    const detail = output.stderr?.trim();
    return {
      method: requestedMode,
      capability,
      opened: false,
      reason: "command_failed",
      error: detail || `exit ${output.code ?? "unknown"}`,
      command: spec,
    };
  } catch (err) {
    return {
      method: requestedMode,
      capability,
      opened: false,
      reason: "command_error",
      error: err instanceof Error ? err.message : String(err),
      command: spec,
    };
  }
}
