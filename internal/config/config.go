package config

import (
	"fmt"
	"os"
	"path/filepath"
	"strconv"
)

type Config struct {
	DataDir      string
	Port         int
	ExplicitPort bool
}

func Load() (Config, error) {
	dataDir := os.Getenv("SNAP_DATA_DIR")
	if dataDir == "" {
		base, err := os.UserConfigDir()
		if err != nil {
			return Config{}, fmt.Errorf("resolve user data directory: %w", err)
		}
		dataDir = filepath.Join(base, "AskShot")
	}
	dataDir, err := filepath.Abs(dataDir)
	if err != nil {
		return Config{}, fmt.Errorf("resolve user data directory: %w", err)
	}
	port, explicit, err := loadPort()
	if err != nil {
		return Config{}, err
	}
	return Config{DataDir: dataDir, Port: port, ExplicitPort: explicit}, nil
}

func loadPort() (int, bool, error) {
	value := os.Getenv("SNAP_PORT")
	if value == "" {
		return 0, false, nil
	}
	port, err := strconv.Atoi(value)
	if err != nil || port < 1 || port > 65535 {
		return 0, true, fmt.Errorf("SNAP_PORT must be between 1 and 65535")
	}
	return port, true, nil
}

func EnsureDirectories(cfg Config) error {
	for _, directory := range []string{
		cfg.DataDir,
		filepath.Join(cfg.DataDir, "chat"),
		filepath.Join(cfg.DataDir, "providers"),
		filepath.Join(cfg.DataDir, "prompts"),
		filepath.Join(cfg.DataDir, "logs"),
	} {
		if err := os.MkdirAll(directory, 0o700); err != nil {
			return fmt.Errorf("create data directory: %w", err)
		}
	}
	return nil
}
