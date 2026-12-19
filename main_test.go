package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/jm-vivo/zbin-chrom/internal/app"
	"github.com/jm-vivo/zbin-chrom/internal/core"

	"github.com/egoist/mygo/ui"
)

func newTestState(t *testing.T) (*app.State, *[]string, *string) {
	t.Helper()
	tmp := t.TempDir()
	var opened []string
	var copied string
	st := app.NewState(app.HostOps{
		DataDir:        tmp,
		ExtensionFS:    embeddedExtensionFS,
		SampleDemoJSON: embeddedSampleLibraryJSON,
		OpenExternal: func(u string) error {
			opened = append(opened, u)
			return nil
		},
		OpenInSource: func(src *core.Source, u string) bool {
			opened = append(opened, src.ID+"|"+u)
			return true
		},
		CopyText: func(text string) {
			copied = text
		},
		PostMain: func(fn func()) { fn() },
	})
	return st, &opened, &copied
}

func TestMainViewDemoSearchInspectorAndPages(t *testing.T) {
	st, opened, copied := newTestState(t)
	st.LoadDemo()

	tt := ui.NewTester(func() { app.MainView(st) }, 1240, 780)
	if !tt.HasText("Native Shell") {
		t.Fatalf("expected demo bookmarks visible, texts: %q", tt.Texts())
	}

	// 1. Structured search syntax: site:github.com tag:dev
	if err := tt.Click("搜索书签"); err != nil {
		t.Fatalf("click search input: %v", err)
	}
	tt.Type("site:github.com tag:dev")
	if !tt.HasText("GitHub · longbridge/nsh") {
		t.Fatalf("expected GitHub result after structured query, texts: %q", tt.Texts())
	}

	// 2. Select row and verify Inspector displays URL + copy works
	if err := tt.Click("GitHub · longbridge/nsh"); err != nil {
		t.Fatalf("click github row: %v", err)
	}
	if !tt.HasText("https://github.com/longbridge/nsh") {
		t.Fatalf("expected URL in inspector")
	}
	if err := tt.Click("复制链接"); err != nil {
		t.Fatalf("click copy url: %v", err)
	}
	if *copied != "https://github.com/longbridge/nsh" {
		t.Fatalf("expected copied URL, got %q", *copied)
	}
	if err := tt.Click("默认打开 →"); err != nil {
		t.Fatalf("click open default: %v", err)
	}
	if len(*opened) != 1 || !strings.Contains((*opened)[0], "github.com/longbridge/nsh") {
		t.Fatalf("expected openItem invoked, got %v", *opened)
	}

	// 3. Navigate to SourcesPage (multi-account 3-step connect wizard)
	if err := tt.Click("来源管理"); err != nil {
		t.Fatalf("click sources nav: %v", err)
	}
	if !tt.HasText("STEP 01 · 打开插件文件夹") {
		t.Fatalf("expected 3-step multi-account wizard on SourcesPage")
	}

	// 4. Test materializing extension bundle via button click
	if err := tt.Click("✦ ① 打开同步插件文件夹（并复制安装地址） →"); err != nil {
		t.Fatalf("click prepare extension button: %v", err)
	}
	defer st.StopBridge()
	if *copied != "chrome://extensions" {
		t.Fatalf("expected chrome://extensions copied, got %q", *copied)
	}
	if st.ExtensionDir.Peek() == "" {
		t.Fatalf("expected ExtensionDir populated")
	}

	// 5. Navigate to SettingsPage, scroll to Automation card, and run auto-tag rules
	if err := tt.Click("设置"); err != nil {
		t.Fatalf("click settings nav: %v", err)
	}
	if !tt.HasText("URL 规范化与去重规则") {
		t.Fatalf("expected URL normalization section on SettingsPage")
	}
	tt.Scroll(ui.Point{X: 700, Y: 400}, 0, 600)
	if err := tt.Click("✦ 一键应用自动标签规则"); err != nil {
		t.Fatalf("click auto-tag rules: %v", err)
	}

	// 6. Test smart file import of a Netscape HTML bookmark file
	htmlPath := filepath.Join(t.TempDir(), "google_work.html")
	sampleHTML := `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
  <DT><H3>工作账号</H3>
  <DL><p>
    <DT><A HREF="https://mygo.run/zh/showcase" ADD_DATE="1797604200" TAGS="go,ui">MyGo 作品展示</A>
  </DL><p>
</DL><p>`
	if err := os.WriteFile(htmlPath, []byte(sampleHTML), 0o644); err != nil {
		t.Fatal(err)
	}
	st.ImportFilePaths([]string{htmlPath})
	tt.Frame()
	if !tt.HasText("MyGo 作品展示") {
		t.Fatalf("expected imported bookmark visible in main view")
	}

	// 7. Reactive health assertions (MyGo 1.0 invariants)
	if u := tt.Untracked(); len(u) > 0 {
		t.Errorf("untracked signal reads: %v", u)
	}
	if w := tt.OwnedWrites(); len(w) > 0 {
		t.Errorf("owned writes inside reactive scopes: %v", w)
	}
	if se := tt.StaticEffects(); len(se) > 0 {
		t.Errorf("static effects that never subscribe: %v", se)
	}
}

func TestQuickSearchLauncherView(t *testing.T) {
	st, _, _ := newTestState(t)
	st.LoadDemo()

	tt := ui.NewTester(func() { app.QuickSearchView(st) }, 660, 440)
	if err := tt.Click("快速搜索书签"); err != nil {
		t.Fatalf("click quick search input: %v", err)
	}
	// Chinese pinyin initials query ("fs" -> 飞书)
	tt.Type("fs")
	if !tt.HasText("飞书") {
		t.Fatalf("expected pinyin 'fs' to surface 飞书 in QuickSearchView, texts: %q", tt.Texts())
	}

	if u := tt.Untracked(); len(u) > 0 {
		t.Errorf("untracked signal reads in QuickSearchView: %v", u)
	}
	if w := tt.OwnedWrites(); len(w) > 0 {
		t.Errorf("owned writes in QuickSearchView: %v", w)
	}
	if se := tt.StaticEffects(); len(se) > 0 {
		t.Errorf("static effects in QuickSearchView: %v", se)
	}
}
