package api

import (
	"testing"
	"time"

	"github.com/boxhand/boxhand/internal/envs"
	"github.com/rif223/tsbox"
)

func TestToMessageUnhealthy(t *testing.T) {
	e := &envs.Env{}
	e.ID, e.Name = "local", "Local"
	ev := tsbox.Event{At: time.Now(), Kind: tsbox.EventScriptUnhealthy, Box: "shop", Script: "orders", Detail: "db unreachable"}
	m, ok := toMessage(e, ev)
	if !ok || m.Kind != "script_unhealthy" || m.Title != "Boxhand: Script unhealthy" || m.Detail != "db unreachable" {
		t.Fatalf("unhealthy: %v %+v", ok, m)
	}
	if _, ok := toMessage(e, tsbox.Event{Kind: tsbox.EventScriptHealthy, Box: "shop"}); ok {
		t.Error("script_healthy must not notify")
	}
	m, ok = toMessage(e, tsbox.Event{Kind: tsbox.EventScriptExited, Box: "shop", Exit: &tsbox.ExitStatus{Reason: tsbox.ReasonUnhealthy, Code: 137}})
	if !ok || m.Kind != "script_crash" || m.Reason != "unhealthy" {
		t.Fatalf("exit unhealthy: %v %+v", ok, m)
	}
}
