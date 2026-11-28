package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func repoFile(t *testing.T, name string) string {
	t.Helper()
	path := filepath.Join("..", "..", name)
	if _, err := os.Stat(path); err != nil {
		t.Fatalf("repo file %s: %v", name, err)
	}
	return path
}

func touchBinary(t *testing.T, directory, name string) string {
	t.Helper()
	path := filepath.Join(directory, name)
	if err := os.WriteFile(path, []byte("binary"), 0o755); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestStageDarwinBundleZipAndVerify(t *testing.T) {
	work := t.TempDir()
	binary := touchBinary(t, work, "AskShot")
	out := filepath.Join(work, "dist")
	bundle, err := stage(stageOptions{
		GOOS:     "darwin",
		Out:      out,
		Binary:   binary,
		Version:  "9.9.9",
		Icon:     filepath.Join(work, "missing.icns"),
		Licenses: filepath.Join("..", ".."),
	})
	if err != nil {
		t.Fatal(err)
	}
	if bundle != filepath.Join(out, "AskShot.app") {
		t.Fatalf("bundle = %s", bundle)
	}
	report, err := verify(verifyOptions{Path: bundle, Version: "9.9.9"})
	if err != nil {
		t.Fatal(err)
	}
	if !report.Executable || len(report.Licenses) != len(requiredLicenses) || report.Version != "9.9.9" {
		t.Fatalf("report = %#v", report)
	}
	archive := filepath.Join(out, "AskShot-9.9.9-mac-arm64.zip")
	if err := zipDirectory(bundle, archive); err != nil {
		t.Fatal(err)
	}
	if _, err := verify(verifyOptions{Path: bundle, Zip: archive, Version: "9.9.9"}); err != nil {
		t.Fatal(err)
	}
}

func TestStageWindowsDirectoryAndVerify(t *testing.T) {
	work := t.TempDir()
	binary := touchBinary(t, work, "AskShot.exe")
	out := filepath.Join(work, "dist")
	directory, err := stage(stageOptions{GOOS: "windows", Out: out, Binary: binary, Version: "9.9.9", Licenses: filepath.Join("..", "..")})
	if err != nil {
		t.Fatal(err)
	}
	if directory != filepath.Join(out, "AskShot") {
		t.Fatalf("directory = %s", directory)
	}
	if _, err := verify(verifyOptions{Path: directory}); err != nil {
		t.Fatal(err)
	}
	archive := filepath.Join(out, "AskShot-9.9.9-win-amd64.zip")
	if err := zipDirectory(directory, archive); err != nil {
		t.Fatal(err)
	}
	if _, err := verify(verifyOptions{Path: directory, Zip: archive}); err != nil {
		t.Fatal(err)
	}
}

func TestVerifyRejectsMissingLicense(t *testing.T) {
	work := t.TempDir()
	directory := filepath.Join(work, "AskShot")
	if err := os.MkdirAll(directory, 0o755); err != nil {
		t.Fatal(err)
	}
	touchBinary(t, directory, "AskShot.exe")
	if _, err := verify(verifyOptions{Path: directory}); err == nil {
		t.Fatal("verify accepted a directory without licenses")
	}
}

func TestRepoLicensesExist(t *testing.T) {
	for _, name := range requiredLicenses {
		if _, err := os.Stat(repoFile(t, name)); err != nil {
			t.Fatalf("license %s: %v", name, err)
		}
	}
}

func TestRenderPlistSubstitutesVersion(t *testing.T) {
	template := filepath.Join(t.TempDir(), "Info.plist")
	if err := os.WriteFile(template, []byte(`<key>CFBundleVersion</key>
            <string>1.0.0</string>
        <key>CFBundleShortVersionString</key>
            <string>1.0.0</string>`), 0o644); err != nil {
		t.Fatal(err)
	}
	rendered, err := renderPlist(template, "9.9.9")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(rendered, "9.9.9") || strings.Contains(rendered, "1.0.0") {
		t.Fatalf("rendered plist = %s", rendered)
	}
}
