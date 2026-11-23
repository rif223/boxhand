package api

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/boxhand/boxhand/internal/auth"
	"github.com/boxhand/boxhand/internal/envs"
)

// fakeRemote is another Boxhand that records what it receives.
type fakeRemote struct {
	mu     sync.Mutex
	seen   []*http.Request
	bodies []string
	status int
}

func (f *fakeRemote) last() (*http.Request, string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.seen) == 0 {
		return nil, ""
	}
	return f.seen[len(f.seen)-1], f.bodies[len(f.bodies)-1]
}

func (f *fakeRemote) count() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.seen)
}

func (f *fakeRemote) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	b, _ := io.ReadAll(r.Body)
	f.mu.Lock()
	f.seen = append(f.seen, r)
	f.bodies = append(f.bodies, string(b))
	status := f.status
	f.mu.Unlock()
	if status != 0 {
		writeErr(w, status, "x", "x")
		return
	}
	switch {
	case r.URL.Path == "/api/envs":
		writeJSON(w, 200, []map[string]any{{"id": "local", "name": "Local", "kind": "host", "daemon": map[string]any{"version": "1", "drivers": []map[string]any{{"name": "firecracker", "isolated": true, "available": true}}}}})
	case r.URL.Path == "/api/projects" && r.Method == http.MethodGet:
		writeJSON(w, 200, []map[string]any{{"id": "p1", "file": "/home/u/a/tsbox.json", "env": "local", "name": "a"}, {"id": "p2", "file": "/x", "env": "other"}})
	case r.URL.Path == "/api/projects" && r.Method == http.MethodPost:
		writeJSON(w, 201, map[string]any{"id": "p9", "file": "/home/u/new/tsbox.json", "env": "local"})
	default:
		writeJSON(w, 200, map[string]any{"ok": true})
	}
}

func remoteSetup(t *testing.T) (*Server, http.Handler, *fakeRemote, string) {
	t.Helper()
	f := &fakeRemote{}
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	s := testServer(t, true)
	st, err := envs.Open(t.TempDir(), "tsbox", "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.Add(envs.Config{ID: "amd", Name: "AMD", Kind: envs.KindRemote, URL: srv.URL + "/", Token: "secret-token"}); err != nil {
		t.Fatal(err)
	}
	s.Envs = st
	admin := session(t, s, "root", auth.RoleAdmin)
	return s, s.Handler(), f, admin
}

func mutate(h http.Handler, method, path, cookie, body string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.RemoteAddr = "192.0.2.1:1234"
	r.Header.Set("X-Boxhand", "1")
	r.Header.Set("Content-Type", "application/json")
	r.AddCookie(&http.Cookie{Name: sessionCookie, Value: cookie})
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func TestRemoteForwardsWithToken(t *testing.T) {
	_, h, f, admin := remoteSetup(t)
	if w := call(h, "GET", "/api/boxes?env=amd&all=1", admin, ""); w.Code != 200 {
		t.Fatalf("list boxes: %d %s", w.Code, w.Body)
	}
	r, _ := f.last()
	if r.URL.Path != "/api/boxes" || r.URL.Query().Get("env") != "local" || r.URL.Query().Get("all") != "1" {
		t.Errorf("forwarded to %s", r.URL)
	}
	if r.Header.Get("Authorization") != "Bearer secret-token" {
		t.Errorf("token header %q", r.Header.Get("Authorization"))
	}
	if r.Header.Get("Cookie") != "" {
		t.Errorf("session cookie leaked: %q", r.Header.Get("Cookie"))
	}

	if w := mutate(h, "POST", "/api/boxes/web/stop?env=amd", admin, ""); w.Code != 200 {
		t.Fatalf("stop: %d %s", w.Code, w.Body)
	}
	if r, _ := f.last(); r.Header.Get("X-Boxhand") != "1" || r.URL.Path != "/api/boxes/web/stop" {
		t.Errorf("mutating request: %s X-Boxhand=%q", r.URL, r.Header.Get("X-Boxhand"))
	}

	if w := mutate(h, "POST", "/api/envs/amd/start", admin, ""); w.Code != 200 {
		t.Fatalf("start daemon: %d %s", w.Code, w.Body)
	}
	if r, _ := f.last(); r.URL.Path != "/api/envs/local/start" {
		t.Errorf("daemon start went to %s", r.URL.Path)
	}
}

func TestRemoteLocalStaysLocal(t *testing.T) {
	_, h, f, admin := remoteSetup(t)
	call(h, "GET", "/api/boxes?env=local", admin, "")
	call(h, "GET", "/api/projects/abc", admin, "")
	if n := f.count(); n != 0 {
		t.Errorf("local requests reached the remote Boxhand %d times", n)
	}
}

func TestRemoteProjects(t *testing.T) {
	_, h, f, admin := remoteSetup(t)
	w := call(h, "GET", "/api/projects", admin, "")
	var list []map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &list); err != nil {
		t.Fatal(w.Body)
	}
	if len(list) != 1 || list[0]["id"] != "amd~p1" || list[0]["env"] != "amd" {
		t.Fatalf("projects: %v", list)
	}

	call(h, "GET", "/api/projects/amd~p1/files", admin, "")
	if r, _ := f.last(); r.URL.Path != "/api/projects/p1/files" {
		t.Errorf("files went to %s", r.URL.Path)
	}

	w = mutate(h, "POST", "/api/projects", admin, `{"path":"/home/u/new","env":"amd","content":"{}"}`)
	if w.Code != 201 {
		t.Fatalf("add: %d %s", w.Code, w.Body)
	}
	if _, body := f.last(); !strings.Contains(body, `"env":"local"`) {
		t.Errorf("remote got %s", body)
	}
	var p map[string]any
	_ = json.Unmarshal(w.Body.Bytes(), &p)
	if p["id"] != "amd~p9" || p["env"] != "amd" {
		t.Errorf("answer %v", p)
	}

	if w := mutate(h, "PUT", "/api/projects/amd~p1", admin, `{"env":"local"}`); w.Code != 400 {
		t.Errorf("moving a remote project: %d", w.Code)
	}
}

func TestRemoteTokenRejected(t *testing.T) {
	_, h, f, admin := remoteSetup(t)
	f.status = http.StatusUnauthorized
	w := call(h, "GET", "/api/boxes?env=amd", admin, "")
	if w.Code != http.StatusBadGateway || !strings.Contains(w.Body.String(), "rejected the API token") {
		t.Errorf("rejected token: %d %s", w.Code, w.Body)
	}
}

func TestRemoteEnvList(t *testing.T) {
	_, h, _, admin := remoteSetup(t)
	w := call(h, "GET", "/api/envs", admin, "")
	if strings.Contains(w.Body.String(), "secret-token") {
		t.Fatal("token in the environment list")
	}
	var list []envView
	_ = json.Unmarshal(w.Body.Bytes(), &list)
	for _, e := range list {
		if e.ID == "amd" && (e.Daemon == nil || len(e.Daemon.Drivers) != 1 || e.Daemon.Drivers[0].Name != "firecracker") {
			t.Errorf("remote status: %+v", e)
		}
	}
}

func TestRemoteNeedsAdmin(t *testing.T) {
	s, h, f, _ := remoteSetup(t)
	viewer := session(t, s, "eve", auth.RoleViewer)
	if w := call(h, "GET", "/api/boxes?env=amd", viewer, ""); w.Code != http.StatusForbidden {
		t.Errorf("viewer: %d", w.Code)
	}
	if f.count() != 0 {
		t.Error("viewer request reached the remote Boxhand")
	}
}

func TestRemoteConfigValidation(t *testing.T) {
	st, err := envs.Open(t.TempDir(), "tsbox", "")
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range []envs.Config{
		{Name: "a", Kind: envs.KindRemote, URL: "ftp://x", Token: "t"},
		{Name: "b", Kind: envs.KindRemote, URL: "http://x"},
		{Name: "c", Kind: envs.KindRemote, URL: "http://user:pw@x", Token: "t"},
	} {
		if _, err := st.Add(c); err == nil {
			t.Errorf("accepted %+v", c)
		}
	}
	e, err := st.Add(envs.Config{Name: "ok", Kind: envs.KindRemote, URL: "http://127.0.0.1:7879/", Token: " t "})
	if err != nil || e.URL != "http://127.0.0.1:7879" || e.Token != "t" || e.RemoteEnv != "local" {
		t.Fatalf("%v %+v", err, e)
	}
}

// fingerprintOf formats a certificate hash the way boxhand-agent prints it (AB:CD:…).
func fingerprintOf(der []byte) string {
	h := sha256.Sum256(der)
	s := strings.ToUpper(hex.EncodeToString(h[:]))
	var parts []string
	for i := 0; i < len(s); i += 2 {
		parts = append(parts, s[i:i+2])
	}
	return strings.Join(parts, ":")
}

// An agent is reached over TLS only with the pinned certificate.
func TestRemotePinnedTLS(t *testing.T) {
	ag := httptest.NewTLSServer(&fakeRemote{})
	t.Cleanup(ag.Close)
	h := sha256.Sum256(ag.Certificate().Raw)
	good := hex.EncodeToString(h[:])

	s := testServer(t, true)
	st, err := envs.Open(t.TempDir(), "tsbox", "")
	if err != nil {
		t.Fatal(err)
	}
	for id, fp := range map[string]string{"good": fingerprintOf(ag.Certificate().Raw), "bad": strings.Repeat("0", 64)} {
		if _, err := st.Add(envs.Config{ID: id, Name: id, Kind: envs.KindRemote, URL: ag.URL, Token: "t", Fingerprint: fp}); err != nil {
			t.Fatal(err)
		}
	}
	s.Envs = st
	admin := session(t, s, "root", auth.RoleAdmin)
	w := call(s.Handler(), "GET", "/api/envs", admin, "")
	var list []envView
	if err := json.Unmarshal(w.Body.Bytes(), &list); err != nil {
		t.Fatal(w.Body)
	}
	for _, e := range list {
		switch e.ID {
		case "good":
			if e.Fingerprint != good || e.Error != "" || e.Daemon == nil {
				t.Errorf("pinned agent: %+v", e)
			}
		case "bad":
			if !strings.Contains(e.Error, "fingerprint") {
				t.Errorf("wrong fingerprint was accepted: %+v", e)
			}
		}
	}
	if w := call(s.Handler(), "GET", "/api/boxes?env=good", admin, ""); w.Code != http.StatusOK {
		t.Errorf("forwarding to the pinned agent: %d %s", w.Code, w.Body)
	}
	if w := call(s.Handler(), "GET", "/api/boxes?env=bad", admin, ""); w.Code != http.StatusBadGateway {
		t.Errorf("forwarding with a wrong fingerprint: %d", w.Code)
	}
}

func TestRemoteTransportRules(t *testing.T) {
	st, err := envs.Open(t.TempDir(), "tsbox", "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.Add(envs.Config{Name: "lan", Kind: envs.KindRemote, URL: "http://192.0.2.10:9001", Token: "t"}); err == nil {
		t.Error("plain http over the network was accepted")
	}
	if _, err := st.Add(envs.Config{Name: "nofp", Kind: envs.KindRemote, URL: "https://192.0.2.10:9001", Token: "t"}); err == nil {
		t.Error("https without fingerprint was accepted")
	}
	fp := "sha256:" + strings.ToUpper(strings.Repeat("ab:", 31)+"ab")
	e, err := st.Add(envs.Config{Name: "ok", Kind: envs.KindRemote, URL: "https://192.0.2.10:9001", Token: "t", Fingerprint: fp})
	if err != nil || e.Fingerprint != strings.Repeat("ab", 32) {
		t.Fatalf("%v %+v", err, e)
	}
}
