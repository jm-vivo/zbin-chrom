export type BrowserKind =
  | "chrome"
  | "edge"
  | "brave"
  | "arc"
  | "vivaldi"
  | "chromium";

export type HealthState = "ok" | "dead" | "redirect";

export type SourceOrigin = "local" | "extension" | "imported";

export interface Source {
  id: string;
  browser: BrowserKind;
  profileDir: string;
  name: string;
  account?: string;
  gaiaName?: string;
  channel?: string;
  origin?: SourceOrigin;
  bookmarksPath: string;
  enabled: boolean;
  /** Extension source: timestamp (ms) when the browser extension sent this snapshot. Never advanced by desktop refresh. */
  syncedAt?: number;
  /** Extension source: timestamp (ms) when the desktop bridge received this batch (defaults to syncedAt). */
  receivedAt?: number;
  /** File-imported source: timestamp (ms) when the user explicitly imported this file. Never advanced by refresh. */
  importedAt?: number;
  /** Local direct-read source: timestamp (ms) when the desktop last read the local Bookmarks file from disk. */
  lastReadAt?: number;
  /** Compatibility alias for the source's own effective timestamp (receivedAt/syncedAt, importedAt, or lastReadAt). */
  lastSyncedAt?: number;
  mtimeMs?: number;
}

export interface RawBookmark {
  sourceId: string;
  guid: string;
  title: string;
  url: string;
  folderPath: string[];
  dateAdded: number;
  dateLastUsed?: number;
}

export interface Occurrence {
  sourceId: string;
  guid: string;
  folderPath: string[];
  title: string;
  url: string;
  dateAdded: number;
  dateLastUsed?: number;
}

export interface LibraryItem {
  id: string;
  url: string;
  canonicalUrl: string;
  title: string;
  host: string;
  occurrences: Occurrence[];
  tags: string[];
  note?: string;
  starred: boolean;
  dateAdded: number;
  dateLastUsed?: number;
  health?: HealthState;
}

export interface UserItemMeta {
  tags?: string[];
  note?: string;
  starred?: boolean;
  title?: string;
  hidden?: boolean;
}

export type UserData = Record<string, UserItemMeta>;

export interface NormalizeOptions {
  stripWww: boolean;
  stripDefaultPort: boolean;
  stripTrailingSlash: boolean;
  stripFragment: boolean;
  stripTrackingParams: boolean;
  sortQueryParams: boolean;
  trackingParams: readonly string[];
}

export interface DiscoveryError {
  browser: BrowserKind;
  path: string;
  code: string;
  message?: string;
}

export type IsFlag = "starred" | "dup" | "dead";

export interface ParsedQuery {
  raw: string;
  terms: string[];
  excludes: string[];
  sites: string[];
  excludeSites: string[];
  tags: string[];
  excludeTags: string[];
  sources: string[];
  folders: string[];
  flags: IsFlag[];
}

export type HighlightRange = readonly [number, number];

export interface SearchHit {
  item: LibraryItem;
  score: number;
  titleRanges: HighlightRange[];
  urlRanges: HighlightRange[];
}

export type SortField = "dateAdded" | "dateLastUsed" | "title" | "occurrences";

export type SmartView =
  | "all"
  | "starred"
  | "recent"
  | "inbox"
  | "dup"
  | "dead";

export type ActiveView =
  | SmartView
  | `tag:${string}`
  | `tag-group:${string}`
  | `tag-tone:${string}`;
