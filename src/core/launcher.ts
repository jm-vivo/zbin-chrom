import { openUrl } from "nsh";
import process from "process";
import { getBrowserMeta, normalizePlatform } from "./browsers";
import type { Source } from "./types";

export interface LaunchSpec {
  command: string;
  args: string[];
}

/**
 * Builds the OS command to open `url` inside a specific Chromium browser Profile.
 * On macOS:
 * - For local disk profiles: `open -na "<App Name>" --args --profile-directory=<dir> <url>`.
 * - For extension-synced or imported sources (whose `profileDir` is an account email/label rather than a Chrome directory):
 *   `open -a "<App Name>" <url>` so we open in the right browser without creating a bogus profile directory.
 * On other platforms (v0.1): returns `null`, so callers fall back to `openUrl`.
 */
export function launchCommand(
  source: Pick<Source, "browser" | "profileDir" | "origin">,
  url: string,
  platform: string = process.platform,
): LaunchSpec | null {
  const os = normalizePlatform(platform);
  if (os !== "macos") return null;

  const meta = getBrowserMeta(source.browser);
  if (source.origin === "extension" || source.origin === "imported") {
    return {
      command: "open",
      args: ["-a", meta.macAppName, url],
    };
  }

  return {
    command: "open",
    args: [
      "-na",
      meta.macAppName,
      "--args",
      `--profile-directory=${source.profileDir}`,
      url,
    ],
  };
}

export interface OpenInSourceResult {
  method: "profile" | "default";
  opened: boolean;
}

/**
 * Opens `url` in the specified browser profile when supported, falling back to the system default browser.
 */
export async function openInSource(
  source: Pick<Source, "browser" | "profileDir" | "origin"> | undefined,
  url: string,
): Promise<OpenInSourceResult> {
  if (source) {
    const spec = launchCommand(source, url, process.platform);
    if (spec) {
      try {
        const output = await process.run(spec.command, spec.args);
        if (output.code === 0) {
          return { method: "profile", opened: true };
        }
      } catch {
        // Fallback to default browser below
      }
    }
  }

  try {
    const res = await openUrl(url);
    return { method: "default", opened: res.opened };
  } catch {
    return { method: "default", opened: false };
  }
}
