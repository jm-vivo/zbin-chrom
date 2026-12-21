# 书签中枢（Bookmark Hub / zbin-chrom）设计系统规范

> **唯一视觉事实源（Single Source of Truth）**：所有色值以 [theme.json](../theme.json) 为准，所有品牌图标以 [assets/icon.svg](../assets/icon.svg) 为源母版，桌面与插件共用的发布验收流程见 [RELEASE_CHECKLIST.md](./RELEASE_CHECKLIST.md)。
>
> **状态**：现行规范（浅蓝白 × 深蓝灰双主题；早期「蓝晒藏书馆 `#083884` / `#F8F2E4`」方案已废弃，禁止在新界面、弹窗、说明文案或图标中继续引用）。

---

## 1. 品牌标识与命名规范

### 1.1 中英文品牌名称

| 场景 | 简体中文（`zh-CN`） | English（`en`） | 配置 / 资产位置 |
|---|---|---|---|
| 桌面应用名 | `书签中枢` | `Bookmark Hub` | [nsh.json](../nsh.json) `localizedNames`、`locales/zh-CN.yml`、`locales/en.yml` |
| 桌面副标题 | `跨浏览器统一书签管理` | `Unified Chromium Bookmark Manager` | `locales/zh-CN.yml`、`locales/en.yml` |
| 扩展名称 | `书签中枢 · 多账号一键同步` | `Bookmark Hub · Multi-Account Sync` | `extension/_locales/*/messages.json`、`extension/manifest.json` |
| 工具栏悬停提示 | `书签中枢 · 一键注入当前账号书签` | `Bookmark Hub · Sync Current Account` | `extension/_locales/*/messages.json`（`action.default_title`） |
| 弹窗标题 | `书签中枢` | `Bookmark Hub` | `extension/popup.html` + `extension/popup.js` |

### 1.2 统一图标资产链路（Single Asset Pipeline）

所有端必须使用同一款「蓝底渐变 + 折叠磨砂副书签 + 纯白主书签 + 中央钴蓝圆徽与白色四角星」图标，禁止维护两套独立图形：

| 层级 | 文件路径 | 规格 | 消费者 |
|---|---|---|---|
| 矢量母版 | [assets/icon.svg](../assets/icon.svg) | `512 × 512` SVG（`#5696FF` → `#2F66F6` → `#1A42C6`） | 主窗口侧边栏（`src/components/Sidebar.tsx`） |
| 桌面应用图标 | [assets/icon.png](../assets/icon.png) | `1024 × 1024` RGBA PNG | macOS Dock / Finder / 应用包（`nsh.json` `icon`） |
| 浏览器扩展图标 | [extension/icon128.png](../extension/icon128.png) | `128 × 128` RGBA PNG | 工具栏固定图标、扩展管理页（`chrome://extensions`）、弹窗左上角（`<img>` 24×24，>5x 采样适配 Retina 2x） |
| 独立打包内嵌图标 | `EXTENSION_ICON_PNG_BASE64` in [src/core/extension-bundle.ts](../src/core/extension-bundle.ts) | 与 `extension/icon128.png` 逐字节一致（SHA-256 自动化测试校验） | 桌面运行后写入 `${dataDir}/chrome-extension/icon128.png` |

---

## 2. 语义色彩系统（映射 [theme.json](../theme.json)）

> 桌面端组件必须通过 `theme.json` 语义 Token 引用；浏览器扩展弹窗（`extension/popup.html`）与徽章（`extension/background.js`）使用下方对应的 CSS 变量与精确色值。

### 2.1 基础语义色板

| Token | Light（浅蓝白，默认） | Dark（深蓝灰） | 用途 |
|---|---|---|---|
| `background` | `#EAF1FC` | `#111827` | 应用主画布与扩展弹窗背景 |
| `mist` | `#F4F7FC` | `#172033` | 渐变过渡底色、次级容器底 |
| `sky` | `#EDF4F9` | `#111C30` | 主窗口背景渐变尾色 |
| `brand-end` | `#60A5FA` | `#93C5FD` | 品牌渐变亮端（弹窗顶栏渐变） |
| `foreground` | `#162030` | `#F1F5F9` | 主正文与标题 |
| `card` | `#FFFFFF` | `#1E293B` | 卡片、工具栏、详情面板、扩展弹窗卡片 |
| `card-foreground` | `#162030` | `#F1F5F9` | 卡片内文字 |
| `popover` | `#FFFFFF` | `#1E293B` | 快速搜索面板、弹出菜单、Toast |
| `popover-foreground` | `#162030` | `#F1F5F9` | 弹层内主文字 |
| `primary` | `#2F66F6` | `#60A5FA` | 主操作按钮、焦点强调、扩展工具栏同步徽章底色 |
| `primary-foreground` | `#FFFFFF` | `#0F172A` | 主按钮前景文字 |
| `secondary` | `#F2F6FC` | `#243247` | 次级按钮、输入框浅底 |
| `secondary-foreground` | `#334155` | `#E2E8F0` | 次级按钮文字 |
| `muted` | `#E6EEF9` | `#1E2A3D` | 弱底色、状态提示默认底 |
| `muted-foreground` | `#64748B` | `#94A3B8` | URL、时间、辅助说明 |
| `accent` | `#E8F0FE` | `#25395A` | 选中态、Hover 高亮 |
| `accent-foreground` | `#2563EB` | `#93C5FD` | 选中态文字 |
| `border` | `#DCE5F4` | `#2E3E57` | 卡片与分区边框 |
| `input` | `#D4E0F2` | `#3A4E6C` | 输入框边框 |
| `ring` | `#2F66F6` | `#60A5FA` | 键盘焦点环 |
| `sidebar` | `#F8FAFF` | `#172033` | 侧边栏与浮动面板底栏 |
| `sidebar-foreground` | `#475569` | `#CBD5E1` | 侧边栏文字 |
| `sidebar-border` | `#E1EAF8` | `#263650` | 侧边栏分隔线 |

### 2.2 浏览器识别色与状态色

| Token | Light | Dark | 用途 |
|---|---|---|---|
| `chrome` | `#3B82F6` | `#60A5FA` | Google Chrome 来源标识点 |
| `edge` | `#14B8A6` | `#2DD4BF` | Microsoft Edge 来源标识点 |
| `brave` | `#F97316` | `#FB923C` | Brave Browser 来源标识点 |
| `arc` | `#7C3AED` | `#A78BFA` | Arc 来源标识点 |
| `vivaldi` | `#EF4444` | `#F87171` | Vivaldi 来源标识点 |
| `chromium` | `#64748B` | `#94A3B8` | Chromium 来源标识点 |
| `star` | `#F59E0B` | `#FBBF24` | 星标收藏 |
| `warning` | `#D97706` | `#FBBF24` | 警告、旧版插件重载提醒 |
| `success` | `#16A34A` | `#4ADE80` | 同步成功、已连接状态点 |
| `destructive` | `#DC2626` | `#F87171` | 错误、断开提示、危险操作 |

### 2.3 领域标签语义色

| Token | Light | Dark |
|---|---|---|
| `tag-ai` / `tag-dev` / `tag-docs` / `tag-design` | `#7C3AED` / `#2563EB` / `#0E7490` / `#DB2777` | `#C4B5FD` / `#93C5FD` / `#5EEAD4` / `#F9A8D4` |
| `tag-work` / `tag-read` / `tag-media` / `tag-cleanup` | `#D97706` / `#16A34A` / `#EA580C` / `#DC2626` | `#FCD34D` / `#86EFAC` / `#FDBA74` / `#FCA5A5` |

---

## 3. 排版与圆角规范

- **基础圆角**：`--radius: 10px`（`theme.json` `cssVars.theme.radius`）；主窗口外框与卡片使用 `10px`–`16px` 柔和圆角，徽章与状态胶囊使用圆角胶囊（`999px`）。
- **正文无衬线字体栈**：`-apple-system, BlinkMacSystemFont, "PingFang SC", "SF Pro Text", sans-serif`
- **数据等宽字体栈**：`"SF Mono", ui-monospace, monospace`（配合 `font-variant-numeric: tabular-nums`，用于书签计数、版本号、端口、URL 与快捷键 `Kbd`）。
- **最小窗口尺寸**：桌面主窗口支持 `860 × 520` 起无横向溢出、无截断（由 `Locale.test.tsx` 在中英文下自动校验）。

---

## 4. 统一状态文案与语言策略

### 4.1 语言切换与回退规则

| 端 | 语言来源优先级 | 支持语言 |
|---|---|---|
| 桌面端 | 用户在「设置 → 常规与备份 → 界面语言」手动切换，否则跟随系统 Locale | `zh-CN`、`en` |
| 插件弹窗（在线） | 读取本地同步桥 `GET /health` 返回的 `locale` 字段，**跟随桌面端当前语言** | `zh-CN`、`en` |
| 插件弹窗（离线） | 桌面未运行或 `/health` 未返回语言时，回退浏览器 UI 语言（`chrome.i18n.getUILanguage()` / `navigator.language`：`zh*` → `zh-CN`，其他 → `en`） | `zh-CN`、`en` |
| 扩展管理页 / 工具栏 Tooltip | 标准 MV3 `_locales/zh_CN/messages.json` 与 `_locales/en/messages.json`，跟随浏览器界面语言 | `zh-CN`、`en` |

### 4.2 状态文案对齐

| 状态 | 桌面端（`zh-CN` / `en`） | 插件弹窗（`zh-CN` / `en`） |
|---|---|---|
| 已连接 / 就绪 | `● 本地同步桥已就绪 :49271` / `● Sync ready on port 49271` | `已连接书签中枢` / `Connected` |
| 未连接 / 离线 | `○ 本地同步桥待启动` / `○ Waiting for sync` | `未检测到桌面端` / `Desktop offline` |
| 同步进行中 | `同步中…` / `Syncing…` | `正在注入书签…` / `Syncing bookmarks…` |
| 旧版需重载 | `检测到浏览器加载了旧版插件` / `Older extension loaded in browser` | `检测到旧版插件（当前加载 vX，磁盘文件 vY）…` / `Outdated extension loaded…` |

---

## 5. 版本号与兼容性策略

- **桌面端与插件端不要求同号**（例如桌面 `0.1.0` 与插件 `0.2.3` 完全兼容）。
- 兼容性由以下独立维度共同判定（实现见 [src/core/extension-compat.ts](../src/core/extension-compat.ts)）：
  1. **协议版本（`schemaVersion`）**：当前为 `1`。
  2. **最低兼容插件版本（`MIN_COMPATIBLE_EXTENSION_VERSION`）**：当前为 `0.2.0`。
  3. **插件磁盘文件版本（`diskVersion`）**：读取 `${dataDir}/chrome-extension/manifest.json`，未物化时回退为内嵌 `EXTENSION_BUNDLE_VERSION`。
  4. **浏览器实际加载版本（`loadedVersion`）**：插件通过 `chrome.runtime.getManifest().version` 在 `GET /health?extVersion=...` 与 `POST /api/inject` 时上报；历史旧版未上报版本号时显示为「未上报（旧版）」并触发重载提醒。
- 当检测到 `loadedVersion < minVersion`、`loadedVersion < diskVersion` 或 `loadedVersion` 缺失时，桌面「来源管理」与插件弹窗均明确提示用户前往 `chrome://extensions` 开启「开发者模式」并点击刷新按钮（↻）重载扩展。

---

## 6. 历史变更记录

- **现行版本**：切换为浅蓝白（`#EAF1FC` / `#2F66F6`）与深蓝灰（`#111827` / `#60A5FA`）双主题，统一桌面与插件图标母版，补齐插件双语策略与版本兼容性检测。
- **已废弃方案**：早期「蓝晒藏书馆 Cyanotype Archive（`#083884` / `#F8F2E4` / `3px` 圆角 / 古典衬线）」仅存在于历史提交中，不得再出现在当前产品代码或发布验收标准内。
