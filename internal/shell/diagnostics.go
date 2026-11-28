package shell

import (
	"archive/zip"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"runtime/debug"
	"sort"
	"strings"
	"time"

	"github.com/kerolt/ask-shot/internal/chat"
	"github.com/kerolt/ask-shot/internal/config"
	"github.com/kerolt/ask-shot/internal/contracts"
	"github.com/kerolt/ask-shot/internal/gateway"
	"github.com/kerolt/ask-shot/internal/obs"
)

// DiagnosticBridge owns front-end log reports, the doctor view and the
// diagnostics archive. It is intentionally separate from BusinessBridge so a
// failed export cannot block pairing, capture or chat.
type DiagnosticBridge struct {
	cfg     config.Config
	logger  *obs.Logger
	chat    *chat.Service
	gateway *gateway.Server
	doctor  func() obs.DoctorReport
	owner   *App
}

// NewDiagnosticBridge creates the diagnostics surface. The doctor function is
// injected from main.go so the same checks back startup logging, the UI and
// the --doctor command.
func NewDiagnosticBridge(cfg config.Config, logger *obs.Logger, chatService *chat.Service, server *gateway.Server, doctor func() obs.DoctorReport) *DiagnosticBridge {
	return &DiagnosticBridge{cfg: cfg, logger: logger, chat: chatService, gateway: server, doctor: doctor}
}

// Log accepts a bounded front-end log entry. The message is redacted by the
// logger and never echoed back to the caller.
func (b *DiagnosticBridge) Log(entry contracts.LogEntry) error {
	if len(entry.Event) > 80 || len(entry.Message) > 2048 {
		return errors.New("诊断日志内容过长")
	}
	fields := map[string]any{"where": obs.Redact(entry.Where)}
	switch entry.Level {
	case "error":
		b.logger.Error("ui", obs.Redact(entry.Event), entry.Message, fields)
	case "warn":
		b.logger.Warn("ui", obs.Redact(entry.Event), entry.Message, fields)
	default:
		b.logger.Info("ui", obs.Redact(entry.Event), entry.Message, fields)
	}
	return nil
}

// Doctor returns the latest structured self-check without blocking on long
// operations. It reuses the shared doctor function rather than re-running
// capture probes from the UI thread.
func (b *DiagnosticBridge) Doctor() (contracts.DoctorReport, error) {
	if b.doctor == nil {
		return contracts.DoctorReport{Checks: []contracts.DoctorCheck{}}, nil
	}
	return contracts.DoctorReport{Checks: convertChecks(b.doctor())}, nil
}

// ExportDiagnostics writes AskShot-diagnostics-<ts>.zip under userData and
// returns its path. The archive contains logs, the doctor report, system
// metadata and an aggregate settings summary; it never contains keys, tokens,
// cookies, conversation text or images.
func (b *DiagnosticBridge) ExportDiagnostics() (string, error) {
	if b.owner == nil {
		return "", errors.New("应用尚未启动")
	}
	if err := os.MkdirAll(b.cfg.DataDir, 0o700); err != nil {
		return "", err
	}

	report := obs.DoctorReport{}
	if b.doctor != nil {
		report = b.doctor()
	}
	reportData, err := report.JSON()
	if err != nil {
		return "", err
	}

	name := filepath.Join(b.cfg.DataDir, "AskShot-diagnostics-"+time.Now().Format("20060102T150405")+".zip")
	file, err := os.Create(name)
	if err != nil {
		return "", err
	}
	archive := zip.NewWriter(file)

	writeErr := b.writeArchiveEntry(archive, "doctor.json", reportData)
	if writeErr == nil {
		writeErr = b.writeArchiveEntry(archive, "doctor.txt", []byte(report.Text()))
	}
	if writeErr == nil {
		var system []byte
		system, writeErr = json.MarshalIndent(systemInfo(), "", "  ")
		if writeErr == nil {
			writeErr = b.writeArchiveEntry(archive, "system.json", system)
		}
	}
	if writeErr == nil {
		var summary []byte
		summary, writeErr = json.MarshalIndent(b.settingsSummary(), "", "  ")
		if writeErr == nil {
			writeErr = b.writeArchiveEntry(archive, "settings-summary.json", summary)
		}
	}
	if writeErr == nil {
		writeErr = b.writeRecentLogs(archive)
	}

	closeErr := archive.Close()
	fileErr := file.Close()
	if writeErr != nil {
		return "", writeErr
	}
	if closeErr != nil {
		return "", closeErr
	}
	if fileErr != nil {
		return "", fileErr
	}
	return name, nil
}

// ServiceName keeps the generated binding namespace stable.
func (b *DiagnosticBridge) ServiceName() string { return "DiagnosticBridge" }

func (b *DiagnosticBridge) writeArchiveEntry(archive *zip.Writer, name string, data []byte) error {
	writer, err := archive.Create(name)
	if err != nil {
		return err
	}
	_, err = writer.Write(data)
	return err
}

// writeRecentLogs adds the last three days of app JSONL logs.
func (b *DiagnosticBridge) writeRecentLogs(archive *zip.Writer) error {
	pattern := filepath.Join(b.cfg.DataDir, "logs", "app-*.jsonl")
	files, err := filepath.Glob(pattern)
	if err != nil {
		return err
	}
	sort.Strings(files)
	cutoff := time.Now().AddDate(0, 0, -3)
	for _, path := range files {
		info, err := os.Stat(path)
		if err != nil || info.ModTime().Before(cutoff) {
			continue
		}
		source, err := os.Open(path)
		if err != nil {
			return err
		}
		writer, err := archive.Create(filepath.Join("logs", filepath.Base(path)))
		if err != nil {
			_ = source.Close()
			return err
		}
		_, copyErr := io.Copy(writer, source)
		closeErr := source.Close()
		if copyErr != nil {
			return copyErr
		}
		if closeErr != nil {
			return closeErr
		}
	}
	return nil
}

// settingsSummary is the only settings-shaped file in the archive. It carries
// counts and booleans, never keys, tokens, prompt contents or chat text.
type settingsSummary struct {
	Port                int      `json:"port"`
	Paused              bool     `json:"paused"`
	Devices             int      `json:"devices"`
	LastDeviceSeen      int64    `json:"lastDeviceSeen"`
	Providers           int      `json:"providers"`
	ConfiguredProviders int      `json:"configuredProviders"`
	ProviderIDs         []string `json:"providerIds"`
	Models              []string `json:"models"`
	DefaultModel        string   `json:"defaultModel"`
	Hotkeys             []string `json:"hotkeys"`
	Prompts             int      `json:"prompts"`
	CustomPrompts       int      `json:"customPrompts"`
	Conversations       int      `json:"conversations"`
}

func (b *DiagnosticBridge) settingsSummary() settingsSummary {
	summary := settingsSummary{
		ProviderIDs: []string{},
		Models:      []string{},
		Hotkeys:     []string{},
	}
	if b.gateway != nil {
		state := b.gateway.State()
		summary.Port = b.gateway.Port()
		summary.Paused = state.Paused
		summary.Devices = len(state.Devices)
		for _, device := range state.Devices {
			if device.LastSeen > summary.LastDeviceSeen {
				summary.LastDeviceSeen = device.LastSeen
			}
		}
	}
	if b.chat != nil {
		providers := b.chat.ProvidersInfo()
		summary.Providers = len(providers.Providers)
		for _, provider := range providers.Providers {
			summary.ProviderIDs = append(summary.ProviderIDs, provider.ID)
			if provider.Configured {
				summary.ConfiguredProviders++
			}
		}
		for _, model := range b.chat.Models() {
			summary.Models = append(summary.Models, model.ID)
		}
		summary.DefaultModel = b.chat.DefaultModel()
		for _, prompt := range b.chat.PromptList() {
			summary.Prompts++
			if prompt.Custom {
				summary.CustomPrompts++
			}
		}
		summary.Conversations = len(b.chat.List())
	}
	if b.owner != nil && b.owner.hotkeys != nil {
		for _, binding := range b.owner.hotkeys.State().Bindings {
			summary.Hotkeys = append(summary.Hotkeys, binding.Hotkey)
		}
	}
	return summary
}

// systemInfo contains build and host metadata used to interpret the logs.
func systemInfo() map[string]any {
	return map[string]any{
		"os":       runtime.GOOS,
		"arch":     runtime.GOARCH,
		"go":       runtime.Version(),
		"wails":    wailsVersion(),
		"purego":   true,
		"language": os.Getenv("LANG"),
	}
}

// wailsVersion reads the module version from the build information so a future
// Wails bump does not leave a stale string in diagnostic archives.
func wailsVersion() string {
	if info, ok := debug.ReadBuildInfo(); ok {
		for _, dependency := range info.Deps {
			if strings.HasPrefix(dependency.Path, "github.com/wailsapp/wails") {
				return dependency.Version
			}
		}
	}
	return "unknown"
}

func convertChecks(report obs.DoctorReport) []contracts.DoctorCheck {
	result := make([]contracts.DoctorCheck, 0, len(report.Checks))
	for _, check := range report.Checks {
		result = append(result, contracts.DoctorCheck{Name: check.Name, Status: check.Status, Message: check.Message, Suggestion: check.Suggestion})
	}
	return result
}
