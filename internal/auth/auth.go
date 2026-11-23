// Package auth stores Boxhand's user accounts and login sessions.
//
// Passwords are kept as Argon2id hashes and session tokens only as SHA-256 hashes, so the file on disk
// cannot be used to log in. The file is reread when it changes, so `boxhand user reset-password` also
// works while the server is running.
package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/argon2"
)

// Role is what a user may do.
type Role string

const (
	RoleAdmin  Role = "admin"  // everything
	RoleViewer Role = "viewer" // status and logs, no changes, no files
)

const (
	MinPassword = 10
	maxPassword = 1024

	sessionIdle = 7 * 24 * time.Hour
	sessionMax  = 30 * 24 * time.Hour
	seenEvery   = 5 * time.Minute

	// Argon2id parameters (OWASP recommendation).
	argonTime   = 1
	argonMemory = 46 * 1024
	argonLanes  = 1
	argonKey    = 32
)

var (
	ErrCredentials = errors.New("wrong user name or password")
	ErrExists      = errors.New("this user name is already taken")
	ErrNotFound    = errors.New("user not found")
	ErrLastAdmin   = errors.New("the last active admin cannot be removed, disabled or downgraded")
	ErrHasUsers    = errors.New("accounts already exist")
	ErrName        = errors.New("user name: 1 to 32 characters, allowed are a-z, 0-9, dot, dash and underscore")
	ErrRole        = errors.New("unknown role")
	ErrPassword    = fmt.Errorf("password: at least %d characters", MinPassword)

	nameRe = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9._-]{0,31}$`)
)

// User is a stored account.
type User struct {
	ID       string    `json:"id"`
	Name     string    `json:"name"`
	Role     Role      `json:"role"`
	Hash     string    `json:"hash"`
	Disabled bool      `json:"disabled,omitempty"`
	Created  time.Time `json:"created"`
}

// Public is a user without the password hash.
type Public struct {
	ID       string    `json:"id"`
	Name     string    `json:"name"`
	Role     Role      `json:"role"`
	Disabled bool      `json:"disabled"`
	Created  time.Time `json:"created"`
}

func (u User) Public() Public {
	return Public{ID: u.ID, Name: u.Name, Role: u.Role, Disabled: u.Disabled, Created: u.Created}
}

type session struct {
	User    string    `json:"user"`
	Created time.Time `json:"created"`
	Seen    time.Time `json:"seen"`
}

type stored struct {
	Users    []User             `json:"users"`
	Sessions map[string]session `json:"sessions"`
	Tokens   []Token            `json:"tokens,omitempty"`
}

// Store keeps accounts and sessions in dir/auth.json.
type Store struct {
	path string
	mu   sync.Mutex
	data stored
	mod  time.Time
	size int64

	live    map[string]map[int]func() // running requests per session, cancelled on revoke
	nextReq int

	hashing chan struct{} // Argon2 needs a lot of memory: only a few at once
	decoy   string        // verified for unknown users, so response times do not reveal names
	limit   *limiter
}

// Open loads dir/auth.json (or starts without accounts).
func Open(dir string) (*Store, error) {
	s := &Store{
		path:    filepath.Join(dir, "auth.json"),
		data:    stored{Sessions: map[string]session{}},
		live:    map[string]map[int]func(){},
		hashing: make(chan struct{}, 2),
		limit:   newLimiter(),
	}
	if err := s.load(); err != nil {
		return nil, err
	}
	var err error
	if s.decoy, err = s.hash(randomToken()); err != nil {
		return nil, err
	}
	return s, nil
}

func (s *Store) load() error {
	fi, err := os.Stat(s.path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	b, err := os.ReadFile(s.path)
	if err != nil {
		return err
	}
	var d stored
	if err := json.Unmarshal(b, &d); err != nil {
		return fmt.Errorf("%s: %w", s.path, err)
	}
	if d.Sessions == nil {
		d.Sessions = map[string]session{}
	}
	s.data, s.mod, s.size = d, fi.ModTime(), fi.Size()
	return nil
}

// refresh picks up changes made by another process. Call with mu held.
func (s *Store) refresh() {
	fi, err := os.Stat(s.path)
	if err != nil || (fi.ModTime().Equal(s.mod) && fi.Size() == s.size) {
		return
	}
	if s.load() != nil {
		return // keep the last good state
	}
	for key := range s.live {
		if !s.liveKeyExists(key) {
			s.cancelLive(key)
		}
	}
}

func (s *Store) save() error {
	if err := os.MkdirAll(filepath.Dir(s.path), 0o700); err != nil {
		return err
	}
	b, err := json.MarshalIndent(s.data, "", "  ")
	if err != nil {
		return err
	}
	tmp := s.path + ".tmp"
	if err := retryFile(func() error { return os.WriteFile(tmp, b, 0o600) }); err != nil {
		return err
	}
	if err := retryFile(func() error { return os.Rename(tmp, s.path) }); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	if fi, err := os.Stat(s.path); err == nil {
		s.mod, s.size = fi.ModTime(), fi.Size()
	}
	return nil
}

// retryFile repeats a file operation for a moment: on Windows a virus scanner or the search indexer can
// hold a freshly written file open, and replacing it then fails with "Access is denied".
func retryFile(op func() error) error {
	var err error
	for range 25 {
		if err = op(); err == nil {
			return nil
		}
		time.Sleep(20 * time.Millisecond)
	}
	return err
}

// ---------- passwords ----------

func (s *Store) hash(password string) (string, error) {
	s.hashing <- struct{}{}
	defer func() { <-s.hashing }()
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	key := argon2.IDKey([]byte(password), salt, argonTime, argonMemory, argonLanes, argonKey)
	return fmt.Sprintf("$argon2id$v=%d$m=%d,t=%d,p=%d$%s$%s", argon2.Version, argonMemory, argonTime, argonLanes,
		base64.RawStdEncoding.EncodeToString(salt), base64.RawStdEncoding.EncodeToString(key)), nil
}

func (s *Store) verify(encoded, password string) bool {
	s.hashing <- struct{}{}
	defer func() { <-s.hashing }()
	parts := strings.Split(encoded, "$")
	if len(parts) != 6 || parts[1] != "argon2id" {
		return false
	}
	var version int
	var memory, iterations uint32
	var lanes uint8
	if _, err := fmt.Sscanf(parts[2], "v=%d", &version); err != nil || version != argon2.Version {
		return false
	}
	if _, err := fmt.Sscanf(parts[3], "m=%d,t=%d,p=%d", &memory, &iterations, &lanes); err != nil ||
		memory == 0 || memory > 1<<21 || iterations == 0 || iterations > 16 || lanes == 0 {
		return false
	}
	salt, err := base64.RawStdEncoding.DecodeString(parts[4])
	if err != nil {
		return false
	}
	want, err := base64.RawStdEncoding.DecodeString(parts[5])
	if err != nil || len(want) == 0 {
		return false
	}
	got := argon2.IDKey([]byte(password), salt, iterations, memory, lanes, uint32(len(want)))
	return subtle.ConstantTimeCompare(got, want) == 1
}

func checkPassword(p string) error {
	if len([]rune(p)) < MinPassword || len(p) > maxPassword {
		return ErrPassword
	}
	return nil
}

func checkName(n string) error {
	if !nameRe.MatchString(n) {
		return ErrName
	}
	return nil
}

func checkRole(r Role) error {
	if r != RoleAdmin && r != RoleViewer {
		return ErrRole
	}
	return nil
}

func randomToken() string {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		panic(err) // the system's random source is broken: nothing here is safe anymore
	}
	return base64.RawURLEncoding.EncodeToString(b)
}

func newID() string {
	b := make([]byte, 8)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b)
}

// RandomCode returns a one-time code for the first setup or a password reset.
func RandomCode() string { return randomToken()[:20] }

// CheckCode compares a code in constant time.
func CheckCode(got, want string) bool {
	a, b := sha256.Sum256([]byte(got)), sha256.Sum256([]byte(want))
	return want != "" && subtle.ConstantTimeCompare(a[:], b[:]) == 1
}

// ---------- accounts ----------

// HasUsers reports whether at least one account exists (login is then required).
func (s *Store) HasUsers() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.refresh()
	return len(s.data.Users) > 0
}

// List returns all accounts.
func (s *Store) List() []Public {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.refresh()
	out := make([]Public, 0, len(s.data.Users))
	for _, u := range s.data.Users {
		out = append(out, u.Public())
	}
	return out
}

func (s *Store) find(id string) int {
	for i, u := range s.data.Users {
		if u.ID == id {
			return i
		}
	}
	return -1
}

func (s *Store) findName(name string) int {
	for i, u := range s.data.Users {
		if strings.EqualFold(u.Name, name) {
			return i
		}
	}
	return -1
}

func (s *Store) activeAdmins() int {
	n := 0
	for _, u := range s.data.Users {
		if u.Role == RoleAdmin && !u.Disabled {
			n++
		}
	}
	return n
}

func (s *Store) add(name, hash string, role Role) (Public, error) {
	if s.findName(name) >= 0 {
		return Public{}, ErrExists
	}
	u := User{ID: newID(), Name: name, Role: role, Hash: hash, Created: time.Now().UTC()}
	s.data.Users = append(s.data.Users, u)
	if err := s.save(); err != nil {
		s.data.Users = s.data.Users[:len(s.data.Users)-1]
		return Public{}, err
	}
	return u.Public(), nil
}

// Add creates an account.
func (s *Store) Add(name, password string, role Role) (Public, error) {
	if err := checkName(name); err != nil {
		return Public{}, err
	}
	if err := checkRole(role); err != nil {
		return Public{}, err
	}
	if err := checkPassword(password); err != nil {
		return Public{}, err
	}
	h, err := s.hash(password)
	if err != nil {
		return Public{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.refresh()
	return s.add(name, h, role)
}

// Setup creates the first admin. It fails as soon as any account exists.
func (s *Store) Setup(name, password string) (Public, error) {
	if err := checkName(name); err != nil {
		return Public{}, err
	}
	if err := checkPassword(password); err != nil {
		return Public{}, err
	}
	return s.first(name, password)
}

// Migrate turns the old shared BOXHAND_PASSWORD into the account "admin". Its length is not checked,
// because that password is already in use.
func (s *Store) Migrate(password string) (Public, error) { return s.first("admin", password) }

func (s *Store) first(name, password string) (Public, error) {
	h, err := s.hash(password)
	if err != nil {
		return Public{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.refresh()
	if len(s.data.Users) > 0 {
		return Public{}, ErrHasUsers
	}
	return s.add(name, h, RoleAdmin)
}

// Patch is a change to an account; nil fields stay as they are.
type Patch struct {
	Role     *Role   `json:"role"`
	Disabled *bool   `json:"disabled"`
	Password *string `json:"password"`
}

// Update changes an account. Every change ends the user's sessions, so new rights apply at once.
func (s *Store) Update(id string, p Patch) (Public, error) {
	if p.Role != nil {
		if err := checkRole(*p.Role); err != nil {
			return Public{}, err
		}
	}
	var h string
	if p.Password != nil {
		if err := checkPassword(*p.Password); err != nil {
			return Public{}, err
		}
		var err error
		if h, err = s.hash(*p.Password); err != nil {
			return Public{}, err
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.refresh()
	i := s.find(id)
	if i < 0 {
		return Public{}, ErrNotFound
	}
	before := s.data.Users[i]
	u := before
	if p.Role != nil {
		u.Role = *p.Role
	}
	if p.Disabled != nil {
		u.Disabled = *p.Disabled
	}
	if h != "" {
		u.Hash = h
	}
	s.data.Users[i] = u
	if s.activeAdmins() == 0 {
		s.data.Users[i] = before
		return Public{}, ErrLastAdmin
	}
	if err := s.save(); err != nil {
		s.data.Users[i] = before
		return Public{}, err
	}
	s.revokeUser(id, "")
	return u.Public(), nil
}

// Delete removes an account and its sessions.
func (s *Store) Delete(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.refresh()
	i := s.find(id)
	if i < 0 {
		return ErrNotFound
	}
	before := s.data.Users
	s.data.Users = append(append([]User{}, before[:i]...), before[i+1:]...)
	if s.activeAdmins() == 0 {
		s.data.Users = before
		return ErrLastAdmin
	}
	tokens := s.data.Tokens
	s.dropTokens(id)
	if err := s.save(); err != nil {
		s.data.Users, s.data.Tokens = before, tokens
		return err
	}
	s.revokeUser(id, "")
	return nil
}

// ChangePassword is the user's own change. Other sessions of the user end, keep stays logged in.
func (s *Store) ChangePassword(id, current, next, keep string) error {
	if err := checkPassword(next); err != nil {
		return err
	}
	s.mu.Lock()
	i := s.find(id)
	var old string
	if i >= 0 {
		old = s.data.Users[i].Hash
	}
	s.mu.Unlock()
	if i < 0 || !s.verify(old, current) {
		return ErrCredentials
	}
	h, err := s.hash(next)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.refresh()
	if i = s.find(id); i < 0 || s.data.Users[i].Hash != old {
		return ErrCredentials // changed in the meantime
	}
	s.data.Users[i].Hash = h
	if err := s.save(); err != nil {
		s.data.Users[i].Hash = old
		return err
	}
	s.revokeUser(id, keep)
	return nil
}

// ResetPassword sets a new random password (for the local command line). A disabled account is
// enabled again, so an admin who locked themselves out can get back in.
func (s *Store) ResetPassword(name string) (string, error) {
	password := RandomCode()
	h, err := s.hash(password)
	if err != nil {
		return "", err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.refresh()
	i := s.findName(name)
	if i < 0 {
		return "", ErrNotFound
	}
	s.data.Users[i].Hash = h
	s.data.Users[i].Disabled = false
	s.revokeUser(s.data.Users[i].ID, "")
	if err := s.save(); err != nil {
		return "", err
	}
	return password, nil
}

// ---------- sessions ----------

// Login checks a name and password and returns the user.
func (s *Store) Login(name, password string) (Public, error) {
	s.mu.Lock()
	s.refresh()
	i := s.findName(name)
	hash, disabled := s.decoy, false
	var u User
	if i >= 0 {
		u = s.data.Users[i]
		hash, disabled = u.Hash, u.Disabled
	}
	s.mu.Unlock()
	if len(password) > maxPassword {
		password = password[:maxPassword]
	}
	if !s.verify(hash, password) || i < 0 || disabled {
		return Public{}, ErrCredentials
	}
	return u.Public(), nil
}

func tokenKey(token string) string {
	h := sha256.Sum256([]byte(token))
	return hex.EncodeToString(h[:])
}

// NewSession starts a session and returns its token (only its hash is stored).
func (s *Store) NewSession(userID string) (string, error) {
	token := randomToken()
	now := time.Now().UTC()
	s.mu.Lock()
	defer s.mu.Unlock()
	s.refresh()
	for k, v := range s.data.Sessions {
		if expired(v, now) {
			delete(s.data.Sessions, k)
		}
	}
	s.data.Sessions[tokenKey(token)] = session{User: userID, Created: now, Seen: now}
	if err := s.save(); err != nil {
		delete(s.data.Sessions, tokenKey(token))
		return "", err
	}
	return token, nil
}

func expired(v session, now time.Time) bool {
	return now.Sub(v.Seen) > sessionIdle || now.Sub(v.Created) > sessionMax
}

// Session returns the user of a token and the session's key.
func (s *Store) Session(token string) (Public, string, bool) {
	if token == "" {
		return Public{}, "", false
	}
	key := tokenKey(token)
	now := time.Now().UTC()
	s.mu.Lock()
	defer s.mu.Unlock()
	s.refresh()
	v, ok := s.data.Sessions[key]
	if !ok {
		return Public{}, "", false
	}
	i := s.find(v.User)
	if expired(v, now) || i < 0 || s.data.Users[i].Disabled {
		delete(s.data.Sessions, key)
		_ = s.save()
		s.cancelLive(key)
		return Public{}, "", false
	}
	if now.Sub(v.Seen) > seenEvery {
		v.Seen = now
		s.data.Sessions[key] = v
		_ = s.save()
	}
	return s.data.Users[i].Public(), key, true
}

// Revoke ends one session.
func (s *Store) Revoke(key string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.refresh()
	if _, ok := s.data.Sessions[key]; ok {
		delete(s.data.Sessions, key)
		_ = s.save()
	}
	s.cancelLive(key)
}

// revokeUser ends all sessions of a user except keep. Call with mu held.
func (s *Store) revokeUser(id, keep string) {
	if keep == "" {
		s.cancelTokens(id) // running token requests re-check the new rights
	}
	changed := false
	for k, v := range s.data.Sessions {
		if v.User == id && k != keep {
			delete(s.data.Sessions, k)
			s.cancelLive(k)
			changed = true
		}
	}
	if changed {
		_ = s.save()
	}
}

func (s *Store) cancelLive(key string) {
	for _, cancel := range s.live[key] {
		cancel()
	}
	delete(s.live, key)
}

// Track registers a running request (for example a log stream), so that ending the session stops it.
// The returned function unregisters it.
func (s *Store) Track(key string, cancel func()) func() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.nextReq++
	id := s.nextReq
	if s.live[key] == nil {
		s.live[key] = map[int]func(){}
	}
	s.live[key][id] = cancel
	return func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		delete(s.live[key], id)
		if len(s.live[key]) == 0 {
			delete(s.live, key)
		}
	}
}

// ---------- login throttling ----------

type attempts struct {
	fails int
	until time.Time
	last  time.Time
}

// limiter slows down password guessing, per address and per name+address. A name alone is not used,
// so nobody can lock an admin out from elsewhere.
type limiter struct {
	mu sync.Mutex
	m  map[string]*attempts
}

func newLimiter() *limiter { return &limiter{m: map[string]*attempts{}} }

const (
	freeFails   = 5
	freeFailsIP = 20
	maxBlock    = 15 * time.Minute
	forgetAfter = time.Hour
	maxTracked  = 10000
)

// Wait returns how long this address must wait before its next attempt.
func (s *Store) Wait(ip, name string) time.Duration {
	l := s.limit
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	var wait time.Duration
	for _, k := range []string{"ip|" + ip, "name|" + strings.ToLower(name) + "|" + ip} {
		if a := l.m[k]; a != nil && a.until.After(now) {
			wait = max(wait, a.until.Sub(now))
		}
	}
	return wait
}

// Failed records a failed attempt.
func (s *Store) Failed(ip, name string) {
	l := s.limit
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	if len(l.m) >= maxTracked {
		for k, a := range l.m {
			if now.Sub(a.last) > forgetAfter || len(l.m) >= maxTracked {
				delete(l.m, k)
			}
		}
	}
	bump := func(k string, free int) {
		a := l.m[k]
		if a == nil || now.Sub(a.last) > forgetAfter {
			a = &attempts{}
			l.m[k] = a
		}
		a.fails++
		a.last = now
		if over := a.fails - free; over > 0 {
			block := maxBlock
			if over < 10 {
				block = min(time.Second<<over, maxBlock)
			}
			a.until = now.Add(block)
		}
	}
	bump("ip|"+ip, freeFailsIP)
	bump("name|"+strings.ToLower(name)+"|"+ip, freeFails)
}

// Succeeded clears the counter of this name and address.
func (s *Store) Succeeded(ip, name string) {
	l := s.limit
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.m, "name|"+strings.ToLower(name)+"|"+ip)
	delete(l.m, "ip|"+ip)
}
