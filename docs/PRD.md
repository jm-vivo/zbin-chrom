# 书签中枢（zbin-chrom）产品设计文档 v0.1

> 一个本地优先的桌面应用：把多个 Chromium 系浏览器（Chrome / Edge / Brave / Arc / Vivaldi …）、多个用户 Profile 的书签汇总到**一个统一书签库**，提供**秒级检索、去重整理、跨浏览器打开与回写**。
> 开发框架：[Native Shell (NSH)](https://nsh.dev/docs/project-structure/)，TSX 为主，Rust（`ext/`）按需扩展。

---

## 1. 背景与问题

| 现状 | 痛点 |
|---|---|
| 工作 / 个人 / 测试账号各用一个 Chrome Profile，另外还装了 Edge、Brave、Arc | 书签散落在 5~10 个地方，**想找一个链接要先回忆"它存在哪个浏览器"** |
| 同一链接在不同 Profile 被重复收藏，标题各不相同 | 重复、过期、失效链接越积越多 |
| 浏览器自带书签管理器只能管理自己 | 无法跨浏览器搜索、移动、统一整理 |
| 浏览器账号同步只在同一品牌、同一账号内有效 | 换 Profile / 换浏览器后书签就"丢了" |

**一句话目标**：任何书签，3 秒内找到并在正确的浏览器 Profile 中打开。

## 2. 目标用户

- **多 Profile 重度用户**：开发者、产品、运营，需要隔离工作 / 个人 / 客户环境。
- **多浏览器用户**：前端开发（兼容测试）、Arc + Chrome 双持用户。
- **收藏控**：书签数量 1k~20k，需要清理、去重、打标签。

## 3. 产品原则

1. **本地优先、只读优先**：默认只读取浏览器书签文件，不修改；任何写回都先快照备份。
2. **搜索是第一入口**：全局快捷键唤起的搜索面板比主窗口更重要。
3. **不打扰浏览器**：不要求用户迁移，原浏览器继续照常用；本工具是"统一视图 + 整理工具"。
4. **可解释的整理**：去重、失效检测给出建议，用户确认后执行，且可撤销。

## 4. 功能范围与优先级

| 模块 | 功能 | 优先级 |
|---|---|---|
| 来源管理 | 自动发现本机所有 Chromium 浏览器及其 Profile（读 `Local State` 获取 Profile 名称/账号） | P0 |
| | 手动添加来源（指定 `Bookmarks` 文件 / 拖拽导入 HTML 书签） | P1 |
| | 定时增量同步（stat mtime 轮询，默认 60s） + 手动"立即同步" | P0 |
| 统一书签库 | 合并所有来源，按**规范化 URL** 聚合为一个条目，记录它出现在哪些来源/文件夹 | P0 |
| | 列表 / 紧凑 / 表格三种视图，排序（添加时间、最近访问、标题、出现次数） | P0 |
| | 详情面板：标题、URL、所在来源与路径、标签、备注、收藏星标 | P0 |
| | 统一集合（跨浏览器的虚拟文件夹）、标签、星标 | P1 |
| 检索 | 即时搜索：标题 / URL / 域名 / 文件夹路径 / 标签 / 备注，模糊 + 前缀 + 多关键词 AND | P0 |
| | 高级语法：`site:` `tag:` `in:` `folder:` `is:dup` `is:dead` `is:starred` `-排除词` | P0 |
| | 全局快捷键 `⌥Space` 唤起浮动搜索面板（Command palette），回车打开 | P0 |
| | 拼音 / 首字母搜索（"gh" → "工行"） | P2 |
| 打开 | 默认浏览器打开 / **在指定浏览器 Profile 中打开**（`open -na "Google Chrome" --args --profile-directory=…`） | P0 |
| | 复制链接 / 复制 Markdown `[标题](url)` | P0 |
| 整理 | 重复项中心：按规范化 URL 分组，一键保留最佳标题 | P1 |
| | 失效链接检测（HEAD 请求，限速、可配置域名白名单） | P2 |
| | 自动规则：域名 → 标签（如 `github.com` → `dev`） | P2 |
| 导出 / 回写 | 导出 Netscape HTML（含书签 URL，可导入任意浏览器）、JSON 整理信息备份（仅元数据，不含书签 URL，详见 [MIGRATION.md](./MIGRATION.md)） | P1 |
| | 同步回浏览器：通过配套 Chrome 扩展（`chrome.bookmarks` API）写入指定 Profile | P2 |
| 系统集成 | 菜单栏托盘：快速搜索、立即同步、最近使用 | P1 |
| 设置 | 来源开关、同步间隔、URL 规范化规则、快捷键、主题（浅色/深色/跟随系统）、语言 | P0 |

**MVP（v0.1）= 所有 P0**：自动发现 → 聚合 → 搜索 → 在指定 Profile 打开。

## 5. 信息架构

```mermaid
flowchart LR
  App["书签中枢"] --> Main["主窗口"]
  App --> Quick["快速搜索面板 ⌥Space"]
  App --> Tray["菜单栏托盘"]
  Main --> Side["侧边栏"]
  Main --> List["书签列表"]
  Main --> Insp["详情面板"]
  Side --> S1["智能视图: 全部 / 星标 / 最近添加 / 待整理 / 重复项 / 失效链接"]
  Side --> S2["来源: 浏览器 → Profile"]
  Side --> S3["集合 (统一文件夹树)"]
  Side --> S4["标签"]
  Main --> Pages["其他页面: 重复项中心 / 来源管理 / 导出 / 设置"]
```

### 5.1 主窗口（三栏）

```
┌──────────────┬───────────────────────────────────────┬─────────────────────┐
│ ● ● ●  书签中枢│ 🔍 搜索书签…  site:github.com tag:dev  ⌘K│  详情                │
│              │ [来源 ▾] [标签 ▾] [时间 ▾]   排序:最近添加 ▾│                     │
│ 智能视图       ├───────────────────────────────────────┤  ⭐ Native Shell 文档 │
│  ◎ 全部 3,482 │ ⭐ Native Shell · Project structure      │  nsh.dev/docs/…     │
│  ★ 星标   46  │    nsh.dev/docs/project-structure       │                     │
│  ⏱ 最近添加    │    [Chrome·工作] [Edge·个人]  2 天前       │  出现在 2 个来源：     │
│  ⧉ 重复项 128 │───────────────────────────────────────│  Chrome·工作 /开发/前端 │
│  ⚠ 失效   17  │ GitHub · longbridge/nsh                  │  Edge·个人 /收藏夹栏   │
│ 来源          │    github.com/longbridge/nsh            │                     │
│  Chrome       │    [Chrome·工作]  5 天前                   │  标签  #dev #docs +  │
│   ├ 工作 1,204 │───────────────────────────────────────│  备注  ……             │
│   └ 个人   812 │ …                                      │                     │
│  Edge         │                                        │ [在… 中打开 ▾] [复制] │
│   └ 默认   933 │                                        │                     │
│  Brave  533   │                                        │                     │
│ 标签          │                                        │                     │
│  #dev #docs   │ 3,482 条 · 上次同步 1 分钟前 ⟳            │                     │
└──────────────┴───────────────────────────────────────┴─────────────────────┘
```

### 5.2 快速搜索面板（核心场景）

```
           ┌────────────────────────────────────────────┐
           │ 🔍 nsh doc                                  │
           ├────────────────────────────────────────────┤
           │ ▶ Native Shell · Project structure          │
           │   nsh.dev/docs/project-structure  Chrome·工作 │
           │   Native Shell · Getting started            │
           │   nsh.dev/docs/getting-started    Edge·个人   │
           ├────────────────────────────────────────────┤
           │ ↵ 打开  ⌘↵ 选择 Profile  ⌘C 复制  esc 关闭     │
           └────────────────────────────────────────────┘
```

- 浮动 `panel` 窗口，失焦自动关闭（`closeOnBlur`）。
- 结果默认按相关度 + 最近访问排序，上方可显示"最近打开"。
- `↵` 用**书签原所在的 Profile** 打开（若出现在多个来源，用最近使用的那个）。

## 6. 关键流程

### 6.1 首次启动

```mermaid
sequenceDiagram
  participant U as 用户
  participant A as 书签中枢
  participant FS as 文件系统
  U->>A: 首次打开
  A->>FS: 扫描已知浏览器目录 (Chrome/Edge/Brave/Arc/Vivaldi/Chromium)
  FS-->>A: Local State + 各 Profile 的 Bookmarks
  A->>U: 展示发现的来源列表（可勾选）
  U->>A: 确认导入
  A->>A: 解析 → 规范化 URL → 合并 → 建索引
  A->>U: 进入主窗口，提示 ⌥Space 快速搜索
```

无权限时（macOS 隐私保护导致 `EPERM`）：提示用户授予"完全磁盘访问权限"，或改用拖拽导入 `Bookmarks` 文件 / HTML 导出文件。

### 6.2 同步

1. 每个来源记录 `Bookmarks` 文件的 `mtimeMs` 与 `checksum`（Chrome 文件自带）。
2. 定时 `stat`，变化时重新解析该来源，生成新的 `RawBookmark[]`。
3. 与库进行 diff：新增 / 删除 / 修改（按 Chrome 的 `guid` 匹配），只更新受影响的统一条目。
4. 用户在本工具里加的标签 / 备注 / 星标保存在本地库，**不会被同步覆盖**。

### 6.3 回写（P2）

Chrome 运行时会用内存状态覆盖 `Bookmarks` 文件，所以**不直接写文件**。回写通过配套扩展完成：

```mermaid
flowchart LR
  App["书签中枢 (NSH)"] -- "WebSocket 127.0.0.1 (ext/ Rust 服务端)" --> Ext["配套扩展 (MV3)"]
  Ext -- "chrome.bookmarks.create/move/remove" --> Chrome["Chrome Profile"]
```

每个 Profile 安装一次扩展，扩展上报自己的 Profile 标识，app 将其与来源绑定。

## 7. 数据模型

```ts
type BrowserKind = "chrome" | "edge" | "brave" | "arc" | "vivaldi" | "chromium";

interface Source {            // 一个浏览器 Profile
  id: string;                 // "chrome:Profile 1"
  browser: BrowserKind;
  profileDir: string;         // "Default" / "Profile 1"
  name: string;               // Local State 中的 Profile 名称："工作"
  account?: string;           // 登录的 Google 账号
  bookmarksPath: string;
  enabled: boolean;
  lastSyncedAt?: number;
  mtimeMs?: number;
}

interface RawBookmark {       // 来源中的一条原始书签
  sourceId: string;
  guid: string;
  title: string;
  url: string;
  folderPath: string[];       // ["书签栏", "开发", "前端"]
  dateAdded: number;          // Unix ms（Chrome 存的是 1601 起的微秒，解析时转换）
  dateLastUsed?: number;
}

interface LibraryItem {       // 统一书签条目（按规范化 URL 聚合）
  id: string;                 // 规范化 URL 的哈希
  url: string;
  canonicalUrl: string;
  title: string;              // 首选标题（最新 / 最长 / 用户编辑）
  host: string;
  occurrences: { sourceId: string; guid: string; folderPath: string[]; title: string }[];
  tags: string[];             // 用户数据，本地持久化
  note?: string;
  starred: boolean;
  dateAdded: number;          // 所有出现中最早
  dateLastUsed?: number;      // 所有出现中最近
  health?: "ok" | "dead" | "redirect";
}
```

**URL 规范化规则**（可配置）：小写 scheme/host、去掉 `www.`、去掉默认端口、去掉末尾 `/`、去掉 `#fragment`、去掉追踪参数（`utm_*`、`fbclid`、`gclid`、`spm` …）、查询参数排序。

**持久化**：`${dataDir}/library.json`（用户数据：标签/备注/星标/集合）+ `${dataDir}/snapshots/`（每次同步的来源快照，保留最近 N 份）。书签本体可随时从来源重建。

## 8. 检索设计

- **索引**：内存倒排索引，字段权重：标题 5 > 标签 4 > 域名 3 > 文件夹路径 2 > URL 路径 / 备注 1。
- **匹配**：多关键词 AND；每个词依次尝试 完全匹配 → 前缀匹配 → 子串匹配 → 子序列模糊匹配，得分递减。
- **加权**：星标 ×1.3，最近 30 天访问 ×1.2，出现在多个来源 +log(n)。
- **语法**：

| 语法 | 含义 | 例 |
|---|---|---|
| `site:` | 域名（含子域） | `site:github.com` |
| `tag:` | 标签 | `tag:dev` |
| `in:` | 来源（浏览器或 Profile 名称） | `in:edge`、`in:工作` |
| `folder:` | 原始文件夹路径包含 | `folder:前端` |
| `is:` | `starred` / `dup` / `dead` | `is:dup` |
| `-词` | 排除 | `react -native` |

- **性能目标**：2 万条书签，单次查询 < 30 ms（TSX）；超过后把索引移到 `ext/` 的 Rust crate。

## 9. 技术架构（NSH）

### 9.1 分层

```mermaid
flowchart TD
  Shell["App.tsx 应用外壳: 主窗口 + 快速搜索窗口 + 托盘 + 全局快捷键"] --> Pages["src/pages: LibraryPage / DuplicatesPage / SourcesPage / SettingsPage / QuickSearch"]
  Pages --> Store["src/store.ts: signals + actions"]
  Pages --> Comps["src/components: Sidebar / BookmarkRow / Inspector / SourceBadge / FilterBar"]
  Comps --> UI["src/ui: 基于 nsh/base 的样式化控件"]
  Store --> Core["src/core: 纯逻辑 (无 UI)"]
  Core --> Std["fs/promises · process · os · path (NSH 标准模块)"]
  UI --> Base["nsh/base: Tree · Command · ResizablePanelGroup · ContextMenu · Toast · Dialog"]
  Core -.P2.-> Ext["ext/bridge: Rust nshm (WebSocket 服务端 / 高性能索引)"]
```

### 9.2 目录结构（遵循 NSH Project structure）

```
zbin-chrom/
├── nsh.json                 应用名、id、窗口、主题、能力声明 (capabilities)
├── App.tsx                  入口：mount() 声明窗口、托盘、全局快捷键
├── App.test.tsx             端到端测试 (nsh test)
├── tsconfig.json            extends ./.nsh/tsconfig.json
├── theme.json               设计 token（shadcn cssVars 形式）
├── src/
│   ├── store.ts             应用状态：signals 与修改它们的函数
│   ├── core/                纯逻辑，可单测
│   │   ├── types.ts
│   │   ├── browsers.ts      各浏览器在 macOS/Windows/Linux 的数据目录
│   │   ├── discovery.ts     扫描 Profile（Local State）
│   │   ├── chrome-parser.ts 解析 Bookmarks JSON
│   │   ├── normalize.ts     URL 规范化
│   │   ├── library.ts       合并为统一条目
│   │   ├── query.ts         搜索语法解析
│   │   ├── search.ts        索引与打分
│   │   ├── exporter.ts      Netscape HTML 导出
│   │   └── launcher.ts      在指定浏览器 Profile 打开
│   ├── ui/                  样式化基础控件
│   ├── components/          领域组件
│   └── pages/               每个页面一个文件
├── fixtures/                测试用的 Bookmarks / Local State 样例
├── locales/                 zh-CN / en 翻译
├── assets/                  图标、字体
├── ext/                     (P2) Rust nshm：bridge 服务端、索引加速
├── extension/               (P2) 配套 Chrome 扩展 (MV3)
├── prototype/index.html     可交互高保真原型
└── docs/PRD.md              本文档
```

### 9.3 能力声明（最小权限）

```jsonc
"capabilities": {
  "fs": {
    "read": [
      "${homeDir}/Library/Application Support",   // macOS
      "${homeDir}/AppData/Local",                  // Windows
      "${homeDir}/.config",                        // Linux
      "${dataDir}"
    ],
    "write": ["${dataDir}"]                        // 只写自己的数据目录
  },
  "homeDir": true,
  "process": { "execute": ["open"] },              // 在指定 Profile 打开（macOS）
  "openUrl": { "schemes": ["http", "https"] },
  "clipboard": true,
  "windows": { "kinds": ["normal", "panel", "dialog"], "max": 4 }
}
```

### 9.4 浏览器数据位置

| 浏览器 | macOS (`~/Library/Application Support/…`) | Windows (`%LOCALAPPDATA%\…`) | Linux (`~/.config/…`) |
|---|---|---|---|
| Chrome | `Google/Chrome` | `Google\Chrome\User Data` | `google-chrome` |
| Edge | `Microsoft Edge` | `Microsoft\Edge\User Data` | `microsoft-edge` |
| Brave | `BraveSoftware/Brave-Browser` | `BraveSoftware\Brave-Browser\User Data` | `BraveSoftware/Brave-Browser` |
| Arc | `Arc/User Data` | `Packages\TheBrowserCompany.Arc…` | — |
| Vivaldi | `Vivaldi` | `Vivaldi\User Data` | `vivaldi` |
| Chromium | `Chromium` | `Chromium\User Data` | `chromium` |

每个目录下：`Local State`（Profile 列表与名称）、`<Profile>/Bookmarks`（JSON）。

## 10. 视觉与交互规范

> 详细视觉风格与设计 Token 规范见 [DESIGN_SYSTEM.md](./DESIGN_SYSTEM.md)（v0.2 升级方向：**蓝晒藏书馆 Cyanotype Archive**，普鲁士蓝 `#083884` × 暖羊皮纸 `#F4E8D0` × 编辑感衬线与 1px 锋利发丝控件）。

- 系统原生 + 蓝晒编目风格：macOS 隐藏标题栏、红绿灯嵌入深蓝晒侧边栏顶部；浅色模式采用「深蓝侧栏 + 暖羊皮纸主区」，深色模式采用「午夜蓝晒 + 象牙米白」。
- 每个浏览器采用低饱和古典版画颜料识别色（钴蓝 Chrome、铜绿 Edge、朱砂赭 Brave、紫藤 Arc、胭脂红 Vivaldi），来源徽章 = 颜料色点 + Profile 名。
- 键盘优先：`⌘K` 聚焦搜索、`↑↓` 移动、`↵` 打开、`⌘↵` 选择 Profile 打开、`⌘C` 复制、`⌘D` 星标、`⌘⌫` 从库隐藏。
- 浅色 / 深色跟随系统；所有颜色走 `theme.json` 语义 token。

## 11. 里程碑

| 版本 | 内容 | 预估 |
|---|---|---|
| v0.1 MVP | 自动发现、解析、聚合、搜索（含语法）、快速搜索面板、指定 Profile 打开、设置 | 2 周 |
| v0.2 | 标签 / 星标 / 备注、重复项中心、HTML 导出、托盘、手动导入 | 2 周 |
| v0.3 | 配套扩展回写、失效检测、自动规则、拼音搜索 | 3 周 |
| v1.0 | Windows / Linux 打包、自动更新（`nsh/updater`）、性能（Rust 索引） | 2 周 |

## 12. 成功指标

- 首次启动到可搜索 < 10 秒（1 万条书签）。
- 快速搜索面板：唤起 < 150 ms，查询 < 30 ms。
- 用户每周通过本工具打开书签 ≥ 20 次；重复项减少 ≥ 50%。

## 13. 风险

| 风险 | 应对 |
|---|---|
| macOS 隐私保护阻止读取浏览器目录 | 引导授予完全磁盘访问；支持拖拽 / 选择文件导入 |
| 直接改 `Bookmarks` 文件被浏览器覆盖、或与账号同步冲突 | v0.1 只读；回写只走配套扩展；任何写操作前快照 |
| Arc 等浏览器书签格式不同（Arc 用 `StorableSidebar.json`） | 来源适配器接口化，逐个支持 |
| 大量书签时 TSX 性能 | 增量索引；必要时迁移到 Rust `ext/` |
