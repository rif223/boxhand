package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/boxhand/boxhand/internal/auth"
)

func bearer(h http.Handler, method, path, token, body string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.RemoteAddr = "192.0.2.1:1234"
	r.Header.Set("Authorization", "Bearer "+token)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func newToken(t *testing.T, s *Server, session, role string) (id, secret string) {
	t.Helper()
	w := call(s.Handler(), "POST", "/api/tokens", session, `{"name":"ci","role":"`+role+`"}`)
	if w.Code != http.StatusCreated {
		t.Fatalf("create token: %d %s", w.Code, w.Body)
	}
	var v struct {
		ID     string `json:"id"`
		Secret string `json:"secret"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &v); err != nil || v.Secret == "" {
		t.Fatalf("token response: %s", w.Body)
	}
	return v.ID, v.Secret
}

func TestTokenRights(t *testing.T) {
	s := testServer(t, true)
	admin := session(t, s, "root", auth.RoleAdmin)
	h := s.Handler()
	_, viewer := newToken(t, s, admin, "viewer")
	id, full := newToken(t, s, admin, "admin")

	if w := bearer(h, "GET", "/api/users", "bxh_wrong", ""); w.Code != http.StatusUnauthorized {
		t.Errorf("wrong token: %d", w.Code)
	}
	if w := bearer(h, "POST", "/api/boxes/x/stop", viewer, ""); w.Code != http.StatusForbidden {
		t.Errorf("viewer token may act: %d", w.Code)
	}
	// Even an admin token cannot create tokens or accounts, change passwords or export the backup.
	for _, route := range []string{"GET /api/users", "POST /api/users", "GET /api/tokens", "POST /api/tokens", "DELETE /api/tokens/x", "GET /api/backup", "POST /api/auth/password"} {
		method, path, _ := strings.Cut(route, " ")
		if w := bearer(h, method, path, full, "{}"); w.Code != http.StatusForbidden {
			t.Errorf("admin token on %s: %d", route, w.Code)
		}
	}
	if w := call(h, "DELETE", "/api/tokens/"+id, admin, ""); w.Code != http.StatusNoContent {
		t.Fatalf("delete: %d", w.Code)
	}
	if w := bearer(h, "GET", "/api/activity", full, ""); w.Code != http.StatusUnauthorized {
		t.Errorf("deleted token still works: %d", w.Code)
	}
}

func TestTokenFollowsOwner(t *testing.T) {
	s := testServer(t, true)
	admin := session(t, s, "root", auth.RoleAdmin)
	second := session(t, s, "second", auth.RoleAdmin)
	h := s.Handler()
	_, secret := newToken(t, s, second, "admin")
	var ownerID string
	for _, u := range s.Auth.List() {
		if u.Name == "second" {
			ownerID = u.ID
		}
	}
	if w := call(h, "PUT", "/api/users/"+ownerID, admin, `{"role":"viewer"}`); w.Code != http.StatusOK {
		t.Fatalf("downgrade: %d", w.Code)
	}
	if w := bearer(h, "POST", "/api/boxes/x/stop", secret, ""); w.Code != http.StatusForbidden {
		t.Errorf("token keeps admin rights of a downgraded owner: %d", w.Code)
	}
	if w := call(h, "PUT", "/api/users/"+ownerID, admin, `{"disabled":true}`); w.Code != http.StatusOK {
		t.Fatalf("disable: %d", w.Code)
	}
	if w := bearer(h, "GET", "/api/activity", secret, ""); w.Code != http.StatusUnauthorized {
		t.Errorf("token of a disabled owner works: %d", w.Code)
	}
	if w := call(h, "DELETE", "/api/users/"+ownerID, admin, ""); w.Code != http.StatusNoContent {
		t.Fatalf("delete user: %d", w.Code)
	}
	if n := len(s.Auth.Tokens()); n != 0 {
		t.Errorf("%d tokens left of a deleted user", n)
	}
}

func TestMetricLabelEscapes(t *testing.T) {
	if got := metricLabel("a\"b\\c\nd"); got != `a\"b\\c\nd` {
		t.Fatalf("got %q", got)
	}
}
