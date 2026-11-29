package api

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/boxhand/boxhand/internal/auth"
	"github.com/boxhand/boxhand/internal/cli"
	"github.com/boxhand/boxhand/internal/envs"
	"github.com/rif223/tsbox"
	"github.com/rif223/tsbox/client"
)

func TestApplyBoxUpdate(t *testing.T) {
	spec := func() tsbox.BoxSpec {
		return tsbox.BoxSpec{Limits: tsbox.Limits{Memory: 128 << 20, CPU: 0.5, PIDs: 64},
			Scripts: []tsbox.ScriptSpec{{Name: "main", Params: json.RawMessage(`{"a":1}`)}}}
	}
	s := spec()
	if msg := applyBoxUpdate(&s, boxUpdate{Memory: "256Mi", CPU: 2, PIDs: 128, Params: map[string]string{"main": ` {"b":2} `}}); msg != "" {
		t.Fatal(msg)
	}
	if s.Limits.Memory != 256<<20 || s.Limits.CPU != 2 || s.Limits.PIDs != 128 || string(s.Scripts[0].Params) != `{"b":2}` {
		t.Fatalf("applied: %+v", s)
	}
	s = spec()
	if msg := applyBoxUpdate(&s, boxUpdate{Params: map[string]string{"main": ""}}); msg != "" || s.Scripts[0].Params != nil || s.Limits.Memory != 128<<20 {
		t.Fatalf("clearing params: %q %+v", msg, s)
	}
	for _, bad := range []boxUpdate{
		{Memory: "lots"},
		{CPU: -1},
		{PIDs: -1},
		{Params: map[string]string{"other": "{}"}},
		{Params: map[string]string{"main": "{"}},
		{Params: map[string]string{"main": `"` + strings.Repeat("x", tsbox.MaxParams) + `"`}},
	} {
		s := spec()
		if msg := applyBoxUpdate(&s, bad); msg == "" {
			t.Errorf("accepted %+v", bad)
		}
	}
}

func TestApplyBoxUpdateHealth(t *testing.T) {
	s := tsbox.BoxSpec{Scripts: []tsbox.ScriptSpec{{Name: "main"}}}
	up := boxUpdate{Health: map[string]*healthReq{"main": {Interval: "10s", Timeout: "2s", Retries: 5, StartPeriod: "1m", OnUnhealthy: "restart"}}}
	if msg := applyBoxUpdate(&s, up); msg != "" {
		t.Fatal(msg)
	}
	want := tsbox.HealthCheck{Interval: 10 * time.Second, Timeout: 2 * time.Second, Retries: 5, StartPeriod: time.Minute, OnUnhealthy: tsbox.HealthActionRestart}
	if h := s.Scripts[0].Health; h == nil || *h != want {
		t.Fatalf("health: %+v", h)
	}
	var off boxUpdate
	if err := json.Unmarshal([]byte(`{"health":{"main":null}}`), &off); err != nil {
		t.Fatal(err)
	}
	if msg := applyBoxUpdate(&s, off); msg != "" || s.Scripts[0].Health != nil {
		t.Fatalf("removing the check: %q %+v", msg, s.Scripts[0].Health)
	}
	for _, bad := range []healthReq{{Interval: "500ms"}, {Interval: "10s", Timeout: "20s"}, {Retries: 101}, {OnUnhealthy: "kill"}, {StartPeriod: "soon"}} {
		if msg := applyBoxUpdate(&s, boxUpdate{Health: map[string]*healthReq{"main": &bad}}); msg == "" {
			t.Errorf("%+v accepted", bad)
		}
	}
	if msg := applyBoxUpdate(&s, boxUpdate{Health: map[string]*healthReq{"other": {}}}); msg == "" {
		t.Error("unknown script accepted")
	}
}

func TestEmitPayload(t *testing.T) {
	if b, msg := emitPayload(boxEmit{Topic: " ping ", Data: `{"n":1}`}); msg != "" || string(b) != `{"data":{"n":1},"topic":"ping"}` {
		t.Fatalf("%s %q", b, msg)
	}
	if b, msg := emitPayload(boxEmit{Topic: "ping"}); msg != "" || string(b) != `{"topic":"ping"}` {
		t.Fatalf("%s %q", b, msg)
	}
	for _, bad := range []boxEmit{{}, {Topic: strings.Repeat("x", 65)}, {Topic: "a", Data: "nope"}} {
		if _, msg := emitPayload(bad); msg == "" {
			t.Errorf("accepted %+v", bad)
		}
	}
}

// TestUpdateEmitCron runs a box with inbox and cron through the API against a real tsbox daemon (dev
// driver), sends it a message, reads the answer and changes the box in place.
func TestUpdateEmitCron(t *testing.T) {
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

	entry := filepath.Join(t.TempDir(), "echo.ts")
	script := `import { inbox } from "@tsbox/inbox";
import { kv } from "@tsbox/kv";
inbox.on(async (msg) => { await kv.set("last", msg); if (msg.topic === "ping") inbox.send("pong", msg.data); });
`
	if err := os.WriteFile(entry, []byte(script), 0o644); err != nil {
		t.Fatal(err)
	}
	run := func(name string, cron ...string) cli.Result {
		t.Helper()
		b, _ := json.Marshal(map[string]any{"entry": entry, "name": name, "driver": "dev", "memory": "128Mi",
			"sdks": []string{"log", "inbox", "kv"}, "cron": cron})
		w := mutate(s.Handler(), "POST", "/api/run?env=local", admin, string(b))
		if w.Code != http.StatusOK {
			t.Fatalf("run %s: %d %s", name, w.Code, w.Body)
		}
		var res cli.Result
		_ = json.Unmarshal(w.Body.Bytes(), &res)
		return res
	}
	// tsbox refuses an invalid schedule when the box is created.
	if res := run("bad", "x=* *"); res.ExitCode == 0 {
		t.Fatalf("invalid cron schedule accepted: %+v", res)
	}
	if res := run("echo", "fast=@every 1h"); res.ExitCode != 0 {
		t.Fatalf("run: %+v", res)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	info, err := c.Inspect(ctx, "echo")
	if err != nil {
		t.Fatal(err)
	}
	var cron *tsbox.SDKUse
	for i := range info.Spec.SDKs {
		if info.Spec.SDKs[i].Name == "cron" {
			cron = &info.Spec.SDKs[i]
		}
	}
	if cron == nil || len(cron.Grants["schedule"]) != 1 || cron.Grants["schedule"][0] != "fast=@every 1h" {
		t.Fatalf("cron grant missing: %+v", info.Spec.SDKs)
	}

	// Emit until the script has subscribed, then wait for its answer.
	since := time.Now()
	delivered := 0
	for delivered == 0 && ctx.Err() == nil {
		w := mutate(s.Handler(), "POST", "/api/boxes/echo/emit?env=local", admin, `{"topic":"ping","data":"{\"n\":7}"}`)
		if w.Code != http.StatusOK {
			t.Fatalf("emit: %d %s", w.Code, w.Body)
		}
		var r struct{ Delivered int }
		_ = json.Unmarshal(w.Body.Bytes(), &r)
		if delivered = r.Delivered; delivered == 0 {
			time.Sleep(200 * time.Millisecond)
		}
	}
	answered := false
	for ev, err := range c.Events(ctx, since, "echo") {
		if err != nil {
			t.Fatalf("no answer of the script: %v", err)
		}
		if ev.Kind == tsbox.EventScriptMessage && ev.Detail == "pong" && string(ev.Payload) == `{"n":7}` {
			answered = true
			break
		}
	}
	if !answered {
		t.Fatal("no script_message")
	}

	// The script stored the message: the storage area (named after the file) through the daemon's kv API.
	w := mutate(s.Handler(), "GET", "/api/storage?env=local", admin, "")
	var areas []storageArea
	_ = json.Unmarshal(w.Body.Bytes(), &areas)
	if w.Code != http.StatusOK || len(areas) != 1 || areas[0].Storage != "echo" || areas[0].Keys != 1 || len(areas[0].UsedBy) != 1 {
		t.Fatalf("storage list: %d %s", w.Code, w.Body)
	}
	w = mutate(s.Handler(), "GET", "/api/storage/echo/main?env=local", admin, "")
	var rows []kvRow
	_ = json.Unmarshal(w.Body.Bytes(), &rows)
	if w.Code != http.StatusOK || len(rows) != 1 || rows[0].Key != "last" || rows[0].Version == 0 || !strings.Contains(string(rows[0].Value), `"n":7`) {
		t.Fatalf("storage entries: %d %s", w.Code, w.Body)
	}
	if w := mutate(s.Handler(), "GET", "/api/storage/echo/nope?env=local", admin, ""); w.Code != http.StatusNotFound {
		t.Fatalf("missing storage area: %d %s", w.Code, w.Body)
	}

	// Change limits and parameters in place.
	name := info.Spec.Scripts[0].Name
	body, _ := json.Marshal(map[string]any{"memory": "256Mi", "params": map[string]string{name: `{"v":2}`}})
	if w := mutate(s.Handler(), "PUT", "/api/boxes/echo?env=local", admin, string(body)); w.Code != http.StatusOK {
		t.Fatalf("update: %d %s", w.Code, w.Body)
	}
	info, err = c.Inspect(ctx, "echo")
	if err != nil {
		t.Fatal(err)
	}
	if info.Spec.Limits.Memory != 256<<20 || string(info.Spec.Scripts[0].Params) != `{"v":2}` {
		t.Fatalf("not updated: %+v %s", info.Spec.Limits, info.Spec.Scripts[0].Params)
	}
	// The entry file: read it, change it and rebuild the box from it.
	w = mutate(s.Handler(), "GET", "/api/boxes/echo/script?env=local", admin, "")
	var file struct {
		Script, Path, Content string
		Editable              bool
	}
	_ = json.Unmarshal(w.Body.Bytes(), &file)
	if w.Code != http.StatusOK || file.Content != script || !file.Editable || filepath.Clean(file.Path) != filepath.Clean(entry) {
		t.Fatalf("read script: %d %+v", w.Code, file)
	}
	changed, _ := json.Marshal(map[string]string{"content": strings.Replace(script, `"pong"`, `"pong2"`, 1)})
	if w := mutate(s.Handler(), "PUT", "/api/boxes/echo/script?env=local", admin, string(changed)); w.Code != http.StatusNoContent {
		t.Fatalf("write script: %d %s", w.Code, w.Body)
	}
	if w := mutate(s.Handler(), "PUT", "/api/boxes/echo?env=local", admin, `{}`); w.Code != http.StatusOK {
		t.Fatalf("rebuild: %d %s", w.Code, w.Body)
	}
	since = time.Now()
	for delivered = 0; delivered == 0 && ctx.Err() == nil; {
		w := mutate(s.Handler(), "POST", "/api/boxes/echo/emit?env=local", admin, `{"topic":"ping","data":"1"}`)
		var r struct{ Delivered int }
		_ = json.Unmarshal(w.Body.Bytes(), &r)
		if delivered = r.Delivered; delivered == 0 {
			time.Sleep(200 * time.Millisecond)
		}
	}
	answered = false
	for ev, err := range c.Events(ctx, since, "echo") {
		if err != nil {
			t.Fatalf("no answer of the changed script: %v", err)
		}
		if ev.Kind == tsbox.EventScriptMessage && ev.Detail == "pong2" {
			answered = true
			break
		}
	}
	if !answered {
		t.Fatal("the box did not run the changed script")
	}
	if w := mutate(s.Handler(), "GET", "/api/boxes/echo/script?env=local&script=nope", admin, ""); w.Code != http.StatusNotFound {
		t.Fatalf("unknown script: %d", w.Code)
	}
	if w := mutate(s.Handler(), "PUT", "/api/boxes/echo?env=local", admin, `{"memory":"lots"}`); w.Code != http.StatusBadRequest {
		t.Fatalf("invalid update: %d %s", w.Code, w.Body)
	}
	// Only admins change boxes.
	viewer := session(t, s, "view", auth.RoleViewer)
	if w := mutate(s.Handler(), "PUT", "/api/boxes/echo?env=local", viewer, `{"memory":"64Mi"}`); w.Code != http.StatusForbidden {
		t.Fatalf("viewer update: %d", w.Code)
	}
	if w := mutate(s.Handler(), "GET", "/api/boxes/echo/script?env=local", viewer, ""); w.Code != http.StatusForbidden {
		t.Fatalf("viewer reads script: %d", w.Code)
	}
	if w := mutate(s.Handler(), "POST", "/api/boxes/echo/emit?env=local", viewer, `{"topic":"ping"}`); w.Code != http.StatusForbidden {
		t.Fatalf("viewer emit: %d", w.Code)
	}
}
