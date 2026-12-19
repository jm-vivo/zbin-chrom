package core

import (
	"sort"
	"strings"
)

// BuildLibrary aggregates RawBookmarks by canonical URL, merges local UserData, and drops hidden items.
func BuildLibrary(
	raw []RawBookmark,
	userData UserData,
	opts NormalizeOptions,
	healthMap map[string]HealthState,
) []LibraryItem {
	type group struct {
		canonical   string
		occurrences []Occurrence
	}
	groups := map[string]*group{}
	order := []string{}

	for _, bm := range raw {
		canon := NormalizeURL(bm.URL, opts)
		if canon == "" {
			continue
		}
		g, ok := groups[canon]
		if !ok {
			g = &group{canonical: canon}
			groups[canon] = g
			order = append(order, canon)
		}
		pathCopy := make([]string, len(bm.FolderPath))
		copy(pathCopy, bm.FolderPath)
		g.occurrences = append(g.occurrences, Occurrence{
			SourceID:     bm.SourceID,
			GUID:         bm.GUID,
			FolderPath:   pathCopy,
			Title:        bm.Title,
			URL:          bm.URL,
			DateAdded:    bm.DateAdded,
			DateLastUsed: bm.DateLastUsed,
		})
	}

	items := make([]LibraryItem, 0, len(groups))
	for _, canon := range order {
		g := groups[canon]
		id := FNV1aHex(canon)
		meta := userData[id]
		if meta.Hidden {
			continue
		}

		// Preferred title: user override > newest non-empty occurrence title > URL
		bestTitle := ""
		var bestAdded int64 = -1
		var earliestAdded int64
		var latestUsed int64
		primaryURL := g.occurrences[0].URL

		for _, occ := range g.occurrences {
			if occ.DateAdded > 0 && (earliestAdded == 0 || occ.DateAdded < earliestAdded) {
				earliestAdded = occ.DateAdded
			}
			if occ.DateLastUsed > latestUsed {
				latestUsed = occ.DateLastUsed
			}
			t := strings.TrimSpace(occ.Title)
			if t != "" && occ.DateAdded >= bestAdded {
				bestAdded = occ.DateAdded
				bestTitle = t
				primaryURL = occ.URL
			}
		}
		if strings.TrimSpace(meta.Title) != "" {
			bestTitle = strings.TrimSpace(meta.Title)
		}
		if bestTitle == "" {
			bestTitle = primaryURL
		}

		tags := make([]string, 0, len(meta.Tags))
		seenTag := map[string]bool{}
		for _, tg := range meta.Tags {
			clean := strings.TrimPrefix(strings.TrimSpace(tg), "#")
			if clean != "" && !seenTag[clean] {
				seenTag[clean] = true
				tags = append(tags, clean)
			}
		}

		starred := meta.Starred != nil && *meta.Starred
		health := HealthState("")
		if healthMap != nil {
			health = healthMap[canon]
		}

		items = append(items, LibraryItem{
			ID:           id,
			URL:          primaryURL,
			CanonicalURL: canon,
			Title:        bestTitle,
			Host:         HostOf(primaryURL),
			Occurrences:  g.occurrences,
			Tags:         tags,
			Note:         meta.Note,
			Starred:      starred,
			DateAdded:    earliestAdded,
			DateLastUsed: latestUsed,
			Health:       health,
		})
	}

	sort.Slice(items, func(i, j int) bool {
		if items[i].DateAdded != items[j].DateAdded {
			return items[i].DateAdded > items[j].DateAdded
		}
		return items[i].Title < items[j].Title
	})
	return items
}

// FindDuplicates returns library items appearing in 2 or more occurrences across sources or folders.
func FindDuplicates(items []LibraryItem) []LibraryItem {
	var dups []LibraryItem
	for _, it := range items {
		if len(it.Occurrences) >= 2 {
			dups = append(dups, it)
		}
	}
	return dups
}
