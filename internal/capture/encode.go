package capture

import (
	"bytes"
	"encoding/base64"
	"errors"
	"image"
	"image/jpeg"

	"golang.org/x/image/draw"
)

const (
	// MaxEdge is the longest edge of an encoded screenshot in pixels.
	MaxEdge = 2560
	// JPEGQuality keeps phone screenshots small enough for the attachment
	// budget while staying visually lossless for text.
	JPEGQuality = 92
	// MaxDataURLBytes bounds the resulting data URL below the 12 MB contract
	// enforced by internal/chat.validImages.
	MaxDataURLBytes = 12_000_000
)

// Encoded is one scaled JPEG screenshot ready for the HTTP/hotkey contract.
type Encoded struct {
	DataURL string
	Width   int
	Height  int
	Bytes   int
}

// Encode scales the longest edge down to MaxEdge, encodes JPEG at JPEGQuality
// and returns a data URL. Images already within bounds are not resampled.
func Encode(source image.Image) (Encoded, error) {
	if source == nil {
		return Encoded{}, errors.New("没有可编码的截图")
	}
	bounds := source.Bounds()
	width, height := bounds.Dx(), bounds.Dy()
	if width <= 0 || height <= 0 {
		return Encoded{}, errors.New("截图尺寸异常")
	}

	scaled := source
	if longest := max(width, height); longest > MaxEdge {
		ratio := float64(MaxEdge) / float64(longest)
		targetWidth := max(1, int(float64(width)*ratio+0.5))
		targetHeight := max(1, int(float64(height)*ratio+0.5))
		canvas := image.NewNRGBA(image.Rect(0, 0, targetWidth, targetHeight))
		draw.CatmullRom.Scale(canvas, canvas.Bounds(), source, bounds, draw.Src, nil)
		scaled = canvas
		width, height = targetWidth, targetHeight
	}

	var encoded bytes.Buffer
	if err := jpeg.Encode(&encoded, scaled, &jpeg.Options{Quality: JPEGQuality}); err != nil {
		return Encoded{}, err
	}
	if encoded.Len() > MaxDataURLBytes {
		return Encoded{}, errors.New("截图编码后仍然过大")
	}
	dataURL := "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(encoded.Bytes())
	if len(dataURL) > MaxDataURLBytes {
		return Encoded{}, errors.New("截图编码后仍然过大")
	}
	return Encoded{DataURL: dataURL, Width: width, Height: height, Bytes: encoded.Len()}, nil
}
