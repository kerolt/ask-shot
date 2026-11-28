package obs

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCoreDependencyBoundary(t *testing.T) {
	root, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	for _, packageName := range []string{"chat", "gateway", "device", "capture", "config", "hotkeys", "contracts", "msg", "obs"} {
		packageDir := filepath.Join(root, "..", packageName)
		entries, err := os.ReadDir(packageDir)
		if err != nil {
			t.Fatal(err)
		}
		for _, entry := range entries {
			if entry.IsDir() || filepath.Ext(entry.Name()) != ".go" || strings.HasSuffix(entry.Name(), "_test.go") {
				continue
			}
			path := filepath.Join(packageDir, entry.Name())
			data, err := os.ReadFile(path)
			if err != nil {
				t.Fatal(err)
			}
			content := string(data)
			if containsAny(content, "github.com/wailsapp/wails/v3", "internal/shell") {
				t.Errorf("core package %s imports a shell dependency in %s", packageName, entry.Name())
			}
		}
	}
}

func containsAny(value string, needles ...string) bool {
	for _, needle := range needles {
		if strings.Contains(value, needle) {
			return true
		}
	}
	return false
}
