package core

import (
	"os/exec"
	"runtime"
)

type LaunchSpec struct {
	Command string
	Args    []string
}

// LaunchCommand builds the OS command to open a URL in a specific browser/profile on macOS.
// For extension-synced or imported sources (whose ProfileDir is an email/label rather than a Chrome dir),
// it opens the target browser app directly without `--profile-directory` so Chrome does not create an empty profile.
func LaunchCommand(source Source, rawURL, platform string) *LaunchSpec {
	if platform == "" {
		platform = runtime.GOOS
	}
	if NormalizePlatform(platform) != "macos" {
		return nil
	}
	meta := GetBrowserMeta(source.Browser)
	if source.Origin == OriginExtension || source.Origin == OriginImported {
		return &LaunchSpec{
			Command: "open",
			Args:    []string{"-a", meta.MacAppName, rawURL},
		}
	}
	return &LaunchSpec{
		Command: "open",
		Args:    []string{"-na", meta.MacAppName, "--args", "--profile-directory=" + source.ProfileDir, rawURL},
	}
}

// OpenInSource runs the browser profile launch command, returning true on success.
func OpenInSource(source *Source, rawURL string) bool {
	if source == nil {
		return false
	}
	spec := LaunchCommand(*source, rawURL, runtime.GOOS)
	if spec == nil {
		return false
	}
	cmd := exec.Command(spec.Command, spec.Args...)
	return cmd.Run() == nil
}
