import type { BrowserKind } from "./types";

export interface BrowserChannel {
  channelId: string;
  label: string;
  macAppName?: string;
  dirs: {
    macos: string | null;
    windows: string | null;
    linux: string | null;
  };
}

export interface BrowserMeta {
  kind: BrowserKind;
  label: string;
  shortLabel: string;
  colorToken: BrowserKind;
  macAppName: string;
  dirs: {
    macos: string | null;
    windows: string | null;
    linux: string | null;
  };
  extraChannels?: readonly BrowserChannel[];
}

export const BROWSERS: readonly BrowserMeta[] = [
  {
    kind: "chrome",
    label: "Google Chrome",
    shortLabel: "Chrome",
    colorToken: "chrome",
    macAppName: "Google Chrome",
    dirs: {
      macos: "Library/Application Support/Google/Chrome",
      windows: "AppData/Local/Google/Chrome/User Data",
      linux: ".config/google-chrome",
    },
    extraChannels: [
      {
        channelId: "beta",
        label: "Chrome Beta",
        macAppName: "Google Chrome Beta",
        dirs: {
          macos: "Library/Application Support/Google/Chrome Beta",
          windows: "AppData/Local/Google/Chrome Beta/User Data",
          linux: ".config/google-chrome-beta",
        },
      },
      {
        channelId: "canary",
        label: "Chrome Canary",
        macAppName: "Google Chrome Canary",
        dirs: {
          macos: "Library/Application Support/Google/Chrome Canary",
          windows: "AppData/Local/Google/Chrome SxS/User Data",
          linux: ".config/google-chrome-unstable",
        },
      },
    ],
  },
  {
    kind: "edge",
    label: "Microsoft Edge",
    shortLabel: "Edge",
    colorToken: "edge",
    macAppName: "Microsoft Edge",
    dirs: {
      macos: "Library/Application Support/Microsoft Edge",
      windows: "AppData/Local/Microsoft/Edge/User Data",
      linux: ".config/microsoft-edge",
    },
  },
  {
    kind: "brave",
    label: "Brave Browser",
    shortLabel: "Brave",
    colorToken: "brave",
    macAppName: "Brave Browser",
    dirs: {
      macos: "Library/Application Support/BraveSoftware/Brave-Browser",
      windows: "AppData/Local/BraveSoftware/Brave-Browser/User Data",
      linux: ".config/BraveSoftware/Brave-Browser",
    },
  },
  {
    kind: "arc",
    label: "Arc",
    shortLabel: "Arc",
    colorToken: "arc",
    macAppName: "Arc",
    dirs: {
      macos: "Library/Application Support/Arc/User Data",
      windows: null,
      linux: null,
    },
  },
  {
    kind: "vivaldi",
    label: "Vivaldi",
    shortLabel: "Vivaldi",
    colorToken: "vivaldi",
    macAppName: "Vivaldi",
    dirs: {
      macos: "Library/Application Support/Vivaldi",
      windows: "AppData/Local/Vivaldi/User Data",
      linux: ".config/vivaldi",
    },
  },
  {
    kind: "chromium",
    label: "Chromium",
    shortLabel: "Chromium",
    colorToken: "chromium",
    macAppName: "Chromium",
    dirs: {
      macos: "Library/Application Support/Chromium",
      windows: "AppData/Local/Chromium/User Data",
      linux: ".config/chromium",
    },
  },
];

const BROWSER_MAP = new Map<BrowserKind, BrowserMeta>(
  BROWSERS.map((b) => [b.kind, b]),
);

export function getBrowserMeta(kind: BrowserKind): BrowserMeta {
  const meta = BROWSER_MAP.get(kind);
  if (!meta) {
    throw new Error(`Unknown browser kind: ${kind}`);
  }
  return meta;
}

export function getBrowserAppName(kind: BrowserKind, channel?: string): string {
  const meta = getBrowserMeta(kind);
  if (channel && meta.extraChannels) {
    const matched = meta.extraChannels.find(
      (ch) => ch.label === channel || ch.channelId === channel,
    );
    if (matched?.macAppName) return matched.macAppName;
  }
  return meta.macAppName;
}

export function normalizePlatform(
  platform: string,
): "macos" | "windows" | "linux" | null {
  if (platform === "macos" || platform === "darwin") return "macos";
  if (platform === "windows" || platform === "win32") return "windows";
  if (platform === "linux") return "linux";
  return null;
}

function joinHomePath(
  os: "macos" | "windows" | "linux",
  home: string,
  rel: string,
): string {
  const cleanHome = home.replace(/[\\/]+$/, "");
  if (os === "windows") {
    return `${cleanHome}\\${rel.replace(/\//g, "\\")}`;
  }
  return `${cleanHome}/${rel}`;
}

export function userDataDir(
  kind: BrowserKind,
  platform: string,
  home: string,
): string | null {
  const os = normalizePlatform(platform);
  if (!os) return null;
  const rel = getBrowserMeta(kind).dirs[os];
  if (!rel) return null;
  return joinHomePath(os, home, rel);
}

export interface BrowserDataRoot {
  kind: BrowserKind;
  channelId?: string;
  channelLabel?: string;
  dir: string;
}

/**
 * Returns all Chromium data root directories (including stable + Beta/Canary channels) for a platform.
 */
export function allBrowserDataRoots(
  platform: string,
  home: string,
): BrowserDataRoot[] {
  const os = normalizePlatform(platform);
  if (!os) return [];

  const roots: BrowserDataRoot[] = [];
  for (const browser of BROWSERS) {
    const mainRel = browser.dirs[os];
    if (mainRel) {
      roots.push({
        kind: browser.kind,
        dir: joinHomePath(os, home, mainRel),
      });
    }
    if (browser.extraChannels) {
      for (const ch of browser.extraChannels) {
        const chRel = ch.dirs[os];
        if (chRel) {
          roots.push({
            kind: browser.kind,
            channelId: ch.channelId,
            channelLabel: ch.label,
            dir: joinHomePath(os, home, chRel),
          });
        }
      }
    }
  }
  return roots;
}
