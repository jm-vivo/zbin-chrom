package core

import (
	"net/url"
	"strings"
)

type DuplicateGroup struct {
	Item             LibraryItem
	DistinctTitles   []string
	RecommendedTitle string
	DiffReasons      []string
}

func isRawURLTitle(t string) bool {
	lower := strings.ToLower(strings.TrimSpace(t))
	return strings.HasPrefix(lower, "http://") || strings.HasPrefix(lower, "https://")
}

func titleQualityScore(t string) int {
	trimmed := strings.TrimSpace(t)
	if trimmed == "" || isRawURLTitle(trimmed) {
		return -100
	}
	score := 50
	n := len([]rune(trimmed))
	if n >= 6 && n <= 64 {
		score += 20
	}
	if strings.Contains(trimmed, " - ") || strings.Contains(trimmed, " · ") {
		score += 5
	}
	if strings.HasPrefix(trimmed, "(") && strings.Contains(trimmed, ") ") {
		score -= 10
	}
	return score
}

// AnalyzeDuplicates inspects duplicate LibraryItems, explains URL differences, and recommends a clean title.
func AnalyzeDuplicates(items []LibraryItem) []DuplicateGroup {
	var groups []DuplicateGroup
	for _, item := range items {
		if len(item.Occurrences) < 2 {
			continue
		}
		titleSet := map[string]bool{}
		var distinctTitles []string
		bestTitle := item.Title
		bestScore := -1000

		hasTracking := false
		hasWwwDiff := false
		hasSlashDiff := false
		hasFragDiff := false
		sourceSet := map[string]bool{}

		var firstHost string
		for _, occ := range item.Occurrences {
			sourceSet[occ.SourceID] = true
			t := strings.TrimSpace(occ.Title)
			if t != "" && !titleSet[t] {
				titleSet[t] = true
				distinctTitles = append(distinctTitles, t)
				sc := titleQualityScore(t)
				if sc > bestScore {
					bestScore = sc
					bestTitle = t
				}
			}
			if u, err := url.Parse(occ.URL); err == nil {
				h := strings.ToLower(u.Hostname())
				if firstHost == "" {
					firstHost = h
				} else if h != firstHost {
					hasWwwDiff = true
				}
				if u.Fragment != "" {
					hasFragDiff = true
				}
				if strings.HasSuffix(u.Path, "/") && u.Path != "/" {
					hasSlashDiff = true
				}
				for k := range u.Query() {
					if isTrackingParam(k, DefaultNormalizeOptions().TrackingParams) {
						hasTracking = true
					}
				}
			}
		}

		var reasons []string
		if len(sourceSet) >= 2 {
			reasons = append(reasons, "跨浏览器重复收藏")
		} else {
			reasons = append(reasons, "同来源重复收藏")
		}
		if len(distinctTitles) >= 2 {
			reasons = append(reasons, "标题不同")
		}
		if hasTracking {
			reasons = append(reasons, "含追踪参数")
		}
		if hasWwwDiff {
			reasons = append(reasons, "www 前缀差异")
		}
		if hasFragDiff {
			reasons = append(reasons, "含 #锚点")
		}
		if hasSlashDiff {
			reasons = append(reasons, "末尾斜杠差异")
		}

		groups = append(groups, DuplicateGroup{
			Item:             item,
			DistinctTitles:   distinctTitles,
			RecommendedTitle: bestTitle,
			DiffReasons:      reasons,
		})
	}
	return groups
}

// ApplyDuplicateTitleMerge writes recommended (or chosen) titles into a cloned UserData map.
func ApplyDuplicateTitleMerge(current UserData, groups []DuplicateGroup, choices map[string]string) (UserData, int) {
	next := make(UserData, len(current)+len(groups))
	for k, v := range current {
		next[k] = v
	}
	merged := 0
	for _, g := range groups {
		chosen := g.RecommendedTitle
		if choices != nil && strings.TrimSpace(choices[g.Item.ID]) != "" {
			chosen = strings.TrimSpace(choices[g.Item.ID])
		}
		if chosen == "" {
			continue
		}
		meta := next[g.Item.ID]
		if meta.Title != chosen {
			meta.Title = chosen
			next[g.Item.ID] = meta
			merged++
		}
	}
	return next, merged
}
