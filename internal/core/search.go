package core

import (
	"math"
	"net/url"
	"sort"
	"strings"
	"time"
)

const (
	thirtyDaysMs  = 30 * 24 * 60 * 60 * 1000
	weightTitle   = 5.0
	weightTags    = 4.0
	weightHost    = 3.0
	weightFolder  = 2.0
	weightURLNote = 1.0
)

type indexedEntry struct {
	item              LibraryItem
	titleLower        string
	titleTokens       []string
	titlePinyin       string
	hostLower         string
	urlLower          string
	urlPathLower      string
	tagsLower         []string
	foldersLower      []string
	foldersPinyin     []string
	noteLower         string
	sourceLabelsLower []string
	allSearchText     string
}

type SearchIndex struct {
	entries   []indexedEntry
	sourceMap map[string]Source
}

func splitWords(text string) []string {
	return strings.FieldsFunc(strings.ToLower(text), func(r rune) bool {
		switch r {
		case ' ', '\t', '/', '\\', '-', '_', '.', ':', '?', '#', '&', '=', ',', '·', '|', '(', ')', '[', ']', '{', '}':
			return true
		default:
			return false
		}
	})
}

func scoreTermInText(term, textLower string, tokens []string) float64 {
	if textLower == "" || term == "" {
		return 0
	}
	if textLower == term {
		return 4
	}
	words := tokens
	if words == nil {
		words = splitWords(textLower)
	}
	for _, w := range words {
		if w == term {
			return 4
		}
	}
	if strings.HasPrefix(textLower, term) {
		return 3
	}
	for _, w := range words {
		if strings.HasPrefix(w, term) {
			return 3
		}
	}
	if strings.Contains(textLower, term) {
		return 2
	}
	termRunes := []rune(term)
	if len(termRunes) >= 2 {
		textRunes := []rune(textLower)
		ti := 0
		consecutive := 0
		maxConsec := 0
		for i := 0; i < len(textRunes) && ti < len(termRunes); i++ {
			if textRunes[i] == termRunes[ti] {
				ti++
				consecutive++
				if consecutive > maxConsec {
					maxConsec = consecutive
				}
			} else {
				consecutive = 0
			}
		}
		if ti == len(termRunes) {
			if maxConsec >= 2 {
				return 1.2
			}
			return 0.8
		}
	}
	return 0
}

func findHighlightRanges(textLower string, terms []string) []HighlightRange {
	if textLower == "" || len(terms) == 0 {
		return nil
	}
	var ranges []HighlightRange
	for _, term := range terms {
		if term == "" {
			continue
		}
		start := 0
		for {
			idx := strings.Index(textLower[start:], term)
			if idx < 0 {
				break
			}
			absStart := start + idx
			absEnd := absStart + len(term)
			ranges = append(ranges, HighlightRange{absStart, absEnd})
			start = absEnd
		}
	}
	if len(ranges) <= 1 {
		return ranges
	}
	sort.Slice(ranges, func(i, j int) bool {
		if ranges[i][0] != ranges[j][0] {
			return ranges[i][0] < ranges[j][0]
		}
		return ranges[i][1] < ranges[j][1]
	})
	merged := []HighlightRange{ranges[0]}
	for _, cur := range ranges[1:] {
		last := &merged[len(merged)-1]
		if cur[0] <= last[1] {
			if cur[1] > last[1] {
				last[1] = cur[1]
			}
		} else {
			merged = append(merged, cur)
		}
	}
	return merged
}

// CreateIndex builds an in-memory search index supporting field weighting, Google account `in:` filters, and pinyin.
func CreateIndex(items []LibraryItem, sources []Source) *SearchIndex {
	sourceMap := make(map[string]Source, len(sources))
	for _, s := range sources {
		sourceMap[s.ID] = s
	}

	entries := make([]indexedEntry, len(items))
	for i, item := range items {
		titleLower := strings.ToLower(item.Title)
		hostLower := strings.ToLower(item.Host)
		urlLower := strings.ToLower(item.URL)
		urlPathLower := urlLower
		if u, err := url.Parse(item.URL); err == nil {
			urlPathLower = strings.ToLower(u.Path + u.RawQuery)
		}

		tagsLower := make([]string, len(item.Tags))
		for j, tg := range item.Tags {
			tagsLower[j] = strings.ToLower(tg)
		}

		folderSet := map[string]bool{}
		sourceSet := map[string]bool{}
		for _, occ := range item.Occurrences {
			joined := strings.ToLower(strings.Join(occ.FolderPath, "/"))
			if joined != "" {
				folderSet[joined] = true
			}
			for _, seg := range occ.FolderPath {
				if seg != "" {
					folderSet[strings.ToLower(seg)] = true
				}
			}
			sourceSet[strings.ToLower(occ.SourceID)] = true
			if src, ok := sourceMap[occ.SourceID]; ok {
				meta := GetBrowserMeta(src.Browser)
				sourceSet[strings.ToLower(string(src.Browser))] = true
				sourceSet[strings.ToLower(meta.ShortLabel)] = true
				sourceSet[strings.ToLower(meta.Label)] = true
				sourceSet[strings.ToLower(src.Name)] = true
				sourceSet[strings.ToLower(src.ProfileDir)] = true
				sourceSet[strings.ToLower(meta.ShortLabel+"·"+src.Name)] = true
				if src.Account != "" {
					sourceSet[strings.ToLower(src.Account)] = true
				}
				if src.GaiaName != "" {
					sourceSet[strings.ToLower(src.GaiaName)] = true
				}
			}
		}

		foldersLower := make([]string, 0, len(folderSet))
		foldersPinyin := make([]string, 0, len(folderSet))
		for f := range folderSet {
			foldersLower = append(foldersLower, f)
			foldersPinyin = append(foldersPinyin, ToPinyinInitials(f))
		}
		sourceLabelsLower := make([]string, 0, len(sourceSet))
		for sl := range sourceSet {
			sourceLabelsLower = append(sourceLabelsLower, sl)
		}

		titlePinyin := ToPinyinInitials(item.Title)
		noteLower := strings.ToLower(item.Note)

		entries[i] = indexedEntry{
			item:              item,
			titleLower:        titleLower,
			titleTokens:       splitWords(titleLower),
			titlePinyin:       titlePinyin,
			hostLower:         hostLower,
			urlLower:          urlLower,
			urlPathLower:      urlPathLower,
			tagsLower:         tagsLower,
			foldersLower:      foldersLower,
			foldersPinyin:     foldersPinyin,
			noteLower:         noteLower,
			sourceLabelsLower: sourceLabelsLower,
			allSearchText: strings.Join([]string{
				titleLower,
				titlePinyin,
				hostLower,
				urlLower,
				strings.Join(tagsLower, " "),
				strings.Join(foldersLower, " "),
				noteLower,
			}, " "),
		}
	}

	return &SearchIndex{entries: entries, sourceMap: sourceMap}
}

type SearchOptions struct {
	Limit int
	NowMs int64
}

func matchesSite(host, site string) bool {
	return host == site || strings.HasSuffix(host, "."+site)
}

// Search executes a ParsedQuery against SearchIndex and returns ranked SearchHits.
func Search(idx *SearchIndex, q ParsedQuery, opts SearchOptions) []SearchHit {
	if idx == nil {
		return nil
	}
	nowMs := opts.NowMs
	if nowMs == 0 {
		nowMs = time.Now().UnixMilli()
	}

	var hits []SearchHit
	for _, e := range idx.entries {
		// 1. Structured filters
		ok := true
		for _, site := range q.Sites {
			if !matchesSite(e.hostLower, site) {
				ok = false
				break
			}
		}
		if !ok {
			continue
		}
		for _, exSite := range q.ExcludeSites {
			if matchesSite(e.hostLower, exSite) {
				ok = false
				break
			}
		}
		if !ok {
			continue
		}
		for _, tg := range q.Tags {
			found := false
			for _, et := range e.tagsLower {
				if et == tg {
					found = true
					break
				}
			}
			if !found {
				ok = false
				break
			}
		}
		if !ok {
			continue
		}
		for _, exTg := range q.ExcludeTags {
			for _, et := range e.tagsLower {
				if et == exTg {
					ok = false
					break
				}
			}
			if !ok {
				break
			}
		}
		if !ok {
			continue
		}
		for _, srcFilter := range q.Sources {
			found := false
			for _, sl := range e.sourceLabelsLower {
				if strings.Contains(sl, srcFilter) {
					found = true
					break
				}
			}
			if !found {
				ok = false
				break
			}
		}
		if !ok {
			continue
		}
		for _, folderFilter := range q.Folders {
			found := false
			for i, fl := range e.foldersLower {
				if strings.Contains(fl, folderFilter) || strings.Contains(e.foldersPinyin[i], folderFilter) {
					found = true
					break
				}
			}
			if !found {
				ok = false
				break
			}
		}
		if !ok {
			continue
		}
		for _, flag := range q.Flags {
			switch flag {
			case FlagStarred:
				if !e.item.Starred {
					ok = false
				}
			case FlagDup:
				if len(e.item.Occurrences) < 2 {
					ok = false
				}
			case FlagDead:
				if e.item.Health != HealthDead {
					ok = false
				}
			}
			if !ok {
				break
			}
		}
		if !ok {
			continue
		}
		for _, ex := range q.Excludes {
			if strings.Contains(e.allSearchText, ex) {
				ok = false
				break
			}
		}
		if !ok {
			continue
		}

		// 2. Free terms (AND)
		if len(q.Terms) == 0 {
			hits = append(hits, SearchHit{Item: e.item})
			continue
		}

		totalScore := 0.0
		allMatched := true
		for _, term := range q.Terms {
			termScore := 0.0
			if ts := scoreTermInText(term, e.titleLower, e.titleTokens); ts > 0 {
				termScore += ts * weightTitle
			}
			if isASCIIAlnum(term) && e.titlePinyin != "" {
				if e.titlePinyin == term {
					termScore += 3.5 * weightTitle
				} else if strings.HasPrefix(e.titlePinyin, term) {
					termScore += 2.8 * weightTitle
				} else if len(term) >= 2 && strings.Contains(e.titlePinyin, term) {
					termScore += 1.8 * weightTitle
				}
			}
			for _, tg := range e.tagsLower {
				if s := scoreTermInText(term, tg, nil); s > 0 {
					termScore += s * weightTags
					break
				}
			}
			if hs := scoreTermInText(term, e.hostLower, nil); hs > 0 {
				termScore += hs * weightHost
			}
			for fi, fl := range e.foldersLower {
				if fs := scoreTermInText(term, fl, nil); fs > 0 {
					termScore += fs * weightFolder
					break
				}
				if isASCIIAlnum(term) && len(term) >= 2 && strings.Contains(e.foldersPinyin[fi], term) {
					termScore += 1.5 * weightFolder
					break
				}
			}
			if us := scoreTermInText(term, e.urlPathLower, nil); us > 0 {
				termScore += us * weightURLNote
			}
			if e.noteLower != "" {
				if ns := scoreTermInText(term, e.noteLower, nil); ns > 0 {
					termScore += ns * weightURLNote
				}
			}

			if termScore <= 0 {
				allMatched = false
				break
			}
			totalScore += termScore
		}
		if !allMatched {
			continue
		}

		// 3. Boosts
		if e.item.Starred {
			totalScore *= 1.3
		}
		if e.item.DateLastUsed > 0 && nowMs-e.item.DateLastUsed <= thirtyDaysMs {
			totalScore *= 1.2
		}
		if len(e.item.Occurrences) > 1 {
			totalScore += math.Log2(float64(len(e.item.Occurrences)))
		}

		hits = append(hits, SearchHit{
			Item:        e.item,
			Score:       totalScore,
			TitleRanges: findHighlightRanges(e.titleLower, q.Terms),
			URLRanges:   findHighlightRanges(e.urlLower, q.Terms),
		})
	}

	if len(q.Terms) > 0 {
		sort.Slice(hits, func(i, j int) bool {
			if hits[i].Score != hits[j].Score {
				return hits[i].Score > hits[j].Score
			}
			return hits[i].Item.DateAdded > hits[j].Item.DateAdded
		})
	} else {
		sort.Slice(hits, func(i, j int) bool {
			return hits[i].Item.DateAdded > hits[j].Item.DateAdded
		})
	}

	if opts.Limit > 0 && len(hits) > opts.Limit {
		hits = hits[:opts.Limit]
	}
	return hits
}

func isASCIIAlnum(s string) bool {
	if s == "" {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		if !((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')) {
			return false
		}
	}
	return true
}
