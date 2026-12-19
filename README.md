<img src="assets/icon.svg" width="64" height="64" alt="">

# 书签中枢（zbin-chrom · MyGo 原生 UI 版）

> 基于 [MyGo](https://mygo.run) 1.0 **纯 Go 原生 UI（Metal GPU 渲染）**重构的跨浏览器统一书签管理工具，视觉采用「蓝晒藏书馆（Cyanotype Archive）」双主题体系（羊皮纸蓝晒 / 午夜蓝晒）。
>
> （原 Native Shell TSX 版本完整保留在 `main` 分支，本分支为 `refactor/mygo`。）

## 核心亮点（MyGo 原生重构优势）

- **纯 Go 单二进制 + Metal GPU 渲染**：零 WebView、零 JS VM、零 Python 子进程依赖，打包后 `.app` 仅 **13.2 MB**、`.dmg` 仅 **4.2 MB**，冷启动毫秒级。
- **内置 Go `net/http` 多账号实时同步桥（`127.0.0.1:49271`）**：通过 `//go:embed` 自包含配套 MV3 Chrome 扩展（[extension/](extension/)），点一下「一键注入」即可毫秒级推送所有登录的 Google 账号书签并自动联网同步。
- **多浏览器 & 多渠道发现**：自动扫描 Chrome / Chrome Beta / Chrome Canary / Edge / Brave / Arc / Vivaldi / Chromium，联合 `Local State` + 目录扫描 + `<Profile>/Preferences` 补齐 Google 账号邮箱。
- **全能检索与整理**：支持 `site:` `tag:` `in:<邮箱/来源>` `folder:` `is:starred|dup|dead` `-排除` 与中文拼音首字母检索（如 `fs` → 飞书、`wxds` → 微信读书）；支持重复项一键规范合并、16 条自动标签规则、Netscape HTML / JSON 备份双向导入导出、全窗口拖拽文件导入。
- **Spotlight 风格浮动快搜面板 + 菜单栏托盘**：全局快捷键 `⌥⇧Space` 随处唤起午夜蓝晒浮窗，回车直达对应浏览器 Profile。

## 开发与打包

```sh
# 1. 运行全部核心单元测试与无头 UI 端到端测试
go test -v ./...

# 2. 静态检查（含 MyGo 响应式图检查）
go vet ./... && go tool mygo vet

# 3. 开发态热重载运行
go tool mygo dev

# 4. 打包签名 macOS .app 与 .dmg 安装包
go tool mygo build
open "build/darwin-arm64/书签中枢.app"
```

## 项目结构

```text
├── main.go                  应用入口：主窗口、浮动快搜面板、托盘、全局快捷键
├── main_test.go             无头 UI 端到端测试（ui.NewTester + 响应式不变量检查）
├── embeds.go                //go:embed 嵌入 companion MV3 扩展与演示数据集
├── mygo.json                MyGo 应用元数据、图标与多平台构建配置
├── internal/core/           纯 Go 核心引擎（解析、发现、聚合去重、拼音搜索、规则、导入导出、Go HTTP 同步桥）
├── internal/app/            MyGo 原生 UI 视图与「蓝晒藏书馆」主题系统
├── extension/               配套 MV3 多账号一键同步 Chrome 扩展
├── prototype/index.html     高保真交互 HTML 原型
└── docs/                    PRD.md / DESIGN_SYSTEM.md / IMPLEMENTATION_PLAN.md
```
