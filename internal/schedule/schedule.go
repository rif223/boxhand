package schedule

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"time"
)

// Actions a schedule can run.
var Actions = map[string]string{
	"box.start":    "box",
	"box.stop":     "box",
	"box.restart":  "box",
	"project.up":   "project",
	"project.down": "project",
}

// Schedule is a stored job.
type Schedule struct {
	ID         string    `json:"id"`
	Name       string    `json:"name"`
	Cron       string    `json:"cron"`
	Action     string    `json:"action"`
	Env        string    `json:"env,omitempty"` // box actions: environment of the box
	Target     string    `json:"target"`        // box name or project ID
	Enabled    bool      `json:"enabled"`
	LastRun    time.Time `json:"lastRun,omitzero"`
	LastOK     bool      `json:"lastOk"`
	LastResult string    `json:"lastResult,omitempty"`
}

// Runner executes an action; it returns a short result text.
type Runner func(ctx context.Context, s Schedule) (string, error)

// Store keeps the schedules and runs them.
type Store struct {
	path string
	run  Runner

	mu   sync.Mutex
	list []Schedule
}

// Open loads the schedules from dir/schedules.json.
func Open(dir string, run Runner) (*Store, error) {
	s := &Store{path: filepath.Join(dir, "schedules.json"), run: run}
	b, err := os.ReadFile(s.path)
	if err == nil {
		if err := json.Unmarshal(b, &s.list); err != nil {
			return nil, fmt.Errorf("%s: %w", s.path, err)
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	return s, nil
}

func (s *Store) save() error {
	if err := os.MkdirAll(filepath.Dir(s.path), 0o700); err != nil {
		return err
	}
	b, _ := json.MarshalIndent(s.list, "", "  ")
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, s.path)
}

// View is a schedule with its next run time.
type View struct {
	Schedule
	Next time.Time `json:"next,omitzero"`
}

// List returns all schedules with their next run.
func (s *Store) List() []View {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now()
	out := make([]View, 0, len(s.list))
	for _, sc := range s.list {
		v := View{Schedule: sc}
		if c, err := Parse(sc.Cron); err == nil && sc.Enabled {
			v.Next = c.Next(now)
		}
		out = append(out, v)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

func validate(sc *Schedule) error {
	if sc.Name == "" {
		return errors.New("name is required")
	}
	if _, err := Parse(sc.Cron); err != nil {
		return err
	}
	if _, ok := Actions[sc.Action]; !ok {
		return fmt.Errorf("unknown action %q", sc.Action)
	}
	if sc.Target == "" {
		return errors.New("target is required")
	}
	return nil
}

// Put creates (empty ID) or replaces a schedule.
func (s *Store) Put(sc Schedule) (Schedule, error) {
	if err := validate(&sc); err != nil {
		return sc, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if sc.ID == "" {
		var b [6]byte
		_, _ = rand.Read(b[:])
		sc.ID = hex.EncodeToString(b[:])
		s.list = append(s.list, sc)
		return sc, s.save()
	}
	for i, old := range s.list {
		if old.ID == sc.ID {
			sc.LastRun, sc.LastOK, sc.LastResult = old.LastRun, old.LastOK, old.LastResult
			s.list[i] = sc
			return sc, s.save()
		}
	}
	return sc, os.ErrNotExist
}

// Remove deletes a schedule.
func (s *Store) Remove(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i, sc := range s.list {
		if sc.ID == id {
			s.list = append(s.list[:i], s.list[i+1:]...)
			return s.save()
		}
	}
	return os.ErrNotExist
}

// RunNow executes a schedule immediately and records the result.
func (s *Store) RunNow(ctx context.Context, id string) (Schedule, error) {
	s.mu.Lock()
	var sc Schedule
	found := false
	for _, x := range s.list {
		if x.ID == id {
			sc, found = x, true
		}
	}
	s.mu.Unlock()
	if !found {
		return sc, os.ErrNotExist
	}
	return s.exec(ctx, sc), nil
}

func (s *Store) exec(ctx context.Context, sc Schedule) Schedule {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()
	res, err := s.run(ctx, sc)
	sc.LastRun, sc.LastOK, sc.LastResult = time.Now(), err == nil, res
	if err != nil {
		sc.LastResult = err.Error()
	}
	s.mu.Lock()
	for i, x := range s.list {
		if x.ID == sc.ID {
			s.list[i].LastRun, s.list[i].LastOK, s.list[i].LastResult = sc.LastRun, sc.LastOK, sc.LastResult
		}
	}
	_ = s.save()
	s.mu.Unlock()
	return sc
}

// Loop runs due schedules once per minute until ctx ends.
func (s *Store) Loop(ctx context.Context) {
	last := time.Now().Truncate(time.Minute)
	for {
		next := last.Add(time.Minute)
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Until(next)):
		}
		last = next
		s.mu.Lock()
		var due []Schedule
		for _, sc := range s.list {
			if !sc.Enabled {
				continue
			}
			if c, err := Parse(sc.Cron); err == nil && c.Match(next) {
				due = append(due, sc)
			}
		}
		s.mu.Unlock()
		for _, sc := range due {
			go s.exec(ctx, sc)
		}
	}
}
