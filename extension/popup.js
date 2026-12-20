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
const profileIdLabelEl = document.getElementById("profileIdLabel");
const bookmarkCountEl = document.getElementById("bookmarkCount");
const profileInput = document.getElementById("profileInput");
const syncBtn = document.getElementById("syncBtn");
const autoSyncCheck = document.getElementById("autoSyncCheck");
const statusMsg = document.getElementById("statusMsg");
const syncedList = document.getElementById("syncedList");

let isConnected = false;
let retryTimer = null;
let currentProfileId = "";

function formatShortProfileId(profileId) {
  if (!profileId || typeof profileId !== "string") return "";
  const cleaned = profileId.trim().toLowerCase();
  const stripped = cleaned
    .replace(/^(?:prof|profile)[_-]+/, "")
    .replace(/[^a-z0-9]/g, "");
  return (stripped || cleaned.replace(/[^a-z0-9]/g, "")).slice(0, 8);
}

function renderAccounts(accounts) {
  syncedList.textContent = "";
  if (!Array.isArray(accounts) || accounts.length === 0) {
    const empty = document.createElement("div");
    empty.className = "hint";
    empty.textContent = "尚未同步配置，点击上方按钮即可一键注入。";
    syncedList.appendChild(empty);
    return;
  }

  const baseLabels = accounts.map(
    (a) => a.accountEmail || a.profileName || "默认账号",
  );

  for (let i = 0; i < accounts.length; i += 1) {
    const a = accounts[i];
    const row = document.createElement("div");
    row.className = "synced-item";

    const left = document.createElement("span");
    const label = baseLabels[i];
    const isDuplicateLabel =
      baseLabels.indexOf(label) !== baseLabels.lastIndexOf(label);
    const shortId = formatShortProfileId(a.profileId);
    const tags = [];
    if ((!a.accountEmail || isDuplicateLabel) && shortId) {
      tags.push(`#${shortId}`);
    }
    if (a.isLegacy) {
      tags.push("旧版");
    }
    if (currentProfileId && a.profileId && a.profileId === currentProfileId) {
      tags.push("当前");
    }
    const suffix = tags.length > 0 ? ` [${tags.join(" · ")}]` : "";
    const b = BROWSER_NAMES[a.browser] || a.browser || "Chrome";
    left.textContent = `✓ ${label}${suffix}（${b}）`;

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

    currentProfileId = res.profileId || (res.prefs && res.prefs.profileId) || "";
    const shortId = formatShortProfileId(currentProfileId);
    const email = res.accountEmail || "";
    accountEmailEl.textContent = email || "当前浏览器配置（未读取到邮箱）";
    browserLabelEl.textContent = BROWSER_NAMES[res.browser] || "Google Chrome";
    if (profileIdLabelEl) {
      profileIdLabelEl.textContent = shortId ? `配置 #${shortId}` : "配置 #--------";
    }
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
      if (res.bridge.pendingMigrationsCount > 0 && !silent) {
        showMsg(
          "warn",
          `检测到 ${res.bridge.pendingMigrationsCount} 项旧版同步快照待核对（已保留备份，未自动合并），请在桌面端「来源管理」中确认。`,
        );
      } else if (wasDisconnected && silent) {
        clearMsg();
      } else if (!silent && res.prefs && res.prefs.lastSyncAt) {
        showMsg(
          "ok",
          `已同步过本配置（上次同步：${formatSyncTime(res.prefs.lastSyncAt)}），可随时再次点击一键更新。`,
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
      syncBtn.textContent = "✦ 一键注入当前配置书签 →";
      if (res && res.ok) {
        const shortId = formatShortProfileId(res.profileId);
        const who =
          res.accountEmail ||
          (shortId ? `${res.profileName} (#${shortId})` : res.profileName);
        if (res.migration && res.migration.status === "needs_review") {
          showMsg(
            "warn",
            `✓ 已同步 ${res.bookmarkCount} 条书签（${who}）。检测到旧版快照存在歧义，已保留备份副本且未自动合并，请在桌面端「来源管理」中核对。`,
          );
        } else if (res.migration && res.migration.status === "migrated") {
          showMsg(
            "ok",
            `✓ 已成功注入 ${res.bookmarkCount} 条书签（${who}），并已安全升级旧版快照（原始副本已备份）！`,
          );
        } else {
          showMsg(
            "ok",
            `✓ 已成功注入 ${res.bookmarkCount} 条书签（${who}），书签中枢已自动更新！`,
          );
        }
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
  chrome.runtime.sendMessage({
    type: "SET_AUTO_SYNC",
    enabled: autoSyncCheck.checked,
  });
});

refreshStatus(false);
