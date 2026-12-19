package app

import (
	"fmt"
	"strings"

	"github.com/jm-vivo/zbin-chrom/internal/core"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

func InspectorView(st *State) {
	tagDraft := ui.NewSignal("")
	noteDraft := ui.NewSignal("")

	// Keep noteDraft synchronized whenever the selected bookmark changes
	ui.Watch(func() string {
		sel := st.SelectedItem.Get()
		if sel == nil {
			return ""
		}
		return sel.ID + "\x00" + sel.Note
	}, func(_, _ string) {
		sel := st.SelectedItem.Peek()
		if sel == nil {
			noteDraft.Set("")
			return
		}
		if noteDraft.Peek() != sel.Note {
			noteDraft.Set(sel.Note)
		}
	})

	submitTag := func() {
		sel := st.SelectedItem.Peek()
		val := strings.TrimSpace(tagDraft.Peek())
		if sel == nil || val == "" {
			return
		}
		st.AddTag(sel.ID, val)
		tagDraft.Set("")
	}

	saveNote := func() {
		sel := st.SelectedItem.Peek()
		if sel == nil {
			return
		}
		st.SetNote(sel.ID, noteDraft.Peek())
		st.ShowToast("备注已保存")
	}

	ui.Column().Style(
		stFill,
		s.Background(s.Palette.Surface),
		s.BorderWidth(0, 0, 0, 1),
		s.BorderColor(s.Palette.Border),
	).Children(func() {
		ui.Show(func() bool { return st.SelectedItem.Get() == nil }, func() {
			ui.Column().Style(s.Grow(1), s.Width(s.Fill), s.Align(s.Center), s.Justify(s.Center), s.Gap(8), s.Padding(24)).Children(func() {
				ui.Text("✦").Style(s.FontSize(18), s.TextColor(s.Palette.Accent.Alpha(0.5)))
				ui.Text("选择一条书签查看详情").Style(s.Font(serifFont), s.FontSize(13.5), s.Italic(true), s.TextColor(s.Palette.TextMuted))
			})
		}, func() {
			ui.ScrollView().Style(s.Grow(1), s.Height(0), s.Width(s.Fill)).Children(func() {
				ui.Column().Style(s.Width(s.Fill), s.Padding(16), s.Gap(16)).Children(func() {
					// 1. Header: Serif title + Star + URL box + dates
					ui.Column().Style(s.Width(s.Fill), s.Gap(8)).Children(func() {
						ui.Row().Style(s.Width(s.Fill), s.Align(s.Start), s.Justify(s.SpaceBetween), s.Gap(8)).Children(func() {
							ui.Text(func() string {
								if it := st.SelectedItem.Get(); it != nil {
									return it.Title
								}
								return ""
							}).Style(s.Grow(1), s.Font(serifFont), s.FontSize(16), s.FontWeight(s.Semibold), s.LineHeight(1.35), s.TextColor(s.Palette.Text))

							ui.Button(func() string {
								if it := st.SelectedItem.Get(); it != nil && it.Starred {
									return "★"
								}
								return "☆"
							}).Label("切换星标").Style(
								s.Padding(4, 9),
								s.Shrink(0),
								s.Dynamic(func() s.Attr {
									if it := st.SelectedItem.Get(); it != nil && it.Starred {
										return s.TextColor(colorStar)
									}
									return s.TextColor(s.Palette.TextMuted)
								}),
							).OnClick(func() {
								if it := st.SelectedItem.Peek(); it != nil {
									st.ToggleStar(it.ID)
								}
							})
						})

						ui.Column().Style(
							s.Width(s.Fill),
							s.Padding(8, 10),
							s.Radius(3),
							s.BorderWidth(1),
							s.BorderColor(s.Palette.Border),
							s.Background(s.Palette.Background),
						).Children(func() {
							ui.Text(func() string {
								if it := st.SelectedItem.Get(); it != nil {
									return it.URL
								}
								return ""
							}).Style(s.Font(monoFont), s.FontSize(11.5), s.LineHeight(1.45), s.TextColor(s.Palette.Accent))
						})

						ui.Row().Style(s.Wrap(true), s.Align(s.Center), s.Gap(6)).Children(func() {
							ui.Text(func() string {
								if it := st.SelectedItem.Get(); it != nil {
									return "添加于 " + formatRelativeTime(it.DateAdded)
								}
								return ""
							}).Style(stMutedItalic)

							ui.Show(func() bool {
								it := st.SelectedItem.Get()
								return it != nil && it.DateLastUsed > 0
							}, func() {
								ui.Row().Style(s.Align(s.Center), s.Gap(6)).Children(func() {
									ui.Text("|").Style(s.FontSize(11), s.TextColor(s.Palette.TextMuted.Alpha(0.45)))
									ui.Text(func() string {
										if it := st.SelectedItem.Get(); it != nil {
											return "最近访问 " + formatRelativeTime(it.DateLastUsed)
										}
										return ""
									}).Style(stMutedItalic)
								})
							})

							ui.Show(func() bool {
								it := st.SelectedItem.Get()
								return it != nil && it.Health == core.HealthDead
							}, func() {
								ui.Row().Style(stBadgeDanger).Children(func() {
									ui.Text("疑似失效").Style(s.FontSize(11), s.TextColor(s.Palette.Danger))
								})
							})
						})
					})

					// 2. Primary actions
					ui.Row().Style(s.Width(s.Fill), s.Wrap(true), s.Gap(6)).Children(func() {
						ui.PrimaryButton("默认打开 →").OnClick(func() {
							if it := st.SelectedItem.Peek(); it != nil {
								st.OpenItem(it.ID, "")
							}
						})

						ui.PopoverMenuButton("在…中打开", func(m *ui.Menu) {
							sel := st.SelectedItem.Peek()
							if sel == nil {
								return
							}
							itemID := sel.ID
							for _, src := range st.Sources.Peek() {
								if !src.Enabled {
									continue
								}
								srcCopy := src
								m.Item(st.FormatSourceLabel(srcCopy.ID)).OnClick(func() {
									st.OpenItem(itemID, srcCopy.ID)
								})
							}
						})

						ui.Button("复制链接").OnClick(func() {
							if it := st.SelectedItem.Peek(); it != nil {
								st.CopyLink(it.ID, false)
							}
						})

						ui.Button("Markdown").Style(stGhostBtn).OnClick(func() {
							if it := st.SelectedItem.Peek(); it != nil {
								st.CopyLink(it.ID, true)
							}
						})
					})

					// 3. Occurrences across browsers
					ui.Column().Style(
						s.Width(s.Fill),
						s.Gap(8),
						s.Padding(12, 0, 0, 0),
						s.BorderWidth(1, 0, 0, 0),
						s.BorderColor(s.Palette.Border),
					).Children(func() {
						ui.Column().Style(s.Gap(3)).Children(func() {
							ui.Text(func() string {
								if it := st.SelectedItem.Get(); it != nil {
									return fmt.Sprintf("出现在 %d 个来源", len(it.Occurrences))
								}
								return "出现在 0 个来源"
							}).Style(stEyebrow)
							ui.Box().Style(stEyebrowRule)
						})

						occMemo := ui.NewMemoFunc(func() []core.Occurrence {
							if it := st.SelectedItem.Get(); it != nil {
								return it.Occurrences
							}
							return nil
						}, nil)

						ui.For(occMemo, func(o core.Occurrence) string { return o.SourceID + "|" + o.GUID }, func(occ core.Occurrence) {
							src := st.SourceByID(occ.SourceID)
							ui.Column().Style(
								s.Width(s.Fill),
								s.Padding(8, 10),
								s.Gap(4),
								s.Radius(3),
								s.BorderWidth(1),
								s.BorderColor(s.Palette.Border),
								s.Background(s.Palette.Background),
							).Children(func() {
								ui.Row().Style(s.Width(s.Fill), s.Align(s.Center), s.Justify(s.SpaceBetween), s.Gap(6)).Children(func() {
									ui.Row().Style(s.Align(s.Center), s.Gap(6)).Children(func() {
										if src != nil {
											sourceDot(src.Browser, 7)
										}
										ui.Text(st.FormatSourceLabel(occ.SourceID)).Style(s.FontSize(12), s.FontWeight(s.Semibold), s.TextColor(s.Palette.Text))
									})
									ui.Button("打开 →").Style(stGhostBtn, s.Padding(2, 6), s.FontSize(11.5), s.TextColor(s.Palette.Accent)).OnClick(func() {
										if it := st.SelectedItem.Peek(); it != nil {
											st.OpenItem(it.ID, occ.SourceID)
										}
									})
								})
								if len(occ.FolderPath) > 0 {
									ui.Text("/"+strings.Join(occ.FolderPath, " / ")).Style(stMonoSmall, s.SingleLine(true))
								}
								if sel := st.SelectedItem.Peek(); sel != nil && occ.Title != sel.Title {
									ui.Text("原标题：" + occ.Title).Style(stMutedItalic, s.SingleLine(true))
								}
							})
						})
					})

					// 4. Tags editor
					ui.Column().Style(
						s.Width(s.Fill),
						s.Gap(8),
						s.Padding(12, 0, 0, 0),
						s.BorderWidth(1, 0, 0, 0),
						s.BorderColor(s.Palette.Border),
					).Children(func() {
						ui.Column().Style(s.Gap(3)).Children(func() {
							ui.Text("标签").Style(stEyebrow)
							ui.Box().Style(stEyebrowRule)
						})

						tagsMemo := ui.NewMemoFunc(func() []string {
							if it := st.SelectedItem.Get(); it != nil {
								return it.Tags
							}
							return nil
						}, nil)

						ui.Row().Style(s.Width(s.Fill), s.Wrap(true), s.Gap(6)).Children(func() {
							ui.For(tagsMemo, func(tg string) string { return tg }, func(tg string) {
								ui.Row().Style(stBadgeAccent).Children(func() {
									ui.Text("#"+tg).Style(s.FontSize(11.5), s.FontWeight(s.Medium), s.TextColor(s.Palette.Text))
									ui.Button("×").Label("移除标签 "+tg).Style(s.Padding(0, 3), s.BorderWidth(0), s.Background(s.Transparent), s.FontSize(11), s.TextColor(s.Palette.TextMuted)).OnClick(func() {
										if it := st.SelectedItem.Peek(); it != nil {
											st.RemoveTag(it.ID, tg)
										}
									})
								})
							})
						})

						ui.Row().Style(
							s.Width(s.Fill),
							s.Align(s.Center),
							s.Radius(3),
							s.BorderWidth(1),
							s.BorderColor(s.Palette.Accent.Alpha(0.55)),
							s.Background(s.Palette.Background),
							s.Overflow(s.Clip),
						).Children(func() {
							ti := ui.TextInput(tagDraft).
								Placeholder("输入标签后回车添加…").
								OnSubmit(submitTag)
							ti.Label("新标签").Style(s.Grow(1), s.Background(s.Transparent), s.BorderWidth(0), s.Focused(s.BorderWidth(0)), s.FontSize(12))
							ui.PrimaryButton("添加").Style(s.Radius(0), s.BorderWidth(0), s.Padding(6, 11)).OnClick(submitTag)
						})
					})

					// 5. Note editor
					ui.Column().Style(
						s.Width(s.Fill),
						s.Gap(8),
						s.Padding(12, 0, 0, 0),
						s.BorderWidth(1, 0, 0, 0),
						s.BorderColor(s.Palette.Border),
					).Children(func() {
						ui.Row().Style(s.Width(s.Fill), s.Align(s.Center), s.Justify(s.SpaceBetween)).Children(func() {
							ui.Column().Style(s.Gap(3)).Children(func() {
								ui.Text("备注").Style(stEyebrow)
								ui.Box().Style(stEyebrowRule)
							})
							ui.Button("保存备注").Style(stGhostBtn, s.FontSize(11.5), s.TextColor(s.Palette.Accent)).OnClick(saveNote)
						})

						ta := ui.TextArea(noteDraft).
							Placeholder("添加备注，方便后续检索…").
							Lines(3, 6)
						ta.Label("书签备注").Style(s.Width(s.Fill), s.FontSize(12), s.Background(s.Palette.Background))
					})

					// 6. Canonical URL
					ui.Column().Style(
						s.Width(s.Fill),
						s.Gap(4),
						s.Padding(12, 0, 0, 0),
						s.BorderWidth(1, 0, 0, 0),
						s.BorderColor(s.Palette.Border),
					).Children(func() {
						ui.Text("规范化 URL").Style(s.Font(serifFont), s.FontSize(11), s.LetterSpacing(1), s.TextColor(s.Palette.TextMuted))
						ui.Text(func() string {
							if it := st.SelectedItem.Get(); it != nil {
								return it.CanonicalURL
							}
							return ""
						}).Style(stMonoSmall)
					})
				})
			})

			// Footer destructive action
			ui.Row().Style(
				s.Width(s.Fill),
				s.Justify(s.End),
				s.Padding(8, 14),
				s.BorderWidth(1, 0, 0, 0),
				s.BorderColor(s.Palette.Border),
			).Children(func() {
				ui.Button("从库中隐藏").Style(
					s.TextColor(s.Palette.Danger),
					s.BorderColor(s.Palette.Danger.Alpha(0.45)),
				).OnClick(func() {
					if it := st.SelectedItem.Peek(); it != nil {
						st.HideItem(it.ID)
					}
				})
			})
		})
	})
}
