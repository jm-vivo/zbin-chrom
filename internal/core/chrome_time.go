package core

import (
	"strconv"
	"strings"
)

// ChromeEpochOffsetUs is microseconds between 1601-01-01 and 1970-01-01.
const ChromeEpochOffsetUs int64 = 11644473600000000

// ChromeTimeToMs converts a Chromium microsecond timestamp string to Unix milliseconds.
func ChromeTimeToMs(raw string) int64 {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || trimmed == "0" {
		return 0
	}
	us, err := strconv.ParseInt(trimmed, 10, 64)
	if err != nil || us <= ChromeEpochOffsetUs {
		return 0
	}
	return (us - ChromeEpochOffsetUs) / 1000
}

// MsToChromeTime converts Unix milliseconds to a Chromium microsecond timestamp string.
func MsToChromeTime(ms int64) string {
	if ms <= 0 {
		return "0"
	}
	return strconv.FormatInt(ms*1000+ChromeEpochOffsetUs, 10)
}
