package core

import (
	"encoding/json"
	"sort"
	"strings"
)

type ProfileMeta struct {
	ProfileDir   string
	Name         string
	Account      string
	GaiaName     string
	HostedDomain string
}

type localStateFile struct {
	Profile struct {
		InfoCache map[string]struct {
			Name         string `json:"name"`
			ShortcutName string `json:"shortcut_name"`
			GaiaName     string `json:"gaia_name"`
			UserName     string `json:"user_name"`
			HostedDomain string `json:"hosted_domain"`
		} `json:"info_cache"`
	} `json:"profile"`
}

type preferencesFile struct {
	Profile struct {
		Name string `json:"name"`
	} `json:"profile"`
	AccountInfo []struct {
		Email        string `json:"email"`
		FullName     string `json:"full_name"`
		GivenName    string `json:"given_name"`
		HostedDomain string `json:"hosted_domain"`
	} `json:"account_info"`
}

// ParseLocalState parses Chromium's `Local State` JSON and returns profiles sorted with Default first.
func ParseLocalState(data []byte) []ProfileMeta {
	var parsed localStateFile
	if err := json.Unmarshal(data, &parsed); err != nil {
		return nil
	}
	if len(parsed.Profile.InfoCache) == 0 {
		return nil
	}
	out := make([]ProfileMeta, 0, len(parsed.Profile.InfoCache))
	for dir, info := range parsed.Profile.InfoCache {
		gaia := strings.TrimSpace(info.GaiaName)
		name := strings.TrimSpace(info.Name)
		if name == "" {
			name = strings.TrimSpace(info.ShortcutName)
		}
		if name == "" {
			name = gaia
		}
		if name == "" {
			if dir == "Default" {
				name = "默认"
			} else {
				name = dir
			}
		}
		out = append(out, ProfileMeta{
			ProfileDir:   dir,
			Name:         name,
			Account:      strings.TrimSpace(info.UserName),
			GaiaName:     gaia,
			HostedDomain: strings.TrimSpace(info.HostedDomain),
		})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].ProfileDir == "Default" {
			return true
		}
		if out[j].ProfileDir == "Default" {
			return false
		}
		return out[i].ProfileDir < out[j].ProfileDir
	})
	return out
}

type PreferencesAccount struct {
	Account     string
	GaiaName    string
	ProfileName string
}

// ParsePreferencesAccount extracts Google email and display name from `<Profile>/Preferences`.
func ParsePreferencesAccount(data []byte) PreferencesAccount {
	var parsed preferencesFile
	if err := json.Unmarshal(data, &parsed); err != nil {
		return PreferencesAccount{}
	}
	res := PreferencesAccount{
		ProfileName: strings.TrimSpace(parsed.Profile.Name),
	}
	if len(parsed.AccountInfo) > 0 {
		first := parsed.AccountInfo[0]
		res.Account = strings.TrimSpace(first.Email)
		res.GaiaName = strings.TrimSpace(first.FullName)
		if res.GaiaName == "" {
			res.GaiaName = strings.TrimSpace(first.GivenName)
		}
	}
	return res
}
