// Package notify sends notifications about problems (crashes, OOM, …) to ntfy, Discord, Slack, Gotify or a
// generic webhook.
package notify

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

// Event kinds a channel can subscribe to.
var Kinds = []string{"script_crash", "oom", "script_unhealthy", "circuit_open", "box_quarantined", "box_failed", "integrity_failed", "violation", "schedule_failed"}

// Channel types.
var Types = []string{"ntfy", "discord", "slack", "gotify", "webhook"}

// Channel is one notification target.
type Channel struct {
	ID      string   `json:"id"`
	Name    string   `json:"name"`
	Type    string   `json:"type"`
	URL     string   `json:"url"`
	Token   string   `json:"token,omitempty"` // gotify app token, ntfy access token
	Events  []string `json:"events"`
	Envs    []string `json:"envs,omitempty"` // empty = all environments
	Enabled bool     `json:"enabled"`
}

// Message is what gets sent.
type Message struct {
	Kind   string    `json:"kind"`
	Env    string    `json:"env"`
	Box    string    `json:"box,omitempty"`
	Script string    `json:"script,omitempty"`
	Reason string    `json:"reason,omitempty"`
	Code   int       `json:"code,omitempty"`
	Detail string    `json:"detail,omitempty"`
	At     time.Time `json:"at"`
	Title  string    `json:"title"`
	Text   string    `json:"text"`
}

// Store keeps the channels and sends messages.
type Store struct {
	path   string
	client *http.Client

	mu   sync.Mutex
	list []Channel
	seen map[string]time.Time // de-duplication of identical messages
}

// Open loads dir/notifications.json.
func Open(dir string) (*Store, error) {
	s := &Store{path: filepath.Join(dir, "notifications.json"), client: &http.Client{Timeout: 10 * time.Second}, seen: map[string]time.Time{}}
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

// List returns all channels sorted by name.
func (s *Store) List() []Channel {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := append([]Channel{}, s.list...)
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

// Get returns a channel by ID.
func (s *Store) Get(id string) (Channel, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, c := range s.list {
		if c.ID == id {
			return c, true
		}
	}
	return Channel{}, false
}

func validate(c *Channel) error {
	if strings.TrimSpace(c.Name) == "" {
		return errors.New("name is required")
	}
	ok := false
	for _, t := range Types {
		ok = ok || t == c.Type
	}
	if !ok {
		return fmt.Errorf("unknown type %q", c.Type)
	}
	u, err := url.Parse(c.URL)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return errors.New("URL must start with http:// or https://")
	}
	var events []string
	for _, e := range c.Events {
		for _, k := range Kinds {
			if e == k {
				events = append(events, e)
			}
		}
	}
	if len(events) == 0 {
		return errors.New("choose at least one event")
	}
	c.Events = events
	return nil
}

// Put creates (empty ID) or replaces a channel.
func (s *Store) Put(c Channel) (Channel, error) {
	if err := validate(&c); err != nil {
		return c, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if c.ID == "" {
		var b [6]byte
		_, _ = rand.Read(b[:])
		c.ID = hex.EncodeToString(b[:])
		s.list = append(s.list, c)
		return c, s.save()
	}
	for i := range s.list {
		if s.list[i].ID == c.ID {
			s.list[i] = c
			return c, s.save()
		}
	}
	return c, os.ErrNotExist
}

// Remove deletes a channel.
func (s *Store) Remove(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i, c := range s.list {
		if c.ID == id {
			s.list = append(s.list[:i], s.list[i+1:]...)
			return s.save()
		}
	}
	return os.ErrNotExist
}

// Dispatch sends m to every enabled channel that subscribed to its kind and environment. Identical
// messages (same kind, env, box, script) are sent at most once per minute.
func (s *Store) Dispatch(ctx context.Context, m Message) {
	key := m.Kind + "|" + m.Env + "|" + m.Box + "|" + m.Script
	s.mu.Lock()
	if t, ok := s.seen[key]; ok && time.Since(t) < time.Minute {
		s.mu.Unlock()
		return
	}
	s.seen[key] = time.Now()
	for k, t := range s.seen {
		if time.Since(t) > 10*time.Minute {
			delete(s.seen, k)
		}
	}
	var targets []Channel
	for _, c := range s.list {
		if c.Enabled && contains(c.Events, m.Kind) && (len(c.Envs) == 0 || contains(c.Envs, m.Env)) {
			targets = append(targets, c)
		}
	}
	s.mu.Unlock()
	for _, c := range targets {
		go func() { _ = s.Send(ctx, c, m) }()
	}
}

func contains(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

// Send delivers one message to one channel.
func (s *Store) Send(ctx context.Context, c Channel, m Message) error {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
	defer cancel()
	var (
		body   []byte
		ctype  = "application/json"
		target = c.URL
		header = http.Header{}
	)
	switch c.Type {
	case "ntfy":
		body, ctype = []byte(m.Text), "text/plain; charset=utf-8"
		header.Set("Title", m.Title)
		header.Set("Tags", "package")
		if m.Kind == "oom" || m.Kind == "box_quarantined" || m.Kind == "integrity_failed" || m.Kind == "violation" {
			header.Set("Priority", "high")
		}
		if c.Token != "" {
			header.Set("Authorization", "Bearer "+c.Token)
		}
	case "discord":
		body, _ = json.Marshal(map[string]string{"content": "**" + m.Title + "**\n" + m.Text})
	case "slack":
		body, _ = json.Marshal(map[string]string{"text": "*" + m.Title + "*\n" + m.Text})
	case "gotify":
		u, _ := url.Parse(strings.TrimRight(c.URL, "/") + "/message")
		q := u.Query()
		q.Set("token", c.Token)
		u.RawQuery = q.Encode()
		target = u.String()
		body, _ = json.Marshal(map[string]any{"title": m.Title, "message": m.Text, "priority": 6})
	default: // webhook
		body, _ = json.Marshal(m)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, target, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header = header
	req.Header.Set("Content-Type", ctype)
	req.Header.Set("User-Agent", "Boxhand")
	resp, err := s.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 300))
		return fmt.Errorf("%s answered %d: %s", c.Type, resp.StatusCode, strings.TrimSpace(string(b)))
	}
	return nil
}
