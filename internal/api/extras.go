package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/boxhand/boxhand/internal/auth"
	"github.com/rif223/tsbox"
)

// ---------- API tokens ----------

func (s *Server) listTokens(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.Auth.Tokens())
}

func (s *Server) addToken(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name string    `json:"name"`
		Role auth.Role `json:"role"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	t, secret, err := s.Auth.AddToken(principalOf(r).ID, req.Name, req.Role)
	switch {
	case errors.Is(err, auth.ErrTokenName), errors.Is(err, auth.ErrTooMany):
		writeErr(w, http.StatusBadRequest, "invalid", err.Error())
		return
	case err != nil:
		authErr(w, err)
		return
	}
	// The secret is returned this one time and is not stored.
	writeJSON(w, http.StatusCreated, struct {
		auth.PublicToken
		Secret string `json:"secret"`
	}{t, secret})
}

func (s *Server) removeToken(w http.ResponseWriter, r *http.Request) {
	if err := s.Auth.DeleteToken(r.PathValue("id")); err != nil {
		authErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) tokenName(id string) string {
	for _, t := range s.Auth.Tokens() {
		if t.ID == id {
			return t.Name
		}
	}
	return id
}

// ---------- Prometheus metrics ----------

func metricLabel(v string) string {
	return strings.NewReplacer(`\`, `\\`, `"`, `\"`, "\n", `\n`).Replace(v)
}

// metrics serves all environments in the Prometheus text format.
func (s *Server) metrics(w http.ResponseWriter, r *http.Request) {
	list := s.Envs.List()
	out := make([]dashEnv, len(list))
	var wg sync.WaitGroup
	for i, e := range list {
		wg.Add(1)
		go func() {
			defer wg.Done()
			out[i] = summarize(r.Context(), e)
		}()
	}
	wg.Wait()

	var b strings.Builder
	head := func(name, help string) { fmt.Fprintf(&b, "# HELP %s %s\n# TYPE %s gauge\n", name, help, name) }
	head("boxhand_env_up", "1 if the daemon of the environment answers")
	for _, d := range out {
		up := 0
		if d.Daemon != nil {
			up = 1
		}
		fmt.Fprintf(&b, "boxhand_env_up{env=\"%s\"} %d\n", metricLabel(d.ID), up)
	}
	series := []struct {
		name, help string
		value      func(d dashEnv, i int) float64
	}{
		{"boxhand_box_running", "1 if the box is running", func(d dashEnv, i int) float64 {
			if d.Boxes[i].State == tsbox.BoxRunning {
				return 1
			}
			return 0
		}},
		{"boxhand_box_problem", "1 if the box failed, is quarantined or has a broken script", func(d dashEnv, i int) float64 {
			for _, name := range d.Problems {
				if name == d.Boxes[i].Name {
					return 1
				}
			}
			return 0
		}},
		{"boxhand_box_restarts", "script restarts of the box", func(d dashEnv, i int) float64 {
			n := 0
			for _, sc := range d.Boxes[i].Scripts {
				n += sc.Restarts
			}
			return float64(n)
		}},
		{"boxhand_box_cpu_cores", "CPU use in cores", func(d dashEnv, i int) float64 { return d.Usage[d.Boxes[i].Name].CPU }},
		{"boxhand_box_memory_bytes", "memory use in bytes", func(d dashEnv, i int) float64 { return float64(d.Usage[d.Boxes[i].Name].Memory) }},
		{"boxhand_box_memory_limit_bytes", "memory limit in bytes", func(d dashEnv, i int) float64 { return float64(d.Boxes[i].Limits.Memory) }},
	}
	for _, m := range series {
		head(m.name, m.help)
		for _, d := range out {
			for i := range d.Boxes {
				fmt.Fprintf(&b, "%s{env=\"%s\",box=\"%s\"} %g\n", m.name, metricLabel(d.ID), metricLabel(d.Boxes[i].Name), m.value(d, i))
			}
		}
	}
	w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
	_, _ = w.Write([]byte(b.String()))
}

// ---------- backup ----------

// backupFiles are the settings in the data directory. Accounts (auth.json) are left out on purpose.
var backupFiles = []string{"settings.json", "environments.json", "projects.json", "schedules.json", "notifications.json"}

// backup downloads Boxhand's configuration and the project files as one JSON file.
func (s *Server) backup(w http.ResponseWriter, r *http.Request) {
	type projectFile struct {
		ID      string `json:"id"`
		File    string `json:"file"`
		Content string `json:"content"`
	}
	out := struct {
		Format   int                        `json:"format"`
		Created  time.Time                  `json:"created"`
		Version  string                     `json:"version"`
		Config   map[string]json.RawMessage `json:"config"`
		Projects []projectFile              `json:"projects"`
	}{Format: 1, Created: time.Now().UTC(), Version: s.Version, Config: map[string]json.RawMessage{}, Projects: []projectFile{}}
	for _, name := range backupFiles {
		b, err := os.ReadFile(filepath.Join(s.DataDir, name))
		if err == nil && json.Valid(b) {
			out.Config[name] = b
		}
	}
	for _, p := range s.Projects.List() {
		if b, err := p.Read(); err == nil {
			out.Projects = append(out.Projects, projectFile{ID: p.ID, File: p.File, Content: string(b)})
		}
	}
	sort.Slice(out.Projects, func(i, j int) bool { return out.Projects[i].File < out.Projects[j].File })

	user := ""
	if p := principalOf(r); p != nil {
		user = p.Name
	}
	s.audit(r, user, "backup.export", "", true, "")
	h := w.Header()
	h.Set("Content-Disposition", fmt.Sprintf(`attachment; filename="boxhand-backup-%s.json"`, time.Now().Format("2006-01-02")))
	h.Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, out)
}
