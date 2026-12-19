package core

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"testing/fstest"
)

func TestChromeTime(t *testing.T) {
	ms := ChromeTimeToMs("13442077800000000")
	if ms <= 0 {
		t.Fatalf("expected positive ms, got %d", ms)
	}
	if back := MsToChromeTime(ms); back != "13442077800000000" {
		t.Fatalf("round-trip mismatch: %s", back)
	}
	if ChromeTimeToMs("0") != 0 || ChromeTimeToMs("") != 0 || ChromeTimeToMs("abc") != 0 {
		t.Fatalf("invalid chrome timestamps should return 0")
	}
}

func TestNormalizeURL(t *testing.T) {
	opts := DefaultNormalizeOptions()
	got := NormalizeURL("HTTPS://WWW.GitHub.com:443/jm-vivo/zbin-chrom/?b=2&utm_source=x&a=1&spm=123#readme", opts)
	want := "https://github.com/jm-vivo/zbin-chrom?a=1&b=2"
	if got != want {
		t.Fatalf("NormalizeURL = %q, want %q", got, want)
	}
	if nonHTTP := NormalizeURL("chrome://extensions", opts); nonHTTP != "chrome://extensions" {
		t.Fatalf("expected non-http unchanged, got %q", nonHTTP)
	}
	if h := HostOf("https://www.Example.org/a"); h != "example.org" {
		t.Fatalf("HostOf = %q, want example.org", h)
	}
}

func TestChromeParserAndDiscovery(t *testing.T) {
	sample := []byte(`{
		"version": 1,
		"roots": {
			"bookmark_bar": {
				"type": "folder",
				"name": "Bookmarks bar",
				"children": [
					{
						"type": "folder",
						"name": "开发",
						"children": [
							{
								"type": "url",
								"guid": "g-1",
								"name": "MyGo Docs",
								"url": "https://mygo.run/zh/docs",
								"date_added": "13442077800000000"
							}
						]
					}
				]
			}
		}
	}`)
	bms, err := ParseBookmarksJSON(sample, "chrome:Default")
	if err != nil {
		t.Fatalf("ParseBookmarksJSON err: %v", err)
	}
	if len(bms) != 1 || bms[0].Title != "MyGo Docs" || strings.Join(bms[0].FolderPath, "/") != "书签栏/开发" {
		t.Fatalf("unexpected parsed bookmarks: %+v", bms)
	}

	home := "/Users/tester"
	chromeRoot := home + "/Library/Application Support/Google/Chrome"
	betaRoot := home + "/Library/Application Support/Google/Chrome Beta"
	edgeRoot := home + "/Library/Application Support/Microsoft Edge"

	vfs := &memFS{
		files: map[string][]byte{
			chromeRoot + "/Local State": []byte(`{"profile":{"info_cache":{"Default":{"name":"个人","user_name":"p@gmail.com"},"Profile 1":{"name":"工作"}}}}`),
			chromeRoot + "/Default/Bookmarks":   sample,
			chromeRoot + "/Profile 1/Bookmarks": sample,
			chromeRoot + "/Profile 1/Preferences": []byte(`{"account_info":[{"email":"alice@company.dev","full_name":"Alice"}]}`),
			chromeRoot + "/Profile 2/Bookmarks":   sample,
			chromeRoot + "/Profile 2/Preferences": []byte(`{"profile":{"name":"测试"},"account_info":[{"email":"qa@company.dev"}]}`),
			betaRoot + "/Default/Bookmarks":       sample,
		},
		dirs: map[string][]string{
			chromeRoot: {"Default", "Profile 1", "Profile 2", "Crashpad"},
			betaRoot:   {"Default"},
		},
		denied: []string{edgeRoot},
	}

	res := DiscoverSources(DiscoverOptions{Platform: "darwin", HomeDir: home, FS: vfs})
	if len(res.Sources) != 4 {
		t.Fatalf("expected 4 discovered sources, got %d: %+v", len(res.Sources), res.Sources)
	}
	if res.Sources[1].Account != "alice@company.dev" {
		t.Fatalf("expected Preferences email fallback, got %+v", res.Sources[1])
	}
	if res.Sources[2].Name != "测试" || res.Sources[2].Account != "qa@company.dev" {
		t.Fatalf("expected dir scan + Preferences enrichment, got %+v", res.Sources[2])
	}
	if res.Sources[3].Channel != "Chrome Beta" {
		t.Fatalf("expected Chrome Beta channel, got %+v", res.Sources[3])
	}
	if len(res.Errors) != 1 || res.Errors[0].Code != "EPERM" || res.Errors[0].Browser != BrowserEdge {
		t.Fatalf("expected 1 Edge EPERM error, got %+v", res.Errors)
	}
}

type memFS struct {
	files  map[string][]byte
	dirs   map[string][]string
	denied []string
}

func (m *memFS) isDenied(p string) bool {
	for _, pref := range m.denied {
		if strings.HasPrefix(p, pref) {
			return true
		}
	}
	return false
}
func (m *memFS) Exists(p string) (bool, error) {
	if m.isDenied(p) {
		return false, syscall.EPERM
	}
	if _, ok := m.files[p]; ok {
		return true, nil
	}
	_, ok := m.dirs[p]
	return ok, nil
}
func (m *memFS) ReadFile(p string) ([]byte, error) {
	if m.isDenied(p) {
		return nil, syscall.EPERM
	}
	d, ok := m.files[p]
	if !ok {
		return nil, fs.ErrNotExist
	}
	return d, nil
}
func (m *memFS) ReadDirNames(p string) ([]string, error) {
	if m.isDenied(p) {
		return nil, syscall.EPERM
	}
	return m.dirs[p], nil
}
func (m *memFS) ModTimeMs(p string) (int64, error) {
	if m.isDenied(p) {
		return 0, syscall.EPERM
	}
	return 1797673200000, nil
}

func TestSearchPinyinDedupeRulesAndSmartImport(t *testing.T) {
	opts := DefaultNormalizeOptions()
	sources := []Source{
		{ID: "chrome:Profile 1", Browser: BrowserChrome, ProfileDir: "Profile 1", Name: "工作", Account: "alice@company.dev", Enabled: true},
		{ID: "edge:Default", Browser: BrowserEdge, ProfileDir: "Default", Name: "默认", Account: "alice@outlook.com", Enabled: true},
	}
	raw := []RawBookmark{
		{SourceID: "chrome:Profile 1", GUID: "1", Title: "飞书工作台", URL: "https://www.feishu.cn/home?utm_source=bar", FolderPath: []string{"书签栏", "办公"}, DateAdded: 1000},
		{SourceID: "edge:Default", GUID: "2", Title: "飞书", URL: "https://feishu.cn/home/", FolderPath: []string{"收藏夹栏"}, DateAdded: 2000},
		{SourceID: "chrome:Profile 1", GUID: "3", Title: "GitHub · egoist/mygo", URL: "https://github.com/egoist/mygo", FolderPath: []string{"书签栏", "开发"}, DateAdded: 3000},
		{SourceID: "edge:Default", GUID: "4", Title: "微信读书", URL: "https://weread.qq.com/", FolderPath: []string{"书签栏", "阅读"}, DateAdded: 4000},
	}

	starTrue := true
	ud := UserData{
		FNV1aHex("https://github.com/egoist/mygo"): {Tags: []string{"dev"}, Starred: &starTrue},
	}

	items := BuildLibrary(raw, ud, opts, nil)
	if len(items) != 3 {
		t.Fatalf("expected 3 deduplicated items, got %d", len(items))
	}

	// Dedupe analysis & merge
	dups := AnalyzeDuplicates(items)
	if len(dups) != 1 || dups[0].Item.Host != "feishu.cn" {
		t.Fatalf("expected 1 feishu duplicate group, got %+v", dups)
	}
	mergedUD, cnt := ApplyDuplicateTitleMerge(ud, dups, nil)
	if cnt != 1 || mergedUD[dups[0].Item.ID].Title == "" {
		t.Fatalf("expected merge count 1, got %d", cnt)
	}

	// Auto-tag rules
	ruleRes := ApplyRulesToLibrary(items, DefaultAutoTagRules, ud, sources)
	if ruleRes.TagsAdded < 2 {
		t.Fatalf("expected auto-tag rules to add tags for feishu & weread, got %+v", ruleRes)
	}

	// Search syntax: site:, tag:, in:<email>, is:dup, pinyin initials
	idx := CreateIndex(items, sources)
	if hits := Search(idx, ParseQuery("site:github.com tag:dev"), SearchOptions{}); len(hits) != 1 {
		t.Fatalf("expected 1 github+dev hit, got %d", len(hits))
	}
	if hits := Search(idx, ParseQuery("in:alice@company.dev"), SearchOptions{}); len(hits) != 2 {
		t.Fatalf("expected 2 hits in alice@company.dev, got %d", len(hits))
	}
	if hits := Search(idx, ParseQuery("is:dup"), SearchOptions{}); len(hits) != 1 {
		t.Fatalf("expected 1 dup hit, got %d", len(hits))
	}
	if hits := Search(idx, ParseQuery("fs"), SearchOptions{}); len(hits) == 0 || !strings.Contains(hits[0].Item.Title, "飞书") {
		t.Fatalf("expected pinyin 'fs' to match 飞书, got %+v", hits)
	}
	if hits := Search(idx, ParseQuery("wxds"), SearchOptions{}); len(hits) == 0 || !strings.Contains(hits[0].Item.Title, "微信读书") {
		t.Fatalf("expected pinyin 'wxds' to match 微信读书, got %+v", hits)
	}
	if ToPinyinInitials("工行重构") != "ghcg" {
		t.Fatalf("polyphone mismatch: got %q, want ghcg", ToPinyinInitials("工行重构"))
	}

	// Export -> Import round-trip
	exported := ToNetscapeHTML(items)
	impRes, err := DetectAndImportFile("export.html", []byte(exported), opts)
	if err != nil || impRes.Kind != ImportNetscapeHTML || len(impRes.Bookmarks) != 3 {
		t.Fatalf("Netscape HTML round-trip failed: %v, %+v", err, impRes)
	}

	// Backup round-trip
	bkBytes, err := ExportBackupJSON(sources, ud, DefaultAutoTagRules)
	if err != nil {
		t.Fatalf("ExportBackupJSON err: %v", err)
	}
	bkImport, err := DetectAndImportFile("backup.json", bkBytes, opts)
	if err != nil || bkImport.Kind != ImportJSONBackup || len(bkImport.UserData) != 1 {
		t.Fatalf("Backup smart import failed: %v, %+v", err, bkImport)
	}
}

func TestLauncherOrigins(t *testing.T) {
	localSpec := LaunchCommand(Source{Browser: BrowserChrome, ProfileDir: "Profile 1", Origin: OriginLocal}, "https://mygo.run", "darwin")
	if localSpec == nil || len(localSpec.Args) != 5 || localSpec.Args[3] != "--profile-directory=Profile 1" {
		t.Fatalf("unexpected local launch spec: %+v", localSpec)
	}
	extSpec := LaunchCommand(Source{Browser: BrowserChrome, ProfileDir: "alice@company.dev", Origin: OriginExtension}, "https://mygo.run", "darwin")
	if extSpec == nil || len(extSpec.Args) != 3 || extSpec.Args[0] != "-a" || extSpec.Args[1] != "Google Chrome" {
		t.Fatalf("extension source must NOT pass --profile-directory: %+v", extSpec)
	}
}

func TestLiveGoBridgeServerAndExtensionBundle(t *testing.T) {
	tmp := t.TempDir()

	// 1. Extension materialization
	fakeFS := fstest.MapFS{
		"extension/manifest.json": &fstest.MapFile{Data: []byte(`{"manifest_version":3,"name":"Test"}`)},
		"extension/background.js": &fstest.MapFile{Data: []byte(`console.log("ok")`)},
	}
	extDir, err := MaterializeExtensionBundle(tmp, fakeFS)
	if err != nil {
		t.Fatalf("MaterializeExtensionBundle err: %v", err)
	}
	if _, err := os.Stat(filepath.Join(extDir, "使用说明.txt")); err != nil {
		t.Fatalf("missing readme in materialized extension dir: %v", err)
	}

	// 2. Native Go HTTP sync bridge on ephemeral loopback port
	injectedCh := make(chan string, 2)
	bridge := NewBridgeServer(tmp, 0, func(p AccountInjectPayload, count int) {
		injectedCh <- fmt.Sprintf("%s:%d", p.AccountEmail, count)
	})
	// Use port 0 via manual listener trick? NewBridgeServer uses BridgePort when port <= 0, so pick an available port.
	bridge.port = 49281
	if err := bridge.Start(); err != nil {
		t.Fatalf("bridge.Start err: %v", err)
	}
	defer bridge.Stop()

	base := fmt.Sprintf("http://127.0.0.1:%d", bridge.Port())
	resp, err := http.Get(base + "/health")
	if err != nil || resp.StatusCode != 200 {
		t.Fatalf("GET /health failed: %v", err)
	}
	_ = resp.Body.Close()

	payload := map[string]any{
		"schemaVersion": 1,
		"browser":       "chrome",
		"profileName":   "工作账号",
		"accountEmail":  "alice@company.dev",
		"syncedAt":      1797673200000,
		"bookmarks": []map[string]any{
			{
				"id":    "0",
				"title": "",
				"children": []map[string]any{
					{
						"id":    "1",
						"title": "Bookmarks bar",
						"children": []map[string]any{
							{"id": "10", "title": "MyGo", "url": "https://mygo.run/zh/showcase", "dateAdded": 1797604200000},
						},
					},
				},
			},
		},
	}
	body, _ := json.Marshal(payload)
	req, _ := http.NewRequest(http.MethodPost, base+"/api/inject", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", "chrome-extension://testext")
	postResp, err := http.DefaultClient.Do(req)
	if err != nil || postResp.StatusCode != 200 {
		t.Fatalf("POST /api/inject failed: %v", err)
	}
	if postResp.Header.Get("Access-Control-Allow-Origin") != "chrome-extension://testext" {
		t.Fatalf("missing CORS header for extension origin")
	}
	_ = postResp.Body.Close()

	got := <-injectedCh
	if got != "alice@company.dev:1" {
		t.Fatalf("unexpected onInject callback: %s", got)
	}

	loadedSrc, loadedBMs := LoadInjectedAccounts(tmp)
	if len(loadedSrc) != 1 || len(loadedBMs) != 1 || loadedSrc[0].Account != "alice@company.dev" {
		t.Fatalf("LoadInjectedAccounts mismatch: %+v / %+v", loadedSrc, loadedBMs)
	}
}
