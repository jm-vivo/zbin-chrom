package core

import "strings"

type AutoTagRuleMatch struct {
	Host          string      `json:"host,omitempty"`
	PathIncludes  string      `json:"pathIncludes,omitempty"`
	TitleIncludes string      `json:"titleIncludes,omitempty"`
	SourceBrowser BrowserKind `json:"sourceBrowser,omitempty"`
}

type AutoTagRule struct {
	ID      string           `json:"id"`
	Name    string           `json:"name"`
	Enabled bool             `json:"enabled"`
	Match   AutoTagRuleMatch `json:"match"`
	AddTags []string         `json:"addTags"`
}

var DefaultAutoTagRules = []AutoTagRule{
	{ID: "rule-github", Name: "GitHub → dev", Enabled: true, Match: AutoTagRuleMatch{Host: "github.com"}, AddTags: []string{"dev"}},
	{ID: "rule-gitlab", Name: "GitLab → dev", Enabled: true, Match: AutoTagRuleMatch{Host: "gitlab.com"}, AddTags: []string{"dev"}},
	{ID: "rule-so", Name: "Stack Overflow → dev", Enabled: true, Match: AutoTagRuleMatch{Host: "stackoverflow.com"}, AddTags: []string{"dev"}},
	{ID: "rule-juejin", Name: "掘金 → dev", Enabled: true, Match: AutoTagRuleMatch{Host: "juejin.cn"}, AddTags: []string{"dev"}},
	{ID: "rule-mdn", Name: "MDN → docs", Enabled: true, Match: AutoTagRuleMatch{Host: "developer.mozilla.org"}, AddTags: []string{"docs"}},
	{ID: "rule-nsh", Name: "Native Shell / MyGo → docs", Enabled: true, Match: AutoTagRuleMatch{Host: "mygo.run"}, AddTags: []string{"docs", "dev"}},
	{ID: "rule-rtd", Name: "Read the Docs → docs", Enabled: true, Match: AutoTagRuleMatch{Host: "readthedocs.io"}, AddTags: []string{"docs"}},
	{ID: "rule-figma", Name: "Figma → design", Enabled: true, Match: AutoTagRuleMatch{Host: "figma.com"}, AddTags: []string{"design"}},
	{ID: "rule-dribbble", Name: "Dribbble → design", Enabled: true, Match: AutoTagRuleMatch{Host: "dribbble.com"}, AddTags: []string{"design"}},
	{ID: "rule-anthropic", Name: "Anthropic → ai", Enabled: true, Match: AutoTagRuleMatch{Host: "anthropic.com"}, AddTags: []string{"ai"}},
	{ID: "rule-openai", Name: "OpenAI → ai", Enabled: true, Match: AutoTagRuleMatch{Host: "openai.com"}, AddTags: []string{"ai"}},
	{ID: "rule-hf", Name: "Hugging Face → ai", Enabled: true, Match: AutoTagRuleMatch{Host: "huggingface.co"}, AddTags: []string{"ai"}},
	{ID: "rule-weread", Name: "微信读书 → 读书", Enabled: true, Match: AutoTagRuleMatch{Host: "weread.qq.com"}, AddTags: []string{"读书"}},
	{ID: "rule-douban", Name: "豆瓣 → 读书", Enabled: true, Match: AutoTagRuleMatch{Host: "douban.com"}, AddTags: []string{"读书"}},
	{ID: "rule-feishu", Name: "飞书 → 办公", Enabled: true, Match: AutoTagRuleMatch{Host: "feishu.cn"}, AddTags: []string{"办公"}},
	{ID: "rule-notion", Name: "Notion → 办公", Enabled: true, Match: AutoTagRuleMatch{Host: "notion.so"}, AddTags: []string{"办公"}},
}

type ApplyRulesResult struct {
	UserData    UserData
	TaggedCount int
	TagsAdded   int
}

// ApplyRulesToLibrary evaluates rules non-destructively over items and returns updated UserData.
func ApplyRulesToLibrary(items []LibraryItem, rules []AutoTagRule, current UserData, sources []Source) ApplyRulesResult {
	srcMap := map[string]Source{}
	for _, s := range sources {
		srcMap[s.ID] = s
	}

	next := make(UserData, len(current))
	for k, v := range current {
		next[k] = v
	}

	taggedCount := 0
	tagsAdded := 0

	for _, item := range items {
		existing := map[string]bool{}
		for _, tg := range item.Tags {
			existing[strings.ToLower(tg)] = true
		}
		meta := next[item.ID]
		for _, tg := range meta.Tags {
			existing[strings.ToLower(tg)] = true
		}

		var toAdd []string
		for _, rule := range rules {
			if !rule.Enabled {
				continue
			}
			if rule.Match.Host != "" && !matchesSite(strings.ToLower(item.Host), strings.ToLower(rule.Match.Host)) {
				continue
			}
			if rule.Match.PathIncludes != "" && !strings.Contains(strings.ToLower(item.URL), strings.ToLower(rule.Match.PathIncludes)) {
				continue
			}
			if rule.Match.TitleIncludes != "" && !strings.Contains(strings.ToLower(item.Title), strings.ToLower(rule.Match.TitleIncludes)) {
				continue
			}
			if rule.Match.SourceBrowser != "" {
				matchedBrowser := false
				for _, occ := range item.Occurrences {
					if src, ok := srcMap[occ.SourceID]; ok && src.Browser == rule.Match.SourceBrowser {
						matchedBrowser = true
						break
					}
				}
				if !matchedBrowser {
					continue
				}
			}
			for _, tg := range rule.AddTags {
				low := strings.ToLower(tg)
				if !existing[low] {
					existing[low] = true
					toAdd = append(toAdd, tg)
				}
			}
		}

		if len(toAdd) > 0 {
			meta.Tags = append(append([]string{}, meta.Tags...), toAdd...)
			next[item.ID] = meta
			taggedCount++
			tagsAdded += len(toAdd)
		}
	}

	return ApplyRulesResult{
		UserData:    next,
		TaggedCount: taggedCount,
		TagsAdded:   tagsAdded,
	}
}
