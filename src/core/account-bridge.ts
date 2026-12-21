import fs from "fs/promises";
import { join } from "path";
import process from "process";
import type { ChildProcess } from "process";
import { fnv1aHex } from "./hash";
import type {
  BrowserKind,
  LibraryCountSummary,
  RawBookmark,
  Source,
  SourceCountBreakdown,
} from "./types";

export const BRIDGE_HOST = "127.0.0.1";
export const BRIDGE_PORT = 49271;
export const BRIDGE_URL = `http://${BRIDGE_HOST}:${BRIDGE_PORT}`;

const VALID_BROWSERS = new Set<string>([
  "chrome",
  "edge",
  "brave",
  "arc",
  "vivaldi",
  "chromium",
]);

export interface ChromeExtBookmarkNode {
  id?: string;
  title?: string;
  url?: string;
  dateAdded?: number;
  dateLastUsed?: number;
  children?: ChromeExtBookmarkNode[];
}

export interface AccountInjectPayload {
  schemaVersion: 1;
  browser: BrowserKind;
  profileName: string;
  accountEmail?: string;
  accountId?: string;
  syncedAt: number;
  bookmarks: ChromeExtBookmarkNode[];
}

const ROOT_FOLDER_ALIASES: Record<string, string> = {
  "bookmarks bar": "书签栏",
  "favorites bar": "书签栏",
  "bookmarks toolbar": "书签栏",
  "书签栏": "书签栏",
  "收藏夹栏": "书签栏",
  "other bookmarks": "其他书签",
  "other favorites": "其他书签",
  "其他书签": "其他书签",
  "其他收藏夹": "其他书签",
  "mobile bookmarks": "移动设备书签",
  "移动设备书签": "移动设备书签",
};

function normalizeRootLabel(title: string): string {
  const lower = title.trim().toLowerCase();
  return ROOT_FOLDER_ALIASES[lower] ?? title.trim();
}

function walkExtNode(
  node: ChromeExtBookmarkNode,
  sourceId: string,
  folderPath: string[],
  out: RawBookmark[],
): void {
  if (!node || typeof node !== "object") return;

  if (typeof node.url === "string" && node.url.trim().length > 0) {
    const url = node.url.trim();
    const title =
      typeof node.title === "string" && node.title.trim().length > 0
        ? node.title.trim()
        : url;
    const dateAdded =
      typeof node.dateAdded === "number" && Number.isFinite(node.dateAdded)
        ? Math.floor(node.dateAdded)
        : 0;
    const dateLastUsed =
      typeof node.dateLastUsed === "number" &&
      Number.isFinite(node.dateLastUsed) &&
      node.dateLastUsed > 0
        ? Math.floor(node.dateLastUsed)
        : undefined;
    const guid = node.id
      ? `ext:${sourceId}:${node.id}`
      : `ext:${sourceId}:${fnv1aHex(`${url}|${out.length}`)}`;

    out.push({
      sourceId,
      guid,
      title,
      url,
      folderPath: [...folderPath],
      dateAdded,
      dateLastUsed,
    });
    return;
  }

  if (Array.isArray(node.children)) {
    const rawTitle = typeof node.title === "string" ? node.title.trim() : "";
    // Chrome's top-most synthetic root has id "0" and empty title
    const isSyntheticRoot = node.id === "0" || rawTitle.length === 0;
    const nextPath = isSyntheticRoot
      ? folderPath
      : folderPath.length === 0
        ? [normalizeRootLabel(rawTitle)]
        : [...folderPath, rawTitle];

    for (const child of node.children) {
      walkExtNode(child, sourceId, nextPath, out);
    }
  }
}

/**
 * Flattens a Chrome MV3 `chrome.bookmarks.getTree()` array into flat RawBookmark records.
 */
export function flattenExtensionTree(
  nodes: readonly ChromeExtBookmarkNode[],
  sourceId: string,
): RawBookmark[] {
  const out: RawBookmark[] = [];
  for (const node of nodes) {
    walkExtNode(node, sourceId, [], out);
  }
  return out;
}

export function sanitizeAccountKey(
  browser: BrowserKind,
  accountEmail?: string,
  accountId?: string,
  profileName?: string,
): string {
  const identity = (
    accountEmail?.trim().toLowerCase() ||
    accountId?.trim() ||
    profileName?.trim() ||
    "default"
  ).replace(/[^a-z0-9@._\u4e00-\u9fff-]+/gi, "_");
  return `${browser}_${fnv1aHex(identity)}`;
}

/**
 * Parses and validates an AccountInjectPayload JSON string from the companion extension.
 */
export function parseInjectedPayload(text: string): AccountInjectPayload {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new Error(
      `Invalid injected payload JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Injected payload must be a JSON object");
  }

  const obj = raw as Record<string, unknown>;
  const browserRaw =
    typeof obj.browser === "string" ? obj.browser.toLowerCase() : "chrome";
  const browser: BrowserKind = VALID_BROWSERS.has(browserRaw)
    ? (browserRaw as BrowserKind)
    : "chrome";

  const accountEmail =
    typeof obj.accountEmail === "string" && obj.accountEmail.trim()
      ? obj.accountEmail.trim()
      : undefined;
  const accountId =
    typeof obj.accountId === "string" && obj.accountId.trim()
      ? obj.accountId.trim()
      : undefined;
  const profileName =
    typeof obj.profileName === "string" && obj.profileName.trim()
      ? obj.profileName.trim()
      : accountEmail
        ? accountEmail.split("@")[0] ?? accountEmail
        : "浏览器账号";
  const syncedAt =
    typeof obj.syncedAt === "number" && Number.isFinite(obj.syncedAt)
      ? obj.syncedAt
      : Date.now();
  const bookmarks = Array.isArray(obj.bookmarks)
    ? (obj.bookmarks as ChromeExtBookmarkNode[])
    : [];

  return {
    schemaVersion: 1,
    browser,
    profileName,
    accountEmail,
    accountId,
    syncedAt,
    bookmarks,
  };
}

/**
 * Converts a validated AccountInjectPayload into a unified Source + RawBookmark list.
 */
export function buildInjectedSource(payload: AccountInjectPayload): {
  source: Source;
  bookmarks: RawBookmark[];
} {
  const key = sanitizeAccountKey(
    payload.browser,
    payload.accountEmail,
    payload.accountId,
    payload.profileName,
  );
  const sourceId = `ext:${key}`;
  const bookmarks = flattenExtensionTree(payload.bookmarks, sourceId);

  const source: Source = {
    id: sourceId,
    browser: payload.browser,
    profileDir: payload.accountEmail ?? payload.profileName,
    name: payload.profileName,
    account: payload.accountEmail,
    origin: "extension",
    bookmarksPath: `sync://${payload.browser}/${payload.accountEmail ?? payload.profileName}`,
    enabled: true,
    lastSyncedAt: payload.syncedAt,
    mtimeMs: payload.syncedAt,
    lastRawCount: bookmarks.length,
  };

  return { source, bookmarks };
}

function resolveInjectedDir(dataDirOverride?: string | null): string | null {
  const base = dataDirOverride ?? process.dataDir;
  if (!base || !base.trim()) return null;
  return join(base, "injected");
}

function resolveImportedDir(dataDirOverride?: string | null): string | null {
  const base = dataDirOverride ?? process.dataDir;
  if (!base || !base.trim()) return null;
  return join(base, "imported");
}

function resolveBridgeSummaryPath(dataDirOverride?: string | null): string | null {
  const base = dataDirOverride ?? process.dataDir;
  if (!base || !base.trim()) return null;
  return join(base, "source-counts.json");
}

export interface BridgeCountSummaryPayload {
  schemaVersion: 1;
  updatedAt: number;
  bySource: Record<string, SourceCountBreakdown>;
  totalRawCount: number;
  enabledRawCount: number;
  sourceVisibleSum: number;
  libraryVisibleCount: number;
  crossSourceDedupReducedCount: number;
  sharedVisibleItemCount: number;
  disabledSourceCount: number;
}

/**
 * Persists the desktop's latest per-source and whole-library count summary to
 * `${dataDir}/source-counts.json` so the local HTTP bridge can align extension
 * popup counts against the exact same received batch (`batchSyncedAt` + `rawCount`).
 */
export async function saveBridgeCountSummary(
  summary: LibraryCountSummary,
  dataDirOverride?: string | null,
): Promise<boolean> {
  const filePath = resolveBridgeSummaryPath(dataDirOverride);
  if (!filePath) return false;
  try {
    const dir = dataDirOverride ?? process.dataDir;
    if (dir && dir.trim()) {
      await fs.mkdir(dir, { recursive: true });
    }
    const payload: BridgeCountSummaryPayload = {
      schemaVersion: 1,
      updatedAt: Date.now(),
      bySource: summary.bySource,
      totalRawCount: summary.totalRawCount,
      enabledRawCount: summary.enabledRawCount,
      sourceVisibleSum: summary.sourceVisibleSum,
      libraryVisibleCount: summary.libraryVisibleCount,
      crossSourceDedupReducedCount: summary.crossSourceDedupReducedCount,
      sharedVisibleItemCount: summary.sharedVisibleItemCount,
      disabledSourceCount: summary.disabledSourceCount,
    };
    await fs.writeFile(filePath, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

/**
 * Computes a cheap stat-only signature of `${dataDir}/injected/` so background polling
 * avoids re-parsing JSON when no Chrome extension sync has happened.
 */
export async function readInjectedSignature(
  dataDirOverride?: string | null,
): Promise<string> {
  const dir = resolveInjectedDir(dataDirOverride);
  if (!dir) return "";
  try {
    if (!(await fs.exists(dir))) return "";
    const files = (await fs.readdir(dir))
      .filter((f) => f.endsWith(".json"))
      .sort();
    const parts: string[] = [];
    for (const file of files) {
      const stats = await fs.stat(join(dir, file));
      parts.push(`${file}:${Math.floor(stats.mtimeMs)}:${stats.size}`);
    }
    return parts.join("|");
  } catch {
    return "";
  }
}

/**
 * Deletes a persisted injected account file matching `sourceId` (e.g. `ext:chrome_deadbeef`).
 */
export async function removeInjectedAccount(
  sourceId: string,
  dataDirOverride?: string | null,
): Promise<boolean> {
  const dir = resolveInjectedDir(dataDirOverride);
  if (!dir || !sourceId.startsWith("ext:")) return false;
  const key = sourceId.slice("ext:".length);
  if (!key || key.includes("/") || key.includes("..")) return false;
  try {
    const filePath = join(dir, `${key}.json`);
    if (await fs.exists(filePath)) {
      await fs.unlink(filePath);
      return true;
    }
  } catch {
    // Ignore unlink failure
  }
  return false;
}

interface PersistedImportedFile {
  schemaVersion: 1;
  source: Source;
  bookmarks: RawBookmark[];
}

/**
 * Persists a user-imported bookmark file (`origin: "imported"`) into `${dataDir}/imported/`
 * so manually picked or dropped bookmarks survive app restarts.
 */
export async function saveImportedSource(
  source: Source,
  bookmarks: RawBookmark[],
  dataDirOverride?: string | null,
): Promise<string | null> {
  const dir = resolveImportedDir(dataDirOverride);
  if (!dir) return null;
  await fs.mkdir(dir, { recursive: true });
  const key = fnv1aHex(source.id);
  const filePath = join(dir, `${key}.json`);
  const payload: PersistedImportedFile = {
    schemaVersion: 1,
    source: { ...source, origin: "imported" },
    bookmarks,
  };
  await fs.writeFile(filePath, JSON.stringify(payload));
  return filePath;
}

/**
 * Loads all persisted manually imported bookmark sources from `${dataDir}/imported/`.
 */
export async function loadImportedSources(
  dataDirOverride?: string | null,
): Promise<{ sources: Source[]; rawBookmarks: RawBookmark[] }> {
  const dir = resolveImportedDir(dataDirOverride);
  if (!dir) return { sources: [], rawBookmarks: [] };

  let files: string[];
  try {
    if (!(await fs.exists(dir))) return { sources: [], rawBookmarks: [] };
    files = (await fs.readdir(dir))
      .filter((f) => f.endsWith(".json"))
      .sort();
  } catch {
    return { sources: [], rawBookmarks: [] };
  }

  const sources: Source[] = [];
  const rawBookmarks: RawBookmark[] = [];

  for (const file of files) {
    try {
      const text = await fs.readFile(join(dir, file), "utf8");
      const parsed = JSON.parse(text) as Partial<PersistedImportedFile>;
      if (
        parsed &&
        parsed.source &&
        typeof parsed.source.id === "string" &&
        Array.isArray(parsed.bookmarks)
      ) {
        sources.push({
          ...parsed.source,
          origin: "imported",
          lastRawCount: parsed.source.lastRawCount ?? parsed.bookmarks.length,
        });
        rawBookmarks.push(...parsed.bookmarks);
      }
    } catch {
      // Skip malformed imported snapshots
    }
  }

  return { sources, rawBookmarks };
}

/**
 * Deletes a persisted imported source file matching `sourceId`.
 */
export async function removeImportedSource(
  sourceId: string,
  dataDirOverride?: string | null,
): Promise<boolean> {
  const dir = resolveImportedDir(dataDirOverride);
  if (!dir) return false;
  const key = fnv1aHex(sourceId);
  try {
    const filePath = join(dir, `${key}.json`);
    if (await fs.exists(filePath)) {
      await fs.unlink(filePath);
      return true;
    }
  } catch {
    // Ignore
  }
  return false;
}

/**
 * Persists an injected account payload to `${dataDir}/injected/<key>.json`.
 */
export async function saveInjectedAccount(
  payload: AccountInjectPayload,
  dataDirOverride?: string | null,
): Promise<string | null> {
  const dir = resolveInjectedDir(dataDirOverride);
  if (!dir) return null;

  await fs.mkdir(dir, { recursive: true });
  const key = sanitizeAccountKey(
    payload.browser,
    payload.accountEmail,
    payload.accountId,
    payload.profileName,
  );
  const filePath = join(dir, `${key}.json`);
  await fs.writeFile(filePath, JSON.stringify(payload));
  return filePath;
}

/**
 * Reads all persisted injected account payloads from `${dataDir}/injected/`.
 */
export async function loadInjectedAccounts(
  dataDirOverride?: string | null,
): Promise<{
  sources: Source[];
  rawBookmarks: RawBookmark[];
  signature: string;
}> {
  const dir = resolveInjectedDir(dataDirOverride);
  if (!dir) {
    return { sources: [], rawBookmarks: [], signature: "" };
  }

  let files: string[];
  try {
    if (!(await fs.exists(dir))) {
      return { sources: [], rawBookmarks: [], signature: "" };
    }
    files = (await fs.readdir(dir))
      .filter((f) => f.endsWith(".json"))
      .sort();
  } catch {
    return { sources: [], rawBookmarks: [], signature: "" };
  }

  const sources: Source[] = [];
  const rawBookmarks: RawBookmark[] = [];
  const sigParts: string[] = [];

  for (const file of files) {
    const fullPath = join(dir, file);
    try {
      const stats = await fs.stat(fullPath);
      sigParts.push(`${file}:${Math.floor(stats.mtimeMs)}:${stats.size}`);
      const text = await fs.readFile(fullPath, "utf8");
      const payload = parseInjectedPayload(text);
      const built = buildInjectedSource(payload);
      sources.push(built.source);
      rawBookmarks.push(...built.bookmarks);
    } catch {
      // Skip corrupted files cleanly
    }
  }

  return {
    sources,
    rawBookmarks,
    signature: sigParts.join("|"),
  };
}

/**
 * Self-contained loopback-only (127.0.0.1) Python 3 HTTP sync bridge for the companion Chrome extension.
 * Writes incoming Google account payloads atomically into `${dataDir}/injected/`.
 */
export const BRIDGE_PYTHON_SCRIPT = `
import hashlib, json, os, signal, sys, tempfile, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

INJECTED_DIR = sys.argv[1]
PORT = int(sys.argv[2])
SUMMARY_FILE = os.path.join(os.path.dirname(INJECTED_DIR), "source-counts.json")
MAX_BYTES = 32 * 1024 * 1024
os.makedirs(INJECTED_DIR, exist_ok=True)

def fnv1a(s):
    h = 0x811c9dc5
    for ch in s:
        h ^= ord(ch)
        h = (h * 0x01000193) & 0xffffffff
    return f"{h:08x}"

def count_urls(nodes):
    total = 0
    stack = list(nodes or [])
    while stack:
        n = stack.pop()
        if not isinstance(n, dict):
            continue
        if isinstance(n.get("url"), str) and n["url"].strip():
            total += 1
        children = n.get("children")
        if isinstance(children, list):
            stack.extend(children)
    return total

def load_desktop_summary():
    try:
        with open(SUMMARY_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, dict):
            return data
    except Exception:
        pass
    return {}

def build_library_summary(summary):
    if not isinstance(summary, dict) or "libraryVisibleCount" not in summary:
        return None
    return {
        "updatedAt": int(summary.get("updatedAt") or 0),
        "totalRawCount": int(summary.get("totalRawCount") or 0),
        "enabledRawCount": int(summary.get("enabledRawCount") or 0),
        "sourceVisibleSum": int(summary.get("sourceVisibleSum") or 0),
        "libraryVisibleCount": int(summary.get("libraryVisibleCount") or 0),
        "crossSourceDedupReducedCount": int(summary.get("crossSourceDedupReducedCount") or 0),
        "sharedVisibleItemCount": int(summary.get("sharedVisibleItemCount") or 0),
        "disabledSourceCount": int(summary.get("disabledSourceCount") or 0),
    }

def _opt_int(value):
    if value is None or isinstance(value, bool):
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None

def list_accounts(desktop_summary=None):
    if desktop_summary is None:
        desktop_summary = load_desktop_summary()
    by_source = desktop_summary.get("bySource") if isinstance(desktop_summary, dict) else None
    if not isinstance(by_source, dict):
        by_source = {}
    items = []
    try:
        for fn in sorted(os.listdir(INJECTED_DIR)):
            if not fn.endswith(".json"):
                continue
            p = os.path.join(INJECTED_DIR, fn)
            try:
                with open(p, "r", encoding="utf-8") as f:
                    d = json.load(f)
                source_id = f"ext:{fn[:-5]}"
                synced_at = int(d.get("syncedAt") or 0)
                raw_count = count_urls(d.get("bookmarks", []))
                item = {
                    "sourceId": source_id,
                    "browser": d.get("browser", "chrome"),
                    "profileName": d.get("profileName", ""),
                    "accountEmail": d.get("accountEmail", ""),
                    "syncedAt": synced_at,
                    "bookmarkCount": raw_count,
                    "rawCount": raw_count,
                }
                entry = by_source.get(source_id)
                if (
                    isinstance(entry, dict)
                    and _opt_int(entry.get("batchSyncedAt")) == synced_at
                    and _opt_int(entry.get("rawCount")) == raw_count
                ):
                    item["desktopCounts"] = {
                        "enabled": bool(entry.get("enabled", True)),
                        "batchSyncedAt": int(entry.get("batchSyncedAt") or 0),
                        "rawCount": int(entry.get("rawCount") or 0),
                        "uniqueCount": int(entry.get("uniqueCount") or 0),
                        "dedupReducedCount": int(entry.get("dedupReducedCount") or 0),
                        "hiddenCount": int(entry.get("hiddenCount") or 0),
                        "enabledVisibleCount": int(entry.get("enabledVisibleCount") or 0),
                        "visibleCount": int(entry.get("visibleCount") or 0),
                    }
                items.append(item)
            except Exception:
                pass
    except Exception:
        pass
    return items

class Handler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        return

    def _cors(self):
        origin = self.headers.get("Origin", "*")
        self.send_header("Access-Control-Allow-Origin", origin if origin else "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def _send_json(self, status, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self._cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):
        if self.path == "/health" or self.path == "/api/health":
            summary = load_desktop_summary()
            accs = list_accounts(summary)
            payload = {
                "ok": True,
                "app": "zbin-chrom",
                "port": PORT,
                "accountsCount": len(accs),
                "accounts": accs,
            }
            lib_summary = build_library_summary(summary)
            if lib_summary is not None:
                payload["librarySummary"] = lib_summary
            self._send_json(200, payload)
            return
        if self.path == "/api/accounts":
            summary = load_desktop_summary()
            payload = {"ok": True, "accounts": list_accounts(summary)}
            lib_summary = build_library_summary(summary)
            if lib_summary is not None:
                payload["librarySummary"] = lib_summary
            self._send_json(200, payload)
            return
        self._send_json(404, {"ok": False, "error": "not_found"})

    def do_POST(self):
        if self.path != "/api/inject":
            self._send_json(404, {"ok": False, "error": "not_found"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if length <= 0 or length > MAX_BYTES:
            self._send_json(400, {"ok": False, "error": "invalid_length"})
            return
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode("utf-8"))
        except Exception as e:
            self._send_json(400, {"ok": False, "error": f"bad_json: {e}"})
            return
        if not isinstance(data, dict) or not isinstance(data.get("bookmarks"), list):
            self._send_json(400, {"ok": False, "error": "missing_bookmarks"})
            return

        browser = str(data.get("browser") or "chrome").lower()
        email = str(data.get("accountEmail") or "").strip()
        acc_id = str(data.get("accountId") or "").strip()
        profile = str(data.get("profileName") or "").strip() or (email.split("@")[0] if email else "默认账号")
        identity = (email.lower() or acc_id or profile)
        key = f"{browser}_{fnv1a(identity)}"
        payload = {
            "schemaVersion": 1,
            "browser": browser,
            "profileName": profile,
            "accountEmail": email or None,
            "accountId": acc_id or None,
            "syncedAt": int(data.get("syncedAt") or time.time() * 1000),
            "bookmarks": data["bookmarks"],
        }
        target = os.path.join(INJECTED_DIR, f"{key}.json")
        fd, tmp = tempfile.mkstemp(dir=INJECTED_DIR, prefix=".tmp_", suffix=".json")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump(payload, f, ensure_ascii=False)
            os.replace(tmp, target)
        finally:
            if os.path.exists(tmp):
                try:
                    os.unlink(tmp)
                except Exception:
                    pass

        cnt = count_urls(payload["bookmarks"])
        self._send_json(200, {
            "ok": True,
            "sourceId": f"ext:{key}",
            "accountLabel": email or profile,
            "bookmarkCount": cnt,
            "rawCount": cnt,
            "syncedAt": payload["syncedAt"],
            "accountsCount": len(list_accounts()),
        })

class ReusableServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True

try:
    srv = ReusableServer(("127.0.0.1", PORT), Handler)
except OSError as e:
    print(json.dumps({"status": "port_in_use", "error": str(e)}), flush=True)
    sys.exit(0)

def handle_stop(signum, frame):
    sys.exit(0)

signal.signal(signal.SIGTERM, handle_stop)
signal.signal(signal.SIGINT, handle_stop)
print(json.dumps({"status": "listening", "port": PORT}), flush=True)
srv.serve_forever()
`.trim();

let _bridgeChild: ChildProcess | null = null;

/**
 * Starts the loopback-only local HTTP sync bridge so the companion Chrome extension
 * can push signed-in Google account bookmarks with one click (zero macOS TCC required).
 */
export async function startLocalBridge(
  onStatusChange?: (status: "running" | "stopped") => void,
  dataDirOverride?: string | null,
): Promise<boolean> {
  if (_bridgeChild) {
    onStatusChange?.("running");
    return true;
  }

  const injectedDir = resolveInjectedDir(dataDirOverride);
  if (!injectedDir) return false;

  try {
    await fs.mkdir(injectedDir, { recursive: true });
    const child = process.spawn(
      "python3",
      ["-c", BRIDGE_PYTHON_SCRIPT, injectedDir, String(BRIDGE_PORT)],
      { cwd: injectedDir, lines: true },
    );
    _bridgeChild = child;
    let portInUse = false;

    child.on("stdout", (line) => {
      if (line.includes('"port_in_use"')) {
        portInUse = true;
        onStatusChange?.("running");
      } else if (line.includes('"listening"')) {
        onStatusChange?.("running");
      }
    });
    child.on("exit", () => {
      if (_bridgeChild === child) {
        _bridgeChild = null;
      }
      if (!portInUse) {
        onStatusChange?.("stopped");
      }
    });

    onStatusChange?.("running");
    return true;
  } catch {
    onStatusChange?.("stopped");
    return false;
  }
}

export function stopLocalBridge(): void {
  if (_bridgeChild) {
    try {
      _bridgeChild.kill();
    } catch {
      // Ignore already exited process
    }
    _bridgeChild = null;
  }
}
