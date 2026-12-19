# 书签中枢 — 实施计划（v0.1 原型 + 骨架）

> 产品需求见 [PRD.md](./PRD.md)。本文件是给执行者的逐文件规格。
> 规划：Claude Opus；执行：Gemini Neon（xhigh）。分两条并行任务线，**文件互不重叠**。

## 0. 环境事实（已验证）

- `nsh` 0.10.1 已安装：`~/.local/bin/nsh`（若不在 PATH，用绝对路径）。
- 参考模板：`nsh init <dir> --template ts` 生成 `App.tsx / App.test.tsx / nsh.json / tsconfig.json / .gitignore(.nsh/ target/)`。
- 所有 NSH 类型声明在构建后生成于 `.nsh/types/`（`nsh check` 会生成）。**写代码前先运行一次 `nsh check`，再查 `.nsh/types/nsh/*.d.ts` 核对 API，不要按 React 习惯臆测。**
- 本沙箱读取 `~/Library/Application Support/Google/Chrome` 会 `EPERM`（macOS 隐私保护）。**不要尝试绕过**；测试一律用 `fixtures/` 的样例数据。
- 文档：每页都有 Markdown 版，如 `https://nsh.dev/docs/project-structure.md`、`https://nsh.dev/elements/tree.md`、`https://nsh.dev/elements/command.md`、`https://nsh.dev/modules/standard-modules.md`、`https://nsh.dev/docs/coding-guides.md`、`https://nsh.dev/docs/testing-and-trace.md`、索引 `https://nsh.dev/llms.txt`。

### NSH 关键 API 速查（已从 0.10.1 类型中核对）

| 需求 | API |
|---|---|
| 入口 | `import { mount } from "nsh"; import { Window } from "nsh/desktop"; mount(() => <Window id="main" …><App/></Window>)` |
| 响应式 | `signal`, `computed`, `effect`, `resource`, `batch`, `untracked`（Solid 模型：组件只运行一次，JSX 中调用 `sig()` 才会追踪） |
| 基础元素 | `View`, `Text`, `Scroll`, `Image`, `List`（虚拟列表，`each` + `estimatedItemSize`），控制流 `If` / `Each` 无需 import |
| nsh/base 组件 | `Input`(value/onChange({value})/onSubmit/placeholder/autoFocus), `Tree`(items/expanded/selected/onSelectedChange/renderItem/itemClass), `Command`(items/query/filterable/onQueryChange/onSelect/onCancel/renderItem), `ResizablePanelGroup`/`ResizablePanel`(size/minSize/maxSize), `ContextMenu`, `Menu`, `Dialog`, `Toast`/`ToastStack`, `Tabs`/`Tab`, `Switch`, `Select`, `Toolbar`, `Tooltip`, `TitleBar`, `DataTable` |
| 桌面 | `Window`(id/kind:"normal"\|"panel"\|"dialog"/title/titleBar:{style:"hidden"}/backdrop:"sidebar"/defaultSize/minSize/closeOnBlur/closeOnEscape/level:"floating"/open/onOpenChange), `GlobalShortcut.register("alt+space", fn): Promise<boolean>`, `Tray.set({ tooltip, menu, onClick })`, `Menu`, `openPath`, `revealPath` |
| 其他 | `keymap.bind("mod+k", fn)`, `openUrl(url)`, `Clipboard.writeText`, `Storage`（≤5MB，KV）, `colorScheme()`, `token()` |
| 标准模块 | `import fs from "fs/promises"`（readFile/readdir/stat/exists/writeFile/mkdir）, `import process from "process"`（`process.run(cmd,args)`、`process.platform`=`"macos"\|"windows"\|"linux"`、`process.dataDir`）, `import os from "os"`（`os.homedir()` 需 `homeDir` 能力）, `import { join } from "path"` |
| 路径占位 | 能力与 fs 调用可用 `${dataDir}` `${homeDir}` `${cacheDir}` |
| 样式 | `class="…"` Tailwind 类（原生解析）；颜色只用主题 token：`bg-background text-foreground bg-primary text-muted-foreground border-border bg-accent` 等，**不要**写 `bg-blue-500` 或十六进制色；自定义颜色进 `theme.json` / `nsh.json.tailwind` |
| 测试 | `import { test, describe, expect, open } from "nsh/test"`；纯函数测试直接 import 模块；UI 测试 `const app = await open("./App.tsx", { width, height, platform:"macos" }); await app.press("…"); app.texts()`。matcher 名称以 `.nsh/types/nsh/test.d.ts` 中 `Expectation` 为准 |

---

## 任务线 A：可交互 HTML 高保真原型

**只允许写**：`prototype/index.html`（单文件，内联 CSS + 原生 JS，无外部依赖/CDN）。

1. 页面顶部"原型屏幕切换条"：主窗口 / 快速搜索面板 / 重复项中心 / 来源管理 / 首次启动引导 / 设置；右侧浅色/深色切换。
2. 中间渲染 macOS 风格窗口（约 1280×800，圆角、红绿灯、隐藏标题栏、半透明侧边栏）。
3. **主窗口**（PRD §5.1 三栏）：
   - 侧边栏：智能视图（全部/星标/最近添加/待整理/重复项/失效链接，带计数）；来源按浏览器→Profile 分组（色点 + 数量 + 同步状态）；标签。
   - 中栏：搜索框（⌘K 提示）、筛选 chip（来源/标签/时间）、排序、视图切换（列表/紧凑/表格）、书签行（首字母 favicon、标题、URL、来源徽章 "Chrome·工作"、相对时间、星标）；底部状态栏"3,482 条 · 上次同步 1 分钟前 ⟳"。
   - 右栏详情：标题、URL、"出现在 N 个来源"及各自文件夹路径、可编辑标签 chip、备注、按钮「在…中打开 ▾」（下拉列出各 Profile）、复制链接、复制 Markdown、删除。
4. **模拟数据**：约 60 条中英文真实站点（github、nsh.dev、MDN、掘金、知乎、V2EX、飞书、Figma、Notion、Vercel、阿里云、Stack Overflow、YouTube、bilibili…），来源：Chrome·工作、Chrome·个人、Edge·默认、Brave·测试、Arc·设计；包含跨来源重复（相同 URL / 带 utm 参数 / 不同标题）、失效、星标；标签 dev/docs/design/ai/读书。
5. **搜索真实可用**：多关键词 AND、忽略大小写，匹配标题/URL/域名/文件夹/标签；支持 `site:` `tag:` `in:` `folder:` `is:starred|dup|dead` `-排除`；高亮命中；侧边栏点击即筛选；↑↓ 选择、↵ "打开"（toast："已在 Chrome·工作 中打开 …"）、⌘K/Ctrl+K 聚焦搜索、⌥Space 或按钮唤起快速搜索面板。
6. **快速搜索面板**：模糊桌面壁纸背景上的浮动命令面板（PRD §5.2），实时结果 + 来源徽章，底部键位提示（↵ 打开 ⌘↵ 选择 Profile ⌘C 复制 esc 关闭），空查询显示"最近打开"。
7. **重复项中心**：按规范化 URL 分组（去 utm_*、www、末尾 /、#fragment），每组列出变体（来源 + 标题），单选保留标题，"合并"/"全部合并"真实更新状态并 toast。
8. **来源管理**：每个 Profile 一张卡（浏览器色、Profile 名、账号邮箱、书签数、Bookmarks 路径、上次同步、启用开关、"立即同步"带旋转态）；"添加来源"卡（选择文件 / 导入 HTML）；一张 EPERM 权限警告示例卡（引导"授予完全磁盘访问权限"）。
9. **首次启动引导**：步骤向导 1 发现浏览器 → 2 勾选来源 → 3 建立索引（进度条动画）→ 4 完成（提示 ⌥Space）。
10. **设置**：同步间隔、URL 规范化规则开关、全局快捷键、主题（浅色/深色/跟随系统）、语言。
11. 视觉：CSS 变量语义 token（--background --foreground --muted --accent --primary --border），浏览器识别色 Chrome #1a73e8 / Edge #0f9d8a / Brave #fb542b / Arc #7c5cff / Vivaldi #ef3939；字体 `-apple-system, "PingFang SC"`，13px 基准；图标用内联 SVG，不用 emoji 堆砌。
12. **验证**：用 chrome-devtools MCP（`new_page` 打开 `file://…/prototype/index.html`、`take_screenshot`、`list_console_messages`）或可用的无头浏览器，逐屏检查无 JS 报错，搜索 `site:github.com tag:dev` 有结果。截图保存到 `/Users/zbin/.t3/userdata/providers/antigravity/e4d159578bfd4c4da9949167df4730be5445e9008f07cc8bcea17d4f34238ecc/antigravity-acp/brain/f3d2016c-aa0f-48dd-a150-6dc27a5e5d69/`：`proto-main.png`、`proto-quick.png`、`proto-dup.png`。

---

## 任务线 B：NSH 应用骨架（MVP 核心逻辑 + 主界面）

**只允许写**：`nsh.json`、`App.tsx`、`App.test.tsx`、`tsconfig.json`、`theme.json`、`.gitignore`、`src/**`、`fixtures/**`、`locales/**`。不要改 `docs/`、`prototype/`、`README.md`、`assets/icon.svg`。

### B1. 工程文件

- `nsh.json`：
  ```jsonc
  {
    "name": "书签中枢", "id": "dev.zbin.chrom", "version": "0.1.0", "build": 1,
    "nsh": ">=0.10",
    "localizedNames": { "zh-Hans": "书签中枢" },
    "theme": "theme.json",
    "appearance": "system",
    "window": { "title": "书签中枢", "defaultSize": { "width": 1200, "height": 760 }, "minSize": { "width": 860, "height": 520 }, "titleBar": { "style": "hidden" }, "backdrop": "sidebar" },
    "capabilities": {
      "fs": { "read": ["${homeDir}/Library/Application Support", "${homeDir}/AppData/Local", "${homeDir}/.config", "${dataDir}", "fixtures"], "write": ["${dataDir}"] },
      "homeDir": true,
      "process": { "execute": ["open"] },
      "openUrl": { "schemes": ["http", "https"] },
      "clipboard": true,
      "windows": { "kinds": ["normal", "panel", "dialog"], "max": 4 }
    }
  }
  ```
  构建若对某键报 warning（未知键/格式），按提示修正，不要留 warning。
- `tsconfig.json`：`{ "extends": "./.nsh/tsconfig.json", "include": ["**/*.ts", "**/*.tsx"] }`
- `.gitignore`：`.nsh/`、`target/`
- `theme.json`：shadcn cssVars 形式的 light/dark token（参考 `https://nsh.dev/docs/tailwind.md` 的 Theme tokens 一节确认格式），另加浏览器识别色角色（如 `chrome`、`edge`、`brave`、`arc`、`vivaldi`），以便用 `bg-chrome` 之类 token 类。若主题文件不支持自定义角色，就放在 `nsh.json.tailwind.colors`。

### B2. `src/core/`（纯逻辑，不 import `nsh`，便于单测）

| 文件 | 内容 |
|---|---|
| `types.ts` | PRD §7 中的 `BrowserKind`、`Source`、`RawBookmark`、`LibraryItem`、`Occurrence`、`ParsedQuery`、`SearchHit` |
| `browsers.ts` | `BROWSERS: { kind, label, color token, dirs: { macos, windows, linux } }[]`（PRD §9.4 表），`userDataDir(kind, platform, home)` |
| `chrome-time.ts` | Chrome 时间（1601-01-01 起的微秒字符串）↔ Unix ms：`chromeTimeToMs("13350000000000000")` |
| `chrome-parser.ts` | `parseBookmarksJson(text, sourceId): RawBookmark[]`：遍历 `roots.bookmark_bar / other / synced`，递归 `children`，`type==="url"` 产出，`type==="folder"` 累积 `folderPath`（根名映射：书签栏 / 其他书签 / 移动设备书签）；容错：缺字段、非法 JSON 抛带 `code:"E_BOOKMARKS_PARSE"` 的错误 |
| `local-state.ts` | `parseLocalState(text): { profileDir, name, account? }[]`（`profile.info_cache` 的 key、`name`、`user_name`） |
| `discovery.ts` | `discoverSources(): Promise<{ sources: Source[]; errors: { browser, path, code }[] }>`：用 `os.homedir()`、`process.platform`、`fs.exists/readFile/readdir`；读 Local State，若没有则 readdir 找 `Default`/`Profile *`；每个 Profile 若存在 `Bookmarks` 则产出 Source；`EPERM/EACCES/ERR_ACCESS_DENIED` 记录到 errors（UI 用来显示权限引导），不抛出 |
| `normalize.ts` | `normalizeUrl(url, opts?)`：小写 scheme/host、去 `www.`、去默认端口、去 fragment、去追踪参数（`utm_*` `fbclid` `gclid` `spm` `from` `ref`可配置）、参数排序、去末尾 `/`；非 http(s)（如 `javascript:`、`chrome://`）原样返回；`hostOf(url)` |
| `hash.ts` | 稳定短哈希（FNV-1a 32 位十六进制即可）用作 `LibraryItem.id` |
| `library.ts` | `buildLibrary(raw: RawBookmark[], userData: UserData): LibraryItem[]`：按 canonicalUrl 聚合，occurrences 合并，首选标题＝用户编辑标题 > 最新添加的非空标题；`dateAdded` 取最早，`dateLastUsed` 取最近；合并 `UserData`（`{ [itemId]: { tags, note, starred, title? } }`）；`findDuplicates(items)`：occurrences ≥ 2 或同 canonical 下原始 URL 不同 |
| `query.ts` | `parseQuery(input): ParsedQuery` — 支持 `site:` `tag:` `in:` `folder:` `is:starred\|dup\|dead`、`-排除`、双引号短语；未知前缀当普通词 |
| `search.ts` | `createIndex(items, sources)` + `search(index, query, { limit }) : SearchHit[]`：字段权重 标题5 > 标签4 > 域名3 > 文件夹2 > URL路径/备注1；每词 完全 > 前缀 > 子串 > 子序列模糊；AND 语义；加权 星标×1.3、近 30 天使用×1.2、多来源 +log2(n)；空查询按 dateAdded 倒序；返回命中字段区间供高亮 |
| `exporter.ts` | `toNetscapeHtml(items)`（标准 `<!DOCTYPE NETSCAPE-Bookmark-file-1>` 格式，按第一个 occurrence 的文件夹路径输出 `<DT><H3>`，转义 HTML） |
| `launcher.ts` | `launchCommand(source, url, platform)` 返回 `{ command, args }`：macOS `open -na "<App Name>" --args --profile-directory=<dir> <url>`（App 名称：Google Chrome / Microsoft Edge / Brave Browser / Arc / Vivaldi / Chromium）；其他平台返回 `null`（回退 `openUrl`）。`openInSource(source, url)` 调用 `process.run`，失败回退 `openUrl` |
| `persistence.ts` | `loadUserData()` / `saveUserData()` 读写 `${dataDir}/library.json`；`ENOENT` 返回空 |

### B3. `fixtures/`

- `fixtures/chrome/Local State`（2 个 Profile：`Default`=个人，`Profile 1`=工作，带 user_name）
- `fixtures/chrome/Default/Bookmarks`、`fixtures/chrome/Profile 1/Bookmarks`、`fixtures/edge/Default/Bookmarks`：真实 Chrome 格式（`checksum`、`roots`、`version: 1`、`date_added` 为 Chrome 时间字符串、`guid`、`id`、`type`），共约 30 条，含跨来源重复与 utm 变体、嵌套文件夹、中文标题。
- `src/core/sample-data.ts`：把 fixtures 以 `import x from "../../fixtures/....json"` 方式不可行（文件名不是 .json）时，就另存一份 `fixtures/sample-library.json` 供 UI 在"演示模式"下使用（发现不到来源或权限受限时可一键切换演示数据）。

### B4. 状态 `src/store.ts`

私有 signals + 导出读取函数和动作（遵循 coding-guides）：`sources()`、`items()`、`query()`、`setQuery()`、`activeView()`（`all|starred|recent|inbox|dup|dead|source:<id>|tag:<t>`）、`selectedId()`、`results`（computed：view 过滤 + search）、`syncStatus()`、`discoveryErrors()`、动作 `syncAll()`、`loadDemo()`、`toggleStar(id)`、`setTags(id, tags)`、`setNote(id, note)`、`openItem(id, sourceId?)`、`copyLink(id, format: "url"|"markdown")`、`exportHtml()`（写到 `${dataDir}/exports/bookmarks-<date>.html` 并 `revealPath`）。用户数据改动后防抖 500ms 持久化。

### B5. UI（`src/ui/`、`src/components/`、`src/pages/`）

- `src/ui/`：`Button`（variant: primary/secondary/ghost, size: sm/md）、`Badge`、`SearchField`（包 `Input`，带前缀图标与 ⌘K 提示）、`Kbd`、`SourceDot`（按浏览器 token 着色）。只用主题 token。
- `src/components/`：`Sidebar`（智能视图 + 来源 Tree + 标签）、`BookmarkRow`（标题/URL/来源徽章/相对时间/星标，命中高亮）、`BookmarkList`（`List` 虚拟列表 + 键盘 ↑↓↵）、`Inspector`（详情、出现位置、标签编辑、备注、"在…中打开" `Menu`、复制）、`StatusBar`、`PermissionNotice`（EPERM 引导 + "使用演示数据"按钮）。
- `src/pages/`：`LibraryPage`（`ResizablePanelGroup` 三栏：侧边栏 220 / 列表 flex / 详情 320）、`QuickSearch`（`Command`，`filterable={false}`，结果由 `search()` 提供，↵ 打开、Escape 关闭）、`SourcesPage`、`SettingsPage`（v0.1 可为简版）。页面之间通过 store 交互，不互相 import 私有部分。
- `App.tsx`：
  - `<Window id="main" …>`：`LibraryPage`；顶部用 `titleBar` 隐藏样式时，侧边栏顶部留出红绿灯空间。
  - `<Window id="quick" kind="panel" level="floating" closeOnBlur closeOnEscape defaultSize={{width:640,height:420}} defaultPosition="center" open={quickOpen()} onOpenChange=…>`：`QuickSearch`。
  - 启动时：`GlobalShortcut.register("alt+space", toggleQuick)`（失败时 toast 提示）；`keymap.bind("mod+k", focusSearch)`；`Tray.set({ tooltip: "书签中枢", menu: [快速搜索, 立即同步, 退出] })`（菜单项结构以 `desktop.d.ts` 的 `MenuItem` 为准）；`syncAll()`；定时 60s `stat` 检测变化（用 `setInterval`，放在 owner 下用 `cleanup` 清理）。
- `locales/zh-CN.yml`、`locales/en.yml`：至少覆盖主界面文案（格式参照 `https://nsh.dev/docs/i18n.md`）。若 i18n 增加太多复杂度，v0.1 可先硬编码中文，但保留 `locales/` 目录与少量 key。

### B6. 测试

- `src/core/*.test.ts`：`normalize`（utm/www/fragment/端口/排序/非 http）、`chrome-time`、`chrome-parser`（用 fixtures 文本：`fs.readFile("fixtures/…")`；若测试环境 fs 能力受限，就把样例 JSON 内联为字符串常量）、`library`（重复聚合、标题选择、用户数据合并）、`query`（所有语法）、`search`（排序与过滤：`site:github.com tag:dev` 等）、`exporter`、`launcher`。
- `App.test.tsx`：`open("./App.tsx", { width: 1200, height: 760, platform: "macos" })` → 进入演示数据 → 输入搜索词 → 断言结果文本出现 → 选中一行 → 详情面板显示 URL。

### B7. 验证（必须全部通过后才能结束）

```sh
cd /Users/zbin/.t3/projects/zbin-chrom
~/.local/bin/nsh check .     # 类型检查 0 错误、nsh.json 0 warning
~/.local/bin/nsh test .      # 全部通过
~/.local/bin/nsh build .     # 构建成功
```

`nsh run .` 会打开桌面窗口，可选：若能运行，启动后截图确认主窗口渲染再关闭；不能则在报告中说明。

---

## 交付与报告

每条任务线结束时汇报：改动的文件清单、验证命令及输出摘要、未完成项 / 已知问题、与本计划的偏差及原因。**不要 git commit**（由规划方审查后提交）。
