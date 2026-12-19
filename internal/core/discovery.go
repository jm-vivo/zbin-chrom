package core

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"syscall"
)

type FSLike interface {
	Exists(path string) (bool, error)
	ReadFile(path string) ([]byte, error)
	ReadDirNames(path string) ([]string, error)
	ModTimeMs(path string) (int64, error)
}

type osFS struct{}

func (osFS) Exists(path string) (bool, error) {
	_, err := os.Stat(path)
	if err == nil {
		return true, nil
	}
	if errors.Is(err, fs.ErrNotExist) {
		return false, nil
	}
	return false, err
}

func (osFS) ReadFile(path string) ([]byte, error) {
	return os.ReadFile(path)
}

func (osFS) ReadDirNames(path string) ([]string, error) {
	entries, err := os.ReadDir(path)
	if err != nil {
		return nil, err
	}
	names := make([]string, 0, len(entries))
	for _, e := range entries {
		names = append(names, e.Name())
	}
	return names, nil
}

func (osFS) ModTimeMs(path string) (int64, error) {
	info, err := os.Stat(path)
	if err != nil {
		return 0, err
	}
	return info.ModTime().UnixMilli(), nil
}

type DiscoverOptions struct {
	Platform string
	HomeDir  string
	FS       FSLike
}

type DiscoverResult struct {
	Sources []Source
	Errors  []DiscoveryError
}

var (
	profileDirRe = regexp.MustCompile(`^(Profile|Person) \d+$`)
	skipDirNames = map[string]bool{
		"Crashpad":              true,
		"GrShaderCache":         true,
		"GraphiteDawnCache":     true,
		"ShaderCache":           true,
		"Subresource Filter":    true,
		"WidevineCdm":           true,
		"Safe Browsing":         true,
		"CertificateRevocation": true,
		"Crowd Deny":            true,
		"System Profile":        true,
		"Guest Profile":         true,
		"Snapshots":             true,
	}
)

func isCandidateProfileDir(name string) bool {
	if name == "" || strings.HasPrefix(name, ".") || skipDirNames[name] {
		return false
	}
	return name == "Default" || profileDirRe.MatchString(name)
}

func errorCode(err error) string {
	if err == nil {
		return ""
	}
	if errors.Is(err, syscall.EPERM) {
		return "EPERM"
	}
	if errors.Is(err, syscall.EACCES) || errors.Is(err, fs.ErrPermission) {
		return "EACCES"
	}
	if errors.Is(err, fs.ErrNotExist) {
		return "ENOENT"
	}
	return "UNKNOWN"
}

func isPermissionErr(err error) bool {
	code := errorCode(err)
	return code == "EPERM" || code == "EACCES"
}

// DiscoverSources scans installed Chromium browsers (stable + Beta/Canary), reads Local State +
// directory entries + `<Profile>/Preferences` Google emails, and captures EPERM gracefully.
func DiscoverSources(opts DiscoverOptions) DiscoverResult {
	fsImpl := opts.FS
	if fsImpl == nil {
		fsImpl = osFS{}
	}
	platform := opts.Platform
	if platform == "" {
		platform = runtime.GOOS
	}
	homeDir := opts.HomeDir
	if homeDir == "" {
		var err error
		homeDir, err = os.UserHomeDir()
		if err != nil {
			return DiscoverResult{
				Errors: []DiscoveryError{{
					Browser: BrowserChrome,
					Path:    "~",
					Code:    errorCode(err),
					Message: err.Error(),
				}},
			}
		}
	}

	var res DiscoverResult
	roots := AllBrowserDataRoots(platform, homeDir)

	for _, root := range roots {
		exists, err := fsImpl.Exists(root.Dir)
		if err != nil {
			if isPermissionErr(err) {
				res.Errors = append(res.Errors, DiscoveryError{
					Browser: root.Kind,
					Path:    root.Dir,
					Code:    errorCode(err),
					Message: err.Error(),
				})
			}
			continue
		}
		if !exists {
			continue
		}

		profileMap := map[string]ProfileMeta{}
		localStatePath := filepath.Join(root.Dir, "Local State")
		if lsExists, lsErr := fsImpl.Exists(localStatePath); lsErr != nil {
			if isPermissionErr(lsErr) {
				res.Errors = append(res.Errors, DiscoveryError{
					Browser: root.Kind,
					Path:    localStatePath,
					Code:    errorCode(lsErr),
					Message: lsErr.Error(),
				})
				continue
			}
		} else if lsExists {
			if data, readErr := fsImpl.ReadFile(localStatePath); readErr != nil {
				if isPermissionErr(readErr) {
					res.Errors = append(res.Errors, DiscoveryError{
						Browser: root.Kind,
						Path:    localStatePath,
						Code:    errorCode(readErr),
						Message: readErr.Error(),
					})
					continue
				}
			} else {
				for _, meta := range ParseLocalState(data) {
					profileMap[meta.ProfileDir] = meta
				}
			}
		}

		if entries, dirErr := fsImpl.ReadDirNames(root.Dir); dirErr != nil {
			if isPermissionErr(dirErr) && len(profileMap) == 0 {
				res.Errors = append(res.Errors, DiscoveryError{
					Browser: root.Kind,
					Path:    root.Dir,
					Code:    errorCode(dirErr),
					Message: dirErr.Error(),
				})
				continue
			}
		} else {
			for _, name := range entries {
				if !isCandidateProfileDir(name) {
					continue
				}
				if _, ok := profileMap[name]; !ok {
					display := name
					if name == "Default" {
						display = "默认"
					}
					profileMap[name] = ProfileMeta{ProfileDir: name, Name: display}
				}
			}
		}

		profiles := make([]ProfileMeta, 0, len(profileMap))
		for _, p := range profileMap {
			profiles = append(profiles, p)
		}
		sort.Slice(profiles, func(i, j int) bool {
			if profiles[i].ProfileDir == "Default" {
				return true
			}
			if profiles[j].ProfileDir == "Default" {
				return false
			}
			return profiles[i].ProfileDir < profiles[j].ProfileDir
		})

		for _, prof := range profiles {
			bmPath := filepath.Join(root.Dir, prof.ProfileDir, "Bookmarks")
			bmExists, bmErr := fsImpl.Exists(bmPath)
			if bmErr != nil {
				if isPermissionErr(bmErr) {
					res.Errors = append(res.Errors, DiscoveryError{
						Browser: root.Kind,
						Path:    bmPath,
						Code:    errorCode(bmErr),
						Message: bmErr.Error(),
					})
				}
				continue
			}
			if !bmExists {
				continue
			}
			mtime, statErr := fsImpl.ModTimeMs(bmPath)
			if statErr != nil && isPermissionErr(statErr) {
				res.Errors = append(res.Errors, DiscoveryError{
					Browser: root.Kind,
					Path:    bmPath,
					Code:    errorCode(statErr),
					Message: statErr.Error(),
				})
				continue
			}

			account := prof.Account
			gaiaName := prof.GaiaName
			displayName := prof.Name

			if account == "" {
				prefsPath := filepath.Join(root.Dir, prof.ProfileDir, "Preferences")
				if prefExists, _ := fsImpl.Exists(prefsPath); prefExists {
					if prefBytes, err := fsImpl.ReadFile(prefsPath); err == nil {
						pref := ParsePreferencesAccount(prefBytes)
						if pref.Account != "" {
							account = pref.Account
						}
						if gaiaName == "" && pref.GaiaName != "" {
							gaiaName = pref.GaiaName
						}
						if (displayName == "默认" || profileDirRe.MatchString(displayName)) && pref.ProfileName != "" {
							displayName = pref.ProfileName
						}
					}
				}
			}

			idPrefix := string(root.Kind)
			if root.ChannelID != "" {
				idPrefix = idPrefix + "-" + root.ChannelID
			}

			res.Sources = append(res.Sources, Source{
				ID:            idPrefix + ":" + prof.ProfileDir,
				Browser:       root.Kind,
				ProfileDir:    prof.ProfileDir,
				Name:          displayName,
				Account:       account,
				GaiaName:      gaiaName,
				Channel:       root.ChannelLabel,
				Origin:        OriginLocal,
				BookmarksPath: bmPath,
				Enabled:       true,
				MtimeMs:       mtime,
			})
		}
	}

	return res
}
