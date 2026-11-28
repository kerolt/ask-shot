//go:build darwin

package capture

import (
	"context"
	"errors"
	"fmt"
	"image"
	"strconv"
	"sync/atomic"

	"github.com/ebitengine/purego"
	"github.com/go-macos/screencapture"
	"github.com/kerolt/ask-shot/internal/contracts"
)

// CoreGraphics is loaded with purego so the build stays CGO_ENABLED=0. The
// authoritative pixel size comes from CGDisplayModeGetPixelWidth/Height:
// CGDisplayPixelsWide/High return points on macOS 27 and silently halve
// Retina captures, so they are only used as a last-resort fallback and for
// the cap.degraded diagnostic.
var (
	cgCopyDisplayMode    func(displayID uint32) uintptr
	cgModePixelWidth     func(mode uintptr) uintptr
	cgModePixelHeight    func(mode uintptr) uintptr
	cgModePointWidth     func(mode uintptr) uintptr
	cgModePointHeight    func(mode uintptr) uintptr
	cgDisplayPixelsWide  func(displayID uint32) uint64
	cgDisplayPixelsHigh  func(displayID uint32) uint64
	cgActiveDisplayList  func(maxDisplays uint32, displays *uint32, count *uint32) int32
	cgMainDisplay        func() uint32
	cfRelease            func(ref uintptr)
	cgLibrariesAvailable bool
)

// permissionRequested flips once the app asks for screen recording, which is
// how we distinguish "never asked" from "the user refused" without reading the
// private TCC database.
var permissionRequested atomic.Bool

func init() {
	cgLibrary, err := purego.Dlopen(
		"/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics",
		purego.RTLD_NOW|purego.RTLD_GLOBAL,
	)
	if err != nil {
		return
	}
	cfLibrary, _ := purego.Dlopen(
		"/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation",
		purego.RTLD_NOW|purego.RTLD_GLOBAL,
	)
	purego.RegisterLibFunc(&cgCopyDisplayMode, cgLibrary, "CGDisplayCopyDisplayMode")
	purego.RegisterLibFunc(&cgModePixelWidth, cgLibrary, "CGDisplayModeGetPixelWidth")
	purego.RegisterLibFunc(&cgModePixelHeight, cgLibrary, "CGDisplayModeGetPixelHeight")
	purego.RegisterLibFunc(&cgModePointWidth, cgLibrary, "CGDisplayModeGetWidth")
	purego.RegisterLibFunc(&cgModePointHeight, cgLibrary, "CGDisplayModeGetHeight")
	purego.RegisterLibFunc(&cgDisplayPixelsWide, cgLibrary, "CGDisplayPixelsWide")
	purego.RegisterLibFunc(&cgDisplayPixelsHigh, cgLibrary, "CGDisplayPixelsHigh")
	purego.RegisterLibFunc(&cgActiveDisplayList, cgLibrary, "CGGetActiveDisplayList")
	purego.RegisterLibFunc(&cgMainDisplay, cgLibrary, "CGMainDisplayID")
	if cfLibrary != 0 {
		purego.RegisterLibFunc(&cfRelease, cfLibrary, "CFRelease")
	}
	cgLibrariesAvailable = true
}

func platformPermission() string {
	if !screencapture.Available() {
		return PermissionUnknown
	}
	if screencapture.Authorized() {
		return PermissionGranted
	}
	if permissionRequested.Load() {
		return PermissionDenied
	}
	return PermissionNotDetermined
}

func platformRequestPermission() string {
	permissionRequested.Store(true)
	if !screencapture.Available() {
		return PermissionUnknown
	}
	if screencapture.RequestAuthorization() {
		return PermissionGranted
	}
	return PermissionDenied
}

func platformDisplays() []contracts.DisplayInfo {
	ids, mainID := activeDisplayIDs()
	displays := make([]contracts.DisplayInfo, 0, len(ids))
	for index, id := range ids {
		width, height := displayModePixels(id)
		if width <= 0 || height <= 0 {
			width, height = displayPixelsFallback(id)
		}
		displays = append(displays, contracts.DisplayInfo{
			ID:      strconv.FormatUint(uint64(id), 10),
			Name:    fmt.Sprintf("屏幕 %d", index+1),
			Width:   width,
			Height:  height,
			Primary: id == mainID,
		})
	}
	return displays
}

// platformPointSize returns the mode's logical point size. It is only used in
// the cap.displays detail so a "points reported as pixels" regression is
// visible next to the authoritative pixel size.
func platformPointSize(displayID string) (int, int) {
	id, ok := parseDisplayID(displayID)
	if !ok || cgCopyDisplayMode == nil || cgModePointWidth == nil || cgModePointHeight == nil {
		return 0, 0
	}
	mode := cgCopyDisplayMode(id)
	if mode == 0 {
		return 0, 0
	}
	if cfRelease != nil {
		defer cfRelease(mode)
	}
	return int(cgModePointWidth(mode)), int(cgModePointHeight(mode))
}

func platformNativePixelSize(displayID string) (int, int) {
	id, ok := parseDisplayID(displayID)
	if !ok {
		return 0, 0
	}
	width, height := displayModePixels(id)
	if width <= 0 || height <= 0 {
		return displayPixelsFallback(id)
	}
	return width, height
}

// cgDisplayPixelsWidth exposes the legacy CGDisplayPixelsWide value purely for
// the cap.degraded log line that explains a size mismatch.
func cgDisplayPixelsWidth(displayID string) int {
	id, ok := parseDisplayID(displayID)
	if !ok || cgDisplayPixelsWide == nil {
		return 0
	}
	return int(cgDisplayPixelsWide(id))
}

func platformCapture(ctx context.Context, displayID string) (image.Image, error) {
	if !screencapture.Available() {
		return nil, ErrUnsupported
	}
	content, err := screencapture.Shareable(ctx)
	if err != nil {
		return nil, fmt.Errorf("ScreenCaptureKit 无法读取屏幕: %w", err)
	}

	display, err := selectSCDisplay(content, displayID)
	if err != nil {
		return nil, err
	}
	width, height := displayModePixels(display.ID)
	if width <= 0 || height <= 0 {
		width, height = display.PixelWidth, display.PixelHeight
	}
	if width <= 0 || height <= 0 {
		return nil, errors.New("无法确定显示器物理像素尺寸")
	}

	stream, err := screencapture.CaptureDisplay(ctx, display, screencapture.Options{
		Width:  width,
		Height: height,
		FPS:    30,
	})
	if err != nil {
		return nil, fmt.Errorf("ScreenCaptureKit 抓帧失败: %w", err)
	}
	defer stream.Close()

	frame, err := stream.WaitFrame(ctx)
	if err != nil {
		return nil, fmt.Errorf("ScreenCaptureKit 等待首帧失败: %w", err)
	}
	picture, err := frame.NRGBA()
	if err != nil {
		return nil, fmt.Errorf("ScreenCaptureKit 转换像素失败: %w", err)
	}
	return picture, nil
}

func activeDisplayIDs() ([]uint32, uint32) {
	if cgActiveDisplayList == nil || cgMainDisplay == nil {
		return nil, 0
	}
	ids := make([]uint32, 32)
	var count uint32
	if result := cgActiveDisplayList(uint32(len(ids)), &ids[0], &count); result != 0 {
		return nil, 0
	}
	if count == 0 {
		return nil, 0
	}
	if int(count) < len(ids) {
		ids = ids[:count]
	}
	return ids, cgMainDisplay()
}

func displayModePixels(displayID uint32) (int, int) {
	if !cgLibrariesAvailable || cgCopyDisplayMode == nil || cgModePixelWidth == nil || cgModePixelHeight == nil {
		return 0, 0
	}
	mode := cgCopyDisplayMode(displayID)
	if mode == 0 {
		return 0, 0
	}
	if cfRelease != nil {
		defer cfRelease(mode)
	}
	return int(cgModePixelWidth(mode)), int(cgModePixelHeight(mode))
}

func displayPixelsFallback(displayID uint32) (int, int) {
	if cgDisplayPixelsWide == nil || cgDisplayPixelsHigh == nil {
		return 0, 0
	}
	return int(cgDisplayPixelsWide(displayID)), int(cgDisplayPixelsHigh(displayID))
}

func parseDisplayID(displayID string) (uint32, bool) {
	if displayID == "" || displayID == "0" {
		if cgMainDisplay == nil {
			return 0, false
		}
		return cgMainDisplay(), true
	}
	value, err := strconv.ParseUint(displayID, 10, 32)
	if err != nil {
		return 0, false
	}
	return uint32(value), true
}

func selectSCDisplay(content *screencapture.Content, displayID string) (screencapture.Display, error) {
	id, ok := parseDisplayID(displayID)
	if !ok || displayID == "" || displayID == "0" {
		return content.MainDisplay()
	}
	return content.Display(id)
}
