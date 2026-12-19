import fs from "fs/promises";
import os from "os";
import { join } from "path";
import process from "process";
import { allBrowserDataRoots } from "./browsers";
import {
  parseLocalState,
  parsePreferencesAccount,
  type ProfileMeta,
} from "./local-state";
import type { DiscoveryError, Source } from "./types";

export interface FsLike {
  exists(path: string): Promise<boolean>;
  readFile(path: string, encoding: "utf8"): Promise<string>;
  readdir(path: string): Promise<string[]>;
  stat(path: string): Promise<{ mtimeMs: number }>;
}

export interface DiscoverOptions {
  platform?: string;
  homeDir?: string;
  fs?: FsLike;
}

export interface DiscoverResult {
  sources: Source[];
  errors: DiscoveryError[];
}

const SKIP_DIRS = new Set([
  "Crashpad",
  "GrShaderCache",
  "GraphiteDawnCache",
  "ShaderCache",
  "Subresource Filter",
  "WidevineCdm",
  "Safe Browsing",
  "CertificateRevocation",
  "Crowd Deny",
  "FileTypePolicies",
  "MEIPreload",
  "OriginTrials",
  "PKIMetadata",
  "SSLErrorAssistant",
  "SafetyTips",
  "System Profile",
  "Guest Profile",
  "Snapshots",
]);

function getErrorCode(err: unknown): string {
  if (err && typeof err === "object" && "code" in err) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === "string" && code) return code;
  }
  return "UNKNOWN";
}

function isPermissionError(code: string): boolean {
  return (
    code === "EPERM" ||
    code === "EACCES" ||
    code === "ERR_ACCESS_DENIED"
  );
}

function isCandidateProfileDir(name: string): boolean {
  if (!name || name.startsWith(".") || SKIP_DIRS.has(name)) return false;
  return name === "Default" || /^Profile \d+$/.test(name) || /^Person \d+$/.test(name);
}

/**
 * Discovers installed Chromium-family browser profiles (across stable + Beta/Canary channels)
 * and enriches each profile with its Google account email from `Local State` and `<Profile>/Preferences`.
 * Permission failures (EPERM / EACCES / ERR_ACCESS_DENIED) are captured in `errors` rather than thrown.
 */
export async function discoverSources(
  options: DiscoverOptions = {},
): Promise<DiscoverResult> {
  const fsImpl: FsLike = options.fs ?? fs;
  const platform = options.platform ?? process.platform;
  let homeDir = options.homeDir;

  if (!homeDir) {
    try {
      homeDir = os.homedir();
    } catch (err) {
      return {
        sources: [],
        errors: [
          {
            browser: "chrome",
            path: "~",
            code: getErrorCode(err),
            message: err instanceof Error ? err.message : String(err),
          },
        ],
      };
    }
  }

  const sources: Source[] = [];
  const errors: DiscoveryError[] = [];
  const roots = allBrowserDataRoots(platform, homeDir);

  for (const root of roots) {
    const baseDir = root.dir;

    let baseExists = false;
    try {
      baseExists = await fsImpl.exists(baseDir);
    } catch (err) {
      const code = getErrorCode(err);
      if (isPermissionError(code)) {
        errors.push({
          browser: root.kind,
          path: baseDir,
          code,
          message: err instanceof Error ? err.message : undefined,
        });
      }
      continue;
    }

    if (!baseExists) continue;

    // 1. Read Local State metadata
    const profileMap = new Map<string, ProfileMeta>();
    const localStatePath = join(baseDir, "Local State");

    try {
      if (await fsImpl.exists(localStatePath)) {
        const text = await fsImpl.readFile(localStatePath, "utf8");
        for (const meta of parseLocalState(text)) {
          profileMap.set(meta.profileDir, meta);
        }
      }
    } catch (err) {
      const code = getErrorCode(err);
      if (isPermissionError(code)) {
        errors.push({
          browser: root.kind,
          path: localStatePath,
          code,
          message: err instanceof Error ? err.message : undefined,
        });
        continue;
      }
    }

    // 2. Union with directory scan so profiles missing from Local State are never dropped
    try {
      const entries = await fsImpl.readdir(baseDir);
      for (const entry of entries) {
        if (!isCandidateProfileDir(entry)) continue;
        if (!profileMap.has(entry)) {
          profileMap.set(entry, {
            profileDir: entry,
            name: entry === "Default" ? "默认" : entry,
          });
        }
      }
    } catch (err) {
      const code = getErrorCode(err);
      if (isPermissionError(code) && profileMap.size === 0) {
        errors.push({
          browser: root.kind,
          path: baseDir,
          code,
          message: err instanceof Error ? err.message : undefined,
        });
        continue;
      }
    }

    const profiles = Array.from(profileMap.values()).sort((a, b) => {
      if (a.profileDir === "Default") return -1;
      if (b.profileDir === "Default") return 1;
      return a.profileDir.localeCompare(b.profileDir);
    });

    for (const profile of profiles) {
      const bookmarksPath = join(baseDir, profile.profileDir, "Bookmarks");
      try {
        if (!(await fsImpl.exists(bookmarksPath))) continue;
        const stats = await fsImpl.stat(bookmarksPath);

        // 3. Fallback to <Profile>/Preferences for Google account email when Local State omits it
        let account = profile.account;
        let gaiaName = profile.gaiaName;
        let displayName = profile.name;

        if (!account) {
          const prefsPath = join(baseDir, profile.profileDir, "Preferences");
          try {
            if (await fsImpl.exists(prefsPath)) {
              const prefText = await fsImpl.readFile(prefsPath, "utf8");
              const prefInfo = parsePreferencesAccount(prefText);
              if (prefInfo.account) account = prefInfo.account;
              if (!gaiaName && prefInfo.gaiaName) gaiaName = prefInfo.gaiaName;
              if (
                (displayName === "默认" || /^Profile \d+$/.test(displayName)) &&
                prefInfo.profileName
              ) {
                displayName = prefInfo.profileName;
              }
            }
          } catch {
            // Optional enrichment — ignore if Preferences is unreadable
          }
        }

        const idPrefix = root.channelId
          ? `${root.kind}-${root.channelId}`
          : root.kind;

        sources.push({
          id: `${idPrefix}:${profile.profileDir}`,
          browser: root.kind,
          profileDir: profile.profileDir,
          name: displayName,
          account,
          gaiaName,
          channel: root.channelLabel,
          origin: "local",
          bookmarksPath,
          enabled: true,
          mtimeMs: stats.mtimeMs,
        });
      } catch (err) {
        const code = getErrorCode(err);
        if (isPermissionError(code)) {
          errors.push({
            browser: root.kind,
            path: bookmarksPath,
            code,
            message: err instanceof Error ? err.message : undefined,
          });
        }
      }
    }
  }

  return { sources, errors };
}
