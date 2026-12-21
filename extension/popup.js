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
const autoSyncCheck = document.getElementById("autoSyncCheck");
const statusMsg = document.getElementById("statusMsg");
const syncedList = document.getElementById("syncedList");

let isConnected = false;
let accountDisconnected = false;
let retryTimer = null;

function renderAccounts(accounts, disconnectedSources) {
  syncedList.textContent = "";
  const hasAccounts = Array.isArray(accounts) && accounts.length > 0;
  const hasDisconnected =
    Array.isArray(disconnectedSources) && disconnectedSources.length > 0;
  if (!hasAccounts && !hasDisconnected) {
    const empty = document.createElement("div");
    empty.className = "hint";
    empty.textContent = "尚未同步账号，点击上方按钮即可一键注入。";
    syncedList.appendChild(empty);
    return;
  }
  if (hasAccounts) {
    for (const a of accounts) {
      const row = document.createElement("div");
      row.className = "synced-item";

      const left = document.createElement("span");
      const label = a.accountEmail || a.profileName || "默认账号";
      const b = BROWSER_NAMES[a.browser] || a.browser || "Chrome";
      left.textContent = `✓ ${label}（${b}）`;

      const right = document.createElement("span");
      right.className = "mono";
      right.textContent = `${a.bookmarkCount || 0} 条`;

      row.appendChild(left);
      row.appendChild(right);
      syncedList.appendChild(row);
    }
  }
  if (hasDisconnected) {
    for (const d of disconnectedSources) {
      const row = document.createElement("div");
      row.className = "synced-item";

      const left = document.createElement("span");
      const label = d.accountEmail || d.profileName || d.sourceId || "默认账号";
      const b = BROWSER_NAMES[d.browser] || d.browser || "Chrome";
      left.textContent = `○ ${label}（${b}）`;

      const right = document.createElement("span");
      right.className = "hint";
      right.textContent = "已断开";

      row.appendChild(left);
      row.appendChild(right);
      syncedList.appendChild(row);
    }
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
  if (!ts) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "刚刚";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  return `${Math.floor(diffSec / 86400)} 天前`;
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
      if (!silent) showMsg("err", "读取浏览器书签失败，请重试。");
      return;
    }

    const email = res.accountEmail || "";
    accountEmailEl.textContent = email || "当前浏览器配置（未读取到邮箱）";
    browserLabelEl.textContent = BROWSER_NAMES[res.browser] || "Google Chrome";
    bookmarkCountEl.textContent = `${res.bookmarkCount || 0} 条书签`;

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
      accountDisconnected = Boolean(res.accountDisconnected);
      syncBtn.disabled = false;
      renderAccounts(
        res.bridge.accounts || [],
        res.bridge.disconnectedSources || [],
      );
      if (accountDisconnected) {
        connDot.classList.remove("on");
        connText.textContent = res.serverDisconnected
          ? "已断开此账号"
          : "自动同步已暂停";
        syncBtn.textContent = "✦ 重新连接并同步书签 →";
        showMsg(
          "warn",
          res.serverDisconnected
            ? "此账号已在桌面端断开连接，自动同步已停止。如需恢复，请点击上方按钮重新连接。"
            : "自动同步已暂停，点击上方按钮可重新连接并恢复同步。",
        );
      } else {
        connDot.classList.add("on");
        connText.textContent = "已连接书签中枢";
        syncBtn.textContent = "✦ 一键注入当前账号书签 →";
        if (wasDisconnected && silent) {
          clearMsg();
        } else if (!silent && res.prefs && res.prefs.lastSyncAt) {
          showMsg(
            "ok",
            `已同步过本账号（上次同步：${formatSyncTime(res.prefs.lastSyncAt)}），可随时再次点击一键更新。`,
          );
        }
      }
    } else {
      isConnected = false;
      accountDisconnected = Boolean(res.accountDisconnected);
      connDot.classList.remove("on");
      connText.textContent = "未检测到桌面端";
      syncBtn.disabled = true;
      syncBtn.textContent = accountDisconnected
        ? "✦ 重新连接并同步书签 →"
        : "✦ 一键注入当前账号书签 →";
      showMsg("err", "请先打开桌面上的「书签中枢.app」，打开后本按钮会自动激活。");
      scheduleReconnectPoll();
    }
  });
}

syncBtn.addEventListener("click", () => {
  const reconnecting = accountDisconnected;
  syncBtn.disabled = true;
  syncBtn.textContent = reconnecting ? "正在重新连接…" : "正在注入书签…";
  chrome.runtime.sendMessage(
    {
      type: "SYNC_NOW",
      customLabel: profileInput.value.trim(),
      manualReconnect: true,
    },
    (res) => {
      syncBtn.disabled = false;
      if (res && res.ok) {
        accountDisconnected = false;
        syncBtn.textContent = "✦ 一键注入当前账号书签 →";
        const who = res.accountEmail || res.profileName;
        showMsg(
          "ok",
          reconnecting || res.reconnected
            ? `✓ 已重新连接并同步 ${res.bookmarkCount} 条书签（${who}），自动同步已恢复！`
            : `✓ 已成功注入 ${res.bookmarkCount} 条书签（${who}），书签中枢已自动更新！`,
        );
        refreshStatus(true);
      } else if (res && res.disconnected) {
        accountDisconnected = true;
        syncBtn.textContent = "✦ 重新连接并同步书签 →";
        showMsg(
          "warn",
          "此账号已在桌面端断开连接，自动同步已停止。请点击按钮重新连接或前往桌面端恢复。",
        );
      } else {
        syncBtn.textContent = accountDisconnected
          ? "✦ 重新连接并同步书签 →"
          : "✦ 一键注入当前账号书签 →";
        showMsg(
          "err",
          `注入失败：${(res && res.error) || "请确认「书签中枢.app」正在运行"}`,
        );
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

refreshStatus(false);
