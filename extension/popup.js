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
let retryTimer = null;

function renderAccounts(accounts) {
  syncedList.textContent = "";
  if (!Array.isArray(accounts) || accounts.length === 0) {
    const empty = document.createElement("div");
    empty.className = "hint";
    empty.textContent = "桌面端尚未接收账号快照，点击上方按钮即可发送。";
    syncedList.appendChild(empty);
    return;
  }
  for (const a of accounts) {
    const row = document.createElement("div");
    row.className = "synced-item";

    const left = document.createElement("span");
    const label = a.accountEmail || a.profileName || "默认账号";
    const b = BROWSER_NAMES[a.browser] || a.browser || "Chrome";
    left.textContent = `✓ ${label}（${b}）`;

    const right = document.createElement("span");
    right.className = "mono";
    const receivedTs = a.receivedAt || a.syncedAt || 0;
    right.textContent = receivedTs
      ? `${a.bookmarkCount || 0} 条 · 接收于 ${formatSyncTime(receivedTs)}`
      : `${a.bookmarkCount || 0} 条`;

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
      connDot.classList.add("on");
      connText.textContent = "已连接书签中枢";
      syncBtn.disabled = false;
      renderAccounts(res.bridge.accounts || []);
      if (wasDisconnected && silent) {
        clearMsg();
      } else if (!silent && res.prefs && res.prefs.lastSyncAt) {
        const autoOff = res.prefs.autoSync === false;
        showMsg(
          "ok",
          autoOff
            ? `上次发送：${formatSyncTime(res.prefs.lastSyncAt)}（自动发送已关闭）。新增书签后请点击「同步当前账号书签」。`
            : `上次发送：${formatSyncTime(res.prefs.lastSyncAt)}，可随时点击「同步当前账号书签」重新发送。`,
        );
      }
    } else {
      isConnected = false;
      connDot.classList.remove("on");
      connText.textContent = "未检测到桌面端";
      syncBtn.disabled = true;
      showMsg("err", "请先打开桌面上的「书签中枢.app」，打开后本按钮会自动激活。");
      scheduleReconnectPoll();
    }
  });
}

syncBtn.addEventListener("click", () => {
  syncBtn.disabled = true;
  syncBtn.textContent = "正在发送书签…";
  chrome.runtime.sendMessage(
    { type: "SYNC_NOW", customLabel: profileInput.value.trim() },
    (res) => {
      syncBtn.disabled = false;
      syncBtn.textContent = "✦ 同步当前账号书签 →";
      if (res && res.ok) {
        const who = res.accountEmail || res.profileName;
        showMsg(
          "ok",
          `✓ 已发送 ${res.bookmarkCount} 条书签（${who}），桌面端已接收并更新搜索结果！`,
        );
        refreshStatus(true);
      } else {
        showMsg(
          "err",
          `发送失败：${(res && res.error) || "请确认「书签中枢.app」正在运行"}`,
        );
      }
    },
  );
});

autoSyncCheck.addEventListener("change", () => {
  const enabled = autoSyncCheck.checked;
  chrome.runtime.sendMessage(
    {
      type: "SET_AUTO_SYNC",
      enabled,
    },
    () => {
      if (isConnected) {
        showMsg(
          "ok",
          enabled
            ? "已开启书签变动自动发送到本机。"
            : "已关闭自动发送。新增或修改书签后，请点击「同步当前账号书签」手动发送。",
        );
      }
    },
  );
});

refreshStatus(false);
