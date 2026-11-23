package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/boxhand/boxhand/internal/activity"
	"github.com/boxhand/boxhand/internal/auth"
	"github.com/rif223/tsbox/client"
)

const sessionCookie = "boxhand_session"

// publicRoutes work without a login.
var publicRoutes = map[string]bool{
	"GET /api/auth/status":  true,
	"POST /api/auth/login":  true,
	"POST /api/auth/setup":  true,
	"POST /api/auth/logout": true,
}

// viewerRoutes are everything a read-only user may call. All other routes need an admin, so a new route
// is protected until someone decides otherwise. Not listed on purpose: project files, storage contents,
// notification channels (URLs and tokens) and the doctor output.
var viewerRoutes = map[string]bool{
	"/api/":                      true, // answers 404
	"POST /api/auth/password":    true,
	"GET /api/info":              true,
	"GET /api/settings":          true,
	"GET /api/dashboard":         true,
	"GET /api/envs":              true,
	"GET /api/boxes":             true,
	"GET /api/boxes/{name}":      true,
	"GET /api/boxes/{name}/logs": true,
	"GET /api/logs":              true,
	"GET /api/stats":             true,
	"GET /api/events":            true,
	"GET /api/projects":          true,
	"GET /api/projects/{id}":     true,
	"GET /api/sdks":              true,
	"GET /api/sdks/{name}":       true,
	"GET /api/activity":          true,
	"GET /api/schedules":         true,
	"GET /api/storage":           true,
	"GET /api/metrics":           true,
}

// noTokenRoutes stay out of reach of API tokens, whatever their role: a leaked token must not be able to
// create accounts or further tokens, change a password or download the whole configuration.
var noTokenRoutes = map[string]bool{
	"GET /api/users":          true,
	"POST /api/users":         true,
	"PUT /api/users/{id}":     true,
	"DELETE /api/users/{id}":  true,
	"GET /api/tokens":         true,
	"POST /api/tokens":        true,
	"DELETE /api/tokens/{id}": true,
	"GET /api/backup":         true,
	"POST /api/auth/password": true,
}

// principal is who sends a request.
type principal struct {
	ID    string
	Name  string
	Role  auth.Role
	key   string // session key
	token bool   // authenticated with an API token
}

func (p *principal) isAdmin() bool { return p != nil && p.Role == auth.RoleAdmin }

type principalKey struct{}

func principalOf(r *http.Request) *principal {
	p, _ := r.Context().Value(principalKey{}).(*principal)
	return p
}

func withPrincipal(r *http.Request, p *principal) *http.Request {
	return r.WithContext(context.WithValue(r.Context(), principalKey{}, p))
}

// sessionOf reads the login cookie.
func (s *Server) sessionOf(r *http.Request) *principal {
	// A token that is sent decides alone: a wrong one never falls back to a cookie.
	if secret, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer "); ok {
		u, key, ok := s.Auth.TokenUser(strings.TrimSpace(secret))
		if !ok {
			return nil
		}
		return &principal{ID: u.ID, Name: u.Name, Role: u.Role, key: key, token: true}
	}
	c, err := r.Cookie(sessionCookie)
	if err != nil {
		return nil
	}
	u, key, ok := s.Auth.Session(c.Value)
	if !ok {
		return nil
	}
	return &principal{ID: u.ID, Name: u.Name, Role: u.Role, key: key}
}

// withAuth decides who may call which API route. The UI files themselves are public: they hold no data.
func (s *Server) withAuth(mux *http.ServeMux, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, "/api/") {
			next.ServeHTTP(w, r)
			return
		}
		_, pattern := mux.Handler(r)
		if publicRoutes[pattern] {
			if p := s.sessionOf(r); p != nil {
				r = withPrincipal(r, p)
			}
			next.ServeHTTP(w, r)
			return
		}
		if !s.Auth.HasUsers() {
			writeErr(w, http.StatusUnauthorized, "setup_required", "create the first account")
			return
		}
		p := s.sessionOf(r)
		if p == nil {
			writeErr(w, http.StatusUnauthorized, "unauthorized", "please log in")
			return
		}
		if p.token && noTokenRoutes[pattern] {
			writeErr(w, http.StatusForbidden, "forbidden", "not available with an API token")
			return
		}
		if p.Role != auth.RoleAdmin && !viewerRoutes[pattern] {
			if r.Method != http.MethodGet && r.Method != http.MethodHead {
				action, target := s.describe(r)
				s.audit(r, p.Name, action, target, false, "forbidden")
			}
			writeErr(w, http.StatusForbidden, "forbidden", "your account has read-only access")
			return
		}
		// Ending the session also ends this request, for example a running log stream.
		ctx, cancel := context.WithCancel(r.Context())
		defer cancel()
		defer s.Auth.Track(p.key, cancel)()
		next.ServeHTTP(w, r.WithContext(context.WithValue(ctx, principalKey{}, p)))
	})
}

func clientIP(r *http.Request) string {
	if host, _, err := net.SplitHostPort(r.RemoteAddr); err == nil {
		return host
	}
	return r.RemoteAddr
}

func (s *Server) audit(r *http.Request, user, action, target string, ok bool, detail string) {
	if s.Activity == nil {
		return
	}
	s.Activity.Add(activity.Entry{Source: "ui", Action: action, Target: target, OK: ok, Detail: detail, Remote: clientIP(r), User: user})
}

func (s *Server) setCookie(w http.ResponseWriter, r *http.Request, value string, maxAge int) {
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookie,
		Value:    value,
		Path:     "/",
		MaxAge:   maxAge,
		HttpOnly: true,
		SameSite: http.SameSiteStrictMode,
		Secure:   r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https"),
	})
}

func (s *Server) startSession(w http.ResponseWriter, r *http.Request, u auth.Public) bool {
	token, err := s.Auth.NewSession(u.ID)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "internal", err.Error())
		return false
	}
	s.setCookie(w, r, token, 30*24*3600)
	return true
}

func readJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<14)).Decode(v); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid", "invalid request")
		return false
	}
	return true
}

func tooMany(w http.ResponseWriter, wait time.Duration) {
	secs := int(wait.Seconds()) + 1
	w.Header().Set("Retry-After", strconv.Itoa(secs))
	writeErr(w, http.StatusTooManyRequests, "too_many", "too many attempts, try again in "+strconv.Itoa(secs)+" s")
}

// authErr maps errors of the account store to HTTP responses.
func authErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, auth.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not_found", err.Error())
	case errors.Is(err, auth.ErrCredentials):
		writeErr(w, http.StatusUnauthorized, "credentials", err.Error())
	case errors.Is(err, auth.ErrExists), errors.Is(err, auth.ErrLastAdmin), errors.Is(err, auth.ErrHasUsers):
		writeErr(w, http.StatusConflict, "conflict", err.Error())
	case errors.Is(err, auth.ErrName), errors.Is(err, auth.ErrPassword), errors.Is(err, auth.ErrRole):
		writeErr(w, http.StatusBadRequest, "invalid", err.Error())
	default:
		writeErr(w, http.StatusInternalServerError, "internal", err.Error())
	}
}

// ---------- login ----------

type authStatus struct {
	Enabled      bool         `json:"enabled"`      // accounts exist, login is required
	NeedsSetup   bool         `json:"needsSetup"`   // the first account must be created before anything else
	CodeRequired bool         `json:"codeRequired"` // the first setup needs the code from the server log
	User         *auth.Public `json:"user"`
}

func (s *Server) authStatus(w http.ResponseWriter, r *http.Request) {
	st := authStatus{Enabled: s.Auth.HasUsers()}
	st.NeedsSetup = !st.Enabled
	st.CodeRequired = st.NeedsSetup && !s.LoopbackOnly
	if p := principalOf(r); p != nil {
		st.User = &auth.Public{ID: p.ID, Name: p.Name, Role: p.Role}
	}
	writeJSON(w, http.StatusOK, st)
}

func (s *Server) login(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name     string `json:"name"`
		Password string `json:"password"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if len(req.Name) > 64 {
		req.Name = req.Name[:64]
	}
	ip := clientIP(r)
	if wait := s.Auth.Wait(ip, req.Name); wait > 0 {
		tooMany(w, wait)
		return
	}
	u, err := s.Auth.Login(req.Name, req.Password)
	if err != nil {
		s.Auth.Failed(ip, req.Name)
		s.audit(r, req.Name, "auth.login", "", false, "wrong user name or password")
		authErr(w, auth.ErrCredentials)
		return
	}
	s.Auth.Succeeded(ip, req.Name)
	if !s.startSession(w, r, u) {
		return
	}
	s.audit(r, u.Name, "auth.login", "", true, "")
	writeJSON(w, http.StatusOK, u)
}

func (s *Server) logout(w http.ResponseWriter, r *http.Request) {
	if p := principalOf(r); p != nil && !p.token {
		s.Auth.Revoke(p.key)
		s.audit(r, p.Name, "auth.logout", "", true, "")
	}
	s.setCookie(w, r, "", -1)
	w.WriteHeader(http.StatusNoContent)
}

// setup creates the first admin. Over the network it needs the one-time code from the server log, so
// that nobody else can claim a freshly started Boxhand.
func (s *Server) setup(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name     string `json:"name"`
		Password string `json:"password"`
		Code     string `json:"code"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if s.Auth.HasUsers() {
		authErr(w, auth.ErrHasUsers)
		return
	}
	ip := clientIP(r)
	if !s.LoopbackOnly {
		if wait := s.Auth.Wait(ip, "setup"); wait > 0 {
			tooMany(w, wait)
			return
		}
		if !auth.CheckCode(strings.TrimSpace(req.Code), s.SetupCode) {
			s.Auth.Failed(ip, "setup")
			s.audit(r, "", "auth.setup", "", false, "wrong setup code")
			writeErr(w, http.StatusForbidden, "setup_code", "wrong setup code")
			return
		}
	}
	u, err := s.Auth.Setup(strings.TrimSpace(req.Name), req.Password)
	if err != nil {
		authErr(w, err)
		return
	}
	if !s.startSession(w, r, u) {
		return
	}
	s.audit(r, u.Name, "auth.setup", u.Name, true, "")
	writeJSON(w, http.StatusCreated, u)
}

func (s *Server) changePassword(w http.ResponseWriter, r *http.Request) {
	p := principalOf(r)
	if p == nil {
		writeErr(w, http.StatusBadRequest, "invalid", "no account")
		return
	}
	var req struct {
		Current string `json:"current"`
		New     string `json:"new"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	ip := clientIP(r)
	if wait := s.Auth.Wait(ip, p.Name); wait > 0 {
		tooMany(w, wait)
		return
	}
	if err := s.Auth.ChangePassword(p.ID, req.Current, req.New, p.key); err != nil {
		if errors.Is(err, auth.ErrCredentials) {
			s.Auth.Failed(ip, p.Name)
		}
		s.audit(r, p.Name, "auth.password", p.Name, false, err.Error())
		if errors.Is(err, auth.ErrCredentials) {
			// Not 401: the session is fine, only the entered password is wrong.
			writeErr(w, http.StatusBadRequest, "credentials", "wrong current password")
			return
		}
		authErr(w, err)
		return
	}
	s.Auth.Succeeded(ip, p.Name)
	s.audit(r, p.Name, "auth.password", p.Name, true, "")
	w.WriteHeader(http.StatusNoContent)
}

// ---------- accounts (admin) ----------

func (s *Server) listUsers(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.Auth.List())
}

func (s *Server) addUser(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name     string    `json:"name"`
		Password string    `json:"password"`
		Role     auth.Role `json:"role"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	u, err := s.Auth.Add(strings.TrimSpace(req.Name), req.Password, req.Role)
	if err != nil {
		authErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, u)
}

func (s *Server) updateUser(w http.ResponseWriter, r *http.Request) {
	var req auth.Patch
	if !readJSON(w, r, &req) {
		return
	}
	u, err := s.Auth.Update(r.PathValue("id"), req)
	if err != nil {
		authErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, u)
}

func (s *Server) removeUser(w http.ResponseWriter, r *http.Request) {
	if err := s.Auth.Delete(r.PathValue("id")); err != nil {
		authErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) userName(id string) string {
	for _, u := range s.Auth.List() {
		if u.ID == id {
			return u.Name
		}
	}
	return id
}

// ---------- what read-only users do not get to see ----------

// redactBox removes SDK configuration, which can hold plain values such as URLs or keys.
func redactBox(b *client.Box) {
	b.SDKs = append(b.SDKs[:0:0], b.SDKs...)
	for i := range b.SDKs {
		b.SDKs[i].Config = nil
	}
}

func redactBoxes(r *http.Request, boxes []client.Box) []client.Box {
	if principalOf(r).isAdmin() {
		return boxes
	}
	out := append([]client.Box{}, boxes...)
	for i := range out {
		redactBox(&out[i])
	}
	return out
}

// redactInspect also removes script parameters from the specification.
func redactInspect(r *http.Request, i client.Inspect) client.Inspect {
	if principalOf(r).isAdmin() {
		return i
	}
	redactBox(&i.Box)
	i.Spec.SDKs = append(i.Spec.SDKs[:0:0], i.Spec.SDKs...)
	for n := range i.Spec.SDKs {
		i.Spec.SDKs[n].Config = nil
	}
	i.Spec.Scripts = append(i.Spec.Scripts[:0:0], i.Spec.Scripts...)
	for n := range i.Spec.Scripts {
		i.Spec.Scripts[n].Params = nil
	}
	return i
}
