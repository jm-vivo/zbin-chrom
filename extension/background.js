const BRIDGE_BASE = "http://127.0.0.1:49271";
const ALARM_NAME = "zbin-chrom-periodic-sync";

function detectBrowserKind() {
  const ua = (navigator.userAgent || "").toLowerCase();
  if (ua.includes("edg/")) return "edge";
  if (ua.includes("vivaldi")) return "vivaldi";
  if (ua.includes("arc/")) return "arc";
  if (navigator.brave) return "brave";
  return "chrome";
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

function fnv1aHex(input) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function sanitizeAccountKey(browser, accountEmail, accountId, profileName) {
  const identity = (
    (accountEmail || "").trim().toLowerCase() ||
    (accountId || "").trim() ||
    (profileName || "").trim() ||
    "default"
  ).replace(/[^a-z0-9@._\u4e00-\u9fff-]+/gi, "_");
  return `${browser}_${fnv1aHex(identity)}`;
}

function computeSourceId(browser, account, label) {
  return `ext:${sanitizeAccountKey(browser, account.email, account.id, label)}`;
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

async function getStoredPrefs() {
  const data = await chrome.storage.local.get([
    "customLabel",
    "autoSync",
    "lastSyncAt",
    "lastCount",
    "disconnected",
    "disconnectedSourceId",
    "disconnectedAt",
  ]);
  return {
    customLabel: typeof data.customLabel === "string" ? data.customLabel : "",
    autoSync: data.autoSync !== false,
    lastSyncAt: typeof data.lastSyncAt === "number" ? data.lastSyncAt : 0,
    lastCount: typeof data.lastCount === "number" ? data.lastCount : 0,
    disconnected: data.disconnected === true,
    disconnectedSourceId:
      typeof data.disconnectedSourceId === "string"
        ? data.disconnectedSourceId
        : "",
    disconnectedAt:
      typeof data.disconnectedAt === "number" ? data.disconnectedAt : 0,
  };
}

async function syncCurrentAccount(overrideLabel, options) {
  const manualReconnect = Boolean(options && options.manualReconnect);
  const [account, tree, prefs] = await Promise.all([
    getProfileAccountInfo(),
    getBookmarkTree(),
    getStoredPrefs(),
  ]);

  const browser = detectBrowserKind();
  const label =
    (overrideLabel !== undefined ? overrideLabel : prefs.customLabel).trim() ||
    (account.email ? account.email.split("@")[0] : "") ||
    "默认账号";
  const sourceId = computeSourceId(browser, account, label);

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
    schemaVersion: 1,
    browser,
    profileName: label,
    accountEmail: account.email || undefined,
    accountId: account.id || undefined,
    syncedAt: Date.now(),
    manualReconnect,
    bookmarks: tree,
  };

  const resp = await fetch(`${BRIDGE_BASE}/api/inject`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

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

  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status}`);
  }

  const result = await resp.json();
  const bookmarkCount = result.bookmarkCount ?? countTreeBookmarks(tree);

  await chrome.storage.local.set({
    customLabel: label,
    lastSyncAt: payload.syncedAt,
    lastCount: bookmarkCount,
    disconnected: false,
    disconnectedSourceId: "",
    disconnectedAt: 0,
  });

  try {
    await chrome.action.setBadgeBackgroundColor({ color: "#083884" });
    await chrome.action.setBadgeText({ text: "✓" });
    setTimeout(() => {
      chrome.action.setBadgeText({ text: "" });
    }, 3500);
  } catch {
    // Ignore badge API errors
  }

  return {
    ok: true,
    browser,
    accountEmail: account.email,
    profileName: label,
    bookmarkCount,
    accountsCount: result.accountsCount ?? 1,
    reconnected: Boolean(result.reconnected),
  };
}

async function runAutoSyncIfAllowed(trigger) {
  const prefs = await getStoredPrefs();
  if (!prefs.autoSync || !prefs.lastSyncAt || prefs.disconnected) return;
  try {
    await syncCurrentAccount(undefined, { trigger, manualReconnect: false });
  } catch {
    // Desktop app may be closed; retry on next event or alarm
  }
}

let debounceTimer = null;
function scheduleAutoSync() {
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(async () => {
    debounceTimer = null;
    await runAutoSyncIfAllowed("change");
  }, 2500);
}

chrome.bookmarks.onCreated.addListener(scheduleAutoSync);
chrome.bookmarks.onChanged.addListener(scheduleAutoSync);
chrome.bookmarks.onRemoved.addListener(scheduleAutoSync);
chrome.bookmarks.onMoved.addListener(scheduleAutoSync);

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: 15 });
});

chrome.runtime.onStartup.addListener(async () => {
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: 15 });
  await runAutoSyncIfAllowed("startup");
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== ALARM_NAME) return;
  await runAutoSyncIfAllowed("alarm");
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return false;

  if (msg.type === "GET_STATUS") {
    (async () => {
      const [account, tree, prefs] = await Promise.all([
        getProfileAccountInfo(),
        getBookmarkTree(),
        getStoredPrefs(),
      ]);
      const browser = detectBrowserKind();
      const label =
        prefs.customLabel.trim() ||
        (account.email ? account.email.split("@")[0] : "") ||
        "默认账号";
      const sourceId = computeSourceId(browser, account, label);
      let bridge = null;
      let serverDisconnected = false;
      try {
        const resp = await fetch(`${BRIDGE_BASE}/health`);
        if (resp.ok) {
          bridge = await resp.json();
          const discList = Array.isArray(bridge && bridge.disconnectedSources)
            ? bridge.disconnectedSources
            : [];
          serverDisconnected = discList.some((entry) =>
            matchesDisconnectedEntry(entry, sourceId, browser, account),
          );
          if (serverDisconnected && !prefs.disconnected) {
            await chrome.storage.local.set({
              disconnected: true,
              disconnectedSourceId: sourceId,
              disconnectedAt: Date.now(),
            });
            prefs.disconnected = true;
            prefs.disconnectedSourceId = sourceId;
          }
        }
      } catch {
        bridge = null;
      }
      const localDisconnected =
        prefs.disconnected &&
        (!prefs.disconnectedSourceId || prefs.disconnectedSourceId === sourceId);
      sendResponse({
        ok: true,
        browser,
        accountEmail: account.email,
        sourceId,
        bookmarkCount: countTreeBookmarks(tree),
        prefs,
        bridge,
        serverDisconnected,
        accountDisconnected: Boolean(serverDisconnected || localDisconnected),
      });
    })();
    return true;
  }

  if (msg.type === "SYNC_NOW") {
    syncCurrentAccount(msg.customLabel, {
      trigger: "manual",
      manualReconnect: msg.manualReconnect !== false,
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
      .then(() => sendResponse({ ok: true }));
    return true;
  }

  return false;
});
