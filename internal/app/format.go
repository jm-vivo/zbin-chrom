package app

import (
	"fmt"
	"time"
)

func formatRelativeTime(ms int64) string {
	if ms <= 0 {
		return "未知时间"
	}
	diff := time.Now().UnixMilli() - ms
	if diff < 0 {
		diff = 0
	}
	sec := diff / 1000
	if sec < 60 {
		return "刚刚"
	}
	min := sec / 60
	if min < 60 {
		return fmt.Sprintf("%d 分钟前", min)
	}
	hr := min / 60
	if hr < 24 {
		return fmt.Sprintf("%d 小时前", hr)
	}
	day := hr / 24
	if day < 30 {
		return fmt.Sprintf("%d 天前", day)
	}
	mon := day / 30
	if mon < 12 {
		return fmt.Sprintf("%d 个月前", mon)
	}
	return fmt.Sprintf("%d 年前", mon/12)
}
