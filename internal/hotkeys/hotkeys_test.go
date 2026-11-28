package hotkeys

import (
	"slices"
	"strings"
	"testing"

	"github.com/kerolt/ask-shot/internal/contracts"
)

type recordingRegistrar struct {
	fail       string
	registered []string
	cleared    int
}

func (r *recordingRegistrar) Register(accelerator string, _ func()) bool {
	if r.fail != "" && strings.Contains(strings.ToLower(accelerator), r.fail) {
		return false
	}
	r.registered = append(r.registered, accelerator)
	return true
}

func (r *recordingRegistrar) UnregisterAll() {
	r.cleared++
	r.registered = r.registered[:0]
}

func testPrompts() []contracts.PromptInfo {
	return []contracts.PromptInfo{
		{ID: "ACM_hard", Name: "ACM"},
		{ID: "pattern_reasoning", Name: "图形推理"},
		{ID: "xingce", Name: "行测"},
		{ID: "coding", Name: "代码"},
	}
}

func TestAcceleratorConversionAndValidation(t *testing.T) {
	if got := AcceleratorFromKeyEvent(KeyEvent{Code: "KeyX", Ctrl: true, Alt: true}); got != "Control+Alt+X" {
		t.Fatalf("AcceleratorFromKeyEvent(KeyX) = %q", got)
	}
	if got := AcceleratorFromKeyEvent(KeyEvent{Code: "ArrowUp", Meta: true}); got != "Command+Up" {
		t.Fatalf("AcceleratorFromKeyEvent(ArrowUp) = %q", got)
	}
	if got := AcceleratorFromKeyEvent(KeyEvent{Code: "KeyA"}); got != "" {
		t.Fatalf("unmodified key = %q", got)
	}
	if got, err := ValidateAccelerator("ctrl+alt+up"); err != nil || got != "Control+Alt+Up" {
		t.Fatalf("ValidateAccelerator() = %q, %v", got, err)
	}
	if _, err := ValidateAccelerator("Meta+X"); err == nil {
		t.Fatal("unsupported modifier was accepted")
	}
	if got := FormatAccelerator("Control+Alt+X"); got != "Ctrl+Alt+X" {
		t.Fatalf("FormatAccelerator() = %q", got)
	}
}

func TestManagerPersistsBindingsAndIsolatesRegistrationConflicts(t *testing.T) {
	directory := t.TempDir()
	registrar := &recordingRegistrar{}
	manager, err := NewManager(directory, nil, registrar, testPrompts)
	if err != nil {
		t.Fatal(err)
	}
	manager.RegisterAll()
	if len(manager.State().Bindings) != 2 || !slices.Contains(registrar.registered, "Control+Alt+X") {
		t.Fatalf("initial bindings = %#v, registered = %#v", manager.State().Bindings, registrar.registered)
	}

	state, err := manager.Save("", "Ctrl+Alt+S", "xingce")
	if err != nil || len(state.Bindings) != 3 {
		t.Fatalf("Save() = %#v, %v", state, err)
	}
	if _, err := manager.Save("", "ctrl+alt+s", "coding"); err == nil {
		t.Fatal("duplicate shortcut was accepted")
	}
	if _, err := manager.Save("", "Ctrl+Alt+K", "missing"); err == nil {
		t.Fatal("unknown prompt was accepted")
	}

	conflicting := &recordingRegistrar{fail: "+x"}
	reopened, err := NewManager(directory, nil, conflicting, testPrompts)
	if err != nil {
		t.Fatal(err)
	}
	reopened.RegisterAll()
	errors := 0
	for _, binding := range reopened.State().Bindings {
		if binding.Error != "" {
			errors++
		}
	}
	if errors != 1 || !slices.Contains(conflicting.registered, "Control+Alt+V") {
		t.Fatalf("conflict state = %#v, registered = %#v", reopened.State().Bindings, conflicting.registered)
	}
}
