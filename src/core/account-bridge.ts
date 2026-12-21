import fs from "fs/promises";
import { join } from "path";
import process from "process";
import type { ChildProcess } from "process";
import { fnv1aHex } from "./hash";
import { normalizeSourceError, type SourceLoadError } from "./source-sync";
import type { BrowserKind, RawBookmark, Source } from "./types";

export const BRIDGE_HOST = "127.0.0.1";
export const BRIDGE_PORT = 49271;
export const BRIDGE_URL = `http://${BRIDGE_HOST}:${BRIDGE_PORT}`;
export const BRIDGE_APP_ID = "zbin-chrom";

export type BridgeStatus = "stopped" | "starting" | "ready" | "unavailable";

export interface BridgeDiagnostics {
  status: BridgeStatus;
  port: number;
  endpoint: string;
  checkedAt: number | null;
  reason?: string;
}

export interface BridgeHealthProbeResult {
  ok: boolean;
  checkedAt: number;
  reason?: string;
  accountsCount?: number;
}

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
  /** Explicitly reported by the extension; undefined means no auto-sync status evidence. */
  autoSync?: boolean;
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
  const autoSync =
    typeof obj.autoSync === "boolean" ? obj.autoSync : undefined;

  return {
    schemaVersion: 1,
    browser,
    profileName,
    accountEmail,
    accountId,
    syncedAt,
    ...(autoSync !== undefined ? { autoSync } : {}),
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
    ...(typeof payload.autoSync === "boolean"
      ? { autoSync: payload.autoSync }
      : {}),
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
): Promise<{
  sources: Source[];
  rawBookmarks: RawBookmark[];
  errors: SourceLoadError[];
}> {
  const dir = resolveImportedDir(dataDirOverride);
  if (!dir) return { sources: [], rawBookmarks: [], errors: [] };

  let files: string[];
  try {
    if (!(await fs.exists(dir))) return { sources: [], rawBookmarks: [], errors: [] };
    files = (await fs.readdir(dir))
      .filter((f) => f.endsWith(".json"))
      .sort();
  } catch (err) {
    const norm = normalizeSourceError(err, Date.now(), "E_IMPORTED_DIR");
    return {
      sources: [],
      rawBookmarks: [],
      errors: [{ path: dir, code: norm.code, message: norm.message }],
    };
  }

  const sources: Source[] = [];
  const rawBookmarks: RawBookmark[] = [];
  const errors: SourceLoadError[] = [];

  for (const file of files) {
    const fullPath = join(dir, file);
    try {
      const text = await fs.readFile(fullPath, "utf8");
      const parsed = JSON.parse(text) as Partial<PersistedImportedFile>;
      if (
        parsed &&
        parsed.source &&
        typeof parsed.source.id === "string" &&
        Array.isArray(parsed.bookmarks)
      ) {
        sources.push({ ...parsed.source, origin: "imported" });
        rawBookmarks.push(...parsed.bookmarks);
      } else {
        const sourceId =
          parsed && parsed.source && typeof parsed.source.id === "string"
            ? parsed.source.id
            : undefined;
        errors.push({
          sourceId,
          path: fullPath,
          code: "E_IMPORTED_PARSE",
          message: `Invalid imported source snapshot: ${file}`,
        });
      }
    } catch (err) {
      const norm = normalizeSourceError(err, Date.now(), "E_IMPORTED_PARSE");
      errors.push({
        path: fullPath,
        code: norm.code,
        message: norm.message,
      });
    }
  }

  return { sources, rawBookmarks, errors };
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
  errors: SourceLoadError[];
}> {
  const dir = resolveInjectedDir(dataDirOverride);
  if (!dir) {
    return { sources: [], rawBookmarks: [], signature: "", errors: [] };
  }

  let files: string[];
  try {
    if (!(await fs.exists(dir))) {
      return { sources: [], rawBookmarks: [], signature: "", errors: [] };
    }
    files = (await fs.readdir(dir))
      .filter((f) => f.endsWith(".json"))
      .sort();
  } catch (err) {
    const norm = normalizeSourceError(err, Date.now(), "E_INJECTED_DIR");
    return {
      sources: [],
      rawBookmarks: [],
      signature: "",
      errors: [{ path: dir, code: norm.code, message: norm.message }],
    };
  }

  const sources: Source[] = [];
  const rawBookmarks: RawBookmark[] = [];
  const sigParts: string[] = [];
  const errors: SourceLoadError[] = [];

  for (const file of files) {
    const fullPath = join(dir, file);
    const key = file.endsWith(".json") ? file.slice(0, -".json".length) : file;
    const expectedSourceId = `ext:${key}`;
    try {
      const stats = await fs.stat(fullPath);
      sigParts.push(`${file}:${Math.floor(stats.mtimeMs)}:${stats.size}`);
      const text = await fs.readFile(fullPath, "utf8");
      const payload = parseInjectedPayload(text);
      const built = buildInjectedSource(payload);
      sources.push(built.source);
      rawBookmarks.push(...built.bookmarks);
    } catch (err) {
      const norm = normalizeSourceError(err, Date.now(), "E_INJECTED_PARSE");
      errors.push({
        sourceId: expectedSourceId,
        path: fullPath,
        code: norm.code,
        message: norm.message,
      });
    }
  }

  return {
    sources,
    rawBookmarks,
    signature: sigParts.join("|"),
    errors,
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

def list_accounts():
    items = []
    try:
        for fn in sorted(os.listdir(INJECTED_DIR)):
            if not fn.endswith(".json"):
                continue
            p = os.path.join(INJECTED_DIR, fn)
            try:
                with open(p, "r", encoding="utf-8") as f:
                    d = json.load(f)
                items.append({
                    "browser": d.get("browser", "chrome"),
                    "profileName": d.get("profileName", ""),
                    "accountEmail": d.get("accountEmail", ""),
                    "syncedAt": d.get("syncedAt", 0),
                    "bookmarkCount": count_urls(d.get("bookmarks", [])),
                })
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
            accs = list_accounts()
            self._send_json(200, {
                "ok": True,
                "app": "zbin-chrom",
                "port": PORT,
                "accountsCount": len(accs),
                "accounts": accs,
            })
            return
        if self.path == "/api/accounts":
            self._send_json(200, {"ok": True, "accounts": list_accounts()})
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
        if isinstance(data.get("autoSync"), bool):
            payload["autoSync"] = data["autoSync"]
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

/**
 * Validates that a `/health` JSON response came from this app's local receiver bridge
 * rather than an unrelated service occupying the same loopback port.
 */
export function isValidBridgeHealthPayload(
  data: unknown,
  expectedPort = BRIDGE_PORT,
): data is { ok: true; app: string; port?: number; accountsCount?: number } {
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  const obj = data as Record<string, unknown>;
  if (obj.ok !== true) return false;
  if (obj.app !== BRIDGE_APP_ID) return false;
  if (obj.port !== undefined && obj.port !== expectedPort) return false;
  return true;
}

const BRIDGE_HEALTH_PROBE_SCRIPT = `
import json, sys, urllib.error, urllib.request
url = sys.argv[1]
timeout = float(sys.argv[2])
opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
try:
    with opener.open(url, timeout=timeout) as resp:
        body = resp.read().decode("utf-8", errors="replace")
        print(json.dumps({"ok": True, "status": resp.status, "body": body}), flush=True)
except urllib.error.HTTPError as e:
    print(json.dumps({"ok": False, "reason": f"http_{e.code}"}), flush=True)
except Exception as e:
    print(json.dumps({"ok": False, "reason": str(e)}), flush=True)
`.trim();

/**
 * Performs a real loopback `/health` check (bypassing any HTTP/HTTPS proxy)
 * and verifies the responder identifies as `zbin-chrom` on the expected port.
 */
export async function probeBridgeHealth(
  port = BRIDGE_PORT,
  timeoutMs = 1500,
): Promise<BridgeHealthProbeResult> {
  const checkedAt = Date.now();
  const healthUrl = `http://${BRIDGE_HOST}:${port}/health`;
  const timeoutSec = Math.max(0.2, timeoutMs / 1000).toFixed(2);

  return await new Promise<BridgeHealthProbeResult>((resolve) => {
    let settled = false;
    let out = "";
    let child: ChildProcess | null = null;
    const finish = (result: BridgeHealthProbeResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child?.kill();
      } catch {
        // Ignore
      }
      resolve(result);
    };

    const timer = setTimeout(() => {
      finish({ ok: false, checkedAt: Date.now(), reason: "health_timeout" });
    }, timeoutMs + 500);

    try {
      child = process.spawn(
        "python3",
        ["-c", BRIDGE_HEALTH_PROBE_SCRIPT, healthUrl, timeoutSec],
        { lines: true },
      );
      child.on("stdout", (line) => {
        out += line;
      });
      child.on("exit", () => {
        const ts = Date.now();
        const trimmed = out.trim();
        if (!trimmed) {
          finish({ ok: false, checkedAt: ts, reason: "no_response" });
          return;
        }
        try {
          const envelope = JSON.parse(trimmed) as {
            ok?: boolean;
            status?: number;
            body?: string;
            reason?: string;
          };
          if (!envelope.ok || envelope.status !== 200 || typeof envelope.body !== "string") {
            finish({
              ok: false,
              checkedAt: ts,
              reason: envelope.reason ?? `http_${envelope.status ?? "error"}`,
            });
            return;
          }
          const payload: unknown = JSON.parse(envelope.body);
          if (!isValidBridgeHealthPayload(payload, port)) {
            finish({ ok: false, checkedAt: ts, reason: "unexpected_service" });
            return;
          }
          finish({
            ok: true,
            checkedAt: ts,
            accountsCount:
              typeof payload.accountsCount === "number" ? payload.accountsCount : undefined,
          });
        } catch {
          finish({ ok: false, checkedAt: ts, reason: "invalid_health_payload" });
        }
      });
    } catch (err) {
      finish({
        ok: false,
        checkedAt,
        reason: err instanceof Error ? err.message : "probe_spawn_failed",
      });
    }
  });
}

export interface BridgeSpawnLike {
  on(event: "stdout" | "stderr", listener: (line: string) => void): unknown;
  on(event: "exit", listener: (result: { code: number | null; signal?: string | null }) => void): unknown;
  kill(): void;
}

export interface StartLocalBridgeDeps {
  port?: number;
  startupTimeoutMs?: number;
  mkdir?: (path: string) => Promise<unknown>;
  spawn?: (
    command: string,
    args: string[],
    options: { cwd: string; lines: true },
  ) => BridgeSpawnLike;
  probeHealth?: (port: number) => Promise<BridgeHealthProbeResult>;
}

let _bridgeChild: BridgeSpawnLike | null = null;
let _bridgeRunId = 0;
let _bridgeStartupTimer: ReturnType<typeof setTimeout> | undefined;
let _bridgeStopping = false;
let _bridgeDiagnostics: BridgeDiagnostics = {
  status: "stopped",
  port: BRIDGE_PORT,
  endpoint: BRIDGE_URL,
  checkedAt: null,
};

export function getBridgeDiagnostics(): BridgeDiagnostics {
  return { ..._bridgeDiagnostics };
}

function clearBridgeStartupTimer(): void {
  if (_bridgeStartupTimer !== undefined) {
    clearTimeout(_bridgeStartupTimer);
    _bridgeStartupTimer = undefined;
  }
}

/**
 * Starts the loopback-only local HTTP sync bridge so the companion Chrome extension
 * can push signed-in Google account bookmarks with one click (zero macOS TCC required).
 *
 * Reports `"ready"` ONLY after a real `/health` check verifies this app's receiver is responding.
 * If the port is occupied by an unrelated process or health verification fails, reports `"unavailable"`.
 */
export async function startLocalBridge(
  onStatusChange?: (status: BridgeStatus, diagnostics: BridgeDiagnostics) => void,
  dataDirOverride?: string | null,
  deps: StartLocalBridgeDeps = {},
): Promise<boolean> {
  const port = deps.port ?? BRIDGE_PORT;
  const endpoint = `http://${BRIDGE_HOST}:${port}`;
  const startupTimeoutMs = deps.startupTimeoutMs ?? 5000;
  const probe = deps.probeHealth ?? ((p: number) => probeBridgeHealth(p));
  const mkdir = deps.mkdir ?? ((p: string) => fs.mkdir(p, { recursive: true }));
  const spawnFn: (
    command: string,
    args: string[],
    options: { cwd: string; lines: true },
  ) => BridgeSpawnLike =
    deps.spawn ??
    ((cmd: string, args: string[], options: { cwd: string; lines: true }) =>
      process.spawn(cmd, args, options) as unknown as BridgeSpawnLike);

  const emit = (status: BridgeStatus, checkedAt: number | null, reason?: string) => {
    const diag: BridgeDiagnostics = {
      status,
      port,
      endpoint,
      checkedAt,
      ...(reason ? { reason } : {}),
    };
    _bridgeDiagnostics = diag;
    onStatusChange?.(status, diag);
  };

  if (_bridgeChild) {
    const activeRun = _bridgeRunId;
    const res = await probe(port);
    if (activeRun !== _bridgeRunId) return false;
    if (res.ok) {
      emit("ready", res.checkedAt);
      return true;
    }
    emit("unavailable", res.checkedAt, res.reason ?? "health_check_failed");
    return false;
  }

  const injectedDir = resolveInjectedDir(dataDirOverride);
  if (!injectedDir) {
    emit("unavailable", Date.now(), "missing_data_dir");
    return false;
  }

  const runId = ++_bridgeRunId;
  _bridgeStopping = false;
  clearBridgeStartupTimer();
  emit("starting", null);

  let verifiedReady = false;
  let portInUse = false;
  let verifying = false;

  const verifyHealth = async (fallbackReason: string): Promise<boolean> => {
    if (verifying || runId !== _bridgeRunId) return verifiedReady;
    verifying = true;
    const res = await probe(port);
    verifying = false;
    if (runId !== _bridgeRunId) return false;
    clearBridgeStartupTimer();
    if (res.ok) {
      verifiedReady = true;
      emit("ready", res.checkedAt);
      return true;
    }
    verifiedReady = false;
    emit("unavailable", res.checkedAt, fallbackReason === "port_occupied"
      ? (res.reason === "unexpected_service" ? "port_occupied" : (res.reason ?? "port_occupied"))
      : (res.reason ?? fallbackReason));
    return false;
  };

  try {
    await mkdir(injectedDir);
    if (runId !== _bridgeRunId) return false;

    const child = spawnFn(
      "python3",
      ["-c", BRIDGE_PYTHON_SCRIPT, injectedDir, String(port)],
      { cwd: injectedDir, lines: true },
    );
    _bridgeChild = child;

    _bridgeStartupTimer = setTimeout(() => {
      if (runId !== _bridgeRunId || verifiedReady || verifying) return;
      emit("unavailable", Date.now(), "startup_timeout");
    }, startupTimeoutMs);

    child.on("stdout", (line) => {
      if (runId !== _bridgeRunId) return;
      if (line.includes('"port_in_use"')) {
        portInUse = true;
        void verifyHealth("port_occupied");
      } else if (line.includes('"listening"')) {
        void verifyHealth("health_check_failed");
      }
    });

    child.on("exit", () => {
      clearBridgeStartupTimer();
      if (_bridgeChild === child) {
        _bridgeChild = null;
      }
      if (runId !== _bridgeRunId) return;
      if (_bridgeStopping) {
        emit("stopped", Date.now());
        return;
      }
      if (portInUse) {
        // Keep verification outcome (ready if zbin-chrom responded, unavailable if occupied by another app)
        if (!verifiedReady && !verifying) {
          void verifyHealth("port_occupied");
        }
        return;
      }
      emit("stopped", Date.now(), verifiedReady ? undefined : "exited_before_ready");
    });

    return true;
  } catch (err) {
    clearBridgeStartupTimer();
    emit("unavailable", Date.now(), err instanceof Error ? err.message : "spawn_failed");
    return false;
  }
}

export function stopLocalBridge(): void {
  _bridgeRunId += 1;
  _bridgeStopping = true;
  clearBridgeStartupTimer();
  if (_bridgeChild) {
    try {
      _bridgeChild.kill();
    } catch {
      // Ignore already exited process
    }
    _bridgeChild = null;
  }
  _bridgeDiagnostics = {
    status: "stopped",
    port: BRIDGE_PORT,
    endpoint: BRIDGE_URL,
    checkedAt: Date.now(),
  };
}
