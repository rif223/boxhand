package api

import (
	"net"
	"net/http"
	"strings"
)

// Guard protects the API. Access to the daemon socket equals root/docker-group rights, so:
//
//   - With loopbackOnly, the Host header must be a loopback name (against DNS rebinding).
//   - Mutating API requests need the header "X-Boxhand: 1". Browsers cannot send it cross-origin without
//     a CORS preflight, which Boxhand never allows (against CSRF).
//
// Who may do what is decided in withAuth.
type Guard struct {
	LoopbackOnly bool
}

// Wrap applies the guard to next.
func (g Guard) Wrap(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if g.LoopbackOnly && !loopbackHost(r.Host) {
			http.Error(w, "forbidden host", http.StatusForbidden)
			return
		}
		if strings.HasPrefix(r.URL.Path, "/api/") {
			switch r.Method {
			case http.MethodGet, http.MethodHead, http.MethodOptions:
			default:
				if r.Header.Get("X-Boxhand") != "1" {
					writeErr(w, http.StatusForbidden, "csrf", "header X-Boxhand missing")
					return
				}
			}
		}
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		next.ServeHTTP(w, r)
	})
}

func loopbackHost(hostport string) bool {
	host := hostport
	if h, _, err := net.SplitHostPort(hostport); err == nil {
		host = h
	}
	host = strings.Trim(host, "[]")
	if strings.EqualFold(host, "localhost") || strings.HasSuffix(strings.ToLower(host), ".localhost") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

// IsLoopbackListen reports whether a listen address only binds loopback.
func IsLoopbackListen(addr string) bool {
	host, _, err := net.SplitHostPort(addr)
	if err != nil || host == "" {
		return false
	}
	return loopbackHost(host)
}
