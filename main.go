package main

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"log"
	"math"
	"time"

	"github.com/jm-vivo/zbin-chrom/internal/app"
	"github.com/jm-vivo/zbin-chrom/internal/core"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
)

var quickSearchShortcuts = []string{"Alt+Shift+Space", "CmdOrCtrl+Alt+Shift+Space"}

// trayIconPNG generates a crisp 36x36 monochrome 4-point compass star template PNG for macOS menu bar.
func trayIconPNG() []byte {
	const size = 36
	img := image.NewNRGBA(image.Rect(0, 0, size, size))
	cx, cy := float64(size-1)/2, float64(size-1)/2
	rOuter := 13.5
	for y := 0; y < size; y++ {
		for x := 0; x < size; x++ {
			dx := math.Abs(float64(x)-cx) / rOuter
			dy := math.Abs(float64(y)-cy) / rOuter
			// Astroid curve (x^0.55 + y^0.55 <= 1) draws a refined 4-point compass star ✦
			d := math.Pow(dx, 0.58) + math.Pow(dy, 0.58)
			if d <= 1.0 {
				alpha := uint8(255)
				if d > 0.88 {
					t := (1.0 - d) / 0.12
					alpha = uint8(math.Round(255 * t))
				}
				img.SetNRGBA(x, y, color.NRGBA{R: 0, G: 0, B: 0, A: alpha})
			}
		}
	}
	var buf bytes.Buffer
	_ = png.Encode(&buf, img)
	return buf.Bytes()
}

func main() {
	if !mygo.App.RequestSingleInstanceLock() {
		return
	}

	var mainWin *mygo.Window
	var quickWin *mygo.Window
	var st *app.State
	var activeShortcut string
	stopTicker := make(chan struct{})

	showQuick := func() {
		if quickWin == nil {
			return
		}
		d := mygo.Screen.DisplayNearestPoint(mygo.Screen.CursorScreenPoint())
		w, h := quickWin.Size()
		quickWin.SetPosition(
			d.WorkArea.X+(d.WorkArea.Width-w)/2,
			d.WorkArea.Y+(d.WorkArea.Height-h)/3,
		)
		quickWin.Update(func() {
			st.QuickQuery.Set("")
			hits := st.QuickResults.Peek()
			if len(hits) > 0 {
				st.QuickSelectedID.Set(hits[0].Item.ID)
			} else {
				st.QuickSelectedID.Set("")
			}
			st.QuickSearchEl.Focus()
		})
		quickWin.Show()
	}

	hideQuick := func() {
		if quickWin != nil {
			quickWin.Hide()
		}
	}

	toggleQuick := func() {
		if quickWin != nil && quickWin.IsVisible() {
			hideQuick()
		} else {
			showQuick()
		}
	}

	focusMain := func() {
		if mainWin == nil {
			return
		}
		mainWin.Show()
		mainWin.Focus()
	}

	mygo.App.OnSecondInstance(func([]string, string) {
		focusMain()
	})

	mygo.App.WhenReady(func() {
		dataDir, err := mygo.App.Path(mygo.PathUserData)
		if err != nil {
			log.Printf("user data path unavailable: %v", err)
		}

		st = app.NewState(app.HostOps{
			DataDir:        dataDir,
			ExtensionFS:    embeddedExtensionFS,
			SampleDemoJSON: embeddedSampleLibraryJSON,
			OpenExternal:   mygo.Shell.OpenExternal,
			OpenPath:       mygo.Shell.OpenPath,
			RevealPath:     mygo.Shell.ShowItemInFolder,
			CopyText:       mygo.Clipboard.WriteText,
			OpenInSource:   core.OpenInSource,
			PickFiles: func() ([]string, error) {
				return mygo.Dialog.Open(mygo.OpenDialogOptions{
					Parent:          mainWin,
					Title:           "选择书签文件（Chrome Bookmarks / HTML / JSON 备份）",
					Multiple:        true,
					ShowHiddenFiles: true,
				})
			},
			PostMain: func(fn func()) {
				if mainWin != nil {
					mainWin.Update(fn)
				} else {
					fn()
				}
			},
			ShowQuickSearch: showQuick,
			HideQuickSearch: hideQuick,
			FocusMainWindow: focusMain,
		})

		mainWin = mygo.NewWindow(mygo.WindowOptions{
			Title:          "书签中枢",
			Width:          1240,
			Height:         780,
			MinWidth:       860,
			MinHeight:      520,
			StateKey:       "main",
			TitleBarStyle:  mygo.TitleBarHiddenInset,
			TitleBarHeight: 42,
			Content:        ui.View(func() { app.MainView(st) }),
		})

		quickWin = mygo.NewWindow(mygo.WindowOptions{
			Title:         "快速搜索",
			Panel:         true,
			Hidden:        true,
			Frameless:     true,
			Transparent:   true,
			CornerRadius:  10,
			Width:         660,
			Height:        440,
			DisableResize: true,
			Content:       ui.View(func() { app.QuickSearchView(st) }),
		})
		quickWin.OnClose(func(e *mygo.CloseEvent) {
			if e.Quitting {
				return
			}
			e.PreventDefault()
			quickWin.Hide()
		})
		quickWin.OnBlur(quickWin.Hide)

		// Register global shortcut for Quick Search panel
		for _, acc := range quickSearchShortcuts {
			if err := mygo.GlobalShortcut.Register(acc, toggleQuick); err == nil {
				activeShortcut = acc
				break
			}
		}

		// Setup macOS menu bar tray
		if tray, err := mygo.NewTray(mygo.TrayOptions{
			Icon:           trayIconPNG(),
			IconIsTemplate: true,
			ToolTip:        "书签中枢 · 跨浏览器统一书签管理",
		}); err == nil {
			menu := mygo.NewMenu([]*mygo.MenuItem{
				{
					Label:       "快速搜索书签",
					Accelerator: activeShortcut,
					Click:       func(*mygo.MenuItem, *mygo.Window) { showQuick() },
				},
				{
					Label: "打开主窗口",
					Click: func(*mygo.MenuItem, *mygo.Window) { focusMain() },
				},
				{
					Label: "多账号一键同步",
					Click: func(*mygo.MenuItem, *mygo.Window) {
						focusMain()
						mainWin.Update(func() { st.ActivePage.Set(app.PageSources) })
					},
				},
				{
					Label: "立即同步",
					Click: func(*mygo.MenuItem, *mygo.Window) {
						mainWin.Update(func() { st.SyncAll(false, false) })
					},
				},
				mygo.Separator(),
				{
					Label: "退出书签中枢",
					Role:  mygo.RoleQuit,
				},
			})
			tray.SetMenu(menu)
		}

		// Start native Go 127.0.0.1:49271 sync bridge & initial sync
		st.StartBridge()
		st.SyncAll(false, true)

		// Periodic local Bookmarks mtime poller
		go func() {
			ticker := time.NewTicker(15 * time.Second)
			defer ticker.Stop()
			for {
				select {
				case <-stopTicker:
					return
				case <-ticker.C:
					if mainWin != nil {
						mainWin.Update(func() { st.PollLocalChanges() })
					}
				}
			}
		}()
	})

	mygo.App.OnBeforeQuit(func(*mygo.QuitEvent) {
		select {
		case <-stopTicker:
		default:
			close(stopTicker)
		}
		if st != nil {
			st.StopBridge()
		}
		mygo.GlobalShortcut.UnregisterAll()
	})

	if err := mygo.App.Run(); err != nil {
		log.Fatal(err)
	}
}
