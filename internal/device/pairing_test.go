package device

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func newPairingFixture(t *testing.T) (*Pairing, func(time.Duration)) {
	t.Helper()
	directory := t.TempDir()
	pairing, err := NewPairing(directory)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	pairing.mu.Lock()
	pairing.now = func() time.Time { return now }
	pairing.rotateLocked()
	pairing.mu.Unlock()
	return pairing, func(delta time.Duration) { now = now.Add(delta) }
}

func TestPairingPersistsHashesAndRevocation(t *testing.T) {
	pairing, _ := newPairingFixture(t)
	token, err := pairing.Pair(pairing.Info().Token, "测试手机", "127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}
	cookie := CookieName + "=" + token
	identity, ok := pairing.Authenticate(cookie)
	if !ok || identity.Name != "测试手机" {
		t.Fatalf("Authenticate() = %#v, %v", identity, ok)
	}
	data, err := os.ReadFile(filepath.Join(filepath.Dir(pairing.file), "devices.json"))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(data), token) {
		t.Fatal("devices.json contains the device token")
	}

	restarted, err := NewPairing(filepath.Dir(pairing.file))
	if err != nil {
		t.Fatal(err)
	}
	restarted.mu.Lock()
	restarted.now = pairing.now
	restarted.mu.Unlock()
	identity, ok = restarted.Authenticate(cookie)
	if !ok {
		t.Fatal("restarted pairing rejected the persisted cookie")
	}
	if err := restarted.Revoke(identity.ID); err != nil {
		t.Fatal(err)
	}
	if _, ok := restarted.Authenticate(cookie); ok {
		t.Fatal("revoked cookie remained valid")
	}
}

func TestPairingRotationKeepsDevicesAndExpiresCredential(t *testing.T) {
	pairing, advance := newPairingFixture(t)
	old := pairing.Info()
	token, err := pairing.Pair(old.Code, "手机", "10.0.0.2")
	if err != nil {
		t.Fatal(err)
	}
	pairing.Rotate()
	if _, ok := pairing.Authenticate(CookieName + "=" + token); !ok {
		t.Fatal("rotating the QR credential revoked a device")
	}
	if _, err := pairing.Pair(old.Token, "旧设备", "10.0.0.3"); err == nil || !strings.Contains(err.Error(), "不正确") {
		t.Fatalf("old QR credential error = %v", err)
	}
	advance(codeLifetime + time.Millisecond)
	if _, err := pairing.Pair(pairing.Info().Token, "过期测试", "10.0.0.4"); err != nil {
		// Info rotates an expired credential, so a new credential remains usable.
		t.Fatal(err)
	}
}

func TestPairingRateLimitAndSessionExpiry(t *testing.T) {
	pairing, advance := newPairingFixture(t)
	for index := 0; index < 8; index++ {
		if _, err := pairing.Pair("wrong", "", "10.0.0.5"); err == nil {
			t.Fatal("invalid credential unexpectedly succeeded")
		}
	}
	if _, err := pairing.Pair(pairing.Info().Code, "手机", "10.0.0.5"); err == nil || !strings.Contains(err.Error(), "次数过多") {
		t.Fatalf("rate limit error = %v", err)
	}
	advance(time.Minute + time.Millisecond)
	token, err := pairing.Pair(pairing.Info().Code, "手机", "10.0.0.5")
	if err != nil {
		t.Fatal(err)
	}
	advance(sessionLifetime + time.Millisecond)
	if _, ok := pairing.Authenticate(CookieName + "=" + token); ok {
		t.Fatal("expired device session remained valid")
	}
}

func TestPairingTruncatesUnicodeDeviceName(t *testing.T) {
	pairing, _ := newPairingFixture(t)
	name := strings.Repeat("手", 70)
	_, err := pairing.Pair(pairing.Info().Code, name, "127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}
	listed := pairing.List()
	if len(listed) != 1 || len([]rune(listed[0].Name)) != 60 {
		t.Fatalf("device name length = %d", len([]rune(listed[0].Name)))
	}
}
