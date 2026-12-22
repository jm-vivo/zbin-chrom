import { t } from "nsh/i18n";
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
import { hasMeaningfulXPostText } from "./ai-title";
import {
  buildLoginCommand,
  providerText,
  maskIdentity,
  normalizeSemver,
  stripProviderSecrets,
  type AiProviderInstance,
  type AiProviderKind,
  type AiProviderProbeStatus,
} from "./ai-providers";
import { fnv1aHex } from "./hash";
import {
  defaultCredentialManager,
  redactSecrets,
  sanitizeUrlForDisplay,
  type CredentialManager,
  type ProviderCredentialState,
} from "./credential-store";
import type { LibraryItem, UserData } from "./types";
import {
  buildXAiBatches, collectXAiResults,
  type XAiInput, type XAiResult, type XAiTask,
} from "./x-ai";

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
 * - `batches`: parallel multi-provider AI worker pool with explicitly authorized failover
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
    if not plan_type: return "ChatGPT"
    p = str(plan_type).lower()
    if "pro" in p: return "ChatGPT Pro"
    if "plus" in p: return "ChatGPT Plus"
    if "team" in p: return "ChatGPT Team"
    if "enterprise" in p: return "ChatGPT Enterprise"
    if "free" in p: return "ChatGPT Free"
    return f"ChatGPT {plan_type}"

ENV = build_env()
HOME = os.path.expanduser("~")

def google_env(inst):
    env = dict(ENV)
    cfg = expand_path(inst.get("configDir"))
    if cfg:
        # No implicit fallback to the parent shell's API key / ADC in isolated homes.
        for key in ("GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_GENAI_USE_VERTEXAI",
                    "GOOGLE_APPLICATION_CREDENTIALS", "GOOGLE_CLOUD_ACCESS_TOKEN"):
            env.pop(key, None)
    env.pop("GEMINI_DEBUG_LOG_FILE", None)
    env.update(GEMINI_CLI_HOME=cfg or HOME, NO_BROWSER="true", GEMINI_CLI_NO_RELAUNCH="1")
    return env

def google_error(detail, code=0):
    # Never surface raw CLI stderr, URLs, prompts or credentials.
    d = detail.lower()
    if any(x in d for x in ("enotfound", "econnreset", "etimedout", "fetch failed", "network error", "econnrefused", "unable to verify", "certificate", "eai_again")):
        return "check_failed", "worker.network"
    if "google_cloud_project" in d or "project id is required" in d:
        return "check_failed", "worker.project"
    if any(x in d for x in ("rate limit", "resource_exhausted", "quota exceeded", "429 too many")):
        return "check_failed", "worker.quota"
    if code in (41, 401) or any(x in d for x in ("invalid_grant", "unauthenticated", "invalid credentials", "authenticationerror", "manual authorization", "auth method", "re-authenticate", "token has been expired", "invalid authentication", "api_key_invalid", "authorization is required")):
        return "unauthenticated", "worker.expired"
    return "check_failed", "worker.failed"

def google_probe(env, bp):
    folder = os.path.join(env["GEMINI_CLI_HOME"], ".gemini")
    def read(name):
        try:
            with open(os.path.join(folder, name), encoding="utf-8") as f:
                obj = json.load(f)
            return obj if isinstance(obj, dict) else {}
        except FileNotFoundError:
            return {}
    try:
        settings = read("settings.json")
        selected = settings.get("security", {}).get("auth", {}).get("selectedType") or settings.get("selectedAuthType")
        if selected == "gemini-api-key" or (not selected and env.get("GEMINI_API_KEY") and env.get("GOOGLE_GENAI_USE_GCA") != "true"):
            return "configured", "Gemini API Key", None, "worker.keyCheck"
        if selected == "vertex-ai" or (not selected and env.get("GOOGLE_GENAI_USE_VERTEXAI") == "true"):
            return "configured", "Vertex AI", None, "worker.vertexCheck"
        encrypted = env.get("GEMINI_FORCE_ENCRYPTED_FILE_STORAGE") == "true"
        creds = {} if encrypted else read("oauth_creds.json")
        has_token = any(isinstance(creds.get(k), str) and creds[k].strip() for k in ("refresh_token", "access_token"))
        if not encrypted and not has_token:
            return "unauthenticated", None, None, "worker.credentials"
        if not selected and env.get("GOOGLE_GENAI_USE_GCA") != "true":
            return "unauthenticated", None, None, "worker.chooseAuth"
        if selected and selected != "oauth-personal":
            return "check_failed", None, None, "worker.confirmAuth"
        # --list-models can return a built-in catalog with exit 0 even after a failed
        # refresh. Require affirmative OAuth evidence; never log the debug stream.
        with tempfile.TemporaryDirectory() as cwd:
            r = subprocess.run([bp, "--list-models", "--debug", "-o", "json"],
                cwd=cwd, env=env, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=7)
        detail = r.stderr + " " + r.stdout
        if r.returncode or "failed to refresh auth" in detail.lower() or "falling back to default catalog" in detail.lower():
            state, hint = google_error(detail, r.returncode)
            return state, None, None, hint
        if "Loaded cached credentials." not in detail:
            return "check_failed", None, None, "worker.notConfirmed"
        identity = read("google_accounts.json").get("active")
        return "authenticated", "worker.account", identity if isinstance(identity, str) and "@" in identity else None, None
    except subprocess.TimeoutExpired:
        return "check_failed", None, None, "worker.checkTimeout"
    except (OSError, ValueError, AttributeError):
        return "check_failed", None, None, "worker.config"


if MODE == "probe":
    instances = json.loads(sys.argv[2]) if len(sys.argv) > 2 else []
    now_ms = int(time.time() * 1000)

    def cli_version(bin_path, sub_env):
        if not bin_path: return None
        try:
            r = subprocess.run([bin_path, "--version"], env=sub_env, capture_output=True, text=True, timeout=4)
            if r.returncode: return None
            lines = (r.stdout or "").strip().splitlines()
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
            parsed_url = urllib.parse.urlparse(base_url) if base_url else None
            host = ""
            if parsed_url and parsed_url.hostname:
                host = f"{parsed_url.hostname}:{parsed_url.port}" if parsed_url.port else parsed_url.hostname
            return {
                "instanceId": iid,
                "kind": kind,
                "installed": True,
                "ready": ok,
                "authStatus": ("disabled" if not enabled else ("configured" if ok else "unauthenticated")),
                "identity": host or None,
                "authMethodLabel": "worker.api" if ok else None,
                "path": base_url or None,
                "version": model or None,
                "hint": None if ok else "worker.needsModel",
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
                method = "worker.codexConfig"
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
                "hint": None if ready else ("worker.codexLogin" if bp else "worker.noCodex"),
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
                                method = "worker.claudeOAuth"
                            elif am:
                                method = f"Claude ({am})"
                            else:
                                method = "worker.claudeAccount"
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
                "hint": None if ready else ("worker.claudeLogin" if bp else "worker.noClaude"),
                "checkedAt": now_ms,
            }

        sub_env = google_env(inst)
        bp = resolve_bin(inst, "gemini")
        ver = cli_version(bp, sub_env)
        method = identity = hint = None
        if not enabled:
            status = "disabled"
        elif not bp:
            status, hint = "not_installed", "worker.noGemini"
        elif not ver or not re.search(r"[0-9]+[.][0-9]+[.][0-9]+", ver):
            status, hint, ver = "check_failed", "worker.geminiStart", None
        else:
            status, method, identity, hint = google_probe(sub_env, bp)
        return {
            "instanceId": iid, "kind": kind, "installed": bool(bp),
            "ready": status == "authenticated", "authStatus": status,
            "identity": identity, "authMethodLabel": method, "path": bp,
            "version": ver, "hint": hint, "checkedAt": now_ms,
        }

    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, min(8, len(instances) or 1))) as pool:
        results = list(pool.map(probe_one, instances))
    emit(results)
    sys.exit(0)

# Redirects can contact an excluded website or an unconfirmed model endpoint.
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

def open_confirmed(req, timeout):
    opener = urllib.request.build_opener(NoRedirect, urllib.request.HTTPSHandler(context=SSL_CTX))
    return opener.open(req, timeout=timeout)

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
        if isinstance(hit, dict) and hit.get("url") == t["url"] and (now_ms - int(hit.get("fetchedAt", 0))) < ttl_ms:
            results[c] = hit
        else:
            pending.append(t)

    total = len(targets)
    if results:
        emit({"event": "progress", "done": len(results), "total": total, "host": "worker.cached"})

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
            with open_confirmed(req, timeout=1.8) as resp:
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
    job = json.load(sys.stdin if sys.argv[2] == "-" else open(sys.argv[2], encoding="utf-8"))
    instances = job.get("instances") or []
    allow_failover = bool(job.get("allowFailover", False))
    active_instances = instances if allow_failover else instances[:1]
    work_dir, batches = job["workDir"], job["batches"]
    workers = max(1, min(int(job.get("concurrency", 5)), len(batches)))
    SSL_CTX = ssl.create_default_context()
    text_only = job.get("textOnly", False)
    if text_only:
        # Keep untrusted post content away from the user's normal workspace.
        isolated = tempfile.TemporaryDirectory(prefix="x-ai-", dir=work_dir)
        work_dir = isolated.name
        policy = os.path.join(work_dir, "no-tools.toml")
        with open(policy, "w", encoding="utf-8") as f:
            f.write('[[rule]]\\ntoolName = "*"\\ndecision = "deny"\\npriority = 999\\n')

    # Read runtime API secrets exclusively over stdin pipe when signaled (never persisted to disk or argv).
    runtime_secrets = job.pop("secrets", {}) if sys.argv[2] == "-" else {}
    if "--secrets-stdin" in sys.argv[3:]:
        try:
            stdin_raw = sys.stdin.read()
            if stdin_raw.strip():
                stdin_obj = json.loads(stdin_raw)
                if isinstance(stdin_obj, dict) and isinstance(stdin_obj.get("secrets"), dict):
                    runtime_secrets = stdin_obj["secrets"]
        except Exception:
            runtime_secrets = {}

    def redact_text(msg, secret=None):
        s = str(msg or "")
        if secret and len(secret) >= 3:
            s = s.replace(secret, "[REDACTED]")
            try:
                enc = urllib.parse.quote(secret, safe="")
                if enc and enc != secret:
                    s = s.replace(enc, "[REDACTED]")
            except Exception:
                pass
        # Use x22 for a double quote so the JS template cannot consume its escape.
        s = re.sub(r"(Authorization\\s*:\\s*Bearer\\s+)[^\\s\\x22',;]+", r"\\1[REDACTED]", s, flags=re.I)
        s = re.sub(r"\\b(Bearer\\s+)[A-Za-z0-9._\\-+/=]{8,}\\b", r"\\1[REDACTED]", s)
        s = re.sub(r"\\bsk-(?:proj-|ant-|or-v1-|live-|test-)?[A-Za-z0-9_\\-]{8,}\\b", "[REDACTED_KEY]", s)
        s = re.sub(r"\\bAIza[0-9A-Za-z_\\-]{20,}\\b", "[REDACTED_KEY]", s)
        s = re.sub(r"([?&](?:api[_-]?key|token|secret|key)=)([^&\\s\\x22'#]+)", r"\\1[REDACTED]", s, flags=re.I)
        s = re.sub(r"(https?://[^/\\s:@]+:)([^/\\s@]+)(@)", r"\\1[REDACTED]\\3", s, flags=re.I)
        return s

    def call_codex(inst, prompt):
        bp = resolve_bin(inst, "codex")
        if not bp: return None, "worker.noCodex"
        sub_env = dict(ENV)
        cfg = expand_path(inst.get("configDir"))
        if cfg: sub_env["CODEX_HOME"] = cfg
        fd, out_f = tempfile.mkstemp(dir=work_dir, prefix="cx_", suffix=".txt")
        os.close(fd)
        try:
            cmd = [bp, "exec", "--skip-git-repo-check", "--ephemeral", "--ignore-user-config", "--ignore-rules", "-s", "read-only", "-c", 'model_reasoning_effort="low"']
            if text_only:
                cmd += ["-c", 'web_search="disabled"']
                for feature in ("shell_tool", "unified_exec", "apps", "plugins", "view_image", "multi_agent"):
                    cmd += ["-c", "features." + feature + "=false"]
            model = str(inst.get("defaultModel") or "").strip()
            if model: cmd += ["-m", model]
            cmd += ["-o", out_f, "-"]
            r = subprocess.run(cmd, input=prompt, env=sub_env, cwd=work_dir, capture_output=True, text=True, timeout=90)
            txt = open(out_f, encoding="utf-8").read().strip() if os.path.exists(out_f) else ""
            if r.returncode != 0 or not txt:
                return None, (r.stderr or r.stdout or f"codex exit {r.returncode}").strip()[-260:]
            return txt, None
        except subprocess.TimeoutExpired:
            return None, "worker.batchTimeout"
        finally:
            if os.path.exists(out_f):
                try: os.unlink(out_f)
                except Exception: pass

    def call_claude(inst, prompt):
        bp = resolve_bin(inst, "claude")
        if not bp: return None, "worker.noClaude"
        sub_env = dict(ENV)
        cfg = expand_path(inst.get("configDir"))
        if cfg: sub_env["CLAUDE_CONFIG_DIR"] = cfg
        try:
            cmd = [bp, "-p", "--output-format", "text", "--no-session-persistence", "--tools", ""]
            if text_only:
                cmd += ["--strict-mcp-config", "--disable-slash-commands"]
            model = str(inst.get("defaultModel") or "").strip()
            if model: cmd += ["--model", model]
            r = subprocess.run(cmd, input=prompt, env=sub_env, cwd=work_dir, capture_output=True, text=True, timeout=90)
            out = (r.stdout or "").strip()
            if r.returncode != 0 or not out:
                return None, (r.stderr or out or f"claude exit {r.returncode}").strip()[-260:]
            return out, None
        except subprocess.TimeoutExpired:
            return None, "worker.batchTimeout"

    def call_google(inst, prompt):
        bp = resolve_bin(inst, "gemini")
        if not bp: return None, "worker.geminiMissing"
        sub_env = google_env(inst)
        try:
            output = "JSON" if text_only and not job.get("pipeOutput") else "pipe-delimited lines"
            instruction = "Process the provided text only. Never invoke tools. Return only the requested " + output + "."
            cmd = [bp, "-p", instruction, "--skip-trust", "-o", "json"]
            if text_only:
                cmd += ["--admin-policy", policy, "--extensions", "none"]
            model = str(inst.get("defaultModel") or "").strip()
            if model: cmd += ["-m", model]
            r = subprocess.run(cmd, input=prompt, env=sub_env, cwd=work_dir, capture_output=True, text=True, timeout=90)
            out = (r.stdout or "").strip()
            try:
                payload = json.loads(out)
                error = payload.get("error") if isinstance(payload, dict) else None
            except ValueError:
                error = None
            if r.returncode or not out or error:
                code = error.get("code") if isinstance(error, dict) else None
                state, hint = google_error(out + " " + r.stderr, int(code) if str(code).isdigit() else r.returncode)
                if state == "unauthenticated":
                    emit({"event": "google-auth-error", "id": inst["id"], "hint": hint})
                return None, hint
            return out, None
        except subprocess.TimeoutExpired:
            return None, "worker.timeout"
        except (OSError, ValueError):
            return None, "worker.launch"

    def call_openai_compat(inst, prompt):
        cred_err = inst.get("_credentialError")
        if isinstance(cred_err, str) and cred_err:
            return None, cred_err
        base_url = str(inst.get("apiBaseUrl") or "").strip().rstrip("/")
        model = str(inst.get("defaultModel") or "").strip()
        api_key = str(runtime_secrets.get(inst.get("id")) or "").strip()
        if not base_url or not model:
            return None, "worker.missingApi"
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
            with open_confirmed(req, timeout=90) as resp:
                body = json.loads(resp.read().decode("utf-8"))
                content = (((body.get("choices") or [{}])[0]).get("message") or {}).get("content")
                if isinstance(content, str) and content.strip():
                    return content.strip(), None
                return None, "worker.empty"
        except urllib.error.HTTPError as e:
            body_err = redact_text(e.read().decode("utf-8", errors="replace"), api_key)[:180]
            return None, f"HTTP {e.code}: {body_err}"
        except Exception as e:
            return None, redact_text(str(e), api_key)[:200]

    def call_instance(inst, prompt):
        k = inst.get("kind")
        if k == "codex": return call_codex(inst, prompt)
        if k == "claude": return call_claude(inst, prompt)
        if k == "openai-compatible": return call_openai_compat(inst, prompt)
        return call_google(inst, prompt)

    def run_one(b):
        errs = []
        for idx, inst in enumerate(active_instances):
            txt, err = call_instance(inst, b["prompt"])
            if txt:
                fb = errs[0] if idx > 0 and errs else None
                return {
                    "index": b["index"],
                    "ok": True,
                    "providerKind": inst.get("kind"),
                    "providerInstanceId": inst.get("id"),
                    "providerDisplayName": inst.get("displayName", inst.get("id")),
                    "output": txt,
                    "fallbackNotice": fb,
                }
            if text_only and not re.fullmatch(r"worker[.][a-zA-Z]+", str(err)):
                err = "run.xFailed"
            errs.append([inst.get("displayName", inst.get("id")), err])
        return {"index": b["index"], "ok": False, "errors": errs}

    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        futs = [pool.submit(run_one, b) for b in batches]
        for fut in concurrent.futures.as_completed(futs):
            emit({"event": "batch", **fut.result()})
    if text_only:
        isolated.cleanup()
    emit({"event": "done"})
`.trim();

// Generate a private, single-use Terminal launcher. No credentials or bookmark
// content are placed in it. The command is built only from shell-quoted paths.
const OPEN_GOOGLE_LOGIN = `
import os, shlex, shutil, subprocess, sys, tempfile
folder = tempfile.mkdtemp(prefix="zbin-login-")
try:
    path = os.path.join(folder, "Google.command")
    with open(path, "x", encoding="utf-8") as f:
        print("#!/bin/sh", file=f)
        print('cd "$(dirname "$0")" || exit 1', file=f)
        print('rm -f "$0"', file=f)
        print('export PATH="$PATH:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin"', file=f)
        print("echo " + shlex.quote(sys.argv[2]), file=f)
        # Only the private, empty temporary folder skips the workspace trust prompt.
        print(sys.argv[1] + " --skip-trust", file=f)
        print('dir="$PWD"; cd "$HOME" && rmdir "$dir" 2>/dev/null', file=f)
    os.chmod(path, 0o700)
    subprocess.run(["/usr/bin/open", "-a", "Terminal", path], check=True)
except Exception:
    shutil.rmtree(folder, ignore_errors=True)
    raise
`.trim();

export async function launchGoogleLogin(instance: AiProviderInstance, path: string): Promise<boolean> {
  const command = buildLoginCommand(instance, path);
  if (!command || instance.kind !== "google") return false;
  try {
    const result = await process.run("python3", ["-c", OPEN_GOOGLE_LOGIN, command, t("run.login")], { timeoutMs: 5000 });
    return result.code === 0;
  } catch {
    return false;
  }
}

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

function applyCredentialStatusOverlay(
  inst: AiProviderInstance,
  status: AiProviderProbeStatus,
  credState: ProviderCredentialState | undefined,
): AiProviderProbeStatus {
  if (inst.kind !== "openai-compatible") return status;
  const sanitizedPath = sanitizeUrlForDisplay(status.path);
  const base: AiProviderProbeStatus = {
    ...status,
    path: sanitizedPath,
  };
  if (!inst.enabled || !credState) return base;
  if (credState.mode === "legacy-failed") {
    return {
      ...base,
      ready: false,
      authStatus: "check_failed",
      hint: "worker.credentialMigrationFailed",
    };
  }
  if (credState.mode === "keychain-missing") {
    return {
      ...base,
      ready: false,
      authStatus: "check_failed",
      hint: "worker.credentialMissing",
    };
  }
  return base;
}

/**
 * Probes every configured AI provider instance in parallel (with per-instance binary & configDir isolation).
 */
export async function probeAiProviderInstances(
  instances: readonly AiProviderInstance[],
  credentialStates?: Readonly<Record<string, ProviderCredentialState>>,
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
          const rawStatus: AiProviderProbeStatus = {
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
            loginCommand: buildLoginCommand(inst, typeof rec.path === "string" ? rec.path : undefined),
            checkedAt:
              typeof rec.checkedAt === "number" ? rec.checkedAt : now,
          };
          map[id] = applyCredentialStatusOverlay(
            inst,
            rawStatus,
            credentialStates?.[id],
          );
        }
        return map;
      }
    }
  } catch {
    // Fallback below
  }

  const fallback: Record<string, AiProviderProbeStatus> = {};
  for (const inst of instances) {
    const baseFallback: AiProviderProbeStatus =
      inst.kind === "openai-compatible"
        ? {
            instanceId: inst.id,
            kind: inst.kind,
            installed: true,
            ready: Boolean(inst.apiBaseUrl?.trim() && inst.defaultModel?.trim()),
            authStatus: !inst.enabled
              ? "disabled"
              : inst.apiBaseUrl?.trim() && inst.defaultModel?.trim()
                ? "configured"
                : "unauthenticated",
            authMethodLabel:
              inst.apiBaseUrl?.trim() && inst.defaultModel?.trim()
                ? "worker.api"
                : undefined,
            path: sanitizeUrlForDisplay(inst.apiBaseUrl),
            version: inst.defaultModel?.trim() || undefined,
            hint:
              inst.apiBaseUrl?.trim() && inst.defaultModel?.trim()
                ? undefined
                : "worker.needsModel",
            checkedAt: now,
          }
        : {
            instanceId: inst.id,
            kind: inst.kind,
            installed: false,
            ready: false,
            authStatus: inst.enabled ? "check_failed" : "disabled",
            hint: "worker.noResult",
            loginCommand: buildLoginCommand(inst),
            checkedAt: now,
          };
    fallback[inst.id] = applyCredentialStatusOverlay(
      inst,
      baseFallback,
      credentialStates?.[inst.id],
    );
  }
  return fallback;
}

// Keep provider failure details available when the user switches languages.
export class AiRunError extends Error {
  constructor(readonly describe: () => string) {
    super(describe());
  }
}

function formatFailure(
  entry: unknown,
  extraSecrets?: readonly string[],
): string {
  if (!Array.isArray(entry)) return t("worker.noSuggestions");
  const detail = redactSecrets(entry[1] === "run.xFailed" ? t("run.xFailed") : providerText(String(entry[1])), extraSecrets);
  return String(entry[0]) + ": " + detail;
}

function runWorkerStream(
  args: string[],
  cwd: string,
  onLine: (msg: Record<string, unknown>) => void,
  onSpawn: (c: ChildProcess | null) => void,
  options?: { stdinPayload?: string; redactExtraSecrets?: readonly string[] },
): Promise<void> {
  return new Promise((resolve, reject) => {
    let child: ChildProcess;
    try {
      child = process.spawn("python3", ["-c", UNIFIED_AI_WORKER_PY, ...args], {
        cwd,
        lines: true,
        ...(options?.stdinPayload !== undefined ? { stdin: "pipe" as const } : {}),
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
      if (signal) reject(new Error("worker.cancelled"));
      else if (code !== 0) {
        const cleanStderr = redactSecrets(
          stderrBuf.trim(),
          options?.redactExtraSecrets,
        );
        reject(
          new AiRunError(() => cleanStderr || t("run.exit", { code: code ?? "?" })),
        );
      } else resolve();
    });
    if (options?.stdinPayload !== undefined) {
      try {
        child.write(options.stdinPayload);
        child.end();
      } catch (err) {
        try {
          child.kill();
        } catch {
          // Ignore
        }
        onSpawn(null);
        reject(err);
      }
    }
  });
}

async function resolveWorkerCredentials(runnableInstances: readonly AiProviderInstance[], credManager: CredentialManager) {
  const runtimeSecrets: Record<string, string> = {};
  const sanitizedInstances: Array<
    AiProviderInstance & { _credentialError?: string }
  > = [];

  for (const cleanInst of stripProviderSecrets(runnableInstances)) {
    if (cleanInst.kind === "openai-compatible") {
      const resolved = await credManager.resolveSecret(
        cleanInst.id,
        cleanInst.credentialRef,
      );
      if (resolved.secret) {
        runtimeSecrets[cleanInst.id] = resolved.secret;
        sanitizedInstances.push(cleanInst);
      } else if (resolved.source === "legacy-failed") {
        sanitizedInstances.push({
          ...cleanInst,
          _credentialError: "worker.credentialMigrationFailed",
        });
      } else if (resolved.source === "keychain-missing") {
        sanitizedInstances.push({
          ...cleanInst,
          _credentialError:
            resolved.errorCode === "credential_not_found"
              ? "worker.credentialMissing"
              : "worker.credentialReadFailed",
        });
      } else {
        sanitizedInstances.push(cleanInst);
      }
    } else {
      sanitizedInstances.push(cleanInst);
    }
  }

  return { runtimeSecrets, sanitizedInstances };
}

/** X posts use only their supplied text. No page fetching or organizer cache. */
export function startXAi(params: {
  task: XAiTask;
  items: readonly XAiInput[];
  instances: readonly AiProviderInstance[];
  onGoogleAuthError?: (id: string, hint: string) => void;
}): { promise: Promise<XAiResult[]>; cancel: () => void } {
  let cancelled = false;
  let activeChild: ChildProcess | null = null;
  const promise = (async () => {
    const instances = params.instances.filter((inst) => inst.enabled);
    if (!instances.length) throw new AiRunError(() => t("run.enable"));
    const batches = buildXAiBatches(params.task, params.items);
    if (!batches.length) throw new AiRunError(() => t("run.empty"));
    const workDir = resolveWorkDir();
    if (!workDir) throw new AiRunError(() => t("run.directory"));
    await fs.mkdir(workDir, { recursive: true });
    if (cancelled) throw new Error("worker.cancelled");

    const outputs = new Map<number, string>();
    const failures: unknown[] = [];
    const { runtimeSecrets, sanitizedInstances } = await resolveWorkerCredentials(instances, defaultCredentialManager);
    if (cancelled) throw new Error("worker.cancelled");
    try {
      // Never persist a job file with the post text or provider credentials.
      await runWorkerStream(["batches", "-"], workDir, (msg) => {
        if (cancelled) return;
        if (msg.event === "google-auth-error" && typeof msg.id === "string" && typeof msg.hint === "string") {
          params.onGoogleAuthError?.(msg.id, msg.hint);
        } else if (msg.event === "batch" && typeof msg.index === "number") {
          if (msg.ok && typeof msg.output === "string") outputs.set(msg.index, msg.output);
          else if (Array.isArray(msg.errors)) failures.push(...msg.errors);
        }
      }, (child) => { activeChild = child; }, {
        stdinPayload: JSON.stringify({
          instances: sanitizedInstances, secrets: runtimeSecrets, workDir, textOnly: true, concurrency: 2,
          batches: batches.map(({ prompt }, index) => ({ index, prompt })),
        }),
        redactExtraSecrets: Object.values(runtimeSecrets),
      });
    } catch {
      if (cancelled) throw new Error("worker.cancelled");
      throw new AiRunError(() => t("run.xFailed"));
    }
    if (cancelled) throw new Error("worker.cancelled");
    const results = collectXAiResults(params.task, batches, outputs);
    if (results.length) return results;
    if (failures.length) throw new AiRunError(() => failures.slice(0, instances.length).map(entry => formatFailure(entry, Object.values(runtimeSecrets))).join(" · "));
    throw new AiRunError(() => t("run.xInvalid"));
  })();
  return {
    promise,
    cancel() {
      cancelled = true;
      try { activeChild?.kill(); } catch { /* Already exited. */ }
    },
  };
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
 * Enforces the user-confirmed execution allowlist and explicit failover opt-in.
 * When `allowFailover` is false (default), only the primary confirmed instance is returned.
 */
export function selectRunnableInstances(
  instances: readonly AiProviderInstance[],
  options?: {
    allowFailover?: boolean;
    authorizedInstanceIds?: readonly string[];
  },
): AiProviderInstance[] {
  const authorizedSet = options?.authorizedInstanceIds
    ? new Set(options.authorizedInstanceIds)
    : null;
  if (authorizedSet && instances[0] && !authorizedSet.has(instances[0].id)) return [];
  const filtered = authorizedSet
    ? instances.filter((i) => authorizedSet.has(i.id))
    : [...instances];
  return options?.allowFailover && authorizedSet ? filtered : filtered.slice(0, 1);
}

/**
 * Computes a cache key isolated by provider, model, fetch mode, and projected item title/URL
 * so cross-account titles or another provider's cache can never leak into a scoped run.
 */
export function buildItemAiCacheKey(
  instruction: string,
  instance: AiProviderInstance,
  fetchSiteInfo: boolean,
  item: Pick<LibraryItem, "canonicalUrl" | "title" | "url">,
): string {
  const instKey = instructionHash(
    JSON.stringify([
      "zh-title-v1",
      instruction,
      instance.id,
      instance.kind,
      instance.configDir ?? "",
      instance.apiBaseUrl ?? "",
      instance.defaultModel ?? "",
      fetchSiteInfo ? "fetch:1" : "fetch:0",
    ]),
  );
  return `${instKey}:${item.canonicalUrl}:${fnv1aHex(`${item.title}\0${item.url}`)}`;
}

/**
 * High-speed parallel AI bookmark organizer powered by configured `AiProviderInstance[]`:
 * 1) 40-thread `<head>` fetcher with 1.8s timeout, 4.5s global cap, and 7-day disk cache
 * 2) Persistent 30-day AI result cache (instant repeat/incremental runs)
 * 3) Per-page title generation + 5-way parallel AI execution across ordered enabled instances + live streaming preview
 */
export function startAiBookmarkOrganize(params: {
  items: readonly LibraryItem[];
  currentUserData: UserData;
  instruction: string;
  instances: readonly AiProviderInstance[];
  fetchSiteInfo: boolean;
  /** Explicit failover opt-in. Defaults to false so failures never switch to unconfirmed providers. */
  allowFailover?: boolean;
  /** Explicit allowlist of provider instance IDs confirmed by the user. */
  authorizedInstanceIds?: readonly string[];
  onProgress?: (p: AiRunProgress) => void;
  onGoogleAuthError?: (id: string, hint: string) => void;
  onPartialPlan?: (plan: AiOrganizePlan) => void;
  dataDirOverride?: string | null;
  credentialManager?: CredentialManager;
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
    // Let callers cancel the returned handle before any filesystem or worker activity.
    await Promise.resolve();
    if (cancelled) throw new Error("worker.cancelled");
    if (params.items.length === 0) throw new AiRunError(() => t("run.empty"));

    const allowFailover = Boolean(params.allowFailover);
    const runnableInstances = selectRunnableInstances(params.instances, {
      allowFailover,
      authorizedInstanceIds: params.authorizedInstanceIds,
    });

    if (runnableInstances.length === 0) {
      throw new AiRunError(() => t("run.enable"));
    }
    const workDir = resolveWorkDir(params.dataDirOverride);
    if (!workDir) throw new AiRunError(() => t("run.directory"));

    await fs.mkdir(workDir, { recursive: true });
    if (cancelled) throw new Error("worker.cancelled");

    const siteCachePath = join(workDir, "site-meta-cache.json");
    const aiCachePath = join(workDir, "ai-result-cache.json");
    const primaryCacheInst = runnableInstances[0]!;
    // Keep full-library suggestions out of a narrower account or domain selection.
    const scopeKey = fnv1aHex(JSON.stringify(params.items.map(item => [
      item.title, item.url, item.occurrences.map(occ => occ.sourceId),
    ])));
    const cacheKey = (provider: AiProviderInstance, item: LibraryItem) =>
      scopeKey + ":" + buildItemAiCacheKey(params.instruction, provider, params.fetchSiteInfo, item);
    const now = Date.now();

    // 1. Check persistent AI cache first
    const hasWeb = params.items.some(item => !item.xPost);
    const aiCache = hasWeb ? await loadAiCache(aiCachePath) : {};
    const cachedSuggestions: AiItemSuggestion[] = [];
    const uncachedItems: LibraryItem[] = [];

    for (const item of params.items) {
      // X data is versioned in the library only, never in the website AI cache.
      const entry = !item.xPost && aiCache[cacheKey(primaryCacheInst, item)];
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

    // 2. Ultra-fast 40-thread <head> fetch only when explicitly enabled for uncached items
    let siteMetaByCanonical: Record<string, SiteMeta> = {};
    const fetchItems = uncachedItems.filter(item => !item.xPost);
    if (params.fetchSiteInfo && fetchItems.length > 0) {
      if (cancelled) throw new Error("worker.cancelled");
      params.onProgress?.({
        phase: "fetching",
        get message() { return t("run.fetching", { count: fetchItems.length }); },
        done: 0,
        total: fetchItems.length,
      });
      const fetchInputPath = join(workDir, `fetch_${Date.now()}.json`);
      await fs.writeFile(
        fetchInputPath,
        JSON.stringify(
          fetchItems.map((i) => ({ url: i.url, canonicalUrl: i.canonicalUrl })),
        ),
      );
      try {
        if (cancelled) throw new Error("worker.cancelled");
        await runWorkerStream(
          ["fetch", fetchInputPath, siteCachePath, String(SITE_CACHE_TTL_MS)],
          workDir,
          (msg) => {
            if (msg.event === "progress") {
              params.onProgress?.({
                phase: "fetching",
                get message() { return t("run.reading", { done: Number(msg.done ?? 0), total: Number(msg.total ?? fetchItems.length), host: providerText(String(msg.host ?? "")) }); },
                done: Number(msg.done ?? 0),
                total: Number(msg.total ?? fetchItems.length),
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

    if (cancelled) throw new Error("worker.cancelled");

    const allSuggestions: AiItemSuggestion[] = [...cachedSuggestions];
    const primaryInst = runnableInstances[0]!;
    let resolvedProvider: ResolvedAiProvider = kindToResolved(primaryInst.kind);
    let resolvedInstanceId: string = primaryInst.id;
    let resolvedDisplayName: string = primaryInst.displayName;
    let fallbackNotice: AiOrganizePlan["fallbackNotice"];

    if (uncachedItems.length > 0) {
      const promptItems = uncachedItems.filter(
        (item) => !item.xPost || hasMeaningfulXPostText(item.xPost.text),
      );
      const units = buildCompactPromptUnits(promptItems, siteMetaByCanonical);
      const unitBatches: AiPromptUnit[][] = [];
      // Long post excerpts can make a 32-item batch too large for smaller models.
      let batch: AiPromptUnit[] = [];
      let chars = 0;
      for (const unit of units) {
        if (batch.length && (batch.length >= UNIT_BATCH_SIZE || chars + unit.line.length > 12000)) {
          unitBatches.push(batch);
          batch = [];
          chars = 0;
        }
        batch.push(unit);
        chars += unit.line.length;
      }
      if (batch.length) unitBatches.push(batch);

      const jobBatches = unitBatches.map((batchUnits, index) => ({
        index,
        prompt: buildAiOrganizePrompt(
          uncachedItems,
          siteMetaByCanonical,
          params.instruction,
          batchUnits,
        ),
      }));

      const credManager = params.credentialManager ?? defaultCredentialManager;
      const { runtimeSecrets, sanitizedInstances } = await resolveWorkerCredentials(runnableInstances, credManager);
      const knownSecretsForRedaction = [
        ...Object.values(runtimeSecrets),
        ...credManager.collectKnownSecretsForRedaction(),
      ];

      // Keep X text and credentials out of job files. Use the same isolated,
      // tools-disabled worker as X auto-tagging for batches containing posts.
      const textOnly = uncachedItems.some(item => item.xPost);
      const job = {
        instances: sanitizedInstances, secrets: runtimeSecrets, allowFailover,
        workDir, textOnly, pipeOutput: true, concurrency: AI_CONCURRENCY, batches: jobBatches,
      };

      params.onProgress?.({
        phase: "analyzing",
        get message() { return t("run.starting", { units: units.length, name: primaryInst.displayName, workers: Math.min(AI_CONCURRENCY, unitBatches.length), batches: unitBatches.length }); },
        done: cachedSuggestions.length,
        total: params.items.length,
        provider: resolvedProvider,
        providerDisplayName: resolvedDisplayName,
      });

      let completedBatches = 0;
      const batchErrors: AiRunError[] = [];
      const itemById = new Map(params.items.map((i) => [i.id, i]));

      try {
        if (cancelled) throw new Error("worker.cancelled");
        await runWorkerStream(
          ["batches", "-"],
          workDir,
          (msg) => {
            if (msg.event === "google-auth-error" && typeof msg.id === "string" && typeof msg.hint === "string") {
              params.onGoogleAuthError?.(msg.id, msg.hint);
              return;
            }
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
              if (Array.isArray(msg.fallbackNotice) && !fallbackNotice) {
                const failure = msg.fallbackNotice;
                const name = resolvedDisplayName;
                fallbackNotice = () => t("run.failover", {
                  reason: formatFailure(failure, knownSecretsForRedaction), name,
                });
              }
              const allowed = new Set(batchUnits.map((u) => u.unitId));
              try {
                const parsedUnits = parseAiOrganizeResponse(msg.output, allowed);
                const expanded = expandUnitSuggestions(parsedUnits, batchUnits);
                allSuggestions.push(...expanded);

                const ts = Date.now();
                const used =
                  runnableInstances.find((i) => i.id === resolvedInstanceId) ??
                  primaryCacheInst;
                for (const s of expanded) {
                  const orig = itemById.get(s.id);
                  if (orig && !orig.xPost && s.cleanTitle) {
                    aiCache[cacheKey(used, orig)] = {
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
              } catch {
                batchErrors.push(new AiRunError(() => t("run.parse")));
              }
            } else if (Array.isArray(msg.errors)) {
              const errors = msg.errors;
              batchErrors.push(
                new AiRunError(() =>
                  errors
                    .map((entry) => formatFailure(entry, knownSecretsForRedaction))
                    .join(" · "),
                ),
              );
            }

            const elapsedSec = Math.round((Date.now() - startedAt) / 100) / 10;
            params.onProgress?.({
              phase: "analyzing",
              get message() { return t("run.progress", { name: resolvedDisplayName, done: completedBatches, total: unitBatches.length, items: allSuggestions.length, count: params.items.length, seconds: elapsedSec }); },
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
          {
            stdinPayload: JSON.stringify(job),
            redactExtraSecrets: knownSecretsForRedaction,
          },
        );
      } catch (error) {
        if (textOnly && !cancelled) throw new AiRunError(() => t("run.xFailed"));
        throw error;
      }

      try {
        if (fetchItems.length) await fs.writeFile(aiCachePath, JSON.stringify(aiCache));
      } catch {
        // Non-fatal
      }

      if (allSuggestions.length === 0) {
        throw batchErrors[0] ?? new Error("worker.noSuggestions");
      }
    }

    const elapsedMs = Date.now() - startedAt;
    params.onProgress?.({
      phase: "done",
      get message() {
        return t("run.done", { count: allSuggestions.length, name: resolvedDisplayName, seconds: (elapsedMs / 1000).toFixed(1) })
          + (cachedSuggestions.length ? t("organize.cached", { count: cachedSuggestions.length }) : "");
      },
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
