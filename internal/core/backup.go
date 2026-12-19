package core

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
)

var ErrBackupParse = errors.New("E_BACKUP_PARSE")

type BackupPayload struct {
	SchemaVersion int           `json:"schemaVersion"`
	ExportedAt    int64         `json:"exportedAt"`
	Sources       []Source      `json:"sources,omitempty"`
	UserData      UserData      `json:"userData"`
	Rules         []AutoTagRule `json:"rules,omitempty"`
}

func ExportBackupJSON(sources []Source, userData UserData, rules []AutoTagRule) ([]byte, error) {
	if userData == nil {
		userData = UserData{}
	}
	payload := BackupPayload{
		SchemaVersion: 1,
		ExportedAt:    time.Now().UnixMilli(),
		Sources:       sources,
		UserData:      userData,
		Rules:         rules,
	}
	return json.MarshalIndent(payload, "", "  ")
}

func ParseBackupJSON(data []byte) (BackupPayload, error) {
	var p BackupPayload
	if err := json.Unmarshal(data, &p); err != nil {
		return BackupPayload{}, fmt.Errorf("%w: %v", ErrBackupParse, err)
	}
	if p.SchemaVersion != 1 || p.UserData == nil {
		return BackupPayload{}, fmt.Errorf("%w: unsupported schemaVersion or missing userData", ErrBackupParse)
	}
	return p, nil
}

// MergeUserData losslessly merges incoming user metadata into existing local UserData.
func MergeUserData(existing, incoming UserData) UserData {
	out := make(UserData, len(existing)+len(incoming))
	for k, v := range existing {
		out[k] = v
	}
	for id, inc := range incoming {
		cur, ok := out[id]
		if !ok {
			out[id] = inc
			continue
		}
		merged := cur
		for _, tg := range inc.Tags {
			merged.Tags = appendUnique(merged.Tags, tg)
		}
		if strings.TrimSpace(inc.Note) != "" {
			merged.Note = inc.Note
		}
		if strings.TrimSpace(inc.Title) != "" {
			merged.Title = inc.Title
		}
		if inc.Starred != nil && *inc.Starred {
			t := true
			merged.Starred = &t
		}
		if inc.Hidden {
			merged.Hidden = true
		}
		out[id] = merged
	}
	return out
}
