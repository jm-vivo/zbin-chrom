# 桌面端与浏览器插件共用发布验收清单

> 关联 Issue：#41（B01 · 建立桌面与插件共用的发布验收清单）、#16（Chrome 工具栏图标防回归）
> 设计与命名基准：[DESIGN_SYSTEM.md](./DESIGN_SYSTEM.md) · 色彩单一事实源：[theme.json](../theme.json) · 图标母版：[assets/icon.svg](../assets/icon.svg)

每次桌面端或浏览器插件发布前，均须完成以下**自动化校验**与**人工双场景（新装 + 原地升级）验收**。

---

## 1. 版本与兼容性记录（每次发版填写）

| 字段 | 值 / 来源 | 是否要求同号 |
|---|---|---|
| 发布日期 | `YYYY-MM-DD` | — |
| 桌面端版本 | `nsh.json` → `version`（当前 `0.1.0`） | 否 |
| 同步协议版本 | `EXTENSION_SCHEMA_VERSION`（当前 `1`） | — |
| 最低兼容插件版本 | `MIN_COMPATIBLE_EXTENSION_VERSION`（当前 `0.2.0`） | — |
| 插件内嵌 / 磁盘文件版本 | `extension/manifest.json` → `version`（当前 `0.2.3`） | 否 |
| 浏览器实际加载版本（升级前） | 例如 `0.2.0` 或「未上报（旧版）」 | — |
| 浏览器实际加载版本（重载后） | 须与插件磁盘文件版本一致（`0.2.3`） | — |

> **说明**：桌面端与插件端版本号独立演进，不要求同号；但系统必须能分别记录「插件磁盘文件版本」与「浏览器实际加载版本」，在旧版加载或未上报版本时明确引导重载。

---

## 2. 自动化回归检查（发版必跑）

在仓库根目录执行：

```bash
node --check extension/background.js && node --check extension/popup.js
nsh check .
nsh test
```

必须全部通过，且覆盖以下自动防回归断言（见 [src/core/extension-bundle.test.ts](../src/core/extension-bundle.test.ts)、[src/core/extension-compat.test.ts](../src/core/extension-compat.test.ts)、[Locale.test.tsx](../Locale.test.tsx)）：

- [ ] `extension/` 磁盘文件（`manifest.json`、`background.js`、`popup.html`、`popup.js`、`_locales/zh_CN/messages.json`、`_locales/en/messages.json`）与 `src/core/extension-bundle.ts` 内嵌内容逐字节一致。
- [ ] `extension/icon128.png` 与 `EXTENSION_ICON_PNG_BASE64` 的 SHA-256 完全一致，且为合法 PNG。
- [ ] `nsh.json` 版本号与 `DESKTOP_APP_VERSION` 一致；`extension/manifest.json` 为合法 MV3 且版本号与 `EXTENSION_BUNDLE_VERSION` 一致。
- [ ] `extension/popup.html` 与 `extension/background.js` 匹配 `theme.json` 浅蓝白 / 深蓝灰主题色与徽章色（`#2F66F6`、`#EAF1FC`、`#FFFFFF`、`#111827`、`#1E293B`、`#60A5FA`），弹窗引用 `icon128.png`，不包含已废弃色值（`#083884`、`#F8F2E4`、`#D4C7AA`、`#FBF7EC`）。
- [ ] `extension/_locales/zh_CN/messages.json` 与 `en/messages.json`、`extension/popup.js` 中英字典、`locales/zh-CN.yml` 与 `locales/en.yml` 的键集合严格一致。
- [ ] `docs/DESIGN_SYSTEM.md` 关键主题 Token 与 `theme.json` 一致。
- [ ] 桌面端 `zh-CN` / `en` 在最小窗口宽度 `860 × 520` 下无溢出、无未翻译键、无英文模式下残余中文。

---

## 3. 跨载体视觉与图标一致性验收矩阵

在 **普通屏（1x）** 与 **Retina 高分屏（2x）** 下分别核对以下 5 个位置，均须为同一款「蓝底渐变白书签 + 四角星」图标且无模糊、裁切或旧星标残留：

| 位置 | 检查项 | 普通屏（1x） | 高分屏（2x） |
|---|---|---|---|
| macOS Dock / 应用图标 | 图标来自 `assets/icon.png`（1024×1024），圆角与边缘锐利 | [ ] | [ ] |
| 桌面主窗口侧边栏左上角 | `sidebar-brand-logo` 渲染 `assets/icon.svg`，清晰居中、无旧色块 | [ ] | [ ] |
| 浏览器工具栏（固定后） | 固定「书签中枢 / Bookmark Hub」后显示新版书签图标；无旧四角星（#16） | [ ] | [ ] |
| 插件弹窗（Popup） | 左上角 `icon128.png` 清晰；顶栏与按钮为浅蓝白主色 `#2F66F6`；深色系统下正常切换深蓝灰主题 | [ ] | [ ] |
| 扩展管理页（`chrome://extensions`） | 卡片图标清晰；版本号等于 `extension/manifest.json`；名称与描述随浏览器语言正确显示 | [ ] | [ ] |

---

## 4. 场景 A：全新安装验收

- [ ] 全新用户目录首次启动桌面应用，点击「来源管理 → 打开同步插件文件夹」，确认生成 `${dataDir}/chrome-extension/`，包含 `_locales/` 与 `icon128.png`。
- [ ] 在 Chrome（或 Edge / Brave / Arc）打开 `chrome://extensions`，开启「开发者模式」，拖入 `chrome-extension` 文件夹安装并固定到工具栏。
- [ ] 核对以上 5 个位置的图标（1x 与 2x）、名称与配色一致。
- [ ] 点击插件图标，确认弹窗显示「已连接书签中枢 / Connected」、版本号 `v0.2.3`，点击「一键注入」后工具栏短暂出现 `#2F66F6` 底色 `✓` 徽章。
- [ ] 桌面「来源管理」页显示对应账号，且 `插件文件 v0.2.3 · 已加载 v0.2.3`，**不出现**旧版重载警告。

---

## 5. 场景 B：旧版原地升级验收（关联 #16 防回归）

- [ ] 准备已安装旧版插件（如 `0.2.0` 或更早未上报版本号扩展）并固定到工具栏的浏览器 Profile，配置好自定义账号显示名称与自动同步开关。
- [ ] 保持原有安装目录，启动新版桌面应用并刷新 `${dataDir}/chrome-extension/` 文件（不要先卸载扩展）。
- [ ] 未重载扩展前打开桌面「来源管理」：
  - [ ] 区分展示「插件文件 vX」与「已加载 vY / 未上报（旧版）」。
  - [ ] 显示明确的重载引导（`chrome://extensions` → 开启「开发者模式」→ 点击刷新图标 `↻`）。
  - [ ] 对应旧版来源卡片显示「需重载 / Reload」标记。
- [ ] 打开插件弹窗（若加载的是 `0.2.3` 之前但含版本检查的旧版，或升级后再升级），核对重载提示清晰可读。
- [ ] 在 `chrome://extensions` 点击刷新（↻）重载扩展：
  - [ ] 工具栏固定图标、扩展管理页图标、弹窗左上角图标立即全部一致为新版书签图标（无旧星标残留）。
  - [ ] **保留**原有账号显示名称与自动同步开关状态。
  - [ ] 再次同步后，桌面端重载警告与「需重载」标记自动消失，版本更新为当前磁盘版本。
  - [ ] 手动同步、自动同步及工具栏 `✓` 徽章均正常。

---

## 6. 语言切换与回退规则验收

- [ ] 桌面端切换「设置 → 常规与备份 → 界面语言」为 `English`，保持桌面运行，重新打开插件弹窗：
  - [ ] 弹窗跟随切换为 `en`（`Bookmark Hub`、`Connected`、`Synced Accounts` 等），底栏显示 `Lang: Desktop`。
  - [ ] 无残留未翻译中文文案。
- [ ] 桌面端切回 `简体中文`，重新打开插件弹窗：
  - [ ] 弹窗跟随切换为 `zh-CN`（`书签中枢`、`已连接书签中枢`、`已汇总账号` 等），底栏显示 `语言：跟随桌面`。
- [ ] 退出桌面端（离线状态），在中文与英文浏览器 UI 下分别打开插件弹窗：
  - [ ] 中文浏览器（`zh*`）回退为 `zh-CN`，底栏显示 `语言：跟随浏览器`。
  - [ ] 英文或其他语言浏览器回退为 `en`，底栏显示 `Lang: Browser`。
- [ ] `chrome://extensions` 与工具栏悬停提示随浏览器 UI 语言正确切换（验证 `_locales/zh_CN` 与 `_locales/en`）。

---

## 7. 发布签收记录

- 验收人：________________
- 桌面构建号 / Commit：________________
- 浏览器与版本（Chrome / Edge / Brave / Arc）：________________
- 显示器（1x 普通屏 / 2x Retina）：________________
- 结论：[ ] 通过，可发布 / [ ] 退回修复（附截图与复现步骤）
