package api

// Remote environments: another Boxhand, for example on a Linux machine with Firecracker, works as the agent
// for one environment, much like Dockhand's agent. This Boxhand forwards every request for that environment
// to it with an API token of the other Boxhand. Project files then live on the other machine, where its
// daemon can read them.

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"crypto/tls"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/boxhand/boxhand/internal/envs"
)

// remoteSep joins the environment ID and the project ID of a remote project ("amd~3f2a…").
const remoteSep = "~"

// envScoped are the API paths whose ?env= selects the daemon.
var envScoped = []string{"/api/boxes", "/api/logs", "/api/stats", "/api/events", "/api/run", "/api/sdks", "/api/storage", "/api/network"}

func isRemote(e *envs.Env) bool { return e != nil && e.Kind == envs.KindRemote }

// transports keeps one transport per remote environment and fingerprint, so connections are reused.
var transports sync.Map

// transportFor trusts an https agent only by the pinned fingerprint of its certificate (it is self-signed).
func transportFor(e *envs.Env) http.RoundTripper {
	if e.Fingerprint == "" {
		return http.DefaultTransport
	}
	key := e.ID + "|" + e.Fingerprint
	if t, ok := transports.Load(key); ok {
		return t.(*http.Transport)
	}
	want := e.Fingerprint
	t := http.DefaultTransport.(*http.Transport).Clone()
	t.TLSClientConfig = &tls.Config{
		MinVersion:         tls.VersionTLS13,
		InsecureSkipVerify: true, // replaced by the fingerprint check below
		VerifyConnection: func(cs tls.ConnectionState) error {
			if len(cs.PeerCertificates) == 0 {
				return errors.New("agent sent no certificate")
			}
			h := sha256.Sum256(cs.PeerCertificates[0].Raw)
			if got := hex.EncodeToString(h[:]); subtle.ConstantTimeCompare([]byte(got), []byte(want)) != 1 {
				return errors.New("the agent certificate does not match the stored fingerprint")
			}
			return nil
		},
	}
	actual, _ := transports.LoadOrStore(key, t)
	return actual.(*http.Transport)
}

// dropTransport forgets the transport of an old fingerprint after an environment was changed.
func dropTransport(old, cur envs.Config) {
	if old.Fingerprint == "" || old.Fingerprint == cur.Fingerprint {
		return
	}
	if t, ok := transports.LoadAndDelete(old.ID + "|" + old.Fingerprint); ok {
		t.(*http.Transport).CloseIdleConnections()
	}
}

func hasPathPrefix(p, prefix string) bool {
	return p == prefix || strings.HasPrefix(p, prefix+"/")
}

// remoteGet reads JSON from the other Boxhand.
func remoteGet(ctx context.Context, e *envs.Env, path string, v any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, e.URL+path, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+e.Token)
	resp, err := (&http.Client{Timeout: 5 * time.Second, Transport: transportFor(e)}).Do(req)
	if err != nil {
		return fmt.Errorf("remote Boxhand not reachable: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		return errors.New("the remote Boxhand rejected the API token")
	}
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("remote Boxhand answered %s", resp.Status)
	}
	return json.NewDecoder(io.LimitReader(resp.Body, 32<<20)).Decode(v)
}

// remoteProjects lists the projects of a remote environment with IDs that this Boxhand can route back.
func remoteProjects(ctx context.Context, e *envs.Env) []map[string]any {
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	var list []map[string]any
	if err := remoteGet(ctx, e, "/api/projects", &list); err != nil {
		return nil
	}
	out := []map[string]any{}
	for _, p := range list {
		if env, _ := p["env"].(string); env == e.RemoteEnv {
			out = append(out, localProject(e, p))
		}
	}
	return out
}

// localProject turns a project of the other Boxhand into one of this Boxhand.
func localProject(e *envs.Env, p map[string]any) map[string]any {
	if id, ok := p["id"].(string); ok {
		p["id"] = e.ID + remoteSep + id
	}
	p["env"] = e.ID
	return p
}

// withRemote forwards requests for remote environments. Everything else goes to next.
func (s *Server) withRemote(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.Envs == nil || !strings.HasPrefix(r.URL.Path, "/api/") {
			next.ServeHTTP(w, r)
			return
		}
		e, path, q, projects, ok := s.remoteRoute(r)
		if !ok {
			next.ServeHTTP(w, r)
			return
		}
		// The token has the rights of an account on the other Boxhand. Read-only accounts here would get
		// more than they may see, so remote environments are for administrators only.
		if !principalOf(r).isAdmin() {
			writeErr(w, http.StatusForbidden, "forbidden", "remote environments need an administrator account")
			return
		}
		var body []byte
		if r.Method == http.MethodPost && path == "/api/projects" || r.Method == http.MethodPut && strings.Count(path, "/") == 3 && hasPathPrefix(path, "/api/projects") {
			var err error
			if body, err = s.remoteProjectBody(r, e, path); err != nil {
				writeErr(w, http.StatusBadRequest, "invalid", err.Error())
				return
			}
		}
		forward(w, r, e, path, q, body, projects)
	})
}

// remoteRoute decides whether a request belongs to a remote environment and where it goes there.
func (s *Server) remoteRoute(r *http.Request) (e *envs.Env, path string, q url.Values, projects, ok bool) {
	p := r.URL.Path
	q = r.URL.Query()
	parts := strings.Split(strings.Trim(p, "/"), "/")

	switch {
	case len(parts) == 4 && parts[1] == "envs" && (parts[3] == "start" || parts[3] == "stop" || parts[3] == "doctor"):
		e, ok = s.Envs.Get(parts[2])
		if !ok || !isRemote(e) || parts[2] == "" {
			return nil, "", nil, false, false
		}
		return e, "/api/envs/" + e.RemoteEnv + "/" + parts[3], q, false, true

	case len(parts) >= 3 && parts[1] == "projects":
		envID, id, found := strings.Cut(parts[2], remoteSep)
		if !found {
			return nil, "", nil, false, false
		}
		e, ok = s.Envs.Get(envID)
		if !ok || !isRemote(e) || envID == "" {
			return nil, "", nil, false, false
		}
		rest := strings.Join(append([]string{"api", "projects", id}, parts[3:]...), "/")
		return e, "/" + rest, q, true, true

	case p == "/api/projects" && r.Method == http.MethodPost:
		// The environment is in the body; remoteProjectBody checks it.
		env, err := peekEnv(r)
		if err != nil {
			return nil, "", nil, false, false
		}
		e, ok = s.Envs.Get(env)
		if !ok || !isRemote(e) || env == "" {
			return nil, "", nil, false, false
		}
		return e, p, q, true, true
	}

	for _, prefix := range envScoped {
		if hasPathPrefix(p, prefix) {
			e, ok = s.Envs.Get(q.Get("env"))
			if !ok || !isRemote(e) {
				return nil, "", nil, false, false
			}
			q.Set("env", e.RemoteEnv)
			return e, p, q, false, true
		}
	}
	return nil, "", nil, false, false
}

// peekEnv reads the "env" field of a JSON body and leaves the body readable.
func peekEnv(r *http.Request) (string, error) {
	b, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	if err != nil {
		return "", err
	}
	r.Body = io.NopCloser(bytes.NewReader(b))
	var v struct {
		Env string `json:"env"`
	}
	if err := json.Unmarshal(b, &v); err != nil {
		return "", err
	}
	return v.Env, nil
}

// remoteProjectBody rewrites the body of "add project" and "save project" for the other Boxhand.
func (s *Server) remoteProjectBody(r *http.Request, e *envs.Env, path string) ([]byte, error) {
	b, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	if err != nil {
		return nil, err
	}
	var v map[string]any
	if err := json.Unmarshal(b, &v); err != nil {
		return nil, err
	}
	if _, has := v["env"]; has {
		if path != "/api/projects" {
			return nil, errors.New("projects of a remote environment cannot move to another environment")
		}
		v["env"] = e.RemoteEnv
	}
	return json.Marshal(v)
}

// forward sends the request to the other Boxhand and streams the answer back.
func forward(w http.ResponseWriter, r *http.Request, e *envs.Env, path string, q url.Values, body []byte, projects bool) {
	target, err := url.Parse(e.URL)
	if err != nil {
		writeErr(w, http.StatusBadGateway, "remote", "invalid address of the remote Boxhand")
		return
	}
	rp := &httputil.ReverseProxy{
		Transport: transportFor(e),
		Rewrite: func(pr *httputil.ProxyRequest) {
			out := pr.Out
			out.URL.Scheme, out.URL.Host = target.Scheme, target.Host
			out.URL.Path, out.URL.RawPath = strings.TrimSuffix(target.Path, "/")+path, ""
			out.URL.RawQuery = q.Encode()
			out.Host = ""
			h := out.Header
			// Nothing of this Boxhand's session goes to the other one: only its own token.
			for _, k := range []string{"Cookie", "Authorization", "Origin", "Referer", "X-Forwarded-For", "X-Forwarded-Host", "X-Forwarded-Proto"} {
				h.Del(k)
			}
			for k := range h {
				if strings.HasPrefix(k, "Sec-Fetch-") {
					h.Del(k)
				}
			}
			h.Set("Authorization", "Bearer "+e.Token)
			switch out.Method {
			case http.MethodGet, http.MethodHead, http.MethodOptions:
			default:
				h.Set("X-Boxhand", "1")
			}
			if body != nil {
				out.Body = io.NopCloser(bytes.NewReader(body))
				out.ContentLength = int64(len(body))
				h.Set("Content-Length", strconv.Itoa(len(body)))
			}
		},
		FlushInterval: -1, // log and event streams
		ModifyResponse: func(resp *http.Response) error {
			resp.Header.Del("Set-Cookie")
			// A 401 would make the UI think that the session here ended.
			if resp.StatusCode == http.StatusUnauthorized {
				return replaceBody(resp, http.StatusBadGateway, errBody("remote", "the remote Boxhand rejected the API token"))
			}
			if !projects || resp.StatusCode < 200 || resp.StatusCode > 299 || !strings.HasPrefix(resp.Header.Get("Content-Type"), "application/json") {
				return nil
			}
			b, err := io.ReadAll(io.LimitReader(resp.Body, 32<<20))
			resp.Body.Close()
			if err != nil {
				return err
			}
			var obj map[string]any
			if json.Unmarshal(b, &obj) == nil && obj["id"] != nil && obj["file"] != nil {
				b, _ = json.Marshal(localProject(e, obj))
			}
			return replaceBody(resp, resp.StatusCode, b)
		},
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			writeErr(w, http.StatusBadGateway, "remote", "remote Boxhand not reachable: "+err.Error())
		},
	}
	rp.ServeHTTP(w, r)
}

func errBody(code, msg string) []byte {
	var e apiError
	e.Error.Code, e.Error.Message = code, msg
	b, _ := json.Marshal(e)
	return b
}

func replaceBody(resp *http.Response, status int, b []byte) error {
	resp.StatusCode, resp.Status = status, fmt.Sprintf("%d %s", status, http.StatusText(status))
	resp.Body = io.NopCloser(bytes.NewReader(b))
	resp.ContentLength = int64(len(b))
	resp.Header.Set("Content-Length", strconv.Itoa(len(b)))
	resp.Header.Set("Content-Type", "application/json")
	return nil
}

// remoteStatus fills the daemon status of a remote environment from the other Boxhand.
func remoteStatus(ctx context.Context, e *envs.Env, v *envView) {
	v.Hosts = []string{e.URL}
	var list []envView
	if err := remoteGet(ctx, e, "/api/envs", &list); err != nil {
		v.Error = err.Error()
		return
	}
	for _, x := range list {
		if x.ID == e.RemoteEnv {
			v.Daemon, v.Error = x.Daemon, x.Error
			if x.Daemon != nil {
				v.DaemonHost = e.URL
			}
			return
		}
	}
	v.Error = fmt.Sprintf("the remote Boxhand has no environment %q", e.RemoteEnv)
}

// summarizeRemote takes the dashboard entry of the other Boxhand.
func summarizeRemote(ctx context.Context, e *envs.Env) dashEnv {
	d := emptyDash(envStatus(ctx, e))
	if d.Daemon == nil {
		return d
	}
	var list []dashEnv
	if err := remoteGet(ctx, e, "/api/dashboard", &list); err != nil {
		return d
	}
	for _, x := range list {
		if x.ID == e.RemoteEnv {
			x.envView = d.envView
			return fillDash(x)
		}
	}
	return d
}
