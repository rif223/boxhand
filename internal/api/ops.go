package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/boxhand/boxhand/internal/activity"
	"github.com/boxhand/boxhand/internal/envs"
	"github.com/boxhand/boxhand/internal/notify"
	"github.com/boxhand/boxhand/internal/schedule"
	"github.com/rif223/tsbox"
	"github.com/rif223/tsbox/client"
)

// ---------- activity ----------

// recorder captures the status (and, for errors, the start of the body) of a response.
type recorder struct {
	http.ResponseWriter
	status int
	body   bytes.Buffer
}

func (r *recorder) WriteHeader(code int) {
	r.status = code
	r.ResponseWriter.WriteHeader(code)
}

func (r *recorder) Write(b []byte) (int, error) {
	if r.status == 0 {
		r.status = http.StatusOK
	}
	if r.status >= 400 && r.body.Len() < 1024 {
		r.body.Write(b)
	}
	return r.ResponseWriter.Write(b)
}

func (r *recorder) Flush() {
	if f, ok := r.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

// describe maps a mutating API request to an action name and a target.
func (s *Server) describe(r *http.Request) (action, target string) {
	parts := strings.Split(strings.Trim(strings.TrimPrefix(r.URL.Path, "/api/"), "/"), "/")
	m := r.Method
	at := func(i int) string {
		if i < len(parts) {
			return parts[i]
		}
		return ""
	}
	projectName := func(id string) string {
		if p, ok := s.Projects.Get(id); ok {
			if n := p.Name(); n != "" {
				return n
			}
			return filepath.Base(p.Dir())
		}
		return id
	}
	switch at(0) {
	case "boxes":
		if m == http.MethodDelete {
			return "box.remove", at(1)
		}
		if m == http.MethodPut && at(2) == "script" {
			return "box.script", strings.TrimSuffix(at(1)+"/"+r.URL.Query().Get("script"), "/")
		}
		if m == http.MethodPut && at(2) == "file" {
			return "box.file", at(1) + "/" + r.URL.Query().Get("path")
		}
		if m == http.MethodPut {
			return "box.update", at(1)
		}
		return "box." + at(2), at(1)
	case "run":
		return "box.run", ""
	case "projects":
		switch {
		case m == http.MethodPost && len(parts) == 1:
			return "project.add", ""
		case m == http.MethodDelete:
			return "project.remove", projectName(at(1))
		case at(2) == "history":
			return "project.restore", projectName(at(1))
		case at(2) == "file":
			return "file.save", projectName(at(1)) + "/" + r.URL.Query().Get("path")
		case m == http.MethodPut:
			return "project.update", projectName(at(1))
		default:
			return "project." + at(2), projectName(at(1))
		}
	case "envs":
		switch {
		case m == http.MethodPost && len(parts) == 1:
			return "env.add", ""
		case m == http.MethodDelete:
			return "env.remove", at(1)
		case m == http.MethodPut && len(parts) == 2:
			return "env.update", at(1)
		default:
			return "env." + at(2), at(1)
		}
	case "settings":
		return "settings.update", ""
	case "tokens":
		if m == http.MethodDelete {
			return "token.remove", s.tokenName(at(1))
		}
		return "token.add", ""
	case "users":
		switch {
		case m == http.MethodPost:
			return "user.add", ""
		case m == http.MethodDelete:
			return "user.remove", s.userName(at(1))
		default:
			return "user.update", s.userName(at(1))
		}
	case "notifications":
		switch {
		case m == http.MethodPost && len(parts) == 1:
			return "notify.add", ""
		case m == http.MethodDelete:
			return "notify.remove", at(1)
		case at(2) == "test":
			return "notify.test", at(1)
		default:
			return "notify.update", at(1)
		}
	case "schedules":
		switch {
		case m == http.MethodPost && len(parts) == 1:
			return "schedule.add", ""
		case m == http.MethodDelete:
			return "schedule.remove", at(1)
		case at(2) == "run":
			return "schedule.run", at(1)
		default:
			return "schedule.update", at(1)
		}
	}
	return strings.ToLower(m) + " " + r.URL.Path, ""
}

// withActivity records every mutating API request.
func (s *Server) withActivity(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Logins are recorded by their handlers, which know the outcome and the user.
		if s.Activity == nil || !strings.HasPrefix(r.URL.Path, "/api/") || strings.HasPrefix(r.URL.Path, "/api/auth/") ||
			r.Method == http.MethodGet || r.Method == http.MethodHead || r.Method == http.MethodOptions {
			next.ServeHTTP(w, r)
			return
		}
		start := time.Now()
		action, target := s.describe(r)
		rec := &recorder{ResponseWriter: w}
		next.ServeHTTP(rec, r)
		e := activity.Entry{
			Source:   "ui",
			Action:   action,
			Env:      r.URL.Query().Get("env"),
			Target:   target,
			OK:       rec.status < 400,
			Duration: time.Since(start).Round(time.Millisecond).String(),
		}
		if host, _, err := net.SplitHostPort(r.RemoteAddr); err == nil {
			e.Remote = host
		}
		if p := principalOf(r); p != nil {
			e.User = p.Name
		}
		if !e.OK {
			var ae apiError
			if json.Unmarshal(rec.body.Bytes(), &ae) == nil && ae.Error.Message != "" {
				e.Detail = ae.Error.Message
			} else {
				e.Detail = strings.TrimSpace(rec.body.String())
			}
		}
		s.Activity.Add(e)
	})
}

func (s *Server) listActivity(w http.ResponseWriter, r *http.Request) {
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 {
		limit = 500
	}
	list := s.Activity.List(limit)
	if !principalOf(r).isAdmin() {
		list = append([]activity.Entry{}, list...)
		for i := range list {
			list[i].Remote = "" // addresses of other users
		}
	}
	writeJSON(w, http.StatusOK, list)
}

// ---------- schedules ----------

// RunSchedule executes a scheduled action and records it in the activity log.
func (s *Server) RunSchedule(ctx context.Context, sc schedule.Schedule) (string, error) {
	start := time.Now()
	res, err := s.runAction(ctx, sc)
	e := activity.Entry{Source: "schedule", Action: sc.Action, Env: sc.Env, Target: sc.Target, OK: err == nil,
		Duration: time.Since(start).Round(time.Millisecond).String(), Detail: sc.Name}
	if strings.HasPrefix(sc.Action, "project.") {
		if p, ok := s.Projects.Get(sc.Target); ok {
			e.Target = p.Name()
		}
	}
	if err != nil {
		e.Detail = sc.Name + ": " + err.Error()
		if s.Notify != nil {
			envName := ""
			if env, ok := s.Envs.Get(sc.Env); ok && strings.HasPrefix(sc.Action, "box.") {
				envName = env.Name
			}
			m := notify.Message{Kind: "schedule_failed", Env: sc.Env, Box: e.Target, Detail: sc.Name + ": " + err.Error(), At: time.Now()}
			m.Title, m.Text = describe(envName, m)
			s.Notify.Dispatch(ctx, m)
		}
	}
	if s.Activity != nil {
		s.Activity.Add(e)
	}
	return res, err
}

func (s *Server) runAction(ctx context.Context, sc schedule.Schedule) (string, error) {
	switch sc.Action {
	case "project.up", "project.down":
		p, ok := s.Projects.Get(sc.Target)
		if !ok {
			return "", errors.New("project not found")
		}
		e := s.projectEnv(p)
		args := []string{"down", "-f", p.File}
		if sc.Action == "project.up" {
			args = []string{"up", "-d", "-f", p.File}
		}
		res, err := e.CLI.Run(ctx, p.Dir(), args...)
		e.Daemon.Reset()
		if err != nil {
			return "", err
		}
		out := strings.TrimSpace(res.Output)
		if res.ExitCode != 0 {
			return "", fmt.Errorf("exit code %d: %s", res.ExitCode, lastLine(out))
		}
		return lastLine(out), nil
	default:
		e, ok := s.Envs.Get(sc.Env)
		if !ok {
			return "", errors.New("environment not found")
		}
		c, err := e.Daemon.Client(ctx)
		if err != nil {
			// A user daemon may have exited when idle: let the CLI autostart it.
			// Its own variable: the retry below must overwrite the outer err.
			if _, perr := e.CLI.Run(ctx, "", "ps"); perr == nil {
				e.Daemon.Reset()
				c, err = e.Daemon.Client(ctx)
			}
			if err != nil {
				return "", err
			}
		}
		switch sc.Action {
		case "box.start":
			b, err := startFresh(ctx, c, sc.Target)
			if err != nil {
				return "", err
			}
			return string(b.State), nil
		case "box.stop":
			b, err := c.Stop(ctx, sc.Target, 0)
			if err != nil {
				return "", err
			}
			return string(b.State), nil
		case "box.restart":
			b, err := restartFresh(ctx, c, sc.Target, 0)
			if err != nil {
				return "", err
			}
			return string(b.State), nil
		}
	}
	return "", fmt.Errorf("unknown action %q", sc.Action)
}

func lastLine(s string) string {
	if i := strings.LastIndexByte(s, '\n'); i >= 0 {
		return s[i+1:]
	}
	return s
}

func (s *Server) listSchedules(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.Schedules.List())
}

func (s *Server) putSchedule(w http.ResponseWriter, r *http.Request) {
	var sc schedule.Schedule
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&sc); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid", err.Error())
		return
	}
	sc.ID = r.PathValue("id")
	if strings.HasPrefix(sc.Action, "box.") {
		e, ok := s.Envs.Get(sc.Env)
		if !ok || sc.Env == "" {
			writeErr(w, http.StatusBadRequest, "invalid", "environment not found")
			return
		}
		if isRemote(e) {
			writeErr(w, http.StatusBadRequest, "invalid", "schedules for a remote environment belong on the other Boxhand")
			return
		}
	} else if _, ok := s.Projects.Get(sc.Target); !ok {
		writeErr(w, http.StatusBadRequest, "invalid", "project not found")
		return
	}
	out, err := s.Schedules.Put(sc)
	if err != nil {
		writeErr(w, http.StatusBadRequest, "invalid", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) removeSchedule(w http.ResponseWriter, r *http.Request) {
	if err := s.Schedules.Remove(r.PathValue("id")); err != nil {
		writeErr(w, http.StatusNotFound, "not_found", "schedule not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) runScheduleNow(w http.ResponseWriter, r *http.Request) {
	sc, err := s.Schedules.RunNow(r.Context(), r.PathValue("id"))
	if err != nil {
		writeErr(w, http.StatusNotFound, "not_found", "schedule not found")
		return
	}
	if !sc.LastOK {
		writeErr(w, http.StatusBadGateway, "failed", sc.LastResult)
		return
	}
	writeJSON(w, http.StatusOK, sc)
}

// ---------- storage (kv) ----------

type storageArea struct {
	Storage  string    `json:"storage"`
	Script   string    `json:"script"`
	Size     int64     `json:"size"`
	Keys     int       `json:"keys"`
	Modified time.Time `json:"modified"`
	UsedBy   []string  `json:"usedBy"`
}

// storageUsers maps the storage areas to the boxes that use them (default: the box name).
func storageUsers(ctx context.Context, c *client.Client) map[string][]string {
	used := map[string][]string{}
	if boxes, err := c.List(ctx, true); err == nil {
		for _, b := range boxes {
			st := b.Name
			if i, err := c.Inspect(ctx, b.Name); err == nil && i.Spec.Storage != "" {
				st = i.Spec.Storage
			}
			used[st] = append(used[st], b.Name)
		}
	}
	return used
}

// kvAPIMissing reports whether the daemon cannot serve the kv data itself: a tsboxd before the kv API (HTTP
// 404 for the route) or a store that cannot list its namespaces. Then Boxhand reads the files below
// <state>/kv, which needs file access to them.
func kvAPIMissing(err error) bool {
	var ae *client.Error
	return errors.As(err, &ae) && (ae.Code == "not_supported" || ae.Status == http.StatusNotFound && ae.Code != "not_found")
}

// kvFileRoot returns <stateDir>/kv of the daemon, for reading the files directly.
func kvFileRoot(ctx context.Context, c *client.Client) (string, error) {
	info, err := c.Info(ctx)
	if err != nil {
		return "", err
	}
	return filepath.Join(info.StateDir, "kv"), nil
}

func (s *Server) listStorage(w http.ResponseWriter, r *http.Request) {
	e, c, ok := s.client(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	used := storageUsers(ctx, c)
	usedBy := func(storage string) []string {
		if u := used[storage]; u != nil {
			return u
		}
		return []string{}
	}
	out := []storageArea{}
	list, err := c.KVNamespaces(ctx)
	switch {
	case err == nil:
		for _, n := range list {
			out = append(out, storageArea{Storage: n.Storage, Script: n.Script, Size: n.Bytes, Keys: n.Keys, Modified: n.Modified, UsedBy: usedBy(n.Storage)})
		}
	case kvAPIMissing(err):
		root, err := kvFileRoot(ctx, c)
		if err != nil {
			daemonErr(w, e, err)
			return
		}
		namespaces, err := scanKV(root)
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			writeErr(w, http.StatusInternalServerError, "internal", err.Error())
			return
		}
		now := time.Now()
		for _, n := range namespaces {
			a := storageArea{Storage: n.Storage, Script: n.Script, UsedBy: usedBy(n.Storage)}
			a.Size, a.Modified = n.stat()
			if m, err := n.read(now); err == nil {
				a.Keys = len(m)
			}
			out = append(out, a)
		}
	default:
		daemonErr(w, e, err)
		return
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Storage != out[j].Storage {
			return out[i].Storage < out[j].Storage
		}
		return out[i].Script < out[j].Script
	})
	writeJSON(w, http.StatusOK, out)
}

// kvRow is one entry of a storage area as the UI shows it.
type kvRow struct {
	Key     string          `json:"key"`
	Value   json.RawMessage `json:"value"`
	Size    int             `json:"size"`
	Version uint64          `json:"version,omitempty"`
	Expires *time.Time      `json:"expires,omitempty"`
}

func newKVRow(key string, value json.RawMessage, version uint64, expires time.Time) kvRow {
	row := kvRow{Key: key, Value: value, Size: len(key) + len(value), Version: version}
	if !expires.IsZero() {
		row.Expires = &expires
	}
	return row
}

// maxStorageView is how much of one storage area the UI gets (keys + values).
const maxStorageView = 2 << 20

func (s *Server) readStorage(w http.ResponseWriter, r *http.Request) {
	storage, script := r.PathValue("storage"), r.PathValue("script")
	if !kvNameRe.MatchString(storage) || !kvNameRe.MatchString(script) || strings.Contains(storage+script, "..") {
		writeErr(w, http.StatusBadRequest, "invalid", "invalid storage area")
		return
	}
	e, c, ok := s.client(w, r)
	if !ok {
		return
	}
	out := []kvRow{}
	size, after := 0, ""
	for {
		p, err := c.KVEntries(r.Context(), storage, script, after, tsbox.MaxKVPage)
		if err != nil {
			if kvAPIMissing(err) && after == "" {
				s.readStorageFiles(w, r, e, c, storage, script)
				return
			}
			daemonErr(w, e, err)
			return
		}
		for _, en := range p.Entries {
			row := newKVRow(en.Key, en.Value, en.Version, en.Expires)
			size += row.Size
			out = append(out, row)
		}
		if size > maxStorageView {
			writeErr(w, http.StatusBadRequest, "invalid", "storage area is larger than 2 MiB")
			return
		}
		if !p.More || len(p.Entries) == 0 {
			break
		}
		after = p.Entries[len(p.Entries)-1].Key
	}
	if len(out) == 0 {
		writeErr(w, http.StatusNotFound, "not_found", "storage area not found")
		return
	}
	writeJSON(w, http.StatusOK, out)
}

// readStorageFiles reads a storage area from the files below <state>/kv (tsboxd before the kv API).
func (s *Server) readStorageFiles(w http.ResponseWriter, r *http.Request, e *envs.Env, c *client.Client, storage, script string) {
	root, err := kvFileRoot(r.Context(), c)
	if err != nil {
		daemonErr(w, e, err)
		return
	}
	n, found, err := kvNamespaceAt(root, storage, script)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "internal", err.Error())
		return
	}
	if !found {
		writeErr(w, http.StatusNotFound, "not_found", "storage area not found")
		return
	}
	m, err := n.read(time.Now())
	if errors.Is(err, errKVTooLarge) {
		writeErr(w, http.StatusBadRequest, "invalid", err.Error())
		return
	}
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "internal", err.Error())
		return
	}
	out := make([]kvRow, 0, len(m))
	for k, en := range m {
		out = append(out, newKVRow(k, en.Value, en.Version, en.Expires))
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Key < out[j].Key })
	writeJSON(w, http.StatusOK, out)
}
