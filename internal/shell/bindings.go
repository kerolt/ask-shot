package shell

import (
	"context"
	"errors"
	"runtime"
	"strings"
	"time"

	"github.com/kerolt/ask-shot/internal/capture"
	"github.com/kerolt/ask-shot/internal/chat"
	"github.com/kerolt/ask-shot/internal/contracts"
	"github.com/kerolt/ask-shot/internal/gateway"
	"github.com/kerolt/ask-shot/internal/hotkeys"
	"github.com/kerolt/ask-shot/internal/obs"
)

// BusinessBridge is the stable desktop API. The generated Wails bindings map
// each method to one operation, and desktop components call them through the
// window.snap.* surface defined in desktop/src/bridge.ts.
type BusinessBridge struct {
	gateway *gateway.Server
	chat    *chat.Service
	hotkeys *hotkeys.Manager
	capture *capture.Capturer
	owner   *App
	logger  *obs.Logger
}

// NewBusinessBridge creates the stable business bridge. Diagnostics live in a
// separate bridge so a failing doctor export cannot block normal operation.
func NewBusinessBridge(server *gateway.Server, chatService *chat.Service, hotkeyManager *hotkeys.Manager, capturer *capture.Capturer, logger *obs.Logger) *BusinessBridge {
	return &BusinessBridge{
		gateway: server,
		chat:    chatService,
		hotkeys: hotkeyManager,
		capture: capturer,
		logger:  logger,
	}
}

// State returns the connection state including QR data and desktop metadata.
func (b *BusinessBridge) State() (contracts.StateResult, error) { return b.state(), nil }

// RefreshCode rotates the pairing credential without revoking devices.
func (b *BusinessBridge) RefreshCode() (contracts.StateResult, error) {
	b.gateway.RotatePairing()
	return b.state(), nil
}

// SelectNetwork switches the advertised LAN address.
func (b *BusinessBridge) SelectNetwork(address string) (contracts.StateResult, error) {
	if err := b.gateway.SelectNetwork(address); err != nil {
		return contracts.StateResult{}, err
	}
	return b.state(), nil
}

// Revoke removes a paired phone and closes its connections.
func (b *BusinessBridge) Revoke(id string) (contracts.StateResult, error) {
	if err := b.gateway.Revoke(id); err != nil {
		return contracts.StateResult{}, err
	}
	return b.state(), nil
}

// Pause toggles new phone requests without interrupting active answers.
func (b *BusinessBridge) Pause(value bool) (contracts.StateResult, error) {
	b.gateway.Pause(value)
	return b.state(), nil
}

// Permission opens the system screen-recording settings and records the hint
// path in perm.denied_hint.
func (b *BusinessBridge) Permission() error {
	if b.owner != nil {
		return b.owner.openScreenPermission()
	}
	return openScreenPermissionSettings()
}

// CopyText copies a bounded, non-empty string to the clipboard.
func (b *BusinessBridge) CopyText(text string) error {
	if len([]rune(text)) == 0 || len([]rune(text)) > 2048 {
		return errors.New("内容格式不正确")
	}
	return copyText(text)
}

// TestCapture requests permission when possible, captures one frame and
// reports the encoded size. Image bytes are not returned to the window.
func (b *BusinessBridge) TestCapture() (contracts.CaptureResult, error) {
	if b.capture == nil {
		return contracts.CaptureResult{}, capture.ErrUnsupported
	}
	ctx, cancel := context.WithTimeout(b.ownerContext(), 20*time.Second)
	defer cancel()
	return b.capture.Test(ctx)
}

// CopyAddress copies the current browser address shown in the left panel.
func (b *BusinessBridge) CopyAddress() error { return b.CopyText(b.gateway.State().BaseURL) }

// OpenPhonePreview opens the pairing URL in the system browser.
func (b *BusinessBridge) OpenPhonePreview() error { return openExternal(b.gateway.State().PairingURL) }

// Quit asks the application to terminate after cleanup.
func (b *BusinessBridge) Quit() error {
	if b.owner == nil {
		return nil
	}
	b.owner.Quit()
	return nil
}

// UpdateState returns the current self-update snapshot without touching the
// network.
func (b *BusinessBridge) UpdateState() (contracts.UpdateState, error) {
	if b.owner == nil {
		return contracts.UpdateState{}, errors.New("应用尚未启动")
	}
	return b.owner.updateState(), nil
}

// CheckUpdate asks the release source for a newer version.
func (b *BusinessBridge) CheckUpdate() (contracts.UpdateState, error) {
	if b.owner == nil {
		return contracts.UpdateState{}, errors.New("应用尚未启动")
	}
	return b.owner.checkUpdate(), nil
}

// InstallUpdate downloads, verifies and stages the pending release.
func (b *BusinessBridge) InstallUpdate() (contracts.UpdateState, error) {
	if b.owner == nil {
		return contracts.UpdateState{}, errors.New("应用尚未启动")
	}
	return b.owner.installUpdate(), nil
}

// RestartUpdate swaps in the staged release and relaunches AskShot.
func (b *BusinessBridge) RestartUpdate() error {
	if b.owner == nil {
		return errors.New("应用尚未启动")
	}
	return b.owner.restartUpdate()
}

// OpenReleasePage is the manual fallback when this platform has no update
// asset or the user prefers the download page.
func (b *BusinessBridge) OpenReleasePage() error {
	return openExternal("https://github.com/" + updateRepository + "/releases/latest")
}

// Hotkeys returns bindings, registration errors and bindable prompts.
func (b *BusinessBridge) Hotkeys() (contracts.HotkeyState, error) {
	if b.hotkeys == nil {
		return hotkeys.State(), nil
	}
	return b.hotkeys.State(), nil
}

// SaveHotkey creates or updates one shortcut binding.
func (b *BusinessBridge) SaveHotkey(changes contracts.HotkeyChanges) (contracts.HotkeyState, error) {
	if b.hotkeys == nil {
		return contracts.HotkeyState{}, errors.New("快捷键模块不可用")
	}
	return b.hotkeys.Save(changes.ID, changes.Hotkey, changes.PromptID)
}

// RemoveHotkey deletes one shortcut binding.
func (b *BusinessBridge) RemoveHotkey(id string) (contracts.HotkeyState, error) {
	if b.hotkeys == nil {
		return contracts.HotkeyState{}, errors.New("快捷键模块不可用")
	}
	return b.hotkeys.Remove(id)
}

// Prompts returns every built-in and custom prompt with full content.
func (b *BusinessBridge) Prompts() ([]contracts.PromptDetail, error) {
	if b.chat == nil {
		return []contracts.PromptDetail{}, nil
	}
	return b.chat.PromptsDetail(), nil
}

// SavePrompt creates or updates one custom prompt.
func (b *BusinessBridge) SavePrompt(id string, changes contracts.PromptChanges) ([]contracts.PromptDetail, error) {
	if b.chat == nil {
		return nil, chat.ErrUnavailable
	}
	return b.chat.SavePrompt(id, changes)
}

// DeletePrompt removes a custom prompt unless a shortcut still references it.
func (b *BusinessBridge) DeletePrompt(id string) ([]contracts.PromptDetail, error) {
	if b.chat == nil {
		return nil, chat.ErrUnavailable
	}
	if b.hotkeys != nil && b.hotkeys.UsesPrompt(id) {
		return nil, errors.New("有快捷键正在使用该提示词，请先修改或删除对应快捷键")
	}
	return b.chat.DeletePrompt(id)
}

// ServiceName keeps the generated binding namespace stable.
func (b *BusinessBridge) ServiceName() string { return "BusinessBridge" }

func (b *BusinessBridge) state() contracts.StateResult {
	if b.owner != nil {
		return b.owner.connectionState()
	}
	return b.gateway.State()
}

func (b *BusinessBridge) ownerContext() context.Context {
	if b.owner != nil {
		return b.owner.context()
	}
	return context.Background()
}

func platformLabel() string { return runtime.GOOS }

func trimMessage(value string) string { return strings.TrimSpace(value) }
