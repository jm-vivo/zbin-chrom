const BROWSER_NAMES = {
  chrome: "Google Chrome",
  edge: "Microsoft Edge",
  brave: "Brave Browser",
  arc: "Arc",
  vivaldi: "Vivaldi",
  chromium: "Chromium",
};

const connDot = document.getElementById("connDot");
const connText = document.getElementById("connText");
const accountEmailEl = document.getElementById("accountEmail");
const browserLabelEl = document.getElementById("browserLabel");
const bookmarkCountEl = document.getElementById("bookmarkCount");
const profileInput = document.getElementById("profileInput");
const syncBtn = document.getElementById("syncBtn");
const syncLabel = document.getElementById("syncLabel");
const autoSyncCheck = document.getElementById("autoSyncCheck");
const statusMsg = document.getElementById("statusMsg");
const accountsCard = document.getElementById("accounts");
const accountCount = document.getElementById("accountCount");
const accountRow = document.getElementById("accountRow");
const syncedList = document.getElementById("syncedList");
const accountsHint = document.getElementById("accountsHint");
const xAuto = document.getElementById("xAuto");
let xAllowed = false;
const xBtn = document.getElementById("xBtn");
const xSyncBtn = document.getElementById("xSyncBtn");
const xOrigin = "https://x.com/*";
const xReloadBtn = document.getElementById("xReloadBtn");
const xHint = document.getElementById("xHint");
const xStatus = document.getElementById("xStatus");
let prefsLoaded = false;
let xTabId = null;
let xUnavailable = "";
let xRunning = false;

// An unpacked popup can be newer than both the running worker and its permissions.
// Opening the bookmarks URL works independently of either one.
function updateX(x, bridge) {
  const { permissions, optional_host_permissions } = chrome.runtime.getManifest();
  const needsReload = !x?.incremental || !optional_host_permissions?.includes(xOrigin) ||
    !permissions.includes("activeTab") || !permissions.includes("scripting");
  xReloadBtn.hidden = !needsReload;
  xAuto.disabled = needsReload;
  xAuto.checked = !needsReload && x.auto !== false;
  xAllowed = !!x?.allowed;
  xTabId = needsReload ? null : x.tabId ?? null;
  xUnavailable = needsReload ? "请先重新加载插件，再点开插件同步。"
    : !bridge?.ok ? "打开桌面端「书签中枢」后即可同步。"
    : !bridge.xBookmarks ? "请更新并重启桌面端，以支持 X 书签同步。" : "";
  renderX(needsReload ? null : x.status);
}

function renderX(status) {
  xRunning = xReloadBtn.hidden && !!status?.running;
  xBtn.hidden = xTabId !== null;
  xSyncBtn.disabled = !xRunning && !!xUnavailable;
  xSyncBtn.textContent = xRunning ? "停止同步" : "同步 X 书签历史";
  xHint.textContent = xRunning
    ? "正在同步，请保留书签页。可关闭弹窗，稍后查看进度。"
    : xUnavailable || (xAuto.checked && !xAllowed ? "自动同步待授权。点同步并允许访问 x.com 后生效。"
    : xTabId !== null ? "仅同步新增、变更和未完成的书签。" : "首次同步后按账号自动检查新增书签。");
  const count = status?.handle
    ? `@${status.handle} · ${status.auto ? "自动" : "手动"} · 已同步 ${status.count} 条` : "";
  const stats = status?.added != null
    ? `新增 ${status.added} · 更新 ${status.updated} · 跳过 ${status.skipped} · 失败 ${status.failed}` : "";
  const last = status?.lastSuccess ? "上次成功 " + formatSyncTime(status.lastSuccess) : "";
  xStatus.textContent = [[count, last].filter(Boolean).join(" · "), stats, status?.error || status?.note].filter(Boolean).join("\n");
  xStatus.className = status?.error ? "err" : "";
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "session" && changes.xSync) renderX(changes.xSync.newValue);
});

xReloadBtn.addEventListener("click", () => {
  try {
    chrome.runtime.reload();
  } catch {
    xHint.textContent = "请在浏览器的扩展管理页重新加载「书签中枢」。";
  }
});

xBtn.addEventListener("click", () => chrome.tabs.create({ url: "https://x.com/i/bookmarks" }));

xAuto.addEventListener("change", async () => {
  xAuto.disabled = true;
  if (xAuto.checked && !xAllowed) {
    xAllowed = await chrome.permissions.request({ origins: [xOrigin] }).catch(() => false);
    if (!xAllowed) xAuto.checked = false;
  }
  const result = await chrome.runtime.sendMessage({ type: "SET_X_AUTO", enabled: xAuto.checked }).catch(() => null);
  refreshStatus();
  if (!result?.ok) xStatus.textContent = "保存失败，请重新打开插件。";
});

xSyncBtn.addEventListener("click", async () => {
  xSyncBtn.disabled = true;
  xStatus.textContent = "";
  const type = xRunning ? "STOP_X_SYNC" : "START_X_SYNC";
  const tabId = xTabId;
  if (!xRunning && !xAllowed && (tabId === null || xAuto.checked)) {
    // activeTab only covers the current tab. Ask on a user gesture before opening another.
    const granted = await chrome.permissions.request({ origins: [xOrigin] }).catch(() => false);
    xAllowed = granted;
    if (!granted && tabId === null) {
      xStatus.textContent = "未获 x.com 访问权限。可点「打开 X 书签」，在书签页点开插件直接同步。";
      xStatus.className = "err";
      xSyncBtn.disabled = false;
      return;
    }
  }
  const result = await chrome.runtime.sendMessage({ type, tabId }).catch(() => null);
  if (!result?.ok) {
    updateX(null);
    xStatus.textContent = "插件未响应，请重新加载后再试。";
    xStatus.className = "err";
  }
});

// Chrome keeps the installed manifest in memory even after an unpacked popup
// has changed on disk. Use the packaged paths for the already pinned button.
async function refreshToolbarIcon() {
  const response = await fetch("manifest.json");
  const { action } = await response.json();
  await chrome.action.setIcon({ path: action.default_icon });
}

function formatShortProfileId(profileId) {
  if (!profileId || typeof profileId !== "string") return "";
  const cleaned = profileId.trim().toLowerCase();
  const stripped = cleaned
    .replace(/^(?:prof|profile)[_-]+/, "")
    .replace(/[^a-z0-9]/g, "");
  return (stripped || cleaned.replace(/[^a-z0-9]/g, "")).slice(0, 8);
}

function renderAccounts(accounts, current) {
  syncedList.replaceChildren();
  accountCount.textContent = accounts.length;
  accountsHint.textContent = accounts.length
    ? "添加账号时，请在对应的浏览器窗口打开插件并同步。"
    : "首次同步后，你可以在这里查看已接入的账号。";

  for (const account of accounts) {
    const row = accountRow.content.firstElementChild.cloneNode(true);
    const name = row.querySelector(".synced-name");
    const shortId = formatShortProfileId(account.profileId);
    name.textContent = (account.accountEmail || account.profileName || "默认账号") + (shortId ? ` · #${shortId}` : "");
    name.title = name.textContent;
    row.querySelector(".dot").dataset.browser = account.browser;
    row.querySelector(".browser").textContent = BROWSER_NAMES[account.browser] || account.browser;
    row.querySelector(".count").textContent = `${account.bookmarkCount || 0} 条`;
    row.querySelector(".current-badge").hidden = !current.profileId ||
      account.profileId !== current.profileId || account.browser !== current.browser;
    syncedList.appendChild(row);
  }
}

function showMsg(kind, text) {
  statusMsg.className = kind;
  statusMsg.textContent = text;
}

function formatSyncTime(ts) {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "刚刚";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  return `${Math.floor(diffSec / 86400)} 天前`;
}

function refreshStatus(afterSync = false) {
  chrome.runtime.sendMessage({ type: "GET_STATUS" }, (res) => {
    if (chrome.runtime.lastError || !res?.ok) {
      updateX(null);
      connText.textContent = "无法读取账号";
      accountEmailEl.textContent = "当前浏览器账号";
      showMsg("err", "读取浏览器书签失败，请重新打开插件。");
      return;
    }

    const email = res.accountEmail || "";
    accountEmailEl.textContent = email || "当前浏览器配置";
    accountEmailEl.title = accountEmailEl.textContent;
    const shortId = formatShortProfileId(res.profileId);
    browserLabelEl.textContent = (BROWSER_NAMES[res.browser] || "Google Chrome") + (shortId ? ` · #${shortId}` : "");
    bookmarkCountEl.textContent = `${res.bookmarkCount || 0} 条书签`;

    // Reconnecting must not overwrite edits made while the desktop app was offline.
    if (res.prefs && !prefsLoaded) {
      profileInput.value = res.prefs.customLabel || email.split("@")[0];
      autoSyncCheck.checked = res.prefs.autoSync !== false;
      prefsLoaded = true;
    }

    const connected = Boolean(
      res.bridge && res.bridge.ok === true && res.bridge.app === "zbin-chrom",
    );
    updateX(res.x, res.bridge);
    connDot.classList.toggle("on", connected);
    connText.textContent = connected ? "已连接桌面端" : "桌面端未连接";
    syncBtn.disabled = !connected;
    accountsCard.hidden = !connected;
    if (!connected) {
      showMsg("err", "请打开桌面端「书签中枢」，插件会自动连接。");
      setTimeout(refreshStatus, 2500);
      return;
    }

    renderAccounts(res.bridge.accounts || [], res);
    const isDisconnected = Boolean(res.accountDisconnected);
    syncLabel.textContent = isDisconnected
      ? "重新连接并同步书签"
      : "同步当前账号书签";
    syncBtn.dataset.reconnect = isDisconnected ? "1" : "0";
    if (!afterSync) {
      if (isDisconnected) {
        showMsg("warn", "此账号已在桌面端断开，不会自动同步。点击上方按钮可重新连接并同步书签。");
      } else if (res.prefs?.lastError) {
        const when = res.prefs.lastErrorAt
          ? `（${formatSyncTime(res.prefs.lastErrorAt)}）`
          : "";
        showMsg("err", `上次同步失败${when}：${res.prefs.lastError}`);
      } else {
        const lastSync = res.prefs?.lastSyncAt;
        showMsg("", lastSync ? `上次收到 · ${formatSyncTime(lastSync)}` : "");
      }
    }
  });
}

syncBtn.addEventListener("click", () => {
  const manualReconnect = syncBtn.dataset.reconnect === "1";
  syncBtn.disabled = true;
  syncBtn.setAttribute("aria-busy", "true");
  syncLabel.textContent = manualReconnect ? "正在重新连接…" : "正在同步…";
  showMsg("", "");
  chrome.runtime.sendMessage(
    {
      type: "SYNC_NOW",
      customLabel: profileInput.value.trim(),
      manualReconnect,
    },
    (res) => {
      syncBtn.disabled = false;
      syncBtn.removeAttribute("aria-busy");
      syncLabel.textContent = "同步当前账号书签";
      if (res?.ok) {
        if (res.migration?.status === "needs_review") showMsg("err", "同步成功，请在桌面端「来源」确认旧配置归属。");
        else showMsg("ok", `已同步 ${res.bookmarkCount} 条书签`);
        refreshStatus(true);
      } else if (res?.disconnected) {
        showMsg("warn", "此账号已在桌面端断开，未自动同步。如需恢复请点击「重新连接并同步书签」。");
        refreshStatus(true);
      } else {
        showMsg("err", `同步失败：${res?.error || "请确认桌面端已打开"}`);
      }
    },
  );
});

autoSyncCheck.addEventListener("change", () => {
  const nextEnabled = autoSyncCheck.checked;
  const prevEnabled = !nextEnabled;
  autoSyncCheck.disabled = true;
  chrome.runtime.sendMessage(
    {
      type: "SET_AUTO_SYNC",
      enabled: nextEnabled,
    },
    (res) => {
      autoSyncCheck.disabled = false;
      if (chrome.runtime.lastError || !res || !res.ok) {
        autoSyncCheck.checked = prevEnabled;
        const reason =
          (chrome.runtime.lastError && chrome.runtime.lastError.message) ||
          (res && res.error) ||
          "保存失败";
        showMsg("err", `切换「自动发送更新」失败，已恢复原状态：${reason}`);
        return;
      }
      showMsg(
        "ok",
        nextEnabled
          ? "已开启「自动发送更新」。桌面端是否展示仍由「在书签库中显示」控制。"
          : "已关闭「自动发送更新」，不再自动推送新快照；已发送内容仍可在桌面端管理。",
      );
    },
  );
});

if (chrome.action?.setIcon) {
  refreshToolbarIcon().catch((error) => console.warn("工具栏图标更新失败", error));
}
refreshStatus();
