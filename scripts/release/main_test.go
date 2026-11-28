package main

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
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

func TestWriteChecksumsSelectsUpdateArtifacts(t *testing.T) {
	directory := t.TempDir()
	artifacts := []string{
		"AskShot-9.9.9-mac-arm64.zip",
		"AskShot-9.9.9-win-amd64.exe",
	}
	ignored := []string{
		"AskShot-9.9.9-mac-arm64.dmg",
		"AskShot-9.9.9-win-amd64-setup.exe",
		"AskShot-9.9.9-win-amd64.zip",
		"notes.txt",
	}
	for _, name := range append(append([]string{}, artifacts...), ignored...) {
		if err := os.WriteFile(filepath.Join(directory, name), []byte(name), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	target := filepath.Join(directory, "SHA256SUMS")
	count, err := writeChecksums(directory, target)
	if err != nil {
		t.Fatal(err)
	}
	if count != len(artifacts) {
		t.Fatalf("count = %d, want %d", count, len(artifacts))
	}
	data, err := os.ReadFile(target)
	if err != nil {
		t.Fatal(err)
	}
	listing := string(data)
	for _, name := range artifacts {
		digest := sha256.Sum256([]byte(name))
		line := fmt.Sprintf("%x  %s", digest, name)
		if !strings.Contains(listing, line) {
			t.Fatalf("SHA256SUMS missing %q:\n%s", line, listing)
		}
	}
	for _, name := range ignored {
		if strings.Contains(listing, name) {
			t.Fatalf("SHA256SUMS unexpectedly lists %s:\n%s", name, listing)
		}
	}
}

func TestWriteChecksumsRejectsEmptyDirectory(t *testing.T) {
	if _, err := writeChecksums(t.TempDir(), filepath.Join(t.TempDir(), "SHA256SUMS")); err == nil {
		t.Fatal("writeChecksums accepted a directory without update artifacts")
	}
}

func TestRenderWinInfoSubstitutesVersion(t *testing.T) {
	template := filepath.Join(t.TempDir(), "info.json")
	if err := os.WriteFile(template, []byte(`{
		"fixed": {"file_version": "1.0.0", "product_version": "1.0.0"},
		"info": {"0409": {"FileVersion": "1.0.0", "ProductVersion": "1.0.0"}}
	}`), 0o644); err != nil {
		t.Fatal(err)
	}
	rendered, err := renderWinInfo(template, "3.0.0")
	if err != nil {
		t.Fatal(err)
	}
	var document map[string]any
	if err := json.Unmarshal(rendered, &document); err != nil {
		t.Fatal(err)
	}
	fixed := document["fixed"].(map[string]any)
	if fixed["file_version"] != "3.0.0" || fixed["product_version"] != "3.0.0" {
		t.Fatalf("fixed = %#v", fixed)
	}
	info := document["info"].(map[string]any)["0409"].(map[string]any)
	if info["FileVersion"] != "3.0.0" || info["ProductVersion"] != "3.0.0" {
		t.Fatalf("info = %#v", info)
	}
	if strings.Contains(string(rendered), "1.0.0") {
		t.Fatalf("rendered info still has the placeholder version: %s", rendered)
	}
}
