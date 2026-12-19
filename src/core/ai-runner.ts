import fs from "fs/promises";
import { join } from "path";
import process from "process";
import type { ChildProcess } from "process";
import {
  buildAiOrganizePlan,
  buildAiOrganizePrompt,
  buildCompactPromptUnits,
  expandUnitSuggestions,
  instructionHash,
  parseAiOrganizeResponse,
  type AiItemSuggestion,
  type AiOrganizePlan,
  type AiProviderChoice,
  type AiProviderProbe,
  type AiPromptUnit,
  type ResolvedAiProvider,
  type SiteMeta,
} from "./ai-organize";
import type { LibraryItem, UserData } from "./types";

const UNIT_BATCH_SIZE = 32;
const AI_CONCURRENCY = 5;
const SITE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const AI_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface AiRunProgress {
  phase: "fetching" | "analyzing" | "done";
  message: string;
  done: number;
  total: number;
  elapsedSec?: number;
  provider?: ResolvedAiProvider;
}

export interface AiRunHandle {
  promise: Promise<AiOrganizePlan>;
  cancel: () => void;
}

/**
 * Unified, single-process Python 3 worker handling:
 * - `probe`: detects locally signed-in OpenAI (`codex`) & Google (`gemini`) CLIs even under Finder PATH
 * - `fetch`: 40-thread concurrent `<head>` fetcher (10KB max, 1.8s timeout, 4.5s global cap, 7-day cache)
 * - `batches`: parallel AI worker pool (5 concurrent workers, `--ignore-user-config --ignore-rules`, live NDJSON streaming)
 */
const UNIFIED_AI_WORKER_PY = `
import concurrent.futures, glob, html, json, os, re, shutil, ssl, subprocess, sys, tempfile, time, urllib.error, urllib.parse, urllib.request

MODE = sys.argv[1]

def build_env():
    env = dict(os.environ)
    home = os.path.expanduser("~")
    extras = [
        os.path.join(home, ".opencodex", "bin"),
        os.path.join(home, ".local", "bin"),
        "/opt/homebrew/bin", "/usr/local/bin",
        os.path.join(home, ".npm-global", "bin"),
        os.path.join(home, ".bun", "bin"),
        os.path.join(home, ".volta", "bin"),
    ] + sorted(glob.glob(os.path.join(home, ".nvm", "versions", "node", "*", "bin")), reverse=True)
    parts = [p for p in env.get("PATH", "").split(os.pathsep) if p]
    seen = set(parts)
    for d in extras:
        if d and os.path.isdir(d) and d not in seen:
            parts.append(d); seen.add(d)
    env["PATH"] = os.pathsep.join(parts)
    return env

def emit(obj):
    print(json.dumps(obj, ensure_ascii=False), flush=True)

def atomic_write_json(path, data):
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), prefix=".tmp_", suffix=".json")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump(data, f, ensure_ascii=False)
            os.replace(tmp, path)
        finally:
            if os.path.exists(tmp): os.unlink(tmp)
    except Exception:
        pass

ENV = build_env()
HOME = os.path.expanduser("~")

if MODE == "probe":
    def ver(p):
        try:
            r = subprocess.run([p, "--version"], env=ENV, capture_output=True, text=True, timeout=4)
            lines = (r.stdout or r.stderr or "").strip().splitlines()
            return lines[0][:48] if lines else None
        except Exception:
            return None

    cp = shutil.which("codex", path=ENV["PATH"])
    c_ready = bool(cp) and (bool(ENV.get("OPENAI_API_KEY")) or any(os.path.exists(p) for p in [
        os.path.join(ENV.get("CODEX_HOME", os.path.join(HOME, ".codex")), "auth.json"),
        os.path.join(HOME, ".codex", "auth.json"),
        os.path.join(HOME, ".opencodex", "auth.json"),
        os.path.join(HOME, ".codex", "config.toml"),
    ]))

    gp = shutil.which("gemini", path=ENV["PATH"])
    g_ready = bool(gp) and (bool(ENV.get("GEMINI_API_KEY") or ENV.get("GOOGLE_GENAI_USE_VERTEXAI")) or os.path.exists(os.path.join(HOME, ".gemini", "oauth_creds.json")))
    if gp and not g_ready and os.path.exists(os.path.join(HOME, ".gemini", "settings.json")):
        try:
            d = json.load(open(os.path.join(HOME, ".gemini", "settings.json"), encoding="utf-8"))
            g_ready = bool((d.get("security", {}).get("auth", {}) or {}).get("selectedType") or d.get("selectedAuthType"))
        except Exception:
            pass

    emit([
        {"provider": "openai", "label": "OpenAI 本地账号 (Codex)", "installed": bool(cp), "ready": c_ready, "path": cp, "version": ver(cp) if cp else None, "hint": None if c_ready else ("在终端运行 codex 登录即可免密直连" if cp else "未检测到本机 codex CLI")},
        {"provider": "google", "label": "Google 本地账号 (Gemini)", "installed": bool(gp), "ready": g_ready, "path": gp, "version": ver(gp) if gp else None, "hint": None if g_ready else ("在终端运行 gemini 并选 Login with Google 即可免密直连" if gp else "未检测到本机 gemini CLI")},
    ])
    sys.exit(0)

if MODE == "fetch":
    targets = json.load(open(sys.argv[2], encoding="utf-8"))
    cache_path, ttl_ms = sys.argv[3], int(sys.argv[4])
    cache = {}
    if os.path.exists(cache_path):
        try:
            loaded = json.load(open(cache_path, encoding="utf-8"))
            if isinstance(loaded, dict): cache = loaded
        except Exception:
            pass

    now_ms = int(time.time() * 1000)
    results, pending = {}, []
    for t in targets:
        c = t["canonicalUrl"]
        hit = cache.get(c)
        if isinstance(hit, dict) and (now_ms - int(hit.get("fetchedAt", 0))) < ttl_ms:
            results[c] = hit
        else:
            pending.append(t)

    total = len(targets)
    if results:
        emit({"event": "progress", "done": len(results), "total": total, "host": "缓存秒读"})

    SSL_CTX = ssl.create_default_context()
    RE_TITLE = re.compile(r"<title[^>]*>([\\s\\S]{1,220}?)</title>", re.I)
    RE_H1 = re.compile(r"<h1[^>]*>([\\s\\S]{1,200}?)</h1>", re.I)
    RE_META = re.compile(r"<meta\\s+[^>]{4,500}>", re.I)
    RE_TAG = re.compile(r"<[^>]+>")

    def extract_meta(raw, ctype):
        m = re.search(r"charset=([a-zA-Z0-9._-]+)", ctype or "", re.I)
        encs = ([m.group(1)] if m else []) + ["utf-8", "gb18030", "latin-1"]
        txt = ""
        for e in encs:
            try: txt = raw.decode(e); break
            except Exception: continue
        if not txt: txt = raw.decode("utf-8", errors="replace")
        mt = RE_TITLE.search(txt)
        title = html.unescape(RE_TAG.sub(" ", mt.group(1))).strip() if mt else ""
        mh = RE_H1.search(txt)
        h1 = html.unescape(RE_TAG.sub(" ", mh.group(1))).strip() if mh else ""
        metas = {}
        for tag in RE_META.findall(txt):
            nm = re.search(r"""(?:name|property)=["']([^"']+)["']""", tag, re.I)
            ct = re.search(r"""content=["']([^"']+)["']""", tag, re.I)
            if nm and ct:
                k = nm.group(1).strip().lower()
                if k not in metas: metas[k] = html.unescape(ct.group(1)).strip()
        site_title = (metas.get("og:title") or title)[:120] or None
        desc = (metas.get("og:description") or metas.get("description") or metas.get("twitter:description") or "")[:180] or None
        return site_title, desc, (h1[:100] or None)

    def fetch_one(entry):
        u, c = entry["url"], entry["canonicalUrl"]
        ts = int(time.time() * 1000)
        p = urllib.parse.urlparse(u)
        h = (p.hostname or "").lower()
        if p.scheme not in ("http", "https") or not h or h in ("localhost", "127.0.0.1", "0.0.0.0", "::1") or h.endswith(".local"):
            return {"url": u, "canonicalUrl": c, "status": None, "ok": False, "fetchedAt": ts, "error": "skipped_local"}
        req = urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0 Chrome/131.0", "Accept": "text/html,*/*;q=0.5"})
        try:
            with urllib.request.urlopen(req, timeout=1.8, context=SSL_CTX) as resp:
                st = int(getattr(resp, "status", 200) or 200)
                raw = resp.read(10240)
                t_val, d_val, h1_val = extract_meta(raw, resp.headers.get("Content-Type", ""))
                return {"url": u, "canonicalUrl": c, "status": st, "ok": 200 <= st < 400, "siteTitle": t_val, "description": d_val, "h1": h1_val, "fetchedAt": ts}
        except urllib.error.HTTPError as e:
            return {"url": u, "canonicalUrl": c, "status": int(e.code), "ok": False, "fetchedAt": ts, "error": f"HTTP {e.code}"}
        except Exception as e:
            return {"url": u, "canonicalUrl": c, "status": None, "ok": False, "fetchedAt": ts, "error": str(e)[:80]}

    if pending:
        done_cnt = len(results)
        deadline = time.monotonic() + 4.5
        pool = concurrent.futures.ThreadPoolExecutor(max_workers=40)
        futs = {pool.submit(fetch_one, e): e for e in pending}
        try:
            for fut in concurrent.futures.as_completed(futs, timeout=max(0.5, deadline - time.monotonic())):
                meta = fut.result()
                c = meta["canonicalUrl"]
                results[c] = meta
                if meta.get("error") != "skipped_local":
                    cache[c] = meta
                done_cnt += 1
                if done_cnt % 6 == 0 or done_cnt == total:
                    emit({"event": "progress", "done": done_cnt, "total": total, "host": urllib.parse.urlparse(meta["url"]).hostname or ""})
        except concurrent.futures.TimeoutError:
            pass
        finally:
            pool.shutdown(wait=False, cancel_futures=True)

    atomic_write_json(cache_path, cache)
    emit({"event": "done", "results": results})
    sys.exit(0)

if MODE == "batches":
    job = json.load(open(sys.argv[2], encoding="utf-8"))
    choice, work_dir, batches = job["providerChoice"], job["workDir"], job["batches"]
    workers = max(1, min(int(job.get("concurrency", 5)), len(batches)))
    codex_bin = shutil.which("codex", path=ENV["PATH"])
    gemini_bin = shutil.which("gemini", path=ENV["PATH"])

    def call_openai(prompt):
        if not codex_bin: return None, "未检测到本机 codex CLI"
        fd, out_f = tempfile.mkstemp(dir=work_dir, prefix="cx_", suffix=".txt")
        os.close(fd)
        try:
            cmd = [codex_bin, "exec", "--skip-git-repo-check", "--ephemeral", "--ignore-user-config", "--ignore-rules", "-s", "read-only", "-c", 'model_reasoning_effort="low"', "-o", out_f, "-"]
            r = subprocess.run(cmd, input=prompt, env=ENV, cwd=work_dir, capture_output=True, text=True, timeout=90)
            txt = open(out_f, encoding="utf-8").read().strip() if os.path.exists(out_f) else ""
            if r.returncode != 0 or not txt:
                return None, (r.stderr or r.stdout or f"codex exit {r.returncode}").strip()[-260:]
            return txt, None
        except subprocess.TimeoutExpired:
            return None, "OpenAI (Codex) 单批超时"
        finally:
            if os.path.exists(out_f):
                try: os.unlink(out_f)
                except Exception: pass

    def call_google(prompt):
        if not gemini_bin: return None, "未检测到本机 gemini CLI"
        try:
            cmd = [gemini_bin, "-p", "Follow stdin instructions and output ONLY the requested pipe-delimited lines.", "--skip-trust", "-o", "json"]
            r = subprocess.run(cmd, input=prompt, env=ENV, cwd=work_dir, capture_output=True, text=True, timeout=90)
            out = (r.stdout or "").strip()
            if r.returncode != 0 or not out:
                detail = out or (r.stderr or "").strip() or f"gemini exit {r.returncode}"
                if "Auth method" in detail or "authorization" in detail or '"code": 41' in detail:
                    return None, "Google Gemini CLI 尚未完成本地账号授权（请在终端运行 gemini 并选择 Login with Google）"
                return None, detail[-260:]
            try:
                env_j = json.loads(out)
                if isinstance(env_j, dict) and env_j.get("error"):
                    msg = str(env_j["error"].get("message", ""))
                    if "Auth method" in msg or "authorization" in msg:
                        return None, "Google Gemini CLI 尚未完成本地账号授权（请在终端运行 gemini 并选择 Login with Google）"
                    return None, msg[-260:]
            except Exception:
                pass
            return out, None
        except subprocess.TimeoutExpired:
            return None, "Google (Gemini) 单批超时"

    order = ["openai", "google"] if choice == "auto" else [choice]
    def run_one(b):
        errs = []
        for idx, prov in enumerate(order):
            txt, err = call_openai(b["prompt"]) if prov == "openai" else call_google(b["prompt"])
            if txt:
                fb = f"首选不可用（{errs[0]}），已自动切换至 {prov}" if idx > 0 and errs else None
                return {"index": b["index"], "ok": True, "provider": prov, "output": txt, "fallbackNotice": fb}
            errs.append(f"{prov}: {err}")
        return {"index": b["index"], "ok": False, "error": "；".join(errs)}

    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        futs = [pool.submit(run_one, b) for b in batches]
        for fut in concurrent.futures.as_completed(futs):
            emit({"event": "batch", **fut.result()})
    emit({"event": "done"})
`.trim();

interface AiCacheEntry {
  category: string;
  tags: string[];
  cleanTitle: string;
  summary: string;
  cachedAt: number;
}

function resolveWorkDir(dataDirOverride?: string | null): string | null {
  const base = dataDirOverride ?? process.dataDir;
  return base && base.trim() ? join(base, "ai-work") : null;
}

export async function probeLocalAiProviders(): Promise<AiProviderProbe[]> {
  try {
    const out = await process.run("python3", ["-c", UNIFIED_AI_WORKER_PY, "probe"], {
      timeoutMs: 10000,
    });
    if (out.code === 0 && out.stdout.trim()) {
      const parsed = JSON.parse(out.stdout.trim()) as unknown;
      if (Array.isArray(parsed)) return parsed as AiProviderProbe[];
    }
  } catch {
    // Fallback below
  }
  return [
    { provider: "openai", label: "OpenAI 本地账号 (Codex)", installed: false, ready: false, hint: "未检测到本机 codex CLI" },
    { provider: "google", label: "Google 本地账号 (Gemini)", installed: false, ready: false, hint: "未检测到本机 gemini CLI" },
  ];
}

function runWorkerStream(
  args: string[],
  cwd: string,
  onLine: (msg: Record<string, unknown>) => void,
  onSpawn: (c: ChildProcess | null) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let child: ChildProcess;
    try {
      child = process.spawn("python3", ["-c", UNIFIED_AI_WORKER_PY, ...args], {
        cwd,
        lines: true,
      });
    } catch (err) {
      reject(err);
      return;
    }
    onSpawn(child);
    let stderrBuf = "";
    child.on("stdout", (line) => {
      const s = line.trim();
      if (!s.startsWith("{")) return;
      try {
        onLine(JSON.parse(s) as Record<string, unknown>);
      } catch {
        // Ignore non-JSON log line
      }
    });
    child.on("stderr", (line) => {
      stderrBuf += line;
    });
    child.on("exit", ({ code, signal }) => {
      onSpawn(null);
      if (signal) reject(new Error("已取消 AI 整理"));
      else if (code !== 0) reject(new Error(stderrBuf.trim() || `AI 工作进程异常退出 (${code})`));
      else resolve();
    });
  });
}

async function loadAiCache(cachePath: string): Promise<Record<string, AiCacheEntry>> {
  try {
    if (!(await fs.exists(cachePath))) return {};
    const parsed = JSON.parse(await fs.readFile(cachePath, "utf8")) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, AiCacheEntry>)
      : {};
  } catch {
    return {};
  }
}

/**
 * High-speed parallel AI bookmark organizer:
 * 1) 40-thread `<head>` fetcher with 1.8s timeout, 4.5s global cap, and 7-day disk cache
 * 2) Persistent 30-day AI result cache (instant repeat/incremental runs)
 * 3) Domain clustering + 5-way parallel AI execution + live streaming preview callback
 */
export function startAiBookmarkOrganize(params: {
  items: readonly LibraryItem[];
  currentUserData: UserData;
  instruction: string;
  providerChoice: AiProviderChoice;
  fetchSiteInfo: boolean;
  onProgress?: (p: AiRunProgress) => void;
  onPartialPlan?: (plan: AiOrganizePlan) => void;
  dataDirOverride?: string | null;
}): AiRunHandle {
  let cancelled = false;
  let activeChild: ChildProcess | null = null;
  const startedAt = Date.now();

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
    if (params.items.length === 0) throw new Error("当前范围没有可整理的书签");
    const workDir = resolveWorkDir(params.dataDirOverride);
    if (!workDir) throw new Error("当前环境缺少本地数据目录");

    await fs.mkdir(workDir, { recursive: true });
    const siteCachePath = join(workDir, "site-meta-cache.json");
    const aiCachePath = join(workDir, "ai-result-cache.json");
    const instKey = instructionHash(params.instruction);
    const now = Date.now();

    // 1. Check persistent AI cache first (0.01s instant hit for unchanged items!)
    const aiCache = await loadAiCache(aiCachePath);
    const cachedSuggestions: AiItemSuggestion[] = [];
    const uncachedItems: LibraryItem[] = [];

    for (const item of params.items) {
      const entry = aiCache[`${instKey}:${item.canonicalUrl}`];
      if (entry && now - entry.cachedAt < AI_CACHE_TTL_MS) {
        cachedSuggestions.push({
          id: item.id,
          category: entry.category,
          tags: entry.tags,
          cleanTitle: entry.cleanTitle,
          summary: entry.summary,
        });
      } else {
        uncachedItems.push(item);
      }
    }

    // 2. Ultra-fast 40-thread <head> fetch only for uncached items (<= 4.5s hard cap)
    let siteMetaByCanonical: Record<string, SiteMeta> = {};
    if (params.fetchSiteInfo && uncachedItems.length > 0) {
      params.onProgress?.({
        phase: "fetching",
        message: `极速并发读取 ${uncachedItems.length} 个网站简介（40 线程 · 最多 4.5 秒）…`,
        done: 0,
        total: uncachedItems.length,
      });
      const fetchInputPath = join(workDir, `fetch_${Date.now()}.json`);
      await fs.writeFile(
        fetchInputPath,
        JSON.stringify(
          uncachedItems.map((i) => ({ url: i.url, canonicalUrl: i.canonicalUrl })),
        ),
      );
      try {
        await runWorkerStream(
          ["fetch", fetchInputPath, siteCachePath, String(SITE_CACHE_TTL_MS)],
          workDir,
          (msg) => {
            if (msg.event === "progress") {
              params.onProgress?.({
                phase: "fetching",
                message: `极速读取网页 (${Number(msg.done ?? 0)}/${Number(msg.total ?? uncachedItems.length)})：${String(msg.host ?? "")}`,
                done: Number(msg.done ?? 0),
                total: Number(msg.total ?? uncachedItems.length),
              });
            } else if (msg.event === "done" && msg.results && typeof msg.results === "object") {
              siteMetaByCanonical = msg.results as Record<string, SiteMeta>;
            }
          },
          (c) => {
            activeChild = c;
          },
        );
      } finally {
        void fs.unlink(fetchInputPath).catch(() => {});
      }
    }

    if (cancelled) throw new Error("已取消 AI 整理");

    // Fast path: 100% cache hit -> instant plan in milliseconds!
    const allSuggestions: AiItemSuggestion[] = [...cachedSuggestions];
    let resolvedProvider: ResolvedAiProvider =
      params.providerChoice === "google" ? "google" : "openai";
    let fallbackNotice: string | undefined;

    if (uncachedItems.length > 0) {
      // 3. Domain-clustered compact units -> 5-way parallel AI execution
      const units = buildCompactPromptUnits(uncachedItems, siteMetaByCanonical);
      const unitBatches: AiPromptUnit[][] = [];
      for (let i = 0; i < units.length; i += UNIT_BATCH_SIZE) {
        unitBatches.push(units.slice(i, i + UNIT_BATCH_SIZE));
      }

      const jobBatches = unitBatches.map((batchUnits, index) => ({
        index,
        prompt: buildAiOrganizePrompt(
          uncachedItems,
          siteMetaByCanonical,
          params.instruction,
          batchUnits,
        ),
      }));

      const jobPath = join(workDir, `job_${Date.now()}.json`);
      await fs.writeFile(
        jobPath,
        JSON.stringify({
          providerChoice: params.providerChoice,
          workDir,
          concurrency: AI_CONCURRENCY,
          batches: jobBatches,
        }),
      );

      params.onProgress?.({
        phase: "analyzing",
        message: `已压缩为 ${units.length} 个语义单元，正在 ${Math.min(AI_CONCURRENCY, unitBatches.length)} 路并发调用本地 AI（共 ${unitBatches.length} 批）…`,
        done: cachedSuggestions.length,
        total: params.items.length,
      });

      let completedBatches = 0;
      const batchErrors: string[] = [];
      const itemById = new Map(params.items.map((i) => [i.id, i]));

      try {
        await runWorkerStream(
          ["batches", jobPath],
          workDir,
          (msg) => {
            if (msg.event !== "batch") return;
            completedBatches += 1;
            const idx = Number(msg.index ?? 0);
            const batchUnits = unitBatches[idx] ?? [];

            if (msg.ok && typeof msg.output === "string") {
              if (msg.provider === "openai" || msg.provider === "google") {
                resolvedProvider = msg.provider;
              }
              if (typeof msg.fallbackNotice === "string" && !fallbackNotice) {
                fallbackNotice = msg.fallbackNotice;
              }
              const allowed = new Set(batchUnits.map((u) => u.unitId));
              try {
                const parsedUnits = parseAiOrganizeResponse(msg.output, allowed);
                const expanded = expandUnitSuggestions(parsedUnits, batchUnits);
                allSuggestions.push(...expanded);

                // Record into persistent AI cache
                const ts = Date.now();
                for (const s of expanded) {
                  const orig = itemById.get(s.id);
                  if (orig) {
                    aiCache[`${instKey}:${orig.canonicalUrl}`] = {
                      category: s.category,
                      tags: s.tags,
                      cleanTitle: s.cleanTitle,
                      summary: s.summary,
                      cachedAt: ts,
                    };
                  }
                }

                // Stream live partial preview immediately to the UI!
                if (params.onPartialPlan && allSuggestions.length > 0) {
                  params.onPartialPlan(
                    buildAiOrganizePlan({
                      providerUsed: resolvedProvider,
                      instruction: params.instruction,
                      items: params.items,
                      suggestions: allSuggestions,
                      siteMetaByCanonical,
                      currentUserData: params.currentUserData,
                      cachedHitCount: cachedSuggestions.length,
                      elapsedMs: Date.now() - startedAt,
                      fallbackNotice,
                    }),
                  );
                }
              } catch (e) {
                batchErrors.push(e instanceof Error ? e.message : String(e));
              }
            } else if (typeof msg.error === "string") {
              batchErrors.push(msg.error);
            }

            const elapsedSec = Math.round((Date.now() - startedAt) / 100) / 10;
            params.onProgress?.({
              phase: "analyzing",
              message: `并发归类中：已完成 ${completedBatches}/${unitBatches.length} 批（${allSuggestions.length}/${params.items.length} 条 · ${elapsedSec}s）`,
              done: allSuggestions.length,
              total: params.items.length,
              elapsedSec,
              provider: resolvedProvider,
            });
          },
          (c) => {
            activeChild = c;
          },
        );
      } finally {
        void fs.unlink(jobPath).catch(() => {});
      }

      // Persist updated AI result cache
      try {
        await fs.writeFile(aiCachePath, JSON.stringify(aiCache));
      } catch {
        // Non-fatal
      }

      if (allSuggestions.length === 0) {
        throw new Error(batchErrors[0] || "本地 AI 未返回可应用的分类结果");
      }
    }

    const elapsedMs = Date.now() - startedAt;
    params.onProgress?.({
      phase: "done",
      message: `已完成 ${allSuggestions.length} 条书签归类（耗时 ${(elapsedMs / 1000).toFixed(1)}s${cachedSuggestions.length > 0 ? `，缓存秒读 ${cachedSuggestions.length} 条` : ""}）`,
      done: allSuggestions.length,
      total: params.items.length,
      elapsedSec: Math.round(elapsedMs / 100) / 10,
      provider: resolvedProvider,
    });

    return buildAiOrganizePlan({
      providerUsed: resolvedProvider,
      instruction: params.instruction,
      items: params.items,
      suggestions: allSuggestions,
      siteMetaByCanonical,
      currentUserData: params.currentUserData,
      cachedHitCount: cachedSuggestions.length,
      elapsedMs,
      fallbackNotice,
    });
  })();

  return { promise, cancel };
}
