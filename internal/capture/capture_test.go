package capture

import (
	"context"
	"image"
	"strings"
	"testing"
	"time"

	"github.com/kerolt/ask-shot/internal/contracts"
)

func TestEncodeScalesLongestEdge(t *testing.T) {
	source := gradient(4000, 1000)
	encoded, err := Encode(source)
	if err != nil {
		t.Fatal(err)
	}
	if encoded.Width != MaxEdge {
		t.Fatalf("width = %d, want %d", encoded.Width, MaxEdge)
	}
	if encoded.Height != 640 {
		t.Fatalf("height = %d, want 640 (aspect ratio preserved)", encoded.Height)
	}
	if !strings.HasPrefix(encoded.DataURL, "data:image/jpeg;base64,") {
		t.Fatalf("data URL prefix = %q", encoded.DataURL[:32])
	}
	if len(encoded.DataURL) >= MaxDataURLBytes {
		t.Fatalf("encoded size = %d, want < %d", len(encoded.DataURL), MaxDataURLBytes)
	}
}

func TestEncodeKeepsSmallImageUnscaled(t *testing.T) {
	encoded, err := Encode(gradient(320, 180))
	if err != nil {
		t.Fatal(err)
	}
	if encoded.Width != 320 || encoded.Height != 180 {
		t.Fatalf("size = %dx%d, want 320x180", encoded.Width, encoded.Height)
	}
}

func TestGrayStdDevDistinguishesBlankFrames(t *testing.T) {
	solid := solidImage(64, 64)
	if sigma := GrayStdDev(solid); sigma > 0.001 {
		t.Fatalf("solid sigma = %f, want 0", sigma)
	}
	if sigma := GrayStdDev(gradient(64, 64)); sigma < 2 {
		t.Fatalf("gradient sigma = %f, want > 2", sigma)
	}
}

func TestCheckSizeAndBlankLogging(t *testing.T) {
	logger := &recordingLogger{}
	display := contracts.DisplayInfo{ID: "1", Width: 2940, Height: 1912}
	if checkSize(logger, display, 2940, 1912) != true {
		t.Fatal("matching size should pass")
	}
	if checkSize(logger, display, 1470, 956) != false {
		t.Fatal("halved size should fail")
	}
	if len(logger.warnings) != 1 || logger.warnings[0] != "cap.degraded" {
		t.Fatalf("warnings = %v, want cap.degraded", logger.warnings)
	}

	if checkBlank(logger, 20, time.Second) {
		t.Fatal("normal frame should not be blank")
	}
	if !checkBlank(logger, 0.1, time.Second) {
		t.Fatal("solid frame should be blank")
	}
	if len(logger.errors) != 1 || logger.errors[0] != "cap.blank" {
		t.Fatalf("errors = %v, want cap.blank", logger.errors)
	}
}

func TestCapturerReportsUnavailablePlatformState(t *testing.T) {
	capturer := New(nil)
	displays := capturer.Displays()
	for _, display := range displays {
		if display.Width <= 0 || display.Height <= 0 {
			t.Fatalf("display %s has non-positive size %dx%d", display.ID, display.Width, display.Height)
		}
	}

	// Capture is platform dependent. On hosts without authorization it must
	// return an error, never a silent empty image.
	result, err := capturer.Capture(context.Background(), "")
	if err == nil && result.Image == "" {
		t.Fatal("capture returned neither image nor error")
	}
}

func TestPermissionStatesAreStable(t *testing.T) {
	capturer := New(nil)
	state := capturer.Permission()
	switch state {
	case PermissionGranted, PermissionDenied, PermissionNotDetermined, PermissionUnknown:
	default:
		t.Fatalf("unexpected permission state %q", state)
	}
	if capturer.Permission() != state {
		t.Fatal("permission state changed without a request")
	}
}

// recordingLogger captures log events for self-check assertions.
type recordingLogger struct {
	infos    []string
	warnings []string
	errors   []string
}

func (l *recordingLogger) Info(_, event, _ string, _ map[string]any) {
	l.infos = append(l.infos, event)
}

func (l *recordingLogger) Warn(_, event, _ string, _ map[string]any) {
	l.warnings = append(l.warnings, event)
}

func (l *recordingLogger) Error(_, event, _ string, _ map[string]any) {
	l.errors = append(l.errors, event)
}

// gradient builds a left-to-right luminance ramp. It produces a high gray
// standard deviation, so the blank detector must not flag it.
func gradient(width, height int) image.Image {
	picture := image.NewNRGBA(image.Rect(0, 0, width, height))
	for y := 0; y < height; y++ {
		for x := 0; x < width; x++ {
			value := uint8((x * 255) / max(1, width-1))
			offset := picture.PixOffset(x, y)
			picture.Pix[offset] = value
			picture.Pix[offset+1] = value
			picture.Pix[offset+2] = value
			picture.Pix[offset+3] = 0xff
		}
	}
	return picture
}

// solidImage builds a single-color frame like a locked screen capture.
func solidImage(width, height int) image.Image {
	picture := image.NewNRGBA(image.Rect(0, 0, width, height))
	for y := 0; y < height; y++ {
		for x := 0; x < width; x++ {
			offset := picture.PixOffset(x, y)
			picture.Pix[offset+3] = 0xff
		}
	}
	return picture
}
