package core

import (
	"fmt"
	"html"
	"regexp"
	"strconv"
	"strings"
)

type NetscapeParseResult struct {
	Bookmarks          []RawBookmark
	TagsByCanonicalURL map[string][]string
}

var (
	htmlTokenRe = regexp.MustCompile(`(?is)<(/?)(dl|h3|a)\b([^>]*)>(?:([^<]*)</(?:h3|a)>)?`)
	attrRe      = regexp.MustCompile(`(?i)([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))`)
)

func parseAttrs(raw string) map[string]string {
	out := map[string]string{}
	for _, m := range attrRe.FindAllStringSubmatch(raw, -1) {
		k := strings.ToLower(m[1])
		v := m[2]
		if v == "" && m[3] != "" {
			v = m[3]
		}
		if v == "" && m[4] != "" {
			v = m[4]
		}
		out[k] = html.UnescapeString(v)
	}
	return out
}

// ParseNetscapeHTML parses a browser-exported Netscape HTML bookmarks file, preserving folder hierarchy,
// timestamps, and optional TAGS attributes.
func ParseNetscapeHTML(input, sourceID string, opts NormalizeOptions) NetscapeParseResult {
	res := NetscapeParseResult{
		TagsByCanonicalURL: map[string][]string{},
	}
	if strings.TrimSpace(input) == "" {
		return res
	}

	var folderStack []string
	var pendingFolder string
	dlDepth := 0
	folderAtDepth := map[int]bool{}

	for _, m := range htmlTokenRe.FindAllStringSubmatch(input, -1) {
		isClose := m[1] == "/"
		tag := strings.ToLower(m[2])
		attrsRaw := m[3]
		innerText := strings.TrimSpace(html.UnescapeString(m[4]))

		switch tag {
		case "h3":
			if !isClose && innerText != "" {
				pendingFolder = innerText
			}
		case "dl":
			if !isClose {
				dlDepth++
				if pendingFolder != "" {
					folderStack = append(folderStack, pendingFolder)
					folderAtDepth[dlDepth] = true
					pendingFolder = ""
				}
			} else if dlDepth > 0 {
				if folderAtDepth[dlDepth] && len(folderStack) > 0 {
					folderStack = folderStack[:len(folderStack)-1]
					delete(folderAtDepth, dlDepth)
				}
				dlDepth--
			}
		case "a":
			if isClose {
				continue
			}
			attrs := parseAttrs(attrsRaw)
			href := strings.TrimSpace(attrs["href"])
			if href == "" {
				continue
			}
			title := innerText
			if title == "" {
				title = href
			}
			var dateAdded int64
			if rawDate := strings.TrimSpace(attrs["add_date"]); rawDate != "" {
				if sec, err := strconv.ParseInt(rawDate, 10, 64); err == nil && sec > 0 {
					if sec > 1e12 {
						dateAdded = sec
					} else {
						dateAdded = sec * 1000
					}
				}
			}

			pathCopy := make([]string, len(folderStack))
			copy(pathCopy, folderStack)
			guid := fmt.Sprintf("html:%s:%s:%d", sourceID, FNV1aHex(href+"|"+strings.Join(pathCopy, "/")), len(res.Bookmarks))

			res.Bookmarks = append(res.Bookmarks, RawBookmark{
				SourceID:   sourceID,
				GUID:       guid,
				Title:      title,
				URL:        href,
				FolderPath: pathCopy,
				DateAdded:  dateAdded,
			})

			if rawTags := strings.TrimSpace(attrs["tags"]); rawTags != "" {
				canon := NormalizeURL(href, opts)
				for _, part := range strings.Split(rawTags, ",") {
					tg := strings.TrimPrefix(strings.TrimSpace(part), "#")
					if tg != "" {
						res.TagsByCanonicalURL[canon] = appendUnique(res.TagsByCanonicalURL[canon], tg)
					}
				}
			}
		}
	}

	return res
}

func appendUnique(slice []string, val string) []string {
	for _, s := range slice {
		if strings.EqualFold(s, val) {
			return slice
		}
	}
	return append(slice, val)
}
