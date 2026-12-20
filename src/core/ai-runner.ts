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
  type AiPromptUnit,
  type ResolvedAiProvider,
  type SiteMeta,
} from "./ai-organize";
import {
  buildLoginCommand,
  maskIdentity,
  normalizeSemver,
  type AiProviderInstance,
  type AiProviderKind,
  type AiProviderProbeStatus,
} from "./ai-providers";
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
  providerDisplayName?: string;
}

export interface AiRunHandle {
  promise: Promise<AiOrganizePlan>;
  cancel: () => void;
}

/**
 * Unified, single-process Python 3 worker handling:
 * - `probe`: parallel multi-instance provider probe (Codex / Claude / Google / OpenAI-compatible)
 *            with isolated config directory support, version extraction, and safe identity/plan reading
 * - `fetch`: 40-thread concurrent `<head>` fetcher (10KB max, 1.8s timeout, 4.5s global cap, 7-day cache)
 * - `batches`: parallel multi-provider AI worker pool with automatic failover across enabled instances
 */
const UNIFIED_AI_WORKER_PY = `
import base64, concurrent.futures, glob, html, json, os, re, shutil, ssl, subprocess, sys, tempfile, time, urllib.error, urllib.parse, urllib.request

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

def expand_path(p):
    if not p: return None
    s = str(p).strip()
    return os.path.expanduser(s) if s else None

def resolve_bin(inst, default_name):
    custom = expand_path(inst.get("binaryPath"))
    if custom:
        if os.path.isfile(custom) and os.access(custom, os.X_OK):
            return custom
        found = shutil.which(custom, path=ENV["PATH"])
        if found: return found
        return None
    return shutil.which(default_name, path=ENV["PATH"])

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

def decode_jwt_payload(token):
    try:
        if not isinstance(token, str) or token.count(".") != 2:
            return {}
        seg = token.split(".")[1]
        seg += "=" * ((4 - len(seg) % 4) % 4)
        return json.loads(base64.urlsafe_b64decode(seg).decode("utf-8"))
    except Exception:
        return {}

def format_openai_plan(plan_type):
    if not plan_type: return "ChatGPT Subscription"
    p = str(plan_type).lower()
    if "pro" in p: return "ChatGPT Pro Subscription"
    if "plus" in p: return "ChatGPT Plus Subscription"
    if "team" in p: return "ChatGPT Team"
    if "enterprise" in p: return "ChatGPT Enterprise"
    if "free" in p: return "ChatGPT Free"
    return f"ChatGPT {plan_type}"

ENV = build_env()
HOME = os.path.expanduser("~")

if MODE == "probe":
    instances = json.loads(sys.argv[2]) if len(sys.argv) > 2 else []
    now_ms = int(time.time() * 1000)

    def cli_version(bin_path, sub_env):
        if not bin_path: return None
        try:
            r = subprocess.run([bin_path, "--version"], env=sub_env, capture_output=True, text=True, timeout=4)
            lines = (r.stdout or r.stderr or "").strip().splitlines()
            return lines[0][:64] if lines else None
        except Exception:
            return None

    def probe_one(inst):
        iid = inst["id"]
        kind = inst["kind"]
        enabled = bool(inst.get("enabled", True))
        cfg_dir = expand_path(inst.get("configDir"))
        sub_env = dict(ENV)

        if kind == "openai-compatible":
            base_url = str(inst.get("apiBaseUrl") or "").strip()
            model = str(inst.get("defaultModel") or "").strip()
            ok = bool(base_url and model)
            host = urllib.parse.urlparse(base_url).netloc if base_url else ""
            return {
                "instanceId": iid,
                "kind": kind,
                "installed": True,
                "ready": ok,
                "authStatus": ("disabled" if not enabled else ("configured" if ok else "unauthenticated")),
                "identity": host or None,
                "authMethodLabel": "OpenAI 兼容 API" if ok else None,
                "path": base_url or None,
                "version": model or None,
                "hint": None if ok else "请填写 API Base URL 与默认模型名称",
                "checkedAt": now_ms,
            }

        if kind == "codex":
            if cfg_dir:
                sub_env["CODEX_HOME"] = cfg_dir
            bp = resolve_bin(inst, "codex")
            ver = cli_version(bp, sub_env)
            codex_home = cfg_dir or sub_env.get("CODEX_HOME") or os.path.join(HOME, ".codex")
            auth_candidates = [os.path.join(codex_home, "auth.json")]
            if not cfg_dir:
                auth_candidates.append(os.path.join(HOME, ".opencodex", "auth.json"))
            identity = None
            method = None
            ready = False
            for ap in auth_candidates:
                if os.path.exists(ap):
                    try:
                        d = json.load(open(ap, encoding="utf-8"))
                        toks = d.get("tokens") if isinstance(d, dict) else None
                        if isinstance(toks, dict) and toks.get("id_token"):
                            payload = decode_jwt_payload(toks.get("id_token"))
                            identity = payload.get("email") or payload.get("name")
                            auth_claim = payload.get("https://api.openai.com/auth") or {}
                            plan_type = auth_claim.get("chatgpt_plan_type") if isinstance(auth_claim, dict) else None
                            method = format_openai_plan(plan_type)
                            ready = True
                            break
                        if isinstance(d, dict) and d.get("OPENAI_API_KEY"):
                            method = "OpenAI API Key"
                            ready = True
                            break
                    except Exception:
                        pass
            if not ready and sub_env.get("OPENAI_API_KEY"):
                method = "OpenAI API Key"
                ready = True
            if not ready and os.path.exists(os.path.join(codex_home, "config.toml")):
                method = "Codex Local Config"
                ready = True
            ready = bool(bp) and ready
            status = "disabled" if not enabled else ("authenticated" if ready else ("not_installed" if not bp else "unauthenticated"))
            return {
                "instanceId": iid,
                "kind": kind,
                "installed": bool(bp),
                "ready": ready,
                "authStatus": status,
                "identity": identity,
                "authMethodLabel": method,
                "path": bp,
                "version": ver,
                "hint": None if ready else ("在终端执行 codex login 登录即可免密直连" if bp else "未检测到本机 codex CLI"),
                "checkedAt": now_ms,
            }

        if kind == "claude":
            if cfg_dir:
                sub_env["CLAUDE_CONFIG_DIR"] = cfg_dir
            bp = resolve_bin(inst, "claude")
            ver = cli_version(bp, sub_env)
            identity = None
            method = None
            ready = False
            if bp:
                try:
                    r = subprocess.run([bp, "auth", "status"], env=sub_env, capture_output=True, text=True, timeout=5)
                    txt = (r.stdout or "").strip()
                    if txt.startswith("{"):
                        d = json.loads(txt)
                        if d.get("loggedIn"):
                            ready = True
                            identity = d.get("email") or d.get("accountEmail")
                            am = str(d.get("authMethod") or "")
                            sub_t = str(d.get("subscriptionType") or "")
                            if sub_t:
                                method = f"Claude {sub_t}"
                            elif "oauth" in am.lower():
                                method = "Claude Account (OAuth)"
                            elif am:
                                method = f"Claude ({am})"
                            else:
                                method = "Claude Account"
                except Exception:
                    pass
            if not ready and bp and sub_env.get("ANTHROPIC_API_KEY"):
                ready = True
                method = "Anthropic API Key"
            status = "disabled" if not enabled else ("authenticated" if ready else ("not_installed" if not bp else "unauthenticated"))
            return {
                "instanceId": iid,
                "kind": kind,
                "installed": bool(bp),
                "ready": ready,
                "authStatus": status,
                "identity": identity,
                "authMethodLabel": method,
                "path": bp,
                "version": ver,
                "hint": None if ready else ("在终端执行 claude auth login 登录即可免密直连" if bp else "未检测到本机 claude CLI"),
                "checkedAt": now_ms,
            }

        # Default: google (gemini CLI)
        if cfg_dir:
            sub_env["GEMINI_CLI_HOME"] = cfg_dir
        bp = resolve_bin(inst, "gemini")
        ver = cli_version(bp, sub_env)
        gemini_dirs = [os.path.join(cfg_dir, ".gemini"), cfg_dir] if cfg_dir else [os.path.join(HOME, ".gemini")]
        identity = None
        method = None
        ready = False
        for gd in gemini_dirs:
            acc_file = os.path.join(gd, "google_accounts.json")
            if os.path.exists(acc_file):
                try:
                    acc_data = json.load(open(acc_file, encoding="utf-8"))
                    if isinstance(acc_data, dict) and acc_data.get("active"):
                        identity = str(acc_data["active"])
                        method = "Google account"
                        ready = True
                        break
                except Exception:
                    pass
            if os.path.exists(os.path.join(gd, "oauth_creds.json")):
                method = "Google account"
                ready = True
                break
            settings_p = os.path.join(gd, "settings.json")
            if os.path.exists(settings_p):
                try:
                    sd = json.load(open(settings_p, encoding="utf-8"))
                    st = (sd.get("security", {}).get("auth", {}) or {}).get("selectedType") or sd.get("selectedAuthType")
                    if st:
                        method = "Google account"
                        ready = True
                        break
                except Exception:
                    pass
        if not ready and (sub_env.get("GEMINI_API_KEY") or sub_env.get("GOOGLE_GENAI_USE_VERTEXAI")):
            method = "Gemini API Key" if sub_env.get("GEMINI_API_KEY") else "Vertex AI"
            ready = True
        ready = bool(bp) and ready
        status = "disabled" if not enabled else ("authenticated" if ready else ("not_installed" if not bp else "unauthenticated"))
        return {
            "instanceId": iid,
            "kind": kind,
            "installed": bool(bp),
            "ready": ready,
            "authStatus": status,
            "identity": identity,
            "authMethodLabel": method,
            "path": bp,
            "version": ver,
            "hint": None if ready else ("在终端运行 gemini 并选择 Login with Google 即可免密直连" if bp else "未检测到本机 gemini CLI"),
            "checkedAt": now_ms,
        }

    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, min(8, len(instances) or 1))) as pool:
        results = list(pool.map(probe_one, instances))
    emit(results)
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
    instances = job.get("instances") or []
    work_dir, batches = job["workDir"], job["batches"]
    workers = max(1, min(int(job.get("concurrency", 5)), len(batches)))
    SSL_CTX = ssl.create_default_context()

    def call_codex(inst, prompt):
        bp = resolve_bin(inst, "codex")
        if not bp: return None, "未检测到本机 codex CLI"
        sub_env = dict(ENV)
        cfg = expand_path(inst.get("configDir"))
        if cfg: sub_env["CODEX_HOME"] = cfg
        fd, out_f = tempfile.mkstemp(dir=work_dir, prefix="cx_", suffix=".txt")
        os.close(fd)
        try:
            cmd = [bp, "exec", "--skip-git-repo-check", "--ephemeral", "--ignore-user-config", "--ignore-rules", "-s", "read-only", "-c", 'model_reasoning_effort="low"']
            model = str(inst.get("defaultModel") or "").strip()
            if model: cmd += ["-m", model]
            cmd += ["-o", out_f, "-"]
            r = subprocess.run(cmd, input=prompt, env=sub_env, cwd=work_dir, capture_output=True, text=True, timeout=90)
            txt = open(out_f, encoding="utf-8").read().strip() if os.path.exists(out_f) else ""
            if r.returncode != 0 or not txt:
                return None, (r.stderr or r.stdout or f"codex exit {r.returncode}").strip()[-260:]
            return txt, None
        except subprocess.TimeoutExpired:
            return None, f"{inst.get('displayName', 'Codex')} 单批超时"
        finally:
            if os.path.exists(out_f):
                try: os.unlink(out_f)
                except Exception: pass

    def call_claude(inst, prompt):
        bp = resolve_bin(inst, "claude")
        if not bp: return None, "未检测到本机 claude CLI"
        sub_env = dict(ENV)
        cfg = expand_path(inst.get("configDir"))
        if cfg: sub_env["CLAUDE_CONFIG_DIR"] = cfg
        try:
            cmd = [bp, "-p", "--output-format", "text", "--no-session-persistence", "--tools", ""]
            model = str(inst.get("defaultModel") or "").strip()
            if model: cmd += ["--model", model]
            r = subprocess.run(cmd, input=prompt, env=sub_env, cwd=work_dir, capture_output=True, text=True, timeout=90)
            out = (r.stdout or "").strip()
            if r.returncode != 0 or not out:
                return None, (r.stderr or out or f"claude exit {r.returncode}").strip()[-260:]
            return out, None
        except subprocess.TimeoutExpired:
            return None, f"{inst.get('displayName', 'Claude')} 单批超时"

    def call_google(inst, prompt):
        bp = resolve_bin(inst, "gemini")
        if not bp: return None, "未检测到本机 gemini CLI"
        sub_env = dict(ENV)
        cfg = expand_path(inst.get("configDir"))
        if cfg: sub_env["GEMINI_CLI_HOME"] = cfg
        try:
            cmd = [bp, "-p", "Follow stdin instructions and output ONLY the requested pipe-delimited lines.", "--skip-trust", "-o", "json"]
            model = str(inst.get("defaultModel") or "").strip()
            if model: cmd += ["-m", model]
            r = subprocess.run(cmd, input=prompt, env=sub_env, cwd=work_dir, capture_output=True, text=True, timeout=90)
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
            return None, f"{inst.get('displayName', 'Google')} 单批超时"

    def call_openai_compat(inst, prompt):
        base_url = str(inst.get("apiBaseUrl") or "").strip().rstrip("/")
        model = str(inst.get("defaultModel") or "").strip()
        api_key = str(inst.get("apiKey") or "").strip()
        if not base_url or not model:
            return None, "未配置 API Base URL 或模型名称"
        url = base_url if base_url.endswith("/chat/completions") else f"{base_url}/chat/completions"
        headers = {"Content-Type": "application/json"}
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"
        payload = json.dumps({
            "model": model,
            "temperature": 0.2,
            "messages": [{"role": "user", "content": prompt}],
        }).encode("utf-8")
        req = urllib.request.Request(url, data=payload, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=90, context=SSL_CTX) as resp:
                body = json.loads(resp.read().decode("utf-8"))
                content = (((body.get("choices") or [{}])[0]).get("message") or {}).get("content")
                if isinstance(content, str) and content.strip():
                    return content.strip(), None
                return None, "API 返回内容为空"
        except urllib.error.HTTPError as e:
            return None, f"HTTP {e.code}: {e.read().decode('utf-8', errors='replace')[:180]}"
        except Exception as e:
            return None, str(e)[:200]

    def call_instance(inst, prompt):
        k = inst.get("kind")
        if k == "codex": return call_codex(inst, prompt)
        if k == "claude": return call_claude(inst, prompt)
        if k == "openai-compatible": return call_openai_compat(inst, prompt)
        return call_google(inst, prompt)

    def run_one(b):
        errs = []
        for idx, inst in enumerate(instances):
            txt, err = call_instance(inst, b["prompt"])
            if txt:
                fb = f"首选不可用（{errs[0]}），已自动切换至 {inst.get('displayName', inst.get('id'))}" if idx > 0 and errs else None
                return {
                    "index": b["index"],
                    "ok": True,
                    "providerKind": inst.get("kind"),
                    "providerInstanceId": inst.get("id"),
                    "providerDisplayName": inst.get("displayName", inst.get("id")),
                    "output": txt,
                    "fallbackNotice": fb,
                }
            errs.append(f"{inst.get('displayName', inst.get('id'))}: {err}")
        return {"index": b["index"], "ok": False, "error": "；".join(errs) or "没有已启用的可用模型提供方"}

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

/**
 * Probes every configured AI provider instance in parallel (with per-instance binary & configDir isolation).
 */
export async function probeAiProviderInstances(
  instances: readonly AiProviderInstance[],
): Promise<Record<string, AiProviderProbeStatus>> {
  const now = Date.now();
  const payload = instances.map((i) => ({
    id: i.id,
    kind: i.kind,
    displayName: i.displayName,
    enabled: i.enabled,
    binaryPath: i.binaryPath,
    configDir: i.configDir,
    defaultModel: i.defaultModel,
    apiBaseUrl: i.apiBaseUrl,
  }));

  try {
    const out = await process.run(
      "python3",
      ["-c", UNIFIED_AI_WORKER_PY, "probe", JSON.stringify(payload)],
      { timeoutMs: 12000 },
    );
    if (out.code === 0 && out.stdout.trim()) {
      const parsed = JSON.parse(out.stdout.trim()) as unknown;
      if (Array.isArray(parsed)) {
        const map: Record<string, AiProviderProbeStatus> = {};
        const byId = new Map(instances.map((i) => [i.id, i]));
        for (const raw of parsed) {
          if (!raw || typeof raw !== "object") continue;
          const rec = raw as Record<string, unknown>;
          const id = String(rec.instanceId ?? "");
          const inst = byId.get(id);
          if (!inst) continue;
          const rawVer = typeof rec.version === "string" ? rec.version : undefined;
          const rawId = typeof rec.identity === "string" ? rec.identity : undefined;
          map[id] = {
            instanceId: id,
            kind: inst.kind,
            installed: Boolean(rec.installed),
            ready: Boolean(rec.ready),
            authStatus: (rec.authStatus as AiProviderProbeStatus["authStatus"]) ?? "unauthenticated",
            identity: inst.kind === "openai-compatible" ? rawId : maskIdentity(rawId),
            authMethodLabel:
              typeof rec.authMethodLabel === "string" ? rec.authMethodLabel : undefined,
            path: typeof rec.path === "string" ? rec.path : undefined,
            version:
              inst.kind === "openai-compatible"
                ? rawVer
                : normalizeSemver(rawVer),
            hint: typeof rec.hint === "string" ? rec.hint : undefined,
            loginCommand: buildLoginCommand(inst),
            checkedAt:
              typeof rec.checkedAt === "number" ? rec.checkedAt : now,
          };
        }
        return map;
      }
    }
  } catch {
    // Fallback below
  }

  const fallback: Record<string, AiProviderProbeStatus> = {};
  for (const inst of instances) {
    fallback[inst.id] = {
      instanceId: inst.id,
      kind: inst.kind,
      installed: inst.kind === "openai-compatible",
      ready: false,
      authStatus: inst.enabled ? "not_installed" : "disabled",
      hint: "探测进程未返回结果，请稍后重试",
      loginCommand: buildLoginCommand(inst),
      checkedAt: now,
    };
  }
  return fallback;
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

function kindToResolved(kind: AiProviderKind | undefined): ResolvedAiProvider {
  if (kind === "claude") return "claude";
  if (kind === "google") return "google";
  if (kind === "openai-compatible") return "openai-compatible";
  return "codex";
}

/**
 * High-speed parallel AI bookmark organizer powered by configured `AiProviderInstance[]`:
 * 1) 40-thread `<head>` fetcher with 1.8s timeout, 4.5s global cap, and 7-day disk cache
 * 2) Persistent 30-day AI result cache (instant repeat/incremental runs)
 * 3) Domain clustering + 5-way parallel AI execution across ordered enabled instances + live streaming preview
 */
export function startAiBookmarkOrganize(params: {
  items: readonly LibraryItem[];
  currentUserData: UserData;
  instruction: string;
  instances: readonly AiProviderInstance[];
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
    if (params.instances.length === 0) {
      throw new Error("当前没有已启用的模型提供方，请前往「设置 → 模型提供方」启用至少一个实例");
    }
    const workDir = resolveWorkDir(params.dataDirOverride);
    if (!workDir) throw new Error("当前环境缺少本地数据目录");

    await fs.mkdir(workDir, { recursive: true });
    const siteCachePath = join(workDir, "site-meta-cache.json");
    const aiCachePath = join(workDir, "ai-result-cache.json");
    const instKey = instructionHash(params.instruction);
    const now = Date.now();

    // 1. Check persistent AI cache first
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

    // 2. Ultra-fast 40-thread <head> fetch only for uncached items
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

    const allSuggestions: AiItemSuggestion[] = [...cachedSuggestions];
    const primaryInst = params.instances[0]!;
    let resolvedProvider: ResolvedAiProvider = kindToResolved(primaryInst.kind);
    let resolvedInstanceId: string = primaryInst.id;
    let resolvedDisplayName: string = primaryInst.displayName;
    let fallbackNotice: string | undefined;

    if (uncachedItems.length > 0) {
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
          instances: params.instances,
          workDir,
          concurrency: AI_CONCURRENCY,
          batches: jobBatches,
        }),
      );

      params.onProgress?.({
        phase: "analyzing",
        message: `已压缩为 ${units.length} 个语义单元，正在通过「${primaryInst.displayName}」${Math.min(AI_CONCURRENCY, unitBatches.length)} 路并发整理（共 ${unitBatches.length} 批）…`,
        done: cachedSuggestions.length,
        total: params.items.length,
        provider: resolvedProvider,
        providerDisplayName: resolvedDisplayName,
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
              if (typeof msg.providerKind === "string") {
                resolvedProvider = kindToResolved(msg.providerKind as AiProviderKind);
              }
              if (typeof msg.providerInstanceId === "string") {
                resolvedInstanceId = msg.providerInstanceId;
              }
              if (typeof msg.providerDisplayName === "string") {
                resolvedDisplayName = msg.providerDisplayName;
              }
              if (typeof msg.fallbackNotice === "string" && !fallbackNotice) {
                fallbackNotice = msg.fallbackNotice;
              }
              const allowed = new Set(batchUnits.map((u) => u.unitId));
              try {
                const parsedUnits = parseAiOrganizeResponse(msg.output, allowed);
                const expanded = expandUnitSuggestions(parsedUnits, batchUnits);
                allSuggestions.push(...expanded);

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

                if (params.onPartialPlan && allSuggestions.length > 0) {
                  params.onPartialPlan(
                    buildAiOrganizePlan({
                      providerUsed: resolvedProvider,
                      providerInstanceId: resolvedInstanceId,
                      providerDisplayName: resolvedDisplayName,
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
              message: `并发归类中（${resolvedDisplayName}）：已完成 ${completedBatches}/${unitBatches.length} 批（${allSuggestions.length}/${params.items.length} 条 · ${elapsedSec}s）`,
              done: allSuggestions.length,
              total: params.items.length,
              elapsedSec,
              provider: resolvedProvider,
              providerDisplayName: resolvedDisplayName,
            });
          },
          (c) => {
            activeChild = c;
          },
        );
      } finally {
        void fs.unlink(jobPath).catch(() => {});
      }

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
      message: `已完成 ${allSuggestions.length} 条书签归类（${resolvedDisplayName} · 耗时 ${(elapsedMs / 1000).toFixed(1)}s${cachedSuggestions.length > 0 ? `，缓存秒读 ${cachedSuggestions.length} 条` : ""}）`,
      done: allSuggestions.length,
      total: params.items.length,
      elapsedSec: Math.round(elapsedMs / 100) / 10,
      provider: resolvedProvider,
      providerDisplayName: resolvedDisplayName,
    });

    return buildAiOrganizePlan({
      providerUsed: resolvedProvider,
      providerInstanceId: resolvedInstanceId,
      providerDisplayName: resolvedDisplayName,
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
