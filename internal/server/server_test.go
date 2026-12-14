package server

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/coder/websocket"

	"studyboard/internal/auth"
	"studyboard/internal/db"
	"studyboard/internal/hub"
)

func newTestServer(t *testing.T) (http.Handler, *db.Store, *hub.Manager) {
	t.Helper()
	store, err := db.Open(":memory:")
	if err != nil {
		t.Fatalf("open memory db: %v", err)
	}
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	hubMgr := hub.NewManager(store, logger)
	t.Cleanup(func() {
		hubMgr.Shutdown(context.Background())
		_ = store.Close()
	})

	secret, _ := auth.GenerateSecret()
	authMgr := auth.New(secret, false)
	staticFS := fstest.MapFS{
		"index.html":    {Data: []byte("<!doctype html><div id=root></div>")},
		"assets/app.js": {Data: []byte("console.log('ok')")},
	}
	h := New(store, authMgr, hubMgr, staticFS, logger)
	return h, store, hubMgr
}

func TestHealthAndSPAFallback(t *testing.T) {
	h, _, _ := newTestServer(t)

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
	h, store, _ := newTestServer(t)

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
	_ = json.Unmarshal(rec.Body.Bytes(), &created)

	joinReq := httptest.NewRequest(http.MethodPost, "/api/rooms/"+created.Code+"/join", bytes.NewBufferString(`{"name":"Leo","color":"grape"}`))
	rec2 := httptest.NewRecorder()
	h.ServeHTTP(rec2, joinReq)
	if rec2.Code != http.StatusOK {
		t.Fatalf("expected 200 join, got %d", rec2.Code)
	}
	var joined struct {
		Me struct {
			ID string `json:"id"`
		} `json:"me"`
	}
	_ = json.Unmarshal(rec2.Body.Bytes(), &joined)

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

func TestWebSocketPresenceAndCursors(t *testing.T) {
	h, _, _ := newTestServer(t)
	ts := httptest.NewServer(h)
	defer ts.Close()

	// Create room as Maya
	res1, err := http.Post(ts.URL+"/api/rooms", "application/json", strings.NewReader(`{"name":"Maya","color":"pink"}`))
	if err != nil {
		t.Fatalf("post create: %v", err)
	}
	defer res1.Body.Close()
	var created struct {
		Code string `json:"code"`
	}
	_ = json.NewDecoder(res1.Body).Decode(&created)
	mayaCookie := res1.Cookies()[0]

	// Join as Leo
	res2, err := http.Post(ts.URL+"/api/rooms/"+created.Code+"/join", "application/json", strings.NewReader(`{"name":"Leo","color":"sky"}`))
	if err != nil {
		t.Fatalf("post join: %v", err)
	}
	defer res2.Body.Close()
	leoCookie := res2.Cookies()[0]

	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http") + "/ws/rooms/" + created.Code
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	c1, _, err := websocket.Dial(ctx, wsURL, &websocket.DialOptions{
		HTTPHeader: http.Header{"Cookie": {mayaCookie.String()}},
	})
	if err != nil {
		t.Fatalf("dial c1: %v", err)
	}
	defer func() { _ = c1.CloseNow() }()

	c2, _, err := websocket.Dial(ctx, wsURL, &websocket.DialOptions{
		HTTPHeader: http.Header{"Cookie": {leoCookie.String()}},
	})
	if err != nil {
		t.Fatalf("dial c2: %v", err)
	}
	defer func() { _ = c2.CloseNow() }()

	// Maya sends a cursor update; Leo should receive cursor:update
	if err := c1.Write(ctx, websocket.MessageText, []byte(`{"type":"cursor","payload":{"x":320,"y":180}}`)); err != nil {
		t.Fatalf("write cursor: %v", err)
	}

	gotCursor := false
	for i := 0; i < 8; i++ {
		_, data, err := c2.Read(ctx)
		if err != nil {
			t.Fatalf("read c2: %v", err)
		}
		var env hub.Envelope
		_ = json.Unmarshal(data, &env)
		if env.Type == "cursor:update" {
			var cur hub.Cursor
			_ = json.Unmarshal(env.Payload, &cur)
			if cur.X == 320 && cur.Y == 180 && cur.Name == "Maya" {
				gotCursor = true
				break
			}
		}
	}
	if !gotCursor {
		t.Fatalf("expected Leo to receive Maya's cursor update")
	}
}

func TestWhiteboardItemsAndInk(t *testing.T) {
	h, store, _ := newTestServer(t)
	ts := httptest.NewServer(h)
	defer ts.Close()

	res, err := http.Post(ts.URL+"/api/rooms", "application/json", strings.NewReader(`{"name":"Maya","color":"pink"}`))
	if err != nil {
		t.Fatalf("create room: %v", err)
	}
	defer res.Body.Close()
	var created struct {
		Code string `json:"code"`
		Me   struct {
			ID string `json:"id"`
		} `json:"me"`
	}
	_ = json.NewDecoder(res.Body).Decode(&created)
	cookie := res.Cookies()[0]

	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http") + "/ws/rooms/" + created.Code
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	c, _, err := websocket.Dial(ctx, wsURL, &websocket.DialOptions{
		HTTPHeader: http.Header{"Cookie": {cookie.String()}},
	})
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	defer func() { _ = c.CloseNow() }()

	// Drain initial snapshot + presence
	_, _, _ = c.Read(ctx)
	_, _, _ = c.Read(ctx)

	// Add a sticky note, update card tasks, and add an ink stroke
	_ = c.Write(ctx, websocket.MessageText, []byte(`{"type":"item:add","payload":{"id":"st_1","kind":"sticky","x":200,"y":150,"c":"sun","text":"hello"}}`))
	_ = c.Write(ctx, websocket.MessageText, []byte(`{"type":"card:tasks","payload":{"tasks":[{"id":"t1","t":"Read ch 4","done":true,"dr":1}]}}`))
	_ = c.Write(ctx, websocket.MessageText, []byte(`{"type":"ink:add","payload":{"id":"sk_1","c":"ink","w":5,"hl":false,"pts":[10,10,50,50]}}`))

	// Wait for the 3 broadcasts
	seen := map[string]bool{}
	for i := 0; i < 6 && len(seen) < 3; i++ {
		_, data, err := c.Read(ctx)
		if err != nil {
			t.Fatalf("read: %v", err)
		}
		var env hub.Envelope
		_ = json.Unmarshal(data, &env)
		if env.Type == "item:upsert" || env.Type == "ink:add" {
			seen[env.Type+":"+string(env.Payload[:min(24, len(env.Payload))])] = true
		}
	}

	snap, err := store.LoadSnapshot(created.Code)
	if err != nil {
		t.Fatalf("load snapshot: %v", err)
	}
	if snap.Items["st_1"].Text != "hello" {
		t.Fatalf("expected persisted sticky note, got %+v", snap.Items["st_1"])
	}
	card := snap.Items["card-"+created.Me.ID]
	if len(card.Tasks) != 1 || !card.Tasks[0].Done {
		t.Fatalf("expected persisted task, got %+v", card.Tasks)
	}
	if len(snap.Ink["sk_1"].Points) != 4 {
		t.Fatalf("expected persisted stroke, got %+v", snap.Ink["sk_1"])
	}
}

func TestServerAuthoritativeTimer(t *testing.T) {
	h, store, _ := newTestServer(t)
	ts := httptest.NewServer(h)
	defer ts.Close()

	res, err := http.Post(ts.URL+"/api/rooms", "application/json", strings.NewReader(`{"name":"Maya","color":"pink"}`))
	if err != nil {
		t.Fatalf("create room: %v", err)
	}
	defer res.Body.Close()
	var created struct {
		Code string `json:"code"`
	}
	_ = json.NewDecoder(res.Body).Decode(&created)
	cookie := res.Cookies()[0]

	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http") + "/ws/rooms/" + created.Code
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	c, _, err := websocket.Dial(ctx, wsURL, &websocket.DialOptions{
		HTTPHeader: http.Header{"Cookie": {cookie.String()}},
	})
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	defer func() { _ = c.CloseNow() }()

	_, _, _ = c.Read(ctx) // snapshot
	_, _, _ = c.Read(ctx) // presence

	// Start lap, then finish lap now
	_ = c.Write(ctx, websocket.MessageText, []byte(`{"type":"timer:action","payload":{"action":"toggle"}}`))
	_ = c.Write(ctx, websocket.MessageText, []byte(`{"type":"timer:action","payload":{"action":"finish"}}`))

	gotEnded := false
	for i := 0; i < 6; i++ {
		_, data, err := c.Read(ctx)
		if err != nil {
			t.Fatalf("read: %v", err)
		}
		var env hub.Envelope
		_ = json.Unmarshal(data, &env)
		if env.Type == "timer:ended" {
			gotEnded = true
			break
		}
	}
	if !gotEnded {
		t.Fatalf("expected timer:ended broadcast")
	}

	snap, err := store.LoadSnapshot(created.Code)
	if err != nil {
		t.Fatalf("load snapshot: %v", err)
	}
	if snap.Room.Timer.Status != "done" {
		t.Fatalf("expected timer status done, got %q", snap.Room.Timer.Status)
	}
	if _, ok := snap.Laps["r1"]; !ok {
		t.Fatalf("expected lap r1 to be persisted")
	}
}

func TestCheckinHostSettingsAndKick(t *testing.T) {
	h, store, _ := newTestServer(t)
	ts := httptest.NewServer(h)
	defer ts.Close()

	// Create room as Maya (host)
	res1, _ := http.Post(ts.URL+"/api/rooms", "application/json", strings.NewReader(`{"name":"Maya","color":"pink"}`))
	defer res1.Body.Close()
	var created struct {
		Code string `json:"code"`
		Me   struct {
			ID string `json:"id"`
		} `json:"me"`
	}
	_ = json.NewDecoder(res1.Body).Decode(&created)
	mayaCookie := res1.Cookies()[0]

	// Join as Leo
	res2, _ := http.Post(ts.URL+"/api/rooms/"+created.Code+"/join", "application/json", strings.NewReader(`{"name":"Leo","color":"sky"}`))
	defer res2.Body.Close()
	var leo struct {
		Me struct {
			ID string `json:"id"`
		} `json:"me"`
	}
	_ = json.NewDecoder(res2.Body).Decode(&leo)
	leoCookie := res2.Cookies()[0]

	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http") + "/ws/rooms/" + created.Code
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	cMaya, _, err := websocket.Dial(ctx, wsURL, &websocket.DialOptions{HTTPHeader: http.Header{"Cookie": {mayaCookie.String()}}})
	if err != nil {
		t.Fatalf("dial maya: %v", err)
	}
	defer func() { _ = cMaya.CloseNow() }()

	cLeo, _, err := websocket.Dial(ctx, wsURL, &websocket.DialOptions{HTTPHeader: http.Header{"Cookie": {leoCookie.String()}}})
	if err != nil {
		t.Fatalf("dial leo: %v", err)
	}
	defer func() { _ = cLeo.CloseNow() }()

	// Maya saves check-in, updates room title & locks timer, then kicks Leo and wraps session
	_ = cMaya.Write(ctx, websocket.MessageText, []byte(`{"type":"checkin:save","payload":{"round":1,"mood":5,"focus":4,"tags":["🔥 In the zone"],"note":"crushed it","done":2}}`))
	_ = cMaya.Write(ctx, websocket.MessageText, []byte(`{"type":"room:settings","payload":{"title":"Finals Week","set":{"timer":"host"}}}`))
	_ = cMaya.Write(ctx, websocket.MessageText, []byte(`{"type":"room:kick","payload":{"userId":"`+leo.Me.ID+`"}}`))
	_ = cMaya.Write(ctx, websocket.MessageText, []byte(`{"type":"room:wrap"}`))

	gotKicked := false
	for i := 0; i < 12; i++ {
		_, data, err := cLeo.Read(ctx)
		if err != nil {
			break
		}
		var env hub.Envelope
		_ = json.Unmarshal(data, &env)
		if env.Type == "room:kicked" {
			gotKicked = true
			break
		}
	}
	if !gotKicked {
		t.Fatalf("expected Leo to receive room:kicked")
	}

	// Give server a moment to persist wrap
	time.Sleep(50 * time.Millisecond)
	snap, err := store.LoadSnapshot(created.Code)
	if err != nil {
		t.Fatalf("load snapshot: %v", err)
	}
	if snap.Room.Title != "Finals Week" || snap.Room.Set.Timer != "host" || !snap.Room.Ended {
		t.Fatalf("unexpected room state: %+v", snap.Room)
	}
	if ci, ok := snap.Checkins[created.Me.ID+"_r1"]; !ok || ci.Mood != 5 || ci.Note != "crushed it" {
		t.Fatalf("expected persisted checkin, got %+v", snap.Checkins)
	}
	if len(snap.Blocked) != 1 || snap.Blocked[0].ID != leo.Me.ID {
		t.Fatalf("expected Leo in blocked list, got %+v", snap.Blocked)
	}
}
