package server

import (
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"path"
	"strings"
	"time"

	"github.com/coder/websocket"

	"studyboard/internal/auth"
	"studyboard/internal/db"
	"studyboard/internal/hub"
	"studyboard/internal/model"
)

type Server struct {
	store      *db.Store
	auth       *auth.Manager
	hub        *hub.Manager
	createLim  *rateLimiter
	logger     *slog.Logger
	mux        *http.ServeMux
}

// New builds the HTTP handler with API, WebSocket, and embedded SPA routes.
func New(store *db.Store, authMgr *auth.Manager, hubMgr *hub.Manager, staticFS fs.FS, logger *slog.Logger) http.Handler {
	s := &Server{
		store:     store,
		auth:      authMgr,
		hub:       hubMgr,
		createLim: newRateLimiter(20, time.Hour),
		logger:    logger,
		mux:       http.NewServeMux(),
	}

	s.mux.HandleFunc("GET /api/health", s.handleHealth)
	s.mux.HandleFunc("GET /api/me", s.handleMe)
	s.mux.HandleFunc("POST /api/rooms", s.handleCreateRoom)
	s.mux.HandleFunc("GET /api/rooms/{code}", s.handleGetRoom)
	s.mux.HandleFunc("POST /api/rooms/{code}/join", s.handleJoinRoom)
	s.mux.HandleFunc("GET /ws/rooms/{code}", s.handleRoomWS)
	s.mux.Handle("GET /", spaHandler(staticFS))

	return requestLogger(logger, s.mux)
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{
		"status": "ok",
		"time":   time.Now().UTC().Format(time.RFC3339),
	})
}

func (s *Server) handleMe(w http.ResponseWriter, r *http.Request) {
	uid := s.auth.EnsureUserID(w, r)
	writeJSON(w, http.StatusOK, map[string]string{"id": uid})
}

type createRoomReq struct {
	Name  string `json:"name"`
	Color string `json:"color"`
	Title string `json:"title"`
}

func (s *Server) handleCreateRoom(w http.ResponseWriter, r *http.Request) {
	if !s.createLim.allow(clientIP(r)) {
		writeErr(w, http.StatusTooManyRequests, "rate_limited", "Too many rooms created recently. Try again in a bit.")
		return
	}
	var req createRoomReq
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid_body", "Invalid JSON payload.")
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		writeErr(w, http.StatusBadRequest, "name_required", "Add your name first.")
		return
	}

	uid := s.auth.EnsureUserID(w, r)
	room, err := s.store.CreateRoom(uid, req.Title)
	if err != nil {
		s.logger.Error("create room", "err", err)
		writeErr(w, http.StatusInternalServerError, "create_failed", "Couldn't create room right now.")
		return
	}

	me, card, err := s.store.UpsertParticipant(room.Code, uid, name, req.Color)
	if err != nil {
		s.logger.Error("upsert creator", "err", err)
		writeErr(w, http.StatusInternalServerError, "join_failed", "Couldn't join new room.")
		return
	}
	s.hub.NotifyJoin(room.Code, me, card)

	snap, err := s.store.LoadSnapshot(room.Code)
	if err != nil {
		s.logger.Error("load snapshot", "err", err)
		writeErr(w, http.StatusInternalServerError, "snapshot_failed", "Couldn't load room.")
		return
	}

	writeJSON(w, http.StatusCreated, map[string]any{
		"code":     room.Code,
		"me":       me,
		"snapshot": snap,
	})
}

func (s *Server) handleGetRoom(w http.ResponseWriter, r *http.Request) {
	code := db.CanonicalCode(r.PathValue("code"))
	if len(code) < 3 {
		writeErr(w, http.StatusNotFound, "not_found", "Room does not exist.")
		return
	}

	room, err := s.store.GetRoom(code)
	if errors.Is(err, db.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not_found", "Room does not exist.")
		return
	}
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "db_error", "Couldn't reach room.")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"exists": true,
		"code":   room.Code,
		"title":  room.Title,
		"ended":  room.Ended,
	})
}

type joinRoomReq struct {
	Name  string `json:"name"`
	Color string `json:"color"`
}

func (s *Server) handleJoinRoom(w http.ResponseWriter, r *http.Request) {
	code := db.CanonicalCode(r.PathValue("code"))
	if len(code) < 3 {
		writeErr(w, http.StatusNotFound, "not_found", "Room does not exist.")
		return
	}

	var req joinRoomReq
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid_body", "Invalid JSON payload.")
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		writeErr(w, http.StatusBadRequest, "name_required", "Add your name first.")
		return
	}

	room, err := s.store.GetRoom(code)
	if errors.Is(err, db.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not_found", "Room does not exist.")
		return
	}
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "db_error", "Couldn't reach room.")
		return
	}

	uid := s.auth.EnsureUserID(w, r)
	blocked, err := s.store.IsBlocked(room.Code, uid)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "db_error", "Couldn't check room access.")
		return
	}
	if blocked {
		writeErr(w, http.StatusForbidden, "blocked", "The host removed you from this room.")
		return
	}

	me, card, err := s.store.UpsertParticipant(room.Code, uid, name, model.SanitizeColor(req.Color))
	if err != nil {
		s.logger.Error("join room", "err", err)
		writeErr(w, http.StatusInternalServerError, "join_failed", "Couldn't join room.")
		return
	}
	s.hub.NotifyJoin(room.Code, me, card)

	snap, err := s.store.LoadSnapshot(room.Code)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "snapshot_failed", "Couldn't load room.")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"code":     room.Code,
		"me":       me,
		"snapshot": snap,
	})
}

func (s *Server) handleRoomWS(w http.ResponseWriter, r *http.Request) {
	code := db.CanonicalCode(r.PathValue("code"))
	uid := s.auth.UserID(r)
	if uid == "" {
		writeErr(w, http.StatusUnauthorized, "unauthorized", "Join the room first.")
		return
	}

	blocked, err := s.store.IsBlocked(code, uid)
	if err != nil || blocked {
		writeErr(w, http.StatusForbidden, "blocked", "The host removed you from this room.")
		return
	}

	roomHub, err := s.hub.GetOrLoad(code)
	if errors.Is(err, db.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not_found", "Room does not exist.")
		return
	}
	if err != nil {
		s.logger.Error("load room hub", "code", code, "err", err)
		writeErr(w, http.StatusInternalServerError, "room_error", "Couldn't open room.")
		return
	}

	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		InsecureSkipVerify: true,
	})
	if err != nil {
		return
	}
	defer func() { _ = conn.CloseNow() }()

	roomHub.ServeClient(r.Context(), uid, conn)
}

func decodeJSON(r *http.Request, dst any) error {
	defer r.Body.Close()
	return json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(dst)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, status int, code, msg string) {
	writeJSON(w, status, map[string]string{
		"code":  code,
		"error": msg,
	})
}

func spaHandler(staticFS fs.FS) http.Handler {
	fileServer := http.FileServer(http.FS(staticFS))

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") || r.URL.Path == "/api" || strings.HasPrefix(r.URL.Path, "/ws/") {
			http.NotFound(w, r)
			return
		}

		clean := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
		if clean == "" {
			clean = "index.html"
		}

		if f, err := staticFS.Open(clean); err == nil {
			defer f.Close()
			if info, err := f.Stat(); err == nil && !info.IsDir() {
				fileServer.ServeHTTP(w, r)
				return
			}
		}

		idx, err := staticFS.Open("index.html")
		if err != nil {
			w.Header().Set("Content-Type", "text/plain; charset=utf-8")
			w.WriteHeader(http.StatusServiceUnavailable)
			_, _ = io.WriteString(w, "Frontend not built yet. Run `make build` or start Vite dev server on :5173.\n")
			return
		}
		defer idx.Close()

		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = io.Copy(w, idx)
	})
}

type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (s *statusRecorder) WriteHeader(code int) {
	s.status = code
	s.ResponseWriter.WriteHeader(code)
}

// Unwrap lets http.ResponseController / websocket.Accept access the underlying Hijacker.
func (s *statusRecorder) Unwrap() http.ResponseWriter {
	return s.ResponseWriter
}

func requestLogger(logger *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(rec, r)
		logger.Info("http",
			"method", r.Method,
			"path", r.URL.Path,
			"status", rec.status,
			"dur", time.Since(start).Round(time.Microsecond).String(),
		)
	})
}
