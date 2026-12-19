package core

type BrowserKind string

const (
	BrowserChrome   BrowserKind = "chrome"
	BrowserEdge     BrowserKind = "edge"
	BrowserBrave    BrowserKind = "brave"
	BrowserArc      BrowserKind = "arc"
	BrowserVivaldi  BrowserKind = "vivaldi"
	BrowserChromium BrowserKind = "chromium"
)

type HealthState string

const (
	HealthOK       HealthState = "ok"
	HealthDead     HealthState = "dead"
	HealthRedirect HealthState = "redirect"
)

type SourceOrigin string

const (
	OriginLocal     SourceOrigin = "local"
	OriginExtension SourceOrigin = "extension"
	OriginImported  SourceOrigin = "imported"
)

type Source struct {
	ID            string       `json:"id"`
	Browser       BrowserKind  `json:"browser"`
	ProfileDir    string       `json:"profileDir"`
	Name          string       `json:"name"`
	Account       string       `json:"account,omitempty"`
	GaiaName      string       `json:"gaiaName,omitempty"`
	Channel       string       `json:"channel,omitempty"`
	Origin        SourceOrigin `json:"origin,omitempty"`
	BookmarksPath string       `json:"bookmarksPath"`
	Enabled       bool         `json:"enabled"`
	LastSyncedAt  int64        `json:"lastSyncedAt,omitempty"`
	MtimeMs       int64        `json:"mtimeMs,omitempty"`
}

type RawBookmark struct {
	SourceID     string   `json:"sourceId"`
	GUID         string   `json:"guid"`
	Title        string   `json:"title"`
	URL          string   `json:"url"`
	FolderPath   []string `json:"folderPath"`
	DateAdded    int64    `json:"dateAdded"`
	DateLastUsed int64    `json:"dateLastUsed,omitempty"`
}

type Occurrence struct {
	SourceID     string   `json:"sourceId"`
	GUID         string   `json:"guid"`
	FolderPath   []string `json:"folderPath"`
	Title        string   `json:"title"`
	URL          string   `json:"url"`
	DateAdded    int64    `json:"dateAdded"`
	DateLastUsed int64    `json:"dateLastUsed,omitempty"`
}

type LibraryItem struct {
	ID           string       `json:"id"`
	URL          string       `json:"url"`
	CanonicalURL string       `json:"canonicalUrl"`
	Title        string       `json:"title"`
	Host         string       `json:"host"`
	Occurrences  []Occurrence `json:"occurrences"`
	Tags         []string     `json:"tags"`
	Note         string       `json:"note,omitempty"`
	Starred      bool         `json:"starred"`
	DateAdded    int64        `json:"dateAdded"`
	DateLastUsed int64        `json:"dateLastUsed,omitempty"`
	Health       HealthState  `json:"health,omitempty"`
}

type UserItemMeta struct {
	Tags    []string `json:"tags,omitempty"`
	Note    string   `json:"note,omitempty"`
	Starred *bool    `json:"starred,omitempty"`
	Title   string   `json:"title,omitempty"`
	Hidden  bool     `json:"hidden,omitempty"`
}

type UserData map[string]UserItemMeta

type NormalizeOptions struct {
	StripWww            bool     `json:"stripWww"`
	StripDefaultPort    bool     `json:"stripDefaultPort"`
	StripTrailingSlash  bool     `json:"stripTrailingSlash"`
	StripFragment       bool     `json:"stripFragment"`
	StripTrackingParams bool     `json:"stripTrackingParams"`
	SortQueryParams     bool     `json:"sortQueryParams"`
	TrackingParams      []string `json:"trackingParams"`
}

type DiscoveryError struct {
	Browser BrowserKind `json:"browser"`
	Path    string      `json:"path"`
	Code    string      `json:"code"`
	Message string      `json:"message,omitempty"`
}

type IsFlag string

const (
	FlagStarred IsFlag = "starred"
	FlagDup     IsFlag = "dup"
	FlagDead    IsFlag = "dead"
)

type ParsedQuery struct {
	Raw          string
	Terms        []string
	Excludes     []string
	Sites        []string
	ExcludeSites []string
	Tags         []string
	ExcludeTags  []string
	Sources      []string
	Folders      []string
	Flags        []IsFlag
}

type HighlightRange [2]int

type SearchHit struct {
	Item        LibraryItem
	Score       float64
	TitleRanges []HighlightRange
	URLRanges   []HighlightRange
}

type SortField string

const (
	SortDateAdded    SortField = "dateAdded"
	SortDateLastUsed SortField = "dateLastUsed"
	SortTitle        SortField = "title"
	SortOccurrences  SortField = "occurrences"
)

type SmartView string

const (
	ViewAll     SmartView = "all"
	ViewStarred SmartView = "starred"
	ViewRecent  SmartView = "recent"
	ViewInbox   SmartView = "inbox"
	ViewDup     SmartView = "dup"
	ViewDead    SmartView = "dead"
)
