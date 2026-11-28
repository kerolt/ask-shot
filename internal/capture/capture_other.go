//go:build !darwin && !windows

package capture

import (
	"context"
	"image"

	"github.com/kerolt/ask-shot/internal/contracts"
)

// The Linux backend needs GTK/X11 or PipeWire and is explicitly out of scope.
// These stubs keep the core packages buildable on any host so `go test ./...`
// and architecture guards run everywhere.

func platformPermission() string { return PermissionUnknown }

func platformRequestPermission() string { return PermissionUnknown }

func platformDisplays() []contracts.DisplayInfo { return nil }

func platformNativePixelSize(string) (int, int) { return 0, 0 }

func platformPointSize(string) (int, int) { return 0, 0 }

func cgDisplayPixelsWidth(string) int { return 0 }

func platformCapture(context.Context, string) (image.Image, error) {
	return nil, ErrUnsupported
}
