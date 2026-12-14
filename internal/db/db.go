package db

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/big"
	"strings"
	"time"

	_ "modernc.org/sqlite"

	"studyboard/internal/model"
)

var ErrNotFound = errors.New("not found")

const codeAlphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"

type Store struct {
	db *sql.DB
}

func Open(dsn string) (*Store, error) {
	conn, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	// Single writer connection avoids SQLITE_BUSY under concurrent goroutines.
	conn.SetMaxOpenConns(1)
	conn.SetMaxIdleConns(1)

	pragmas := []string{
		"PRAGMA journal_mode = WAL;",
		"PRAGMA foreign_keys = ON;",
		"PRAGMA busy_timeout = 5000;",
		"PRAGMA synchronous = NORMAL;",
	}
	for _, p := range pragmas {
		if _, err := conn.Exec(p); err != nil {
			_ = conn.Close()
			return nil, fmt.Errorf("pragma %q: %w", p, err)
		}
	}

	s := &Store{db: conn}
	if err := s.migrate(); err != nil {
		_ = conn.Close()
		return nil, err
	}
	return s, nil
}

func (s *Store) Close() error {
	return s.db.Close()
}

func (s *Store) migrate() error {
	schema := `
CREATE TABLE IF NOT EXISTS meta (
	key   TEXT PRIMARY KEY,
	value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rooms (
	code         TEXT PRIMARY KEY,
	title        TEXT NOT NULL DEFAULT '',
	owner_id     TEXT NOT NULL,
	ended        INTEGER NOT NULL DEFAULT 0,
	ended_at     INTEGER NOT NULL DEFAULT 0,
	created_at   INTEGER NOT NULL,
	updated_at   INTEGER NOT NULL,
	perm_timer   TEXT NOT NULL DEFAULT 'all',
	perm_wrap    TEXT NOT NULL DEFAULT 'all',
	perm_draw    TEXT NOT NULL DEFAULT 'all',
	timer_status TEXT NOT NULL DEFAULT 'idle',
	timer_base   INTEGER NOT NULL DEFAULT 1500000,
	timer_dur    INTEGER NOT NULL DEFAULT 1500000,
	timer_left   INTEGER NOT NULL DEFAULT 1500000,
	timer_ends   INTEGER NOT NULL DEFAULT 0,
	timer_round  INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS participants (
	room_code TEXT NOT NULL,
	user_id   TEXT NOT NULL,
	name      TEXT NOT NULL,
	color     TEXT NOT NULL,
	joined_at INTEGER NOT NULL,
	seen_at   INTEGER NOT NULL,
	PRIMARY KEY (room_code, user_id),
	FOREIGN KEY (room_code) REFERENCES rooms(code) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS items (
	room_code  TEXT NOT NULL,
	id         TEXT NOT NULL,
	kind       TEXT NOT NULL,
	by_user    TEXT NOT NULL,
	x          INTEGER NOT NULL,
	y          INTEGER NOT NULL,
	r          REAL NOT NULL DEFAULT 0,
	color      TEXT NOT NULL DEFAULT '',
	text       TEXT NOT NULL DEFAULT '',
	emoji      TEXT NOT NULL DEFAULT '',
	tasks_json TEXT NOT NULL DEFAULT '[]',
	PRIMARY KEY (room_code, id),
	FOREIGN KEY (room_code) REFERENCES rooms(code) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS strokes (
	room_code   TEXT NOT NULL,
	id          TEXT NOT NULL,
	by_user     TEXT NOT NULL,
	color       TEXT NOT NULL,
	width       INTEGER NOT NULL,
	highlighter INTEGER NOT NULL DEFAULT 0,
	points_json TEXT NOT NULL,
	created_at  INTEGER NOT NULL,
	PRIMARY KEY (room_code, id),
	FOREIGN KEY (room_code) REFERENCES rooms(code) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS laps (
	room_code TEXT NOT NULL,
	round     INTEGER NOT NULL,
	minutes   INTEGER NOT NULL,
	ended_at  INTEGER NOT NULL,
	PRIMARY KEY (room_code, round),
	FOREIGN KEY (room_code) REFERENCES rooms(code) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS checkins (
	room_code  TEXT NOT NULL,
	user_id    TEXT NOT NULL,
	round      INTEGER NOT NULL,
	mood       INTEGER NOT NULL,
	focus      INTEGER NOT NULL,
	tags_json  TEXT NOT NULL DEFAULT '[]',
	note       TEXT NOT NULL DEFAULT '',
	done_count INTEGER NOT NULL DEFAULT 0,
	created_at INTEGER NOT NULL,
	PRIMARY KEY (room_code, user_id, round),
	FOREIGN KEY (room_code) REFERENCES rooms(code) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS blocked_users (
	room_code  TEXT NOT NULL,
	user_id    TEXT NOT NULL,
	name       TEXT NOT NULL,
	blocked_at INTEGER NOT NULL,
	PRIMARY KEY (room_code, user_id),
	FOREIGN KEY (room_code) REFERENCES rooms(code) ON DELETE CASCADE
);
`
	_, err := s.db.Exec(schema)
	return err
}

// GetOrCreateSecret returns a persistent 32-byte HMAC secret stored in the meta table.
func (s *Store) GetOrCreateSecret() ([]byte, error) {
	var hexVal string
	err := s.db.QueryRow(`SELECT value FROM meta WHERE key = 'cookie_secret'`).Scan(&hexVal)
	if err == nil {
		if b, decErr := hex.DecodeString(hexVal); decErr == nil && len(b) >= 32 {
			return b, nil
		}
	}
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return nil, err
	}
	_, err = s.db.Exec(
		`INSERT INTO meta (key, value) VALUES ('cookie_secret', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
		hex.EncodeToString(b),
	)
	if err != nil {
		return nil, err
	}
	return b, nil
}

func CanonicalCode(raw string) string {
	var b strings.Builder
	for _, r := range strings.ToUpper(raw) {
		if (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
			if b.Len() >= 16 {
				break
			}
		}
	}
	return b.String()
}

func randomCode(length int) (string, error) {
	out := make([]byte, length)
	max := big.NewInt(int64(len(codeAlphabet)))
	for i := 0; i < length; i++ {
		n, err := rand.Int(rand.Reader, max)
		if err != nil {
			return "", err
		}
		out[i] = codeAlphabet[n.Int64()]
	}
	return string(out), nil
}

func (s *Store) CreateRoom(ownerID, title string) (model.Room, error) {
	var count int
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM rooms`).Scan(&count)
	length := int(math.Max(6, math.Ceil(math.Log(float64(max(1, count+1))*1e5)/math.Log(float64(len(codeAlphabet))))))

	now := time.Now().UnixMilli()
	title = strings.TrimSpace(title)
	if len([]rune(title)) > 40 {
		title = string([]rune(title)[:40])
	}

	var code string
	for attempt := 0; attempt < 9; attempt++ {
		c, err := randomCode(length)
		if err != nil {
			return model.Room{}, err
		}
		var exists int
		err = s.db.QueryRow(`SELECT 1 FROM rooms WHERE code = ?`, c).Scan(&exists)
		if errors.Is(err, sql.ErrNoRows) {
			code = c
			break
		}
		if attempt%3 == 2 {
			length++
		}
	}
	if code == "" {
		return model.Room{}, errors.New("could not allocate room code")
	}

	room := model.Room{
		Code:      code,
		Title:     title,
		Owner:     ownerID,
		Ended:     false,
		CreatedAt: now,
		UpdatedAt: now,
		Set:       model.Permissions{Timer: "all", Wrap: "all", Draw: "all"},
		Timer: model.TimerState{
			Status: "idle",
			Base:   1500000,
			Dur:    1500000,
			Left:   1500000,
			EndsAt: 0,
			Round:  1,
		},
	}

	_, err := s.db.Exec(`
		INSERT INTO rooms (
			code, title, owner_id, ended, ended_at, created_at, updated_at,
			perm_timer, perm_wrap, perm_draw,
			timer_status, timer_base, timer_dur, timer_left, timer_ends, timer_round
		) VALUES (?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		room.Code, room.Title, room.Owner, room.CreatedAt, room.UpdatedAt,
		room.Set.Timer, room.Set.Wrap, room.Set.Draw,
		room.Timer.Status, room.Timer.Base, room.Timer.Dur, room.Timer.Left, room.Timer.EndsAt, room.Timer.Round,
	)
	if err != nil {
		return model.Room{}, err
	}
	return room, nil
}

func (s *Store) GetRoom(code string) (model.Room, error) {
	var r model.Room
	var ended int
	err := s.db.QueryRow(`
		SELECT code, title, owner_id, ended, ended_at, created_at, updated_at,
			perm_timer, perm_wrap, perm_draw,
			timer_status, timer_base, timer_dur, timer_left, timer_ends, timer_round
		FROM rooms WHERE code = ?`, code).Scan(
		&r.Code, &r.Title, &r.Owner, &ended, &r.EndedAt, &r.CreatedAt, &r.UpdatedAt,
		&r.Set.Timer, &r.Set.Wrap, &r.Set.Draw,
		&r.Timer.Status, &r.Timer.Base, &r.Timer.Dur, &r.Timer.Left, &r.Timer.EndsAt, &r.Timer.Round,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return model.Room{}, ErrNotFound
	}
	if err != nil {
		return model.Room{}, err
	}
	r.Ended = ended != 0
	return r, nil
}

func (s *Store) UpdateRoom(r model.Room) error {
	ended := 0
	if r.Ended {
		ended = 1
	}
	_, err := s.db.Exec(`
		UPDATE rooms SET
			title = ?, owner_id = ?, ended = ?, ended_at = ?, updated_at = ?,
			perm_timer = ?, perm_wrap = ?, perm_draw = ?,
			timer_status = ?, timer_base = ?, timer_dur = ?, timer_left = ?, timer_ends = ?, timer_round = ?
		WHERE code = ?`,
		r.Title, r.Owner, ended, r.EndedAt, time.Now().UnixMilli(),
		r.Set.Timer, r.Set.Wrap, r.Set.Draw,
		r.Timer.Status, r.Timer.Base, r.Timer.Dur, r.Timer.Left, r.Timer.EndsAt, r.Timer.Round,
		r.Code,
	)
	return err
}

func (s *Store) IsBlocked(code, userID string) (bool, error) {
	var x int
	err := s.db.QueryRow(`SELECT 1 FROM blocked_users WHERE room_code = ? AND user_id = ?`, code, userID).Scan(&x)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	return err == nil, err
}

func (s *Store) BlockUser(code, userID, name string) error {
	now := time.Now().UnixMilli()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.Exec(`
		INSERT INTO blocked_users (room_code, user_id, name, blocked_at)
		VALUES (?, ?, ?, ?)
		ON CONFLICT(room_code, user_id) DO UPDATE SET name = excluded.name, blocked_at = excluded.blocked_at`,
		code, userID, name, now,
	); err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE FROM participants WHERE room_code = ? AND user_id = ?`, code, userID); err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE FROM items WHERE room_code = ? AND id = ?`, code, "card-"+userID); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Store) UnblockUser(code, userID string) error {
	_, err := s.db.Exec(`DELETE FROM blocked_users WHERE room_code = ? AND user_id = ?`, code, userID)
	return err
}

// UpsertParticipant joins or updates a user in a room and ensures their personal card exists.
func (s *Store) UpsertParticipant(code, userID, name, color string) (model.Participant, model.Item, error) {
	now := time.Now().UnixMilli()
	color = model.SanitizeColor(color)
	name = strings.TrimSpace(name)
	if len([]rune(name)) > 24 {
		name = string([]rune(name)[:24])
	}
	if name == "" {
		name = "Someone"
	}

	tx, err := s.db.Begin()
	if err != nil {
		return model.Participant{}, model.Item{}, err
	}
	defer func() { _ = tx.Rollback() }()

	var joinedAt int64
	err = tx.QueryRow(`SELECT joined_at FROM participants WHERE room_code = ? AND user_id = ?`, code, userID).Scan(&joinedAt)
	if errors.Is(err, sql.ErrNoRows) {
		joinedAt = now
	} else if err != nil {
		return model.Participant{}, model.Item{}, err
	}

	_, err = tx.Exec(`
		INSERT INTO participants (room_code, user_id, name, color, joined_at, seen_at)
		VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT(room_code, user_id) DO UPDATE SET
			name = excluded.name,
			color = excluded.color,
			seen_at = excluded.seen_at`,
		code, userID, name, color, joinedAt, now,
	)
	if err != nil {
		return model.Participant{}, model.Item{}, err
	}

	p := model.Participant{
		ID:       userID,
		Name:     name,
		Color:    color,
		JoinedAt: joinedAt,
		SeenAt:   now,
	}

	cardID := "card-" + userID
	var card model.Item
	var tasksJSON string
	err = tx.QueryRow(`
		SELECT id, kind, by_user, x, y, r, color, text, emoji, tasks_json
		FROM items WHERE room_code = ? AND id = ?`, code, cardID,
	).Scan(&card.ID, &card.Kind, &card.By, &card.X, &card.Y, &card.R, &card.Color, &card.Text, &card.Emoji, &tasksJSON)

	if errors.Is(err, sql.ErrNoRows) {
		var count int
		_ = tx.QueryRow(`SELECT COUNT(*) FROM participants WHERE room_code = ?`, code).Scan(&count)
		n := max(0, count-1)
		card = model.Item{
			ID:    cardID,
			Kind:  "card",
			By:    userID,
			X:     120 + (n%5)*360,
			Y:     90 + (n/5)*470,
			R:     0,
			Tasks: []model.Task{},
		}
		_, err = tx.Exec(`
			INSERT INTO items (room_code, id, kind, by_user, x, y, r, color, text, emoji, tasks_json)
			VALUES (?, ?, 'card', ?, ?, ?, 0, '', '', '', '[]')`,
			code, card.ID, card.By, card.X, card.Y,
		)
		if err != nil {
			return model.Participant{}, model.Item{}, err
		}
	} else if err != nil {
		return model.Participant{}, model.Item{}, err
	} else {
		_ = json.Unmarshal([]byte(tasksJSON), &card.Tasks)
	}

	_, _ = tx.Exec(`UPDATE rooms SET updated_at = ? WHERE code = ?`, now, code)

	if err := tx.Commit(); err != nil {
		return model.Participant{}, model.Item{}, err
	}
	return p, card, nil
}

func (s *Store) UpsertItem(code string, it model.Item) error {
	tasksJSON, err := json.Marshal(it.Tasks)
	if err != nil {
		return err
	}
	_, err = s.db.Exec(`
		INSERT INTO items (room_code, id, kind, by_user, x, y, r, color, text, emoji, tasks_json)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(room_code, id) DO UPDATE SET
			x = excluded.x,
			y = excluded.y,
			r = excluded.r,
			color = excluded.color,
			text = excluded.text,
			emoji = excluded.emoji,
			tasks_json = excluded.tasks_json`,
		code, it.ID, it.Kind, it.By, it.X, it.Y, it.R, it.Color, it.Text, it.Emoji, string(tasksJSON),
	)
	return err
}

func (s *Store) DeleteItem(code, id string) error {
	_, err := s.db.Exec(`DELETE FROM items WHERE room_code = ? AND id = ?`, code, id)
	return err
}

func (s *Store) AddStroke(code string, st model.Stroke) error {
	ptsJSON, err := json.Marshal(st.Points)
	if err != nil {
		return err
	}
	hl := 0
	if st.Highlighter {
		hl = 1
	}
	_, err = s.db.Exec(`
		INSERT INTO strokes (room_code, id, by_user, color, width, highlighter, points_json, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(room_code, id) DO NOTHING`,
		code, st.ID, st.By, st.Color, st.Width, hl, string(ptsJSON), st.At,
	)
	return err
}

func (s *Store) DeleteStroke(code, id string) error {
	_, err := s.db.Exec(`DELETE FROM strokes WHERE room_code = ? AND id = ?`, code, id)
	return err
}

func (s *Store) ClearStrokes(code string) error {
	_, err := s.db.Exec(`DELETE FROM strokes WHERE room_code = ?`, code)
	return err
}

func (s *Store) SaveLap(code string, lap model.Lap) error {
	_, err := s.db.Exec(`
		INSERT INTO laps (room_code, round, minutes, ended_at)
		VALUES (?, ?, ?, ?)
		ON CONFLICT(room_code, round) DO UPDATE SET
			minutes = excluded.minutes,
			ended_at = excluded.ended_at`,
		code, lap.Round, lap.Minutes, lap.At,
	)
	return err
}

func (s *Store) SaveCheckin(code string, ci model.Checkin) error {
	tagsJSON, err := json.Marshal(ci.Tags)
	if err != nil {
		return err
	}
	_, err = s.db.Exec(`
		INSERT INTO checkins (room_code, user_id, round, mood, focus, tags_json, note, done_count, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(room_code, user_id, round) DO UPDATE SET
			mood = excluded.mood,
			focus = excluded.focus,
			tags_json = excluded.tags_json,
			note = excluded.note,
			done_count = excluded.done_count,
			created_at = excluded.created_at`,
		code, ci.By, ci.Round, ci.Mood, ci.Focus, string(tagsJSON), ci.Note, ci.DoneCount, ci.At,
	)
	return err
}

func (s *Store) LoadSnapshot(code string) (model.RoomSnapshot, error) {
	room, err := s.GetRoom(code)
	if err != nil {
		return model.RoomSnapshot{}, err
	}

	snap := model.RoomSnapshot{
		Room:      room,
		People:    map[string]model.Participant{},
		Items:     map[string]model.Item{},
		Ink:       map[string]model.Stroke{},
		Laps:      map[string]model.Lap{},
		Checkins:  map[string]model.Checkin{},
		Blocked:   []model.BlockedUser{},
		OnlineIDs: []string{},
		ServerNow: time.Now().UnixMilli(),
	}

	// Participants
	rows, err := s.db.Query(`SELECT user_id, name, color, joined_at, seen_at FROM participants WHERE room_code = ?`, code)
	if err != nil {
		return snap, err
	}
	for rows.Next() {
		var p model.Participant
		if err := rows.Scan(&p.ID, &p.Name, &p.Color, &p.JoinedAt, &p.SeenAt); err == nil {
			snap.People[p.ID] = p
		}
	}
	_ = rows.Close()

	// Items
	rows, err = s.db.Query(`SELECT id, kind, by_user, x, y, r, color, text, emoji, tasks_json FROM items WHERE room_code = ?`, code)
	if err != nil {
		return snap, err
	}
	for rows.Next() {
		var it model.Item
		var tasksJSON string
		if err := rows.Scan(&it.ID, &it.Kind, &it.By, &it.X, &it.Y, &it.R, &it.Color, &it.Text, &it.Emoji, &tasksJSON); err == nil {
			_ = json.Unmarshal([]byte(tasksJSON), &it.Tasks)
			snap.Items[it.ID] = it
		}
	}
	_ = rows.Close()

	// Strokes
	rows, err = s.db.Query(`SELECT id, by_user, color, width, highlighter, points_json, created_at FROM strokes WHERE room_code = ?`, code)
	if err != nil {
		return snap, err
	}
	for rows.Next() {
		var st model.Stroke
		var hl int
		var ptsJSON string
		if err := rows.Scan(&st.ID, &st.By, &st.Color, &st.Width, &hl, &ptsJSON, &st.At); err == nil {
			st.Highlighter = hl != 0
			_ = json.Unmarshal([]byte(ptsJSON), &st.Points)
			snap.Ink[st.ID] = st
		}
	}
	_ = rows.Close()

	// Laps
	rows, err = s.db.Query(`SELECT round, minutes, ended_at FROM laps WHERE room_code = ?`, code)
	if err != nil {
		return snap, err
	}
	for rows.Next() {
		var l model.Lap
		if err := rows.Scan(&l.Round, &l.Minutes, &l.At); err == nil {
			snap.Laps[fmt.Sprintf("r%d", l.Round)] = l
		}
	}
	_ = rows.Close()

	// Checkins
	rows, err = s.db.Query(`SELECT user_id, round, mood, focus, tags_json, note, done_count, created_at FROM checkins WHERE room_code = ?`, code)
	if err != nil {
		return snap, err
	}
	for rows.Next() {
		var ci model.Checkin
		var tagsJSON string
		if err := rows.Scan(&ci.By, &ci.Round, &ci.Mood, &ci.Focus, &tagsJSON, &ci.Note, &ci.DoneCount, &ci.At); err == nil {
			ci.ID = fmt.Sprintf("%s_r%d", ci.By, ci.Round)
			_ = json.Unmarshal([]byte(tagsJSON), &ci.Tags)
			snap.Checkins[ci.ID] = ci
		}
	}
	_ = rows.Close()

	// Blocked users
	rows, err = s.db.Query(`SELECT user_id, name FROM blocked_users WHERE room_code = ? ORDER BY blocked_at ASC`, code)
	if err != nil {
		return snap, err
	}
	for rows.Next() {
		var b model.BlockedUser
		if err := rows.Scan(&b.ID, &b.Name); err == nil {
			snap.Blocked = append(snap.Blocked, b)
		}
	}
	_ = rows.Close()

	return snap, nil
}

// CleanupExpiredRooms deletes rooms that haven't been updated for olderThan.
func (s *Store) CleanupExpiredRooms(olderThan time.Duration) (int64, error) {
	cutoff := time.Now().Add(-olderThan).UnixMilli()
	res, err := s.db.Exec(`DELETE FROM rooms WHERE updated_at < ?`, cutoff)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}
