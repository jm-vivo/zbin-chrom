package core

import (
	"strings"
)

type BrowserChannel struct {
	ChannelID string
	Label     string
	MacOS     string
	Windows   string
	Linux     string
}

type BrowserMeta struct {
	Kind          BrowserKind
	Label         string
	ShortLabel    string
	MacAppName    string
	MacOS         string
	Windows       string
	Linux         string
	ExtraChannels []BrowserChannel
}

var Browsers = []BrowserMeta{
	{
		Kind:       BrowserChrome,
		Label:      "Google Chrome",
		ShortLabel: "Chrome",
		MacAppName: "Google Chrome",
		MacOS:      "Library/Application Support/Google/Chrome",
		Windows:    "AppData/Local/Google/Chrome/User Data",
		Linux:      ".config/google-chrome",
		ExtraChannels: []BrowserChannel{
			{
				ChannelID: "beta",
				Label:     "Chrome Beta",
				MacOS:     "Library/Application Support/Google/Chrome Beta",
				Windows:   "AppData/Local/Google/Chrome Beta/User Data",
				Linux:     ".config/google-chrome-beta",
			},
			{
				ChannelID: "canary",
				Label:     "Chrome Canary",
				MacOS:     "Library/Application Support/Google/Chrome Canary",
				Windows:   "AppData/Local/Google/Chrome SxS/User Data",
				Linux:     ".config/google-chrome-unstable",
			},
		},
	},
	{
		Kind:       BrowserEdge,
		Label:      "Microsoft Edge",
		ShortLabel: "Edge",
		MacAppName: "Microsoft Edge",
		MacOS:      "Library/Application Support/Microsoft Edge",
		Windows:    "AppData/Local/Microsoft/Edge/User Data",
		Linux:      ".config/microsoft-edge",
	},
	{
		Kind:       BrowserBrave,
		Label:      "Brave Browser",
		ShortLabel: "Brave",
		MacAppName: "Brave Browser",
		MacOS:      "Library/Application Support/BraveSoftware/Brave-Browser",
		Windows:    "AppData/Local/BraveSoftware/Brave-Browser/User Data",
		Linux:      ".config/BraveSoftware/Brave-Browser",
	},
	{
		Kind:       BrowserArc,
		Label:      "Arc",
		ShortLabel: "Arc",
		MacAppName: "Arc",
		MacOS:      "Library/Application Support/Arc/User Data",
	},
	{
		Kind:       BrowserVivaldi,
		Label:      "Vivaldi",
		ShortLabel: "Vivaldi",
		MacAppName: "Vivaldi",
		MacOS:      "Library/Application Support/Vivaldi",
		Windows:    "AppData/Local/Vivaldi/User Data",
		Linux:      ".config/vivaldi",
	},
	{
		Kind:       BrowserChromium,
		Label:      "Chromium",
		ShortLabel: "Chromium",
		MacAppName: "Chromium",
		MacOS:      "Library/Application Support/Chromium",
		Windows:    "AppData/Local/Chromium/User Data",
		Linux:      ".config/chromium",
	},
}

func GetBrowserMeta(kind BrowserKind) BrowserMeta {
	for _, b := range Browsers {
		if b.Kind == kind {
			return b
		}
	}
	return Browsers[0]
}

func IsValidBrowserKind(s string) (BrowserKind, bool) {
	k := BrowserKind(strings.ToLower(strings.TrimSpace(s)))
	for _, b := range Browsers {
		if b.Kind == k {
			return k, true
		}
	}
	return BrowserChrome, false
}

func NormalizePlatform(platform string) string {
	switch strings.ToLower(platform) {
	case "darwin", "macos":
		return "macos"
	case "windows", "win32":
		return "windows"
	case "linux":
		return "linux"
	default:
		return ""
	}
}

func joinHomePath(osName, home, rel string) string {
	cleanHome := strings.TrimRight(home, `/\`)
	if osName == "windows" {
		return cleanHome + `\` + strings.ReplaceAll(rel, "/", `\`)
	}
	return cleanHome + "/" + rel
}

func (b BrowserMeta) relDir(osName string) string {
	switch osName {
	case "macos":
		return b.MacOS
	case "windows":
		return b.Windows
	case "linux":
		return b.Linux
	default:
		return ""
	}
}

func (c BrowserChannel) relDir(osName string) string {
	switch osName {
	case "macos":
		return c.MacOS
	case "windows":
		return c.Windows
	case "linux":
		return c.Linux
	default:
		return ""
	}
}

func UserDataDir(kind BrowserKind, platform, home string) string {
	osName := NormalizePlatform(platform)
	if osName == "" {
		return ""
	}
	rel := GetBrowserMeta(kind).relDir(osName)
	if rel == "" {
		return ""
	}
	return joinHomePath(osName, home, rel)
}

type BrowserDataRoot struct {
	Kind         BrowserKind
	ChannelID    string
	ChannelLabel string
	Dir          string
}

func AllBrowserDataRoots(platform, home string) []BrowserDataRoot {
	osName := NormalizePlatform(platform)
	if osName == "" {
		return nil
	}
	var roots []BrowserDataRoot
	for _, b := range Browsers {
		if rel := b.relDir(osName); rel != "" {
			roots = append(roots, BrowserDataRoot{
				Kind: b.Kind,
				Dir:  joinHomePath(osName, home, rel),
			})
		}
		for _, ch := range b.ExtraChannels {
			if rel := ch.relDir(osName); rel != "" {
				roots = append(roots, BrowserDataRoot{
					Kind:         b.Kind,
					ChannelID:    ch.ChannelID,
					ChannelLabel: ch.Label,
					Dir:          joinHomePath(osName, home, rel),
				})
			}
		}
	}
	return roots
}
