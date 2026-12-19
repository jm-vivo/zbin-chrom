package core

import "encoding/json"

type DemoDataset struct {
	Sources              []Source               `json:"sources"`
	RawBookmarks         []RawBookmark          `json:"rawBookmarks"`
	UserData             UserData               `json:"userData"`
	InitialMeta          map[string]UserItemMeta `json:"initialMeta"`
	HealthByCanonicalURL map[string]HealthState `json:"healthByCanonicalUrl"`
}

func ParseDemoDataset(rawJSON []byte) (DemoDataset, error) {
	var d DemoDataset
	if err := json.Unmarshal(rawJSON, &d); err != nil {
		return DemoDataset{}, err
	}
	if d.UserData == nil {
		d.UserData = UserData{}
	}
	opts := DefaultNormalizeOptions()
	for rawCanon, meta := range d.InitialMeta {
		canon := NormalizeURL(rawCanon, opts)
		id := FNV1aHex(canon)
		d.UserData[id] = meta
	}
	if d.HealthByCanonicalURL == nil {
		d.HealthByCanonicalURL = map[string]HealthState{}
	}
	return d, nil
}
