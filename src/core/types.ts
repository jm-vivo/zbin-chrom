export type BrowserKind =
  | "chrome"
  | "edge"
  | "brave"
  | "arc"
  | "vivaldi"
  | "chromium";

export type HealthState = "ok" | "dead" | "redirect";

export type SourceOrigin = "local" | "extension" | "imported";

export type SourceSyncState = "ok" | "error" | "unknown";

export interface SourceError {
  code: string;
  message: string;
  at: number;
}

export interface SourceSyncRecord {
  state: SourceSyncState;
  lastSuccessAt?: number;
  lastError?: SourceError;
  /** Only set when the sender explicitly reports whether auto-sync is enabled. */
  autoSyncEnabled?: boolean;
}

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
  lastSyncedAt?: number;
  mtimeMs?: number;
  /** Explicitly reported auto-sync setting from the extension; undefined means no evidence. */
  autoSync?: boolean;
  /** Per-source runtime status tracking last success snapshot and last failure. */
  syncStatus?: SourceSyncRecord;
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
