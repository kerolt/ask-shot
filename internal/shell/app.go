package shell

import (
	"context"
	"io/fs"
	"log/slog"
	"os"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/kerolt/ask-shot/internal/capture"
	"github.com/kerolt/ask-shot/internal/chat"
	"github.com/kerolt/ask-shot/internal/config"
	"github.com/kerolt/ask-shot/internal/contracts"
	"github.com/kerolt/ask-shot/internal/gateway"
	"github.com/kerolt/ask-shot/internal/hotkeys"
	"github.com/kerolt/ask-shot/internal/obs"
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
	"github.com/wailsapp/wails/v3/pkg/updater"
)

// Options assembles the framework layer. Core packages are injected so main.go
// stays free of Wails imports.
type Options struct {
	Config  config.Config
	Gateway *gateway.Server
	Chat    *chat.Service
	Hotkeys *hotkeys.Manager
	Capture *capture.Capturer
	Assets  fs.FS
	Logger  *obs.Logger
	// Version is the product version from build/config.yml, injected at build
	// time. Development builds report "dev" and do not check for updates.
	Version string
	// Doctor runs the shared self-check. main.go builds it so the same result
	// feeds startup logging, the diagnostic bridge and --doctor.
	Doctor func() obs.DoctorReport
}

// App owns the Wails application, main window, tray and shutdown sequence.
type App struct {
	application    *application.App
	window         application.Window
	tray           *application.SystemTray
	gateway        *gateway.Server
	chat           *chat.Service
	hotkeys        *hotkeys.Manager
	capture        *capture.Capturer
	logger         *obs.Logger
	version        string
	quitting       atomic.Bool
	shutdownReason string
	ctx            context.Context

	updateMu       sync.Mutex
	updateStatus   string
	updateRelease  *updater.Release
	updateProgress updater.Progress
	updateError    string
	// updateRevision 随每次状态变化递增：弹窗同时从事件与调用返回值取快照，
	// 前端用它丢弃迟到的旧快照（例如已结束的检查又覆盖回 checking）。
	updateRevision int64
}

// NewApp creates the Wails application, the stable business bridge and the
// diagnostic bridge. Tray, window hooks and shortcut registration all happen
// here so main.go never touches the Wails API.
func NewApp(options Options) *App {
	runtimeApp := &App{
		gateway:      options.Gateway,
		chat:         options.Chat,
		hotkeys:      options.Hotkeys,
		capture:      options.Capture,
		logger:       options.Logger,
		version:      options.Version,
		updateStatus: updateStatusDisabled,
	}
	business := NewBusinessBridge(options.Gateway, options.Chat, options.Hotkeys, options.Capture, options.Logger)
	business.owner = runtimeApp
	diagnostics := NewDiagnosticBridge(options.Config, options.Logger, options.Chat, options.Gateway, options.Doctor)
	diagnostics.owner = runtimeApp
	runtimeApp.application = application.New(application.Options{
		Name:        "AskShot",
		Description: "电脑负责截屏，手机负责对话",
		Logger:      slog.Default(),
		Assets:      application.AssetOptions{Handler: application.BundledAssetFileServer(options.Assets)},
		Services: []application.Service{
			application.NewService(business),
			application.NewService(diagnostics),
		},
		Mac: application.MacOptions{ApplicationShouldTerminateAfterLastWindowClosed: false},
		ErrorHandler: func(err error) {
			if options.Logger != nil {
				options.Logger.Warn("app", "app.error", "Wails 报告错误", map[string]any{"err": err})
			}
		},
		PanicHandler: func(details *application.PanicDetails) {
			if options.Logger != nil {
				options.Logger.Error("app", "app.panic", "Wails application panic", map[string]any{
					"panic": details,
					"stack": details.StackTrace,
				})
			}
		},
		OnShutdown: func() {
			if options.Hotkeys != nil {
				options.Hotkeys.UnregisterAll()
			}
			if options.Gateway != nil {
				// Stop accepting requests, then wait briefly for in-flight
				// handlers before cancelling chat streams.
				ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
				_ = options.Gateway.Close(ctx)
				cancel()
			}
			if options.Chat != nil {
				_ = options.Chat.Close(context.Background())
			}
			if options.Logger != nil {
				reason := runtimeApp.shutdownReason
				if reason == "" {
					reason = "window"
				}
				options.Logger.Info("app", "app.shutdown", "AskShot stopped", map[string]any{
					"reason": reason,
				})
				_ = options.Logger.Close()
			}
		},
	})
	runtimeApp.ctx = runtimeApp.application.Context()

	macTitleBar := application.MacTitleBarDefault
	if runtime.GOOS == "darwin" {
		// Keep the traffic lights inside the app header; the desktop layout
		// reserves header space for them.
		macTitleBar = application.MacTitleBarHiddenInset
	}
	runtimeApp.window = runtimeApp.application.Window.NewWithOptions(application.WebviewWindowOptions{
		Name:               "main",
		Title:              "AskShot",
		Width:              860,
		Height:             740,
		MinWidth:           780,
		MinHeight:          700,
		URL:                "/",
		Hidden:             false,
		UseApplicationMenu: true,
		Mac: application.MacWindow{
			TitleBar: macTitleBar,
		},
	})
	runtimeApp.window.RegisterHook(events.Common.WindowClosing, func(event *application.WindowEvent) {
		if runtimeApp.quitting.Load() {
			return
		}
		runtimeApp.window.Hide()
		event.Cancel()
	})
	runtimeApp.createTray()
	runtimeApp.attachHotkeys(options.Hotkeys)
	runtimeApp.initUpdater()
	return runtimeApp
}

// createTray installs the menu bar entry and keeps the app alive after the
// last window closes.
func (a *App) createTray() {
	a.tray = a.application.SystemTray.New()
	if runtime.GOOS == "windows" {
		// Windows 的托盘图标点击用来切换窗口，菜单留给右键。
		a.tray.AttachWindow(a.window).WindowOffset(2)
	}
	menu := a.application.NewMenu()
	menu.Add("打开 AskShot").OnClick(func(*application.Context) { a.window.Show().Focus() })
	menu.AddSeparator()
	menu.Add("检查更新…").OnClick(func(*application.Context) { a.openUpdatePanel() })
	menu.AddSeparator()
	menu.Add("退出").OnClick(func(*application.Context) { a.Quit() })
	// 菜单栏放图标：macOS 用模板图标跟随亮暗外观，其他平台用彩色原图。
	if runtime.GOOS == "darwin" {
		a.tray.SetTemplateIcon(trayTemplateIconPNG)
	} else {
		a.tray.SetIcon(trayColorIconPNG)
	}
	a.tray.SetTooltip("AskShot · 手机连接服务")
	a.tray.SetMenu(menu)
	a.loggerInfo("tray", "tray.create", "托盘已创建", map[string]any{"ok": true})
}

// Run starts the Wails event loop.
func (a *App) Run() error { return a.application.Run() }

// Quit marks the shutdown as intentional so the close hook stops hiding the
// window, then asks Wails to terminate.
func (a *App) Quit() {
	a.quitting.Store(true)
	a.shutdownReason = "tray"
	a.application.Quit()
}

func (a *App) context() context.Context {
	if a.ctx != nil {
		return a.ctx
	}
	return context.Background()
}

// connectionState merges gateway state with desktop-only fields. Keeping this
// in one place guarantees every business method returns the same shape.
func (a *App) connectionState() contracts.StateResult {
	state := a.gateway.State()
	state.AppName = "AskShot"
	state.AppPath = executableBundlePath()
	state.Version = a.version
	state.Packaged = packagedBuild()
	state.BackgroundAvailable = a.tray != nil
	if a.capture != nil {
		state.Permission = a.screenPermission()
	}
	return state
}

// executableBundlePath returns the macOS .app directory, or the executable
// path on other platforms. The permission panel needs it so users can add the
// right binary to the screen-recording list.
func executableBundlePath() string {
	executable, err := os.Executable()
	if err != nil {
		return ""
	}
	if runtime.GOOS == "darwin" {
		if index := strings.Index(executable, ".app/Contents/MacOS/"); index >= 0 {
			return executable[:index+len(".app")]
		}
	}
	return executable
}

// packagedBuild reports whether the process is running from an installed
// bundle instead of a development build.
func packagedBuild() bool {
	executable, err := os.Executable()
	if err != nil {
		return false
	}
	lower := strings.ToLower(executable)
	if runtime.GOOS == "darwin" {
		return strings.Contains(lower, ".app/contents/macos/")
	}
	return !strings.Contains(lower, "go-build")
}

func (a *App) loggerInfo(component, event, message string, fields map[string]any) {
	if a.logger != nil {
		a.logger.Info(component, event, message, fields)
	}
}
