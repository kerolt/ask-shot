package shell

import (
	"github.com/kerolt/ask-shot/internal/capture"
)

// screenPermission reports the current screen-recording state. capture logs
// perm.state when it changes, so polling from the UI does not spam the log.
func (a *App) screenPermission() string {
	if a.capture == nil {
		return capture.PermissionUnknown
	}
	return a.capture.Permission()
}

// requestScreenPermission triggers the system authorization prompt. It is used
// by the "检查截屏" action; global shortcuts never prompt.
func (a *App) requestScreenPermission() string {
	if a.capture == nil {
		return capture.PermissionUnknown
	}
	return a.capture.RequestPermission()
}

// openScreenPermission records the guidance path and opens the platform's
// screen-recording settings page.
func (a *App) openScreenPermission() error {
	if a.logger != nil {
		a.logger.Warn("perm", "perm.denied_hint", "提示用户打开屏幕录制设置", map[string]any{
			"platform": platformLabel(),
		})
	}
	return openScreenPermissionSettings()
}
