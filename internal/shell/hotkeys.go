package shell

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"strings"
	"time"

	"github.com/kerolt/ask-shot/internal/capture"
	"github.com/kerolt/ask-shot/internal/contracts"
	"github.com/kerolt/ask-shot/internal/hotkeys"
	"github.com/kerolt/ask-shot/internal/obs"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// hotkeyEventName is the desktop window event that carries only status text.
const hotkeyEventName = "hotkey"

func init() {
	// Register the event type so the binding generator emits TypeScript types.
	// It must live in an init function to be discoverable.
	application.RegisterEvent[contracts.HotkeyEvent](hotkeyEventName)
}

// wailsRegistrar adapts the Wails global shortcut manager to the framework-free
// hotkeys.Registrar interface. Wails delivers shortcut callbacks on its own
// goroutine; the extra goroutine here guarantees a slow capture can never
// block shortcut dispatch or the UI thread.
type wailsRegistrar struct {
	app    *application.App
	logger *obs.Logger
}

// Register binds one accelerator and records hk.register with the result.
// Only the native registration call translates modifier and named-key
// spellings; the persisted form in hotkeys.json is used as-is.
func (r *wailsRegistrar) Register(accelerator string, callback func()) bool {
	native := wailsAccelerator(accelerator)
	err := r.app.GlobalShortcut.Register(native, func() {
		go callback()
	})
	fields := map[string]any{
		"accel":  accelerator,
		"native": native,
		"ok":     err == nil,
	}
	if err != nil {
		fields["err"] = err
	}
	if r.logger != nil {
		if err == nil {
			r.logger.Info("hk", "hk.register", "全局快捷键已注册", fields)
		} else {
			r.logger.Warn("hk", "hk.register", "全局快捷键注册失败", fields)
		}
	}
	return err == nil
}

// wailsAccelerator translates the accelerator vocabulary persisted in
// hotkeys.json into the names the Wails global shortcut parser accepts
// ("Ctrl" instead of "Control", "Page Up" instead of "PageUp"), so the on-disk
// format never has to change.
func wailsAccelerator(accelerator string) string {
	parts := strings.Split(accelerator, "+")
	for index, part := range parts {
		if mapped, ok := wailsModifierNames[part]; ok {
			parts[index] = mapped
			continue
		}
		if mapped, ok := wailsKeyNames[part]; ok {
			parts[index] = mapped
		}
	}
	return strings.Join(parts, "+")
}

var wailsModifierNames = map[string]string{
	"Control":          "Ctrl",
	"Command":          "Cmd",
	"CommandOrControl": "CmdOrCtrl",
	"Option":           "Alt",
}

var wailsKeyNames = map[string]string{
	"PageUp":   "Page Up",
	"PageDown": "Page Down",
}

// UnregisterAll releases every shortcut owned by this application.
func (r *wailsRegistrar) UnregisterAll() {
	if r.app == nil {
		return
	}
	_ = r.app.GlobalShortcut.UnregisterAll()
}

// attachHotkeys installs the real registrar and the capture pipeline. The
// manager may register before App.Run; Wails binds pending shortcuts during
// startup, so registration errors show up in hk.register as well.
func (a *App) attachHotkeys(manager *hotkeys.Manager) {
	if manager == nil {
		return
	}
	manager.SetRegistrar(&wailsRegistrar{app: a.application, logger: a.logger})
	manager.SetTrigger(a.hotkeyTrigger)
	manager.RegisterAll()
	a.loggerInfo("hk", "hk.config", "快捷键配置已加载", map[string]any{
		"count":    len(manager.State().Bindings),
		"bindings": strings.Join(bindingAccelerators(manager.State().Bindings), ","),
	})
}

// bindingAccelerators flattens bindings for the hk.config debug line.
func bindingAccelerators(bindings []contracts.HotkeyBinding) []string {
	values := make([]string, 0, len(bindings))
	for _, binding := range bindings {
		values = append(values, binding.Hotkey)
	}
	return values
}

// hotkeyTrigger is invoked by the hotkey manager after a shortcut fires. It
// immediately moves all work to the background: capture, SQLite and upstream
// requests must never run on the shortcut or UI thread.
func (a *App) hotkeyTrigger(binding contracts.HotkeyBinding) {
	if a.capture == nil || a.chat == nil {
		return
	}
	obs.Go(a.logger, "hotkey", func() {
		a.sendHotkeyCapture(binding)
	})
}

// sendHotkeyCapture runs the full shortcut pipeline: permission check,
// capture, SendCapture, then a desktop status event with no image bytes.
func (a *App) sendHotkeyCapture(binding contracts.HotkeyBinding) {
	trace := newTraceID()
	accelerator := hotkeys.FormatAccelerator(binding.Hotkey)
	if a.logger != nil {
		a.logger.Info("hk", "hk.fired", "快捷键触发截图", map[string]any{
			"accel":  accelerator,
			"prompt": binding.PromptID,
			"trace":  trace,
		})
	}

	permission := a.capture.Permission()
	if permission != capture.PermissionGranted {
		a.failHotkey(trace, "perm", "未获得屏幕录制权限，无法使用快捷键截图")
		return
	}

	ctx, cancel := context.WithTimeout(a.context(), 5*time.Minute)
	defer cancel()
	ctx = capture.WithTrace(ctx, trace)

	image, err := a.capture.Capture(ctx, "")
	if err != nil {
		a.failHotkey(trace, "capture", err.Error())
		return
	}

	conversationID, appended, err := a.chat.SendCapture(ctx, binding.PromptID, image.Image)
	if err != nil {
		a.failHotkey(trace, "chat", err.Error())
		return
	}
	if a.logger != nil {
		a.logger.Info("chat", "chat.capture.append", "快捷键截图已发送", map[string]any{
			"trace":    trace,
			"conv":     conversationID,
			"display":  image.DisplayID,
			"appended": appended,
		})
	}

	target := "为新对话"
	if appended {
		target = "到手机当前对话"
	}
	a.emitHotkey(contracts.HotkeyEvent{
		Text: fmt.Sprintf("已按「%s」发送截图%s，手机上可查看。", a.promptName(binding.PromptID), target),
	})
}

// failHotkey logs the failure with the same trace and notifies the window.
func (a *App) failHotkey(trace, stage, message string) {
	if a.logger != nil {
		a.logger.Error("hk", "hk.fire_fail", "快捷键截图失败", map[string]any{
			"trace":    trace,
			"stage":    stage,
			"err":      message,
			"err_kind": stage,
		})
	}
	a.emitHotkey(contracts.HotkeyEvent{Text: message, Error: true})
}

// emitHotkey publishes the desktop status event. It must never include image
// bytes: only the short message and the error flag leave the backend.
func (a *App) emitHotkey(event contracts.HotkeyEvent) {
	if a.application == nil {
		return
	}
	// Emit returns whether a hook cancelled the event, not whether it was
	// delivered, so a false result is the normal success path.
	if a.application.Event.Emit(hotkeyEventName, event) {
		a.loggerError("hk", "hk.emit_cancelled", "快捷键状态事件被取消", map[string]any{
			"text": event.Text,
		})
	}
}

// promptName resolves the prompt label shown in the desktop notice.
func (a *App) promptName(promptID string) string {
	for _, prompt := range a.chat.PromptList() {
		if prompt.ID == promptID {
			return prompt.Name
		}
	}
	return promptID
}

// newTraceID returns a short random trace string shared by hk.*, chat.* and
// cap.* records for one shortcut press.
func newTraceID() string {
	var buffer [4]byte
	if _, err := rand.Read(buffer[:]); err != nil {
		return fmt.Sprintf("%d", time.Now().UnixNano())
	}
	return "hk-" + hex.EncodeToString(buffer[:])
}

func (a *App) loggerError(component, event, message string, fields map[string]any) {
	if a.logger != nil {
		a.logger.Error(component, event, message, fields)
	}
}
