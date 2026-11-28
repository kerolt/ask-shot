package obs

import (
	"context"
	"net"
	"strconv"
	"testing"

	"github.com/kerolt/ask-shot/internal/config"
	"github.com/kerolt/ask-shot/internal/contracts"
)

func tempConfig(t *testing.T) config.Config {
	t.Helper()
	directory := t.TempDir()
	return config.Config{DataDir: directory}
}

func TestDoctorCoreChecksPassInIsolatedDirectory(t *testing.T) {
	cfg := tempConfig(t)
	report := Doctor(cfg, DoctorOptions{
		AssetsReady: true,
		Permission:  "denied",
		Displays:    []contracts.DisplayInfo{{ID: "1", Width: 1440, Height: 900, Primary: true}},
	})
	if report.Errors() != 0 {
		t.Fatalf("unexpected core errors: %+v", report.Checks)
	}
	statuses := map[string]string{}
	for _, check := range report.Checks {
		statuses[check.Name] = check.Status
	}
	for _, name := range []string{"userdata", "sqlite", "web_assets", "displays"} {
		if statuses[name] != "pass" {
			t.Errorf("%s status = %q, want pass", name, statuses[name])
		}
	}
	if statuses["screen_permission"] != "warn" {
		t.Errorf("screen_permission status = %q, want warn", statuses["screen_permission"])
	}
	if statuses["capture_frame"] != "warn" {
		t.Errorf("capture_frame status = %q, want warn without permission", statuses["capture_frame"])
	}
}

func TestDoctorDetectsDegradedCapture(t *testing.T) {
	report := Doctor(tempConfig(t), DoctorOptions{
		AssetsReady: true,
		Permission:  "granted",
		Displays:    []contracts.DisplayInfo{{ID: "1", Width: 2940, Height: 1912, Primary: true}},
		Probe: func(context.Context) (CaptureProbe, error) {
			return CaptureProbe{WantWidth: 2940, WantHeight: 1912, GotWidth: 1470, GotHeight: 956, Sigma: 30}, nil
		},
	})
	check := checkNamed(report, "capture_frame")
	if check == nil || check.Status != "error" {
		t.Fatalf("capture_frame = %+v, want error", check)
	}
	if report.Errors() == 0 {
		t.Fatal("degraded capture did not count as an error")
	}
}

func TestDoctorDetectsBlankFrame(t *testing.T) {
	report := Doctor(tempConfig(t), DoctorOptions{
		AssetsReady: true,
		Permission:  "granted",
		Displays:    []contracts.DisplayInfo{{ID: "1", Width: 1440, Height: 900, Primary: true}},
		Probe: func(context.Context) (CaptureProbe, error) {
			return CaptureProbe{WantWidth: 1440, WantHeight: 900, GotWidth: 1440, GotHeight: 900, Sigma: 0.1}, nil
		},
	})
	check := checkNamed(report, "capture_frame")
	if check == nil || check.Status != "error" {
		t.Fatalf("capture_frame = %+v, want blank error", check)
	}
}

func TestDoctorWarnsOnOccupiedPort(t *testing.T) {
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	port := listener.Addr().(*net.TCPAddr).Port

	report := Doctor(tempConfig(t), DoctorOptions{
		AssetsReady: true,
		Permission:  "denied",
		Port:        port,
	})
	check := checkNamed(report, "gateway_port")
	if check == nil || check.Status != "warn" {
		t.Fatalf("gateway_port = %+v, want warn for %s", check, strconv.Itoa(port))
	}
}

func TestDoctorReportTextAndJSON(t *testing.T) {
	report := Doctor(tempConfig(t), DoctorOptions{AssetsReady: true, Permission: "granted"})
	text := report.Text()
	if text == "" {
		t.Fatal("empty doctor text")
	}
	encoded, err := report.JSON()
	if err != nil || len(encoded) == 0 {
		t.Fatalf("doctor JSON = %q, err = %v", encoded, err)
	}
}

func checkNamed(report DoctorReport, name string) *DoctorCheck {
	for index := range report.Checks {
		if report.Checks[index].Name == name {
			return &report.Checks[index]
		}
	}
	return nil
}
