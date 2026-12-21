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
    if (typeof n.url === "string" && n.url.trim()) count += 1;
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
  ]);
  return {
    customLabel: typeof data.customLabel === "string" ? data.customLabel : "",
    autoSync: data.autoSync !== false,
    lastSyncAt: typeof data.lastSyncAt === "number" ? data.lastSyncAt : 0,
    lastCount: typeof data.lastCount === "number" ? data.lastCount : 0,
  };
}

async function syncCurrentAccount(overrideLabel) {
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
    bookmarks: tree,
  };

  const resp = await fetch(`${BRIDGE_BASE}/api/inject`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status}`);
  }

  const result = await resp.json();
  const bookmarkCount =
    result.rawCount ?? result.bookmarkCount ?? countTreeBookmarks(tree);
  const syncedAt = result.syncedAt ?? payload.syncedAt;

  await chrome.storage.local.set({
    customLabel: label,
    lastSyncAt: syncedAt,
    lastCount: bookmarkCount,
    lastRawCount: bookmarkCount,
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
    rawCount: bookmarkCount,
    syncedAt,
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
      await syncCurrentAccount();
    } catch {
      // Desktop app may be closed; retry on next event or alarm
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
    await syncCurrentAccount();
  } catch {
    // Ignore if desktop app is not open yet
  }
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== ALARM_NAME) return;
  const prefs = await getStoredPrefs();
  if (!prefs.autoSync || !prefs.lastSyncAt) return;
  try {
    await syncCurrentAccount();
  } catch {
    // Ignore when desktop app is not running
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
        if (resp.ok) bridge = await resp.json();
      } catch {
        bridge = null;
      }
      const rawCount = countTreeBookmarks(tree);
      sendResponse({
        ok: true,
        browser: detectBrowserKind(),
        accountEmail: account.email,
        bookmarkCount: rawCount,
        rawCount,
        prefs,
        bridge,
      });
    })();
    return true;
  }

  if (msg.type === "SYNC_NOW") {
    syncCurrentAccount(msg.customLabel)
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
