package app

import (
	"fmt"

	"github.com/jm-vivo/zbin-chrom/internal/core"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

func originLabel(origin core.SourceOrigin) string {
	switch origin {
	case core.OriginExtension:
		return "✦ 联网实时同步"
	case core.OriginImported:
		return "文件导入"
	default:
		return "本机直读"
	}
}

func SourcesPageView(st *State) {
	ui.Column().Style(stFill, s.Background(s.Palette.Background)).Children(func() {
		// Page header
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
				ui.Row().Style(s.Align(s.Center), s.Gap(10)).Children(func() {
					ui.Text("多账号一键同步 · 来源管理").Style(stSerifTitle)
					ui.Row().Style(stBadgePill, s.When(st.BridgeRunning, stBadgeAccent)).Children(func() {
						ui.Text(func() string {
							if st.BridgeRunning.Get() {
								return fmt.Sprintf("● Go 本地同步桥已就绪 :%d", st.BridgePort.Get())
							}
							return "○ 本地同步桥待启动"
						}).Style(s.Font(monoFont), s.FontSize(11), s.TextColor(s.Palette.Accent))
					})
				})
				ui.Box().Style(stEyebrowRule)
				ui.Text("汇总本机所有 Chrome / Edge / Brave / Arc 登录的 Google 账号书签（只读聚合，不改动原书签）").Style(stMutedItalic)
			})

			ui.Row().Style(s.Align(s.Center), s.Gap(8)).Children(func() {
				ui.Button("使用演示数据").OnClick(func() { st.LoadDemo() })
				ui.PrimaryButton(func() string {
					if st.SyncStatus.Get() == SyncSyncing {
						return "同步中…"
					}
					return "立即同步 →"
				}).Disabled(func() bool { return st.SyncStatus.Get() == SyncSyncing }).
					OnClick(func() { st.SyncAll(true, false) })
				ui.Button("返回书签").Style(stGhostBtn).OnClick(func() { st.ActivePage.Set(PageLibrary) })
			})
		})

		ui.ScrollView().Style(s.Grow(1), s.Height(0), s.Width(s.Fill)).Children(func() {
			ui.Column().Style(s.Width(s.Fill), s.Padding(20), s.Gap(16)).Children(func() {
				// Hero Card: Beginner 3-step multi-Google-account live injection
				ui.Column().Style(stCardAccent, s.Width(s.Fill), s.Padding(16), s.Gap(14)).Children(func() {
					ui.Column().Style(s.Gap(4)).Children(func() {
						ui.Text("ONE-CLICK MULTI-ACCOUNT SYNC · 小白 3 步一键注入所有 Google 账号").Style(stEyebrow)
						ui.Box().Style(stEyebrowRule)
						ui.Text("免配置系统权限：在每个登录了不同 Google 账号的 Chrome / Edge / Brave / Arc 窗口安装一次配套插件，点一下「一键注入」即可通过内置 Go 同步桥实时汇总全部联网书签，后续新增或修改书签自动同步。").
							Style(s.FontSize(12), s.LineHeight(1.5), s.TextColor(s.Palette.TextMuted))
					})

					ui.Row().Style(s.Width(s.Fill), s.Wrap(true), s.Gap(10)).Children(func() {
						stepBox := func(head, body string) {
							ui.Column().Style(
								s.Grow(1),
								s.MinWidth(200),
								s.Padding(12),
								s.Gap(4),
								s.Radius(3),
								s.BorderWidth(1),
								s.BorderColor(s.Palette.Border),
								s.Background(s.Palette.Background),
							).Children(func() {
								ui.Text(head).Style(s.Font(monoFont), s.FontSize(11.5), s.FontWeight(s.Semibold), s.TextColor(s.Palette.Accent))
								ui.Text(body).Style(s.FontSize(12), s.LineHeight(1.5), s.TextColor(s.Palette.TextMuted))
							})
						}
						stepBox("STEP 01 · 打开插件文件夹", "点击下方蓝色按钮，自动生成「chrome-extension」文件夹并打开，同时复制扩展安装页地址。")
						stepBox("STEP 02 · 拖进浏览器安装", "在浏览器地址栏按 ⌘V 粘贴 chrome://extensions 回车，打开右上角「开发者模式」，把文件夹直接拖进页面即可。")
						stepBox("STEP 03 · 按账号一键注入", "切换到每个 Google 账号窗口，点击右上角蓝晒 ✦ 图标 →「一键注入当前账号书签」，毫秒级自动出现在下方列表。")
					})

					ui.Row().Style(s.Width(s.Fill), s.Wrap(true), s.Align(s.Center), s.Gap(8)).Children(func() {
						ui.PrimaryButton("✦ ① 打开同步插件文件夹（并复制安装地址） →").OnClick(func() {
							st.PrepareExtensionInstall()
						})
						ui.Button("复制 chrome://extensions").OnClick(func() {
							st.CopyExtensionsURL()
						})
						ui.Button("选择 / 拖入书签文件（Bookmarks / HTML）").OnClick(func() {
							st.PickAndImportFiles()
						})
						ui.Button("开启 macOS 完全磁盘访问权限").Style(stGhostBtn).OnClick(func() {
							st.OpenSystemPrivacySettings()
						})
					})

					ui.Show(func() bool { return st.ExtensionDir.Get() != "" }, func() {
						ui.Column().Style(
							s.Width(s.Fill),
							s.Padding(8, 10),
							s.Radius(3),
							s.BorderWidth(1),
							s.BorderColor(s.Palette.Border),
							s.Background(s.Palette.Background),
						).Children(func() {
							ui.Text(func() string {
								return "插件文件夹路径：" + st.ExtensionDir.Get()
							}).Style(stMonoSmall)
						})
					})

					ui.Text("快捷提示：也可以直接把浏览器导出的 .html 书签文件、Chrome 的 Bookmarks 文件或 JSON 备份拖进应用窗口任意位置，自动识别并持久化导入。").
						Style(stMutedItalic)
				})

				// Demo mode notice
				ui.Show(st.IsDemoMode, func() {
					ui.Row().Style(
						stCard,
						s.Width(s.Fill),
						s.Align(s.Center),
						s.Justify(s.SpaceBetween),
						s.Padding(10, 14),
						s.BorderColor(s.Palette.Warning.Alpha(0.5)),
					).Children(func() {
						ui.Text("当前处于演示数据模式。点击浏览器插件「一键注入」或导入文件后会自动切回真实书签库。").
							Style(s.FontSize(12), s.TextColor(s.Palette.Text))
						ui.Button("切回真实同步来源").OnClick(func() { st.SyncAll(true, false) })
					})
				})

				// Permission hint when EPERM encountered
				ui.Show(func() bool { return len(st.DiscoveryErrors.Get()) > 0 }, func() {
					ui.Row().Style(stCard, s.Width(s.Fill), s.Align(s.Center), s.Justify(s.SpaceBetween), s.Padding(10, 14), s.Gap(12)).Children(func() {
						ui.Text(func() string {
							return fmt.Sprintf("本机自动扫描有 %d 个浏览器目录受 macOS 隐私保护拦截（EPERM）。使用上方「同步插件一键注入」无需授予磁盘权限；若希望直读本机目录，请点击右侧授权。", len(st.DiscoveryErrors.Get()))
						}).Style(s.Grow(1), s.FontSize(12), s.TextColor(s.Palette.TextMuted))
						ui.Button("打开系统设置 →").Style(stGhostBtn).OnClick(func() {
							st.OpenSystemPrivacySettings()
						})
					})
				})

				// Connected Sources List
				ui.Column().Style(s.Width(s.Fill), s.Gap(10)).Children(func() {
					ui.Column().Style(s.Gap(3)).Children(func() {
						ui.Text(func() string {
							return fmt.Sprintf("CONNECTED ACCOUNTS · 已接入的浏览器与 Google 账号（%d）", len(st.Sources.Get()))
						}).Style(stEyebrow)
						ui.Box().Style(stEyebrowRule)
					})

					ui.Show(func() bool { return len(st.Sources.Get()) == 0 }, func() {
						ui.Column().Style(stCard, s.Width(s.Fill), s.Padding(28), s.Align(s.Center), s.Gap(6)).Children(func() {
							ui.Text("✦").Style(s.FontSize(18), s.TextColor(s.Palette.Accent.Alpha(0.55)))
							ui.Text("尚未接入浏览器账号").Style(s.Font(serifFont), s.FontSize(14), s.FontWeight(s.Semibold), s.TextColor(s.Palette.Text))
							ui.Text("点击上方「① 打开同步插件文件夹」即可 30 秒接入全部 Google 账号，或拖入导出的 .html 书签文件").Style(stMutedItalic)
						})
					}, func() {
						ui.For(st.Sources, func(src core.Source) string { return src.ID }, func(src core.Source) {
							meta := core.GetBrowserMeta(src.Browser)
							browserTitle := meta.Label
							if src.Channel != "" {
								browserTitle = src.Channel
							}
							subLine := src.ProfileDir
							if src.Account != "" {
								subLine = src.Account + " | " + src.ProfileDir
							}
							canRemove := src.Origin == core.OriginExtension || src.Origin == core.OriginImported

							ui.Column().Style(stCard, s.Width(s.Fill), s.Overflow(s.Clip)).Children(func() {
								// Archival browser pigment top stripe
								ui.Box().Style(s.Width(s.Fill), s.Height(2.5), s.Background(browserColor(src.Browser)))

								ui.Column().Style(s.Width(s.Fill), s.Padding(14, 16), s.Gap(10)).Children(func() {
									ui.Row().Style(s.Width(s.Fill), s.Align(s.Center), s.Justify(s.SpaceBetween), s.Gap(12)).Children(func() {
										ui.Row().Style(s.Grow(1), s.Width(0), s.Align(s.Center), s.Gap(10)).Children(func() {
											sourceDot(src.Browser, 10)
											ui.Column().Style(s.Grow(1), s.Width(0), s.Gap(3)).Children(func() {
												ui.Row().Style(s.Wrap(true), s.Align(s.Center), s.Gap(8)).Children(func() {
													ui.Text(browserTitle+" · "+src.Name).Style(s.Font(serifFont), s.FontSize(14), s.FontWeight(s.Semibold), s.TextColor(s.Palette.Text))
													badgeStyle := stBadgePill
													if src.Origin == core.OriginExtension {
														badgeStyle = stBadgeAccent
													} else if src.Origin == core.OriginImported {
														badgeStyle = stBadgeWarn
													}
													ui.Row().Style(badgeStyle).Children(func() {
														ui.Text(originLabel(src.Origin)).Style(s.FontSize(10.5), s.TextColor(s.Palette.Text))
													})
												})
												ui.Text(subLine).Style(stMutedItalic, s.SingleLine(true))
											})
										})

										ui.Row().Style(s.Align(s.Center), s.Gap(10), s.Shrink(0)).Children(func() {
											ui.Text(func() string {
												return fmt.Sprintf("%d 条", st.Counts.Get().BySource[src.ID])
											}).Style(s.Font(monoFont), s.FontSize(12), s.FontWeight(s.Semibold), s.TextColor(s.Palette.Text))

											toggleLabel := "已启用"
											toggleStyle := stChipActive
											if !src.Enabled {
												toggleLabel = "已停用"
												toggleStyle = stChip
											}
											ui.Button(toggleLabel).Style(toggleStyle).OnClick(func() {
												st.ToggleSource(src.ID)
											})

											if canRemove {
												ui.Button("移除").Style(stGhostBtn, s.TextColor(s.Palette.Danger), s.FontSize(11.5)).OnClick(func() {
													st.RemoveSavedSource(src.ID)
												})
											}
										})
									})

									ui.Row().Style(
										s.Width(s.Fill),
										s.Align(s.Center),
										s.Justify(s.SpaceBetween),
										s.Padding(8, 0, 0, 0),
										s.BorderWidth(1, 0, 0, 0),
										s.BorderColor(s.Palette.Border),
										s.Gap(12),
									).Children(func() {
										ui.Text(src.BookmarksPath).Style(stMonoSmall, s.Grow(1), s.SingleLine(true))
										syncText := "未同步"
										if src.LastSyncedAt > 0 {
											syncText = "同步于 " + formatRelativeTime(src.LastSyncedAt)
										}
										ui.Text(syncText).Style(stMutedItalic, s.Shrink(0))
									})
								})
							})
						})
					})
				})
			})
		})
	})
}
