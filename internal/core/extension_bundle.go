package core

import (
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

const extensionReadmeText = `书签中枢 · 多账号一键同步插件（3 步极简安装）
==============================================

1. 在 Chrome（或 Edge / Brave / Arc）地址栏输入并打开：
   chrome://extensions
   （Edge 请打开 edge://extensions）

2. 打开页面右上角的「开发者模式」开关。

3. 把这个 chrome-extension 文件夹直接拖进浏览器窗口，即安装完成！

4. 之后在每个登录了不同 Google 账号的 Chrome 窗口，点右上角蓝色「✦」图标，
   点一下「一键注入当前账号书签」，所有账号书签自动汇总到「书签中枢」并实时联网同步。
`

// MaterializeExtensionBundle writes the embedded MV3 Chrome extension plus a Chinese quick-start guide
// into `<dataDir>/chrome-extension/` so standalone `.app` bundles work out of the box.
func MaterializeExtensionBundle(dataDir string, extFS fs.FS) (string, error) {
	if strings.TrimSpace(dataDir) == "" {
		return "", os.ErrInvalid
	}
	targetDir := filepath.Join(dataDir, "chrome-extension")
	if err := os.MkdirAll(targetDir, 0o755); err != nil {
		return "", err
	}

	entries, err := fs.ReadDir(extFS, "extension")
	if err != nil {
		return "", err
	}
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		data, err := fs.ReadFile(extFS, "extension/"+e.Name())
		if err != nil {
			return "", err
		}
		if err := writeAtomic(filepath.Join(targetDir, e.Name()), data); err != nil {
			return "", err
		}
	}
	if err := writeAtomic(filepath.Join(targetDir, "使用说明.txt"), []byte(extensionReadmeText)); err != nil {
		return "", err
	}
	return targetDir, nil
}
