package app

import (
	"fmt"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

var syncIntervals = []int{30, 60, 180, 300}

type appearanceOpt struct {
	Mode  AppearanceMode
	Label string
}

var appearanceOpts = []appearanceOpt{
	{Mode: AppearanceSystem, Label: "跟随系统"},
	{Mode: AppearanceLight, Label: "羊皮纸蓝晒（浅色）"},
	{Mode: AppearanceDark, Label: "午夜蓝晒（深色）"},
}

func SettingsPageView(st *State) {
	switchRow := func(title, desc string, sig *ui.Signal[bool]) {
		ui.Row().Style(
			s.Width(s.Fill),
			s.Align(s.Center),
			s.Justify(s.SpaceBetween),
			s.Gap(16),
			s.Padding(10, 0),
			s.BorderWidth(0, 0, 1, 0),
			s.BorderColor(s.Palette.Border),
		).Children(func() {
			ui.Column().Style(s.Grow(1), s.Gap(2)).Children(func() {
				ui.Text(title).Style(s.FontSize(13), s.FontWeight(s.Medium), s.TextColor(s.Palette.Text))
				ui.Text(desc).Style(stMutedItalic)
			})
			ui.Switch(sig, "").Label(title)
		})
	}

	ui.Column().Style(stFill, s.Background(s.Palette.Background)).Children(func() {
		// Header
		ui.Row().Style(
			s.Width(s.Fill),
			s.Align(s.Center),
			s.Justify(s.SpaceBetween),
			s.Padding(16, 20),
			s.Background(s.Palette.Surface),
			s.BorderWidth(0, 0, 1, 0),
			s.BorderColor(s.Palette.Border),
		).Children(func() {
			ui.Column().Style(s.Gap(4)).Children(func() {
				ui.Text("设置").Style(stSerifTitle)
				ui.Box().Style(stEyebrowRule)
				ui.Text("同步频率、URL 规范化聚合规则、主题外观与蓝晒藏书馆自动整理").Style(stMutedItalic)
			})
			ui.Button("返回书签").Style(stGhostBtn).OnClick(func() { st.ActivePage.Set(PageLibrary) })
		})

		ui.ScrollView().Style(s.Grow(1), s.Height(0), s.Width(s.Fill)).Children(func() {
			ui.Column().Style(s.Width(s.Fill), s.Padding(20), s.Gap(16)).Children(func() {
				// 1. Appearance
				ui.Column().Style(stCard, s.Width(s.Fill), s.Padding(16), s.Gap(10)).Children(func() {
					ui.Column().Style(s.Gap(3)).Children(func() {
						ui.Text("蓝晒藏书馆主题外观").Style(stEyebrow)
						ui.Box().Style(stEyebrowRule)
					})
					ui.Row().Style(s.Wrap(true), s.Gap(8)).Children(func() {
						for _, opt := range appearanceOpts {
							o := opt
							active := func() bool { return st.Appearance.Get() == o.Mode }
							ui.Button(o.Label).
								Style(stChip, s.When(active, stChipActive)).
								OnClick(func() { st.Appearance.Set(o.Mode) })
						}
					})
				})

				// 2. Sync interval
				ui.Column().Style(stCard, s.Width(s.Fill), s.Padding(16), s.Gap(10)).Children(func() {
					ui.Column().Style(s.Gap(3)).Children(func() {
						ui.Text("本机增量同步间隔").Style(stEyebrow)
						ui.Box().Style(stEyebrowRule)
					})
					ui.Text("定时检查本机浏览器 Bookmarks 文件修改时间（mtime）；通过插件注入的 Google 账号为实时推送，无需等待轮询。").Style(stMutedItalic)
					ui.Row().Style(s.Wrap(true), s.Gap(8)).Children(func() {
						for _, sec := range syncIntervals {
							v := sec
							active := func() bool { return st.SyncIntervalSec.Get() == v }
							ui.Button(fmt.Sprintf("%d 秒", v)).
								Style(stChip, s.When(active, stChipActive)).
								OnClick(func() { st.SyncIntervalSec.Set(v) })
						}
					})
				})

				// 3. URL Normalization rules
				ui.Column().Style(stCard, s.Width(s.Fill), s.Padding(14, 16), s.Gap(2)).Children(func() {
					ui.Column().Style(s.Padding(0, 0, 8, 0), s.Gap(3)).Children(func() {
						ui.Text("URL 规范化与去重规则").Style(stEyebrow)
						ui.Box().Style(stEyebrowRule)
					})
					switchRow(
						"去除追踪参数（utm_*、fbclid、gclid、spm 等）",
						"将带不同渠道追踪参数的相同链接合并为一条统一书签",
						st.OptStripTracking,
					)
					switchRow(
						"忽略 www. 前缀",
						"把 www.github.com 与 github.com 归并为同一链接",
						st.OptStripWww,
					)
					switchRow(
						"忽略末尾斜杠与 #fragment",
						"忽略页面锚点与末尾 / 差异，提升重复识别率",
						st.OptStripFragment,
					)
					switchRow(
						"查询参数按字母排序",
						"不同参数顺序（?b=2&a=1 与 ?a=1&b=2）视为同一链接",
						st.OptSortQuery,
					)
				})

				// 4. Shortcuts
				ui.Column().Style(stCard, s.Width(s.Fill), s.Padding(16), s.Gap(10)).Children(func() {
					ui.Column().Style(s.Gap(3)).Children(func() {
						ui.Text("快捷键").Style(stEyebrow)
						ui.Box().Style(stEyebrowRule)
					})
					shortcutRow := func(label, keys string) {
						ui.Row().Style(s.Width(s.Fill), s.Align(s.Center), s.Justify(s.SpaceBetween)).Children(func() {
							ui.Text(label).Style(s.FontSize(12.5), s.TextColor(s.Palette.TextMuted))
							ui.Text(keys).Style(stKbd)
						})
					}
					shortcutRow("全局快速搜索浮窗", "⌥⇧Space")
					shortcutRow("主窗口聚焦搜索", "⌘K")
					shortcutRow("收藏 / 取消星标", "⌘D")
					shortcutRow("打开设置", "⌘,")
				})

				// 5. Automation & Backup
				ui.Column().Style(stCard, s.Width(s.Fill), s.Padding(16), s.Gap(10)).Children(func() {
					ui.Column().Style(s.Gap(3)).Children(func() {
						ui.Text("自动整理与数据备份").Style(stEyebrow)
						ui.Box().Style(stEyebrowRule)
					})
					ui.Text("根据域名规则（如 github.com → #dev、figma.com → #design、weread.qq.com → #读书）批量补充标签，或导出可跨浏览器恢复的备份文件。").Style(stMutedItalic)
					ui.Row().Style(s.Wrap(true), s.Gap(8)).Children(func() {
						ui.PrimaryButton("✦ 一键应用自动标签规则").OnClick(func() {
							st.RunAutoTagRules()
						})
						ui.Button("规范合并重复标题").OnClick(func() {
							st.MergeDuplicateTitles()
						})
						ui.Button("导出 JSON 备份").OnClick(func() {
							st.ExportBackup()
						})
						ui.Button("导出 Netscape HTML").OnClick(func() {
							st.ExportHTML()
						})
					})
				})
			})
		})
	})
}
