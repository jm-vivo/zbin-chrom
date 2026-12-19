package app

import (
	"fmt"
	"strings"

	"github.com/jm-vivo/zbin-chrom/internal/core"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

type smartViewDef struct {
	ID    core.SmartView
	Icon  string
	Label string
}

var smartViews = []smartViewDef{
	{ID: core.ViewAll, Icon: "✦", Label: "全部书签"},
	{ID: core.ViewStarred, Icon: "★", Label: "星标收藏"},
	{ID: core.ViewRecent, Icon: "◷", Label: "最近添加"},
	{ID: core.ViewInbox, Icon: "▢", Label: "待整理"},
	{ID: core.ViewDup, Icon: "⧉", Label: "重复项"},
	{ID: core.ViewDead, Icon: "⚠", Label: "失效链接"},
}

var (
	stNavItem = s.Of(
		s.Direction(s.Horizontal),
		s.Align(s.Center),
		s.Justify(s.SpaceBetween),
		s.Width(s.Fill),
		s.Padding(6, 9),
		s.Radius(3),
		s.BorderWidth(0, 0, 0, 2),
		s.BorderColor(s.Transparent),
		s.Background(s.Transparent),
		s.Hover(s.Background(s.Palette.SurfaceHover)),
		s.Cursor(s.CursorPointer),
	)

	stNavItemActive = s.Of(
		s.Direction(s.Horizontal),
		s.Align(s.Center),
		s.Justify(s.SpaceBetween),
		s.Width(s.Fill),
		s.Padding(6, 9),
		s.Radius(3),
		s.BorderWidth(0, 0, 0, 2),
		s.BorderColor(s.Palette.Accent),
		s.Background(s.Palette.Selection),
		s.Hover(s.Background(s.Palette.Selection)),
		s.Cursor(s.CursorPointer),
	)

	stSidebarTag = s.Of(
		s.Direction(s.Horizontal),
		s.Align(s.Center),
		s.Gap(4),
		s.Padding(2, 7),
		s.Radius(3),
		s.BorderWidth(1),
		s.BorderColor(s.Palette.Text.Alpha(0.25)),
		s.Background(s.Palette.Surface.Alpha(0.55)),
		s.Hover(s.Background(s.Palette.SurfaceHover)),
		s.Cursor(s.CursorPointer),
	)

	stSidebarTagActive = s.Of(
		s.Direction(s.Horizontal),
		s.Align(s.Center),
		s.Gap(4),
		s.Padding(2, 7),
		s.Radius(3),
		s.BorderWidth(1),
		s.BorderColor(s.Palette.Accent),
		s.Background(s.Palette.Accent),
		s.Cursor(s.CursorPointer),
	)
)

func SidebarView(st *State) {
	c := ui.Current()
	bar := c.TitleBar()
	sidebarTheme := ui.NewMemoFunc(func() *ui.Theme {
		mode := st.Appearance.Get()
		dark := mode == AppearanceDark || (mode == AppearanceSystem && c.Theme().Dark)
		return SidebarCyanotypeTheme(dark)
	}, nil)

	ui.Themed(sidebarTheme).Style(
		s.Width(s.Fill),
		s.Height(s.Fill),
		s.BorderWidth(0, 1, 0, 0),
		s.BorderColor(s.Palette.Border),
	).Children(func() {
		// Window drag header respecting macOS traffic lights
		ui.Row().DragWindow().Style(
			s.Dynamic(func() s.Attr {
				b := bar.Get()
				h := max(b.Height, float32(42))
				left := max(b.Left, float32(14))
				return s.Of(
					s.Height(h),
					s.Padding(0, 12, 0, left),
				)
			}),
			s.Width(s.Fill),
			s.Align(s.Center),
			s.Justify(s.SpaceBetween),
			s.BorderWidth(0, 0, 1, 0),
			s.BorderColor(s.Palette.Border),
		).Children(func() {
			ui.Row().Style(s.Align(s.Center), s.Gap(6)).Children(func() {
				ui.Text("✦").Style(s.FontSize(13), s.TextColor(s.Palette.Accent))
				ui.Text("书签中枢").Style(s.Font(serifFont), s.FontSize(14), s.FontWeight(s.Semibold), s.TextColor(s.Palette.Text))
			})
		})

		// Scrollable sidebar sections
		ui.ScrollView().Style(s.Grow(1), s.Height(0), s.Width(s.Fill)).Children(func() {
			ui.Column().Style(s.Width(s.Fill), s.Padding(14, 10), s.Gap(18)).Children(func() {
				// 1. Smart Views
				ui.Column().Style(s.Width(s.Fill), s.Gap(3)).Children(func() {
					ui.Column().Style(s.Padding(0, 6, 4, 6), s.Gap(3)).Children(func() {
						ui.Text("智能视图").Style(stSidebarEyebrow)
						ui.Box().Style(stSidebarRule)
					})
					for _, def := range smartViews {
						d := def
						isActive := func() bool {
							return st.ActivePage.Get() == PageLibrary && st.ActiveView.Get() == string(d.ID)
						}
						ui.Row().
							Focusable().
							Label(d.Label).
							Style(stNavItem, s.When(isActive, stNavItemActive)).
							OnClick(func() { st.SetActiveView(string(d.ID)) }).
							Children(func() {
								ui.Row().Style(s.Align(s.Center), s.Gap(7)).Children(func() {
									iconColor := s.Palette.TextMuted
									if d.ID == core.ViewStarred {
										iconColor = colorStar
									} else if d.ID == core.ViewDead {
										iconColor = s.Palette.Warning
									}
									ui.Text(d.Icon).Style(s.Width(14), s.FontSize(12), s.TextAlign(s.Center), s.TextColor(iconColor))
									ui.Text(d.Label).Style(
										s.FontSize(13),
										s.TextColor(s.Palette.Text),
										s.When(isActive, s.FontWeight(s.Semibold)),
									)
								})
								ui.Text(func() string {
									vc := st.Counts.Get()
									switch d.ID {
									case core.ViewAll:
										return fmt.Sprintf("%d", vc.All)
									case core.ViewStarred:
										return fmt.Sprintf("%d", vc.Starred)
									case core.ViewRecent:
										return fmt.Sprintf("%d", vc.Recent)
									case core.ViewInbox:
										return fmt.Sprintf("%d", vc.Inbox)
									case core.ViewDup:
										return fmt.Sprintf("%d", vc.Dup)
									case core.ViewDead:
										return fmt.Sprintf("%d", vc.Dead)
									default:
										return "0"
									}
								}).Style(s.Font(monoFont), s.FontSize(11), s.TextColor(s.Palette.TextMuted))
							})
					}
				})

				// 2. Sources (Browser -> Profile/Google Account)
				ui.Column().Style(s.Width(s.Fill), s.Gap(4)).Children(func() {
					ui.Row().Style(s.Width(s.Fill), s.Align(s.End), s.Justify(s.SpaceBetween), s.Padding(0, 6, 3, 6)).Children(func() {
						ui.Column().Style(s.Gap(3)).Children(func() {
							ui.Text("来源账号").Style(stSidebarEyebrow)
							ui.Box().Style(stSidebarRule)
						})
						ui.Row().
							Focusable().
							Label("接入账号").
							Style(
								s.Padding(2, 6),
								s.Radius(3),
								s.Hover(s.Background(s.Palette.SurfaceHover)),
								s.Cursor(s.CursorPointer),
							).
							OnClick(func() { st.ActivePage.Set(PageSources) }).
							Children(func() {
								ui.Text("＋ 接入账号").Style(s.FontSize(11), s.TextColor(s.Palette.Accent))
							})
					})

					ui.Show(func() bool { return len(st.Sources.Get()) == 0 }, func() {
						ui.Text("暂无已连接来源").Style(s.Padding(4, 6), s.FontSize(11.5), s.Italic(true), s.TextColor(s.Palette.TextMuted))
					}, func() {
						ui.For(st.Sources, func(src core.Source) string { return src.ID }, func(src core.Source) {
							viewID := "source:" + src.ID
							isActive := func() bool {
								return st.ActivePage.Get() == PageLibrary && st.ActiveView.Get() == viewID
							}
							meta := core.GetBrowserMeta(src.Browser)
							prefix := ""
							if src.Origin == core.OriginExtension {
								prefix = "✦ "
							}
							label := prefix + meta.ShortLabel + "·" + src.Name
							if src.Account != "" {
								user := strings.Split(src.Account, "@")[0]
								if user != "" && !strings.EqualFold(user, src.Name) {
									label = prefix + src.Name + " (" + user + ")"
								}
							}
							ui.Row().
								Focusable().
								Label(label).
								Style(stNavItem, s.When(isActive, stNavItemActive)).
								OnClick(func() { st.SetActiveView(viewID) }).
								Children(func() {
									ui.Row().Style(s.Grow(1), s.Width(0), s.Align(s.Center), s.Gap(7)).Children(func() {
										sourceDot(src.Browser, 7)
										ui.Text(label).Style(
											s.Grow(1),
											s.SingleLine(true),
											s.FontSize(12.5),
											s.TextColor(s.Palette.Text),
											s.When(!src.Enabled, s.Opacity(0.45)),
										)
									})
									ui.Text(func() string {
										return fmt.Sprintf("%d", st.Counts.Get().BySource[src.ID])
									}).Style(s.Font(monoFont), s.FontSize(11), s.TextColor(s.Palette.TextMuted), s.Shrink(0))
								})
						})
					})
				})

				// 3. Tags
				ui.Column().Style(s.Width(s.Fill), s.Gap(6)).Children(func() {
					ui.Column().Style(s.Padding(0, 6), s.Gap(3)).Children(func() {
						ui.Text("标签").Style(stSidebarEyebrow)
						ui.Box().Style(stSidebarRule)
					})
					ui.Show(func() bool { return len(st.Counts.Get().ByTag) == 0 }, func() {
						ui.Text("暂无标签").Style(s.Padding(2, 6), s.FontSize(11.5), s.Italic(true), s.TextColor(s.Palette.TextMuted))
					}, func() {
						tagsMemo := ui.NewMemoFunc(func() []TagCount { return st.Counts.Get().ByTag }, nil)
						ui.Row().Style(s.Width(s.Fill), s.Wrap(true), s.Gap(5), s.Padding(0, 4)).Children(func() {
							ui.For(tagsMemo, func(tc TagCount) string { return tc.Tag }, func(tc TagCount) {
								viewID := "tag:" + tc.Tag
								isActive := func() bool {
									return st.ActivePage.Get() == PageLibrary && st.ActiveView.Get() == viewID
								}
								ui.Row().
									Focusable().
									Label("#" + tc.Tag).
									Style(stSidebarTag, s.When(isActive, stSidebarTagActive)).
									OnClick(func() { st.SetActiveView(viewID) }).
									Children(func() {
										ui.Text("#"+tc.Tag).Style(
											s.FontSize(11.5),
											s.TextColor(s.Palette.Text),
											s.When(isActive, s.TextColor(s.Palette.AccentText), s.FontWeight(s.Semibold)),
										)
										ui.Text(fmt.Sprintf("%d", tc.Count)).Style(
											s.Font(monoFont),
											s.FontSize(10.5),
											s.TextColor(s.Palette.TextMuted),
											s.When(isActive, s.TextColor(s.Palette.AccentText)),
										)
									})
							})
						})
					})
				})
			})
		})

		// Bottom navigation bar
		ui.Row().Style(
			s.Width(s.Fill),
			s.Align(s.Center),
			s.Gap(4),
			s.Padding(8, 10),
			s.BorderWidth(1, 0, 0, 0),
			s.BorderColor(s.Palette.Border),
		).Children(func() {
			isSources := func() bool { return st.ActivePage.Get() == PageSources }
			isSettings := func() bool { return st.ActivePage.Get() == PageSettings }

			ui.Row().
				Focusable().
				Label("来源管理").
				Style(
					s.Grow(1),
					s.Justify(s.Center),
					s.Padding(6, 8),
					s.Radius(3),
					s.Hover(s.Background(s.Palette.SurfaceHover)),
					s.When(isSources, s.Background(s.Palette.Selection)),
					s.Cursor(s.CursorPointer),
				).
				OnClick(func() { st.ActivePage.Set(PageSources) }).
				Children(func() {
					ui.Text("来源管理").Style(s.FontSize(12), s.FontWeight(s.Medium), s.TextColor(s.Palette.Text))
				})

			ui.Text("|").Style(s.FontSize(11), s.TextColor(s.Palette.TextMuted.Alpha(0.45)))

			ui.Row().
				Focusable().
				Label("设置").
				Style(
					s.Grow(1),
					s.Justify(s.Center),
					s.Padding(6, 8),
					s.Radius(3),
					s.Hover(s.Background(s.Palette.SurfaceHover)),
					s.When(isSettings, s.Background(s.Palette.Selection)),
					s.Cursor(s.CursorPointer),
				).
				OnClick(func() { st.ActivePage.Set(PageSettings) }).
				Children(func() {
					ui.Text("设置").Style(s.FontSize(12), s.FontWeight(s.Medium), s.TextColor(s.Palette.Text))
				})
		})
	})
}
