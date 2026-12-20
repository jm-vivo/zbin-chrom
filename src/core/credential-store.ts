import process from "process";
import type { ChildProcess } from "process";

export const CREDENTIAL_SERVICE = "dev.zbin.chrom.ai-provider";

const CREDENTIAL_REF_PATTERN =
  /^ai-provider:[a-zA-Z0-9._-]+(?::[a-zA-Z0-9_-]+)?$/;

export type CredentialBackendKind =
  | "macos-keychain"
  | "windows-credential-manager"
  | "linux-secret-service"
  | "memory-only"
  | "unavailable";

export type CredentialStorageMode =
  | "none"
  | "keychain"
  | "keychain-missing"
  | "session"
  | "legacy-failed";

export interface CredentialAvailability {
  available: boolean;
  backend: CredentialBackendKind;
  reason?: string;
}

export interface CredentialWriteResult {
  ok: boolean;
  backend: CredentialBackendKind;
  errorCode?: string;
  message?: string;
}

export interface CredentialReadResult {
  ok: boolean;
  found: boolean;
  value: string | null;
  errorCode?: string;
  message?: string;
}

export interface CredentialHasResult {
  ok: boolean;
  exists: boolean;
  errorCode?: string;
}

export interface CredentialDeleteResult {
  ok: boolean;
  deleted: boolean;
  errorCode?: string;
  message?: string;
}

export interface CredentialStoreBackend {
  checkAvailability(): Promise<CredentialAvailability>;
  set(
    ref: string,
    secret: string,
    options?: { nonInteractive?: boolean },
  ): Promise<CredentialWriteResult>;
  get(
    ref: string,
    options?: { nonInteractive?: boolean },
  ): Promise<CredentialReadResult>;
  has(ref: string): Promise<CredentialHasResult>;
  delete(ref: string): Promise<CredentialDeleteResult>;
}

export interface ProviderCredentialState {
  mode: CredentialStorageMode;
  hasSecret: boolean;
  backend: CredentialBackendKind;
  credentialRef?: string;
  migrationError?: string;
}

export interface SaveCredentialResult {
  ok: boolean;
  mode: CredentialStorageMode;
  backend: CredentialBackendKind;
  credentialRef?: string;
  errorCode?: string;
  canUseSessionFallback?: boolean;
}

export interface DeleteCredentialResult {
  ok: boolean;
  keychainDeleted: boolean;
  keychainError?: string;
}

export interface MigrateCredentialResult {
  ok: boolean;
  credentialRef?: string;
  errorCode?: string;
}

export interface ResolvedSecretResult {
  secret: string | null;
  source: CredentialStorageMode;
  errorCode?: string;
}

/**
 * Validates that a persisted credential reference matches our safe opaque format
 * (never an actual plaintext secret or arbitrary path/control characters).
 */
export function isValidCredentialRef(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 160 &&
    CREDENTIAL_REF_PATTERN.test(value)
  );
}

let refSeq = 0;

/**
 * Generates an opaque, non-secret reference key for a provider instance.
 * Includes a unique suffix so deleting and recreating a provider never silently inherits an old key.
 */
export function createCredentialRef(
  instanceId: string,
  suffix?: string,
): string {
  const safeId =
    instanceId
      .trim()
      .replace(/[^a-zA-Z0-9._-]/g, "_")
      .slice(0, 48) || "provider";
  refSeq = (refSeq + 1) % 1_000_000;
  const rawToken =
    suffix?.trim() ||
    `${Date.now().toString(36)}_${refSeq.toString(36)}_${Math.random()
      .toString(36)
      .slice(2, 8)}`;
  const safeToken = rawToken.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) || "1";
  return `ai-provider:${safeId}:${safeToken}`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Redacts explicit known secrets and common API key / Bearer token patterns
 * from logs, diagnostic snapshots, error messages, and exported text.
 */
export function redactSecrets(
  text: string,
  extraSecrets?: readonly (string | null | undefined)[],
): string {
  if (!text) return text;
  let out = text;

  if (extraSecrets && extraSecrets.length > 0) {
    const uniq = Array.from(
      new Set(
        extraSecrets
          .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
          .flatMap((s) => {
            const trimmed = s.trim();
            const variants = [trimmed];
            try {
              const encoded = encodeURIComponent(trimmed);
              if (encoded && encoded !== trimmed) variants.push(encoded);
            } catch {
              // Ignore malformed surrogate sequences
            }
            try {
              const jsonEscaped = JSON.stringify(trimmed).slice(1, -1);
              if (jsonEscaped && jsonEscaped !== trimmed) {
                variants.push(jsonEscaped);
              }
            } catch {
              // Ignore
            }
            return variants;
          }),
      ),
    ).sort((a, b) => b.length - a.length);

    for (const secret of uniq) {
      if (secret.length < 3) continue;
      out = out.replace(new RegExp(escapeRegExp(secret), "g"), "[REDACTED]");
    }
  }

  // Authorization and API key headers / Bearer tokens
  out = out.replace(
    /(Authorization\s*:\s*Bearer\s+)[^\s"',;]+/gi,
    "$1[REDACTED]",
  );
  out = out.replace(
    /((?:x-api-key|api-key)\s*:\s*)[^\s"',;]+/gi,
    "$1[REDACTED]",
  );
  out = out.replace(
    /\b(Bearer\s+)[A-Za-z0-9._\-+/=]{8,}\b/g,
    "$1[REDACTED]",
  );

  // Common provider API key formats (OpenAI/DeepSeek/OpenRouter/Anthropic/Google/etc.)
  out = out.replace(/\bsk-(?:proj-|ant-|or-v1-|live-|test-)?[A-Za-z0-9_\-]{8,}\b/g, "[REDACTED_KEY]");
  out = out.replace(/\bAIza[0-9A-Za-z_\-]{20,}\b/g, "[REDACTED_KEY]");

  // JSON key-value fields carrying secrets
  out = out.replace(
    /("(?:apiKey|api_key|x-api-key|authorization|access_token|refresh_token|secret|token)"\s*:\s*")([^"]*)(")/gi,
    '$1[REDACTED]$3',
  );

  // URL query parameters & userinfo credentials
  out = out.replace(
    /([?&](?:api[_-]?key|token|secret|key)=)([^&\s"'#]+)/gi,
    "$1[REDACTED]",
  );
  out = out.replace(
    /(https?:\/\/[^/\s:@]+:)([^/\s@]+)(@)/gi,
    "$1[REDACTED]$3",
  );

  return out;
}

/**
 * Strips credentials (userinfo and secret query parameters) from an API endpoint URL
 * before displaying it in status panels or writing it into diagnostic output.
 */
export function sanitizeUrlForDisplay(raw: string | undefined | null): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  return redactSecrets(trimmed);
}

/**
 * Cross-platform OS credential store bridge executed via Python 3 over stdin/stdout pipes.
 * Secrets are ALWAYS transmitted via stdin JSON and NEVER passed in CLI argv or temporary files.
 * - macOS: Security.framework via ctypes (default login keychain; optional isolated keychainPath for tests)
 * - Windows: advapi32.dll Credential Manager via ctypes (CredWriteW / CredReadW / CredDeleteW)
 * - Linux: secret-tool (libsecret / Secret Service API) over stdin when DBus session is active
 */
export const CREDENTIAL_BRIDGE_PY = `
import ctypes, json, os, platform, shutil, subprocess, sys

ERR_SEC_ITEM_NOT_FOUND = -25300
ERR_SEC_AUTH_FAILED = -25293
ERR_SEC_INTERACTION_NOT_ALLOWED = -25308
ERR_SEC_USER_CANCELED = -128
ERR_SEC_NO_DEFAULT_KEYCHAIN = -25307

def respond(obj):
    print(json.dumps(obj, ensure_ascii=False), flush=True)
    sys.exit(0)

def safe_err_code(prefix, rc):
    return f"{prefix}_{rc}"

try:
    raw = sys.stdin.read()
    req = json.loads(raw) if raw.strip() else {}
except Exception:
    respond({"ok": False, "available": False, "backend": "unavailable", "errorCode": "invalid_request"})

action = str(req.get("action") or "")
service = str(req.get("service") or "dev.zbin.chrom.ai-provider")
account = str(req.get("account") or "")
secret = req.get("secret")
non_interactive = bool(req.get("nonInteractive", False))
keychain_path = req.get("keychainPath")

SYSTEM = platform.system()

if SYSTEM == "Darwin":
    try:
        sec = ctypes.cdll.LoadLibrary("/System/Library/Frameworks/Security.framework/Security")
        cf = ctypes.cdll.LoadLibrary("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
    except Exception:
        respond({"ok": False, "available": False, "backend": "unavailable", "errorCode": "framework_unavailable"})

    cf.CFRelease.argtypes = [ctypes.c_void_p]
    cf.CFRelease.restype = None

    sec.SecKeychainCopyDefault.argtypes = [ctypes.POINTER(ctypes.c_void_p)]
    sec.SecKeychainCopyDefault.restype = ctypes.c_int32

    sec.SecKeychainOpen.argtypes = [ctypes.c_char_p, ctypes.POINTER(ctypes.c_void_p)]
    sec.SecKeychainOpen.restype = ctypes.c_int32

    sec.SecKeychainGetStatus.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_uint32)]
    sec.SecKeychainGetStatus.restype = ctypes.c_int32

    sec.SecKeychainSetUserInteractionAllowed.argtypes = [ctypes.c_bool]
    sec.SecKeychainSetUserInteractionAllowed.restype = ctypes.c_int32

    sec.SecKeychainAddGenericPassword.argtypes = [
        ctypes.c_void_p, ctypes.c_uint32, ctypes.c_char_p,
        ctypes.c_uint32, ctypes.c_char_p,
        ctypes.c_uint32, ctypes.c_char_p,
        ctypes.POINTER(ctypes.c_void_p),
    ]
    sec.SecKeychainAddGenericPassword.restype = ctypes.c_int32

    sec.SecKeychainFindGenericPassword.argtypes = [
        ctypes.c_void_p, ctypes.c_uint32, ctypes.c_char_p,
        ctypes.c_uint32, ctypes.c_char_p,
        ctypes.POINTER(ctypes.c_uint32), ctypes.POINTER(ctypes.c_void_p),
        ctypes.POINTER(ctypes.c_void_p),
    ]
    sec.SecKeychainFindGenericPassword.restype = ctypes.c_int32

    sec.SecKeychainItemModifyAttributesAndData.argtypes = [
        ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint32, ctypes.c_char_p
    ]
    sec.SecKeychainItemModifyAttributesAndData.restype = ctypes.c_int32

    sec.SecKeychainItemDelete.argtypes = [ctypes.c_void_p]
    sec.SecKeychainItemDelete.restype = ctypes.c_int32

    sec.SecKeychainItemFreeContent.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
    sec.SecKeychainItemFreeContent.restype = ctypes.c_int32

    def open_keychain():
        kc = ctypes.c_void_p()
        if keychain_path:
            rc = sec.SecKeychainOpen(str(keychain_path).encode("utf-8"), ctypes.byref(kc))
            if rc != 0:
                return None, rc
            return kc, 0
        rc = sec.SecKeychainCopyDefault(ctypes.byref(kc))
        if rc != 0:
            return None, rc
        return kc, 0

    def release_kc(kc):
        if kc and kc.value:
            cf.CFRelease(kc)

    if action == "check":
        sec.SecKeychainSetUserInteractionAllowed(False)
        kc, rc = open_keychain()
        if rc != 0 or not kc:
            respond({"ok": True, "available": False, "backend": "macos-keychain", "reason": safe_err_code("osstatus", rc)})
        try:
            st = ctypes.c_uint32()
            rc2 = sec.SecKeychainGetStatus(kc, ctypes.byref(st))
            if rc2 != 0:
                respond({"ok": True, "available": False, "backend": "macos-keychain", "reason": safe_err_code("osstatus", rc2)})
            unlocked = bool(st.value & 0x1)
            readable = bool(st.value & 0x2)
            writable = bool(st.value & 0x4)
            if unlocked and readable and writable:
                respond({"ok": True, "available": True, "backend": "macos-keychain"})
            reason = "keychain_locked" if not unlocked else "keychain_permission_denied"
            respond({"ok": True, "available": False, "backend": "macos-keychain", "reason": reason})
        finally:
            release_kc(kc)

    svc_b = service.encode("utf-8")
    acc_b = account.encode("utf-8")
    if not acc_b:
        respond({"ok": False, "backend": "macos-keychain", "errorCode": "empty_account"})

    if non_interactive or action == "has":
        sec.SecKeychainSetUserInteractionAllowed(False)

    kc_handle = None
    if keychain_path:
        kc_handle, rc_open = open_keychain()
        if rc_open != 0:
            respond({"ok": False, "backend": "macos-keychain", "errorCode": safe_err_code("osstatus", rc_open)})

    try:
        kc_arg = kc_handle if kc_handle else None

        if action == "has":
            item = ctypes.c_void_p()
            rc = sec.SecKeychainFindGenericPassword(
                kc_arg, len(svc_b), svc_b, len(acc_b), acc_b,
                None, None, ctypes.byref(item),
            )
            if rc == 0:
                if item.value:
                    cf.CFRelease(item)
                respond({"ok": True, "exists": True})
            if rc == ERR_SEC_ITEM_NOT_FOUND:
                respond({"ok": True, "exists": False})
            respond({"ok": False, "exists": False, "errorCode": safe_err_code("osstatus", rc)})

        if action == "get":
            plen = ctypes.c_uint32()
            pdata = ctypes.c_void_p()
            rc = sec.SecKeychainFindGenericPassword(
                kc_arg, len(svc_b), svc_b, len(acc_b), acc_b,
                ctypes.byref(plen), ctypes.byref(pdata), None,
            )
            if rc == 0:
                try:
                    val = ctypes.string_at(pdata.value, plen.value).decode("utf-8")
                finally:
                    sec.SecKeychainItemFreeContent(None, pdata)
                respond({"ok": True, "found": True, "value": val})
            if rc == ERR_SEC_ITEM_NOT_FOUND:
                respond({"ok": True, "found": False, "value": None})
            respond({"ok": False, "found": False, "value": None, "errorCode": safe_err_code("osstatus", rc)})

        if action == "set":
            if not isinstance(secret, str) or not secret:
                respond({"ok": False, "backend": "macos-keychain", "errorCode": "empty_secret"})
            data_b = secret.encode("utf-8")
            item = ctypes.c_void_p()
            rc_find = sec.SecKeychainFindGenericPassword(
                kc_arg, len(svc_b), svc_b, len(acc_b), acc_b,
                None, None, ctypes.byref(item),
            )
            if rc_find == 0:
                rc_write = sec.SecKeychainItemModifyAttributesAndData(item, None, len(data_b), data_b)
                if item.value:
                    cf.CFRelease(item)
            elif rc_find == ERR_SEC_ITEM_NOT_FOUND:
                rc_write = sec.SecKeychainAddGenericPassword(
                    kc_arg, len(svc_b), svc_b, len(acc_b), acc_b, len(data_b), data_b, None
                )
            else:
                respond({"ok": False, "backend": "macos-keychain", "errorCode": safe_err_code("osstatus", rc_find)})

            if rc_write != 0:
                respond({"ok": False, "backend": "macos-keychain", "errorCode": safe_err_code("osstatus", rc_write)})

            # Verify read-back matches written value before declaring success
            plen = ctypes.c_uint32()
            pdata = ctypes.c_void_p()
            rc_verify = sec.SecKeychainFindGenericPassword(
                kc_arg, len(svc_b), svc_b, len(acc_b), acc_b,
                ctypes.byref(plen), ctypes.byref(pdata), None,
            )
            if rc_verify != 0:
                respond({"ok": False, "backend": "macos-keychain", "errorCode": safe_err_code("verify_osstatus", rc_verify)})
            try:
                verified = ctypes.string_at(pdata.value, plen.value) == data_b
            finally:
                sec.SecKeychainItemFreeContent(None, pdata)
            if not verified:
                respond({"ok": False, "backend": "macos-keychain", "errorCode": "verify_mismatch"})
            respond({"ok": True, "backend": "macos-keychain"})

        if action == "delete":
            deleted = False
            for _ in range(16):
                item = ctypes.c_void_p()
                rc = sec.SecKeychainFindGenericPassword(
                    kc_arg, len(svc_b), svc_b, len(acc_b), acc_b,
                    None, None, ctypes.byref(item),
                )
                if rc == ERR_SEC_ITEM_NOT_FOUND:
                    respond({"ok": True, "deleted": deleted})
                if rc != 0:
                    respond({"ok": False, "deleted": deleted, "errorCode": safe_err_code("osstatus", rc)})
                rc_del = sec.SecKeychainItemDelete(item)
                if item.value:
                    cf.CFRelease(item)
                if rc_del != 0:
                    respond({"ok": False, "deleted": deleted, "errorCode": safe_err_code("osstatus", rc_del)})
                deleted = True
            respond({"ok": True, "deleted": deleted})

        respond({"ok": False, "backend": "macos-keychain", "errorCode": "unknown_action"})
    finally:
        release_kc(kc_handle)

if SYSTEM == "Windows":
    try:
        import ctypes.wintypes as wt
        advapi32 = ctypes.windll.advapi32
    except Exception:
        respond({"ok": False, "available": False, "backend": "unavailable", "errorCode": "win32_unavailable"})

    CRED_TYPE_GENERIC = 1
    CRED_PERSIST_LOCAL_MACHINE = 2
    ERROR_NOT_FOUND = 1168

    class CREDENTIALW(ctypes.Structure):
        _fields_ = [
            ("Flags", wt.DWORD),
            ("Type", wt.DWORD),
            ("TargetName", wt.LPWSTR),
            ("Comment", wt.LPWSTR),
            ("LastWritten", wt.FILETIME),
            ("CredentialBlobSize", wt.DWORD),
            ("CredentialBlob", ctypes.POINTER(ctypes.c_byte)),
            ("Persist", wt.DWORD),
            ("AttributeCount", wt.DWORD),
            ("Attributes", ctypes.c_void_p),
            ("TargetAlias", wt.LPWSTR),
            ("UserName", wt.LPWSTR),
        ]

    advapi32.CredWriteW.argtypes = [ctypes.POINTER(CREDENTIALW), wt.DWORD]
    advapi32.CredWriteW.restype = wt.BOOL
    advapi32.CredReadW.argtypes = [wt.LPCWSTR, wt.DWORD, wt.DWORD, ctypes.POINTER(ctypes.POINTER(CREDENTIALW))]
    advapi32.CredReadW.restype = wt.BOOL
    advapi32.CredDeleteW.argtypes = [wt.LPCWSTR, wt.DWORD, wt.DWORD]
    advapi32.CredDeleteW.restype = wt.BOOL
    advapi32.CredFree.argtypes = [ctypes.c_void_p]
    advapi32.CredFree.restype = None

    if action == "check":
        respond({"ok": True, "available": True, "backend": "windows-credential-manager"})

    if not account:
        respond({"ok": False, "backend": "windows-credential-manager", "errorCode": "empty_account"})
    target = f"{service}/{account}"

    if action in ("has", "get"):
        pcred = ctypes.POINTER(CREDENTIALW)()
        if advapi32.CredReadW(target, CRED_TYPE_GENERIC, 0, ctypes.byref(pcred)):
            try:
                if action == "has":
                    respond({"ok": True, "exists": True})
                size = pcred.contents.CredentialBlobSize
                blob = ctypes.string_at(pcred.contents.CredentialBlob, size).decode("utf-8")
                respond({"ok": True, "found": True, "value": blob})
            finally:
                advapi32.CredFree(pcred)
        err = ctypes.GetLastError()
        if err == ERROR_NOT_FOUND:
            if action == "has":
                respond({"ok": True, "exists": False})
            respond({"ok": True, "found": False, "value": None})
        if action == "has":
            respond({"ok": False, "exists": False, "errorCode": safe_err_code("win32", err)})
        respond({"ok": False, "found": False, "value": None, "errorCode": safe_err_code("win32", err)})

    if action == "set":
        if not isinstance(secret, str) or not secret:
            respond({"ok": False, "backend": "windows-credential-manager", "errorCode": "empty_secret"})
        data_b = secret.encode("utf-8")
        buf = (ctypes.c_byte * len(data_b)).from_buffer_copy(data_b)
        cred = CREDENTIALW()
        cred.Type = CRED_TYPE_GENERIC
        cred.TargetName = target
        cred.UserName = account
        cred.CredentialBlobSize = len(data_b)
        cred.CredentialBlob = buf
        cred.Persist = CRED_PERSIST_LOCAL_MACHINE
        if not advapi32.CredWriteW(ctypes.byref(cred), 0):
            respond({"ok": False, "backend": "windows-credential-manager", "errorCode": safe_err_code("win32", ctypes.GetLastError())})
        pcred = ctypes.POINTER(CREDENTIALW)()
        if not advapi32.CredReadW(target, CRED_TYPE_GENERIC, 0, ctypes.byref(pcred)):
            respond({"ok": False, "backend": "windows-credential-manager", "errorCode": safe_err_code("verify_win32", ctypes.GetLastError())})
        try:
            verified = ctypes.string_at(pcred.contents.CredentialBlob, pcred.contents.CredentialBlobSize) == data_b
        finally:
            advapi32.CredFree(pcred)
        if not verified:
            respond({"ok": False, "backend": "windows-credential-manager", "errorCode": "verify_mismatch"})
        respond({"ok": True, "backend": "windows-credential-manager"})

    if action == "delete":
        if advapi32.CredDeleteW(target, CRED_TYPE_GENERIC, 0):
            respond({"ok": True, "deleted": True})
        err = ctypes.GetLastError()
        if err == ERROR_NOT_FOUND:
            respond({"ok": True, "deleted": False})
        respond({"ok": False, "deleted": False, "errorCode": safe_err_code("win32", err)})

    respond({"ok": False, "backend": "windows-credential-manager", "errorCode": "unknown_action"})

if SYSTEM == "Linux":
    tool = shutil.which("secret-tool")
    has_dbus = bool(os.environ.get("DBUS_SESSION_BUS_ADDRESS"))
    if action == "check":
        if tool and has_dbus:
            respond({"ok": True, "available": True, "backend": "linux-secret-service"})
        respond({"ok": True, "available": False, "backend": "unavailable", "reason": "secret_service_unavailable"})

    if not tool or not has_dbus:
        respond({"ok": False, "available": False, "backend": "unavailable", "errorCode": "secret_service_unavailable"})

    if not account:
        respond({"ok": False, "backend": "linux-secret-service", "errorCode": "empty_account"})

    if action in ("has", "get"):
        r = subprocess.run([tool, "lookup", "service", service, "account", account], capture_output=True, text=True, timeout=6)
        if r.returncode == 0 and r.stdout:
            val = r.stdout[:-1] if r.stdout.endswith("\\n") else r.stdout
            if action == "has":
                respond({"ok": True, "exists": True})
            respond({"ok": True, "found": True, "value": val})
        if action == "has":
            respond({"ok": True, "exists": False})
        respond({"ok": True, "found": False, "value": None})

    if action == "set":
        if not isinstance(secret, str) or not secret:
            respond({"ok": False, "backend": "linux-secret-service", "errorCode": "empty_secret"})
        r = subprocess.run(
            [tool, "store", "--label", f"Bookmark Hub ({account})", "service", service, "account", account],
            input=secret, capture_output=True, text=True, timeout=6,
        )
        if r.returncode != 0:
            respond({"ok": False, "backend": "linux-secret-service", "errorCode": safe_err_code("secret_tool", r.returncode)})
        rv = subprocess.run([tool, "lookup", "service", service, "account", account], capture_output=True, text=True, timeout=6)
        val = rv.stdout[:-1] if rv.stdout.endswith("\\n") else rv.stdout
        if rv.returncode != 0 or val != secret:
            respond({"ok": False, "backend": "linux-secret-service", "errorCode": "verify_mismatch"})
        respond({"ok": True, "backend": "linux-secret-service"})

    if action == "delete":
        r = subprocess.run([tool, "clear", "service", service, "account", account], capture_output=True, text=True, timeout=6)
        respond({"ok": r.returncode == 0, "deleted": r.returncode == 0, "errorCode": None if r.returncode == 0 else safe_err_code("secret_tool", r.returncode)})

    respond({"ok": False, "backend": "linux-secret-service", "errorCode": "unknown_action"})

respond({"ok": False, "available": False, "backend": "unavailable", "reason": "unsupported_platform", "errorCode": "unsupported_platform"})
`.trim();

function defaultBackendForPlatform(): CredentialBackendKind {
  if (process.platform === "macos") return "macos-keychain";
  if (process.platform === "windows") return "windows-credential-manager";
  if (process.platform === "linux") return "linux-secret-service";
  return "unavailable";
}

function runBridgeRequest(
  payload: Record<string, unknown>,
  timeoutMs: number = 8000,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let child: ChildProcess;
    try {
      child = process.spawn("python3", ["-c", CREDENTIAL_BRIDGE_PY], {
        stdin: "pipe",
        timeoutMs,
      });
    } catch (err) {
      reject(err);
      return;
    }

    let stdout = "";
    let settled = false;

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      fn();
    };

    child.on("stdout", (chunk) => {
      stdout += chunk;
    });

    child.on("exit", ({ code, errorCode }) => {
      finish(() => {
        const trimmed = stdout.trim();
        if (trimmed) {
          try {
            const parsed = JSON.parse(trimmed) as unknown;
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              resolve(parsed as Record<string, unknown>);
              return;
            }
          } catch {
            // Fall through to structured error
          }
        }
        resolve({
          ok: false,
          available: false,
          backend: defaultBackendForPlatform(),
          errorCode: errorCode || (code !== 0 ? `bridge_exit_${code ?? "unknown"}` : "empty_response"),
        });
      });
    });

    try {
      child.write(JSON.stringify(payload) + "\n");
      child.end();
    } catch (err) {
      try {
        child.kill();
      } catch {
        // Ignore
      }
      finish(() => reject(err));
    }
  });
}

function getErrCode(err: unknown): string {
  if (err && typeof err === "object" && "code" in err) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === "string" && code) return code;
  }
  return "bridge_failed";
}

export function createOsCredentialStoreBackend(
  service: string = CREDENTIAL_SERVICE,
  options?: { keychainPath?: string },
): CredentialStoreBackend {
  const keychainPath = options?.keychainPath;
  const withKeychain = (payload: Record<string, unknown>) =>
    keychainPath ? { ...payload, keychainPath } : payload;

  return {
    async checkAvailability(): Promise<CredentialAvailability> {
      try {
        const res = await runBridgeRequest(
          withKeychain({ action: "check", service }),
          5000,
        );
        const backend = (typeof res.backend === "string"
          ? res.backend
          : defaultBackendForPlatform()) as CredentialBackendKind;
        return {
          available: Boolean(res.available),
          backend,
          reason:
            typeof res.reason === "string"
              ? res.reason
              : typeof res.errorCode === "string"
                ? res.errorCode
                : undefined,
        };
      } catch (err) {
        return {
          available: false,
          backend: "unavailable",
          reason: getErrCode(err),
        };
      }
    },

    async set(
      ref: string,
      secret: string,
      callOptions?: { nonInteractive?: boolean },
    ): Promise<CredentialWriteResult> {
      if (!isValidCredentialRef(ref)) {
        return {
          ok: false,
          backend: defaultBackendForPlatform(),
          errorCode: "invalid_ref",
        };
      }
      try {
        const res = await runBridgeRequest(
          withKeychain({
            action: "set",
            service,
            account: ref,
            secret,
            nonInteractive: Boolean(callOptions?.nonInteractive),
          }),
        );
        const backend = (typeof res.backend === "string"
          ? res.backend
          : defaultBackendForPlatform()) as CredentialBackendKind;
        return {
          ok: Boolean(res.ok),
          backend,
          errorCode:
            typeof res.errorCode === "string" ? res.errorCode : undefined,
        };
      } catch (err) {
        return {
          ok: false,
          backend: "unavailable",
          errorCode: getErrCode(err),
        };
      }
    },

    async get(
      ref: string,
      callOptions?: { nonInteractive?: boolean },
    ): Promise<CredentialReadResult> {
      if (!isValidCredentialRef(ref)) {
        return { ok: false, found: false, value: null, errorCode: "invalid_ref" };
      }
      try {
        const res = await runBridgeRequest(
          withKeychain({
            action: "get",
            service,
            account: ref,
            nonInteractive: Boolean(callOptions?.nonInteractive),
          }),
        );
        return {
          ok: Boolean(res.ok),
          found: Boolean(res.found),
          value: typeof res.value === "string" ? res.value : null,
          errorCode:
            typeof res.errorCode === "string" ? res.errorCode : undefined,
        };
      } catch (err) {
        return {
          ok: false,
          found: false,
          value: null,
          errorCode: getErrCode(err),
        };
      }
    },

    async has(ref: string): Promise<CredentialHasResult> {
      if (!isValidCredentialRef(ref)) {
        return { ok: false, exists: false, errorCode: "invalid_ref" };
      }
      try {
        const res = await runBridgeRequest(
          withKeychain({ action: "has", service, account: ref, nonInteractive: true }),
          5000,
        );
        return {
          ok: Boolean(res.ok),
          exists: Boolean(res.exists),
          errorCode:
            typeof res.errorCode === "string" ? res.errorCode : undefined,
        };
      } catch (err) {
        return { ok: false, exists: false, errorCode: getErrCode(err) };
      }
    },

    async delete(ref: string): Promise<CredentialDeleteResult> {
      if (!isValidCredentialRef(ref)) {
        return { ok: false, deleted: false, errorCode: "invalid_ref" };
      }
      try {
        const res = await runBridgeRequest(
          withKeychain({
            action: "delete",
            service,
            account: ref,
            nonInteractive: true,
          }),
        );
        return {
          ok: Boolean(res.ok),
          deleted: Boolean(res.deleted),
          errorCode:
            typeof res.errorCode === "string" ? res.errorCode : undefined,
        };
      } catch (err) {
        return {
          ok: false,
          deleted: false,
          errorCode: getErrCode(err),
        };
      }
    },
  };
}

/**
 * Deterministic in-memory backend for unit tests (supports simulating unavailability,
 * read/write/delete failures, and verifying persistence across simulated app restarts).
 */
export interface MockCredentialBackendControls {
  backend: CredentialStoreBackend;
  store: Map<string, string>;
  setAvailable(available: boolean, reason?: string): void;
  setFailWrites(errorCode: string | null): void;
  setFailReads(errorCode: string | null): void;
  setFailDeletes(errorCode: string | null): void;
  setFailSetForIds(ids: ReadonlySet<string> | null, errorCode?: string): void;
}

export function createMockCredentialBackend(options?: {
  backendKind?: CredentialBackendKind;
  initial?: Record<string, string>;
  available?: boolean;
  unavailableReason?: string;
}): MockCredentialBackendControls {
  const kind: CredentialBackendKind = options?.backendKind ?? "macos-keychain";
  const store = new Map<string, string>(Object.entries(options?.initial ?? {}));
  let available = options?.available ?? true;
  let unavailableReason = options?.unavailableReason;
  let failWrites: string | null = null;
  let failReads: string | null = null;
  let failDeletes: string | null = null;
  let failIds: ReadonlySet<string> | null = null;
  let failIdsCode = "keychain_write_failed";

  const backend: CredentialStoreBackend = {
    async checkAvailability(): Promise<CredentialAvailability> {
      return {
        available,
        backend: available ? kind : "unavailable",
        reason: available ? undefined : unavailableReason ?? "keychain_unavailable",
      };
    },
    async set(ref: string, secret: string): Promise<CredentialWriteResult> {
      if (!available) {
        return {
          ok: false,
          backend: "unavailable",
          errorCode: unavailableReason ?? "keychain_unavailable",
        };
      }
      if (failWrites) {
        return { ok: false, backend: kind, errorCode: failWrites };
      }
      if (failIds) {
        for (const id of failIds) {
          if (ref.startsWith(`ai-provider:${id}:`) || ref === `ai-provider:${id}`) {
            return { ok: false, backend: kind, errorCode: failIdsCode };
          }
        }
      }
      store.set(ref, secret);
      return { ok: true, backend: kind };
    },
    async get(ref: string): Promise<CredentialReadResult> {
      if (failReads) {
        return { ok: false, found: false, value: null, errorCode: failReads };
      }
      if (!available) {
        return {
          ok: false,
          found: false,
          value: null,
          errorCode: unavailableReason ?? "keychain_unavailable",
        };
      }
      if (store.has(ref)) {
        return { ok: true, found: true, value: store.get(ref)! };
      }
      return { ok: true, found: false, value: null };
    },
    async has(ref: string): Promise<CredentialHasResult> {
      if (!available || failReads) {
        return {
          ok: false,
          exists: false,
          errorCode: failReads ?? unavailableReason ?? "keychain_unavailable",
        };
      }
      return { ok: true, exists: store.has(ref) };
    },
    async delete(ref: string): Promise<CredentialDeleteResult> {
      if (failDeletes) {
        return { ok: false, deleted: false, errorCode: failDeletes };
      }
      const deleted = store.delete(ref);
      return { ok: true, deleted };
    },
  };

  return {
    backend,
    store,
    setAvailable(next, reason) {
      available = next;
      unavailableReason = reason;
    },
    setFailWrites(code) {
      failWrites = code;
    },
    setFailReads(code) {
      failReads = code;
    },
    setFailDeletes(code) {
      failDeletes = code;
    },
    setFailSetForIds(ids, code) {
      failIds = ids;
      if (code) failIdsCode = code;
    },
  };
}

/**
 * Coordinates OS credential store access, session-only in-memory secrets, and
 * recoverable legacy migration state without ever placing plaintext secrets onto
 * normal configuration objects.
 */
export class CredentialManager {
  private readonly backend: CredentialStoreBackend;
  private readonly sessionSecrets = new Map<string, string>();
  private readonly pendingLegacySecrets = new Map<string, string>();
  private readonly migrationErrors = new Map<string, string>();
  private readonly verifiedRefs = new Map<string, boolean>();
  private availability: CredentialAvailability | null = null;

  constructor(backend: CredentialStoreBackend) {
    this.backend = backend;
  }

  getCachedAvailability(): CredentialAvailability {
    return (
      this.availability ?? {
        available: false,
        backend: defaultBackendForPlatform(),
      }
    );
  }

  async checkAvailability(force: boolean = false): Promise<CredentialAvailability> {
    if (!force && this.availability) return this.availability;
    const res = await this.backend.checkAvailability();
    this.availability = res;
    return res;
  }

  getStorageState(
    providerId: string,
    credentialRef?: string,
  ): ProviderCredentialState {
    const avail = this.getCachedAvailability();

    if (this.pendingLegacySecrets.has(providerId)) {
      return {
        mode: "legacy-failed",
        hasSecret: true,
        backend: avail.backend,
        credentialRef,
        migrationError: this.migrationErrors.get(providerId),
      };
    }

    if (this.sessionSecrets.has(providerId)) {
      return {
        mode: "session",
        hasSecret: true,
        backend: "memory-only",
      };
    }

    if (credentialRef && isValidCredentialRef(credentialRef)) {
      const verified = this.verifiedRefs.get(credentialRef);
      if (verified === false) {
        return {
          mode: "keychain-missing",
          hasSecret: false,
          backend: avail.backend,
          credentialRef,
        };
      }
      return {
        mode: "keychain",
        hasSecret: true,
        backend: avail.backend,
        credentialRef,
      };
    }

    return {
      mode: "none",
      hasSecret: false,
      backend: avail.backend,
    };
  }

  hasPendingLegacySecret(providerId: string): boolean {
    return this.pendingLegacySecrets.has(providerId);
  }

  getPendingLegacySecret(providerId: string): string | undefined {
    return this.pendingLegacySecrets.get(providerId);
  }

  getPendingLegacyIds(): string[] {
    return Array.from(this.pendingLegacySecrets.keys());
  }

  /**
   * Restores recoverable legacy state if persisting the cleaned JSON config fails
   * after writing to the OS credential store.
   */
  async rollbackMigratedKey(
    providerId: string,
    rawLegacySecret: string,
    createdRef?: string,
    errorCode: string = "config_save_failed",
  ): Promise<void> {
    if (createdRef && isValidCredentialRef(createdRef)) {
      this.verifiedRefs.delete(createdRef);
      await this.backend.delete(createdRef);
    }
    this.recordPendingLegacy(providerId, rawLegacySecret, errorCode);
  }

  /**
   * Returns a shallow copy of unmigrated legacy keys solely for preserving
   * recoverable state on disk when unrelated provider settings are saved before
   * migration succeeds or the user deletes/replaces the key.
   */
  getPendingLegacyMap(): ReadonlyMap<string, string> {
    return new Map(this.pendingLegacySecrets);
  }

  getMigrationError(providerId: string): string | undefined {
    return this.migrationErrors.get(providerId);
  }

  recordPendingLegacy(providerId: string, secret: string, errorCode?: string): void {
    const trimmed = secret.trim();
    if (!trimmed) return;
    this.pendingLegacySecrets.set(providerId, trimmed);
    if (errorCode) {
      this.migrationErrors.set(providerId, errorCode);
    }
  }

  async verifyStoredRef(credentialRef: string): Promise<boolean> {
    if (!isValidCredentialRef(credentialRef)) return false;
    const res = await this.backend.has(credentialRef);
    if (res.ok) {
      this.verifiedRefs.set(credentialRef, res.exists);
      return res.exists;
    }
    return false;
  }

  async saveSecret(
    providerId: string,
    rawSecret: string,
    options?: { existingRef?: string; mode?: "keychain" | "session" },
  ): Promise<SaveCredentialResult> {
    const secret = rawSecret.trim();
    if (!secret) {
      return {
        ok: false,
        mode: "none",
        backend: this.getCachedAvailability().backend,
        errorCode: "empty_secret",
      };
    }

    const mode = options?.mode ?? "keychain";
    const existingRef = options?.existingRef;

    if (mode === "session") {
      this.sessionSecrets.set(providerId, secret);
      this.pendingLegacySecrets.delete(providerId);
      this.migrationErrors.delete(providerId);
      if (existingRef && isValidCredentialRef(existingRef)) {
        await this.backend.delete(existingRef);
        this.verifiedRefs.delete(existingRef);
      }
      return {
        ok: true,
        mode: "session",
        backend: "memory-only",
      };
    }

    const nextRef = createCredentialRef(providerId);
    const write = await this.backend.set(nextRef, secret);
    if (!write.ok) {
      if (write.backend === "unavailable") {
        this.availability = {
          available: false,
          backend: "unavailable",
          reason: write.errorCode,
        };
      }
      return {
        ok: false,
        mode: "none",
        backend: write.backend,
        errorCode: write.errorCode ?? "keychain_write_failed",
        canUseSessionFallback: true,
      };
    }

    // Confirm read-back succeeded before committing reference to config
    const readBack = await this.backend.get(nextRef);
    if (!readBack.ok || !readBack.found || readBack.value !== secret) {
      await this.backend.delete(nextRef);
      return {
        ok: false,
        mode: "none",
        backend: write.backend,
        errorCode: readBack.errorCode ?? "verify_failed",
        canUseSessionFallback: true,
      };
    }

    this.availability = { available: true, backend: write.backend };
    this.verifiedRefs.set(nextRef, true);
    this.sessionSecrets.delete(providerId);
    this.pendingLegacySecrets.delete(providerId);
    this.migrationErrors.delete(providerId);

    if (existingRef && existingRef !== nextRef && isValidCredentialRef(existingRef)) {
      await this.backend.delete(existingRef);
      this.verifiedRefs.delete(existingRef);
    }

    return {
      ok: true,
      mode: "keychain",
      backend: write.backend,
      credentialRef: nextRef,
    };
  }

  async migrateLegacyKey(
    providerId: string,
    rawLegacySecret: string,
    existingRef?: string,
  ): Promise<MigrateCredentialResult> {
    const secret = rawLegacySecret.trim();
    if (!secret) {
      return { ok: false, errorCode: "empty_secret" };
    }

    const nextRef = createCredentialRef(providerId);
    const write = await this.backend.set(nextRef, secret, {
      nonInteractive: true,
    });
    if (!write.ok) {
      const code = write.errorCode ?? "keychain_write_failed";
      this.pendingLegacySecrets.set(providerId, secret);
      this.migrationErrors.set(providerId, code);
      return { ok: false, errorCode: code };
    }

    const readBack = await this.backend.get(nextRef, { nonInteractive: true });
    if (!readBack.ok || !readBack.found || readBack.value !== secret) {
      await this.backend.delete(nextRef);
      const code = readBack.errorCode ?? "verify_failed";
      this.pendingLegacySecrets.set(providerId, secret);
      this.migrationErrors.set(providerId, code);
      return { ok: false, errorCode: code };
    }

    this.availability = { available: true, backend: write.backend };
    this.verifiedRefs.set(nextRef, true);
    this.pendingLegacySecrets.delete(providerId);
    this.migrationErrors.delete(providerId);

    if (existingRef && existingRef !== nextRef && isValidCredentialRef(existingRef)) {
      await this.backend.delete(existingRef);
      this.verifiedRefs.delete(existingRef);
    }

    return { ok: true, credentialRef: nextRef };
  }

  convertPendingLegacyToSession(providerId: string): boolean {
    const legacy = this.pendingLegacySecrets.get(providerId);
    if (!legacy) return false;
    this.sessionSecrets.set(providerId, legacy);
    this.pendingLegacySecrets.delete(providerId);
    this.migrationErrors.delete(providerId);
    return true;
  }

  async resolveSecret(
    providerId: string,
    credentialRef?: string,
  ): Promise<ResolvedSecretResult> {
    const session = this.sessionSecrets.get(providerId);
    if (session) {
      return { secret: session, source: "session" };
    }

    if (credentialRef && isValidCredentialRef(credentialRef)) {
      const res = await this.backend.get(credentialRef);
      if (res.ok && res.found && res.value) {
        this.verifiedRefs.set(credentialRef, true);
        return { secret: res.value, source: "keychain" };
      }
      if (res.ok && !res.found) {
        this.verifiedRefs.set(credentialRef, false);
        return {
          secret: null,
          source: "keychain-missing",
          errorCode: "credential_not_found",
        };
      }
      return {
        secret: null,
        source: "keychain-missing",
        errorCode: res.errorCode ?? "credential_read_failed",
      };
    }

    const legacy = this.pendingLegacySecrets.get(providerId);
    if (legacy) {
      return {
        secret: null,
        source: "legacy-failed",
        errorCode: this.migrationErrors.get(providerId) ?? "migration_failed",
      };
    }

    return { secret: null, source: "none" };
  }

  async deleteSecret(
    providerId: string,
    existingRef?: string,
  ): Promise<DeleteCredentialResult> {
    this.sessionSecrets.delete(providerId);
    this.pendingLegacySecrets.delete(providerId);
    this.migrationErrors.delete(providerId);

    if (existingRef && isValidCredentialRef(existingRef)) {
      this.verifiedRefs.delete(existingRef);
      const del = await this.backend.delete(existingRef);
      return {
        ok: true,
        keychainDeleted: del.ok,
        keychainError: del.ok ? undefined : del.errorCode,
      };
    }

    return { ok: true, keychainDeleted: true };
  }

  /**
   * Collects currently in-memory secrets solely for redacting them out of error/diagnostic output.
   */
  collectKnownSecretsForRedaction(): string[] {
    return [
      ...this.sessionSecrets.values(),
      ...this.pendingLegacySecrets.values(),
    ];
  }
}

export function createCredentialManager(
  backend: CredentialStoreBackend = createOsCredentialStoreBackend(),
): CredentialManager {
  return new CredentialManager(backend);
}

export const defaultCredentialManager = createCredentialManager();
