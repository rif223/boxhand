// Package envs manages environments: each environment is one tsbox daemon (tsboxd). Drivers belong to boxes,
// not to environments: one daemon runs boxes with every driver usable on its machine. Boxhand can manage
// daemons itself ("managed", own state directory) or connect to existing ones.
package envs

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"

	"github.com/boxhand/boxhand/internal/cli"
	"github.com/boxhand/boxhand/internal/daemon"
	"github.com/rif223/tsbox/client"
)

// Kinds of environments.
const (
	KindAuto    = "auto"    // like the tsbox CLI: TSBOX_HOST, system socket (Linux), user daemon
	KindHost    = "host"    // a fixed address (unix://… or npipe://…)
	KindManaged = "managed" // Boxhand starts a user daemon with its own state directory
	KindRemote  = "remote"  // another Boxhand that this one forwards requests to (like Dockhand's agent)
)

// Config is the stored definition of an environment.
type Config struct {
	ID        string   `json:"id"`
	Name      string   `json:"name"`
	Kind      string   `json:"kind"`
	Host      string   `json:"host,omitempty"`      // KindHost
	StateDir  string   `json:"stateDir,omitempty"`  // KindManaged
	KeepAlive bool     `json:"keepAlive,omitempty"` // KindManaged: daemon never exits when idle
	Tags      []string `json:"tags,omitempty"`      // free labels like "prod" or "dev" (dashboard filter)
	URL       string   `json:"url,omitempty"`       // KindRemote: address of the other Boxhand
	Token     string   `json:"token,omitempty"`     // KindRemote: API token of the other Boxhand (never sent to the UI)
	RemoteEnv string   `json:"remoteEnv,omitempty"` // KindRemote: environment ID on the other Boxhand
	// KindRemote with https: SHA-256 of the agent's certificate in lowercase hex. The connection is only
	// trusted if the certificate matches, so a self-signed agent certificate is safe.
	Fingerprint string `json:"fingerprint,omitempty"`
}

// NormalizeFingerprint accepts "AB:CD:…", "sha256:abcd…" or plain hex and returns 64 lowercase hex digits.
func NormalizeFingerprint(v string) (string, bool) {
	v = strings.ToLower(strings.TrimSpace(v))
	v = strings.TrimPrefix(strings.TrimPrefix(v, "sha256:"), "sha-256:")
	v = strings.NewReplacer(":", "", " ", "", "-", "").Replace(v)
	if len(v) != 64 {
		return "", false
	}
	for _, r := range v {
		if (r < '0' || r > '9') && (r < 'a' || r > 'f') {
			return "", false
		}
	}
	return v, true
}

func loopbackURLHost(h string) bool {
	if host, _, err := net.SplitHostPort(h); err == nil {
		h = host
	}
	h = strings.Trim(h, "[]")
	if strings.EqualFold(h, "localhost") {
		return true
	}
	ip := net.ParseIP(h)
	return ip != nil && ip.IsLoopback()
}

// Redacted returns the configuration without secrets, for API responses.
func (c Config) Redacted() Config {
	c.Token = ""
	return c
}

// Env is a configured environment with its daemon connection.
type Env struct {
	Config
	Daemon *daemon.Manager
	CLI    cli.Runner
}

// Drivers returns the drivers tsbox supports on this platform.
func Drivers() []string {
	if runtime.GOOS == "linux" {
		return []string{"gvisor", "firecracker", "dev"}
	}
	return []string{"dev"}
}

func newEnv(c Config, bin string) *Env {
	e := &Env{Config: c, CLI: cli.Runner{Bin: bin}}
	switch c.Kind {
	case KindHost:
		e.Daemon = daemon.New(c.Host)
		e.CLI.Env = []string{"TSBOX_HOST=" + c.Host}
	case KindManaged:
		host := client.UserHost(c.StateDir)
		e.Daemon = daemon.New(host)
		e.CLI.Env = []string{"TSBOX_STATE=" + c.StateDir}
		if c.KeepAlive {
			e.CLI.Env = append(e.CLI.Env, "TSBOX_IDLE=0s")
		}
	case KindRemote:
		// Requests go to the other Boxhand. The address is no valid daemon address, so code that would
		// talk to a daemon gets an error instead of reaching a local daemon by accident.
		e.Daemon = daemon.New("remote://" + c.ID)
		e.CLI.Env = []string{"TSBOX_HOST=remote://" + c.ID, "TSBOX_NO_AUTOSTART=1"}
	default:
		e.Daemon = daemon.New("")
	}
	return e
}

// Store keeps the environments in a JSON file.
type Store struct {
	path    string
	dataDir string
	bin     string

	mu   sync.RWMutex
	list []*Env
}

// Open loads the environments; on first start it creates the default "local" (auto) environment.
// fixedHost (from --host) turns the default environment into a host environment.
func Open(dataDir, bin, fixedHost string) (*Store, error) {
	s := &Store{path: filepath.Join(dataDir, "environments.json"), dataDir: dataDir, bin: bin}
	var cfgs []Config
	b, err := os.ReadFile(s.path)
	switch {
	case errors.Is(err, os.ErrNotExist):
		def := Config{ID: "local", Name: "Local", Kind: KindAuto}
		if fixedHost != "" {
			def.Kind, def.Host = KindHost, fixedHost
		}
		cfgs = []Config{def}
	case err != nil:
		return nil, err
	default:
		if err := json.Unmarshal(b, &cfgs); err != nil {
			return nil, fmt.Errorf("%s: %w", s.path, err)
		}
	}
	for _, c := range cfgs {
		s.list = append(s.list, newEnv(c, bin))
	}
	if errors.Is(err, os.ErrNotExist) {
		return s, s.save()
	}
	return s, nil
}

func (s *Store) save() error {
	cfgs := make([]Config, len(s.list))
	for i, e := range s.list {
		cfgs[i] = e.Config
	}
	if err := os.MkdirAll(filepath.Dir(s.path), 0o700); err != nil {
		return err
	}
	b, _ := json.MarshalIndent(cfgs, "", "  ")
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, s.path)
}

// List returns all environments in their configured order.
func (s *Store) List() []*Env {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return append([]*Env(nil), s.list...)
}

// Get returns an environment by ID; an empty ID means the first one.
func (s *Store) Get(id string) (*Env, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if id == "" && len(s.list) > 0 {
		return s.list[0], true
	}
	for _, e := range s.list {
		if e.ID == id {
			return e, true
		}
	}
	return nil, false
}

var idRe = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,31}$`)

// Add validates and stores a new environment.
func (s *Store) Add(c Config) (*Env, error) {
	if c.Name == "" {
		return nil, errors.New("name is required")
	}
	if c.ID == "" {
		c.ID = slug(c.Name)
	}
	c.Tags = cleanTags(c.Tags)
	if !idRe.MatchString(c.ID) {
		return nil, fmt.Errorf("id %q: allowed are a-z, 0-9 and -", c.ID)
	}
	switch c.Kind {
	case KindHost:
		if err := checkHost(&c); err != nil {
			return nil, err
		}
		c.StateDir, c.KeepAlive = "", false
	case KindManaged:
		if c.StateDir == "" {
			c.StateDir = filepath.Join(s.dataDir, "state", c.ID)
		}
		abs, err := filepath.Abs(c.StateDir)
		if err != nil {
			return nil, err
		}
		c.StateDir = abs
		if err := os.MkdirAll(c.StateDir, 0o700); err != nil {
			return nil, err
		}
		c.Host = ""
	case KindAuto:
		c.Host, c.StateDir, c.KeepAlive = "", "", false
	case KindRemote:
		if err := checkRemote(&c); err != nil {
			return nil, err
		}
		c.Host, c.StateDir, c.KeepAlive = "", "", false
	default:
		return nil, fmt.Errorf("unknown kind %q", c.Kind)
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	for _, e := range s.list {
		if e.ID == c.ID {
			return nil, fmt.Errorf("an environment with id %q exists already", c.ID)
		}
		if c.Kind == KindManaged && e.Kind == KindManaged && filepath.Clean(e.StateDir) == filepath.Clean(c.StateDir) {
			return nil, fmt.Errorf("environment %q uses this state directory already", e.Name)
		}
	}
	e := newEnv(c, s.bin)
	s.list = append(s.list, e)
	return e, s.save()
}

func checkHost(c *Config) error {
	c.Host = strings.TrimSpace(c.Host)
	if _, err := client.SocketPath(c.Host); err != nil || c.Host == "" {
		return fmt.Errorf("address %q: use unix://<path> or npipe://<path>", c.Host)
	}
	return nil
}

// checkRemote validates and normalizes the connection settings of a remote environment.
func checkRemote(c *Config) error {
	u, err := url.Parse(strings.TrimSpace(c.URL))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil || u.RawQuery != "" {
		return fmt.Errorf("address %q: use http(s)://host:port of the other Boxhand", c.URL)
	}
	c.URL = strings.TrimSuffix(u.String(), "/")
	switch {
	case u.Scheme == "https":
		fp, ok := NormalizeFingerprint(c.Fingerprint)
		if !ok {
			return errors.New("fingerprint: the SHA-256 of the agent certificate is required (boxhand-agent fingerprint)")
		}
		c.Fingerprint = fp
	case loopbackURLHost(u.Host):
		c.Fingerprint = "" // for example an SSH tunnel to this machine
	default:
		return errors.New("the token would travel unencrypted: use https:// (Boxhand-Agent) or an SSH tunnel to 127.0.0.1")
	}
	c.Token = strings.TrimSpace(c.Token)
	if c.Token == "" {
		return errors.New("an API token of the other Boxhand is required")
	}
	if c.RemoteEnv == "" {
		c.RemoteEnv = "local"
	}
	if !idRe.MatchString(c.RemoteEnv) {
		return fmt.Errorf("remote environment %q: allowed are a-z, 0-9 and -", c.RemoteEnv)
	}
	return nil
}

// Update changes an environment. The ID and kind stay; so does the state directory of a managed
// environment. An empty token keeps the stored one. The daemon connection is rebuilt.
func (s *Store) Update(id string, c Config) (*Env, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	i := -1
	for j, e := range s.list {
		if e.ID == id {
			i = j
		}
	}
	if i < 0 {
		return nil, os.ErrNotExist
	}
	old := s.list[i]
	n := old.Config
	n.Name = strings.TrimSpace(c.Name)
	if n.Name == "" {
		return nil, errors.New("name is required")
	}
	n.Tags = cleanTags(c.Tags)
	switch n.Kind {
	case KindHost:
		n.Host = c.Host
		if err := checkHost(&n); err != nil {
			return nil, err
		}
	case KindManaged:
		n.KeepAlive = c.KeepAlive
	case KindRemote:
		n.URL, n.Fingerprint, n.RemoteEnv = c.URL, c.Fingerprint, c.RemoteEnv
		if t := strings.TrimSpace(c.Token); t != "" {
			n.Token = t
		}
		if err := checkRemote(&n); err != nil {
			return nil, err
		}
	}
	e := newEnv(n, s.bin)
	s.list[i] = e
	if err := s.save(); err != nil {
		s.list[i] = old
		return nil, err
	}
	old.Daemon.Reset()
	return e, nil
}

// Remove deletes an environment from the list (the daemon and its state are left alone).
func (s *Store) Remove(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.list) == 1 {
		return errors.New("the last environment cannot be removed")
	}
	for i, e := range s.list {
		if e.ID == id {
			e.Daemon.Reset()
			s.list = append(s.list[:i], s.list[i+1:]...)
			return s.save()
		}
	}
	return os.ErrNotExist
}

// SetTags replaces the tags of an environment.
func (s *Store) SetTags(id string, tags []string) (*Env, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, e := range s.list {
		if e.ID == id {
			e.Tags = cleanTags(tags)
			return e, s.save()
		}
	}
	return nil, os.ErrNotExist
}

func cleanTags(in []string) []string {
	var out []string
	seen := map[string]bool{}
	for _, t := range in {
		t = strings.ToLower(strings.TrimSpace(t))
		if t == "" || len(t) > 24 || seen[t] {
			continue
		}
		seen[t] = true
		out = append(out, t)
	}
	return out
}

func slug(name string) string {
	out := make([]byte, 0, len(name))
	for _, r := range []byte(name) {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9':
			out = append(out, r)
		case r >= 'A' && r <= 'Z':
			out = append(out, r+32)
		case len(out) > 0 && out[len(out)-1] != '-':
			out = append(out, '-')
		}
	}
	for len(out) > 0 && out[len(out)-1] == '-' {
		out = out[:len(out)-1]
	}
	if len(out) > 32 {
		out = out[:32]
	}
	if len(out) == 0 {
		var b [4]byte
		_, _ = rand.Read(b[:])
		return "env-" + hex.EncodeToString(b[:])
	}
	return string(out)
}
