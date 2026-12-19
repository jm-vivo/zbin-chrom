package core

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
)

var ErrBookmarksParse = errors.New("E_BOOKMARKS_PARSE")

type chromeBookmarksFile struct {
	Version int                           `json:"version"`
	Roots   map[string]*chromeBookmarkRec `json:"roots"`
}

type chromeBookmarkRec struct {
	Type         string               `json:"type"`
	Name         string               `json:"name"`
	URL          string               `json:"url"`
	GUID         string               `json:"guid"`
	ID           string               `json:"id"`
	DateAdded    string               `json:"date_added"`
	DateLastUsed string               `json:"date_last_used"`
	Children     []*chromeBookmarkRec `json:"children"`
}

var chromeRootLabels = map[string]string{
	"bookmark_bar": "书签栏",
	"other":        "其他书签",
	"synced":       "移动设备书签",
}

// ParseBookmarksJSON parses Chromium's Bookmarks JSON file into flat RawBookmark records.
func ParseBookmarksJSON(data []byte, sourceID string) ([]RawBookmark, error) {
	var file chromeBookmarksFile
	if err := json.Unmarshal(data, &file); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrBookmarksParse, err)
	}
	if file.Roots == nil {
		return nil, fmt.Errorf("%w: missing roots", ErrBookmarksParse)
	}

	var out []RawBookmark
	rootOrder := []string{"bookmark_bar", "other", "synced"}
	seen := map[string]bool{}
	for _, key := range rootOrder {
		if root, ok := file.Roots[key]; ok && root != nil {
			seen[key] = true
			label := chromeRootLabels[key]
			walkChromeNode(root, sourceID, []string{label}, true, &out)
		}
	}
	for key, root := range file.Roots {
		if seen[key] || root == nil {
			continue
		}
		label := strings.TrimSpace(root.Name)
		if label == "" {
			label = key
		}
		walkChromeNode(root, sourceID, []string{label}, true, &out)
	}
	return out, nil
}

func walkChromeNode(node *chromeBookmarkRec, sourceID string, folderPath []string, isRoot bool, out *[]RawBookmark) {
	if node == nil {
		return
	}
	if node.Type == "url" {
		rawURL := strings.TrimSpace(node.URL)
		if rawURL == "" {
			return
		}
		title := strings.TrimSpace(node.Name)
		if title == "" {
			title = rawURL
		}
		guid := strings.TrimSpace(node.GUID)
		if guid == "" {
			guid = strings.TrimSpace(node.ID)
		}
		if guid == "" {
			guid = fmt.Sprintf("%s:%s:%d", sourceID, FNV1aHex(rawURL), len(*out))
		}
		pathCopy := make([]string, len(folderPath))
		copy(pathCopy, folderPath)
		*out = append(*out, RawBookmark{
			SourceID:     sourceID,
			GUID:         guid,
			Title:        title,
			URL:          rawURL,
			FolderPath:   pathCopy,
			DateAdded:    ChromeTimeToMs(node.DateAdded),
			DateLastUsed: ChromeTimeToMs(node.DateLastUsed),
		})
		return
	}

	nextPath := folderPath
	if !isRoot {
		name := strings.TrimSpace(node.Name)
		if name != "" {
			nextPath = append(append([]string{}, folderPath...), name)
		}
	}
	for _, child := range node.Children {
		walkChromeNode(child, sourceID, nextPath, false, out)
	}
}
