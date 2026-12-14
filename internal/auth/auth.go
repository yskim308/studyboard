package auth

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"strings"
)

const CookieName = "sb_uid"

// Manager signs and verifies lightweight guest identity cookies.
type Manager struct {
	secret []byte
	secure bool
}

func New(secret []byte, secure bool) *Manager {
	cp := make([]byte, len(secret))
	copy(cp, secret)
	return &Manager{secret: cp, secure: secure}
}

func GenerateSecret() ([]byte, error) {
	b := make([]byte, 32)
	_, err := rand.Read(b)
	return b, err
}

func (m *Manager) sign(uid string) string {
	mac := hmac.New(sha256.New, m.secret)
	mac.Write([]byte(uid))
	return hex.EncodeToString(mac.Sum(nil))
}

func (m *Manager) VerifyToken(token string) string {
	uid, sig, ok := strings.Cut(token, ".")
	if !ok || uid == "" || sig == "" {
		return ""
	}
	expected := m.sign(uid)
	if !hmac.Equal([]byte(sig), []byte(expected)) {
		return ""
	}
	return uid
}

func (m *Manager) UserID(r *http.Request) string {
	c, err := r.Cookie(CookieName)
	if err != nil {
		return ""
	}
	return m.VerifyToken(c.Value)
}

func (m *Manager) EnsureUserID(w http.ResponseWriter, r *http.Request) string {
	if uid := m.UserID(r); uid != "" {
		return uid
	}
	b := make([]byte, 10)
	_, _ = rand.Read(b)
	uid := "u_" + hex.EncodeToString(b)
	m.SetCookie(w, uid)
	return uid
}

func (m *Manager) SetCookie(w http.ResponseWriter, uid string) {
	http.SetCookie(w, &http.Cookie{
		Name:     CookieName,
		Value:    uid + "." + m.sign(uid),
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   m.secure,
		MaxAge:   60 * 60 * 24 * 365,
	})
}
