//go:build windows

package capture

import (
	"context"
	"errors"
	"fmt"
	"image"
	"strconv"
	"strings"
	"sync"
	"unsafe"

	"github.com/kerolt/ask-shot/internal/contracts"
	"golang.org/x/sys/windows"
)

// Windows capture uses GDI BitBlt plus per-monitor DPI awareness. Without
// per-monitor-v2 the monitor rectangle is virtualized to logical pixels and
// captures come out smaller than the real framebuffer; the Wails manifest sets
// permonitorv2 and this init block covers binaries launched without it.
var (
	user32 = windows.NewLazySystemDLL("user32.dll")
	gdi32  = windows.NewLazySystemDLL("gdi32.dll")

	procEnumDisplayMonitors           = user32.NewProc("EnumDisplayMonitors")
	procGetMonitorInfoW               = user32.NewProc("GetMonitorInfoW")
	procSetProcessDpiAwarenessContext = user32.NewProc("SetProcessDpiAwarenessContext")
	procSetProcessDPIAware            = user32.NewProc("SetProcessDPIAware")
	procCreateDCW                     = gdi32.NewProc("CreateDCW")
	procCreateCompatibleDC            = gdi32.NewProc("CreateCompatibleDC")
	procCreateCompatibleBitmap        = gdi32.NewProc("CreateCompatibleBitmap")
	procSelectObject                  = gdi32.NewProc("SelectObject")
	procBitBlt                        = gdi32.NewProc("BitBlt")
	procGetDIBits                     = gdi32.NewProc("GetDIBits")
	procDeleteObject                  = gdi32.NewProc("DeleteObject")
	procDeleteDC                      = gdi32.NewProc("DeleteDC")
)

const (
	srccopy        = 0x00CC0020
	captureblt     = 0x40000000
	dibRGBColors   = 0
	monitorPrimary = 1
)

type winRect struct {
	Left   int32
	Top    int32
	Right  int32
	Bottom int32
}

type monitorInfoEx struct {
	CbSize    uint32
	RcMonitor winRect
	RcWork    winRect
	DwFlags   uint32
	SzDevice  [32]uint16
}

type bitmapInfoHeader struct {
	BiSize          uint32
	BiWidth         int32
	BiHeight        int32
	BiPlanes        uint16
	BiBitCount      uint16
	BiCompression   uint32
	BiSizeImage     uint32
	BiXPelsPerMeter int32
	BiYPelsPerMeter int32
	BiClrUsed       uint32
	BiClrImportant  uint32
}

type bitmapInfo struct {
	Header bitmapInfoHeader
	Colors [1]uint32
}

// monitor is the internal Windows display record. ID is the GDI device name so
// it survives reordering; the index is accepted as a fallback for phone clients
// that send numeric display IDs.
type monitor struct {
	ID      string
	Width   int
	Height  int
	X       int
	Y       int
	Primary bool
}

func init() {
	// -4 is DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2. Older Windows builds
	// only have SetProcessDPIAware; both failures are harmless because the
	// manifest already declares permonitorv2.
	if err := procSetProcessDpiAwarenessContext.Find(); err == nil {
		// The DPI awareness context is an opaque pseudo-handle: (HANDLE)-4.
		if result, _, _ := procSetProcessDpiAwarenessContext.Call(^uintptr(3)); result != 0 {
			return
		}
	}
	if err := procSetProcessDPIAware.Find(); err == nil {
		_, _, _ = procSetProcessDPIAware.Call()
	}
}

func platformPermission() string { return PermissionGranted }

func platformRequestPermission() string { return PermissionGranted }

func platformDisplays() []contracts.DisplayInfo {
	monitors := enumerateMonitors()
	displays := make([]contracts.DisplayInfo, 0, len(monitors))
	for index, item := range monitors {
		displays = append(displays, contracts.DisplayInfo{
			ID:      item.ID,
			Name:    fmt.Sprintf("屏幕 %d", index+1),
			Width:   item.Width,
			Height:  item.Height,
			Primary: item.Primary,
		})
	}
	return displays
}

// platformPointSize equals the physical size on Windows once the process is
// per-monitor DPI aware; the cap.displays detail still prints both for parity.
func platformPointSize(displayID string) (int, int) {
	return platformNativePixelSize(displayID)
}

func platformNativePixelSize(displayID string) (int, int) {
	item, err := pickMonitor(enumerateMonitors(), displayID)
	if err != nil {
		return 0, 0
	}
	return item.Width, item.Height
}

// cgDisplayPixelsWidth only exists on the macOS diagnostic path.
func cgDisplayPixelsWidth(string) int { return 0 }

func platformCapture(ctx context.Context, displayID string) (image.Image, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	item, err := pickMonitor(enumerateMonitors(), displayID)
	if err != nil {
		return nil, err
	}
	return bitblt(item)
}

// monitorCallback is allocated once because Windows.NewCallback slots are a
// bounded, never-freed resource; creating one per enumeration would leak when
// the phone polls status every five seconds. The callback writes into this
// package-level slice under monitorEnumMu instead of converting the LPARAM
// back to a pointer, which go vet flags as a possible unsafe.Pointer misuse
// on Windows.
var (
	monitorCallback   = windows.NewCallback(enumMonitorProc)
	monitorEnumMu     sync.Mutex
	monitorEnumResult []monitor
)

func enumMonitorProc(hMonitor, _ uintptr, _ uintptr, _ uintptr) uintptr {
	var info monitorInfoEx
	info.CbSize = uint32(unsafe.Sizeof(info))
	if result, _, _ := procGetMonitorInfoW.Call(hMonitor, uintptr(unsafe.Pointer(&info))); result == 0 {
		return 1
	}
	monitorEnumResult = append(monitorEnumResult, monitor{
		ID:      windows.UTF16ToString(info.SzDevice[:]),
		Width:   int(info.RcMonitor.Right - info.RcMonitor.Left),
		Height:  int(info.RcMonitor.Bottom - info.RcMonitor.Top),
		X:       int(info.RcMonitor.Left),
		Y:       int(info.RcMonitor.Top),
		Primary: info.DwFlags&monitorPrimary != 0,
	})
	return 1
}

func enumerateMonitors() []monitor {
	monitorEnumMu.Lock()
	defer monitorEnumMu.Unlock()
	monitorEnumResult = monitorEnumResult[:0]
	if result, _, _ := procEnumDisplayMonitors.Call(0, 0, monitorCallback, 0); result == 0 {
		return nil
	}
	return append([]monitor(nil), monitorEnumResult...)
}

func pickMonitor(monitors []monitor, displayID string) (monitor, error) {
	if len(monitors) == 0 {
		return monitor{}, errors.New("没有找到可用显示器")
	}
	trimmed := strings.TrimSpace(displayID)
	if trimmed != "" && trimmed != "0" {
		for _, item := range monitors {
			if strings.EqualFold(item.ID, trimmed) {
				return item, nil
			}
		}
		if index, err := strconv.Atoi(trimmed); err == nil && index >= 1 && index <= len(monitors) {
			return monitors[index-1], nil
		}
	}
	for _, item := range monitors {
		if item.Primary {
			return item, nil
		}
	}
	return monitors[0], nil
}

func bitblt(item monitor) (image.Image, error) {
	width, height := item.Width, item.Height
	if width <= 0 || height <= 0 {
		return nil, fmt.Errorf("显示器 %s 尺寸异常: %dx%d", item.ID, width, height)
	}

	deviceName, err := windows.UTF16PtrFromString(item.ID)
	if err != nil {
		return nil, err
	}
	displayDriver, err := windows.UTF16PtrFromString("DISPLAY")
	if err != nil {
		return nil, err
	}

	source, _, callErr := procCreateDCW.Call(
		uintptr(unsafe.Pointer(displayDriver)),
		uintptr(unsafe.Pointer(deviceName)),
		0,
		0,
	)
	if source == 0 {
		return nil, fmt.Errorf("CreateDC(%s): %w", item.ID, callErr)
	}
	defer procDeleteDC.Call(source)

	memory, _, callErr := procCreateCompatibleDC.Call(source)
	if memory == 0 {
		return nil, fmt.Errorf("CreateCompatibleDC: %w", callErr)
	}
	defer procDeleteDC.Call(memory)

	bitmap, _, callErr := procCreateCompatibleBitmap.Call(source, uintptr(width), uintptr(height))
	if bitmap == 0 {
		return nil, fmt.Errorf("CreateCompatibleBitmap: %w", callErr)
	}
	defer procDeleteObject.Call(bitmap)

	previous, _, _ := procSelectObject.Call(memory, bitmap)
	defer procSelectObject.Call(memory, previous)

	if result, _, callErr := procBitBlt.Call(
		memory,
		0,
		0,
		uintptr(width),
		uintptr(height),
		source,
		0,
		0,
		srccopy|captureblt,
	); result == 0 {
		return nil, fmt.Errorf("BitBlt: %w", callErr)
	}

	buffer := make([]byte, width*height*4)
	var info bitmapInfo
	info.Header.BiSize = uint32(unsafe.Sizeof(info.Header))
	info.Header.BiWidth = int32(width)
	// Negative height requests a top-down DIB, avoiding a manual row flip.
	info.Header.BiHeight = -int32(height)
	info.Header.BiPlanes = 1
	info.Header.BiBitCount = 32
	info.Header.BiCompression = 0 // BI_RGB

	if result, _, callErr := procGetDIBits.Call(
		memory,
		bitmap,
		0,
		uintptr(height),
		uintptr(unsafe.Pointer(&buffer[0])),
		uintptr(unsafe.Pointer(&info)),
		dibRGBColors,
	); result == 0 {
		return nil, fmt.Errorf("GetDIBits: %w", callErr)
	}

	picture := image.NewNRGBA(image.Rect(0, 0, width, height))
	for y := 0; y < height; y++ {
		sourceRow := buffer[y*width*4:]
		destinationRow := picture.Pix[y*picture.Stride:]
		for x := 0; x < width; x++ {
			blue, green, red := sourceRow[x*4], sourceRow[x*4+1], sourceRow[x*4+2]
			alpha := sourceRow[x*4+3]
			if alpha == 0 {
				// GDI often leaves alpha at zero; treat the pixel as opaque.
				alpha = 0xff
			}
			destinationRow[x*4] = red
			destinationRow[x*4+1] = green
			destinationRow[x*4+2] = blue
			destinationRow[x*4+3] = alpha
		}
	}
	return picture, nil
}
