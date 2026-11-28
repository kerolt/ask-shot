package shell

import (
	"context"
	"errors"
	"io"
	"path/filepath"
	"strings"
	"testing"

	"github.com/wailsapp/wails/v3/pkg/updater"
	"github.com/wailsapp/wails/v3/pkg/updater/providers/github"
)

func TestAskShotAssetPicksOnlyInPlaceArtifacts(t *testing.T) {
	assets := []github.ReleaseAsset{
		{Name: "AskShot-3.1.0-mac-arm64.dmg"},
		{Name: "AskShot-3.1.0-mac-arm64.zip"},
		{Name: "AskShot-3.1.0-win-amd64-setup.exe"},
		{Name: "AskShot-3.1.0-win-amd64.zip"},
		{Name: "AskShot-3.1.0-win-amd64.exe"},
		{Name: "SHA256SUMS"},
	}
	cases := []struct {
		platform string
		arch     string
		want     string
	}{
		{"darwin", "arm64", "AskShot-3.1.0-mac-arm64.zip"},
		// The macOS Makefile names Intel artifacts with uname -m.
		{"darwin", "amd64", ""},
		{"windows", "amd64", "AskShot-3.1.0-win-amd64.exe"},
		{"linux", "amd64", ""},
	}
	for _, testCase := range cases {
		index := askShotAsset(updater.CheckRequest{Platform: testCase.platform, Arch: testCase.arch}, assets)
		if testCase.want == "" {
			if index != -1 {
				t.Fatalf("%s/%s picked %q", testCase.platform, testCase.arch, assets[index].Name)
			}
			continue
		}
		if index < 0 || assets[index].Name != testCase.want {
			t.Fatalf("%s/%s picked %d, want %q", testCase.platform, testCase.arch, index, testCase.want)
		}
	}
}

func TestAskShotAssetMatchesIntelMacNaming(t *testing.T) {
	assets := []github.ReleaseAsset{{Name: "AskShot-3.1.0-mac-x86_64.zip"}}
	if index := askShotAsset(updater.CheckRequest{Platform: "darwin", Arch: "amd64"}, assets); index != 0 {
		t.Fatalf("index = %d, want 0", index)
	}
}

func TestUpdateAssetSuffixRejectsOtherPlatforms(t *testing.T) {
	if _, ok := updateAssetSuffix("linux", "amd64"); ok {
		t.Fatal("linux must not resolve an update artifact")
	}
}

func TestReleaseVersionPattern(t *testing.T) {
	for _, value := range []string{"3.0.0", "10.20.30"} {
		if !releaseVersionPattern.MatchString(value) {
			t.Fatalf("%q should be accepted", value)
		}
	}
	for _, value := range []string{"", "dev", "v3.0.0", "3.0", "3.0.0-beta"} {
		if releaseVersionPattern.MatchString(value) {
			t.Fatalf("%q should be rejected", value)
		}
	}
}

func TestUpdateStateReportsProgressAndNotes(t *testing.T) {
	app := &App{
		version:       "3.0.0",
		updateStatus:  updateStatusDownload,
		updateRelease: &updater.Release{Version: "3.1.0", Notes: "修复内容"},
		updateProgress: updater.Progress{
			Written: 50,
			Total:   200,
		},
	}
	state := app.updateState()
	if state.CurrentVersion != "3.0.0" || state.Version != "3.1.0" {
		t.Fatalf("state versions = %#v", state)
	}
	if state.Progress != 25 {
		t.Fatalf("progress = %d, want 25", state.Progress)
	}
	if !state.CanUpdate {
		t.Fatal("CanUpdate should be true for a versioned build")
	}
	if state.Notes != "修复内容" {
		t.Fatalf("notes = %q", state.Notes)
	}
}

func TestUpdateStateClampsProgressAndTruncatesNotes(t *testing.T) {
	app := &App{
		version:        "3.0.0",
		updateStatus:   updateStatusReady,
		updateRelease:  &updater.Release{Notes: strings.Repeat("长", updateNotesLimit+10)},
		updateProgress: updater.Progress{Written: 500, Total: 200},
	}
	state := app.updateState()
	if state.Progress != 100 {
		t.Fatalf("progress = %d, want 100", state.Progress)
	}
	if len([]rune(state.Notes)) != updateNotesLimit+1 || !strings.HasSuffix(state.Notes, "…") {
		t.Fatalf("notes length = %d", len([]rune(state.Notes)))
	}
}

func TestUpdateTargetDirectory(t *testing.T) {
	cases := []struct {
		goos       string
		executable string
		want       string
		ok         bool
	}{
		{"darwin", "/Applications/AskShot.app/Contents/MacOS/AskShot", filepath.FromSlash("/Applications"), true},
		{"darwin", "/tmp/AskShot", "", false},
		{"windows", "C:/Users/me/AppData/Local/Programs/AskShot/AskShot.exe", filepath.FromSlash("C:/Users/me/AppData/Local/Programs/AskShot"), true},
	}
	for _, testCase := range cases {
		got, ok := updateTargetDirectory(testCase.goos, testCase.executable)
		if ok != testCase.ok || got != testCase.want {
			t.Fatalf("updateTargetDirectory(%q, %q) = %q, %v; want %q, %v", testCase.goos, testCase.executable, got, ok, testCase.want, testCase.ok)
		}
	}
}

func TestWritableDirectory(t *testing.T) {
	if err := writableDirectory(t.TempDir()); err != nil {
		t.Fatalf("temp dir should be writable: %v", err)
	}
	if err := writableDirectory(filepath.Join(t.TempDir(), "missing")); !errors.Is(err, errUpdateLocation) {
		t.Fatalf("missing dir err = %v", err)
	}
}

func TestFriendlyUpdateErrorKeepsActionableCases(t *testing.T) {
	cases := map[string]string{
		"github: release v3.1.0 has no asset for darwin/arm64": "当前平台",
		"checksum mismatch":          "校验失败",
		"load checksum sidecar: 404": "缺少 SHA256SUMS",
		"context deadline exceeded":  "无法连接更新服务器",
		"":                           "更新失败",
	}
	for input, want := range cases {
		if got := friendlyUpdateError(input); !strings.Contains(got, want) {
			t.Fatalf("friendlyUpdateError(%q) = %q, want substring %q", input, got, want)
		}
	}
}

type stubProvider struct {
	release *updater.Release
}

func (p stubProvider) Name() string { return "stub" }

func (p stubProvider) Check(context.Context, updater.CheckRequest) (*updater.Release, error) {
	return p.release, nil
}

func (p stubProvider) Download(context.Context, *updater.Release, io.Writer, func(int64, int64)) error {
	return nil
}

func TestVerifiedProviderRejectsMissingDigest(t *testing.T) {
	provider := verifiedProvider{Provider: stubProvider{release: &updater.Release{Version: "3.1.0"}}}
	if _, err := provider.Check(context.Background(), updater.CheckRequest{}); !errors.Is(err, errMissingChecksum) {
		t.Fatalf("err = %v, want errMissingChecksum", err)
	}
}

func TestVerifiedProviderAcceptsDigest(t *testing.T) {
	release := &updater.Release{
		Version:      "3.1.0",
		Verification: &updater.Verification{DigestAlgo: "sha256", Digest: []byte("digest")},
	}
	provider := verifiedProvider{Provider: stubProvider{release: release}}
	got, err := provider.Check(context.Background(), updater.CheckRequest{})
	if err != nil {
		t.Fatal(err)
	}
	if got != release {
		t.Fatal("Check returned a different release")
	}
}
