package core

import "strings"

// tokenizeQuery splits input by whitespace while keeping quoted phrases together.
func tokenizeQuery(input string) []string {
	var tokens []string
	var cur strings.Builder
	inQuote := false

	for _, r := range input {
		switch {
		case r == '"':
			inQuote = !inQuote
		case !inQuote && (r == ' ' || r == '\t' || r == '\n'):
			if cur.Len() > 0 {
				tokens = append(tokens, cur.String())
				cur.Reset()
			}
		default:
			cur.WriteRune(r)
		}
	}
	if cur.Len() > 0 {
		tokens = append(tokens, cur.String())
	}
	return tokens
}

// ParseQuery parses bookmark search syntax:
// site:, tag:, in:, folder:, is:starred|dup|dead, -exclude, "quoted phrase".
func ParseQuery(input string) ParsedQuery {
	q := ParsedQuery{Raw: input}
	for _, rawTok := range tokenizeQuery(strings.TrimSpace(input)) {
		if rawTok == "" {
			continue
		}
		neg := false
		tok := rawTok
		if strings.HasPrefix(tok, "-") && len(tok) > 1 {
			neg = true
			tok = tok[1:]
		}

		lower := strings.ToLower(tok)
		if idx := strings.IndexByte(lower, ':'); idx > 0 && idx < len(tok)-1 {
			prefix := lower[:idx]
			val := strings.TrimSpace(tok[idx+1:])
			valLower := strings.ToLower(val)

			switch prefix {
			case "site":
				site := strings.TrimPrefix(valLower, "www.")
				if site != "" {
					if neg {
						q.ExcludeSites = append(q.ExcludeSites, site)
					} else {
						q.Sites = append(q.Sites, site)
					}
					continue
				}
			case "tag":
				tag := strings.TrimPrefix(valLower, "#")
				if tag != "" {
					if neg {
						q.ExcludeTags = append(q.ExcludeTags, tag)
					} else {
						q.Tags = append(q.Tags, tag)
					}
					continue
				}
			case "in":
				if valLower != "" && !neg {
					q.Sources = append(q.Sources, valLower)
					continue
				}
			case "folder":
				if valLower != "" && !neg {
					q.Folders = append(q.Folders, valLower)
					continue
				}
			case "is":
				if !neg && (valLower == "starred" || valLower == "dup" || valLower == "dead") {
					q.Flags = append(q.Flags, IsFlag(valLower))
					continue
				}
			}
		}

		if neg {
			q.Excludes = append(q.Excludes, lower)
		} else {
			q.Terms = append(q.Terms, lower)
		}
	}
	return q
}
