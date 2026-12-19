package app

import (
	"fmt"
	"strings"

	"github.com/jm-vivo/zbin-chrom/internal/core"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

type sortOption struct {
	Field core.SortField
	Label string
}

var sortOptions = []sortOption{
	{Field: core.SortDateAdded, Label: "最近添加"},
	{Field: core.SortDateLastUsed, Label: "最近访问"},
	{Field: core.SortTitle, Label: "标题"},
	{Field: core.SortOccurrences, Label: "多来源"},
}

type syntaxChip struct {
	Label   string
	Snippet string
}

var syntaxChips = []syntaxChip{
	{Label: "GitHub", Snippet: "site:github.com"},
	{Label: "#dev", Snippet: "tag:dev"},
	{Label: "重复项", Snippet: "is:dup"},
	{Label: "星标", Snippet: "is:starred"},
}

var (
	stBookmarkRow = s.Of(
		s.Width(s.Fill),
		s.Padding(10, 14),
		s.Gap(5),
		s.BorderWidth(0, 0, 1, 3),
		s.BorderColor(s.Palette.Border),
		s.Background(s.Palette.Background),
		s.Hover(s.Background(s.Palette.Surface)),
		s.Cursor(s.CursorPointer),
	)

	stBookmarkRowSelected = s.Of(
		s.Background(s.Palette.Selection),
		s.Hover(s.Background(s.Palette.Selection)),
		s.BorderColor(s.Palette.Accent),
	)
)

func toggleQuerySnippet(st *State, snippet string) {
	cur := strings.TrimSpace(st.Query.Peek())
	if strings.Contains(cur, snippet) {
		next := strings.TrimSpace(strings.ReplaceAll(cur, snippet, ""))
		next = strings.Join(strings.Fields(next), " ")
		st.Query.Set(next)
	} else if cur == "" {
		st.Query.Set(snippet)
	} else {
		st.Query.Set(cur + " " + snippet)
	}
}

func PermissionNoticeCard(st *State) {
	ui.Column().Style(stCardAccent, s.Margin(14, 14, 6, 14), s.Padding(14, 16), s.Gap(12)).Children(func() {
		ui.Row().Style(s.Width(s.Fill), s.Align(s.Start), s.Justify(s.SpaceBetween), s.Gap(10)).Children(func() {
			ui.Column().Style(s.Grow(1), s.Gap(4)).Children(func() {
				ui.Text("✦ 一键接入你的全部 Chrome / 浏览器账号").Style(s.Font(serifFont), s.FontSize(14), s.FontWeight(s.Semibold), s.TextColor(s.Palette.Text))
				ui.Box().Style(stEyebrowRule)
				ui.Text("系统默认拦截了直接读取浏览器目录的权限。推荐使用「同步插件一键注入」（免系统权限、支持所有登录的 Google 账号联网实时同步），也可直接拖入书签文件或授予磁盘读取权限。").
					Style(s.FontSize(12), s.LineHeight(1.5), s.TextColor(s.Palette.TextMuted))
			})
			ui.Row().Style(
				stBadgePill,
				s.When(st.BridgeRunning, stBadgeAccent),
				s.Shrink(0),
			).Children(func() {
				ui.Text(func() string {
					if st.BridgeRunning.Get() {
						return fmt.Sprintf("● 同步服务就绪 :%d", st.BridgePort.Get())
					}
					return "○ 同步服务待启动"
				}).Style(s.Font(monoFont), s.FontSize(11), s.TextColor(s.Palette.Accent))
			})
		})

		// 3-step beginner strip
		ui.Row().Style(
			s.Width(s.Fill),
			s.Wrap(true),
			s.Gap(10),
			s.Padding(10, 12),
			s.Radius(3),
			s.BorderWidth(1),
			s.BorderColor(s.Palette.Border),
			s.Background(s.Palette.Background),
		).Children(func() {
			stepCard := func(num, desc string) {
				ui.Column().Style(s.Grow(1), s.MinWidth(140), s.Gap(2)).Children(func() {
					ui.Text(num).Style(s.Font(monoFont), s.FontSize(11), s.FontWeight(s.Semibold), s.TextColor(s.Palette.Accent))
					ui.Text(desc).Style(s.FontSize(11.5), s.TextColor(s.Palette.TextMuted))
				})
			}
			stepCard("01 · 准备插件", "点下方蓝色按钮打开插件目录并自动复制安装地址")
			stepCard("02 · 拖进浏览器", "地址栏粘贴 chrome://extensions，开开发者模式后拖入")
			stepCard("03 · 账号一键注入", "每个 Google 账号窗口点 ✦ 图标 → 一键注入即实时同步")
		})

		ui.Row().Style(s.Width(s.Fill), s.Wrap(true), s.Align(s.Center), s.Gap(8)).Children(func() {
			ui.PrimaryButton("✦ ① 打开同步插件文件夹（免权限 · 推荐） →").
				OnClick(func() { st.PrepareExtensionInstall() })
			ui.Button("选择 / 拖入书签文件").
				OnClick(func() { st.PickAndImportFiles() })
			ui.Button("开启系统磁盘权限").
				OnClick(func() { st.OpenSystemPrivacySettings() })
			ui.Button("使用演示数据 →").Style(stGhostBtn).
				OnClick(func() { st.LoadDemo() })
			ui.Button("详细接入向导").Style(stGhostBtn).
				OnClick(func() { st.ActivePage.Set(PageSources) })
		})
	})
}

func BookmarkListView(st *State) {
	ui.Column().Style(stFill, s.Background(s.Palette.Background)).Children(func() {
		// Top search & archival filter bar
		ui.Column().Style(
			s.Width(s.Fill),
			s.Padding(12, 14),
			s.Gap(10),
			s.Background(s.Palette.Surface),
			s.BorderWidth(0, 0, 1, 0),
			s.BorderColor(s.Palette.Border),
		).Children(func() {
			// Signature combined Cyanotype search bar
			ui.Row().Style(
				s.Width(s.Fill),
				s.Align(s.Center),
				s.Radius(3),
				s.BorderWidth(1),
				s.BorderColor(s.Palette.Accent.Alpha(0.55)),
				s.Background(s.Palette.Background),
				s.Overflow(s.Clip),
			).Children(func() {
				ui.Text("⌕").Style(s.Padding(0, 4, 0, 10), s.FontSize(14), s.TextColor(s.Palette.Accent))
				ti := ui.TextInput(st.Query).
					Search().
					Placeholder("搜索书签… 支持 site: tag: in:邮箱 folder: is:dup 拼音首字母").
					OnSubmit(func() {
						if sel := st.SelectedItem.Peek(); sel != nil {
							st.OpenItem(sel.ID, "")
						}
					})
				ti.Label("搜索书签").Style(
					s.Grow(1),
					s.Background(s.Transparent),
					s.BorderWidth(0),
					s.Focused(s.BorderWidth(0)),
					s.FontSize(13),
				)
				st.MainSearchEl = ti.Element

				ui.Show(func() bool { return st.Query.Get() != "" }, func() {
					ui.Button("×").Label("清空搜索").Style(stGhostBtn, s.Padding(2, 6)).OnClick(func() {
						st.Query.Set("")
					})
				})

				ui.Text("⌘K").Style(stKbd, s.Margin(0, 8, 0, 0))

				ui.PrimaryButton("快搜 →").Style(
					s.Radius(0),
					s.Padding(7, 12),
					s.BorderWidth(0),
				).OnClick(func() {
					if st.Host.ShowQuickSearch != nil {
						st.Host.ShowQuickSearch()
					}
				})
			})

			// Syntax chips + Sort pipe rhythm
			ui.Row().Style(s.Width(s.Fill), s.Wrap(true), s.Align(s.Center), s.Justify(s.SpaceBetween), s.Gap(8)).Children(func() {
				ui.Row().Style(s.Wrap(true), s.Align(s.Center), s.Gap(6)).Children(func() {
					for _, chip := range syntaxChips {
						c := chip
						active := func() bool { return strings.Contains(st.Query.Get(), c.Snippet) }
						ui.Button(c.Label).
							Style(stChip, s.When(active, stChipActive)).
							OnClick(func() { toggleQuerySnippet(st, c.Snippet) })
					}
				})

				ui.Row().Style(s.Align(s.Center), s.Gap(4)).Children(func() {
					for i, opt := range sortOptions {
						o := opt
						if i > 0 {
							ui.Text("|").Style(s.FontSize(11), s.TextColor(s.Palette.TextMuted.Alpha(0.45)))
						}
						active := func() bool { return st.SortBy.Get() == o.Field }
						ui.Button(o.Label).
							Style(
								s.Padding(2, 6),
								s.Radius(3),
								s.BorderWidth(0),
								s.Background(s.Transparent),
								s.FontSize(11.5),
								s.TextColor(s.Palette.TextMuted),
								s.Hover(s.Background(s.Palette.SurfaceHover)),
								s.When(active, s.Background(s.Palette.Selection), s.TextColor(s.Palette.Text), s.FontWeight(s.Semibold)),
								s.Cursor(s.CursorPointer),
							).
							OnClick(func() { st.SortBy.Set(o.Field) })
					}
				})
			})
		})

		// Inline duplicate merge helper bar when viewing Duplicates
		ui.Show(func() bool {
			return st.ActiveView.Get() == string(core.ViewDup) && len(st.DuplicateGroups.Get()) > 0
		}, func() {
			ui.Row().Style(
				s.Width(s.Fill),
				s.Align(s.Center),
				s.Justify(s.SpaceBetween),
				s.Padding(8, 14),
				s.Background(s.Palette.Selection),
				s.BorderWidth(0, 0, 1, 0),
				s.BorderColor(s.Palette.Border),
			).Children(func() {
				ui.Text(func() string {
					return fmt.Sprintf("⧉ 发现 %d 组跨来源或参数变体重复书签，可一键优选最清晰标题", len(st.DuplicateGroups.Get()))
				}).Style(s.FontSize(12), s.TextColor(s.Palette.Text))
				ui.PrimaryButton("✦ 一键规范合并标题").OnClick(func() {
					st.MergeDuplicateTitles()
				})
			})
		})

		// Permission / onboarding notice when no local sources are readable
		ui.Show(func() bool {
			return len(st.Sources.Get()) == 0 && len(st.DiscoveryErrors.Get()) > 0
		}, func() {
			PermissionNoticeCard(st)
		})

		// Virtualized Bookmark List
		ui.Show(func() bool { return len(st.Results.Get()) == 0 }, func() {
			ui.Column().Style(s.Grow(1), s.Width(s.Fill), s.Align(s.Center), s.Justify(s.Center), s.Gap(10), s.Padding(32)).Children(func() {
				ui.Text("✦").Style(s.FontSize(20), s.TextColor(s.Palette.Accent.Alpha(0.6)))
				ui.Text("没有匹配的书签").Style(s.Font(serifFont), s.FontSize(14), s.Italic(true), s.TextColor(s.Palette.TextMuted))
				ui.Show(func() bool { return len(st.Sources.Get()) == 0 }, func() {
					ui.Row().Style(s.Wrap(true), s.Justify(s.Center), s.Gap(8)).Children(func() {
						ui.PrimaryButton("✦ 一键接入多账号书签 →").OnClick(func() { st.ActivePage.Set(PageSources) })
						ui.Button("选择 / 拖入书签文件").OnClick(func() { st.PickAndImportFiles() })
						ui.Button("使用演示数据").Style(stGhostBtn).OnClick(func() { st.LoadDemo() })
					})
				})
			})
		}, func() {
			ui.List(
				st.Results,
				func(h core.SearchHit) string { return h.Item.ID },
				func(hit core.SearchHit, r ui.ListRow) {
					item := hit.Item
					isSelected := func() bool {
						sel := st.SelectedItem.Get()
						return sel != nil && sel.ID == item.ID
					}

					// Deduplicate source badges per row
					var uniqueSources []string
					seen := map[string]bool{}
					for _, occ := range item.Occurrences {
						if !seen[occ.SourceID] {
							seen[occ.SourceID] = true
							uniqueSources = append(uniqueSources, occ.SourceID)
						}
					}

					ui.Column().
						Style(stBookmarkRow, s.When(isSelected, stBookmarkRowSelected)).
						OnClick(func() { st.SelectedID.Set(item.ID) }).
						OnPointer(func(ev ui.PointerEvent) {
							if ev.Kind == ui.PointerPress && ev.Button == 0 && ev.Clicks == 2 {
								st.OpenItem(item.ID, "")
							}
						}).
						Children(func() {
							// Row 1: Title + Star + Relative Time
							ui.Row().Style(s.Width(s.Fill), s.Align(s.Center), s.Justify(s.SpaceBetween), s.Gap(8)).Children(func() {
								ui.Row().Style(s.Grow(1), s.Width(0), s.Align(s.Center), s.Gap(6)).Children(func() {
									if item.Starred {
										ui.Text("★").Style(s.FontSize(12), s.TextColor(colorStar), s.Shrink(0))
									}
									ui.Text(item.Title).Style(
										s.Grow(1),
										s.SingleLine(true),
										s.FontSize(13.5),
										s.FontWeight(s.Semibold),
										s.TextColor(s.Palette.Text),
									)
								})
								ui.Text(formatRelativeTime(item.DateAdded)).Style(s.FontSize(11), s.Italic(true), s.TextColor(s.Palette.TextMuted), s.Shrink(0))
							})

							// Row 2: URL / Host
							ui.Text(item.URL).Style(
								s.Width(s.Fill),
								s.SingleLine(true),
								s.Font(monoFont),
								s.FontSize(11),
								s.TextColor(s.Palette.TextMuted),
							)

							// Row 3: Source badges + Tags + Health
							ui.Row().Style(s.Width(s.Fill), s.Wrap(true), s.Align(s.Center), s.Gap(6)).Children(func() {
								for _, srcID := range uniqueSources {
									src := st.SourceByID(srcID)
									ui.Row().Style(stBadgePill).Children(func() {
										if src != nil {
											sourceDot(src.Browser, 6)
										}
										ui.Text(st.FormatSourceLabel(srcID)).Style(s.FontSize(11), s.TextColor(s.Palette.Text))
									})
								}
								if len(item.Occurrences) >= 2 {
									ui.Row().Style(stBadgeWarn).Children(func() {
										ui.Text(fmt.Sprintf("⧉ %d 处", len(item.Occurrences))).Style(s.FontSize(10.5), s.TextColor(s.Palette.Warning))
									})
								}
								if item.Health == core.HealthDead {
									ui.Row().Style(stBadgeDanger).Children(func() {
										ui.Text("⚠ 失效").Style(s.FontSize(10.5), s.TextColor(s.Palette.Danger))
									})
								}
								for _, tg := range item.Tags {
									ui.Text("#"+tg).Style(s.FontSize(11), s.TextColor(s.Palette.Accent))
								}
							})
						})
				},
			).
				EstimatedRowHeight(84).
				Select(st.SelectedID).
				RowLabel(func(h core.SearchHit) string { return h.Item.Title }).
				OnActivate(func(h core.SearchHit) { st.OpenItem(h.Item.ID, "") }).
				Label("书签列表").
				Style(s.Grow(1), s.Height(0), s.Width(s.Fill))
		})
	})
}
