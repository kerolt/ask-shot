package device

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/kerolt/ask-shot/internal/contracts"
)

// CookieName is the HttpOnly device session cookie used by the phone pages.
const CookieName = "snap_device"
const sessionLifetime = 30 * 24 * time.Hour
const codeLifetime = 10 * time.Minute

type storedDevice struct {
	ID        string `json:"id"`
	TokenHash string `json:"tokenHash"`
	Name      string `json:"name"`
	CreatedAt int64  `json:"createdAt"`
	LastSeen  int64  `json:"lastSeen"`
}

// Pairing manages the short-lived QR credential and persisted device sessions.
type Pairing struct {
	mu       sync.Mutex
	file     string
	devices  []storedDevice
	token    string
	code     string
	expires  time.Time
	now      func() time.Time
	attempts map[string][]time.Time
}

// NewPairing loads persisted device hashes and creates the initial QR credential.
func NewPairing(directory string) (*Pairing, error) {
	pairing := &Pairing{
		file:     filepath.Join(directory, "devices.json"),
		now:      time.Now,
		attempts: make(map[string][]time.Time),
	}
	if data, err := os.ReadFile(pairing.file); err == nil {
		if err := json.Unmarshal(data, &pairing.devices); err != nil {
			return nil, fmt.Errorf("read devices.json: %w", err)
		}
	} else if !os.IsNotExist(err) {
		return nil, err
	}
	pairing.expireLocked()
	pairing.rotateLocked()
	return pairing, nil
}

// Info returns the active QR credential, rotating it after expiry.
func (p *Pairing) Info() contracts.PairingInfo {
	p.mu.Lock()
	defer p.mu.Unlock()
	if !p.now().Before(p.expires) {
		p.rotateLocked()
	}
	return contracts.PairingInfo{Token: p.token, Code: p.code, ExpiresAt: p.expires.UnixMilli()}
}

// Rotate replaces the QR credential without invalidating device sessions.
func (p *Pairing) Rotate() contracts.PairingInfo {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.rotateLocked()
	return contracts.PairingInfo{Token: p.token, Code: p.code, ExpiresAt: p.expires.UnixMilli()}
}

// Pair validates a QR credential and persists only the new device token hash.
func (p *Pairing) Pair(credential, name, address string) (string, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.expireLocked()
	if len(credential) == 0 || len(credential) > 100 {
		return "", errors.New("连接码格式不正确")
	}
	if !p.allowedLocked(address) {
		return "", errors.New("尝试次数过多，请一分钟后再试")
	}
	valid := p.now().Before(p.expires) && (constantEqual(credential, p.token) || constantEqual(credential, p.code))
	if !valid {
		p.recordAttemptLocked(address)
		return "", errors.New("连接码不正确或已过期，请查看电脑 App")
	}
	if len(p.devices) >= 8 {
		return "", errors.New("最多连接 8 台设备，请先在电脑 App 移除旧设备")
	}
	token, err := randomToken()
	if err != nil {
		return "", err
	}
	now := p.now().UnixMilli()
	p.devices = append(p.devices, storedDevice{
		ID:        newID(),
		TokenHash: hash(token),
		Name:      truncate(name, "手机浏览器", 60),
		CreatedAt: now,
		LastSeen:  now,
	})
	if err := p.persistLocked(); err != nil {
		p.devices = p.devices[:len(p.devices)-1]
		return "", err
	}
	return token, nil
}

// Authenticate validates a device cookie and refreshes its last-seen timestamp.
func (p *Pairing) Authenticate(cookie string) (contracts.DeviceInfo, bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	token := cookieValue(cookie)
	if token == "" || len(token) > 100 {
		return contracts.DeviceInfo{}, false
	}
	now := p.now()
	for index := range p.devices {
		device := &p.devices[index]
		if now.Sub(time.UnixMilli(device.LastSeen)) >= sessionLifetime || !constantEqual(device.TokenHash, hash(token)) {
			continue
		}
		if now.Sub(time.UnixMilli(device.LastSeen)) > 15*time.Second {
			device.LastSeen = now.UnixMilli()
			_ = p.persistLocked()
		}
		return publicDevice(*device), true
	}
	return contracts.DeviceInfo{}, false
}

// List returns public device metadata without session tokens or hashes.
func (p *Pairing) List() []contracts.DeviceInfo {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.expireLocked()
	result := make([]contracts.DeviceInfo, 0, len(p.devices))
	for _, device := range p.devices {
		result = append(result, publicDevice(device))
	}
	return result
}

// Revoke removes one device session from durable storage.
func (p *Pairing) Revoke(id string) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	original := append([]storedDevice(nil), p.devices...)
	kept := p.devices[:0]
	for _, device := range p.devices {
		if device.ID != id {
			kept = append(kept, device)
		}
	}
	p.devices = kept
	if err := p.persistLocked(); err != nil {
		p.devices = original
		return err
	}
	return nil
}

func (p *Pairing) rotateLocked() {
	token, _ := randomToken()
	codeNumber, _ := rand.Int(rand.Reader, big.NewInt(1000000))
	p.token = token
	p.code = fmt.Sprintf("%06d", codeNumber.Int64())
	p.expires = p.now().Add(codeLifetime)
}

func (p *Pairing) expireLocked() {
	cutoff := p.now().Add(-sessionLifetime).UnixMilli()
	kept := p.devices[:0]
	for _, device := range p.devices {
		if device.LastSeen >= cutoff {
			kept = append(kept, device)
		}
	}
	p.devices = kept
}

func (p *Pairing) allowedLocked(address string) bool {
	now := p.now()
	for key, values := range p.attempts {
		kept := values[:0]
		for _, value := range values {
			if now.Sub(value) < time.Minute {
				kept = append(kept, value)
			}
		}
		if len(kept) == 0 {
			delete(p.attempts, key)
		} else {
			p.attempts[key] = kept
		}
	}
	return len(p.attempts[address]) < 8 && len(p.attempts["*"]) < 40
}

func (p *Pairing) recordAttemptLocked(address string) {
	now := p.now()
	p.attempts[address] = append(p.attempts[address], now)
	p.attempts["*"] = append(p.attempts["*"], now)
}

func (p *Pairing) persistLocked() error {
	if err := os.MkdirAll(filepath.Dir(p.file), 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(p.devices, "", "  ")
	if err != nil {
		return err
	}
	temporary := p.file + ".tmp"
	if err := os.WriteFile(temporary, data, 0o600); err != nil {
		return err
	}
	return os.Rename(temporary, p.file)
}

func publicDevice(device storedDevice) contracts.DeviceInfo {
	return contracts.DeviceInfo{ID: device.ID, Name: device.Name, CreatedAt: device.CreatedAt, LastSeen: device.LastSeen}
}

func randomToken() (string, error) {
	buffer := make([]byte, 32)
	if _, err := rand.Read(buffer); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(buffer), nil
}

func newID() string {
	token, _ := randomToken()
	return token[:16]
}

func hash(value string) string {
	digest := sha256.Sum256([]byte(value))
	return fmt.Sprintf("%x", digest[:])
}

func constantEqual(left, right string) bool {
	if len(left) != len(right) {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(left), []byte(right)) == 1
}

func cookieValue(header string) string {
	for _, item := range strings.Split(header, ";") {
		parts := strings.SplitN(strings.TrimSpace(item), "=", 2)
		if len(parts) == 2 && parts[0] == CookieName {
			return parts[1]
		}
	}
	return ""
}

func truncate(value, fallback string, max int) string {
	value = strings.TrimSpace(value)
	if value == "" {
		value = fallback
	}
	runes := []rune(value)
	if len(runes) > max {
		return string(runes[:max])
	}
	return value
}
