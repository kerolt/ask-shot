package gateway

import (
	"bytes"
	"encoding/base64"
	"image/png"
	"strings"
	"testing"
)

func TestRenderQRDataURLProducesPNG(t *testing.T) {
	encoded, err := renderQRDataURL("http://192.168.31.24:49876/snap/pair#token=test", qrTargetSize, qrMargin)
	if err != nil {
		t.Fatal(err)
	}
	const prefix = "data:image/png;base64,"
	if !strings.HasPrefix(encoded, prefix) {
		t.Fatalf("data URL prefix = %q", encoded[:min(32, len(encoded))])
	}
	raw, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(encoded, prefix))
	if err != nil {
		t.Fatal(err)
	}
	picture, err := png.Decode(bytes.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	if size := picture.Bounds().Dx(); size <= 0 || size > qrTargetSize {
		t.Fatalf("QR image width = %d, want 1..%d", size, qrTargetSize)
	}
	if picture.Bounds().Dx() != picture.Bounds().Dy() {
		t.Fatalf("QR image is not square: %v", picture.Bounds())
	}
}

func TestRenderQRDataURLRejectsEmptyText(t *testing.T) {
	if _, err := renderQRDataURL("", qrTargetSize, qrMargin); err == nil {
		t.Fatal("empty QR text did not fail")
	}
}

func TestStateIncludesQRCodeAndHarness(t *testing.T) {
	server := newRouteServer(t, &routeChat{ready: true})
	state := server.State()
	if !strings.HasPrefix(state.QR, "data:image/png;base64,") {
		t.Fatalf("state QR = %q", state.QR)
	}
	if state.Harness != "内置聊天服务" {
		t.Fatalf("state harness = %q", state.Harness)
	}
	if state.PairingURL == "" || !strings.Contains(state.PairingURL, "#token=") {
		t.Fatalf("pairing URL = %q", state.PairingURL)
	}

	// The code is cached for the same URL instead of re-encoding on every
	// 2.5 s desktop poll.
	if again := server.State(); again.QR != state.QR {
		t.Fatal("QR image changed without a new pairing URL")
	}
}
