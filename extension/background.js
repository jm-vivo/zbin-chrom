const BRIDGE_BASE = "http://127.0.0.1:49271";
const BRIDGE_APP_ID = "zbin-chrom";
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

async function getStoredPrefs() {
  const data = await chrome.storage.local.get([
    "customLabel",
    "autoSync",
    "lastSyncAt",
    "lastCount",
    "lastError",
    "lastErrorAt",
  ]);
  return {
    customLabel: typeof data.customLabel === "string" ? data.customLabel : "",
    autoSync: data.autoSync !== false,
    lastSyncAt: typeof data.lastSyncAt === "number" ? data.lastSyncAt : 0,
    lastCount: typeof data.lastCount === "number" ? data.lastCount : 0,
    lastError: typeof data.lastError === "string" ? data.lastError : "",
    lastErrorAt: typeof data.lastErrorAt === "number" ? data.lastErrorAt : 0,
  };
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

async function syncCurrentAccount(overrideLabel, trigger) {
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

  const payload = {
    schemaVersion: 1,
    browser,
    profileName: label,
    accountEmail: account.email || undefined,
    accountId: account.id || undefined,
    syncedAt: Date.now(),
    autoSync: Boolean(prefs.autoSync),
    trigger: trigger || "manual",
    bookmarks: tree,
  };

  let resp;
  try {
    resp = await fetch(`${BRIDGE_BASE}/api/inject`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch (err) {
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

  await chrome.storage.local.set({
    customLabel: label,
    lastSyncAt: payload.syncedAt,
    lastCount: bookmarkCount,
    lastError: "",
    lastErrorAt: 0,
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

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: 15 });
});

chrome.runtime.onStartup.addListener(async () => {
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: 15 });
  const prefs = await getStoredPrefs();
  if (!prefs.autoSync || !prefs.lastSyncAt) return;
  try {
    await syncCurrentAccount(undefined, "auto");
  } catch {
    // Failure recorded in chrome.storage.local (lastError / lastErrorAt)
  }
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== ALARM_NAME) return;
  const prefs = await getStoredPrefs();
  if (!prefs.autoSync || !prefs.lastSyncAt) return;
  try {
    await syncCurrentAccount(undefined, "auto");
  } catch {
    // Failure recorded in chrome.storage.local (lastError / lastErrorAt)
  }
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
      let bridge = null;
      try {
        const resp = await fetch(`${BRIDGE_BASE}/health`);
        if (resp.ok) {
          const data = await resp.json();
          if (data && data.ok === true && data.app === BRIDGE_APP_ID) {
            bridge = data;
          }
        }
      } catch {
        bridge = null;
      }
      sendResponse({
        ok: true,
        browser: detectBrowserKind(),
        accountEmail: account.email,
        bookmarkCount: countTreeBookmarks(tree),
        prefs,
        bridge,
      });
    })();
    return true;
  }

  if (msg.type === "SYNC_NOW") {
    syncCurrentAccount(msg.customLabel, "manual")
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
