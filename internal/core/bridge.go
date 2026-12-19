package core

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	BridgeHost     = "127.0.0.1"
	BridgePort     = 49271
	maxBridgeBytes = 32 * 1024 * 1024
)

type ChromeExtBookmarkNode struct {
	ID           string                  `json:"id,omitempty"`
	Title        string                  `json:"title,omitempty"`
	URL          string                  `json:"url,omitempty"`
	DateAdded    int64                   `json:"dateAdded,omitempty"`
	DateLastUsed int64                   `json:"dateLastUsed,omitempty"`
	Children     []ChromeExtBookmarkNode `json:"children,omitempty"`
}

type AccountInjectPayload struct {
	SchemaVersion int                     `json:"schemaVersion"`
	Browser       BrowserKind             `json:"browser"`
	ProfileName   string                  `json:"profileName"`
	AccountEmail  string                  `json:"accountEmail,omitempty"`
	AccountID     string                  `json:"accountId,omitempty"`
	SyncedAt      int64                   `json:"syncedAt"`
	Bookmarks     []ChromeExtBookmarkNode `json:"bookmarks"`
}

var extRootAliases = map[string]string{
	"bookmarks bar":     "书签栏",
	"favorites bar":     "书签栏",
	"bookmarks toolbar": "书签栏",
	"书签栏":               "书签栏",
	"收藏夹栏":              "书签栏",
	"other bookmarks":   "其他书签",
	"other favorites":   "其他书签",
	"其他书签":              "其他书签",
	"其他收藏夹":             "其他书签",
	"mobile bookmarks":  "移动设备书签",
	"移动设备书签":            "移动设备书签",
}

func normalizeExtRootLabel(title string) string {
	trimmed := strings.TrimSpace(title)
	if mapped, ok := extRootAliases[strings.ToLower(trimmed)]; ok {
		return mapped
	}
	return trimmed
}

func walkExtNode(node ChromeExtBookmarkNode, sourceID string, folderPath []string, out *[]RawBookmark) {
	if rawURL := strings.TrimSpace(node.URL); rawURL != "" {
		title := strings.TrimSpace(node.Title)
		if title == "" {
			title = rawURL
		}
		guid := fmt.Sprintf("ext:%s:%s", sourceID, node.ID)
		if strings.TrimSpace(node.ID) == "" {
			guid = fmt.Sprintf("ext:%s:%s", sourceID, FNV1aHex(fmt.Sprintf("%s|%d", rawURL, len(*out))))
		}
		pathCopy := make([]string, len(folderPath))
		copy(pathCopy, folderPath)
		*out = append(*out, RawBookmark{
			SourceID:     sourceID,
			GUID:         guid,
			Title:        title,
			URL:          rawURL,
			FolderPath:   pathCopy,
			DateAdded:    node.DateAdded,
			DateLastUsed: node.DateLastUsed,
		})
		return
	}

	if len(node.Children) > 0 {
		rawTitle := strings.TrimSpace(node.Title)
		isSyntheticRoot := node.ID == "0" || rawTitle == ""
		nextPath := folderPath
		if !isSyntheticRoot {
			if len(folderPath) == 0 {
				nextPath = []string{normalizeExtRootLabel(rawTitle)}
			} else {
				nextPath = append(append([]string{}, folderPath...), rawTitle)
			}
		}
		for _, ch := range node.Children {
			walkExtNode(ch, sourceID, nextPath, out)
		}
	}
}

func FlattenExtensionTree(nodes []ChromeExtBookmarkNode, sourceID string) []RawBookmark {
	var out []RawBookmark
	for _, n := range nodes {
		walkExtNode(n, sourceID, nil, &out)
	}
	return out
}

func CountExtensionURLs(nodes []ChromeExtBookmarkNode) int {
	total := 0
	for _, n := range nodes {
		if strings.TrimSpace(n.URL) != "" {
			total++
		}
		if len(n.Children) > 0 {
			total += CountExtensionURLs(n.Children)
		}
	}
	return total
}

func SanitizeAccountKey(browser BrowserKind, email, accountID, profileName string) string {
	identity := strings.ToLower(strings.TrimSpace(email))
	if identity == "" {
		identity = strings.TrimSpace(accountID)
	}
	if identity == "" {
		identity = strings.TrimSpace(profileName)
	}
	if identity == "" {
		identity = "default"
	}
	return fmt.Sprintf("%s_%s", browser, FNV1aHex(identity))
}

func ParseInjectedPayload(data []byte) (AccountInjectPayload, error) {
	var raw struct {
		SchemaVersion int                     `json:"schemaVersion"`
		Browser       string                  `json:"browser"`
		ProfileName   string                  `json:"profileName"`
		AccountEmail  string                  `json:"accountEmail"`
		AccountID     string                  `json:"accountId"`
		SyncedAt      int64                   `json:"syncedAt"`
		Bookmarks     []ChromeExtBookmarkNode `json:"bookmarks"`
	}
	if err := json.Unmarshal(data, &raw); err != nil {
		return AccountInjectPayload{}, fmt.Errorf("bad_json: %w", err)
	}
	if raw.Bookmarks == nil {
		return AccountInjectPayload{}, errors.New("missing_bookmarks")
	}

	browser, ok := IsValidBrowserKind(raw.Browser)
	if !ok {
		browser = BrowserChrome
	}
	email := strings.TrimSpace(raw.AccountEmail)
	accID := strings.TrimSpace(raw.AccountID)
	profile := strings.TrimSpace(raw.ProfileName)
	if profile == "" {
		if email != "" {
			profile = strings.Split(email, "@")[0]
		} else {
			profile = "默认账号"
		}
	}
	syncedAt := raw.SyncedAt
	if syncedAt <= 0 {
		syncedAt = time.Now().UnixMilli()
	}

	return AccountInjectPayload{
		SchemaVersion: 1,
		Browser:       browser,
		ProfileName:   profile,
		AccountEmail:  email,
		AccountID:     accID,
		SyncedAt:      syncedAt,
		Bookmarks:     raw.Bookmarks,
	}, nil
}

func BuildInjectedSource(p AccountInjectPayload) (Source, []RawBookmark) {
	key := SanitizeAccountKey(p.Browser, p.AccountEmail, p.AccountID, p.ProfileName)
	sourceID := "ext:" + key
	bms := FlattenExtensionTree(p.Bookmarks, sourceID)
	label := p.AccountEmail
	if label == "" {
		label = p.ProfileName
	}
	src := Source{
		ID:            sourceID,
		Browser:       p.Browser,
		ProfileDir:    label,
		Name:          p.ProfileName,
		Account:       p.AccountEmail,
		Origin:        OriginExtension,
		BookmarksPath: fmt.Sprintf("sync://%s/%s", p.Browser, label),
		Enabled:       true,
		LastSyncedAt:  p.SyncedAt,
		MtimeMs:       p.SyncedAt,
	}
	return src, bms
}

func SaveInjectedAccount(dataDir string, p AccountInjectPayload) (string, error) {
	if strings.TrimSpace(dataDir) == "" {
		return "", os.ErrInvalid
	}
	key := SanitizeAccountKey(p.Browser, p.AccountEmail, p.AccountID, p.ProfileName)
	raw, err := json.Marshal(p)
	if err != nil {
		return "", err
	}
	target := filepath.Join(dataDir, "injected", key+".json")
	if err := writeAtomic(target, raw); err != nil {
		return "", err
	}
	return key, nil
}

func LoadInjectedAccounts(dataDir string) ([]Source, []RawBookmark) {
	if strings.TrimSpace(dataDir) == "" {
		return nil, nil
	}
	dir := filepath.Join(dataDir, "injected")
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, nil
	}
	var names []string
	for _, e := range entries {
		if !e.IsDir() && strings.HasSuffix(e.Name(), ".json") {
			names = append(names, e.Name())
		}
	}
	sort.Strings(names)

	var sources []Source
	var rawBookmarks []RawBookmark
	for _, name := range names {
		data, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil {
			continue
		}
		payload, err := ParseInjectedPayload(data)
		if err != nil {
			continue
		}
		src, bms := BuildInjectedSource(payload)
		sources = append(sources, src)
		rawBookmarks = append(rawBookmarks, bms...)
	}
	return sources, rawBookmarks
}

func RemoveInjectedAccount(dataDir, sourceID string) error {
	if strings.TrimSpace(dataDir) == "" || !strings.HasPrefix(sourceID, "ext:") {
		return nil
	}
	key := strings.TrimPrefix(sourceID, "ext:")
	if key == "" || strings.Contains(key, "/") || strings.Contains(key, "..") {
		return nil
	}
	path := filepath.Join(dataDir, "injected", key+".json")
	if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
		return err
	}
	return nil
}

type BridgeAccountSummary struct {
	Browser       BrowserKind `json:"browser"`
	ProfileName   string      `json:"profileName"`
	AccountEmail  string      `json:"accountEmail"`
	SyncedAt      int64       `json:"syncedAt"`
	BookmarkCount int         `json:"bookmarkCount"`
}

// BridgeServer is a native Go loopback-only (127.0.0.1) HTTP server that receives
// real-time Google account bookmark injections from the companion MV3 Chrome extension.
type BridgeServer struct {
	dataDir  string
	port     int
	onInject func(AccountInjectPayload, int)
	mu       sync.Mutex
	server   *http.Server
	ln       net.Listener
	running  bool
}

func NewBridgeServer(dataDir string, port int, onInject func(AccountInjectPayload, int)) *BridgeServer {
	if port <= 0 {
		port = BridgePort
	}
	return &BridgeServer{
		dataDir:  dataDir,
		port:     port,
		onInject: onInject,
	}
}

func (b *BridgeServer) Port() int {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.ln != nil {
		if addr, ok := b.ln.Addr().(*net.TCPAddr); ok {
			return addr.Port
		}
	}
	return b.port
}

func (b *BridgeServer) Running() bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.running
}

func (b *BridgeServer) Start() error {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.running {
		return nil
	}
	if err := os.MkdirAll(filepath.Join(b.dataDir, "injected"), 0o755); err != nil {
		return err
	}

	addr := fmt.Sprintf("%s:%d", BridgeHost, b.port)
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		return err
	}
	srv := &http.Server{
		Handler:           b.handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}
	b.ln = ln
	b.server = srv
	b.running = true

	go func() {
		_ = srv.Serve(ln)
	}()
	return nil
}

func (b *BridgeServer) Stop() {
	b.mu.Lock()
	srv := b.server
	b.running = false
	b.server = nil
	b.ln = nil
	b.mu.Unlock()

	if srv != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		_ = srv.Shutdown(ctx)
	}
}

func (b *BridgeServer) listAccountSummaries() []BridgeAccountSummary {
	dir := filepath.Join(b.dataDir, "injected")
	entries, err := os.ReadDir(dir)
	if err != nil {
		return []BridgeAccountSummary{}
	}
	var names []string
	for _, e := range entries {
		if !e.IsDir() && strings.HasSuffix(e.Name(), ".json") {
			names = append(names, e.Name())
		}
	}
	sort.Strings(names)

	out := make([]BridgeAccountSummary, 0, len(names))
	for _, name := range names {
		data, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil {
			continue
		}
		p, err := ParseInjectedPayload(data)
		if err != nil {
			continue
		}
		out = append(out, BridgeAccountSummary{
			Browser:       p.Browser,
			ProfileName:   p.ProfileName,
			AccountEmail:  p.AccountEmail,
			SyncedAt:      p.SyncedAt,
			BookmarkCount: CountExtensionURLs(p.Bookmarks),
		})
	}
	return out
}

func (b *BridgeServer) handler() http.Handler {
	mux := http.NewServeMux()

	writeCORS := func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin == "" {
			origin = "*"
		}
		w.Header().Set("Access-Control-Allow-Origin", origin)
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
	}

	writeJSON := func(w http.ResponseWriter, r *http.Request, status int, obj any) {
		writeCORS(w, r)
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(obj)
	}

	handleHealth := func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodOptions {
			writeCORS(w, r)
			w.WriteHeader(http.StatusNoContent)
			return
		}
		accs := b.listAccountSummaries()
		writeJSON(w, r, http.StatusOK, map[string]any{
			"ok":            true,
			"app":           "zbin-chrom",
			"port":          b.Port(),
			"accountsCount": len(accs),
			"accounts":      accs,
		})
	}

	mux.HandleFunc("/health", handleHealth)
	mux.HandleFunc("/api/health", handleHealth)
	mux.HandleFunc("/api/accounts", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodOptions {
			writeCORS(w, r)
			w.WriteHeader(http.StatusNoContent)
			return
		}
		writeJSON(w, r, http.StatusOK, map[string]any{
			"ok":       true,
			"accounts": b.listAccountSummaries(),
		})
	})

	mux.HandleFunc("/api/inject", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodOptions {
			writeCORS(w, r)
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if r.Method != http.MethodPost {
			writeJSON(w, r, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method_not_allowed"})
			return
		}
		body, err := io.ReadAll(io.LimitReader(r.Body, maxBridgeBytes+1))
		if err != nil || len(body) == 0 || len(body) > maxBridgeBytes {
			writeJSON(w, r, http.StatusBadRequest, map[string]any{"ok": false, "error": "invalid_length"})
			return
		}
		payload, err := ParseInjectedPayload(body)
		if err != nil {
			writeJSON(w, r, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
			return
		}
		key, err := SaveInjectedAccount(b.dataDir, payload)
		if err != nil {
			writeJSON(w, r, http.StatusInternalServerError, map[string]any{"ok": false, "error": "write_failed"})
			return
		}
		cnt := CountExtensionURLs(payload.Bookmarks)
		if b.onInject != nil {
			b.onInject(payload, cnt)
		}
		label := payload.AccountEmail
		if label == "" {
			label = payload.ProfileName
		}
		writeJSON(w, r, http.StatusOK, map[string]any{
			"ok":            true,
			"sourceId":      "ext:" + key,
			"accountLabel":  label,
			"bookmarkCount": cnt,
			"accountsCount": len(b.listAccountSummaries()),
		})
	})

	return mux
}
