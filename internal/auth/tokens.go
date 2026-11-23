package auth

import (
	"errors"
	"strings"
	"time"
	"unicode"
)

const (
	tokenPrefix = "bxh_"
	maxTokens   = 50
	tokenLive   = "token:" // key prefix of running requests made with a token
)

var (
	ErrTokenName = errors.New("token name: 1 to 40 characters")
	ErrTooMany   = errors.New("too many API tokens")
)

// Token is an API token. Only the SHA-256 hash of its secret is stored.
type Token struct {
	ID      string    `json:"id"`
	Name    string    `json:"name"`
	Owner   string    `json:"owner"`
	Role    Role      `json:"role"`
	Hash    string    `json:"hash"`
	Created time.Time `json:"created"`
	Used    time.Time `json:"used,omitzero"`
}

// PublicToken is a token without its hash.
type PublicToken struct {
	ID      string    `json:"id"`
	Name    string    `json:"name"`
	Owner   string    `json:"owner"` // user name
	Role    Role      `json:"role"`
	Created time.Time `json:"created"`
	Used    time.Time `json:"used,omitzero"`
}

func (s *Store) publicToken(t Token) PublicToken {
	owner := ""
	if i := s.find(t.Owner); i >= 0 {
		owner = s.data.Users[i].Name
	}
	return PublicToken{ID: t.ID, Name: t.Name, Owner: owner, Role: t.Role, Created: t.Created, Used: t.Used}
}

// Tokens lists all API tokens.
func (s *Store) Tokens() []PublicToken {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.refresh()
	out := make([]PublicToken, 0, len(s.data.Tokens))
	for _, t := range s.data.Tokens {
		out = append(out, s.publicToken(t))
	}
	return out
}

// AddToken creates a token and returns its secret, which is shown only once.
func (s *Store) AddToken(ownerID, name string, role Role) (PublicToken, string, error) {
	name = strings.TrimSpace(name)
	if n := len([]rune(name)); n == 0 || n > 40 || strings.ContainsFunc(name, unicode.IsControl) {
		return PublicToken{}, "", ErrTokenName
	}
	if err := checkRole(role); err != nil {
		return PublicToken{}, "", err
	}
	secret := tokenPrefix + randomToken()
	s.mu.Lock()
	defer s.mu.Unlock()
	s.refresh()
	if s.find(ownerID) < 0 {
		return PublicToken{}, "", ErrNotFound
	}
	if len(s.data.Tokens) >= maxTokens {
		return PublicToken{}, "", ErrTooMany
	}
	t := Token{ID: newID(), Name: name, Owner: ownerID, Role: role, Hash: tokenKey(secret), Created: time.Now().UTC()}
	s.data.Tokens = append(s.data.Tokens, t)
	if err := s.save(); err != nil {
		s.data.Tokens = s.data.Tokens[:len(s.data.Tokens)-1]
		return PublicToken{}, "", err
	}
	return s.publicToken(t), secret, nil
}

// DeleteToken revokes a token and stops its running requests.
func (s *Store) DeleteToken(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.refresh()
	for i, t := range s.data.Tokens {
		if t.ID != id {
			continue
		}
		before := s.data.Tokens
		s.data.Tokens = append(append([]Token{}, before[:i]...), before[i+1:]...)
		if err := s.save(); err != nil {
			s.data.Tokens = before
			return err
		}
		s.cancelLive(tokenLive + id)
		return nil
	}
	return ErrNotFound
}

// TokenUser resolves a secret. The result has the lower of the token's and the owner's role, so
// downgrading a user also downgrades their tokens. A disabled owner disables the token.
func (s *Store) TokenUser(secret string) (Public, string, bool) {
	if !strings.HasPrefix(secret, tokenPrefix) {
		return Public{}, "", false
	}
	hash := tokenKey(secret)
	now := time.Now().UTC()
	s.mu.Lock()
	defer s.mu.Unlock()
	s.refresh()
	for i := range s.data.Tokens {
		t := &s.data.Tokens[i]
		if t.Hash != hash {
			continue
		}
		u := s.find(t.Owner)
		if u < 0 || s.data.Users[u].Disabled {
			return Public{}, "", false
		}
		p := s.data.Users[u].Public()
		if t.Role == RoleViewer {
			p.Role = RoleViewer
		}
		p.Name += "/" + t.Name
		if now.Sub(t.Used) > seenEvery {
			t.Used = now
			_ = s.save()
		}
		return p, tokenLive + t.ID, true
	}
	return Public{}, "", false
}

// cancelTokens stops the running requests of a user's tokens. Call with mu held.
func (s *Store) cancelTokens(userID string) {
	for _, t := range s.data.Tokens {
		if t.Owner == userID {
			s.cancelLive(tokenLive + t.ID)
		}
	}
}

// dropTokens removes the tokens of a deleted user. Call with mu held.
func (s *Store) dropTokens(userID string) {
	s.cancelTokens(userID)
	kept := s.data.Tokens[:0:0]
	for _, t := range s.data.Tokens {
		if t.Owner != userID {
			kept = append(kept, t)
		}
	}
	s.data.Tokens = kept
}

func (s *Store) liveKeyExists(key string) bool {
	if id, ok := strings.CutPrefix(key, tokenLive); ok {
		for _, t := range s.data.Tokens {
			if t.ID == id {
				return true
			}
		}
		return false
	}
	_, ok := s.data.Sessions[key]
	return ok
}
