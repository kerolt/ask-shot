package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/kerolt/ask-shot/desktop"
	"github.com/kerolt/ask-shot/internal/capture"
	"github.com/kerolt/ask-shot/internal/chat"
	"github.com/kerolt/ask-shot/internal/config"
	"github.com/kerolt/ask-shot/internal/contracts"
	"github.com/kerolt/ask-shot/internal/gateway"
	"github.com/kerolt/ask-shot/internal/hotkeys"
	"github.com/kerolt/ask-shot/internal/obs"
	"github.com/kerolt/ask-shot/internal/shell"
	"github.com/kerolt/ask-shot/web"
)

func main() { os.Exit(run(os.Args[1:])) }

// version is injected at build time from build/config.yml:
// -ldflags "-X main.version=$(VERSION)". Development builds keep "dev" and
// do not check for updates.
var version = "dev"

// run wires the framework-free core, builds the shared doctor input and hands
// the application to internal/shell. Wails itself is never imported here.
func run(args []string) int {
	// An updater helper child is the same binary re-executed with a sentinel
	// environment variable. It must swap the bundle before AskShot opens the
	// database or binds the gateway port, otherwise it exits on startup and
	// the update never installs.
	shell.HandleUpdateHelper()
	if hasFlag(args, "--version") {
		fmt.Println(version)
		return 0
	}

	cfg, err := config.Load()
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	logger, err := obs.InitVersion(cfg.DataDir, version)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	capturer := capture.New(logger)

	if hasFlag(args, "--doctor") {
		doctor := buildDoctor(cfg, capturer, nil, nil, false)
		report := logger.Doctor(cfg, doctor)
		_ = obs.WriteDoctorFile(cfg, report)
		encoded, encodeErr := json.MarshalIndent(report, "", "  ")
		if encodeErr != nil {
			_ = logger.Close()
			return 1
		}
		fmt.Println(string(encoded))
		fmt.Print(report.Text())
		_ = logger.Close()
		return report.Errors()
	}

	chatService, err := chat.OpenService(cfg.DataDir)
	if err != nil {
		logger.Error("app", "app.start_fail", "聊天数据库启动失败", map[string]any{"err": err, "err_code": "E-DB-001"})
		_ = logger.Close()
		return 1
	}
	hotkeyManager, err := hotkeys.NewManager(cfg.DataDir, nil, nil, chatService.PromptList)
	if err != nil {
		logger.Error("app", "app.start_fail", "快捷键配置启动失败", map[string]any{"err": err, "err_code": "E-CFG-001"})
		_ = chatService.Close(context.Background())
		_ = logger.Close()
		return 1
	}
	server, err := gateway.NewWithDependencies(cfg, web.Assets, logger, capturer, chatService)
	if err != nil {
		logger.Error("app", "app.start_fail", "创建手机网关失败", map[string]any{"err": err, "err_code": "E-GW-001"})
		_ = chatService.Close(context.Background())
		_ = logger.Close()
		return 1
	}
	if err := server.Start(); err != nil {
		logger.Error("app", "app.start_fail", "手机网关启动失败", map[string]any{"err": err, "err_code": "E-GW-001"})
		shutdownGateway(server)
		_ = chatService.Close(context.Background())
		_ = logger.Close()
		return 1
	}

	// Every start runs the same lightweight checks as --doctor and logs the
	// structured result, so a user report has evidence without extra tooling.
	doctorOptions := buildDoctor(cfg, capturer, chatService, server, true)
	logger.Doctor(cfg, doctorOptions)

	runtimeApp := shell.NewApp(shell.Options{
		Config:  cfg,
		Gateway: server,
		Chat:    chatService,
		Hotkeys: hotkeyManager,
		Capture: capturer,
		Assets:  desktop.Assets,
		Logger:  logger,
		Version: version,
		Doctor: func() obs.DoctorReport {
			return logger.Doctor(cfg, buildDoctor(cfg, capturer, chatService, server, true))
		},
	})
	if err := runtimeApp.Run(); err != nil {
		logger.Error("app", "app.start_fail", "Wails 应用启动失败", map[string]any{"err": err, "err_code": "E-APP-001"})
		shutdownGateway(server)
		_ = chatService.Close(context.Background())
		_ = logger.Close()
		return 1
	}
	return 0
}

// shutdownGateway bounds the wait for in-flight HTTP handlers.
func shutdownGateway(server *gateway.Server) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	_ = server.Close(ctx)
}

// buildDoctor collects the environment facts that require core dependencies.
// chatService and server are nil for --doctor; the helper then falls back to
// reading settings/provider metadata without mutating anything.
func buildDoctor(cfg config.Config, capturer *capture.Capturer, chatService *chat.Service, server *gateway.Server, gatewayActive bool) obs.DoctorOptions {
	options := obs.DoctorOptions{
		AssetsReady:   webAssetsReady(),
		Permission:    capturer.Permission(),
		Displays:      capturer.Displays(),
		Probe:         probeCapture(capturer),
		GatewayActive: gatewayActive,
	}
	if server != nil {
		options.Port = server.Port()
	} else {
		options.Port = cfg.Port
	}
	if chatService != nil {
		options.ModelConfigured, options.DefaultModel = modelFromService(chatService)
	} else {
		options.ModelConfigured, options.DefaultModel = modelFromFiles(cfg)
	}
	options.HotkeyIssue = hotkeyIssueFromFile(cfg)
	return options
}

// webAssetsReady verifies the embedded phone pages instead of assuming the
// build step ran.
func webAssetsReady() bool {
	file, err := web.Assets.Open("dist/pair.html")
	if err != nil {
		return false
	}
	_ = file.Close()
	return true
}

// probeCapture adapts the capture probe to the doctor's neutral struct.
func probeCapture(capturer *capture.Capturer) func(context.Context) (obs.CaptureProbe, error) {
	return func(ctx context.Context) (obs.CaptureProbe, error) {
		ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
		result, err := capturer.Probe(ctx)
		if err != nil {
			return obs.CaptureProbe{}, err
		}
		return obs.CaptureProbe{
			WantWidth:  result.WantWidth,
			WantHeight: result.WantHeight,
			GotWidth:   result.GotWidth,
			GotHeight:  result.GotHeight,
			Sigma:      result.Sigma,
		}, nil
	}
}

// modelFromService reports whether any model is usable and which one the phone
// last selected.
func modelFromService(service *chat.Service) (bool, string) {
	configured := false
	for _, model := range service.Models() {
		if model.Configured {
			configured = true
			break
		}
	}
	return configured, service.DefaultModel()
}

// modelFromFiles is the read-only --doctor variant. It never creates or
// writes provider configuration.
func modelFromFiles(cfg config.Config) (bool, string) {
	model := ""
	if data, err := os.ReadFile(filepath.Join(cfg.DataDir, "settings.json")); err == nil {
		var settings struct {
			Model string `json:"model"`
		}
		if json.Unmarshal(data, &settings) == nil {
			model = settings.Model
		}
	}
	data, err := os.ReadFile(filepath.Join(cfg.DataDir, "providers", "providers.json"))
	if err != nil {
		return false, model
	}
	var stored struct {
		Catalog map[string]struct {
			APIKey  string `json:"apiKey"`
			BaseURL string `json:"baseUrl"`
		} `json:"catalog"`
		Custom []struct {
			BaseURL string   `json:"baseUrl"`
			Models  []string `json:"models"`
		} `json:"custom"`
	}
	if json.Unmarshal(data, &stored) != nil {
		return false, model
	}
	for _, entry := range stored.Catalog {
		if entry.APIKey != "" {
			return true, model
		}
	}
	for _, entry := range stored.Custom {
		if entry.BaseURL != "" && len(entry.Models) > 0 {
			return true, model
		}
	}
	return false, model
}

func hotkeyIssueFromFile(cfg config.Config) string {
	data, err := os.ReadFile(filepath.Join(cfg.DataDir, "hotkeys.json"))
	if err != nil {
		return ""
	}
	var stored struct {
		Bindings []contracts.HotkeyBinding `json:"bindings"`
	}
	if json.Unmarshal(data, &stored) != nil {
		return "hotkeys.json 无法解析"
	}
	seen := map[string]bool{}
	for _, binding := range stored.Bindings {
		accelerator, err := hotkeys.ValidateAccelerator(binding.Hotkey)
		if err != nil {
			return binding.Hotkey + ": " + err.Error()
		}
		if seen[strings.ToLower(accelerator)] {
			return "快捷键重复: " + accelerator
		}
		seen[strings.ToLower(accelerator)] = true
	}
	return ""
}

func hasFlag(args []string, name string) bool {
	for _, arg := range args {
		if strings.TrimSpace(arg) == name {
			return true
		}
	}
	return false
}
