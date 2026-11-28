package obs

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"runtime/debug"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/kerolt/ask-shot/internal/config"
)

type Logger struct {
	mu      sync.Mutex
	file    *os.File
	output  io.Writer
	seq     atomic.Uint64
	started time.Time
}

// Init keeps the test-facing signature; versioned builds use InitVersion so
// the startup record matches the binary instead of a second hard-coded value.
func Init(directory string) (*Logger, error) { return InitVersion(directory, "dev") }

func InitVersion(directory, version string) (*Logger, error) {
	if err := os.MkdirAll(filepath.Join(directory, "logs"), 0o700); err != nil {
		return nil, err
	}
	name := filepath.Join(directory, "logs", "app-"+time.Now().Format("20060102")+".jsonl")
	file, err := os.OpenFile(name, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return nil, err
	}
	logger := &Logger{file: file, output: os.Stderr, started: time.Now()}
	logger.Info("app", "app.start", "AskShot starting", map[string]any{
		"version":  version,
		"os":       runtime.GOOS,
		"arch":     runtime.GOARCH,
		"purego":   true,
		"userdata": directory,
	})
	return logger, nil
}

func (l *Logger) Close() error {
	if l == nil {
		return nil
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.file == nil {
		return nil
	}
	err := l.file.Close()
	l.file = nil
	return err
}

func (l *Logger) Info(component, event, message string, fields map[string]any) {
	l.write("info", component, event, message, fields)
}

func (l *Logger) Warn(component, event, message string, fields map[string]any) {
	l.write("warn", component, event, message, fields)
}

func (l *Logger) Error(component, event, message string, fields map[string]any) {
	l.write("error", component, event, message, fields)
}

func (l *Logger) write(level, component, event, message string, fields map[string]any) {
	if l == nil {
		return
	}
	record := map[string]any{
		"ts":    time.Now().Format(time.RFC3339Nano),
		"level": level,
		"comp":  component,
		"event": event,
		"msg":   Redact(message),
		"pid":   os.Getpid(),
		"seq":   l.seq.Add(1),
		"gover": runtime.Version(),
	}
	for key, value := range fields {
		record[key] = Redact(fmt.Sprint(value))
	}
	encoded, err := json.Marshal(record)
	if err != nil {
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.file != nil {
		_, _ = l.file.Write(append(encoded, '\n'))
	}
	if l.output != nil {
		_, _ = fmt.Fprintln(l.output, string(encoded))
	}
}

var sensitivePatterns = []*regexp.Regexp{
	regexp.MustCompile(`(?i)Bearer\s+[^\s]+`),
	regexp.MustCompile(`sk-[A-Za-z0-9]{8,}`),
	regexp.MustCompile(`data:image/[^;]+;base64,[^\" ]{32,}`),
	regexp.MustCompile(`(?i)(api[_-]?key|token|cookie|password)[=:]\s*[^,; ]+`),
}

func Redact(value string) string {
	result := value
	for _, pattern := range sensitivePatterns {
		result = pattern.ReplaceAllString(result, "[REDACTED]")
	}
	return result
}

func (l *Logger) Doctor(cfg config.Config, options DoctorOptions) DoctorReport {
	report := Doctor(cfg, options)
	if l != nil {
		for _, check := range report.Checks {
			fields := map[string]any{"status": check.Status, "check": check.Name}
			if check.Status == "error" {
				l.Error("doctor", "doctor.check", check.Message, fields)
			} else if check.Status == "warn" {
				l.Warn("doctor", "doctor.check", check.Message, fields)
			} else {
				l.Info("doctor", "doctor.check", check.Message, fields)
			}
		}
	}
	return report
}

type DoctorReport struct {
	Checks []DoctorCheck `json:"checks"`
}

type DoctorCheck struct {
	Name       string `json:"name"`
	Status     string `json:"status"`
	Message    string `json:"message"`
	Suggestion string `json:"suggestion,omitempty"`
}

func (r DoctorReport) Errors() int {
	count := 0
	for _, check := range r.Checks {
		if check.Status == "error" {
			count++
		}
	}
	return count
}

func (r DoctorReport) Text() string {
	lines := make([]string, 0, len(r.Checks)+1)
	lines = append(lines, "AskShot doctor")
	for _, check := range r.Checks {
		line := fmt.Sprintf("%s / %s / %s", check.Name, check.Status, check.Message)
		if check.Suggestion != "" {
			line += " / " + check.Suggestion
		}
		lines = append(lines, line)
	}
	return strings.Join(lines, "\n") + "\n"
}

func (r DoctorReport) JSON() ([]byte, error) {
	return json.MarshalIndent(r, "", "  ")
}

func WriteDoctorFile(cfg config.Config, report DoctorReport) error {
	return writeDoctorFile(cfg, report)
}

func writeDoctorFile(cfg config.Config, report DoctorReport) error {
	if err := os.MkdirAll(filepath.Join(cfg.DataDir, "logs"), 0o700); err != nil {
		return err
	}
	name := filepath.Join(cfg.DataDir, "logs", "doctor-"+time.Now().Format("20060102T150405")+".txt")
	return os.WriteFile(name, []byte(report.Text()), 0o600)
}

func sortedStrings(values []string) []string {
	result := append([]string(nil), values...)
	sort.Strings(result)
	return result
}

// Go starts a named background task and turns a panic into an app.panic record
// instead of letting it take down the process.
func Go(logger *Logger, name string, task func()) {
	go func() {
		defer func() {
			if recovered := recover(); recovered != nil {
				if logger != nil {
					logger.Error("app", "app.panic", "后台任务发生 panic", map[string]any{
						"name":      name,
						"panic":     fmt.Sprint(recovered),
						"stack":     string(debug.Stack()),
						"goroutine": name,
					})
				}
			}
		}()
		task()
	}()
}
