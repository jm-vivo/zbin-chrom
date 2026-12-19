package app

import (
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/jm-vivo/zbin-chrom/internal/core"

	"github.com/egoist/mygo/ui"
)

type AppPage string

const (
	PageLibrary  AppPage = "library"
	PageSources  AppPage = "sources"
	PageSettings AppPage = "settings"
)

type SyncStatus string

const (
	SyncIdle    SyncStatus = "idle"
	SyncSyncing SyncStatus = "syncing"
	SyncReady   SyncStatus = "ready"
	SyncError   SyncStatus = "error"
)

type AppearanceMode string

const (
	AppearanceSystem AppearanceMode = "system"
	AppearanceLight  AppearanceMode = "light"
	AppearanceDark   AppearanceMode = "dark"
)

const recentDaysMs int64 = 14 * 24 * 60 * 60 * 1000

// HostOps abstracts desktop OS integrations so headless unit tests never spawn real apps or dialogs.
type HostOps struct {
	DataDir        string
	ExtensionFS    fs.FS
	SampleDemoJSON []byte

	OpenExternal    func(url string) error
	OpenPath        func(path string) error
	RevealPath      func(path string)
	CopyText        func(text string)
	PickFiles       func() ([]string, error)
	OpenInSource    func(src *core.Source, url string) bool
	PostMain        func(fn func())
	ShowQuickSearch func()
	HideQuickSearch func()
	FocusMainWindow func()
}

type TagCount struct {
	Tag   string
	Count int
}

type ViewCounts struct {
	All      int
	Starred  int
	Recent   int
	Inbox    int
	Dup      int
	Dead     int
	BySource map[string]int
	ByTag    []TagCount
}

type State struct {
	Host HostOps

	// Core reactive signals
	Sources         *ui.Signal[[]core.Source]
	RawBookmarks    *ui.Signal[[]core.RawBookmark]
	UserData        *ui.Signal[core.UserData]
	HealthMap       *ui.Signal[map[string]core.HealthState]
	Query           *ui.Signal[string]
	QuickQuery      *ui.Signal[string]
	ActiveView      *ui.Signal[string] // SmartView | "source:<id>" | "tag:<t>"
	ActivePage      *ui.Signal[AppPage]
	SortBy          *ui.Signal[core.SortField]
	SelectedID      *ui.Signal[string]
	QuickSelectedID *ui.Signal[string]
	SyncStatus      *ui.Signal[SyncStatus]
	LastSyncedAt    *ui.Signal[int64]
	IsDemoMode      *ui.Signal[bool]
	DiscoveryErrors *ui.Signal[[]core.DiscoveryError]
	Toast           *ui.Signal[string]
	RecentOpenedIDs *ui.Signal[[]string]
	SyncIntervalSec *ui.Signal[int]
	Appearance      *ui.Signal[AppearanceMode]

	// URL normalization switches (bound directly to ui.Switch)
	OptStripTracking *ui.Signal[bool]
	OptStripWww      *ui.Signal[bool]
	OptStripFragment *ui.Signal[bool]
	OptSortQuery     *ui.Signal[bool]

	// Multi-account bridge & drop state
	BridgeRunning *ui.Signal[bool]
	BridgePort    *ui.Signal[int]
	ExtensionDir  *ui.Signal[string]
	IsDragOver    *ui.Signal[bool]

	// Split sizes
	SidebarWidth   *ui.Signal[float32]
	InspectorWidth *ui.Signal[float32]

	// Derived memos
	NormOptions     *ui.Memo[core.NormalizeOptions]
	Items           *ui.Memo[[]core.LibraryItem]
	DuplicateGroups *ui.Memo[[]core.DuplicateGroup]
	SearchIndex     *ui.Memo[*core.SearchIndex]
	Counts          *ui.Memo[ViewCounts]
	Results         *ui.Memo[[]core.SearchHit]
	QuickResults    *ui.Memo[[]core.SearchHit]
	SelectedItem    *ui.Memo[*core.LibraryItem]

	// Element references for focus management
	MainSearchEl  ui.Element
	QuickSearchEl ui.Element

	// Internal timers / bridge
	mu            sync.Mutex
	bridge        *core.BridgeServer
	toastTimer    *time.Timer
	persistTimer  *time.Timer
	waitingPerm   bool
	initializedUD bool
}

func NewState(host HostOps) *State {
	if host.OpenInSource == nil {
		host.OpenInSource = core.OpenInSource
	}
	if host.PostMain == nil {
		host.PostMain = func(fn func()) { fn() }
	}

	defNorm := core.DefaultNormalizeOptions()

	st := &State{
		Host:             host,
		Sources:          ui.NewSignalFunc[[]core.Source](nil, nil),
		RawBookmarks:     ui.NewSignalFunc[[]core.RawBookmark](nil, nil),
		UserData:         ui.NewSignalFunc[core.UserData](core.UserData{}, nil),
		HealthMap:        ui.NewSignalFunc[map[string]core.HealthState](map[string]core.HealthState{}, nil),
		Query:            ui.NewSignal(""),
		QuickQuery:       ui.NewSignal(""),
		ActiveView:       ui.NewSignal(string(core.ViewAll)),
		ActivePage:       ui.NewSignal(PageLibrary),
		SortBy:           ui.NewSignal(core.SortDateAdded),
		SelectedID:       ui.NewSignal(""),
		QuickSelectedID:  ui.NewSignal(""),
		SyncStatus:       ui.NewSignal(SyncIdle),
		LastSyncedAt:     ui.NewSignal[int64](0),
		IsDemoMode:       ui.NewSignal(false),
		DiscoveryErrors:  ui.NewSignalFunc[[]core.DiscoveryError](nil, nil),
		Toast:            ui.NewSignal(""),
		RecentOpenedIDs:  ui.NewSignalFunc[[]string](nil, nil),
		SyncIntervalSec:  ui.NewSignal(60),
		Appearance:       ui.NewSignal(AppearanceSystem),
		OptStripTracking: ui.NewSignal(defNorm.StripTrackingParams),
		OptStripWww:      ui.NewSignal(defNorm.StripWww),
		OptStripFragment: ui.NewSignal(defNorm.StripFragment),
		OptSortQuery:     ui.NewSignal(defNorm.SortQueryParams),
		BridgeRunning:    ui.NewSignal(false),
		BridgePort:       ui.NewSignal(core.BridgePort),
		ExtensionDir:     ui.NewSignal(""),
		IsDragOver:       ui.NewSignal(false),
		SidebarWidth:     ui.NewSignal[float32](236),
		InspectorWidth:   ui.NewSignal[float32](336),
	}

	st.NormOptions = ui.NewMemoFunc(func() core.NormalizeOptions {
		o := core.DefaultNormalizeOptions()
		o.StripTrackingParams = st.OptStripTracking.Get()
		o.StripWww = st.OptStripWww.Get()
		frag := st.OptStripFragment.Get()
		o.StripFragment = frag
		o.StripTrailingSlash = frag
		o.SortQueryParams = st.OptSortQuery.Get()
		return o
	}, nil)

	st.Items = ui.NewMemoFunc(func() []core.LibraryItem {
		enabled := map[string]bool{}
		for _, src := range st.Sources.Get() {
			if src.Enabled {
				enabled[src.ID] = true
			}
		}
		allRaw := st.RawBookmarks.Get()
		filtered := make([]core.RawBookmark, 0, len(allRaw))
		for _, b := range allRaw {
			if enabled[b.SourceID] {
				filtered = append(filtered, b)
			}
		}
		return core.BuildLibrary(filtered, st.UserData.Get(), st.NormOptions.Get(), st.HealthMap.Get())
	}, nil)

	st.DuplicateGroups = ui.NewMemoFunc(func() []core.DuplicateGroup {
		return core.AnalyzeDuplicates(st.Items.Get())
	}, nil)

	st.SearchIndex = ui.NewMemoFunc(func() *core.SearchIndex {
		return core.CreateIndex(st.Items.Get(), st.Sources.Get())
	}, nil)

	st.Counts = ui.NewMemoFunc(func() ViewCounts {
		items := st.Items.Get()
		now := st.LastSyncedAt.Get()
		if now == 0 {
			now = time.Now().UnixMilli()
		}
		cutoff := now - recentDaysMs
		vc := ViewCounts{
			All:      len(items),
			BySource: map[string]int{},
		}
		tagCounts := map[string]int{}
		for _, it := range items {
			if it.Starred {
				vc.Starred++
			}
			if it.DateAdded >= cutoff {
				vc.Recent++
			}
			if len(it.Tags) == 0 {
				vc.Inbox++
			}
			if len(it.Occurrences) >= 2 {
				vc.Dup++
			}
			if it.Health == core.HealthDead {
				vc.Dead++
			}
			seenSrc := map[string]bool{}
			for _, occ := range it.Occurrences {
				if !seenSrc[occ.SourceID] {
					seenSrc[occ.SourceID] = true
					vc.BySource[occ.SourceID]++
				}
			}
			for _, tg := range it.Tags {
				tagCounts[tg]++
			}
		}
		byTag := make([]TagCount, 0, len(tagCounts))
		for tg, c := range tagCounts {
			byTag = append(byTag, TagCount{Tag: tg, Count: c})
		}
		sort.Slice(byTag, func(i, j int) bool {
			if byTag[i].Count != byTag[j].Count {
				return byTag[i].Count > byTag[j].Count
			}
			return byTag[i].Tag < byTag[j].Tag
		})
		vc.ByTag = byTag
		return vc
	}, nil)

	st.Results = ui.NewMemoFunc(func() []core.SearchHit {
		qText := st.Query.Get()
		parsed := core.ParseQuery(qText)
		now := st.LastSyncedAt.Get()
		if now == 0 {
			now = time.Now().UnixMilli()
		}
		rawHits := core.Search(st.SearchIndex.Get(), parsed, core.SearchOptions{NowMs: now})
		view := st.ActiveView.Get()
		cutoff := now - recentDaysMs

		filtered := make([]core.SearchHit, 0, len(rawHits))
		for _, h := range rawHits {
			if matchesActiveView(h.Item, view, cutoff) {
				filtered = append(filtered, h)
			}
		}

		if len(parsed.Terms) == 0 {
			field := st.SortBy.Get()
			sort.Slice(filtered, func(i, j int) bool {
				a, b := filtered[i].Item, filtered[j].Item
				switch field {
				case core.SortDateLastUsed:
					if a.DateLastUsed != b.DateLastUsed {
						return a.DateLastUsed > b.DateLastUsed
					}
					return a.DateAdded > b.DateAdded
				case core.SortTitle:
					return strings.ToLower(a.Title) < strings.ToLower(b.Title)
				case core.SortOccurrences:
					if len(a.Occurrences) != len(b.Occurrences) {
						return len(a.Occurrences) > len(b.Occurrences)
					}
					return a.DateAdded > b.DateAdded
				default:
					return a.DateAdded > b.DateAdded
				}
			})
		}
		return filtered
	}, nil)

	st.QuickResults = ui.NewMemoFunc(func() []core.SearchHit {
		q := strings.TrimSpace(st.QuickQuery.Get())
		now := st.LastSyncedAt.Get()
		if now == 0 {
			now = time.Now().UnixMilli()
		}
		if q != "" {
			return core.Search(st.SearchIndex.Get(), core.ParseQuery(q), core.SearchOptions{
				Limit: 30,
				NowMs: now,
			})
		}
		items := st.Items.Get()
		byID := make(map[string]core.LibraryItem, len(items))
		for _, it := range items {
			byID[it.ID] = it
		}
		var picked []core.LibraryItem
		seen := map[string]bool{}
		for _, id := range st.RecentOpenedIDs.Get() {
			if it, ok := byID[id]; ok && !seen[id] {
				seen[id] = true
				picked = append(picked, it)
			}
		}
		sorted := append([]core.LibraryItem{}, items...)
		sort.Slice(sorted, func(i, j int) bool {
			ai := sorted[i].DateLastUsed
			if ai == 0 {
				ai = sorted[i].DateAdded
			}
			bi := sorted[j].DateLastUsed
			if bi == 0 {
				bi = sorted[j].DateAdded
			}
			return ai > bi
		})
		for _, it := range sorted {
			if len(picked) >= 16 {
				break
			}
			if !seen[it.ID] {
				seen[it.ID] = true
				picked = append(picked, it)
			}
		}
		out := make([]core.SearchHit, len(picked))
		for i, it := range picked {
			out[i] = core.SearchHit{Item: it}
		}
		return out
	}, nil)

	st.SelectedItem = ui.NewMemoFunc(func() *core.LibraryItem {
		list := st.Results.Get()
		if len(list) == 0 {
			return nil
		}
		cur := st.SelectedID.Get()
		if cur != "" {
			for i := range list {
				if list[i].Item.ID == cur {
					it := list[i].Item
					return &it
				}
			}
		}
		it := list[0].Item
		return &it
	}, nil)

	return st
}

func matchesActiveView(item core.LibraryItem, view string, cutoff int64) bool {
	switch view {
	case string(core.ViewAll):
		return true
	case string(core.ViewStarred):
		return item.Starred
	case string(core.ViewRecent):
		return item.DateAdded >= cutoff
	case string(core.ViewInbox):
		return len(item.Tags) == 0
	case string(core.ViewDup):
		return len(item.Occurrences) >= 2
	case string(core.ViewDead):
		return item.Health == core.HealthDead
	}
	if srcID, ok := strings.CutPrefix(view, "source:"); ok {
		for _, o := range item.Occurrences {
			if o.SourceID == srcID {
				return true
			}
		}
		return false
	}
	if tg, ok := strings.CutPrefix(view, "tag:"); ok {
		for _, t := range item.Tags {
			if strings.EqualFold(t, tg) {
				return true
			}
		}
		return false
	}
	return true
}

func (st *State) SourceByID(id string) *core.Source {
	for _, s := range st.Sources.Peek() {
		if s.ID == id {
			cp := s
			return &cp
		}
	}
	return nil
}

func (st *State) FormatSourceLabel(sourceID string) string {
	src := st.SourceByID(sourceID)
	if src == nil {
		return sourceID
	}
	meta := core.GetBrowserMeta(src.Browser)
	return meta.ShortLabel + "·" + src.Name
}

func (st *State) ShowToast(msg string) {
	st.Toast.Set(msg)
	st.mu.Lock()
	if st.toastTimer != nil {
		st.toastTimer.Stop()
	}
	st.toastTimer = time.AfterFunc(3000*time.Millisecond, func() {
		st.Host.PostMain(func() {
			if st.Toast.Peek() == msg {
				st.Toast.Set("")
			}
		})
	})
	st.mu.Unlock()
}

func (st *State) schedulePersist() {
	if st.Host.DataDir == "" {
		return
	}
	snapshot := cloneUserData(st.UserData.Peek())
	st.mu.Lock()
	if st.persistTimer != nil {
		st.persistTimer.Stop()
	}
	st.persistTimer = time.AfterFunc(400*time.Millisecond, func() {
		_ = core.SaveUserData(st.Host.DataDir, snapshot)
	})
	st.mu.Unlock()
}

func cloneUserData(src core.UserData) core.UserData {
	out := make(core.UserData, len(src))
	for k, v := range src {
		cp := v
		if v.Tags != nil {
			cp.Tags = append([]string{}, v.Tags...)
		}
		if v.Starred != nil {
			b := *v.Starred
			cp.Starred = &b
		}
		out[k] = cp
	}
	return out
}

func (st *State) updateItemMeta(id string, fn func(*core.UserItemMeta)) {
	next := cloneUserData(st.UserData.Peek())
	meta := next[id]
	fn(&meta)
	next[id] = meta
	st.UserData.Set(next)
	st.schedulePersist()
}

func (st *State) SetActiveView(view string) {
	st.ActiveView.Set(view)
	st.ActivePage.Set(PageLibrary)
}

func (st *State) MoveSelection(delta int) {
	list := st.Results.Peek()
	if len(list) == 0 {
		return
	}
	cur := st.SelectedID.Peek()
	idx := -1
	for i, h := range list {
		if h.Item.ID == cur {
			idx = i
			break
		}
	}
	if idx < 0 {
		idx = 0
	} else {
		idx += delta
		if idx < 0 {
			idx = 0
		}
		if idx >= len(list) {
			idx = len(list) - 1
		}
	}
	st.SelectedID.Set(list[idx].Item.ID)
}

func (st *State) MoveQuickSelection(delta int) {
	list := st.QuickResults.Peek()
	if len(list) == 0 {
		return
	}
	cur := st.QuickSelectedID.Peek()
	idx := -1
	for i, h := range list {
		if h.Item.ID == cur {
			idx = i
			break
		}
	}
	if idx < 0 {
		idx = 0
	} else {
		idx += delta
		if idx < 0 {
			idx = 0
		}
		if idx >= len(list) {
			idx = len(list) - 1
		}
	}
	st.QuickSelectedID.Set(list[idx].Item.ID)
}

func (st *State) ToggleSource(sourceID string) {
	prev := st.Sources.Peek()
	next := make([]core.Source, len(prev))
	for i, s := range prev {
		if s.ID == sourceID {
			s.Enabled = !s.Enabled
		}
		next[i] = s
	}
	st.Sources.Set(next)
}

func (st *State) ToggleStar(id string) {
	cur := false
	for _, it := range st.Items.Peek() {
		if it.ID == id {
			cur = it.Starred
			break
		}
	}
	nextVal := !cur
	st.updateItemMeta(id, func(m *core.UserItemMeta) {
		m.Starred = &nextVal
	})
	if nextVal {
		st.ShowToast("已加入星标收藏")
	} else {
		st.ShowToast("已取消星标")
	}
}

func (st *State) AddTag(id, rawTag string) {
	tag := strings.TrimPrefix(strings.TrimSpace(rawTag), "#")
	if tag == "" {
		return
	}
	st.updateItemMeta(id, func(m *core.UserItemMeta) {
		for _, existing := range m.Tags {
			if strings.EqualFold(existing, tag) {
				return
			}
		}
		m.Tags = append(m.Tags, tag)
	})
}

func (st *State) RemoveTag(id, tag string) {
	st.updateItemMeta(id, func(m *core.UserItemMeta) {
		var kept []string
		for _, t := range m.Tags {
			if t != tag {
				kept = append(kept, t)
			}
		}
		m.Tags = kept
	})
}

func (st *State) SetNote(id, note string) {
	st.updateItemMeta(id, func(m *core.UserItemMeta) {
		m.Note = note
	})
}

func (st *State) HideItem(id string) {
	st.updateItemMeta(id, func(m *core.UserItemMeta) {
		m.Hidden = true
	})
	if st.SelectedID.Peek() == id {
		st.SelectedID.Set("")
	}
	st.ShowToast("已从书签库中隐藏")
}

func (st *State) LoadDemo() {
	if len(st.Host.SampleDemoJSON) == 0 {
		st.ShowToast("演示数据集不可用")
		return
	}
	demo, err := core.ParseDemoDataset(st.Host.SampleDemoJSON)
	if err != nil {
		st.ShowToast("加载演示数据失败：" + err.Error())
		return
	}
	mergedUD := core.MergeUserData(demo.UserData, st.UserData.Peek())
	st.IsDemoMode.Set(true)
	st.Sources.Set(demo.Sources)
	st.RawBookmarks.Set(demo.RawBookmarks)
	st.UserData.Set(mergedUD)
	st.HealthMap.Set(demo.HealthByCanonicalURL)
	st.LastSyncedAt.Set(1797673200000)
	st.SyncStatus.Set(SyncReady)
	st.ActivePage.Set(PageLibrary)
	st.ActiveView.Set(string(core.ViewAll))
	st.SelectedID.Set("")
	st.ShowToast("已加载多浏览器演示书签库（5 个 Profile）")
}

// StartBridge starts the native Go 127.0.0.1:49271 loopback HTTP sync bridge in a goroutine.
func (st *State) StartBridge() {
	if st.Host.DataDir == "" {
		return
	}
	st.mu.Lock()
	if st.bridge != nil && st.bridge.Running() {
		st.mu.Unlock()
		return
	}
	srv := core.NewBridgeServer(st.Host.DataDir, core.BridgePort, func(p core.AccountInjectPayload, count int) {
		st.Host.PostMain(func() {
			who := p.AccountEmail
			if who == "" {
				who = p.ProfileName
			}
			st.SyncAll(true, true)
			st.ShowToast(fmt.Sprintf("✦ 已实时注入 %s（%d 条书签）", who, count))
		})
	})
	st.bridge = srv
	st.mu.Unlock()

	if err := srv.Start(); err != nil {
		// Port may already be held by another running instance; still mark running if /health responds.
		st.BridgeRunning.Set(false)
		return
	}
	st.BridgePort.Set(srv.Port())
	st.BridgeRunning.Set(true)
}

func (st *State) StopBridge() {
	st.mu.Lock()
	srv := st.bridge
	st.bridge = nil
	st.mu.Unlock()
	if srv != nil {
		srv.Stop()
	}
	st.BridgeRunning.Set(false)
}

// SyncAll performs a full 3-layer sync: extension-injected Google accounts + local Chromium discovery + persisted imports.
func (st *State) SyncAll(forceReal, silent bool) {
	if st.SyncStatus.Peek() == SyncSyncing {
		return
	}
	st.SyncStatus.Set(SyncSyncing)

	if !st.initializedUD && st.Host.DataDir != "" {
		loaded := core.LoadUserData(st.Host.DataDir)
		st.initializedUD = true
		if len(loaded) > 0 {
			st.UserData.Set(core.MergeUserData(loaded, st.UserData.Peek()))
		}
	}

	if st.IsDemoMode.Peek() && !forceReal {
		st.LastSyncedAt.Set(time.Now().UnixMilli())
		st.SyncStatus.Set(SyncReady)
		if !silent {
			st.ShowToast("演示数据已刷新")
		}
		return
	}

	prevEnabled := map[string]bool{}
	for _, src := range st.Sources.Peek() {
		prevEnabled[src.ID] = src.Enabled
	}
	dataDir := st.Host.DataDir

	go func() {
		discovered := core.DiscoverSources(core.DiscoverOptions{})
		extSources, extRaw := core.LoadInjectedAccounts(dataDir)
		impSources, impRaw := core.LoadImportedSources(dataDir)

		now := time.Now().UnixMilli()
		localSources := make([]core.Source, 0, len(discovered.Sources))
		var localRaw []core.RawBookmark
		for _, src := range discovered.Sources {
			src.Origin = core.OriginLocal
			src.LastSyncedAt = now
			if en, ok := prevEnabled[src.ID]; ok {
				src.Enabled = en
			}
			localSources = append(localSources, src)
			if data, err := os.ReadFile(src.BookmarksPath); err == nil {
				if parsed, err := core.ParseBookmarksJSON(data, src.ID); err == nil {
					localRaw = append(localRaw, parsed...)
				}
			}
		}

		for i := range extSources {
			if en, ok := prevEnabled[extSources[i].ID]; ok {
				extSources[i].Enabled = en
			}
		}
		for i := range impSources {
			if en, ok := prevEnabled[impSources[i].ID]; ok {
				impSources[i].Enabled = en
			}
		}

		mergedSources := make([]core.Source, 0, len(extSources)+len(localSources)+len(impSources))
		mergedSources = append(mergedSources, extSources...)
		mergedSources = append(mergedSources, localSources...)
		mergedSources = append(mergedSources, impSources...)

		allRaw := make([]core.RawBookmark, 0, len(extRaw)+len(localRaw)+len(impRaw))
		allRaw = append(allRaw, extRaw...)
		allRaw = append(allRaw, localRaw...)
		allRaw = append(allRaw, impRaw...)

		st.Host.PostMain(func() {
			if forceReal {
				st.IsDemoMode.Set(false)
				st.HealthMap.Set(map[string]core.HealthState{})
			}
			if len(localSources) > 0 {
				st.mu.Lock()
				st.waitingPerm = false
				st.mu.Unlock()
			}
			st.Sources.Set(mergedSources)
			st.RawBookmarks.Set(allRaw)
			st.DiscoveryErrors.Set(discovered.Errors)
			st.LastSyncedAt.Set(now)
			st.SyncStatus.Set(SyncReady)

			if !silent && len(mergedSources) > 0 {
				extPart := ""
				if len(extSources) > 0 {
					extPart = fmt.Sprintf("（含 %d 个联网账号）", len(extSources))
				}
				st.ShowToast(fmt.Sprintf("已同步 %d 个来源%s，共 %d 条书签", len(mergedSources), extPart, len(st.Items.Peek())))
			}
		})
	}()
}

// PollLocalChanges checks mtime of local Bookmarks files and permission unlock status.
func (st *State) PollLocalChanges() {
	if st.IsDemoMode.Peek() || st.SyncStatus.Peek() == SyncSyncing {
		return
	}
	st.mu.Lock()
	waiting := st.waitingPerm
	st.mu.Unlock()
	if waiting {
		go func() {
			res := core.DiscoverSources(core.DiscoverOptions{})
			if len(res.Sources) > 0 {
				st.Host.PostMain(func() {
					st.mu.Lock()
					st.waitingPerm = false
					st.mu.Unlock()
					st.SyncAll(true, false)
				})
			}
		}()
		return
	}

	sources := st.Sources.Peek()
	for _, src := range sources {
		if !src.Enabled || src.Origin != core.OriginLocal {
			continue
		}
		if info, err := os.Stat(src.BookmarksPath); err == nil {
			if src.MtimeMs > 0 && info.ModTime().UnixMilli() != src.MtimeMs {
				st.SyncAll(false, true)
				return
			}
		}
	}
}

func (st *State) OpenItem(id, sourceID string) {
	var target *core.LibraryItem
	for _, it := range st.Items.Peek() {
		if it.ID == id {
			cp := it
			target = &cp
			break
		}
	}
	if target == nil {
		return
	}

	chosenSrcID := sourceID
	if chosenSrcID == "" && len(target.Occurrences) > 0 {
		best := target.Occurrences[0]
		bestTs := best.DateLastUsed
		if bestTs == 0 {
			bestTs = best.DateAdded
		}
		for _, occ := range target.Occurrences[1:] {
			ts := occ.DateLastUsed
			if ts == 0 {
				ts = occ.DateAdded
			}
			if ts > bestTs {
				best = occ
				bestTs = ts
			}
		}
		chosenSrcID = best.SourceID
	}

	// Record recent opened
	prev := st.RecentOpenedIDs.Peek()
	nextRecent := []string{id}
	for _, x := range prev {
		if x != id && len(nextRecent) < 12 {
			nextRecent = append(nextRecent, x)
		}
	}
	st.RecentOpenedIDs.Set(nextRecent)

	src := st.SourceByID(chosenSrcID)
	if src != nil && st.Host.OpenInSource(src, target.URL) {
		st.ShowToast(fmt.Sprintf("已在 %s 中打开 %s", st.FormatSourceLabel(src.ID), target.Title))
		return
	}
	if st.Host.OpenExternal != nil {
		_ = st.Host.OpenExternal(target.URL)
	}
	st.ShowToast("已在默认浏览器中打开 " + target.Title)
}

func (st *State) CopyLink(id string, markdown bool) {
	var target *core.LibraryItem
	for _, it := range st.Items.Peek() {
		if it.ID == id {
			cp := it
			target = &cp
			break
		}
	}
	if target == nil {
		return
	}
	payload := target.URL
	if markdown {
		payload = fmt.Sprintf("[%s](%s)", target.Title, target.URL)
	}
	if st.Host.CopyText != nil {
		st.Host.CopyText(payload)
	}
	if markdown {
		st.ShowToast("已复制 Markdown 链接")
	} else {
		st.ShowToast("已复制链接")
	}
}

func (st *State) PrepareExtensionInstall() {
	st.StartBridge()
	if st.Host.ExtensionFS == nil || st.Host.DataDir == "" {
		st.ShowToast("当前环境暂无插件资源或数据目录")
		return
	}
	dir, err := core.MaterializeExtensionBundle(st.Host.DataDir, st.Host.ExtensionFS)
	if err != nil {
		st.ShowToast("生成同步插件文件夹失败：" + err.Error())
		return
	}
	st.ExtensionDir.Set(dir)
	if st.Host.CopyText != nil {
		st.Host.CopyText("chrome://extensions")
	}
	if st.Host.RevealPath != nil {
		st.Host.RevealPath(dir)
	} else if st.Host.OpenPath != nil {
		_ = st.Host.OpenPath(dir)
	}
	st.ShowToast("已打开插件文件夹并复制 chrome://extensions，拖入浏览器即可一键同步！")
}

func (st *State) CopyExtensionsURL() {
	if st.Host.CopyText != nil {
		st.Host.CopyText("chrome://extensions")
	}
	st.ShowToast("已复制 chrome://extensions，在浏览器地址栏按 ⌘V 回车即可打开")
}

func (st *State) OpenSystemPrivacySettings() {
	st.mu.Lock()
	st.waitingPerm = true
	st.mu.Unlock()
	if st.Host.OpenExternal != nil {
		if err := st.Host.OpenExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles"); err == nil {
			st.ShowToast("已打开「完全磁盘访问权限」，勾选「书签中枢」后将自动扫描全部浏览器")
			return
		}
	}
	st.ShowToast("请手动打开：系统设置 → 隐私与安全性 → 完全磁盘访问权限")
}

func (st *State) ImportFilePaths(paths []string) int {
	st.IsDragOver.Set(false)
	if len(paths) == 0 {
		return 0
	}

	opts := st.NormOptions.Peek()
	var summaries []string
	var addedSources []core.Source
	var addedRaw []core.RawBookmark
	updatedUD := cloneUserData(st.UserData.Peek())
	udDirty := false
	restoredMeta := 0
	totalImported := 0

	for _, p := range paths {
		data, err := os.ReadFile(p)
		if err != nil {
			continue
		}
		res, err := core.DetectAndImportFile(filepath.Base(p), data, opts)
		if err != nil {
			st.ShowToast(err.Error())
			continue
		}
		summaries = append(summaries, res.Summary)

		if res.Kind == core.ImportJSONBackup && len(res.UserData) > 0 {
			updatedUD = core.MergeUserData(updatedUD, res.UserData)
			restoredMeta += len(res.UserData)
			udDirty = true
			continue
		}

		if res.Source != nil && len(res.Bookmarks) > 0 {
			src := *res.Source
			src.Origin = core.OriginImported
			if st.Host.DataDir != "" {
				_, _ = core.SaveImportedSource(st.Host.DataDir, src, res.Bookmarks)
			}
			addedSources = append(addedSources, src)
			addedRaw = append(addedRaw, res.Bookmarks...)
			totalImported += len(res.Bookmarks)

			for canon, tags := range res.TagsByCanonicalURL {
				id := core.FNV1aHex(canon)
				meta := updatedUD[id]
				for _, tg := range tags {
					exists := false
					for _, cur := range meta.Tags {
						if strings.EqualFold(cur, tg) {
							exists = true
							break
						}
					}
					if !exists {
						meta.Tags = append(meta.Tags, tg)
					}
				}
				updatedUD[id] = meta
				udDirty = true
			}
		}
	}

	if udDirty {
		st.UserData.Set(updatedUD)
		st.schedulePersist()
	}

	if len(addedSources) > 0 {
		addedIDs := map[string]bool{}
		for _, s := range addedSources {
			addedIDs[s.ID] = true
		}
		wasDemo := st.IsDemoMode.Peek()
		st.IsDemoMode.Set(false)
		if wasDemo {
			st.HealthMap.Set(map[string]core.HealthState{})
			st.Sources.Set(addedSources)
			st.RawBookmarks.Set(addedRaw)
		} else {
			var nextSrc []core.Source
			for _, s := range st.Sources.Peek() {
				if !addedIDs[s.ID] {
					nextSrc = append(nextSrc, s)
				}
			}
			nextSrc = append(nextSrc, addedSources...)
			var nextRaw []core.RawBookmark
			for _, b := range st.RawBookmarks.Peek() {
				if !addedIDs[b.SourceID] {
					nextRaw = append(nextRaw, b)
				}
			}
			nextRaw = append(nextRaw, addedRaw...)
			st.Sources.Set(nextSrc)
			st.RawBookmarks.Set(nextRaw)
		}
		st.LastSyncedAt.Set(time.Now().UnixMilli())
		st.SyncStatus.Set(SyncReady)
		st.Query.Set("")
		st.ActivePage.Set(PageLibrary)
		st.ActiveView.Set(string(core.ViewAll))
		st.SelectedID.Set("")
		st.ShowToast("✦ 导入成功：" + strings.Join(summaries, "、"))
	} else if restoredMeta > 0 {
		st.ShowToast(fmt.Sprintf("✦ 已从备份恢复 %d 条标签与备注", restoredMeta))
	} else if len(summaries) == 0 {
		st.ShowToast("请拖入 Chrome Bookmarks、导出的 .html 书签或 JSON 备份文件")
	}

	return totalImported
}

func (st *State) PickAndImportFiles() {
	if st.Host.PickFiles == nil {
		st.ShowToast("当前环境不支持文件选择器")
		return
	}
	go func() {
		paths, err := st.Host.PickFiles()
		if err != nil || len(paths) == 0 {
			return
		}
		st.Host.PostMain(func() {
			st.ImportFilePaths(paths)
		})
	}()
}

func (st *State) RemoveSavedSource(sourceID string) {
	src := st.SourceByID(sourceID)
	if src == nil {
		return
	}
	switch src.Origin {
	case core.OriginExtension:
		_ = core.RemoveInjectedAccount(st.Host.DataDir, sourceID)
	case core.OriginImported:
		_ = core.RemoveImportedSource(st.Host.DataDir, sourceID)
	default:
		st.ToggleSource(sourceID)
		st.ShowToast("本机浏览器来源已停用（可随时重新开启）")
		return
	}

	var nextSrc []core.Source
	for _, s := range st.Sources.Peek() {
		if s.ID != sourceID {
			nextSrc = append(nextSrc, s)
		}
	}
	var nextRaw []core.RawBookmark
	for _, b := range st.RawBookmarks.Peek() {
		if b.SourceID != sourceID {
			nextRaw = append(nextRaw, b)
		}
	}
	st.Sources.Set(nextSrc)
	st.RawBookmarks.Set(nextRaw)
	if st.ActiveView.Peek() == "source:"+sourceID {
		st.ActiveView.Set(string(core.ViewAll))
	}
	who := src.Account
	if who == "" {
		who = src.Name
	}
	st.ShowToast("已移除来源「" + who + "」")
}

func (st *State) RunAutoTagRules() int {
	res := core.ApplyRulesToLibrary(st.Items.Peek(), core.DefaultAutoTagRules, st.UserData.Peek(), st.Sources.Peek())
	if res.TagsAdded > 0 {
		st.UserData.Set(res.UserData)
		st.schedulePersist()
		st.ShowToast(fmt.Sprintf("✦ 已为 %d 条书签自动补充 %d 个标签", res.TaggedCount, res.TagsAdded))
	} else {
		st.ShowToast("所有书签均已符合自动标签规则")
	}
	return res.TagsAdded
}

func (st *State) MergeDuplicateTitles() int {
	groups := st.DuplicateGroups.Peek()
	if len(groups) == 0 {
		st.ShowToast("当前没有可规范合并的重复项")
		return 0
	}
	nextUD, cnt := core.ApplyDuplicateTitleMerge(st.UserData.Peek(), groups, nil)
	if cnt > 0 {
		st.UserData.Set(nextUD)
		st.schedulePersist()
		st.ShowToast(fmt.Sprintf("✦ 已规范合并 %d 组重复书签标题", cnt))
	} else {
		st.ShowToast("重复项标题已是最佳推荐")
	}
	return cnt
}

func (st *State) ExportHTML() {
	items := st.Items.Peek()
	if len(items) == 0 {
		st.ShowToast("当前没有可导出的书签")
		return
	}
	htmlContent := core.ToNetscapeHTML(items)
	outPath, err := core.WriteExportFile(st.Host.DataDir, htmlContent, time.Now())
	if err != nil {
		st.ShowToast("导出 HTML 失败：" + err.Error())
		return
	}
	st.ShowToast(fmt.Sprintf("已导出 %d 条书签至 %s", len(items), filepath.Base(outPath)))
	if st.Host.RevealPath != nil {
		st.Host.RevealPath(outPath)
	}
}

func (st *State) ExportBackup() {
	data, err := core.ExportBackupJSON(st.Sources.Peek(), st.UserData.Peek(), core.DefaultAutoTagRules)
	if err != nil {
		st.ShowToast("生成 JSON 备份失败")
		return
	}
	outPath, err := core.WriteBackupFile(st.Host.DataDir, data, time.Now())
	if err != nil {
		st.ShowToast("写入 JSON 备份失败")
		return
	}
	st.ShowToast("已导出 JSON 备份：" + filepath.Base(outPath))
	if st.Host.RevealPath != nil {
		st.Host.RevealPath(outPath)
	}
}
