import fs from "fs/promises";
import { join } from "path";
import process from "process";
import type { ChildProcess } from "process";
import {
  AI_OUTPUT_JSON_SCHEMA,
  buildAiOrganizePlan,
  buildAiOrganizePrompt,
  parseAiOrganizeResponse,
  type AiItemSuggestion,
  type AiOrganizePlan,
  type AiProviderChoice,
  type AiProviderProbe,
  type ResolvedAiProvider,
  type SiteMeta,
} from "./ai-organize";
import type { LibraryItem, UserData } from "./types";

const BATCH_SIZE = 18;
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface AiRunProgress {
  phase: "fetching" | "analyzing" | "done";
  message: string;
  done: number;
  total: number;
  provider?: ResolvedAiProvider;
}

export interface AiRunHandle {
  promise: Promise<AiOrganizePlan>;
  cancel: () => void;
}

/**
 * Shared Python snippet that enriches PATH for macOS Finder-launched .app bundles
 * and locates locally installed `codex` (OpenAI) and `gemini` (Google) CLIs.
 */
const PYTHON_PATH_PRELUDE = `
import glob, json, os, shutil, subprocess, sys

def build_enriched_env():
    env = dict(os.environ)
    home = os.path.expanduser("~")
    extra_dirs = [
        os.path.join(home, ".opencodex", "bin"),
        os.path.join(home, ".local", "bin"),
        "/opt/homebrew/bin",
        "/usr/local/bin",
        os.path.join(home, ".npm-global", "bin"),
        os.path.join(home, ".bun", "bin"),
        os.path.join(home, ".volta", "bin"),
        os.path.join(home, ".cargo", "bin"),
    ]
    for d in sorted(glob.glob(os.path.join(home, ".nvm", "versions", "node", "*", "bin")), reverse=True):
        extra_dirs.append(d)
    current = env.get("PATH", "")
    parts = [p for p in current.split(os.pathsep) if p]
    seen = set(parts)
    merged = list(parts)
    for d in extra_dirs:
        if d and os.path.isdir(d) and d not in seen:
            merged.append(d)
            seen.add(d)
    env["PATH"] = os.pathsep.join(merged)
    return env

def find_cli(name, env):
    return shutil.which(name, path=env.get("PATH", ""))
`.trim();

const PROBE_PYTHON_SCRIPT = `
${PYTHON_PATH_PRELUDE}

env = build_enriched_env()
home = os.path.expanduser("~")

def read_version(bin_path):
    try:
        r = subprocess.run([bin_path, "--version"], env=env, capture_output=True, text=True, timeout=5)
        out = (r.stdout or r.stderr or "").strip().splitlines()
        return out[0][:48] if out else ""
    except Exception:
        return ""

def has_codex_auth():
    if env.get("OPENAI_API_KEY"):
        return True
    candidates = [
        os.path.join(env.get("CODEX_HOME", os.path.join(home, ".codex")), "auth.json"),
        os.path.join(home, ".codex", "auth.json"),
        os.path.join(home, ".opencodex", "auth.json"),
        os.path.join(home, ".codex", "config.toml"),
    ]
    return any(os.path.exists(p) for p in candidates)

def has_gemini_auth():
    if env.get("GEMINI_API_KEY") or env.get("GOOGLE_GENAI_USE_VERTEXAI"):
        return True
    if os.path.exists(os.path.join(home, ".gemini", "oauth_creds.json")):
        return True
    settings_path = os.path.join(home, ".gemini", "settings.json")
    if os.path.exists(settings_path):
        try:
            with open(settings_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            sec = data.get("security", {}).get("auth", {}) if isinstance(data, dict) else {}
            if isinstance(sec, dict) and sec.get("selectedType"):
                return True
            if isinstance(data, dict) and data.get("selectedAuthType"):
                return True
        except Exception:
            pass
    return False

results = []

codex_path = find_cli("codex", env)
codex_ready = bool(codex_path) and has_codex_auth()
results.append({
    "provider": "openai",
    "label": "OpenAI 本地账号 (Codex)",
    "installed": bool(codex_path),
    "ready": codex_ready,
    "path": codex_path or None,
    "version": read_version(codex_path) if codex_path else None,
    "hint": None if codex_ready else ("在终端运行 codex 登录 OpenAI 账号即可免密直连" if codex_path else "未检测到本地 codex CLI"),
})

gemini_path = find_cli("gemini", env)
gemini_ready = bool(gemini_path) and has_gemini_auth()
results.append({
    "provider": "google",
    "label": "Google 本地账号 (Gemini)",
    "installed": bool(gemini_path),
    "ready": gemini_ready,
    "path": gemini_path or None,
    "version": read_version(gemini_path) if gemini_path else None,
    "hint": None if gemini_ready else ("在终端运行 gemini 并选 Login with Google 即可免密直连" if gemini_path else "未检测到本地 gemini CLI"),
})

print(json.dumps(results, ensure_ascii=False))
`.trim();

const FETCH_SITES_PYTHON_SCRIPT = `
import concurrent.futures, json, os, re, ssl, sys, tempfile, time, urllib.error, urllib.parse, urllib.request
from html.parser import HTMLParser

INPUT_FILE = sys.argv[1]
CACHE_FILE = sys.argv[2]
TTL_MS = int(sys.argv[3])
MAX_BYTES = 65536
TIMEOUT_SEC = 6.0

class MetaParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.in_title = False
        self.in_h1 = False
        self.skip_depth = 0
        self.title_parts = []
        self.h1_parts = []
        self.text_parts = []
        self.text_len = 0
        self.meta = {}

    def handle_starttag(self, tag, attrs):
        t = tag.lower()
        if t in ("script", "style", "noscript", "svg", "template"):
            self.skip_depth += 1
            return
        if t == "title":
            self.in_title = True
        elif t == "h1" and not self.h1_parts:
            self.in_h1 = True
        elif t == "meta":
            amap = {k.lower(): (v or "") for k, v in attrs if k}
            key = (amap.get("name") or amap.get("property") or "").strip().lower()
            val = amap.get("content", "").strip()
            if key and val and key not in self.meta:
                self.meta[key] = val

    def handle_endtag(self, tag):
        t = tag.lower()
        if t in ("script", "style", "noscript", "svg", "template") and self.skip_depth > 0:
            self.skip_depth -= 1
            return
        if t == "title":
            self.in_title = False
        elif t == "h1":
            self.in_h1 = False

    def handle_data(self, data):
        if self.skip_depth > 0:
            return
        txt = re.sub(r"\\s+", " ", data).strip()
        if not txt:
            return
        if self.in_title:
            self.title_parts.append(txt)
        elif self.in_h1:
            self.h1_parts.append(txt)
        elif self.text_len < 240:
            self.text_parts.append(txt)
            self.text_len += len(txt) + 1

def decode_html(raw, content_type):
    m = re.search(r"charset=([a-zA-Z0-9._-]+)", content_type or "", re.I)
    encodings = []
    if m:
        encodings.append(m.group(1).strip())
    head_ascii = raw[:2048].decode("ascii", errors="ignore")
    m2 = re.search(r"""charset=["']?([a-zA-Z0-9._-]+)""", head_ascii, re.I)
    if m2:
        encodings.append(m2.group(1).strip())
    encodings.extend(["utf-8", "gb18030", "latin-1"])
    for enc in encodings:
        try:
            return raw.decode(enc)
        except Exception:
            continue
    return raw.decode("utf-8", errors="replace")

def should_skip_url(url):
    try:
        p = urllib.parse.urlparse(url)
    except Exception:
        return True
    if p.scheme not in ("http", "https"):
        return True
    host = (p.hostname or "").lower()
    if not host or host in ("localhost", "127.0.0.1", "0.0.0.0", "::1") or host.endswith(".local"):
        return True
    return False

def fetch_one(entry):
    url = entry["url"]
    canon = entry["canonicalUrl"]
    now_ms = int(time.time() * 1000)
    if should_skip_url(url):
        return {
            "url": url,
            "canonicalUrl": canon,
            "status": None,
            "ok": False,
            "fetchedAt": now_ms,
            "error": "skipped_local",
        }
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
        },
    )
    ctx = ssl.create_default_context()
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT_SEC, context=ctx) as resp:
            status = getattr(resp, "status", None) or resp.getcode()
            ctype = resp.headers.get("Content-Type", "")
            raw = resp.read(MAX_BYTES)
            final_url = resp.geturl()
            html_text = decode_html(raw, ctype) if ("html" in ctype.lower() or "<html" in raw[:512].decode("ascii", errors="ignore").lower() or "<title" in raw[:2048].decode("ascii", errors="ignore").lower()) else ""
            parser = MetaParser()
            if html_text:
                try:
                    parser.feed(html_text)
                except Exception:
                    pass
            site_title = (parser.meta.get("og:title") or " ".join(parser.title_parts)).strip()[:140]
            desc = (parser.meta.get("og:description") or parser.meta.get("description") or parser.meta.get("twitter:description") or "").strip()[:240]
            kw_raw = parser.meta.get("keywords", "")
            keywords = [k.strip() for k in re.split(r"[,，;；]", kw_raw) if k.strip()][:8]
            h1 = " ".join(parser.h1_parts).strip()[:120]
            snippet = " ".join(parser.text_parts).strip()[:220]
            return {
                "url": url,
                "canonicalUrl": canon,
                "status": int(status) if status is not None else 200,
                "ok": 200 <= int(status or 200) < 400,
                "finalUrl": final_url,
                "siteTitle": site_title or None,
                "description": desc or None,
                "keywords": keywords or None,
                "h1": h1 or None,
                "snippet": snippet or None,
                "fetchedAt": now_ms,
            }
    except urllib.error.HTTPError as e:
        return {
            "url": url,
            "canonicalUrl": canon,
            "status": int(e.code),
            "ok": False,
            "fetchedAt": now_ms,
            "error": f"HTTP {e.code}",
        }
    except Exception as e:
        return {
            "url": url,
            "canonicalUrl": canon,
            "status": None,
            "ok": False,
            "fetchedAt": now_ms,
            "error": str(e)[:120],
        }

with open(INPUT_FILE, "r", encoding="utf-8") as f:
    targets = json.load(f)

cache = {}
if os.path.exists(CACHE_FILE):
    try:
        with open(CACHE_FILE, "r", encoding="utf-8") as f:
            loaded = json.load(f)
        if isinstance(loaded, dict):
            cache = loaded
    except Exception:
        cache = {}

now_ms = int(time.time() * 1000)
results = {}
to_fetch = []
for entry in targets:
    canon = entry["canonicalUrl"]
    cached = cache.get(canon)
    if isinstance(cached, dict) and (now_ms - int(cached.get("fetchedAt", 0))) < TTL_MS:
        results[canon] = cached
    else:
        to_fetch.append(entry)

total = len(targets)
done = len(results)
if done > 0:
    print(json.dumps({"event": "progress", "done": done, "total": total, "host": "缓存复用"}, ensure_ascii=False), flush=True)

if to_fetch:
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        future_map = {pool.submit(fetch_one, entry): entry for entry in to_fetch}
        for fut in concurrent.futures.as_completed(future_map):
            meta = fut.result()
            canon = meta["canonicalUrl"]
            results[canon] = meta
            if meta.get("error") != "skipped_local":
                cache[canon] = meta
            done += 1
            host = urllib.parse.urlparse(meta["url"]).hostname or ""
            print(json.dumps({"event": "progress", "done": done, "total": total, "host": host, "status": meta.get("status")}, ensure_ascii=False), flush=True)

try:
    os.makedirs(os.path.dirname(CACHE_FILE), exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(CACHE_FILE), prefix=".cache_", suffix=".json")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(cache, f, ensure_ascii=False)
        os.replace(tmp, CACHE_FILE)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)
except Exception:
    pass

print(json.dumps({"event": "done", "results": results}, ensure_ascii=False), flush=True)
`.trim();

const INVOKE_AI_PYTHON_SCRIPT = `
${PYTHON_PATH_PRELUDE}
import tempfile

PROVIDER_CHOICE = sys.argv[1]
PROMPT_FILE = sys.argv[2]
SCHEMA_FILE = sys.argv[3]
WORK_DIR = sys.argv[4]

env = build_enriched_env()
with open(PROMPT_FILE, "r", encoding="utf-8") as f:
    prompt = f.read()

def run_openai():
    bin_path = find_cli("codex", env)
    if not bin_path:
        return None, "未检测到本机 OpenAI Codex CLI (codex)"
    fd, out_file = tempfile.mkstemp(dir=WORK_DIR, prefix="codex_out_", suffix=".json")
    os.close(fd)
    try:
        cmd = [
            bin_path, "exec",
            "--skip-git-repo-check",
            "--ephemeral",
            "-s", "read-only",
            "-c", 'model_reasoning_effort="low"',
            "--output-schema", SCHEMA_FILE,
            "-o", out_file,
            "-",
        ]
        r = subprocess.run(cmd, input=prompt, env=env, cwd=WORK_DIR, capture_output=True, text=True, timeout=180)
        text = ""
        if os.path.exists(out_file):
            with open(out_file, "r", encoding="utf-8") as f:
                text = f.read().strip()
        if r.returncode != 0 or not text:
            err = (r.stderr or r.stdout or f"codex exit {r.returncode}").strip()
            return None, err[-400:]
        return text, None
    except subprocess.TimeoutExpired:
        return None, "OpenAI (Codex) 调用超时（180秒）"
    except Exception as e:
        return None, str(e)
    finally:
        if os.path.exists(out_file):
            try:
                os.unlink(out_file)
            except Exception:
                pass

def run_google():
    bin_path = find_cli("gemini", env)
    if not bin_path:
        return None, "未检测到本机 Google Gemini CLI (gemini)"
    try:
        cmd = [
            bin_path,
            "-p", "Follow the bookmark organization instructions in stdin and output strict raw JSON only.",
            "--skip-trust",
            "-o", "json",
        ]
        r = subprocess.run(cmd, input=prompt, env=env, cwd=WORK_DIR, capture_output=True, text=True, timeout=180)
        out = (r.stdout or "").strip()
        err = (r.stderr or "").strip()
        if r.returncode != 0 or not out:
            detail = out or err or f"gemini exit {r.returncode}"
            if "Auth method" in detail or "Manual authorization" in detail or '"code": 41' in detail:
                return None, "Google Gemini CLI 尚未完成本地账号授权（请在终端运行 gemini 并选择 Login with Google）"
            return None, detail[-400:]
        # Detect error envelope in stdout JSON
        try:
            env_json = json.loads(out)
            if isinstance(env_json, dict) and env_json.get("error"):
                msg = str(env_json["error"].get("message", ""))
                if "Auth method" in msg or "authorization" in msg:
                    return None, "Google Gemini CLI 尚未完成本地账号授权（请在终端运行 gemini 并选择 Login with Google）"
                return None, msg[-400:]
        except Exception:
            pass
        return out, None
    except subprocess.TimeoutExpired:
        return None, "Google (Gemini) 调用超时（180秒）"
    except Exception as e:
        return None, str(e)

order = ["openai", "google"] if PROVIDER_CHOICE == "auto" else ([PROVIDER_CHOICE])
fallback_notice = None
errors = []

for idx, prov in enumerate(order):
    text, err = run_openai() if prov == "openai" else run_google()
    if text:
        if idx > 0 and errors:
            fallback_notice = f"首选模型不可用（{errors[0]}），已自动切换至 {prov}"
        print(json.dumps({"ok": True, "provider": prov, "output": text, "fallbackNotice": fallback_notice}, ensure_ascii=False))
        sys.exit(0)
    errors.append(f"{prov}: {err}")

print(json.dumps({"ok": False, "error": "；".join(errors)}, ensure_ascii=False))
sys.exit(0)
`.trim();

function resolveWorkDir(dataDirOverride?: string | null): string | null {
  const base = dataDirOverride ?? process.dataDir;
  if (!base || !base.trim()) return null;
  return join(base, "ai-work");
}

/**
 * Probes locally installed OpenAI (Codex CLI) and Google (Gemini CLI) account models.
 * Returns a clean status array even when `python3` or CLIs are unavailable (e.g. headless tests).
 */
export async function probeLocalAiProviders(): Promise<AiProviderProbe[]> {
  try {
    const out = await process.run("python3", ["-c", PROBE_PYTHON_SCRIPT], {
      timeoutMs: 12000,
    });
    if (out.code === 0 && out.stdout.trim()) {
      const parsed = JSON.parse(out.stdout.trim()) as unknown;
      if (Array.isArray(parsed)) {
        return parsed as AiProviderProbe[];
      }
    }
  } catch {
    // Fallback below
  }

  return [
    {
      provider: "openai",
      label: "OpenAI 本地账号 (Codex)",
      installed: false,
      ready: false,
      hint: "未检测到本机 codex CLI",
    },
    {
      provider: "google",
      label: "Google 本地账号 (Gemini)",
      installed: false,
      ready: false,
      hint: "未检测到本机 gemini CLI",
    },
  ];
}

function fetchSitesBatch(
  targets: { url: string; canonicalUrl: string }[],
  workDir: string,
  cachePath: string,
  onProgress: (done: number, total: number, host: string, status?: number | null) => void,
  onSpawn: (child: ChildProcess | null) => void,
): Promise<Record<string, SiteMeta>> {
  return new Promise(async (resolve, reject) => {
    const inputPath = join(workDir, `fetch_input_${Date.now()}.json`);
    try {
      await fs.mkdir(workDir, { recursive: true });
      await fs.writeFile(inputPath, JSON.stringify(targets));
    } catch (err) {
      reject(err);
      return;
    }

    let child: ChildProcess;
    try {
      child = process.spawn(
        "python3",
        ["-c", FETCH_SITES_PYTHON_SCRIPT, inputPath, cachePath, String(CACHE_TTL_MS)],
        { cwd: workDir, lines: true },
      );
    } catch (err) {
      reject(err);
      return;
    }

    onSpawn(child);
    let results: Record<string, SiteMeta> | null = null;
    let stderrBuf = "";

    child.on("stdout", (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) return;
      try {
        const msg = JSON.parse(trimmed) as {
          event?: string;
          done?: number;
          total?: number;
          host?: string;
          status?: number | null;
          results?: Record<string, SiteMeta>;
        };
        if (msg.event === "progress") {
          onProgress(msg.done ?? 0, msg.total ?? targets.length, msg.host ?? "", msg.status);
        } else if (msg.event === "done" && msg.results) {
          results = msg.results;
        }
      } catch {
        // Ignore malformed line
      }
    });

    child.on("stderr", (line) => {
      stderrBuf += line;
    });

    child.on("exit", ({ code, signal }) => {
      onSpawn(null);
      void fs.unlink(inputPath).catch(() => {});
      if (results) {
        resolve(results);
      } else if (signal) {
        reject(new Error("已取消网页信息抓取"));
      } else {
        reject(new Error(stderrBuf.trim() || `网页抓取进程异常退出 (${code})`));
      }
    });
  });
}

function invokeLocalAiForBatch(
  providerChoice: AiProviderChoice,
  prompt: string,
  workDir: string,
  schemaPath: string,
  onSpawn: (child: ChildProcess | null) => void,
): Promise<{
  provider: ResolvedAiProvider;
  output: string;
  fallbackNotice?: string;
}> {
  return new Promise(async (resolve, reject) => {
    const promptPath = join(workDir, `prompt_${Date.now()}_${Math.floor(Math.random() * 1000)}.txt`);
    try {
      await fs.writeFile(promptPath, prompt);
    } catch (err) {
      reject(err);
      return;
    }

    let child: ChildProcess;
    try {
      child = process.spawn(
        "python3",
        ["-c", INVOKE_AI_PYTHON_SCRIPT, providerChoice, promptPath, schemaPath, workDir],
        { cwd: workDir, lines: true },
      );
    } catch (err) {
      void fs.unlink(promptPath).catch(() => {});
      reject(err);
      return;
    }

    onSpawn(child);
    let lastJsonLine = "";
    let stderrBuf = "";

    child.on("stdout", (line) => {
      const trimmed = line.trim();
      if (trimmed.startsWith("{")) {
        lastJsonLine = trimmed;
      }
    });

    child.on("stderr", (line) => {
      stderrBuf += line;
    });

    child.on("exit", ({ signal }) => {
      onSpawn(null);
      void fs.unlink(promptPath).catch(() => {});

      if (signal) {
        reject(new Error("已取消 AI 整理"));
        return;
      }

      if (!lastJsonLine) {
        reject(new Error(stderrBuf.trim() || "本地 AI 模型未返回有效结果"));
        return;
      }

      try {
        const res = JSON.parse(lastJsonLine) as {
          ok: boolean;
          provider?: ResolvedAiProvider;
          output?: string;
          fallbackNotice?: string | null;
          error?: string;
        };
        if (!res.ok || !res.output || !res.provider) {
          reject(new Error(res.error || "本地 AI 模型调用失败"));
          return;
        }
        resolve({
          provider: res.provider,
          output: res.output,
          fallbackNotice: res.fallbackNotice ?? undefined,
        });
      } catch (err) {
        reject(
          new Error(
            `解析本地 AI 返回异常：${err instanceof Error ? err.message : String(err)}`,
          ),
        );
      }
    });
  });
}

/**
 * Orchestrates the complete local AI bookmark organization pipeline:
 * 1) Optionally fetches real website metadata (with 7-day disk cache & dead-link detection)
 * 2) Batches bookmarks & invokes locally signed-in OpenAI (Codex) or Google (Gemini) CLI
 * 3) Parses strict structured suggestions and builds a previewable, undoable `AiOrganizePlan`
 */
export function startAiBookmarkOrganize(params: {
  items: readonly LibraryItem[];
  currentUserData: UserData;
  instruction: string;
  providerChoice: AiProviderChoice;
  fetchSiteInfo: boolean;
  onProgress?: (p: AiRunProgress) => void;
  dataDirOverride?: string | null;
}): AiRunHandle {
  let cancelled = false;
  let activeChild: ChildProcess | null = null;

  const cancel = () => {
    cancelled = true;
    if (activeChild) {
      try {
        activeChild.kill();
      } catch {
        // Ignore
      }
      activeChild = null;
    }
  };

  const promise = (async (): Promise<AiOrganizePlan> => {
    if (params.items.length === 0) {
      throw new Error("当前范围没有可整理的书签");
    }

    const workDir = resolveWorkDir(params.dataDirOverride);
    if (!workDir) {
      throw new Error("当前运行环境缺少本地数据目录，无法启动本地 AI 工作流");
    }

    await fs.mkdir(workDir, { recursive: true });
    const cachePath = join(workDir, "site-meta-cache.json");
    const schemaPath = join(workDir, "ai-organize-schema.json");
    await fs.writeFile(schemaPath, JSON.stringify(AI_OUTPUT_JSON_SCHEMA));

    // Phase 1: Fetch real website metadata with cache
    let siteMetaByCanonical: Record<string, SiteMeta> = {};
    if (params.fetchSiteInfo) {
      params.onProgress?.({
        phase: "fetching",
        message: `正在读取 ${params.items.length} 个网站的真实标题与内容简介…`,
        done: 0,
        total: params.items.length,
      });

      const targets = params.items.map((item) => ({
        url: item.url,
        canonicalUrl: item.canonicalUrl,
      }));

      siteMetaByCanonical = await fetchSitesBatch(
        targets,
        workDir,
        cachePath,
        (done, total, host, status) => {
          const statusTag = status ? ` [${status}]` : "";
          params.onProgress?.({
            phase: "fetching",
            message: `正在读取网页内容 (${done}/${total})：${host}${statusTag}`,
            done,
            total,
          });
        },
        (child) => {
          activeChild = child;
        },
      );
    }

    if (cancelled) {
      throw new Error("已取消 AI 整理");
    }

    // Phase 2: Batch call local OpenAI (Codex) / Google (Gemini) account model
    const batches: LibraryItem[][] = [];
    for (let i = 0; i < params.items.length; i += BATCH_SIZE) {
      batches.push(params.items.slice(i, i + BATCH_SIZE));
    }

    const allSuggestions: AiItemSuggestion[] = [];
    let resolvedProvider: ResolvedAiProvider =
      params.providerChoice === "google" ? "google" : "openai";
    let fallbackNotice: string | undefined;

    for (let idx = 0; idx < batches.length; idx += 1) {
      if (cancelled) {
        throw new Error("已取消 AI 整理");
      }

      const batch = batches[idx]!;
      const providerText =
        params.providerChoice === "openai"
          ? "OpenAI (Codex 本地账号)"
          : params.providerChoice === "google"
            ? "Google (Gemini 本地账号)"
            : "本地 AI 账号模型";

      params.onProgress?.({
        phase: "analyzing",
        message: `正在由 ${providerText} 归类总结第 ${idx + 1}/${batches.length} 批（${batch.length} 条）…`,
        done: idx,
        total: batches.length,
      });

      const prompt = buildAiOrganizePrompt(
        batch,
        siteMetaByCanonical,
        params.instruction,
      );
      const allowedIds = new Set(batch.map((i) => i.id));

      const rawRes = await invokeLocalAiForBatch(
        params.providerChoice,
        prompt,
        workDir,
        schemaPath,
        (child) => {
          activeChild = child;
        },
      );

      resolvedProvider = rawRes.provider;
      if (rawRes.fallbackNotice && !fallbackNotice) {
        fallbackNotice = rawRes.fallbackNotice;
      }

      const parsed = parseAiOrganizeResponse(rawRes.output, allowedIds);
      allSuggestions.push(...parsed);
    }

    if (allSuggestions.length === 0) {
      throw new Error("本地 AI 未返回可应用的分类建议，请调整指令后重试");
    }

    params.onProgress?.({
      phase: "done",
      message: `已完成 ${allSuggestions.length} 条书签的精准分类与摘要生成`,
      done: batches.length,
      total: batches.length,
      provider: resolvedProvider,
    });

    return buildAiOrganizePlan({
      providerUsed: resolvedProvider,
      instruction: params.instruction,
      items: params.items,
      suggestions: allSuggestions,
      siteMetaByCanonical,
      currentUserData: params.currentUserData,
      fallbackNotice,
    });
  })();

  return { promise, cancel };
}
