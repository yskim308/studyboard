package server

import (
	"bytes"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"testing/fstest"

	"studyboard/internal/auth"
	"studyboard/internal/db"
)

func newTestServer(t *testing.T) (http.Handler, *db.Store) {
	t.Helper()
	store, err := db.Open(":memory:")
	if err != nil {
		t.Fatalf("open memory db: %v", err)
	}
	t.Cleanup(func() { _ = store.Close() })

	secret, _ := auth.GenerateSecret()
	authMgr := auth.New(secret, false)
	staticFS := fstest.MapFS{
		"index.html":    {Data: []byte("<!doctype html><div id=root></div>")},
		"assets/app.js": {Data: []byte("console.log('ok')")},
	}
	h := New(store, authMgr, staticFS, slog.New(slog.NewTextHandler(io.Discard, nil)))
	return h, store
}

func TestHealthAndSPAFallback(t *testing.T) {
	h, _ := newTestServer(t)

	t.Run("health endpoint", func(t *testing.T) {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/health", nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("expected 200, got %d", rec.Code)
		}
		var body map[string]string
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("invalid json: %v", err)
		}
		if body["status"] != "ok" {
			t.Fatalf("expected status ok, got %q", body["status"])
		}
	})

	t.Run("unknown api returns 404", func(t *testing.T) {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/nope", nil))
		if rec.Code != http.StatusNotFound {
			t.Fatalf("expected 404, got %d", rec.Code)
		}
	})

	t.Run("static asset served directly", func(t *testing.T) {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/assets/app.js", nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("expected 200, got %d", rec.Code)
		}
		if rec.Body.String() != "console.log('ok')" {
			t.Fatalf("unexpected body: %q", rec.Body.String())
		}
	})

	t.Run("spa fallback serves index.html", func(t *testing.T) {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/r/K7Q-M2X", nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("expected 200, got %d", rec.Code)
		}
		if rec.Body.String() != "<!doctype html><div id=root></div>" {
			t.Fatalf("unexpected body: %q", rec.Body.String())
		}
	})
}

func TestRoomCreateJoinAndBlock(t *testing.T) {
	h, store := newTestServer(t)

	// 1. Create a room as Maya
	createBody := bytes.NewBufferString(`{"name":"Maya","color":"pink","title":"Bio 101"}`)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/rooms", createBody))
	if rec.Code != http.StatusCreated {
		t.Fatalf("expected 201, got %d: %s", rec.Code, rec.Body.String())
	}

	var created struct {
		Code string `json:"code"`
		Me   struct {
			ID string `json:"id"`
		} `json:"me"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &created); err != nil {
		t.Fatalf("unmarshal create: %v", err)
	}
	if created.Code == "" || created.Me.ID == "" {
		t.Fatalf("missing code or me.id: %+v", created)
	}

	// Verify signed cookie was set
	cookies := rec.Result().Cookies()
	if len(cookies) == 0 || cookies[0].Name != auth.CookieName {
		t.Fatalf("expected %s cookie to be set", auth.CookieName)
	}

	// 2. Join room as Leo
	joinReq := httptest.NewRequest(http.MethodPost, "/api/rooms/"+created.Code+"/join", bytes.NewBufferString(`{"name":"Leo","color":"grape"}`))
	rec2 := httptest.NewRecorder()
	h.ServeHTTP(rec2, joinReq)
	if rec2.Code != http.StatusOK {
		t.Fatalf("expected 200 join, got %d: %s", rec2.Code, rec2.Body.String())
	}
	var joined struct {
		Me struct {
			ID string `json:"id"`
		} `json:"me"`
		Snapshot struct {
			People map[string]any `json:"people"`
			Items  map[string]any `json:"items"`
		} `json:"snapshot"`
	}
	_ = json.Unmarshal(rec2.Body.Bytes(), &joined)
	if len(joined.Snapshot.People) != 2 || len(joined.Snapshot.Items) != 2 {
		t.Fatalf("expected 2 people and 2 cards, got %d people, %d items", len(joined.Snapshot.People), len(joined.Snapshot.Items))
	}

	// 3. Block Leo and verify rejoin is forbidden
	leoCookie := rec2.Result().Cookies()[0]
	if err := store.BlockUser(created.Code, joined.Me.ID, "Leo"); err != nil {
		t.Fatalf("block user: %v", err)
	}
	rejoinReq := httptest.NewRequest(http.MethodPost, "/api/rooms/"+created.Code+"/join", bytes.NewBufferString(`{"name":"Leo","color":"grape"}`))
	rejoinReq.AddCookie(leoCookie)
	rec3 := httptest.NewRecorder()
	h.ServeHTTP(rec3, rejoinReq)
	if rec3.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for blocked user, got %d", rec3.Code)
	}
}
