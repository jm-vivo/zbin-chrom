package app

import (
	"fmt"
	"strings"

	"github.com/jm-vivo/zbin-chrom/internal/core"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

var (
	stQuickRow = s.Of(
		s.Width(s.Fill),
		s.Direction(s.Horizontal),
		s.Align(s.Center),
		s.Justify(s.SpaceBetween),
		s.Padding(8, 14),
		s.Gap(10),
		s.Radius(3),
		s.Background(s.Transparent),
		s.Hover(s.Background(s.Palette.SurfaceHover)),
		s.Cursor(s.CursorPointer),
	)

	stQuickRowChosen = s.Of(
		s.Background(s.Palette.Selection),
		s.Hover(s.Background(s.Palette.Selection)),
	)
)

// QuickSearchView renders the floating Spotlight-style bookmark launcher panel in Midnight Cyanotype theme.
func QuickSearchView(st *State) {
	c := ui.Current()
	c.SetTheme(DarkCyanotypeTheme())

	// Keep highlight pinned to the first matching result when query changes
	ui.Watch(st.QuickQuery.Get, func(_, _ string) {
		hits := st.QuickResults.Peek()
		if len(hits) > 0 {
			st.QuickSelectedID.Set(hits[0].Item.ID)
		} else {
			st.QuickSelectedID.Set("")
		}
	})

	openChosen := func() {
		hits := st.QuickResults.Peek()
		if len(hits) == 0 {
			return
		}
		targetID := st.QuickSelectedID.Peek()
		if targetID == "" {
			targetID = hits[0].Item.ID
		}
		if st.Host.HideQuickSearch != nil {
			st.Host.HideQuickSearch()
		}
		st.OpenItem(targetID, "")
	}

	copyChosen := func() {
		hits := st.QuickResults.Peek()
		if len(hits) == 0 {
			return
		}
		targetID := st.QuickSelectedID.Peek()
		if targetID == "" {
			targetID = hits[0].Item.ID
		}
		st.CopyLink(targetID, false)
	}

	ui.Shortcut(ui.Cmd, ui.KeyC, copyChosen)

	ui.Column().Style(
		stFill,
		s.Background(s.Palette.Background),
		s.BorderWidth(1),
		s.BorderColor(s.Palette.BorderStrong),
		s.Radius(6),
		s.Overflow(s.Clip),
	).Children(func() {
		// Top search input bar
		ui.Row().Style(
			s.Width(s.Fill),
			s.Align(s.Center),
			s.Padding(12, 16),
			s.Gap(10),
			s.Background(s.Palette.Surface),
			s.BorderWidth(0, 0, 1, 0),
			s.BorderColor(s.Palette.Border),
		).Children(func() {
			ui.Text("✦").Style(s.FontSize(16), s.TextColor(s.Palette.Accent))
			ti := ui.TextInput(st.QuickQuery).
				Search().
				Placeholder("快速搜索全部 Google 账号与浏览器书签… 支持 site: tag: in: 拼音首字母").
				OnSubmit(openChosen).
				OnTextKey(func(k ui.TextKey) bool {
					switch k.Key {
					case ui.KeyDown:
						st.MoveQuickSelection(1)
						return true
					case ui.KeyUp:
						st.MoveQuickSelection(-1)
						return true
					case ui.KeyEscape:
						if st.QuickQuery.Peek() != "" {
							st.QuickQuery.Set("")
						} else if st.Host.HideQuickSearch != nil {
							st.Host.HideQuickSearch()
						}
						return true
					}
					return false
				})
			ti.Label("快速搜索书签").Style(
				s.Grow(1),
				s.FontSize(16),
				s.Background(s.Transparent),
				s.BorderWidth(0),
				s.Focused(s.BorderWidth(0)),
			)
			st.QuickSearchEl = ti.Element
		})

		// Section caption
		ui.Row().Style(s.Width(s.Fill), s.Align(s.Center), s.Justify(s.SpaceBetween), s.Padding(6, 16, 4, 16)).Children(func() {
			ui.Text(func() string {
				if strings.TrimSpace(st.QuickQuery.Get()) == "" {
					return "RECENTLY OPENED · 最近打开与常用书签"
				}
				return fmt.Sprintf("MATCHING BOOKMARKS · 共找到 %d 条结果", len(st.QuickResults.Get()))
			}).Style(s.Font(serifFont), s.FontSize(10.5), s.LetterSpacing(1.1), s.TextColor(s.Palette.TextMuted))
		})

		// Virtualized results
		ui.Show(func() bool { return len(st.QuickResults.Get()) == 0 }, func() {
			ui.Column().Style(s.Grow(1), s.Width(s.Fill), s.Align(s.Center), s.Justify(s.Center), s.Gap(6)).Children(func() {
				ui.Text("没有匹配的书签").Style(s.Font(serifFont), s.FontSize(14), s.Italic(true), s.TextColor(s.Palette.TextMuted))
				ui.Text("试试输入域名片段、标签 tag:dev 或中文拼音首字母（如 fs）").Style(stMutedItalic)
			})
		}, func() {
			ui.List(
				st.QuickResults,
				func(h core.SearchHit) string { return h.Item.ID },
				func(hit core.SearchHit, _ ui.ListRow) {
					item := hit.Item
					isChosen := func() bool {
						cur := st.QuickSelectedID.Get()
						if cur == "" {
							hits := st.QuickResults.Get()
							return len(hits) > 0 && hits[0].Item.ID == item.ID
						}
						return cur == item.ID
					}

					var firstSrc *core.Source
					firstLabel := ""
					if len(item.Occurrences) > 0 {
						firstSrc = st.SourceByID(item.Occurrences[0].SourceID)
						firstLabel = st.FormatSourceLabel(item.Occurrences[0].SourceID)
					}

					ui.Row().
						Style(stQuickRow, s.When(isChosen, stQuickRowChosen)).
						OnClick(func() {
							st.QuickSelectedID.Set(item.ID)
							openChosen()
						}).
						Children(func() {
							ui.Column().Style(s.Grow(1), s.Width(0), s.Gap(2)).Children(func() {
								ui.Row().Style(s.Align(s.Center), s.Gap(6)).Children(func() {
									if item.Starred {
										ui.Text("★").Style(s.FontSize(11), s.TextColor(colorStar))
									}
									ui.Text(item.Title).Style(s.Grow(1), s.SingleLine(true), s.FontSize(13.5), s.FontWeight(s.Semibold), s.TextColor(s.Palette.Text))
								})
								ui.Text(item.URL).Style(stMonoSmall, s.SingleLine(true))
							})

							if firstLabel != "" {
								ui.Row().Style(stBadgePill, s.Shrink(0)).Children(func() {
									if firstSrc != nil {
										sourceDot(firstSrc.Browser, 6)
									}
									ui.Text(firstLabel).Style(s.FontSize(11), s.TextColor(s.Palette.Text))
								})
							}
						})
				},
			).
				EstimatedRowHeight(54).
				Label("快速搜索结果").
				Style(s.Grow(1), s.Height(0), s.Width(s.Fill), s.Padding(4, 8))
		})

		// Footer keyboard hints
		ui.Row().Style(
			s.Width(s.Fill),
			s.Align(s.Center),
			s.Justify(s.SpaceBetween),
			s.Padding(8, 16),
			s.Background(s.Palette.Surface),
			s.BorderWidth(1, 0, 0, 0),
			s.BorderColor(s.Palette.Border),
		).Children(func() {
			ui.Row().Style(s.Align(s.Center), s.Gap(14)).Children(func() {
				ui.Text("↵ 打开书签").Style(s.FontSize(11), s.TextColor(s.Palette.TextMuted))
				ui.Text("↑↓ 切换").Style(s.FontSize(11), s.TextColor(s.Palette.TextMuted))
				ui.Text("⌘C 复制链接").Style(s.FontSize(11), s.TextColor(s.Palette.TextMuted))
				ui.Text("Esc 关闭").Style(s.FontSize(11), s.TextColor(s.Palette.TextMuted))
			})
			ui.Button("打开主窗口").Style(stGhostBtn, s.FontSize(11), s.Padding(2, 6)).OnClick(func() {
				if st.Host.HideQuickSearch != nil {
					st.Host.HideQuickSearch()
				}
				if st.Host.FocusMainWindow != nil {
					st.Host.FocusMainWindow()
				}
			})
		})
	})
}
