package api

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/boxhand/boxhand/internal/auth"
	"github.com/boxhand/boxhand/internal/envs"
)

func TestEnvUpdateRenameKeepsToken(t *testing.T) {
	s, h, f, admin := remoteSetup(t)
	w := mutate(h, "PUT", "/api/envs/amd", admin, `{"id":"other","name":"AMD Server","kind":"host","url":"`+mustEnv(t, s, "amd").URL+`","tags":["Prod"]}`)
	if w.Code != http.StatusOK {
		t.Fatalf("update: %d %s", w.Code, w.Body)
	}
	if strings.Contains(w.Body.String(), "secret-token") {
		t.Fatal("token in the answer")
	}
	var v envView
	_ = json.Unmarshal(w.Body.Bytes(), &v)
	if v.ID != "amd" || v.Name != "AMD Server" || v.Kind != envs.KindRemote || len(v.Tags) != 1 || v.Tags[0] != "prod" {
		t.Errorf("answer %+v", v)
	}
	e := mustEnv(t, s, "amd")
	if e.Token != "secret-token" || e.Name != "AMD Server" {
		t.Errorf("stored %+v", e.Config)
	}
	if _, ok := s.Envs.Get("other"); ok {
		t.Error("the ID was changed")
	}
	call(h, "GET", "/api/boxes?env=amd", admin, "")
	if r, _ := f.last(); r == nil || r.Header.Get("Authorization") != "Bearer secret-token" {
		t.Error("the kept token is not used")
	}
	if w := call(h, "GET", "/api/envs", admin, ""); strings.Contains(w.Body.String(), "secret-token") {
		t.Error("token in the environment list")
	}
}

func TestEnvUpdateReplacesToken(t *testing.T) {
	s, h, f, admin := remoteSetup(t)
	url := mustEnv(t, s, "amd").URL
	w := mutate(h, "PUT", "/api/envs/amd", admin, `{"name":"AMD","url":"`+url+`","token":" new-token ","remoteEnv":"fc"}`)
	if w.Code != http.StatusOK || strings.Contains(w.Body.String(), "new-token") {
		t.Fatalf("update: %d %s", w.Code, w.Body)
	}
	if e := mustEnv(t, s, "amd"); e.Token != "new-token" || e.RemoteEnv != "fc" {
		t.Errorf("stored %+v", e.Config)
	}
	call(h, "GET", "/api/boxes?env=amd", admin, "")
	r, _ := f.last()
	if r.Header.Get("Authorization") != "Bearer new-token" || r.URL.Query().Get("env") != "fc" {
		t.Errorf("forwarded with %q to %s", r.Header.Get("Authorization"), r.URL)
	}
}

func TestEnvUpdateRejectsInvalid(t *testing.T) {
	s, h, _, admin := remoteSetup(t)
	before := mustEnv(t, s, "amd").Config
	for _, body := range []string{
		`{"name":"AMD","url":"https://192.0.2.10:9001","fingerprint":"abc"}`,
		`{"name":"AMD","url":"https://192.0.2.10:9001"}`,
		`{"name":"AMD","url":"http://192.0.2.10:9001"}`,
		`{"name":"","url":"` + before.URL + `"}`,
	} {
		if w := mutate(h, "PUT", "/api/envs/amd", admin, body); w.Code != http.StatusBadRequest {
			t.Errorf("%s: %d %s", body, w.Code, w.Body)
		}
	}
	if after := mustEnv(t, s, "amd").Config; after.URL != before.URL || after.Fingerprint != "" || after.Name != "AMD" {
		t.Errorf("changed by a rejected update: %+v", after)
	}
	if w := mutate(h, "PUT", "/api/envs/nope", admin, `{"name":"x"}`); w.Code != http.StatusNotFound {
		t.Errorf("unknown environment: %d", w.Code)
	}
}

func TestEnvUpdateNeedsAdmin(t *testing.T) {
	s, h, _, _ := remoteSetup(t)
	viewer := session(t, s, "eve", auth.RoleViewer)
	if w := mutate(h, "PUT", "/api/envs/amd", viewer, `{"name":"x"}`); w.Code != http.StatusForbidden {
		t.Errorf("viewer: %d", w.Code)
	}
	if mustEnv(t, s, "amd").Name != "AMD" {
		t.Error("viewer changed the environment")
	}
	if a, target := s.describe(httptest.NewRequest("PUT", "/api/envs/amd", nil)); a != "env.update" || target != "amd" {
		t.Errorf("activity %q %q", a, target)
	}
}

// A new fingerprint is used right away, not the cached connection of the old one.
func TestEnvUpdateFingerprint(t *testing.T) {
	ag := httptest.NewTLSServer(&fakeRemote{})
	t.Cleanup(ag.Close)
	s := testServer(t, true)
	st, err := envs.Open(t.TempDir(), "tsbox", "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.Add(envs.Config{ID: "ag", Name: "ag", Kind: envs.KindRemote, URL: ag.URL, Token: "t", Fingerprint: strings.Repeat("0", 64)}); err != nil {
		t.Fatal(err)
	}
	s.Envs = st
	admin := session(t, s, "root", auth.RoleAdmin)
	h := s.Handler()
	if w := call(h, "GET", "/api/boxes?env=ag", admin, ""); w.Code != http.StatusBadGateway {
		t.Fatalf("wrong fingerprint: %d", w.Code)
	}
	w := mutate(h, "PUT", "/api/envs/ag", admin, `{"name":"ag","url":"`+ag.URL+`","fingerprint":"`+fingerprintOf(ag.Certificate().Raw)+`"}`)
	if w.Code != http.StatusOK {
		t.Fatalf("update: %d %s", w.Code, w.Body)
	}
	if w := call(h, "GET", "/api/boxes?env=ag", admin, ""); w.Code != http.StatusOK {
		t.Errorf("after the new fingerprint: %d %s", w.Code, w.Body)
	}
	sum := sha256.Sum256(ag.Certificate().Raw)
	if e := mustEnv(t, s, "ag"); e.Fingerprint != hex.EncodeToString(sum[:]) || e.Token != "t" {
		t.Errorf("stored %+v", e.Config)
	}
	if _, ok := transports.Load("ag|" + strings.Repeat("0", 64)); ok {
		t.Error("transport of the old fingerprint is still cached")
	}
}

func TestEnvUpdateOtherKinds(t *testing.T) {
	dir := t.TempDir()
	st, err := envs.Open(dir, "tsbox", "")
	if err != nil {
		t.Fatal(err)
	}
	m, err := st.Add(envs.Config{Name: "dev", Kind: envs.KindManaged})
	if err != nil {
		t.Fatal(err)
	}
	e, err := st.Update(m.ID, envs.Config{Name: "Dev 2", KeepAlive: true, StateDir: "/elsewhere", Kind: envs.KindHost})
	if err != nil || e.ID != m.ID || e.Name != "Dev 2" || !e.KeepAlive || e.StateDir != m.StateDir || e.Kind != envs.KindManaged {
		t.Fatalf("%v %+v", err, e)
	}
	h, err := st.Add(envs.Config{Name: "sock", Kind: envs.KindHost, Host: "unix:///run/a.sock"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.Update(h.ID, envs.Config{Name: "sock", Host: "tcp://x"}); err == nil {
		t.Error("invalid address accepted")
	}
	e, err = st.Update(h.ID, envs.Config{Name: "sock", Host: "unix:///run/b.sock"})
	if err != nil || e.Host != "unix:///run/b.sock" || e.Daemon.Candidates()[0] != "unix:///run/b.sock" {
		t.Fatalf("%v %+v", err, e)
	}
	// The change is stored.
	again, err := envs.Open(dir, "tsbox", "")
	if err != nil {
		t.Fatal(err)
	}
	if e, _ := again.Get(m.ID); e == nil || e.Name != "Dev 2" {
		t.Errorf("not saved: %+v", e)
	}
}

func mustEnv(t *testing.T, s *Server, id string) *envs.Env {
	t.Helper()
	e, ok := s.Envs.Get(id)
	if !ok {
		t.Fatalf("environment %s missing", id)
	}
	return e
}
