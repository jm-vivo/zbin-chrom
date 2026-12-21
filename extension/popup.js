const BROWSER_NAMES = {
  chrome: "Google Chrome",
  edge: "Microsoft Edge",
  brave: "Brave Browser",
  arc: "Arc",
  vivaldi: "Vivaldi",
  chromium: "Chromium",
};

const I18N = {
  "zh-CN": {
    docTitle: "书签中枢 · 一键同步",
    brandName: "书签中枢",
    checking: "检测连接…",
    connected: "已连接书签中枢",
    disconnected: "未检测到桌面端",
    currentEyebrow: "当前浏览器账号",
    identifyingAccount: "正在识别 Google 账号…",
    noEmailAccount: "当前浏览器配置（未读取到邮箱）",
    defaultAccount: "默认账号",
    bookmarkCount: (n) => `${n} 条书签`,
    shortCount: (n) => `${n} 条`,
    profileLabel: "账号显示名称（例如：工作账号 / 个人账号）",
    profilePlaceholder: "自动使用邮箱前缀",
    syncBtn: "✦ 一键注入当前账号书签 →",
    syncingBtn: "正在注入书签…",
    autoSyncLabel: "书签变动自动联网同步（推荐）",
    syncedEyebrow: "已汇总账号",
    emptySynced: "尚未同步账号，点击上方按钮即可一键注入。",
    multiAccountHint:
      "提示：切换到其他 Chrome / Edge 账号窗口，再点一次即可汇总全部 Google 账号书签。",
    readFailed: "读取浏览器书签失败，请重试。",
    alreadySynced: (time) =>
      `已同步过本账号（上次同步：${time}），可随时再次点击一键更新。`,
    openAppHint: "请先打开桌面上的「书签中枢.app」，打开后本按钮会自动激活。",
    syncSuccess: (count, who) =>
      `✓ 已成功注入 ${count} 条书签（${who}），书签中枢已自动更新！`,
    syncFailed: (err) =>
      `注入失败：${err || "请确认「书签中枢.app」正在运行"}`,
    justNow: "刚刚",
    minutesAgo: (m) => `${m} 分钟前`,
    hoursAgo: (h) => `${h} 小时前`,
    daysAgo: (d) => `${d} 天前`,
    loadedVersion: (v) => `插件版本 v${v}`,
    langFollowDesktop: "语言：跟随桌面",
    langFollowBrowser: "语言：跟随浏览器",
    updateBanner: (loaded, disk) =>
      `检测到旧版插件（当前加载 v${loaded}，磁盘文件 v${disk}）。请打开 chrome://extensions，开启「开发者模式」并点击本扩展的刷新图标（↻）重载。`,
  },
  en: {
    docTitle: "Bookmark Hub · Quick Sync",
    brandName: "Bookmark Hub",
    checking: "Checking…",
    connected: "Connected",
    disconnected: "Desktop offline",
    currentEyebrow: "Current Account",
    identifyingAccount: "Detecting Google account…",
    noEmailAccount: "Current browser profile (no email)",
    defaultAccount: "Default Profile",
    bookmarkCount: (n) => `${n} bookmarks`,
    shortCount: (n) => `${n}`,
    profileLabel: "Display name (e.g. Work / Personal)",
    profilePlaceholder: "Defaults to email prefix",
    syncBtn: "✦ Sync Current Account →",
    syncingBtn: "Syncing bookmarks…",
    autoSyncLabel: "Auto-sync bookmark changes (recommended)",
    syncedEyebrow: "Synced Accounts",
    emptySynced: "No accounts synced yet. Click above to sync this profile.",
    multiAccountHint:
      "Tip: Switch to another Chrome / Edge profile window and click again to combine all accounts.",
    readFailed: "Failed to read browser bookmarks. Please try again.",
    alreadySynced: (time) =>
      `Already synced (last sync: ${time}). Click anytime to refresh.`,
    openAppHint:
      "Please open Bookmark Hub on your desktop first. This button activates automatically.",
    syncSuccess: (count, who) =>
      `✓ Synced ${count} bookmarks (${who}). Bookmark Hub is updated!`,
    syncFailed: (err) =>
      `Sync failed: ${err || "Make sure Bookmark Hub is running"}`,
    justNow: "just now",
    minutesAgo: (m) => `${m} min ago`,
    hoursAgo: (h) => `${h} hr ago`,
    daysAgo: (d) => `${d} d ago`,
    loadedVersion: (v) => `Ext v${v}`,
    langFollowDesktop: "Lang: Desktop",
    langFollowBrowser: "Lang: Browser",
    updateBanner: (loaded, disk) =>
      `Outdated extension loaded (v${loaded}; disk bundle v${disk}). Open chrome://extensions, enable Developer mode, and click Reload (↻).`,
  },
};

const brandNameEl = document.getElementById("brandName");
const connDot = document.getElementById("connDot");
const connText = document.getElementById("connText");
const updateBanner = document.getElementById("updateBanner");
const currentEyebrowEl = document.getElementById("currentEyebrow");
const accountEmailEl = document.getElementById("accountEmail");
const browserLabelEl = document.getElementById("browserLabel");
const bookmarkCountEl = document.getElementById("bookmarkCount");
const profileLabelEl = document.getElementById("profileLabel");
const profileInput = document.getElementById("profileInput");
const syncBtn = document.getElementById("syncBtn");
const autoSyncLabelEl = document.getElementById("autoSyncLabel");
const autoSyncCheck = document.getElementById("autoSyncCheck");
const statusMsg = document.getElementById("statusMsg");
const syncedEyebrowEl = document.getElementById("syncedEyebrow");
const syncedList = document.getElementById("syncedList");
const multiAccountHintEl = document.getElementById("multiAccountHint");
const loadedVersionText = document.getElementById("loadedVersionText");
const langSourceText = document.getElementById("langSourceText");

let activeLocale = resolveLocale(null, getBrowserLanguage());
let isConnected = false;
let retryTimer = null;
let lastStatus = null;

function getBrowserLanguage() {
  try {
    if (chrome.i18n && typeof chrome.i18n.getUILanguage === "function") {
      return chrome.i18n.getUILanguage() || "";
    }
  } catch {
    // Ignore
  }
  return (typeof navigator !== "undefined" && navigator.language) || "";
}

function resolveLocale(bridgeLocale, browserLanguage) {
  if (bridgeLocale === "zh-CN" || bridgeLocale === "en") {
    return bridgeLocale;
  }
  const normalized = String(browserLanguage || "").trim().toLowerCase();
  return normalized.startsWith("zh") ? "zh-CN" : "en";
}

function compareVersions(a, b) {
  const pa = String(a || "").replace(/^v/i, "").split(".").map(Number);
  const pb = String(b || "").replace(/^v/i, "").split(".").map(Number);
  if (pa.length < 3 || pb.length < 3 || pa.some(Number.isNaN) || pb.some(Number.isNaN)) {
    return 0;
  }
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

function dict() {
  return I18N[activeLocale] || I18N.en;
}

function applyStaticLocale(fromDesktop) {
  const d = dict();
  document.documentElement.lang = activeLocale;
  document.title = d.docTitle;
  brandNameEl.textContent = d.brandName;
  currentEyebrowEl.textContent = d.currentEyebrow;
  profileLabelEl.textContent = d.profileLabel;
  profileInput.placeholder = d.profilePlaceholder;
  if (syncBtn.dataset.syncing !== "1") {
    syncBtn.textContent = d.syncBtn;
  }
  autoSyncLabelEl.textContent = d.autoSyncLabel;
  syncedEyebrowEl.textContent = d.syncedEyebrow;
  multiAccountHintEl.textContent = d.multiAccountHint;
  langSourceText.textContent = fromDesktop ? d.langFollowDesktop : d.langFollowBrowser;
}

function renderAccounts(accounts) {
  const d = dict();
  syncedList.textContent = "";
  if (!Array.isArray(accounts) || accounts.length === 0) {
    const empty = document.createElement("div");
    empty.className = "hint";
    empty.textContent = d.emptySynced;
    syncedList.appendChild(empty);
    return;
  }
  for (const a of accounts) {
    const row = document.createElement("div");
    row.className = "synced-item";

    const left = document.createElement("span");
    const label = a.accountEmail || a.profileName || d.defaultAccount;
    const b = BROWSER_NAMES[a.browser] || a.browser || "Chrome";
    left.textContent = `✓ ${label} (${b})`;

    const right = document.createElement("span");
    right.className = "mono";
    right.textContent = d.shortCount(a.bookmarkCount || 0);

    row.appendChild(left);
    row.appendChild(right);
    syncedList.appendChild(row);
  }
}

function showMsg(kind, text) {
  statusMsg.className = `status-msg ${kind}`;
  statusMsg.textContent = text;
}

function clearMsg() {
  statusMsg.className = "status-msg";
  statusMsg.textContent = "";
}

function formatSyncTime(ts) {
  const d = dict();
  if (!ts) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return d.justNow;
  if (diffSec < 3600) return d.minutesAgo(Math.floor(diffSec / 60));
  if (diffSec < 86400) return d.hoursAgo(Math.floor(diffSec / 3600));
  return d.daysAgo(Math.floor(diffSec / 86400));
}

function renderVersionInfo(res) {
  const d = dict();
  const loaded = res && res.extensionVersion ? res.extensionVersion : "";
  const disk =
    res && res.bridge && res.bridge.diskExtensionVersion
      ? res.bridge.diskExtensionVersion
      : "";
  loadedVersionText.textContent = loaded ? d.loadedVersion(loaded) : "";
  if (loaded && disk && compareVersions(loaded, disk) < 0) {
    updateBanner.textContent = d.updateBanner(loaded, disk);
    updateBanner.classList.add("show");
  } else {
    updateBanner.textContent = "";
    updateBanner.classList.remove("show");
  }
}

function scheduleReconnectPoll() {
  if (retryTimer) return;
  retryTimer = setInterval(() => {
    if (isConnected) {
      clearInterval(retryTimer);
      retryTimer = null;
      return;
    }
    refreshStatus(true);
  }, 2500);
}

function refreshStatus(silent) {
  chrome.runtime.sendMessage({ type: "GET_STATUS" }, (res) => {
    if (!res || !res.ok) {
      if (!silent) showMsg("err", dict().readFailed);
      return;
    }

    lastStatus = res;
    const fromDesktop = Boolean(
      res.bridge && (res.bridge.locale === "zh-CN" || res.bridge.locale === "en"),
    );
    activeLocale = resolveLocale(
      res.bridge && res.bridge.locale,
      res.browserLanguage || getBrowserLanguage(),
    );
    applyStaticLocale(fromDesktop);
    const d = dict();

    const email = res.accountEmail || "";
    accountEmailEl.textContent = email || d.noEmailAccount;
    browserLabelEl.textContent = BROWSER_NAMES[res.browser] || "Google Chrome";
    bookmarkCountEl.textContent = d.bookmarkCount(res.bookmarkCount || 0);
    renderVersionInfo(res);

    if (res.prefs) {
      if (res.prefs.customLabel && !profileInput.value) {
        profileInput.value = res.prefs.customLabel;
      } else if (email && !profileInput.value) {
        profileInput.value = email.split("@")[0] || "";
      }
      autoSyncCheck.checked = res.prefs.autoSync !== false;
    }

    if (res.bridge && res.bridge.ok) {
      const wasDisconnected = !isConnected;
      isConnected = true;
      connDot.classList.add("on");
      connText.textContent = d.connected;
      syncBtn.disabled = false;
      renderAccounts(res.bridge.accounts || []);
      if (wasDisconnected && silent) {
        clearMsg();
      } else if (!silent && res.prefs && res.prefs.lastSyncAt) {
        showMsg("ok", d.alreadySynced(formatSyncTime(res.prefs.lastSyncAt)));
      }
    } else {
      isConnected = false;
      connDot.classList.remove("on");
      connText.textContent = d.disconnected;
      syncBtn.disabled = true;
      renderAccounts([]);
      showMsg("err", d.openAppHint);
      scheduleReconnectPoll();
    }
  });
}

syncBtn.addEventListener("click", () => {
  const d = dict();
  syncBtn.disabled = true;
  syncBtn.dataset.syncing = "1";
  syncBtn.textContent = d.syncingBtn;
  chrome.runtime.sendMessage(
    { type: "SYNC_NOW", customLabel: profileInput.value.trim() },
    (res) => {
      syncBtn.disabled = false;
      syncBtn.dataset.syncing = "0";
      syncBtn.textContent = dict().syncBtn;
      if (res && res.ok) {
        const who = res.accountEmail || res.profileName;
        showMsg("ok", dict().syncSuccess(res.bookmarkCount, who));
        refreshStatus(true);
      } else {
        showMsg("err", dict().syncFailed(res && res.error));
      }
    },
  );
});

autoSyncCheck.addEventListener("change", () => {
  chrome.runtime.sendMessage({
    type: "SET_AUTO_SYNC",
    enabled: autoSyncCheck.checked,
  });
});

applyStaticLocale(false);
connText.textContent = dict().checking;
accountEmailEl.textContent = dict().identifyingAccount;
refreshStatus(false);
