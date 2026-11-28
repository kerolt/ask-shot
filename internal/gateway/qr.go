package gateway

import (
	"bytes"
	"encoding/base64"
	"errors"
	"image"
	"image/color"
	"image/png"

	"rsc.io/qr"
)

// Pairing QR codes are 280 px PNGs with a two-module quiet zone rendered in
// the brand dark green.
const (
	qrTargetSize = 280
	qrMargin     = 2
)

var (
	qrDark  = color.RGBA{R: 0x19, G: 0x2c, B: 0x27, A: 0xff}
	qrLight = color.RGBA{R: 0xff, G: 0xff, B: 0xff, A: 0xff}
)

// renderQRDataURL encodes text as a scaled PNG data URL. The QR matrix is
// produced in pure Go so the desktop window never calls an online service.
func renderQRDataURL(text string, size, margin int) (string, error) {
	if text == "" {
		return "", errors.New("二维码内容为空")
	}
	if size <= 0 || margin < 0 {
		return "", errors.New("二维码尺寸不正确")
	}

	code, err := qr.Encode(text, qr.M)
	if err != nil {
		return "", err
	}

	modules := code.Size + margin*2
	scale := size / modules
	if scale < 1 {
		// Very long URLs can exceed the requested size. Keep at least one image
		// pixel per module so the result stays scannable.
		scale = 1
	}
	imageSize := modules * scale

	picture := image.NewRGBA(image.Rect(0, 0, imageSize, imageSize))
	fillRect(picture, picture.Bounds(), qrLight)
	for y := 0; y < code.Size; y++ {
		for x := 0; x < code.Size; x++ {
			if !code.Black(x, y) {
				continue
			}
			left := (x + margin) * scale
			top := (y + margin) * scale
			fillRect(picture, image.Rect(left, top, left+scale, top+scale), qrDark)
		}
	}

	var encoded bytes.Buffer
	if err := png.Encode(&encoded, picture); err != nil {
		return "", err
	}
	return "data:image/png;base64," + base64.StdEncoding.EncodeToString(encoded.Bytes()), nil
}

// fillRect paints one solid rectangle. The QR generator only needs solid
// blocks, so a direct pixel loop is both simpler and faster than draw.Draw.
func fillRect(target *image.RGBA, rectangle image.Rectangle, value color.RGBA) {
	for y := rectangle.Min.Y; y < rectangle.Max.Y; y++ {
		row := target.Pix[target.PixOffset(rectangle.Min.X, y):target.PixOffset(rectangle.Max.X, y)]
		for x := 0; x+4 <= len(row); x += 4 {
			row[x] = value.R
			row[x+1] = value.G
			row[x+2] = value.B
			row[x+3] = value.A
		}
	}
}
