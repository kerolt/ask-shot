package obs

import (
	"context"
	"database/sql"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/kerolt/ask-shot/internal/config"
	"github.com/kerolt/ask-shot/internal/contracts"
	_ "modernc.org/sqlite"
)

// CaptureProbe is the doctor-facing result of one real capture attempt.
type CaptureProbe struct {
	WantWidth  int
	WantHeight int
	GotWidth   int
	GotHeight  int
	Sigma      float64
}

// DoctorOptions carries the environment facts the doctor cannot discover on
// its own. main.go builds it once so startup logging, the desktop view and the
// --doctor command all share the same checks.
type DoctorOptions struct {
	AssetsReady     bool
	Permission      string
	Displays        []contracts.DisplayInfo
	Probe           func(context.Context) (CaptureProbe, error)
	Port            int
	GatewayActive   bool
	ModelConfigured bool
	DefaultModel    string
	HotkeyIssue     string
}

// Doctor runs the lightweight startup self-check. Checks that depend on the
// desktop session are warn-level so CI and headless hosts can still report a
// clean core result.
func Doctor(cfg config.Config, options DoctorOptions) DoctorReport {
	checks := []DoctorCheck{}
	checks = append(checks, userDataCheck(cfg))
	checks = append(checks, sqliteCheck(cfg))
	checks = append(checks, assetsCheck(options.AssetsReady))
	checks = append(checks, screenPermissionCheck(options.Permission))
	checks = append(checks, displaysCheck(options.Displays))
	checks = append(checks, captureCheck(options))
	checks = append(checks, gatewayCheck(options))
	checks = append(checks, networkCheck())
	checks = append(checks, modelCheck(options))
	checks = append(checks, hotkeyCheck(options.HotkeyIssue))
	checks = append(checks, desktopSessionCheck())
	return DoctorReport{Checks: checks}
}

func userDataCheck(cfg config.Config) DoctorCheck {
	if err := config.EnsureDirectories(cfg); err != nil {
		return DoctorCheck{
			Name:       "userdata",
			Status:     "error",
			Message:    "userData 不可写",
			Suggestion: "检查目录权限和磁盘空间",
		}
	}
	probe, err := os.CreateTemp(cfg.DataDir, ".doctor-")
	if err != nil {
		return DoctorCheck{
			Name:       "userdata",
			Status:     "error",
			Message:    "userData 写入探针失败",
			Suggestion: "检查目录权限和磁盘空间",
		}
	}
	_ = probe.Close()
	_ = os.Remove(probe.Name())
	return DoctorCheck{Name: "userdata", Status: "pass", Message: "userData 可写"}
}

// sqliteCheck opens the real chat database, runs PRAGMA quick_check and writes
// one probe row into a TEMP table. It proves the file is usable without adding
// rows to the conversation schema.
func sqliteCheck(cfg config.Config) DoctorCheck {
	path := filepath.Join(cfg.DataDir, "chat", "chat.db")
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return DoctorCheck{
			Name:       "sqlite",
			Status:     "error",
			Message:    "无法创建 chat 目录",
			Suggestion: "检查 userData 目录权限",
		}
	}
	database, err := sql.Open("sqlite", path)
	if err != nil {
		return DoctorCheck{
			Name:       "sqlite",
			Status:     "error",
			Message:    "无法打开 chat.db",
			Suggestion: "检查数据库文件权限或磁盘空间",
		}
	}
	defer database.Close()
	database.SetMaxOpenConns(1)
	database.SetMaxIdleConns(1)

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if _, err := database.ExecContext(ctx, "PRAGMA busy_timeout = 2000"); err != nil {
		return DoctorCheck{Name: "sqlite", Status: "error", Message: "SQLite busy_timeout 设置失败", Suggestion: "检查数据库文件是否损坏"}
	}
	var check string
	if err := database.QueryRowContext(ctx, "PRAGMA quick_check(1)").Scan(&check); err != nil {
		return DoctorCheck{Name: "sqlite", Status: "error", Message: "SQLite 完整性检查失败", Suggestion: "备份后重建 chat/chat.db"}
	}
	if !strings.EqualFold(check, "ok") {
		return DoctorCheck{Name: "sqlite", Status: "error", Message: "SQLite 报告数据损坏: " + check, Suggestion: "备份后重建 chat/chat.db"}
	}
	transaction, err := database.BeginTx(ctx, nil)
	if err != nil {
		return DoctorCheck{Name: "sqlite", Status: "error", Message: "SQLite 写事务无法开始", Suggestion: "检查磁盘空间"}
	}
	if _, err := transaction.ExecContext(ctx, "CREATE TEMP TABLE IF NOT EXISTS doctor_probe(value INTEGER)"); err != nil {
		_ = transaction.Rollback()
		return DoctorCheck{Name: "sqlite", Status: "error", Message: "SQLite 写探针失败", Suggestion: "检查数据库文件权限"}
	}
	if _, err := transaction.ExecContext(ctx, "INSERT INTO doctor_probe(value) VALUES (1)"); err != nil {
		_ = transaction.Rollback()
		return DoctorCheck{Name: "sqlite", Status: "error", Message: "SQLite 写探针失败", Suggestion: "检查数据库文件权限"}
	}
	_ = transaction.Rollback()
	return DoctorCheck{Name: "sqlite", Status: "pass", Message: "SQLite 可读写且完整性检查通过"}
}

func assetsCheck(ready bool) DoctorCheck {
	if ready {
		return DoctorCheck{Name: "web_assets", Status: "pass", Message: "手机页面资源已就绪"}
	}
	return DoctorCheck{Name: "web_assets", Status: "error", Message: "手机页面资源缺失", Suggestion: "先执行 make build"}
}

func screenPermissionCheck(permission string) DoctorCheck {
	switch permission {
	case "granted":
		return DoctorCheck{Name: "screen_permission", Status: "pass", Message: "屏幕录制权限已授予"}
	case "not-determined":
		return DoctorCheck{
			Name:       "screen_permission",
			Status:     "warn",
			Message:    "尚未授权屏幕录制",
			Suggestion: "在桌面窗口点「检查截屏」，并在系统弹窗里选择允许",
		}
	default:
		return DoctorCheck{
			Name:       "screen_permission",
			Status:     "warn",
			Message:    "屏幕录制权限未授予",
			Suggestion: "打开 系统设置 › 隐私与安全性 › 屏幕录制，允许 AskShot 后完全退出并重启",
		}
	}
}

func displaysCheck(displays []contracts.DisplayInfo) DoctorCheck {
	if len(displays) == 0 {
		return DoctorCheck{Name: "displays", Status: "warn", Message: "没有枚举到显示器", Suggestion: "确认显示器连接并解锁桌面会话"}
	}
	details := make([]string, 0, len(displays))
	for _, display := range displays {
		details = append(details, fmt.Sprintf("%s=%dx%d", display.ID, display.Width, display.Height))
	}
	return DoctorCheck{Name: "displays", Status: "pass", Message: "已枚举 " + strconv.Itoa(len(displays)) + " 块显示器: " + strings.Join(details, ", ")}
}

// captureCheck performs a real frame only when permission is granted. A blank
// frame or a size mismatch is an error because both mean the user will receive
// unusable screenshots.
func captureCheck(options DoctorOptions) DoctorCheck {
	if options.Permission != "granted" {
		return DoctorCheck{
			Name:       "capture_frame",
			Status:     "warn",
			Message:    "未授权屏幕录制，跳过实抓尺寸与纯色检查",
			Suggestion: "授权后重新运行 AskShot --doctor",
		}
	}
	if options.Probe == nil {
		return DoctorCheck{Name: "capture_frame", Status: "warn", Message: "当前平台没有可用的抓屏实现"}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	probe, err := options.Probe(ctx)
	if err != nil {
		return DoctorCheck{Name: "capture_frame", Status: "error", Message: "实抓一帧失败: " + err.Error(), Suggestion: "确认桌面已解锁，并检查屏幕录制权限"}
	}
	if probe.WantWidth > 0 && probe.WantHeight > 0 && (probe.WantWidth != probe.GotWidth || probe.WantHeight != probe.GotHeight) {
		return DoctorCheck{
			Name:       "capture_frame",
			Status:     "error",
			Message:    fmt.Sprintf("截图尺寸降级: want %dx%d got %dx%d", probe.WantWidth, probe.WantHeight, probe.GotWidth, probe.GotHeight),
			Suggestion: "这是点数当像素的静默降级，请检查显示器像素尺寸来源",
		}
	}
	if probe.Sigma < 2.0 {
		return DoctorCheck{
			Name:       "capture_frame",
			Status:     "error",
			Message:    fmt.Sprintf("截图近似纯色 (sigma=%.2f)，可能是锁屏或受保护内容", probe.Sigma),
			Suggestion: "解锁桌面后重新运行 AskShot --doctor",
		}
	}
	return DoctorCheck{
		Name:    "capture_frame",
		Status:  "pass",
		Message: fmt.Sprintf("实抓尺寸 %dx%d，灰度标准差 %.2f", probe.GotWidth, probe.GotHeight, probe.Sigma),
	}
}

// gatewayCheck verifies the running listener or, for --doctor, whether the
// configured port can be bound at all.
func gatewayCheck(options DoctorOptions) DoctorCheck {
	if options.GatewayActive {
		return DoctorCheck{Name: "gateway_port", Status: "pass", Message: "手机网关正在监听端口 " + strconv.Itoa(options.Port)}
	}
	if options.Port <= 0 {
		return DoctorCheck{Name: "gateway_port", Status: "pass", Message: "未指定端口，启动时将自动分配"}
	}
	listener, err := net.Listen("tcp4", net.JoinHostPort("127.0.0.1", strconv.Itoa(options.Port)))
	if err != nil {
		return DoctorCheck{Name: "gateway_port", Status: "warn", Message: "端口 " + strconv.Itoa(options.Port) + " 已被占用", Suggestion: "关闭占用该端口的程序，或让应用自动分配端口"}
	}
	_ = listener.Close()
	return DoctorCheck{Name: "gateway_port", Status: "pass", Message: "端口 " + strconv.Itoa(options.Port) + " 可用"}
}

func networkCheck() DoctorCheck {
	interfaces, err := net.Interfaces()
	if err != nil || len(interfaces) == 0 {
		return DoctorCheck{Name: "network", Status: "warn", Message: "没有局域网接口", Suggestion: "连接 Wi-Fi 或有线网络"}
	}
	active := 0
	for _, item := range interfaces {
		addresses, err := item.Addrs()
		if err != nil {
			continue
		}
		for _, address := range addresses {
			ip, _, err := net.ParseCIDR(address.String())
			if err == nil && ip.To4() != nil && !ip.IsLoopback() {
				active++
			}
		}
	}
	if active == 0 {
		return DoctorCheck{Name: "network", Status: "warn", Message: "没有可用的局域网 IPv4 地址", Suggestion: "连接 Wi-Fi 或有线网络，或使用手机热点"}
	}
	return DoctorCheck{Name: "network", Status: "pass", Message: fmt.Sprintf("已发现 %d 个局域网 IPv4 地址", active)}
}

func modelCheck(options DoctorOptions) DoctorCheck {
	if options.ModelConfigured {
		message := "已配置可用模型"
		if options.DefaultModel != "" {
			message += ": " + options.DefaultModel
		}
		return DoctorCheck{Name: "model", Status: "pass", Message: message}
	}
	return DoctorCheck{Name: "model", Status: "warn", Message: "尚未配置可用模型", Suggestion: "在手机「模型设置」或桌面窗口中添加模型连接"}
}

func hotkeyCheck(issue string) DoctorCheck {
	if issue != "" {
		return DoctorCheck{Name: "hotkeys", Status: "warn", Message: "快捷键配置需要处理: " + issue, Suggestion: "在桌面窗口修改冲突或格式不正确的快捷键"}
	}
	return DoctorCheck{Name: "hotkeys", Status: "pass", Message: "快捷键配置可用"}
}

func desktopSessionCheck() DoctorCheck {
	if runtime.GOOS == "linux" && os.Getenv("DISPLAY") == "" && os.Getenv("WAYLAND_DISPLAY") == "" && os.Getenv("SSH_CONNECTION") != "" {
		return DoctorCheck{Name: "desktop_session", Status: "warn", Message: "没有桌面会话", Suggestion: "在桌面会话中运行 AskShot"}
	}
	return DoctorCheck{Name: "desktop_session", Status: "pass", Message: "桌面会话检查通过"}
}
