package shell

import (
	"archive/zip"
	"io"
	"os"
	"strings"
	"testing"

	"github.com/kerolt/ask-shot/internal/config"
	"github.com/kerolt/ask-shot/internal/obs"
)

func TestExportDiagnosticsAvoidsSecrets(t *testing.T) {
	cfg := config.Config{DataDir: t.TempDir()}
	logger, err := obs.Init(cfg.DataDir)
	if err != nil {
		t.Fatal(err)
	}
	defer logger.Close()

	bridge := NewDiagnosticBridge(cfg, logger, nil, nil, func() obs.DoctorReport {
		return obs.DoctorReport{Checks: []obs.DoctorCheck{{Name: "userdata", Status: "pass", Message: "ok"}}}
	})
	bridge.owner = &App{}

	path, err := bridge.ExportDiagnostics()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Remove(path) })

	archive, err := zip.OpenReader(path)
	if err != nil {
		t.Fatal(err)
	}
	defer archive.Close()

	names := map[string]bool{}
	for _, entry := range archive.File {
		names[entry.Name] = true
		reader, err := entry.Open()
		if err != nil {
			t.Fatal(err)
		}
		data, err := io.ReadAll(reader)
		_ = reader.Close()
		if err != nil {
			t.Fatal(err)
		}
		lower := strings.ToLower(string(data))
		for _, forbidden := range []string{"apikey", "bearer ", "token=", "set-cookie", `"image"`} {
			if strings.Contains(lower, forbidden) {
				t.Errorf("archive entry %s contains %q", entry.Name, forbidden)
			}
		}
	}
	for _, required := range []string{"doctor.json", "doctor.txt", "system.json", "settings-summary.json"} {
		if !names[required] {
			t.Errorf("archive is missing %s", required)
		}
	}
}
