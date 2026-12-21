export const DESKTOP_APP_VERSION = "0.1.0";
export const EXTENSION_SCHEMA_VERSION = 1;
export const MIN_COMPATIBLE_EXTENSION_VERSION = "0.2.0";

export type SupportedLocale = "zh-CN" | "en";

export type ExtensionCompatState =
  | "current"
  | "update_available"
  | "incompatible"
  | "unknown";

export interface ExtensionCompatibilityInput {
  diskVersion: string | null;
  loadedVersion: string | null;
  minVersion?: string;
  desktopVersion?: string;
  schemaVersion?: number;
}

export interface ExtensionCompatibilityResult {
  state: ExtensionCompatState;
  diskVersion: string | null;
  loadedVersion: string | null;
  minVersion: string;
  desktopVersion: string;
  schemaVersion: number;
  needsReload: boolean;
}

/**
 * Parses a dotted semantic version (e.g. "0.2.3" or "v0.2.3") into a 3-tuple.
 * Returns null if the value cannot be parsed cleanly.
 */
export function parseSemver(
  version?: string | null,
): [number, number, number] | null {
  if (!version || typeof version !== "string") return null;
  const cleaned = version.trim().replace(/^v/i, "");
  const match = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(cleaned);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/**
 * Compares two semver strings. Returns < 0 if a < b, 0 if equal, > 0 if a > b.
 */
export function compareVersions(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i += 1) {
    if (pa[i]! !== pb[i]!) return pa[i]! - pb[i]!;
  }
  return 0;
}

/**
 * Evaluates compatibility between the desktop app's bundled/disk extension file
 * and the version actually loaded in the user's browser.
 * Desktop and extension versions are intentionally independent.
 */
export function evaluateExtensionCompatibility(
  input: ExtensionCompatibilityInput,
): ExtensionCompatibilityResult {
  const minVersion = input.minVersion ?? MIN_COMPATIBLE_EXTENSION_VERSION;
  const desktopVersion = input.desktopVersion ?? DESKTOP_APP_VERSION;
  const schemaVersion = input.schemaVersion ?? EXTENSION_SCHEMA_VERSION;
  const diskVersion = input.diskVersion?.trim() || null;
  const loadedVersion = input.loadedVersion?.trim() || null;

  if (!loadedVersion || !parseSemver(loadedVersion)) {
    return {
      state: "unknown",
      diskVersion,
      loadedVersion: loadedVersion ?? null,
      minVersion,
      desktopVersion,
      schemaVersion,
      needsReload: true,
    };
  }

  if (parseSemver(minVersion) && compareVersions(loadedVersion, minVersion) < 0) {
    return {
      state: "incompatible",
      diskVersion,
      loadedVersion,
      minVersion,
      desktopVersion,
      schemaVersion,
      needsReload: true,
    };
  }

  if (
    diskVersion &&
    parseSemver(diskVersion) &&
    compareVersions(loadedVersion, diskVersion) < 0
  ) {
    return {
      state: "update_available",
      diskVersion,
      loadedVersion,
      minVersion,
      desktopVersion,
      schemaVersion,
      needsReload: true,
    };
  }

  return {
    state: "current",
    diskVersion,
    loadedVersion,
    minVersion,
    desktopVersion,
    schemaVersion,
    needsReload: false,
  };
}

/**
 * Resolves the companion extension popup language:
 * 1. Follow the desktop app's active locale when connected to the local bridge.
 * 2. Otherwise fall back to the browser UI language (zh* -> zh-CN, else en).
 */
export function resolveExtensionLocale(
  bridgeLocale?: string | null,
  browserLanguage?: string | null,
): SupportedLocale {
  if (bridgeLocale === "zh-CN" || bridgeLocale === "en") {
    return bridgeLocale;
  }
  const normalized = (browserLanguage ?? "").trim().toLowerCase();
  if (normalized.startsWith("zh")) {
    return "zh-CN";
  }
  return "en";
}
