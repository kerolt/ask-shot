package shell

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"time"

	"github.com/kerolt/ask-shot/internal/contracts"
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/updater"
	"github.com/wailsapp/wails/v3/pkg/updater/providers/github"
)

// Update source and artifact rules. The release workflow publishes a macOS
// zip whose only top-level entry is AskShot.app and a bare Windows exe; both
// are swapped in place by the Wails updater helper.
const (
	updateRepository       = "kerolt/ask-shot"
	updateChecksumsAsset   = "SHA256SUMS"
	updateEventName        = "update"
	updateOpenEventName    = "update-open"
	updateCheckTimeout     = 20 * time.Second
	updateNotesLimit       = 4000
	updateStatusDisabled   = "disabled"
	updateStatusIdle       = "idle"
	updateStatusChecking   = "checking"
	updateStatusUpToDate   = "up-to-date"
	updateStatusAvailable  = "available"
	updateStatusDownload   = "downloading"
	updateStatusVerifying  = "verifying"
	updateStatusInstalling = "installing"
	updateStatusReady      = "ready"
	updateStatusError      = "error"
)

var releaseVersionPattern = regexp.MustCompile(`^\d+\.\d+\.\d+$`)

var errMissingChecksum = errors.New("release has no SHA-256 checksum")

// verifiedProvider fails closed when the release source has no digest for the
// selected artifact. The GitHub provider silently leaves Verification empty
// when SHA256SUMS exists but names another file, which would install an
// unverified binary.
type verifiedProvider struct {
	updater.Provider
}

func (p verifiedProvider) Check(ctx context.Context, req updater.CheckRequest) (*updater.Release, error) {
	release, err := p.Provider.Check(ctx, req)
	if err != nil || release == nil {
		return release, err
	}
	if release.Verification == nil || len(release.Verification.Digest) == 0 {
		return nil, errMissingChecksum
	}
	return release, nil
}

// HandleUpdateHelper lets a Wails updater helper child finish the binary swap
// before AskShot opens SQLite or binds the gateway port. main.go calls it
// before any other startup work; it exits the process when the child was
// spawned with WAILS_UPDATER_HELPER=1 and returns immediately otherwise.
func HandleUpdateHelper() { updater.HandleHelperMode() }

// initUpdater wires the built-in Wails updater. Development builds and
// unversioned binaries stay disabled: the GitHub provider compares semver and
// a "dev" version would either crash the flow or report a false update.
func (a *App) initUpdater() {
	a.setUpdateStatus(updateStatusDisabled, "")
	if a.application == nil {
		return
	}
	if !releaseVersionPattern.MatchString(a.version) {
		a.loggerInfo("update", "update.disabled", "开发模式不检查更新", map[string]any{"version": a.version})
		return
	}
	provider, err := github.New(github.Config{
		Repository:    updateRepository,
		ChecksumAsset: updateChecksumsAsset,
		AssetMatcher:  askShotAsset,
	})
	if err != nil {
		a.loggerInfo("update", "update.disabled", "更新源配置无效", map[string]any{"err": err})
		return
	}
	if err := a.application.Updater.Init(updater.Config{
		CurrentVersion: a.version,
		Providers:      []updater.Provider{verifiedProvider{Provider: provider}},
		Window:         updater.WindowNone,
	}); err != nil {
		a.loggerInfo("update", "update.disabled", "更新模块启动失败", map[string]any{"err": err})
		return
	}
	a.setUpdateStatus(updateStatusIdle, "")
	a.subscribeUpdateEvents()
	a.loggerInfo("update", "update.ready", "更新模块已就绪", map[string]any{
		"version":    a.version,
		"repository": updateRepository,
	})
}

// askShotAsset picks the update artifact for the running platform. The default
// Wails matcher expects "darwin"/"windows" in the filename and would also
// consider the NSIS setup executable; AskShot publishes mac-/win- names.
func askShotAsset(req updater.CheckRequest, assets []github.ReleaseAsset) int {
	suffix, ok := updateAssetSuffix(req.Platform, req.Arch)
	if !ok {
		return -1
	}
	for index, asset := range assets {
		name := strings.ToLower(asset.Name)
		if strings.Contains(name, "-setup") || strings.Contains(name, "-installer") {
			continue
		}
		if strings.HasSuffix(name, suffix) {
			return index
		}
	}
	return -1
}

// updateAssetSuffix maps the runtime platform to the release asset naming
// scheme. The macOS Makefile uses uname -m, which prints x86_64 on Intel.
func updateAssetSuffix(platform, arch string) (string, bool) {
	switch platform {
	case "darwin":
		if arch == "amd64" {
			arch = "x86_64"
		}
		return "-mac-" + arch + ".zip", true
	case "windows":
		return "-win-" + arch + ".exe", true
	default:
		return "", false
	}
}

func (a *App) subscribeUpdateEvents() {
	onRelease := func(status string) func(*application.CustomEvent) {
		return func(event *application.CustomEvent) {
			a.setUpdateRelease(status, eventRelease(event))
		}
	}
	a.application.Event.On(updater.EventCheckStarted, func(*application.CustomEvent) {
		a.setUpdateStatus(updateStatusChecking, "")
	})
	a.application.Event.On(updater.EventNoUpdate, func(*application.CustomEvent) {
		a.setUpdateRelease(updateStatusUpToDate, nil)
	})
	a.application.Event.On(updater.EventUpdateAvailable, onRelease(updateStatusAvailable))
	a.application.Event.On(updater.EventDownloadStarted, onRelease(updateStatusDownload))
	a.application.Event.On(updater.EventDownloadProgress, func(event *application.CustomEvent) {
		progress, ok := event.Data.(updater.Progress)
		if !ok {
			return
		}
		a.setUpdateProgress(progress)
	})
	a.application.Event.On(updater.EventVerifying, onRelease(updateStatusVerifying))
	a.application.Event.On(updater.EventInstalling, onRelease(updateStatusInstalling))
	a.application.Event.On(updater.EventUpdateReady, onRelease(updateStatusReady))
	a.application.Event.On(updater.EventError, func(event *application.CustomEvent) {
		info, ok := event.Data.(updater.ErrorInfo)
		if !ok {
			a.setUpdateStatus(updateStatusError, "更新失败")
			return
		}
		a.setUpdateStatus(updateStatusError, friendlyUpdateError(info.Message))
		a.loggerInfo("update", "update.error", "更新失败", map[string]any{
			"stage":   string(info.Stage),
			"message": friendlyUpdateError(info.Message),
		})
	})
}

// eventRelease reads the pointer payload shared by the release-shaped events.
func eventRelease(event *application.CustomEvent) *updater.Release {
	release, _ := event.Data.(*updater.Release)
	return release
}

func (a *App) setUpdateStatus(status, message string) {
	a.updateMu.Lock()
	a.updateStatus = status
	a.updateError = message
	a.updateRevision++
	if status == updateStatusChecking || status == updateStatusUpToDate {
		a.updateRelease = nil
		a.updateProgress = updater.Progress{}
	}
	a.updateMu.Unlock()
	a.emitUpdateState()
}

func (a *App) setUpdateRelease(status string, release *updater.Release) {
	a.updateMu.Lock()
	a.updateStatus = status
	a.updateRelease = release
	a.updateError = ""
	a.updateRevision++
	if status == updateStatusDownload {
		a.updateProgress = updater.Progress{}
	}
	a.updateMu.Unlock()
	a.emitUpdateState()
}

func (a *App) setUpdateProgress(progress updater.Progress) {
	a.updateMu.Lock()
	a.updateStatus = updateStatusDownload
	a.updateProgress = progress
	a.updateRevision++
	a.updateMu.Unlock()
	a.emitUpdateState()
}

func (a *App) emitUpdateState() {
	if a.application == nil {
		return
	}
	a.application.Event.Emit(updateEventName, a.updateState())
}

// updateState returns the snapshot shared by the bridge and the update event.
func (a *App) updateState() contracts.UpdateState {
	a.updateMu.Lock()
	release := a.updateRelease
	progress := a.updateProgress
	state := contracts.UpdateState{
		CurrentVersion: a.version,
		Status:         a.updateStatus,
		Error:          a.updateError,
		Downloaded:     progress.Written,
		Total:          progress.Total,
		CanUpdate:      a.updateStatus != updateStatusDisabled,
		Revision:       a.updateRevision,
	}
	if release != nil {
		state.Version = release.Version
		state.Notes = truncateNotes(release.Notes)
		state.PublishedAt = release.PublishedAt.Unix()
	}
	if progress.Total > 0 {
		state.Progress = int(progress.Written * 100 / progress.Total)
		if state.Progress < 0 {
			state.Progress = 0
		}
		if state.Progress > 100 {
			state.Progress = 100
		}
	}
	a.updateMu.Unlock()
	return state
}

func truncateNotes(notes string) string {
	trimmed := strings.TrimSpace(notes)
	if len([]rune(trimmed)) <= updateNotesLimit {
		return trimmed
	}
	runes := []rune(trimmed)
	return strings.TrimSpace(string(runes[:updateNotesLimit])) + "…"
}

// friendlyUpdateError keeps raw updater text out of the UI while preserving
// the actionable distinctions (no build for this platform, offline, server).
func friendlyUpdateError(message string) string {
	trimmed := strings.TrimSpace(message)
	switch {
	case trimmed == "":
		return "更新失败，请稍后重试。"
	case strings.Contains(trimmed, "no asset for"):
		return "这个版本还没有为当前平台提供更新包，请从发布页手动下载。"
	case strings.Contains(trimmed, "no SHA-256 checksum"),
		strings.Contains(trimmed, "load checksum sidecar"):
		return "这个版本缺少 SHA256SUMS，已停止更新。请从发布页手动下载。"
	case strings.Contains(trimmed, "checksum"):
		return "更新包校验失败，已停止安装。请重试或从发布页手动下载。"
	case strings.Contains(trimmed, "context deadline exceeded"),
		strings.Contains(trimmed, "no such host"),
		strings.Contains(trimmed, "connection refused"),
		strings.Contains(trimmed, "network is unreachable"),
		strings.Contains(trimmed, "TLS handshake"):
		return "无法连接更新服务器，请检查网络后重试。"
	case strings.Contains(trimmed, "rate limit"), strings.Contains(trimmed, "403"):
		return "更新服务器暂时不可用（GitHub API 限流），请稍后重试。"
	case strings.Contains(trimmed, "spawn helper"):
		return "无法启动更新程序，请从发布页手动下载。"
	default:
		return "更新失败：" + trimmed
	}
}

// checkUpdate runs one manual check. Errors are also published as update
// events, so the returned state carries the message instead of an error the
// UI would have to unwrap.
func (a *App) checkUpdate() contracts.UpdateState {
	if a.application == nil || !a.updatesEnabled() {
		return a.updateState()
	}
	a.updateMu.Lock()
	status := a.updateStatus
	a.updateMu.Unlock()
	switch status {
	case updateStatusChecking, updateStatusDownload, updateStatusVerifying, updateStatusInstalling, updateStatusReady:
		return a.updateState()
	}
	ctx, cancel := context.WithTimeout(context.Background(), updateCheckTimeout)
	defer cancel()
	release, err := a.application.Updater.Check(ctx)
	a.settleUpdateCheck(release, err)
	if err != nil {
		// EventError already stored a friendly message; this covers a failed
		// emission path without duplicating it.
		if a.updateState().Error == "" {
			a.setUpdateStatus(updateStatusError, friendlyUpdateError(err.Error()))
		}
	}
	return a.updateState()
}

// settleUpdateCheck writes the check result into the snapshot before the call
// returns. The updater reports the same result through events on their own
// goroutines, so without this the caller could hand the window a stale
// "checking" snapshot that then overwrites the fresher state.
func (a *App) settleUpdateCheck(release *updater.Release, err error) {
	a.updateMu.Lock()
	if a.updateStatus != updateStatusChecking {
		// An event handler already moved past checking (or a download started).
		a.updateMu.Unlock()
		return
	}
	switch {
	case err != nil:
		a.updateStatus = updateStatusError
		a.updateError = friendlyUpdateError(err.Error())
	case release != nil:
		a.updateStatus = updateStatusAvailable
		a.updateRelease = release
		a.updateError = ""
	default:
		a.updateStatus = updateStatusUpToDate
		a.updateRelease = nil
		a.updateError = ""
	}
	a.updateRevision++
	a.updateMu.Unlock()
	a.emitUpdateState()
}

// installUpdate downloads, verifies and stages the pending release. The swap
// only happens in restartUpdate, so the user still confirms the restart.
func (a *App) installUpdate() contracts.UpdateState {
	if a.application == nil || !a.updatesEnabled() {
		return a.updateState()
	}
	a.updateMu.Lock()
	status := a.updateStatus
	a.updateMu.Unlock()
	if status != updateStatusAvailable {
		return a.updateState()
	}
	if err := a.updateLocationWritable(); err != nil {
		a.setUpdateStatus(updateStatusError, updateLocationHint)
		return a.updateState()
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Minute)
	defer cancel()
	if err := a.application.Updater.DownloadAndInstall(ctx); err != nil {
		if a.updateState().Error == "" {
			a.setUpdateStatus(updateStatusError, friendlyUpdateError(err.Error()))
		}
	}
	return a.updateState()
}

// restartUpdate hands the staged payload to the helper and quits. The helper
// waits for this process to exit before replacing the bundle, so gateway and
// SQLite cleanup in main.run still completes first.
func (a *App) restartUpdate() error {
	if a.application == nil {
		return errors.New("更新模块不可用")
	}
	if a.updateState().Status != updateStatusReady {
		return errors.New("更新包尚未准备好")
	}
	if err := a.updateLocationWritable(); err != nil {
		a.setUpdateStatus(updateStatusError, updateLocationHint)
		return errors.New(updateLocationHint)
	}
	a.quitting.Store(true)
	if err := a.application.Updater.Restart(context.Background()); err != nil {
		a.quitting.Store(false)
		a.setUpdateStatus(updateStatusError, friendlyUpdateError(err.Error()))
		return err
	}
	return nil
}

func (a *App) updatesEnabled() bool {
	return releaseVersionPattern.MatchString(a.version)
}

var errUpdateLocation = errors.New("ASKSHOT_UPDATE_DIR_NOT_WRITABLE")

const updateLocationHint = "AskShot 所在目录不可写。请把 AskShot 拖到「应用程序」，或用安装包覆盖安装后再更新。"

// updateTargetDirectory returns the directory the helper must write to: the
// folder holding the macOS .app, or the folder holding the Windows exe. The
// helper runs as the same user, so this preflight catches the common
// Program Files / non-admin Applications case before a large download.
func updateTargetDirectory(goos, executable string) (string, bool) {
	if goos == "darwin" {
		if index := strings.Index(executable, ".app/Contents/MacOS/"); index >= 0 {
			return filepath.Dir(executable[:index+len(".app")]), true
		}
		return "", false
	}
	return filepath.Dir(executable), true
}

func writableDirectory(directory string) error {
	file, err := os.CreateTemp(directory, ".askshot-update-*")
	if err != nil {
		return errUpdateLocation
	}
	name := file.Name()
	if err := file.Close(); err != nil {
		_ = os.Remove(name)
		return errUpdateLocation
	}
	if err := os.Remove(name); err != nil {
		return errUpdateLocation
	}
	return nil
}

func (a *App) updateLocationWritable() error {
	executable, err := os.Executable()
	if err != nil {
		return errUpdateLocation
	}
	directory, ok := updateTargetDirectory(runtime.GOOS, executable)
	if !ok {
		return errUpdateLocation
	}
	return writableDirectory(directory)
}

// openUpdatePanel is the tray entry: reveal the window and ask the desktop UI
// to open the update dialog. The frontend starts the check so the dialog can
// show its own "checking" state instead of opening after the network call.
func (a *App) openUpdatePanel() {
	if a.window != nil {
		a.window.Show().Focus()
	}
	if a.application != nil {
		a.application.Event.Emit(updateOpenEventName)
	}
}
