package capture

import (
	"image"
	"math"
	"time"

	"github.com/kerolt/ask-shot/internal/contracts"
)

const (
	// blankStdDevThreshold is the gray standard deviation below which a frame
	// is considered blank. Real desktop content is far above it; a solid black
	// frame from TCC, a locked screen or protected content is near zero.
	blankStdDevThreshold = 2.0
	// selfCheckSamples bounds the grayscale sampling work for large frames.
	selfCheckSamples = 240_000
)

// GrayStdDev returns the standard deviation of grayscale luminance over a
// bounded sample of the image. It is used to detect black or solid frames that
// otherwise look like successful captures.
func GrayStdDev(source image.Image) float64 {
	if source == nil {
		return 0
	}
	bounds := source.Bounds()
	width, height := bounds.Dx(), bounds.Dy()
	if width <= 0 || height <= 0 {
		return 0
	}

	total := width * height
	step := 1
	if total > selfCheckSamples {
		step = total / selfCheckSamples
		if step < 1 {
			step = 1
		}
	}

	var sum, squareSum, count float64
	for y := bounds.Min.Y; y < bounds.Max.Y; y++ {
		for x := bounds.Min.X; x < bounds.Max.X; x += step {
			r, g, b, _ := source.At(x, y).RGBA()
			// 0.299/0.587/0.114 on 8-bit values is the standard luma formula.
			luma := 0.299*float64(r>>8) + 0.587*float64(g>>8) + 0.114*float64(b>>8)
			sum += luma
			squareSum += luma * luma
			count++
		}
	}
	if count == 0 {
		return 0
	}
	mean := sum / count
	variance := squareSum/count - mean*mean
	if variance < 0 {
		variance = 0
	}
	return math.Sqrt(variance)
}

// checkSize records cap.degraded when the captured frame does not match the
// authoritative physical pixel size. This is the "points reported as pixels"
// regression detector from docs/wails-refactor.md §0.
func checkSize(logger Logger, display contracts.DisplayInfo, gotWidth, gotHeight int) bool {
	matched := display.Width == gotWidth && display.Height == gotHeight
	if logger == nil || matched || display.Width <= 0 || display.Height <= 0 {
		return matched
	}
	pixelWidth, pixelHeight := platformNativePixelSize(display.ID)
	fields := map[string]any{
		"display":      display.ID,
		"want_w":       display.Width,
		"want_h":       display.Height,
		"got_w":        gotWidth,
		"got_h":        gotHeight,
		"cg_pixels_w":  cgDisplayPixelsWidth(display.ID),
		"mode_pixel_w": pixelWidth,
		"mode_pixel_h": pixelHeight,
	}
	logger.Warn("cap", "cap.degraded", "截图尺寸与显示器物理像素不一致", fields)
	return false
}

// checkBlank records cap.blank when the frame is nearly a single color.
func checkBlank(logger Logger, sigma float64, duration time.Duration) bool {
	if sigma >= blankStdDevThreshold {
		return false
	}
	if logger != nil {
		logger.Error("cap", "cap.blank", "截图近似纯色，可能未授权、锁屏或被保护内容遮挡", map[string]any{
			"sigma":  sigma,
			"dur_ms": duration.Milliseconds(),
		})
	}
	return true
}
