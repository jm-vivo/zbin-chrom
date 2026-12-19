package core

import (
	"net/url"
	"sort"
	"strings"
)

func DefaultNormalizeOptions() NormalizeOptions {
	return NormalizeOptions{
		StripWww:            true,
		StripDefaultPort:    true,
		StripTrailingSlash:  true,
		StripFragment:       true,
		StripTrackingParams: true,
		SortQueryParams:     true,
		TrackingParams: []string{
			"utm_",
			"fbclid",
			"gclid",
			"dclid",
			"msclkid",
			"spm",
			"from",
			"ref",
			"ref_src",
			"source",
			"yclid",
			"mc_cid",
			"mc_eid",
		},
	}
}

func isTrackingParam(key string, rules []string) bool {
	lower := strings.ToLower(key)
	for _, r := range rules {
		if strings.HasSuffix(r, "_") {
			if strings.HasPrefix(lower, r) {
				return true
			}
		} else if lower == r {
			return true
		}
	}
	return false
}

// NormalizeURL canonicalizes http(s) URLs according to NormalizeOptions.
// Non-http(s) URLs (chrome://, javascript:, file://) are returned trimmed as-is.
func NormalizeURL(raw string, opts NormalizeOptions) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	u, err := url.Parse(trimmed)
	if err != nil {
		return trimmed
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != "http" && scheme != "https" {
		return trimmed
	}
	u.Scheme = scheme

	host := strings.ToLower(u.Hostname())
	if opts.StripWww && strings.HasPrefix(host, "www.") && len(host) > 4 {
		host = host[4:]
	}

	port := u.Port()
	if opts.StripDefaultPort && ((scheme == "http" && port == "80") || (scheme == "https" && port == "443")) {
		port = ""
	}
	if port != "" {
		u.Host = host + ":" + port
	} else {
		u.Host = host
	}

	if opts.StripFragment {
		u.Fragment = ""
		u.RawFragment = ""
	}

	// Query handling
	if u.RawQuery != "" && (opts.StripTrackingParams || opts.SortQueryParams) {
		q, qErr := url.ParseQuery(u.RawQuery)
		if qErr == nil {
			if opts.StripTrackingParams {
				for k := range q {
					if isTrackingParam(k, opts.TrackingParams) {
						delete(q, k)
					}
				}
			}
			if len(q) == 0 {
				u.RawQuery = ""
			} else if opts.SortQueryParams {
				keys := make([]string, 0, len(q))
				for k := range q {
					keys = append(keys, k)
				}
				sort.Strings(keys)
				var parts []string
				for _, k := range keys {
					vals := append([]string{}, q[k]...)
					sort.Strings(vals)
					for _, v := range vals {
						parts = append(parts, url.QueryEscape(k)+"="+url.QueryEscape(v))
					}
				}
				u.RawQuery = strings.Join(parts, "&")
			} else {
				u.RawQuery = q.Encode()
			}
		}
	}

	if opts.StripTrailingSlash {
		if u.Path == "/" {
			u.Path = ""
		} else {
			u.Path = strings.TrimRight(u.Path, "/")
		}
	}

	return u.String()
}

// HostOf extracts lowercase hostname without leading "www.".
func HostOf(raw string) string {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return ""
	}
	h := strings.ToLower(u.Hostname())
	if strings.HasPrefix(h, "www.") && len(h) > 4 {
		return h[4:]
	}
	return h
}
