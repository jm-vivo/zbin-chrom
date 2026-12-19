package app

import (
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

// MainView constructs the main Cyanotype Archive desktop window UI.
func MainView(st *State) {
	c := ui.Current()
	lightTheme := LightCyanotypeTheme()
	darkTheme := DarkCyanotypeTheme()
	c.SetThemes(lightTheme, darkTheme)

	// Reactively follow user appearance preference (System / Light / Dark)
	ui.Watch(st.Appearance.Get, func(mode, _ AppearanceMode) {
		switch mode {
		case AppearanceLight:
			c.SetTheme(lightTheme)
		case AppearanceDark:
			c.SetTheme(darkTheme)
		default:
			c.SetTheme(nil)
			c.SetThemes(lightTheme, darkTheme)
		}
	})

	// In-app keyboard shortcuts
	ui.Shortcut(ui.Cmd, ui.KeyK, func() {
		st.ActivePage.Set(PageLibrary)
		ui.Flush()
		st.MainSearchEl.Focus()
	})
	ui.Shortcut(ui.Cmd, ui.KeyD, func() {
		if sel := st.SelectedItem.Peek(); sel != nil {
			st.ToggleStar(sel.ID)
		}
	})
	ui.Shortcut(ui.Cmd, ui.KeyComma, func() {
		st.ActivePage.Set(PageSettings)
	})

	ui.Column().
		Style(stFill, s.Background(s.Palette.Background)).
		OnFileDragOver(func(over bool) { st.IsDragOver.Set(over) }).
		OnFileDrop(func(files []string) { st.ImportFilePaths(files) }).
		Children(func() {
			// Main resizable workspace area
			ui.Box().Style(s.Grow(1), s.Height(0), s.Width(s.Fill)).Children(func() {
				ui.Split(
					st.SidebarWidth,
					func() { SidebarView(st) },
					func() {
						ui.Show(func() bool { return st.ActivePage.Get() == PageLibrary }, func() {
							ui.Split(
								st.InspectorWidth,
								func() { BookmarkListView(st) },
								func() { InspectorView(st) },
							).Second().
								Limits(ui.SplitLimits{FirstMin: 340, SecondMin: 270, SecondMax: 460}).
								Reset(336).
								Style(stFill)
						}, func() {
							ui.Show(func() bool { return st.ActivePage.Get() == PageSources }, func() {
								SourcesPageView(st)
							}, func() {
								SettingsPageView(st)
							})
						})
					},
				).Limits(ui.SplitLimits{FirstMin: 190, FirstMax: 310, SecondMin: 480}).
					Reset(236).
					Style(stFill)
			})

			// Bottom status bar
			StatusBarView(st)

			// Window-wide drag-and-drop overlay
			ui.Show(st.IsDragOver, func() {
				ui.Column().Style(
					s.Position(s.Absolute),
					s.Top(0),
					s.Right(0),
					s.Bottom(0),
					s.Left(0),
					s.Align(s.Center),
					s.Justify(s.Center),
					s.Background(s.Palette.Inverse.Alpha(0.92)),
					s.Padding(32),
				).Children(func() {
					ui.Column().Style(
						s.Align(s.Center),
						s.Gap(10),
						s.Padding(28, 40),
						s.Radius(4),
						s.BorderWidth(2),
						s.BorderColor(s.Palette.InverseText.Alpha(0.65)),
						s.Background(s.Palette.Inverse),
					).Children(func() {
						ui.Text("✦").Style(s.FontSize(26), s.TextColor(s.Palette.InverseText))
						ui.Text("松开鼠标即可一键导入书签").Style(s.Font(serifFont), s.FontSize(17), s.FontWeight(s.Semibold), s.TextColor(s.Palette.InverseText))
						ui.Text("自动识别 Chrome Bookmarks、浏览器导出的 .html 书签或 JSON 备份文件").Style(s.FontSize(12), s.Italic(true), s.TextColor(s.Palette.InverseText.Alpha(0.85)))
					})
				})
			})

			// Prussian blue archival toast banner
			ui.Show(func() bool { return st.Toast.Get() != "" }, func() {
				ui.Row().Style(
					s.Position(s.Absolute),
					s.Right(16),
					s.Bottom(44),
					s.Align(s.Center),
					s.Gap(8),
					s.Padding(8, 14),
					s.Radius(3),
					s.BorderWidth(1),
					s.BorderColor(s.Palette.InverseText.Alpha(0.35)),
					s.Background(s.Palette.Inverse),
					s.Shadow(s.BoxShadow{Y: 6, Blur: 18, Color: s.RGBA(0, 0, 0, 0.25)}),
				).Children(func() {
					ui.Text("✦").Style(s.FontSize(12), s.TextColor(s.Palette.InverseText))
					ui.Text(st.Toast).Style(s.FontSize(12), s.FontWeight(s.Medium), s.TextColor(s.Palette.InverseText))
				})
			})
		})
}
