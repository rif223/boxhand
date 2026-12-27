package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/boxhand/boxhand/internal/auth"
	"github.com/boxhand/boxhand/internal/envs"
	"github.com/rif223/tsbox/client"
)

func TestRunDriverValidation(t *testing.T) {
	s := testServer(t, true)
	st, err := envs.Open(t.TempDir(), filepath.Join(t.TempDir(), "no-tsbox"), "")
	if err != nil {
		t.Fatal(err)
	}
	s.Envs = st
	admin := session(t, s, "root", auth.RoleAdmin)
	entry := filepath.Join(t.TempDir(), "a.ts")
	if err := os.WriteFile(entry, []byte("console.log(1)"), 0o644); err != nil {
		t.Fatal(err)
	}
	body := func(driver string) string {
		b, _ := json.Marshal(map[string]string{"entry": entry, "driver": driver})
		return string(b)
	}
	// A box needs a driver: none, "auto" and unknown ones are refused.
	for _, d := range []string{"", "auto", "docker"} {
		if w := mutate(s.Handler(), "POST", "/api/run?env=local", admin, body(d)); w.Code != http.StatusBadRequest || !strings.Contains(w.Body.String(), "driver") {
			t.Errorf("driver %q: %d %s", d, w.Code, w.Body)
		}
	}
	// A valid driver passes the checks and reaches the CLI (which does not exist here).
	if w := mutate(s.Handler(), "POST", "/api/run?env=local", admin, body("dev")); w.Code == http.StatusBadRequest {
		t.Errorf("dev rejected: %s", w.Body)
	}
}

// "Start daemon" of the default environment uses "tsbox daemon start": a permanent daemon, not one that ends
// when idle. Runs the real tsbox CLI of the module version in its own state directory.
func TestStartDaemonPermanent(t *testing.T) {
	if _, err := exec.LookPath("deno"); err != nil {
		t.Skip("no Deno")
	}
	bin := filepath.Join(t.TempDir(), "tsbox")
	if runtime.GOOS == "windows" {
		bin += ".exe"
	}
	if out, err := exec.Command("go", "build", "-o", bin, "github.com/rif223/tsbox/cmd/tsbox").CombinedOutput(); err != nil {
		t.Fatalf("building tsbox: %v\n%s", err, out)
	}
	state := t.TempDir()
	t.Setenv("TSBOX_STATE", state)
	s := testServer(t, true)
	st, err := envs.Open(t.TempDir(), bin, "")
	if err != nil {
		t.Fatal(err)
	}
	s.Envs = st
	admin := session(t, s, "root", auth.RoleAdmin)
	c, err := client.New(client.UserHost(state))
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	t.Cleanup(func() { _ = c.Shutdown(context.Background()) })

	if w := mutate(s.Handler(), "POST", "/api/envs/local/start", admin, ""); w.Code != http.StatusOK {
		t.Fatalf("start: %d %s", w.Code, w.Body)
	}
	info, err := c.Info(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if info.Autostarted || info.Idle != "" || len(info.Drivers) == 0 {
		t.Errorf("not a permanent tsbox 0.2 daemon: %+v", info)
	}
	w := call(s.Handler(), "GET", "/api/envs", admin, "")
	var list []envView
	_ = json.Unmarshal(w.Body.Bytes(), &list)
	if len(list) == 0 || list[0].Daemon == nil || len(list[0].Daemon.Drivers) == 0 {
		t.Errorf("drivers missing in the environment list: %s", w.Body)
	}
}

// The runtime of a box (tsbox 0.10) reaches the CLI as --runtime; without one the daemon's default applies.
func TestRunRuntime(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("needs a shell script as CLI")
	}
	bin := filepath.Join(t.TempDir(), "tsbox")
	if err := os.WriteFile(bin, []byte("#!/bin/sh\necho \"$@\"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	entry := filepath.Join(t.TempDir(), "a.ts")
	if err := os.WriteFile(entry, []byte("console.log(1)"), 0o644); err != nil {
		t.Fatal(err)
	}
	s := testServer(t, true)
	st, err := envs.Open(t.TempDir(), bin, "")
	if err != nil {
		t.Fatal(err)
	}
	s.Envs = st
	admin := session(t, s, "root", auth.RoleAdmin)
	run := func(body string) *httptest.ResponseRecorder {
		return mutate(s.Handler(), "POST", "/api/run?env=local", admin, body)
	}
	for _, c := range []struct {
		runtime string
		code    int
		want    bool
	}{{"", http.StatusOK, false}, {"quickjs", http.StatusOK, true}, {"--rm", http.StatusBadRequest, false}, {"V8 x", http.StatusBadRequest, false}} {
		b, _ := json.Marshal(map[string]string{"entry": entry, "driver": "gvisor", "runtime": c.runtime})
		w := run(string(b))
		if w.Code != c.code || strings.Contains(w.Body.String(), "--runtime "+c.runtime+" ") != c.want {
			t.Errorf("runtime %q: %d %s", c.runtime, w.Code, w.Body)
		}
	}
}
