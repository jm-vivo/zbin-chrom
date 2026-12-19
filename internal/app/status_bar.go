package app

import (
	"fmt"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

func StatusBarView(st *State) {
	ui.Row().Style(
		s.Width(s.Fill),
		s.Align(s.Center),
		s.Justify(s.SpaceBetween),
		s.Padding(6, 14),
		s.Background(s.Palette.Surface),
		s.BorderWidth(1, 0, 0, 0),
		s.BorderColor(s.Palette.Border),
	).Children(func() {
		// Left metadata with archival vertical pipes
		ui.Row().Style(s.Align(s.Center), s.Gap(8)).Children(func() {
			ui.Text(func() string {
				return fmt.Sprintf("%d 条", len(st.Results.Get()))
			}).Style(s.Font(monoFont), s.FontSize(11.5), s.FontWeight(s.Semibold), s.TextColor(s.Palette.Text))

			ui.Text("|").Style(s.FontSize(11), s.TextColor(s.Palette.TextMuted.Alpha(0.45)))

			ui.Text(func() string {
				if st.SyncStatus.Get() == SyncSyncing {
					return "同步中…"
				}
				ts := st.LastSyncedAt.Get()
				if ts == 0 {
					return "尚未同步"
				}
				return "上次同步 " + formatRelativeTime(ts)
			}).Style(stMutedItalic)

			ui.Text("|").Style(s.FontSize(11), s.TextColor(s.Palette.TextMuted.Alpha(0.45)))

			ui.Row().
				Focusable().
				Label("多账号同步状态").
				Style(stBadgePill, s.When(st.BridgeRunning, stBadgeAccent), s.Cursor(s.CursorPointer)).
				OnClick(func() { st.ActivePage.Set(PageSources) }).
				Children(func() {
					ui.Text(func() string {
						if st.BridgeRunning.Get() {
							return fmt.Sprintf("● 多账号同步就绪 :%d", st.BridgePort.Get())
						}
						return "＋ 接入浏览器账号"
					}).Style(s.FontSize(11), s.TextColor(s.Palette.Accent))
				})

			ui.Show(st.IsDemoMode, func() {
				ui.Row().Style(stBadgeWarn).Children(func() {
					ui.Text("演示数据").Style(s.FontSize(11), s.TextColor(s.Palette.Warning))
				})
			})
		})

		// Right actions
		ui.Row().Style(s.Align(s.Center), s.Gap(6)).Children(func() {
			ui.Row().
				Focusable().
				Label("快速搜索").
				Style(
					s.Align(s.Center),
					s.Gap(6),
					s.Padding(3, 8),
					s.Radius(3),
					s.BorderWidth(1),
					s.BorderColor(s.Palette.Border),
					s.Background(s.Palette.Background),
					s.Hover(s.Background(s.Palette.SurfaceHover)),
					s.Cursor(s.CursorPointer),
				).
				OnClick(func() {
					if st.Host.ShowQuickSearch != nil {
						st.Host.ShowQuickSearch()
					}
				}).
				Children(func() {
					ui.Text("✦ 快速搜索").Style(s.FontSize(11.5), s.FontWeight(s.Medium), s.TextColor(s.Palette.Text))
					ui.Text("⌥⇧Space").Style(stKbd)
				})

			ui.Button("＋ 接入/导入").Style(stGhostBtn, s.FontSize(11.5)).OnClick(func() {
				st.ActivePage.Set(PageSources)
			})
			ui.Button("导出 HTML").Style(stGhostBtn, s.FontSize(11.5)).OnClick(func() {
				st.ExportHTML()
			})
			ui.Button(func() string {
				if st.SyncStatus.Get() == SyncSyncing {
					return "同步中…"
				}
				return "⟳ 同步"
			}).Disabled(func() bool { return st.SyncStatus.Get() == SyncSyncing }).
				Style(stGhostBtn, s.FontSize(11.5)).
				OnClick(func() { st.SyncAll(false, false) })
		})
	})
}
