package api

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/boxhand/boxhand/internal/envs"
	"github.com/boxhand/boxhand/internal/notify"
	"github.com/rif223/tsbox"
)

// WatchEvents follows the event streams of all environments and forwards problems to the notification
// channels. New environments are picked up, removed ones are dropped.
func (s *Server) WatchEvents(ctx context.Context) {
	if s.Notify == nil {
		return
	}
	var mu sync.Mutex
	type watcher struct {
		env    *envs.Env
		cancel context.CancelFunc
	}
	running := map[string]watcher{}
	refresh := func() {
		mu.Lock()
		defer mu.Unlock()
		alive := map[*envs.Env]bool{}
		for _, e := range s.Envs.List() {
			if isRemote(e) {
				continue // the other Boxhand sends its own notifications
			}
			alive[e] = true
			if w, ok := running[e.ID]; ok {
				if w.env == e {
					continue
				}
				w.cancel() // the environment was changed
			}
			ectx, cancel := context.WithCancel(ctx)
			running[e.ID] = watcher{e, cancel}
			go s.watchEnv(ectx, e)
		}
		for id, w := range running {
			if !alive[w.env] {
				w.cancel()
				delete(running, id)
			}
		}
	}
	refresh()
	t := time.NewTicker(10 * time.Second)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			refresh()
		}
	}
}

func (s *Server) watchEnv(ctx context.Context, e *envs.Env) {
	since := time.Now()
	for ctx.Err() == nil {
		if c, err := e.Daemon.Client(ctx); err == nil {
			for ev, err := range c.Events(ctx, since, "") {
				if err != nil {
					break
				}
				since = ev.At.Add(time.Nanosecond)
				if m, ok := toMessage(e, ev); ok {
					s.Notify.Dispatch(ctx, m)
				}
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(5 * time.Second):
		}
	}
}

// toMessage turns a daemon event into a notification, if it is one that channels can subscribe to.
func toMessage(e *envs.Env, ev tsbox.Event) (notify.Message, bool) {
	m := notify.Message{Env: e.ID, Box: ev.Box, Script: ev.Script, Detail: ev.Detail, At: ev.At}
	if ev.Exit != nil {
		m.Reason, m.Code = string(ev.Exit.Reason), ev.Exit.Code
		if m.Detail == "" {
			m.Detail = ev.Exit.Detail
		}
	}
	switch ev.Kind {
	case tsbox.EventScriptExited:
		if ev.Exit == nil || !ev.Exit.Reason.Failure() {
			return m, false
		}
		m.Kind = "script_crash"
		if ev.Exit.Reason == tsbox.ReasonOOM {
			m.Kind = "oom"
		}
	case tsbox.EventOOM:
		m.Kind = "oom"
	case tsbox.EventScriptUnhealthy:
		m.Kind = "script_unhealthy"
	case tsbox.EventCircuitOpen:
		m.Kind = "circuit_open"
	case tsbox.EventBoxQuarantined:
		m.Kind = "box_quarantined"
	case tsbox.EventBoxExited:
		if ev.Detail != string(tsbox.BoxFailed) {
			return m, false
		}
		m.Kind = "box_failed"
	case tsbox.EventIntegrityFailed:
		m.Kind = "integrity_failed"
	case tsbox.EventViolation:
		m.Kind = "violation"
	default:
		return m, false
	}
	m.Title, m.Text = describe(e.Name, m)
	return m, true
}

var kindTitle = map[string]string{
	"script_crash":     "Script crashed",
	"oom":              "Out of memory",
	"script_unhealthy": "Script unhealthy",
	"circuit_open":     "Restarts stopped (circuit open)",
	"box_quarantined":  "Box quarantined",
	"box_failed":       "Box failed",
	"integrity_failed": "Integrity check failed",
	"violation":        "Sandbox violation",
	"schedule_failed":  "Schedule failed",
	"test":             "Test notification",
}

func describe(envName string, m notify.Message) (string, string) {
	target := m.Box
	if m.Script != "" {
		target += "/" + m.Script
	}
	title := fmt.Sprintf("Boxhand: %s", kindTitle[m.Kind])
	var parts []string
	if target != "" {
		parts = append(parts, target)
	}
	if m.Reason != "" {
		r := m.Reason
		if m.Code != 0 {
			r += fmt.Sprintf(" (code %d)", m.Code)
		}
		parts = append(parts, r)
	}
	if m.Detail != "" {
		parts = append(parts, m.Detail)
	}
	text := strings.Join(parts, " · ")
	if envName != "" {
		text += "\nEnvironment: " + envName
	}
	return title, text
}

// ---------- API ----------

func (s *Server) listChannels(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"channels": s.Notify.List(), "kinds": notify.Kinds, "types": notify.Types})
}

func (s *Server) putChannel(w http.ResponseWriter, r *http.Request) {
	var c notify.Channel
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&c); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid", err.Error())
		return
	}
	c.ID = r.PathValue("id")
	out, err := s.Notify.Put(c)
	if err != nil {
		writeErr(w, http.StatusBadRequest, "invalid", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) removeChannel(w http.ResponseWriter, r *http.Request) {
	if err := s.Notify.Remove(r.PathValue("id")); err != nil {
		writeErr(w, http.StatusNotFound, "not_found", "channel not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// testChannel sends a test message right away and reports the result.
func (s *Server) testChannel(w http.ResponseWriter, r *http.Request) {
	c, ok := s.Notify.Get(r.PathValue("id"))
	if !ok {
		writeErr(w, http.StatusNotFound, "not_found", "channel not found")
		return
	}
	m := notify.Message{Kind: "test", Env: "", Box: "demo", Script: "main", Reason: "crash", Code: 1, At: time.Now()}
	m.Title, m.Text = describe("", m)
	m.Text = "If you can read this, Boxhand can reach this channel.\n" + m.Text
	if err := s.Notify.Send(r.Context(), c, m); err != nil {
		writeErr(w, http.StatusBadGateway, "send", err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
