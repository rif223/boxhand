package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/boxhand/boxhand/internal/activity"
	"github.com/boxhand/boxhand/internal/auth"
	"github.com/boxhand/boxhand/internal/projects"
)

// allRoutes reads the registered routes from the source, so that a new route is tested automatically.
func allRoutes(t *testing.T) []string {
	t.Helper()
	b, err := os.ReadFile("api.go")
	if err != nil {
		t.Fatal(err)
	}
	var out []string
	for _, m := range regexp.MustCompile(`mux\.HandleFunc\("([A-Z]+ /api/[^"]+)"`).FindAllStringSubmatch(string(b), -1) {
		out = append(out, m[1])
	}
	if len(out) < 40 {
		t.Fatalf("only %d routes found", len(out))
	}
	return out
}

func testServer(t *testing.T, loopback bool) *Server {
	t.Helper()
	dir := t.TempDir()
	a, err := auth.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	p, err := projects.Open(filepath.Join(dir, "projects.json"))
	if err != nil {
		t.Fatal(err)
	}
	l, err := activity.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	return &Server{Auth: a, Projects: p, Activity: l, LoopbackOnly: loopback, SetupCode: "the-code"}
}

func call(h http.Handler, method, path, cookie, body string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.RemoteAddr = "192.0.2.1:1234"
	if cookie != "" {
		r.AddCookie(&http.Cookie{Name: sessionCookie, Value: cookie})
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func concrete(route string) (method, path string) {
	method, path, _ = strings.Cut(route, " ")
	path = regexp.MustCompile(`\{[a-z]+\}`).ReplaceAllString(path, "x")
	return method, path
}

func session(t *testing.T, s *Server, name string, role auth.Role) string {
	t.Helper()
	var u auth.Public
	var err error
	if s.Auth.HasUsers() {
		u, err = s.Auth.Add(name, "correct-horse", role)
	} else {
		u, err = s.Auth.Setup(name, "correct-horse")
	}
	if err != nil {
		t.Fatal(err)
	}
	token, err := s.Auth.NewSession(u.ID)
	if err != nil {
		t.Fatal(err)
	}
	return token
}

func TestEveryRouteNeedsLogin(t *testing.T) {
	s := testServer(t, true)
	session(t, s, "root", auth.RoleAdmin)
	h := s.Handler()
	for _, route := range allRoutes(t) {
		if publicRoutes[route] {
			continue
		}
		method, path := concrete(route)
		if w := call(h, method, path, "", ""); w.Code != http.StatusUnauthorized {
			t.Errorf("%s without login: %d", route, w.Code)
		}
		if w := call(h, method, path, "not-a-session", ""); w.Code != http.StatusUnauthorized {
			t.Errorf("%s with a wrong cookie: %d", route, w.Code)
		}
	}
}

func TestViewerIsDeniedEverythingNotListed(t *testing.T) {
	s := testServer(t, true)
	session(t, s, "root", auth.RoleAdmin)
	token := session(t, s, "reader", auth.RoleViewer)
	h := s.Handler()
	for _, route := range allRoutes(t) {
		if publicRoutes[route] || viewerRoutes[route] {
			continue
		}
		method, path := concrete(route)
		if w := call(h, method, path, token, "{}"); w.Code != http.StatusForbidden {
			t.Errorf("%s as viewer: %d", route, w.Code)
		}
	}
}

func TestViewerRoutesOnlyRead(t *testing.T) {
	for route := range viewerRoutes {
		if route != "/api/" && route != "POST /api/auth/password" && !strings.HasPrefix(route, "GET ") {
			t.Errorf("viewer may change something: %s", route)
		}
	}
	for _, secret := range []string{"GET /api/projects/{id}/file", "GET /api/projects/{id}/files",
		"GET /api/storage/{storage}/{script}", "GET /api/notifications", "GET /api/users", "GET /api/envs/{id}/doctor"} {
		if viewerRoutes[secret] {
			t.Errorf("viewer may read %s", secret)
		}
	}
}

func TestNetworkWithoutAccountsNeedsSetupCode(t *testing.T) {
	s := testServer(t, false)
	h := s.Handler()
	if w := call(h, "GET", "/api/users", "", ""); w.Code != http.StatusUnauthorized {
		t.Fatalf("API open before setup: %d", w.Code)
	}
	body := `{"name":"root","password":"correct-horse","code":"wrong"}`
	if w := call(h, "POST", "/api/auth/setup", "", body); w.Code != http.StatusForbidden {
		t.Fatalf("setup with a wrong code: %d", w.Code)
	}
	body = `{"name":"root","password":"correct-horse","code":"the-code"}`
	if w := call(h, "POST", "/api/auth/setup", "", body); w.Code != http.StatusCreated {
		t.Fatalf("setup: %d %s", w.Code, w.Body)
	}
	if w := call(h, "POST", "/api/auth/setup", "", body); w.Code != http.StatusConflict {
		t.Fatalf("second setup: %d", w.Code)
	}
}

func TestLocalWithoutAccountsNeedsSetup(t *testing.T) {
	s := testServer(t, true)
	h := s.Handler()
	for _, route := range allRoutes(t) {
		if publicRoutes[route] {
			continue
		}
		method, path := concrete(route)
		if w := call(h, method, path, "", "{}"); w.Code != http.StatusUnauthorized {
			t.Errorf("%s before setup: %d", route, w.Code)
		}
	}
	var st authStatus
	if err := json.Unmarshal(call(h, "GET", "/api/auth/status", "", "").Body.Bytes(), &st); err != nil {
		t.Fatal(err)
	}
	if !st.NeedsSetup || st.CodeRequired || st.Enabled {
		t.Fatalf("status: %+v", st)
	}
	if w := call(h, "POST", "/api/auth/setup", "", `{"name":"root","password":"correct-horse"}`); w.Code != http.StatusCreated {
		t.Fatalf("local setup: %d %s", w.Code, w.Body)
	}
}

func TestLoginCookieAndThrottle(t *testing.T) {
	s := testServer(t, true)
	session(t, s, "root", auth.RoleAdmin)
	h := s.Handler()
	w := call(h, "POST", "/api/auth/login", "", `{"name":"root","password":"correct-horse"}`)
	if w.Code != http.StatusOK {
		t.Fatalf("login: %d", w.Code)
	}
	c := w.Result().Cookies()
	if len(c) != 1 || !c[0].HttpOnly || c[0].SameSite != http.SameSiteStrictMode {
		t.Fatalf("cookie: %+v", c)
	}
	var last int
	for range 7 {
		last = call(h, "POST", "/api/auth/login", "", `{"name":"root","password":"wrong-password"}`).Code
	}
	if last != http.StatusTooManyRequests {
		t.Fatalf("no throttling: %d", last)
	}
}

func TestLastAdminAndRevocation(t *testing.T) {
	s := testServer(t, true)
	token := session(t, s, "root", auth.RoleAdmin)
	h := s.Handler()
	var me []auth.Public
	if err := json.Unmarshal(call(h, "GET", "/api/users", token, "").Body.Bytes(), &me); err != nil || len(me) != 1 {
		t.Fatalf("users: %v %v", me, err)
	}
	id := me[0].ID
	if w := call(h, "DELETE", "/api/users/"+id, token, ""); w.Code != http.StatusConflict {
		t.Fatalf("deleted the last admin: %d", w.Code)
	}
	if w := call(h, "PUT", "/api/users/"+id, token, `{"role":"viewer"}`); w.Code != http.StatusConflict {
		t.Fatalf("downgraded the last admin: %d", w.Code)
	}
	if w := call(h, "PUT", "/api/users/"+id, token, `{"disabled":true}`); w.Code != http.StatusConflict {
		t.Fatalf("disabled the last admin: %d", w.Code)
	}

	reader := session(t, s, "reader", auth.RoleViewer)
	cancelled := false
	_, key, ok := s.Auth.Session(reader)
	if !ok {
		t.Fatal("no session")
	}
	defer s.Auth.Track(key, func() { cancelled = true })()
	var list []auth.Public
	_ = json.Unmarshal(call(h, "GET", "/api/users", token, "").Body.Bytes(), &list)
	for _, u := range list {
		if u.Name == "reader" {
			if w := call(h, "PUT", "/api/users/"+u.ID, token, `{"disabled":true}`); w.Code != http.StatusOK {
				t.Fatalf("disable: %d", w.Code)
			}
		}
	}
	if !cancelled {
		t.Error("running request of the disabled user was not stopped")
	}
	if w := call(h, "GET", "/api/users", reader, ""); w.Code != http.StatusUnauthorized {
		t.Errorf("disabled user still logged in: %d", w.Code)
	}
}

func TestPasswordsAreNotStoredInClear(t *testing.T) {
	s := testServer(t, true)
	dir := t.TempDir()
	a, err := auth.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	u, err := a.Setup("root", "correct-horse")
	if err != nil {
		t.Fatal(err)
	}
	token, err := a.NewSession(u.ID)
	if err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile(filepath.Join(dir, "auth.json"))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(b), "correct-horse") || strings.Contains(string(b), token) {
		t.Error("password or session token stored in clear")
	}
	_ = s
}
