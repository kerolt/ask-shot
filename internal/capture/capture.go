// Package capture owns platform screen acquisition, encoding and the
// self-checks that turn silent degradation into explicit log records.
//
// Platform files implement the small platform* surface; this file contains the
// framework-free entry points shared by the phone gateway, the global hotkey
// handler and the doctor report.
package capture

import (
	"context"
	"errors"
	"fmt"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/kerolt/ask-shot/internal/contracts"
	"github.com/kerolt/ask-shot/internal/msg"
)

const (
	// PermissionGranted means the platform allows this process to read screens.
	PermissionGranted = "granted"
	// PermissionDenied means the user refused, or the system remembers a refusal.
	PermissionDenied = "denied"
	// PermissionNotDetermined means no decision has been recorded yet.
	PermissionNotDetermined = "not-determined"
	// PermissionUnknown means the platform cannot report a state.
	PermissionUnknown = "unknown"
)

// ErrUnsupported is returned on platforms without a screen capture backend.
var ErrUnsupported = errors.New("当前平台暂不支持截屏")

// ErrPermission is returned when capture is attempted without authorization.
var ErrPermission = errors.New("未获得屏幕录制权限")

// Logger is the narrow logging surface capture needs. obs.Logger implements it;
// keeping it as an interface avoids an obs dependency cycle.
type Logger interface {
	Info(component, event, message string, fields map[string]any)
	Warn(component, event, message string, fields map[string]any)
	Error(component, event, message string, fields map[string]any)
}

// Capturer serializes captures for one process and records the cap.* and
// perm.* log points described in docs/wails-refactor.md §8.
type Capturer struct {
	logger Logger

	mu             sync.Mutex
	capturing      bool
	lastPermission string
	lastDisplays   string
}

// New creates a capturer. A nil logger is allowed so unit tests can probe
// encoding and self-check helpers without touching the filesystem.
func New(logger Logger) *Capturer {
	return &Capturer{logger: logger}
}

// Permission reports the current screen-recording state and logs it whenever
// the state changes. It never triggers a system prompt.
func (c *Capturer) Permission() string {
	state := platformPermission()
	c.logPermission(state)
	return state
}

// RequestPermission triggers the platform authorization prompt when the
// platform supports one, then reports the resulting state.
func (c *Capturer) RequestPermission() string {
	state := platformRequestPermission()
	c.logPermission(state)
	if c.logger != nil {
		c.logger.Info("perm", "perm.request", "已触发屏幕录制授权", map[string]any{
			"result":   state,
			"platform": platformName(),
		})
	}
	return state
}

// Displays returns the authoritative physical-pixel display list and records
// the enumeration detail used to diagnose "points reported as pixels" bugs.
func (c *Capturer) Displays() []contracts.DisplayInfo {
	displays := platformDisplays()
	details := make([]string, 0, len(displays))
	for _, display := range displays {
		primary := ""
		if display.Primary {
			primary = "*"
		}
		pointWidth, pointHeight := platformPointSize(display.ID)
		details = append(details, fmt.Sprintf("%s%s=%dx%dpx/%dx%dpt", primary, display.ID, display.Width, display.Height, pointWidth, pointHeight))
	}
	detail := strings.Join(details, "; ")

	// The phone polls status every five seconds, so only log when the display
	// set actually changes; otherwise cap.displays would flood the JSONL file.
	c.mu.Lock()
	changed := c.lastDisplays != detail
	c.lastDisplays = detail
	c.mu.Unlock()
	if changed && c.logger != nil {
		c.logger.Info("cap", "cap.displays", "显示器枚举完成", map[string]any{
			"count":  len(displays),
			"detail": detail,
		})
	}
	return displays
}

// NativePixelSize returns the authoritative physical pixel size for one
// display. An empty ID means the primary display.
func (c *Capturer) NativePixelSize(displayID string) (int, int) {
	return platformNativePixelSize(displayID)
}

// Capture grabs one frame, checks it, encodes it and returns the phone
// contract image. Image bytes never leave this call through logs.
func (c *Capturer) Capture(ctx context.Context, displayID string) (contracts.CapturedImage, error) {
	permission := c.Permission()
	if permission != PermissionGranted {
		err := fmt.Errorf("%w：%s", ErrPermission, permissionHint(permission))
		c.logCaptureError(err, "permission")
		return contracts.CapturedImage{}, err
	}

	display, err := pickDisplay(displayID)
	if err != nil {
		c.logCaptureError(err, "platform")
		return contracts.CapturedImage{}, err
	}
	if !c.begin() {
		return contracts.CapturedImage{}, errors.New("正在截屏，请稍候")
	}
	defer c.end()

	started := time.Now()
	image, err := platformCapture(ctx, display.ID)
	if err != nil {
		c.logCaptureError(err, "platform")
		return contracts.CapturedImage{}, err
	}
	grabDuration := time.Since(started)
	if c.logger != nil && grabDuration > 1500*time.Millisecond {
		c.logger.Warn("cap", "cap.slow", "抓图耗时过长", map[string]any{
			"display": display.ID,
			"dur_ms":  grabDuration.Milliseconds(),
		})
	}

	source := image.Bounds()
	gotWidth, gotHeight := source.Dx(), source.Dy()
	checkSize(c.logger, display, gotWidth, gotHeight)
	sigma := GrayStdDev(image)
	checkBlank(c.logger, sigma, grabDuration)

	encodeStart := time.Now()
	encoded, err := Encode(image)
	if err != nil {
		c.logCaptureError(err, "internal")
		return contracts.CapturedImage{}, err
	}
	if c.logger != nil {
		c.logger.Info("cap", "cap.done", "抓图完成", map[string]any{
			"display":    display.ID,
			"want_w":     display.Width,
			"want_h":     display.Height,
			"got_w":      gotWidth,
			"got_h":      gotHeight,
			"out_w":      encoded.Width,
			"out_h":      encoded.Height,
			"dur_ms":     grabDuration.Milliseconds(),
			"enc_ms":     time.Since(encodeStart).Milliseconds(),
			"jpeg_bytes": encoded.Bytes,
			"sigma":      sigma,
			"trace":      traceFromContext(ctx),
		})
	}
	return contracts.CapturedImage{
		Image:     encoded.DataURL,
		Width:     encoded.Width,
		Height:    encoded.Height,
		DisplayID: display.ID,
	}, nil
}

// Test is the desktop "检查截屏" probe. It requests authorization when the
// platform still allows a prompt, then captures a frame and reports its size.
func (c *Capturer) Test(ctx context.Context) (contracts.CaptureResult, error) {
	if c.Permission() != PermissionGranted {
		c.RequestPermission()
	}
	image, err := c.Capture(ctx, "")
	if err != nil {
		return contracts.CaptureResult{}, err
	}
	return contracts.CaptureResult{Width: image.Width, Height: image.Height}, nil
}

// ProbeResult is the doctor-facing subset of one capture attempt.
type ProbeResult struct {
	WantWidth  int
	WantHeight int
	GotWidth   int
	GotHeight  int
	Sigma      float64
}

// Probe captures one frame and returns the self-check values without encoding
// it. The doctor uses it to prove the size and blank checks work on this host.
func (c *Capturer) Probe(ctx context.Context) (ProbeResult, error) {
	display, err := pickDisplay("")
	if err != nil {
		return ProbeResult{}, err
	}
	if !c.begin() {
		return ProbeResult{}, errors.New("正在截屏，请稍候")
	}
	defer c.end()

	started := time.Now()
	image, err := platformCapture(ctx, display.ID)
	if err != nil {
		return ProbeResult{}, err
	}
	bounds := image.Bounds()
	result := ProbeResult{
		WantWidth:  display.Width,
		WantHeight: display.Height,
		GotWidth:   bounds.Dx(),
		GotHeight:  bounds.Dy(),
		Sigma:      GrayStdDev(image),
	}
	checkSize(c.logger, display, result.GotWidth, result.GotHeight)
	checkBlank(c.logger, result.Sigma, time.Since(started))
	return result, nil
}

func (c *Capturer) begin() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.capturing {
		return false
	}
	c.capturing = true
	return true
}

func (c *Capturer) end() {
	c.mu.Lock()
	c.capturing = false
	c.mu.Unlock()
}

func (c *Capturer) logPermission(state string) {
	c.mu.Lock()
	changed := c.lastPermission != state
	c.lastPermission = state
	c.mu.Unlock()
	if !changed || c.logger == nil {
		return
	}
	c.logger.Info("perm", "perm.state", "屏幕录制权限状态", map[string]any{
		"screen_recording": state,
		"platform":         platformName(),
	})
}

func (c *Capturer) logCaptureError(err error, kind string) {
	if c.logger == nil {
		return
	}
	c.logger.Error("cap", "cap.error", "抓图失败", map[string]any{
		"err":      err,
		"err_kind": kind,
		"err_code": msg.ErrCapture,
		"platform": platformName(),
	})
}

// pickDisplay resolves a caller-provided display ID. Empty or "0" means the
// primary display; an unknown ID falls back to the primary display as well so
// a phone with a stale display list can still take a screenshot.
func pickDisplay(displayID string) (contracts.DisplayInfo, error) {
	displays := platformDisplays()
	if len(displays) == 0 {
		return contracts.DisplayInfo{}, errors.New("没有找到可用显示器")
	}
	trimmed := strings.TrimSpace(displayID)
	if trimmed != "" && trimmed != "0" {
		for _, display := range displays {
			if display.ID == trimmed {
				return display, nil
			}
		}
	}
	for _, display := range displays {
		if display.Primary {
			return display, nil
		}
	}
	return displays[0], nil
}

// permissionHint maps a permission state to the user-facing guidance used by
// both the desktop panel and the phone banner.
func permissionHint(state string) string {
	switch state {
	case PermissionNotDetermined:
		return "请点「检查截屏」，在系统弹窗里选择允许"
	case PermissionDenied:
		if platformName() == "windows" {
			return "请在系统设置中允许屏幕录制后重试"
		}
		return "请在 系统设置 › 隐私与安全性 › 屏幕录制 中允许 AskShot，并完全退出后重新启动"
	default:
		return "请检查系统屏幕录制权限"
	}
}

// traceFromContext returns a caller-provided trace ID when present. The hotkey
// handler attaches one so hk.* and chat.* records can be correlated.
func traceFromContext(ctx context.Context) string {
	if ctx == nil {
		return ""
	}
	if trace, ok := ctx.Value(traceKey{}).(string); ok {
		return trace
	}
	return ""
}

type traceKey struct{}

// WithTrace attaches a trace ID to a context for correlating hotkey-driven
// captures with chat logs.
func WithTrace(ctx context.Context, trace string) context.Context {
	return context.WithValue(ctx, traceKey{}, trace)
}

// platformName is kept in one place so logs and guidance text agree.
func platformName() string { return runtime.GOOS }
