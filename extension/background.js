const BRIDGE_BASE = "http://127.0.0.1:49271";
const BRIDGE_APP_ID = "zbin-chrom";
const ALARM_NAME = "zbin-chrom-periodic-sync";

function getExtensionVersion() {
  try {
    return (chrome.runtime.getManifest && chrome.runtime.getManifest().version) || "";
  } catch {
    return "";
  }
}

importScripts("x-bookmarks.js");

function detectBrowserKind() {
  const ua = (navigator.userAgent || "").toLowerCase();
  if (ua.includes("edg/")) return "edge";
  if (ua.includes("vivaldi")) return "vivaldi";
  if (ua.includes("arc/")) return "arc";
  if (navigator.brave) return "brave";
  return "chrome";
}

function normalizeProfileId(raw) {
  if (typeof raw !== "string") return "";
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 128);
}

function generateProfileId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `prof_${crypto.randomUUID().toLowerCase()}`;
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `prof_${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

let profileIdPromise = null;
async function getOrCreateProfileId() {
  if (profileIdPromise) return profileIdPromise;
  profileIdPromise = (async () => {
    const data = await chrome.storage.local.get(["profileId"]);
    const existing = normalizeProfileId(data.profileId);
    if (existing) return existing;
    const created = normalizeProfileId(generateProfileId());
    await chrome.storage.local.set({ profileId: created });
    return created;
  })();
  try {
    return await profileIdPromise;
  } catch (err) {
    profileIdPromise = null;
    throw err;
  }
}

function getProfileAccountInfo() {
  return new Promise((resolve) => {
    if (!chrome.identity || !chrome.identity.getProfileUserInfo) {
      resolve({ email: "", id: "" });
      return;
    }
    const handle = (info) => {
      if (chrome.runtime.lastError || !info) {
        resolve({ email: "", id: "" });
        return;
      }
      resolve({
        email: (info.email || "").trim(),
        id: (info.id || "").trim(),
      });
    };
    try {
      chrome.identity.getProfileUserInfo({ accountStatus: "ANY" }, handle);
    } catch {
      try {
        chrome.identity.getProfileUserInfo(handle);
      } catch {
        resolve({ email: "", id: "" });
      }
    }
  });
}

function getBookmarkTree() {
  return new Promise((resolve, reject) => {
    chrome.bookmarks.getTree((tree) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(tree || []);
    });
  });
}

function countTreeBookmarks(nodes) {
  let count = 0;
  const stack = [...(nodes || [])];
  while (stack.length) {
    const n = stack.pop();
    if (!n) continue;
    if (n.url) count += 1;
    if (Array.isArray(n.children)) stack.push(...n.children);
  }
  return count;
}

async function getStoredPrefs() {
  const data = await chrome.storage.local.get([
    "profileId",
    "customLabel",
    "autoSync",
    "lastSyncAt",
    "lastCount",
    "lastSourceId",
    "lastMigrationStatus",
    "lastError",
    "lastErrorAt",
    "disconnected",
    "disconnectedSourceId",
    "disconnectedAt",
  ]);
  return {
    profileId: normalizeProfileId(data.profileId),
    customLabel: typeof data.customLabel === "string" ? data.customLabel : "",
    autoSync: data.autoSync !== false,
    lastSyncAt: typeof data.lastSyncAt === "number" ? data.lastSyncAt : 0,
    lastCount: typeof data.lastCount === "number" ? data.lastCount : 0,
    lastSourceId: typeof data.lastSourceId === "string" ? data.lastSourceId : "",
    lastMigrationStatus:
      typeof data.lastMigrationStatus === "string"
        ? data.lastMigrationStatus
        : "none",
    lastError: typeof data.lastError === "string" ? data.lastError : "",
    lastErrorAt: typeof data.lastErrorAt === "number" ? data.lastErrorAt : 0,
    disconnected: data.disconnected === true,
    disconnectedSourceId:
      typeof data.disconnectedSourceId === "string"
        ? data.disconnectedSourceId
        : "",
    disconnectedAt:
      typeof data.disconnectedAt === "number" ? data.disconnectedAt : 0,
  };
}

function matchesDisconnectedEntry(entry, sourceId, browser, account) {
  if (!entry || typeof entry !== "object") return false;
  if (entry.sourceId === sourceId) return true;
  const entryBrowser = String(entry.browser || "").trim().toLowerCase();
  if (!entryBrowser || entryBrowser !== browser) return false;
  const entryEmail = String(entry.accountEmail || "").trim().toLowerCase();
  if (account.email && entryEmail && entryEmail === account.email.toLowerCase()) {
    return true;
  }
  const entryAccId = String(entry.accountId || "").trim();
  if (account.id && entryAccId && entryAccId === account.id) {
    return true;
  }
  return false;
}

async function recordSyncError(err) {
  const message = err instanceof Error ? err.message : String(err);
  try {
    await chrome.storage.local.set({
      lastError: message,
      lastErrorAt: Date.now(),
    });
  } catch {
    // Ignore storage quota errors
  }
  return message;
}

async function syncCurrentAccount(overrideLabel, trigger, options) {
  const manualReconnect = Boolean(options && options.manualReconnect);
  const [profileId, account, tree, prefs] = await Promise.all([
    getOrCreateProfileId(),
    getProfileAccountInfo(),
    getBookmarkTree(),
    getStoredPrefs(),
  ]);

  const browser = detectBrowserKind();
  const hasExplicitOverride = overrideLabel !== undefined;
  const effectiveCustomLabel = (
    hasExplicitOverride ? String(overrideLabel) : prefs.customLabel
  ).trim();
  const label =
    effectiveCustomLabel ||
    (account.email ? account.email.split("@")[0] : "") ||
    "默认账号";
  const sourceId = `ext:${browser}_p_${profileId}`;

  if (
    !manualReconnect &&
    prefs.disconnected &&
    (!prefs.disconnectedSourceId || prefs.disconnectedSourceId === sourceId)
  ) {
    return {
      ok: false,
      disconnected: true,
      skipped: true,
      sourceId,
    };
  }

  const payload = {
    schemaVersion: 2,
    extensionVersion: getExtensionVersion(),
    browser,
    profileId,
    profileName: label,
    accountEmail: account.email || undefined,
    accountId: account.id || undefined,
    syncedAt: Date.now(),
    autoSync: Boolean(prefs.autoSync),
    trigger: trigger || "manual",
    manualReconnect,
    bookmarks: tree,
  };

  // Older receivers would ignore profileId and overwrite same-name snapshots.
  let resp;
  try {
    resp = await fetch(`${BRIDGE_BASE}/api/v2/inject`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    await recordSyncError(err);
    throw err;
  }

  if (resp.status === 409) {
    let errBody = null;
    try {
      errBody = await resp.json();
    } catch {
      errBody = null;
    }
    if (errBody && errBody.disconnected) {
      await chrome.storage.local.set({
        disconnected: true,
        disconnectedSourceId: errBody.sourceId || sourceId,
        disconnectedAt: Date.now(),
      });
      return {
        ok: false,
        disconnected: true,
        error: "source_disconnected",
        sourceId: errBody.sourceId || sourceId,
      };
    }
  }
  if (resp.status === 404) {
    const err = new Error("请先升级并重启「书签中枢」桌面端，以支持独立配置同步。");
    await recordSyncError(err);
    throw err;
  }
  if (!resp.ok) {
    const err = new Error(`HTTP ${resp.status}`);
    await recordSyncError(err);
    throw err;
  }

  const result = await resp.json();
  if (!result || result.ok !== true) {
    const err = new Error((result && result.error) || "Invalid receiver response");
    await recordSyncError(err);
    throw err;
  }
  const bookmarkCount = result.bookmarkCount ?? countTreeBookmarks(tree);
  const migrationStatus =
    (result.migration && result.migration.status) || "none";

  const isUnchanged = Boolean(result.unchanged);
  const effectiveSyncedAt =
    isUnchanged && typeof result.syncedAt === "number" && result.syncedAt > 0
      ? result.syncedAt
      : payload.syncedAt;

  const storageUpdate = {
    profileId,
    lastSyncAt: effectiveSyncedAt,
    lastCount: bookmarkCount,
    lastSourceId: typeof result.sourceId === "string" ? result.sourceId : "",
    lastMigrationStatus: migrationStatus,
    lastError: "",
    lastErrorAt: 0,
    disconnected: false,
    disconnectedSourceId: "",
    disconnectedAt: 0,
  };
  if (hasExplicitOverride) {
    storageUpdate.customLabel = effectiveCustomLabel;
  }
  await chrome.storage.local.set(storageUpdate);

  if (!isUnchanged || payload.trigger === "manual" || migrationStatus === "needs_review") {
    try {
      await chrome.action.setBadgeBackgroundColor({
        color: migrationStatus === "needs_review" ? "#B45309" : "#2F66F6",
      });
      await chrome.action.setBadgeText({
        text: migrationStatus === "needs_review" ? "!" : "✓",
      });
      setTimeout(() => {
        chrome.action.setBadgeText({ text: "" });
      }, 3500);
    } catch {
      // Ignore badge API errors
    }
  }

  return {
    ok: true,
    browser,
    profileId,
    sourceId: typeof result.sourceId === "string" ? result.sourceId : "",
    identityKind:
      typeof result.identityKind === "string" ? result.identityKind : "profile",
    accountEmail: account.email,
    accountId: account.id,
    profileName: label,
    bookmarkCount,
    accountsCount: result.accountsCount ?? 1,
    pendingMigrationsCount: result.pendingMigrationsCount ?? 0,
    migration: result.migration || { status: "none" },
  };
}

let debounceTimer = null;
function scheduleAutoSync() {
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(async () => {
    debounceTimer = null;
    const prefs = await getStoredPrefs();
    if (!prefs.autoSync || !prefs.lastSyncAt) return;
    try {
      await syncCurrentAccount(undefined, "auto");
    } catch {
      // Failure recorded in chrome.storage.local (lastError / lastErrorAt)
    }
  }, 2500);
}

chrome.bookmarks.onCreated.addListener(scheduleAutoSync);
chrome.bookmarks.onChanged.addListener(scheduleAutoSync);
chrome.bookmarks.onRemoved.addListener(scheduleAutoSync);
chrome.bookmarks.onMoved.addListener(scheduleAutoSync);

function pingBridgeConnected() {
  const browser = detectBrowserKind();
  const extVer = getExtensionVersion();
  const verQuery = extVer ? `&extVersion=${encodeURIComponent(extVer)}` : "";
  return fetch(`${BRIDGE_BASE}/health?client=extension&browser=${encodeURIComponent(browser)}${verQuery}`)
    .then(async (resp) => {
      if (!resp.ok) return null;
      const data = await resp.json();
      return data && data.ok === true && data.app === BRIDGE_APP_ID ? data : null;
    })
    .catch(() => null);
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: 15 });
  getOrCreateProfileId().catch(() => {});
  void pingBridgeConnected();
});

chrome.runtime.onStartup.addListener(async () => {
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: 15 });
  await getOrCreateProfileId().catch(() => {});
  const prefs = await getStoredPrefs();
  if (!prefs.autoSync || !prefs.lastSyncAt) return;
  try {
    await syncCurrentAccount(undefined, "startup");
  } catch {
    // Ignore if desktop app is not open yet
  }
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== ALARM_NAME) return;
  const prefs = await getStoredPrefs();
  if (!prefs.autoSync || !prefs.lastSyncAt) return;
  try {
    await syncCurrentAccount(undefined, "alarm");
  } catch {
    // Ignore when desktop app is not running
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return false;

  if (msg.type === "GET_STATUS") {
    (async () => {
      const [profileId, account, tree, prefs] = await Promise.all([
        getOrCreateProfileId(),
        getProfileAccountInfo(),
        getBookmarkTree(),
        getStoredPrefs(),
      ]);
      const bridge = await pingBridgeConnected();
      const browser = detectBrowserKind();
      const currentSourceId = `ext:${browser}_p_${profileId}`;
      const accountDisconnected = Boolean(
        bridge &&
          Array.isArray(bridge.disconnectedSources) &&
          bridge.disconnectedSources.some((entry) =>
            matchesDisconnectedEntry(entry, currentSourceId, browser, account),
          ),
      );
      if (accountDisconnected) {
        await chrome.storage.local.set({
          disconnected: true,
          disconnectedSourceId: currentSourceId,
          disconnectedAt: Date.now(),
        });
      } else if (bridge && prefs.disconnected) {
        await chrome.storage.local.set({
          disconnected: false,
          disconnectedSourceId: "",
          disconnectedAt: 0,
        });
      }
      sendResponse({
        ok: true,
        browser,
        profileId,
        accountEmail: account.email,
        accountId: account.id,
        bookmarkCount: countTreeBookmarks(tree),
        prefs: { ...prefs, profileId },
        accountDisconnected,
        bridge,
        x: await getXStatus().catch(() => null),
      });
    })();
    return true;
  }

  if (msg.type === "SYNC_NOW") {
    syncCurrentAccount(msg.customLabel, "manual", {
      manualReconnect: Boolean(msg.manualReconnect),
    })
      .then((res) => sendResponse(res))
      .catch((err) =>
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    return true;
  }

  if (msg.type === "SET_AUTO_SYNC") {
    chrome.storage.local
      .set({ autoSync: Boolean(msg.enabled) })
      .then(() => sendResponse({ ok: true }))
      .catch((err) =>
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    return true;
  }

  return false;
});
