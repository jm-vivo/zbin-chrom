import fs from "fs/promises";
import os from "os";
import { join } from "path";
import process from "process";
import { BROWSERS, userDataDir } from "./browsers";
import { parseLocalState, type ProfileMeta } from "./local-state";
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

function isProfileDirName(name: string): boolean {
  return name === "Default" || /^Profile \d+$/.test(name);
}

/**
 * Discovers installed Chromium-family browser profiles and their Bookmarks files.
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

  for (const browser of BROWSERS) {
    const baseDir = userDataDir(browser.kind, platform, homeDir);
    if (!baseDir) continue;

    let baseExists = false;
    try {
      baseExists = await fsImpl.exists(baseDir);
    } catch (err) {
      const code = getErrorCode(err);
      if (isPermissionError(code)) {
        errors.push({
          browser: browser.kind,
          path: baseDir,
          code,
          message: err instanceof Error ? err.message : undefined,
        });
      }
      continue;
    }

    if (!baseExists) continue;

    let profiles: ProfileMeta[] = [];
    const localStatePath = join(baseDir, "Local State");

    try {
      if (await fsImpl.exists(localStatePath)) {
        const text = await fsImpl.readFile(localStatePath, "utf8");
        profiles = parseLocalState(text);
      }
    } catch (err) {
      const code = getErrorCode(err);
      if (isPermissionError(code)) {
        errors.push({
          browser: browser.kind,
          path: localStatePath,
          code,
          message: err instanceof Error ? err.message : undefined,
        });
        continue;
      }
    }

    if (profiles.length === 0) {
      try {
        const entries = await fsImpl.readdir(baseDir);
        const dirs = entries.filter(isProfileDirName).sort((a, b) => {
          if (a === "Default") return -1;
          if (b === "Default") return 1;
          return a.localeCompare(b);
        });
        profiles = dirs.map((profileDir) => ({
          profileDir,
          name: profileDir === "Default" ? "默认" : profileDir,
        }));
      } catch (err) {
        const code = getErrorCode(err);
        if (isPermissionError(code)) {
          errors.push({
            browser: browser.kind,
            path: baseDir,
            code,
            message: err instanceof Error ? err.message : undefined,
          });
        }
        continue;
      }
    }

    for (const profile of profiles) {
      const bookmarksPath = join(baseDir, profile.profileDir, "Bookmarks");
      try {
        if (!(await fsImpl.exists(bookmarksPath))) continue;
        const stats = await fsImpl.stat(bookmarksPath);
        sources.push({
          id: `${browser.kind}:${profile.profileDir}`,
          browser: browser.kind,
          profileDir: profile.profileDir,
          name: profile.name,
          account: profile.account,
          bookmarksPath,
          enabled: true,
          mtimeMs: stats.mtimeMs,
        });
      } catch (err) {
        const code = getErrorCode(err);
        if (isPermissionError(code)) {
          errors.push({
            browser: browser.kind,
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
