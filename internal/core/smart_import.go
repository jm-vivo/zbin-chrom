package core

import (
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"time"
)

type SmartImportKind string

const (
	ImportChromeBookmarks SmartImportKind = "chrome-bookmarks"
	ImportNetscapeHTML    SmartImportKind = "netscape-html"
	ImportJSONBackup      SmartImportKind = "json-backup"
	ImportAccountInject   SmartImportKind = "account-inject"
)

type SmartImportResult struct {
	Kind               SmartImportKind
	Source             *Source
	Bookmarks          []RawBookmark
	TagsByCanonicalURL map[string][]string
	UserData           UserData
	Summary            string
}

func cleanFileLabel(fileName string) string {
	base := filepath.Base(strings.TrimSpace(fileName))
	ext := filepath.Ext(base)
	if strings.EqualFold(ext, ".html") || strings.EqualFold(ext, ".htm") || strings.EqualFold(ext, ".json") {
		base = strings.TrimSuffix(base, ext)
	}
	base = strings.TrimSpace(base)
	if base == "" || strings.EqualFold(base, "bookmarks") {
		return "手动导入书签"
	}
	return base
}

// DetectAndImportFile auto-detects Chrome Bookmarks JSON, Netscape HTML, 书签中枢 JSON backup,
// or Companion Extension account package with zero user configuration.
func DetectAndImportFile(fileName string, content []byte, opts NormalizeOptions) (SmartImportResult, error) {
	trimmed := strings.TrimSpace(string(content))
	if trimmed == "" {
		return SmartImportResult{}, errors.New("文件内容为空")
	}

	label := cleanFileLabel(fileName)
	now := time.Now().UnixMilli()

	if strings.HasPrefix(trimmed, "{") {
		var probe map[string]json.RawMessage
		if err := json.Unmarshal([]byte(trimmed), &probe); err == nil && probe != nil {
			// 1a. Chrome Bookmarks JSON
			if _, hasRoots := probe["roots"]; hasRoots {
				prefix := trimmed
				if len(prefix) > 128 {
					prefix = prefix[:128]
				}
				sourceID := "imported:chrome-" + FNV1aHex(fileName+prefix)
				bms, err := ParseBookmarksJSON([]byte(trimmed), sourceID)
				if err != nil {
					return SmartImportResult{}, err
				}
				src := Source{
					ID:            sourceID,
					Browser:       BrowserChrome,
					ProfileDir:    label,
					Name:          label,
					Origin:        OriginImported,
					BookmarksPath: "imported://" + filepath.Base(fileName),
					Enabled:       true,
					LastSyncedAt:  now,
				}
				return SmartImportResult{
					Kind:      ImportChromeBookmarks,
					Source:    &src,
					Bookmarks: bms,
					Summary:   fmt.Sprintf("Chrome 书签文件（%d 条）", len(bms)),
				}, nil
			}

			// 1b. Extension account payload
			if _, hasBookmarks := probe["bookmarks"]; hasBookmarks {
				payload, err := ParseInjectedPayload([]byte(trimmed))
				if err != nil {
					return SmartImportResult{}, err
				}
				src, bms := BuildInjectedSource(payload)
				who := src.Account
				if who == "" {
					who = src.Name
				}
				return SmartImportResult{
					Kind:      ImportAccountInject,
					Source:    &src,
					Bookmarks: bms,
					Summary:   fmt.Sprintf("账号同步包 %s（%d 条）", who, len(bms)),
				}, nil
			}

			// 1c. JSON Backup
			if _, hasVer := probe["schemaVersion"]; hasVer {
				if _, hasUD := probe["userData"]; hasUD {
					bk, err := ParseBackupJSON([]byte(trimmed))
					if err != nil {
						return SmartImportResult{}, err
					}
					return SmartImportResult{
						Kind:     ImportJSONBackup,
						UserData: bk.UserData,
						Summary:  fmt.Sprintf("书签中枢备份（恢复 %d 条标签与备注）", len(bk.UserData)),
					}, nil
				}
			}
		}
	}

	// 2. Netscape HTML
	lower := strings.ToLower(trimmed)
	if strings.Contains(lower, "netscape-bookmark-file") || (strings.Contains(lower, "<a ") && strings.Contains(lower, "href=")) {
		prefix := trimmed
		if len(prefix) > 128 {
			prefix = prefix[:128]
		}
		sourceID := "imported:html-" + FNV1aHex(fileName+prefix)
		parsed := ParseNetscapeHTML(trimmed, sourceID, opts)
		src := Source{
			ID:            sourceID,
			Browser:       BrowserChrome,
			ProfileDir:    label,
			Name:          label,
			Origin:        OriginImported,
			BookmarksPath: "imported://" + filepath.Base(fileName),
			Enabled:       true,
			LastSyncedAt:  now,
		}
		return SmartImportResult{
			Kind:               ImportNetscapeHTML,
			Source:             &src,
			Bookmarks:          parsed.Bookmarks,
			TagsByCanonicalURL: parsed.TagsByCanonicalURL,
			Summary:            fmt.Sprintf("HTML 书签导出（%d 条）", len(parsed.Bookmarks)),
		}, nil
	}

	return SmartImportResult{}, errors.New("无法识别该文件格式，请拖入 Chrome Bookmarks 文件、浏览器导出的 .html 书签或书签中枢 JSON 备份")
}
