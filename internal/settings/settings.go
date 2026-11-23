// Package settings stores Boxhand's own settings (shared by all viewers).
package settings

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
)

// Settings are the user-editable options.
type Settings struct {
	DefaultEnv         string `json:"defaultEnv"`         // environment for a browser that has none chosen yet
	RefreshSeconds     int    `json:"refreshSeconds"`     // poll interval of lists and the dashboard
	LogTail            int    `json:"logTail"`            // log lines loaded when opening logs
	ConfirmDestructive bool   `json:"confirmDestructive"` // ask before removing boxes, projects, ...
}

// Defaults are used for missing values.
var Defaults = Settings{RefreshSeconds: 5, LogTail: 500, ConfirmDestructive: true}

// Store keeps the settings in a JSON file.
type Store struct {
	path string
	mu   sync.Mutex
	cur  Settings
}

// Open loads dir/settings.json (or the defaults).
func Open(dir string) (*Store, error) {
	s := &Store{path: filepath.Join(dir, "settings.json"), cur: Defaults}
	b, err := os.ReadFile(s.path)
	switch {
	case errors.Is(err, os.ErrNotExist):
	case err != nil:
		return nil, err
	default:
		if err := json.Unmarshal(b, &s.cur); err != nil {
			return nil, fmt.Errorf("%s: %w", s.path, err)
		}
	}
	return s, nil
}

// Get returns the current settings.
func (s *Store) Get() Settings {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.cur
}

// Validate checks the ranges.
func Validate(v Settings) error {
	if v.RefreshSeconds < 2 || v.RefreshSeconds > 300 {
		return errors.New("refresh interval: 2 to 300 seconds")
	}
	if v.LogTail < 10 || v.LogTail > 10000 {
		return errors.New("log lines: 10 to 10000")
	}
	return nil
}

// Put validates and saves new settings.
func (s *Store) Put(v Settings) (Settings, error) {
	if err := Validate(v); err != nil {
		return s.Get(), err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := os.MkdirAll(filepath.Dir(s.path), 0o700); err != nil {
		return s.cur, err
	}
	b, _ := json.MarshalIndent(v, "", "  ")
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return s.cur, err
	}
	if err := os.Rename(tmp, s.path); err != nil {
		return s.cur, err
	}
	s.cur = v
	return v, nil
}
