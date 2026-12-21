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
    empty.textContent = "尚未同步账号，点击上方按钮即可一键注入。";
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
    right.textContent = `${a.bookmarkCount || 0} 条`;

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
        showMsg(
          "ok",
          `已同步过本账号（上次同步：${formatSyncTime(res.prefs.lastSyncAt)}），可随时再次点击一键更新。`,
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
  syncBtn.textContent = "正在注入书签…";
  chrome.runtime.sendMessage(
    { type: "SYNC_NOW", customLabel: profileInput.value.trim() },
    (res) => {
      syncBtn.disabled = false;
      syncBtn.textContent = "✦ 一键注入当前账号书签 →";
      if (res && res.ok) {
        const who = res.accountEmail || res.profileName;
        showMsg(
          "ok",
          `✓ 已成功注入 ${res.bookmarkCount} 条书签（${who}），书签中枢已自动更新！`,
        );
        refreshStatus(true);
      } else {
        showMsg(
          "err",
          `注入失败：${(res && res.error) || "请确认「书签中枢.app」正在运行"}`,
        );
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

refreshStatus(false);
