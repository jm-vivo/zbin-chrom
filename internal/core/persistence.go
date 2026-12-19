package core

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

const libraryFileName = "library.json"

func writeAtomic(path string, data []byte) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".tmp_*")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	defer func() {
		if _, err := os.Stat(tmpName); err == nil {
			_ = os.Remove(tmpName)
		}
	}()
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmpName, path)
}

func LoadUserData(dataDir string) UserData {
	if strings.TrimSpace(dataDir) == "" {
		return UserData{}
	}
	data, err := os.ReadFile(filepath.Join(dataDir, libraryFileName))
	if err != nil {
		return UserData{}
	}
	var ud UserData
	if err := json.Unmarshal(data, &ud); err != nil || ud == nil {
		return UserData{}
	}
	return ud
}

func SaveUserData(dataDir string, data UserData) error {
	if strings.TrimSpace(dataDir) == "" {
		return nil
	}
	raw, err := json.MarshalIndent(data, "", "  ")
	if err != nil {
		return err
	}
	return writeAtomic(filepath.Join(dataDir, libraryFileName), raw)
}

func WriteExportFile(dataDir, htmlContent string, now time.Time) (string, error) {
	if strings.TrimSpace(dataDir) == "" {
		return "", os.ErrInvalid
	}
	name := "bookmarks-" + now.Format("2006-01-02") + ".html"
	out := filepath.Join(dataDir, "exports", name)
	if err := writeAtomic(out, []byte(htmlContent)); err != nil {
		return "", err
	}
	return out, nil
}

func WriteBackupFile(dataDir string, jsonBytes []byte, now time.Time) (string, error) {
	if strings.TrimSpace(dataDir) == "" {
		return "", os.ErrInvalid
	}
	name := "backup-" + now.Format("2006-01-02") + ".json"
	out := filepath.Join(dataDir, "exports", name)
	if err := writeAtomic(out, jsonBytes); err != nil {
		return "", err
	}
	return out, nil
}

type persistedImportedFile struct {
	SchemaVersion int           `json:"schemaVersion"`
	Source        Source        `json:"source"`
	Bookmarks     []RawBookmark `json:"bookmarks"`
}

func SaveImportedSource(dataDir string, src Source, bookmarks []RawBookmark) (string, error) {
	if strings.TrimSpace(dataDir) == "" {
		return "", nil
	}
	src.Origin = OriginImported
	payload := persistedImportedFile{
		SchemaVersion: 1,
		Source:        src,
		Bookmarks:     bookmarks,
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return "", err
	}
	out := filepath.Join(dataDir, "imported", FNV1aHex(src.ID)+".json")
	if err := writeAtomic(out, raw); err != nil {
		return "", err
	}
	return out, nil
}

func LoadImportedSources(dataDir string) ([]Source, []RawBookmark) {
	if strings.TrimSpace(dataDir) == "" {
		return nil, nil
	}
	dir := filepath.Join(dataDir, "imported")
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, nil
	}
	var names []string
	for _, e := range entries {
		if !e.IsDir() && strings.HasSuffix(e.Name(), ".json") {
			names = append(names, e.Name())
		}
	}
	sort.Strings(names)

	var sources []Source
	var rawBookmarks []RawBookmark
	for _, name := range names {
		data, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil {
			continue
		}
		var p persistedImportedFile
		if err := json.Unmarshal(data, &p); err != nil || p.Source.ID == "" {
			continue
		}
		p.Source.Origin = OriginImported
		sources = append(sources, p.Source)
		rawBookmarks = append(rawBookmarks, p.Bookmarks...)
	}
	return sources, rawBookmarks
}

func RemoveImportedSource(dataDir, sourceID string) error {
	if strings.TrimSpace(dataDir) == "" {
		return nil
	}
	path := filepath.Join(dataDir, "imported", FNV1aHex(sourceID)+".json")
	if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
		return err
	}
	return nil
}
