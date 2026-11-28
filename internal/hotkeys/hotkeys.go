package hotkeys

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"

	"github.com/google/uuid"
	"github.com/kerolt/ask-shot/internal/contracts"
)

var (
	letterCode   = regexp.MustCompile(`^Key([A-Z])$`)
	digitCode    = regexp.MustCompile(`^Digit([0-9])$`)
	numpadCode   = regexp.MustCompile(`^Numpad([0-9])$`)
	functionCode = regexp.MustCompile(`^F([1-9]|1[0-9]|2[0-4])$`)
)

var modifierCodes = map[string]struct{}{
	"ControlLeft":  {},
	"ControlRight": {},
	"AltLeft":      {},
	"AltRight":     {},
	"ShiftLeft":    {},
	"ShiftRight":   {},
	"MetaLeft":     {},
	"MetaRight":    {},
	"CapsLock":     {},
}

var namedCodes = map[string]string{
	"ArrowUp":        "Up",
	"ArrowDown":      "Down",
	"ArrowLeft":      "Left",
	"ArrowRight":     "Right",
	"Space":          "Space",
	"Enter":          "Return",
	"NumpadEnter":    "Return",
	"Escape":         "Escape",
	"Tab":            "Tab",
	"Backspace":      "Backspace",
	"Delete":         "Delete",
	"Insert":         "Insert",
	"Home":           "Home",
	"End":            "End",
	"PageUp":         "PageUp",
	"PageDown":       "PageDown",
	"Minus":          "-",
	"Equal":          "=",
	"BracketLeft":    "[",
	"BracketRight":   "]",
	"Backslash":      "\\",
	"Semicolon":      ";",
	"Quote":          "'",
	"Comma":          ",",
	"Period":         ".",
	"Slash":          "/",
	"Backquote":      "`",
	"NumpadAdd":      "Plus",
	"NumpadSubtract": "-",
	"NumpadMultiply": "*",
	"NumpadDivide":   "/",
	"NumpadDecimal":  ".",
}

var displayModifiers = map[string]string{
	"Control":          "Ctrl",
	"Command":          "Cmd",
	"CommandOrControl": "Cmd/Ctrl",
	"Alt":              "Alt",
	"Shift":            "Shift",
}

var canonicalKeys = map[string]string{
	"up":        "Up",
	"down":      "Down",
	"left":      "Left",
	"right":     "Right",
	"space":     "Space",
	"return":    "Return",
	"escape":    "Escape",
	"tab":       "Tab",
	"backspace": "Backspace",
	"delete":    "Delete",
	"insert":    "Insert",
	"home":      "Home",
	"end":       "End",
	"pageup":    "PageUp",
	"pagedown":  "PageDown",
	"plus":      "Plus",
	"numlock":   "Numlock",
	"capslock":  "Capslock",
}

var validModifiers = map[string]struct{}{
	"ctrl":             {},
	"control":          {},
	"cmd":              {},
	"command":          {},
	"commandorcontrol": {},
	"cmdorctrl":        {},
	"alt":              {},
	"option":           {},
	"shift":            {},
}

// KeyEvent represents a physical keyboard event recorded by the desktop UI.
type KeyEvent struct {
	Code  string
	Key   string
	Ctrl  bool
	Alt   bool
	Shift bool
	Meta  bool
}

// Registrar abstracts global shortcut registration so configuration logic
// stays core-only and testable without a desktop event loop.
type Registrar interface {
	Register(accelerator string, callback func()) bool
	UnregisterAll()
}

// Manager persists hotkeys.json and coordinates shortcut registration.
type Manager struct {
	mu              sync.Mutex
	file            string
	bindings        []contracts.HotkeyBinding
	errors          map[string]string
	trigger         func(contracts.HotkeyBinding)
	registrar       Registrar
	existingPrompts func() []contracts.PromptInfo
}

// State returns an empty hotkey state when no manager is attached.
func State() contracts.HotkeyState {
	return contracts.HotkeyState{
		Bindings: []contracts.HotkeyBinding{},
		Prompts:  []contracts.PromptInfo{},
	}
}

// NewManager loads or initializes userData/hotkeys.json with the default
// bindings.
func NewManager(directory string, trigger func(contracts.HotkeyBinding), registrar Registrar, existingPrompts func() []contracts.PromptInfo) (*Manager, error) {
	if err := os.MkdirAll(directory, 0o700); err != nil {
		return nil, err
	}
	manager := &Manager{
		file:            filepath.Join(directory, "hotkeys.json"),
		errors:          make(map[string]string),
		trigger:         trigger,
		registrar:       registrar,
		existingPrompts: existingPrompts,
	}
	data, err := os.ReadFile(manager.file)
	if os.IsNotExist(err) {
		manager.bindings = defaultBindings()
		if err := manager.persistLocked(); err != nil {
			return nil, err
		}
		return manager, nil
	}
	if err != nil {
		return nil, err
	}

	var stored struct {
		Bindings []contracts.HotkeyBinding `json:"bindings"`
	}
	if err := json.Unmarshal(data, &stored); err != nil {
		return nil, errors.New("无法读取本地配置文件：hotkeys.json。请修复该文件后重启。")
	}
	for _, binding := range stored.Bindings {
		if binding.Hotkey != "" {
			manager.bindings = append(manager.bindings, contracts.HotkeyBinding{
				ID:       binding.ID,
				Hotkey:   binding.Hotkey,
				PromptID: binding.PromptID,
			})
		}
	}
	if stored.Bindings == nil {
		manager.bindings = defaultBindings()
		if err := manager.persistLocked(); err != nil {
			return nil, err
		}
	}
	return manager, nil
}

// NormalizeKeyName returns the canonical accelerator key token.
func NormalizeKeyName(raw string) string {
	if len(raw) <= 1 {
		return strings.ToUpper(raw)
	}
	if canonical, ok := canonicalKeys[strings.ToLower(raw)]; ok {
		return canonical
	}
	return strings.ToUpper(raw)
}

// AcceleratorFromKeyEvent converts a physical key press into an accelerator.
func AcceleratorFromKeyEvent(event KeyEvent) string {
	if _, isModifier := modifierCodes[event.Code]; isModifier {
		return ""
	}
	key, ok := codeToKey(event.Code)
	if !ok {
		return ""
	}
	modifiers := []string{}
	if event.Ctrl {
		modifiers = append(modifiers, "Control")
	}
	if event.Alt {
		modifiers = append(modifiers, "Alt")
	}
	if event.Shift {
		modifiers = append(modifiers, "Shift")
	}
	if event.Meta {
		modifiers = append(modifiers, "Command")
	}
	if len(modifiers) == 0 {
		return ""
	}
	return strings.Join(append(modifiers, key), "+")
}

// FormatAccelerator converts canonical modifier names into compact display text.
func FormatAccelerator(accelerator string) string {
	parts := strings.Split(accelerator, "+")
	for index, part := range parts {
		if display, ok := displayModifiers[part]; ok {
			parts[index] = display
		}
	}
	return strings.Join(parts, "+")
}

// ValidateAccelerator validates and normalizes an accelerator string.
func ValidateAccelerator(value string) (string, error) {
	rawParts := strings.Split(value, "+")
	parts := make([]string, 0, len(rawParts))
	for _, part := range rawParts {
		trimmed := strings.TrimSpace(part)
		if trimmed != "" {
			parts = append(parts, trimmed)
		}
	}
	if len(parts) < 2 {
		return "", errors.New("快捷键需要修饰键（如 Ctrl+Alt）加一个按键")
	}
	key := parts[len(parts)-1]
	modifiers := parts[:len(parts)-1]
	for _, modifier := range modifiers {
		if _, ok := validModifiers[strings.ToLower(modifier)]; !ok {
			return "", errors.New("修饰键只支持 Ctrl / Alt / Shift / Cmd")
		}
	}
	if _, isModifier := validModifiers[strings.ToLower(key)]; isModifier || len(key) > 12 {
		return "", errors.New("快捷键末尾应当是字母、数字或功能键（如 X、3、F5）")
	}
	normalized := make([]string, 0, len(parts))
	for _, modifier := range modifiers {
		normalized = append(normalized, normalizeModifier(modifier))
	}
	normalized = append(normalized, NormalizeKeyName(key))
	return strings.Join(normalized, "+"), nil
}

// SetRegistrar replaces the shortcut backend. The caller owns registration
// timing and should call RegisterAll afterwards; this keeps hotkeys core-only
// while the framework layer supplies the Wails implementation.
func (m *Manager) SetRegistrar(registrar Registrar) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.registrar = registrar
}

// SetTrigger replaces the callback invoked when a registered shortcut fires.
// The framework layer installs the capture-and-send pipeline here.
func (m *Manager) SetTrigger(trigger func(contracts.HotkeyBinding)) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.trigger = trigger
}

// RegisterAll registers every configured shortcut without letting one conflict
// block the remaining shortcuts.
func (m *Manager) RegisterAll() {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.registerAllLocked()
}

// UnregisterAll clears every registered shortcut.
func (m *Manager) UnregisterAll() {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.registrar != nil {
		m.registrar.UnregisterAll()
	}
}

// State returns the configured bindings with registration errors and prompts.
func (m *Manager) State() contracts.HotkeyState {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.stateLocked()
}

// UsesPrompt reports whether any binding references the prompt ID.
func (m *Manager) UsesPrompt(promptID string) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, binding := range m.bindings {
		if binding.PromptID == promptID {
			return true
		}
	}
	return false
}

// Save creates or updates one binding, persists hotkeys.json, and re-registers
// all shortcuts.
func (m *Manager) Save(id, hotkey, promptID string) (contracts.HotkeyState, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	accelerator, err := ValidateAccelerator(hotkey)
	if err != nil {
		return contracts.HotkeyState{}, err
	}
	if !m.promptExistsLocked(promptID) {
		return contracts.HotkeyState{}, errors.New("提示词不存在")
	}
	for _, binding := range m.bindings {
		if binding.ID != id && strings.EqualFold(binding.Hotkey, accelerator) {
			return contracts.HotkeyState{}, errors.New("快捷键重复：" + accelerator)
		}
	}

	original := append([]contracts.HotkeyBinding(nil), m.bindings...)
	if id != "" {
		found := false
		for index := range m.bindings {
			if m.bindings[index].ID == id {
				m.bindings[index].Hotkey = accelerator
				m.bindings[index].PromptID = promptID
				found = true
				break
			}
		}
		if !found {
			return contracts.HotkeyState{}, errors.New("快捷键不存在，请刷新")
		}
	} else {
		m.bindings = append(m.bindings, contracts.HotkeyBinding{
			ID:       uuid.NewString(),
			Hotkey:   accelerator,
			PromptID: promptID,
		})
	}
	if err := m.persistLocked(); err != nil {
		m.bindings = original
		return contracts.HotkeyState{}, err
	}
	m.registerAllLocked()
	return m.stateLocked(), nil
}

// Remove deletes a binding by ID, persists hotkeys.json, and re-registers the
// remaining shortcuts.
func (m *Manager) Remove(id string) (contracts.HotkeyState, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	original := append([]contracts.HotkeyBinding(nil), m.bindings...)
	kept := m.bindings[:0]
	for _, binding := range m.bindings {
		if binding.ID != id {
			kept = append(kept, binding)
		}
	}
	m.bindings = kept
	if err := m.persistLocked(); err != nil {
		m.bindings = original
		return contracts.HotkeyState{}, err
	}
	m.registerAllLocked()
	return m.stateLocked(), nil
}

func (m *Manager) registerAllLocked() {
	if m.registrar == nil {
		return
	}
	m.registrar.UnregisterAll()
	m.errors = make(map[string]string)
	for index := range m.bindings {
		binding := m.bindings[index]
		accelerator, err := ValidateAccelerator(binding.Hotkey)
		if err != nil {
			m.errors[binding.ID] = err.Error()
			continue
		}
		if !m.registrar.Register(accelerator, func() {
			if m.trigger != nil {
				m.trigger(binding)
			}
		}) {
			m.errors[binding.ID] = "注册失败，可能与其他应用冲突"
			continue
		}
		m.bindings[index].Hotkey = accelerator
	}
}

func (m *Manager) stateLocked() contracts.HotkeyState {
	bindings := make([]contracts.HotkeyBinding, 0, len(m.bindings))
	for _, binding := range m.bindings {
		binding.Error = m.errors[binding.ID]
		bindings = append(bindings, binding)
	}
	prompts := []contracts.PromptInfo{}
	if m.existingPrompts != nil {
		prompts = m.existingPrompts()
	}
	return contracts.HotkeyState{Bindings: bindings, Prompts: prompts}
}

func (m *Manager) promptExistsLocked(promptID string) bool {
	if m.existingPrompts == nil {
		return promptID != ""
	}
	for _, prompt := range m.existingPrompts() {
		if prompt.ID == promptID {
			return true
		}
	}
	return false
}

func (m *Manager) persistLocked() error {
	stored := make([]map[string]string, 0, len(m.bindings))
	for _, binding := range m.bindings {
		stored = append(stored, map[string]string{
			"id":       binding.ID,
			"hotkey":   binding.Hotkey,
			"promptId": binding.PromptID,
		})
	}
	encoded, err := json.MarshalIndent(map[string]any{"bindings": stored}, "", "  ")
	if err != nil {
		return err
	}
	var suffix [6]byte
	_, _ = rand.Read(suffix[:])
	temporary := fmt.Sprintf("%s.%x.tmp", m.file, suffix[:])
	if err := os.WriteFile(temporary, encoded, 0o600); err != nil {
		return err
	}
	return os.Rename(temporary, m.file)
}

func defaultBindings() []contracts.HotkeyBinding {
	return []contracts.HotkeyBinding{
		{ID: uuid.NewString(), Hotkey: "Control+Alt+X", PromptID: "ACM_hard"},
		{ID: uuid.NewString(), Hotkey: "Control+Alt+V", PromptID: "pattern_reasoning"},
	}
}

func normalizeModifier(part string) string {
	switch strings.ToLower(part) {
	case "ctrl":
		return "Control"
	case "cmd":
		return "Command"
	case "commandorcontrol", "cmdorctrl":
		return "CommandOrControl"
	case "option":
		return "Alt"
	default:
		lower := strings.ToLower(part)
		return strings.ToUpper(lower[:1]) + lower[1:]
	}
}

func codeToKey(code string) (string, bool) {
	if named, ok := namedCodes[code]; ok {
		return named, true
	}
	if match := letterCode.FindStringSubmatch(code); len(match) == 2 {
		return match[1], true
	}
	if match := digitCode.FindStringSubmatch(code); len(match) == 2 {
		return match[1], true
	}
	if match := numpadCode.FindStringSubmatch(code); len(match) == 2 {
		return "num" + match[1], true
	}
	if match := functionCode.FindStringSubmatch(code); len(match) == 2 {
		return "F" + match[1], true
	}
	return "", false
}
