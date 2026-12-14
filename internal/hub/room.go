package hub

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"

	"studyboard/internal/model"
)

const (
	boardW = 2400
	boardH = 1600
)

var validStickers = []string{
	"⭐", "💖", "🔥", "✅", "🎉", "📚", "☕", "🍅",
	"🌈", "💡", "🐱", "🍀", "🧠", "🏆", "🍓", "✏️",
}

var validTags = []string{
	"🔥 In the zone",
	"🧠 Learned a lot",
	"✅ Got stuff done",
	"📱 Distracted",
	"😴 Sleepy",
	"🤝 Helped a pal",
	"☕ Need a break",
}

type Client struct {
	id   string
	uid  string
	room *Room
	conn *websocket.Conn
	send chan []byte
}

type clientMsg struct {
	client *Client
	env    Envelope
}

type Room struct {
	mgr  *Manager
	snap model.RoomSnapshot

	clients   map[string]*Client
	cursors   map[string]Cursor
	lapTimer  *time.Timer
	idleTimer *time.Timer

	register   chan *Client
	unregister chan *Client
	incoming   chan clientMsg
	actions    chan func()
	stopCh     chan struct{}
	stopOnce   sync.Once
}

func newRoom(mgr *Manager, snap model.RoomSnapshot) *Room {
	return &Room{
		mgr:        mgr,
		snap:       snap,
		clients:    make(map[string]*Client),
		cursors:    make(map[string]Cursor),
		register:   make(chan *Client, 16),
		unregister: make(chan *Client, 16),
		incoming:   make(chan clientMsg, 128),
		actions:    make(chan func(), 64),
		stopCh:     make(chan struct{}),
	}
}

func newID(prefix string) string {
	b := make([]byte, 6)
	_, _ = rand.Read(b)
	if prefix == "" {
		return hex.EncodeToString(b)
	}
	return prefix + "_" + hex.EncodeToString(b)
}

func (r *Room) do(fn func()) {
	select {
	case r.actions <- fn:
	case <-r.stopCh:
	}
}

func (r *Room) stopRoom() {
	r.stopOnce.Do(func() {
		close(r.stopCh)
	})
}

func (r *Room) isHost(uid string) bool {
	return r.snap.Room.Owner == uid
}

func (r *Room) can(uid, perm string) bool {
	if r.isHost(uid) {
		return true
	}
	switch perm {
	case "timer":
		return r.snap.Room.Set.Timer != "host"
	case "wrap":
		return r.snap.Room.Set.Wrap != "host"
	case "draw":
		return r.snap.Room.Set.Draw != "host"
	default:
		return false
	}
}

func (r *Room) run() {
	// Restore running timer if room was reloaded mid-lap.
	if r.snap.Room.Timer.Status == "running" {
		rem := r.snap.Room.Timer.EndsAt - time.Now().UnixMilli()
		if rem <= 0 {
			r.finishCurrentLap()
		} else {
			r.scheduleTimer(time.Duration(rem) * time.Millisecond)
		}
	}

	for {
		select {
		case c := <-r.register:
			r.cancelIdleTimer()
			r.clients[c.id] = c
			r.snap.OnlineIDs = r.onlineIDs()
			r.snap.ServerNow = time.Now().UnixMilli()
			r.sendTo(c, "room:snapshot", map[string]any{
				"snapshot": r.snap,
				"cursors":  r.cursorList(c.id),
			})
			r.broadcast("presence:update", map[string]any{
				"onlineIds": r.snap.OnlineIDs,
			}, "")

		case c := <-r.unregister:
			if _, ok := r.clients[c.id]; ok {
				delete(r.clients, c.id)
				close(c.send)
				if _, hadCur := r.cursors[c.id]; hadCur {
					delete(r.cursors, c.id)
					r.broadcast("cursor:leave", map[string]string{"connId": c.id}, c.id)
				}
				r.snap.OnlineIDs = r.onlineIDs()
				r.broadcast("presence:update", map[string]any{
					"onlineIds": r.snap.OnlineIDs,
				}, "")
				r.maybeScheduleIdleEvict()
			}

		case msg := <-r.incoming:
			r.handleMessage(msg.client, msg.env)

		case fn := <-r.actions:
			fn()

		case <-r.stopCh:
			r.cancelTimer()
			r.cancelIdleTimer()
			for id, c := range r.clients {
				delete(r.clients, id)
				close(c.send)
				_ = c.conn.Close(websocket.StatusGoingAway, "server shutting down")
			}
			return
		}
	}
}

func (r *Room) onlineIDs() []string {
	seen := make(map[string]bool, len(r.clients))
	out := make([]string, 0, len(r.clients))
	for _, c := range r.clients {
		if !seen[c.uid] {
			seen[c.uid] = true
			out = append(out, c.uid)
		}
	}
	return out
}

func (r *Room) cursorList(excludeConnID string) []Cursor {
	out := make([]Cursor, 0, len(r.cursors))
	for id, cur := range r.cursors {
		if id == excludeConnID {
			continue
		}
		out = append(out, cur)
	}
	return out
}

func encodeMsg(msgType string, payload any) ([]byte, error) {
	var raw json.RawMessage
	if payload != nil {
		b, err := json.Marshal(payload)
		if err != nil {
			return nil, err
		}
		raw = b
	}
	return json.Marshal(Envelope{Type: msgType, Payload: raw})
}

func (r *Room) sendTo(c *Client, msgType string, payload any) {
	data, err := encodeMsg(msgType, payload)
	if err != nil {
		return
	}
	select {
	case c.send <- data:
	default:
	}
}

func (r *Room) broadcast(msgType string, payload any, excludeConnID string) {
	data, err := encodeMsg(msgType, payload)
	if err != nil {
		return
	}
	for id, c := range r.clients {
		if id == excludeConnID {
			continue
		}
		select {
		case c.send <- data:
		default:
		}
	}
}

func (r *Room) handleMessage(c *Client, env Envelope) {
	switch env.Type {
	case "cursor":
		var p struct {
			X     int  `json:"x"`
			Y     int  `json:"y"`
			Clear bool `json:"clear"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil {
			return
		}
		if p.Clear {
			if _, ok := r.cursors[c.id]; ok {
				delete(r.cursors, c.id)
				r.broadcast("cursor:leave", map[string]string{"connId": c.id}, c.id)
			}
			return
		}
		person := r.snap.People[c.uid]
		cur := Cursor{
			ConnID: c.id,
			UID:    c.uid,
			Name:   person.Name,
			Color:  model.SanitizeColor(person.Color),
			X:      clampInt(p.X, 0, boardW),
			Y:      clampInt(p.Y, 0, boardH),
		}
		r.cursors[c.id] = cur
		r.broadcast("cursor:update", cur, c.id)

	case "ping":
		r.sendTo(c, "pong", map[string]int64{"serverNow": time.Now().UnixMilli()})

	case "card:tasks":
		var p struct {
			Tasks []model.Task `json:"tasks"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil {
			return
		}
		cardID := "card-" + c.uid
		card, ok := r.snap.Items[cardID]
		if !ok || card.Kind != "card" || card.By != c.uid {
			return
		}
		if len(p.Tasks) > 40 {
			p.Tasks = p.Tasks[:40]
		}
		cleaned := make([]model.Task, 0, len(p.Tasks))
		for _, t := range p.Tasks {
			txt := trimRunes(strings.TrimSpace(t.Text), 80)
			if txt == "" {
				continue
			}
			tid := t.ID
			if tid == "" {
				tid = newID("t")
			}
			cleaned = append(cleaned, model.Task{
				ID:   tid,
				Text: txt,
				Done: t.Done,
				DR:   max(0, t.DR),
			})
		}
		card.Tasks = cleaned
		r.snap.Items[cardID] = card
		_ = r.mgr.store.UpsertItem(r.snap.Room.Code, card)
		r.broadcast("item:upsert", card, "")

	case "item:add":
		if !r.can(c.uid, "draw") {
			return
		}
		var p struct {
			ID    string  `json:"id"`
			Kind  string  `json:"kind"`
			X     int     `json:"x"`
			Y     int     `json:"y"`
			R     float64 `json:"r"`
			Color string  `json:"c"`
			Text  string  `json:"text"`
			Emoji string  `json:"e"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil {
			return
		}
		if p.Kind != "sticky" && p.Kind != "stamp" {
			return
		}
		id := strings.TrimSpace(p.ID)
		if id == "" || strings.HasPrefix(id, "card-") {
			id = newID("it")
		}
		if _, exists := r.snap.Items[id]; exists {
			return
		}
		it := model.Item{
			ID:   id,
			Kind: p.Kind,
			By:   c.uid,
			X:    clampInt(p.X, 0, boardW-60),
			Y:    clampInt(p.Y, 0, boardH-60),
			R:    clampFloat(p.R, -6, 6),
		}
		if p.Kind == "sticky" {
			it.Color = model.SanitizeColor(p.Color)
			it.Text = trimRunes(p.Text, 280)
		} else {
			if slices.Contains(validStickers, p.Emoji) {
				it.Emoji = p.Emoji
			} else {
				it.Emoji = "⭐"
			}
		}
		r.snap.Items[it.ID] = it
		_ = r.mgr.store.UpsertItem(r.snap.Room.Code, it)
		r.broadcast("item:upsert", it, "")

	case "item:text":
		var p struct {
			ID   string `json:"id"`
			Text string `json:"text"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil {
			return
		}
		it, ok := r.snap.Items[p.ID]
		if !ok || it.Kind != "sticky" {
			return
		}
		it.Text = trimRunes(p.Text, 280)
		r.snap.Items[it.ID] = it
		_ = r.mgr.store.UpsertItem(r.snap.Room.Code, it)
		r.broadcast("item:upsert", it, c.id)

	case "item:drag":
		var p struct {
			ID   string `json:"id"`
			X    int    `json:"x"`
			Y    int    `json:"y"`
			Done bool   `json:"done"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil {
			return
		}
		it, ok := r.snap.Items[p.ID]
		if !ok || (it.Kind == "card" && it.By != c.uid) {
			return
		}
		r.broadcast("item:drag", map[string]any{
			"uid":  c.uid,
			"id":   p.ID,
			"x":    clampInt(p.X, 0, boardW-60),
			"y":    clampInt(p.Y, 0, boardH-60),
			"done": p.Done,
		}, c.id)

	case "item:move":
		var p struct {
			ID string `json:"id"`
			X  int    `json:"x"`
			Y  int    `json:"y"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil {
			return
		}
		it, ok := r.snap.Items[p.ID]
		if !ok || (it.Kind == "card" && it.By != c.uid) {
			return
		}
		it.X = clampInt(p.X, 0, boardW-60)
		it.Y = clampInt(p.Y, 0, boardH-60)
		r.snap.Items[it.ID] = it
		_ = r.mgr.store.UpsertItem(r.snap.Room.Code, it)
		r.broadcast("item:upsert", it, "")

	case "item:delete":
		var p struct {
			ID string `json:"id"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil {
			return
		}
		it, ok := r.snap.Items[p.ID]
		if !ok || it.Kind == "card" {
			return
		}
		if !r.isHost(c.uid) && it.By != c.uid {
			return
		}
		delete(r.snap.Items, it.ID)
		_ = r.mgr.store.DeleteItem(r.snap.Room.Code, it.ID)
		r.broadcast("item:delete", map[string]string{"id": it.ID}, "")

	case "ink:add":
		if !r.can(c.uid, "draw") {
			return
		}
		var p struct {
			ID          string `json:"id"`
			Color       string `json:"c"`
			Width       int    `json:"w"`
			Highlighter bool   `json:"hl"`
			Points      []int  `json:"pts"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil || len(p.Points) < 2 {
			return
		}
		if len(p.Points) > 2400 {
			p.Points = p.Points[:2400]
		}
		id := strings.TrimSpace(p.ID)
		if id == "" {
			id = newID("s")
		}
		col := p.Color
		if col != "ink" {
			col = model.SanitizeColor(col)
		}
		st := model.Stroke{
			ID:          id,
			By:          c.uid,
			Color:       col,
			Width:       clampInt(p.Width, 1, 30),
			Highlighter: p.Highlighter,
			Points:      p.Points,
			At:          time.Now().UnixMilli(),
		}
		r.snap.Ink[st.ID] = st
		_ = r.mgr.store.AddStroke(r.snap.Room.Code, st)
		r.broadcast("ink:add", st, "")

	case "ink:delete":
		var p struct {
			ID string `json:"id"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil {
			return
		}
		st, ok := r.snap.Ink[p.ID]
		if !ok {
			return
		}
		if !r.isHost(c.uid) && st.By != c.uid {
			return
		}
		delete(r.snap.Ink, st.ID)
		_ = r.mgr.store.DeleteStroke(r.snap.Room.Code, st.ID)
		r.broadcast("ink:delete", map[string]string{"id": st.ID}, "")

	case "timer:action":
		r.handleTimerAction(c, env.Payload)

	case "checkin:save":
		r.handleCheckinSave(c, env.Payload)

	case "room:settings":
		r.handleRoomSettings(c, env.Payload)

	case "room:kick":
		r.handleRoomKick(c, env.Payload)

	case "room:unblock":
		r.handleRoomUnblock(c, env.Payload)

	case "ink:clear":
		if !r.isHost(c.uid) {
			return
		}
		r.snap.Ink = map[string]model.Stroke{}
		_ = r.mgr.store.ClearStrokes(r.snap.Room.Code)
		r.broadcast("ink:clear", nil, "")

	case "room:wrap":
		if !r.can(c.uid, "wrap") {
			return
		}
		now := time.Now().UnixMilli()
		if r.snap.Room.Timer.Status == "running" {
			r.cancelTimer()
			r.snap.Room.Timer.Status = "paused"
			r.snap.Room.Timer.Left = max(int64(0), r.snap.Room.Timer.EndsAt-now)
			r.snap.Room.Timer.EndsAt = 0
		}
		r.snap.Room.Ended = true
		r.snap.Room.EndedAt = now
		_ = r.mgr.store.UpdateRoom(r.snap.Room)
		r.broadcast("room:update", map[string]any{
			"room":      r.snap.Room,
			"blocked":   r.snap.Blocked,
			"serverNow": now,
		}, "")

	case "room:reopen":
		if !r.can(c.uid, "wrap") {
			return
		}
		r.snap.Room.Ended = false
		_ = r.mgr.store.UpdateRoom(r.snap.Room)
		r.broadcast("room:update", map[string]any{
			"room":      r.snap.Room,
			"blocked":   r.snap.Blocked,
			"serverNow": time.Now().UnixMilli(),
		}, "")
	}
}

func (r *Room) handleCheckinSave(c *Client, raw json.RawMessage) {
	var p struct {
		Round int      `json:"round"`
		Mood  int      `json:"mood"`
		Focus int      `json:"focus"`
		Tags  []string `json:"tags"`
		Note  string   `json:"note"`
		Done  int      `json:"done"`
	}
	if err := json.Unmarshal(raw, &p); err != nil {
		return
	}
	if p.Round < 1 || p.Mood < 1 || p.Mood > 5 {
		return
	}
	tags := make([]string, 0, len(p.Tags))
	for _, t := range p.Tags {
		if slices.Contains(validTags, t) && !slices.Contains(tags, t) {
			tags = append(tags, t)
		}
	}
	ci := model.Checkin{
		ID:        fmt.Sprintf("%s_r%d", c.uid, p.Round),
		By:        c.uid,
		Round:     p.Round,
		Mood:      clampInt(p.Mood, 1, 5),
		Focus:     clampInt(p.Focus, 1, 5),
		Tags:      tags,
		Note:      trimRunes(strings.TrimSpace(p.Note), 120),
		DoneCount: max(0, p.Done),
		At:        time.Now().UnixMilli(),
	}
	r.snap.Checkins[ci.ID] = ci
	_ = r.mgr.store.SaveCheckin(r.snap.Room.Code, ci)
	r.broadcast("checkin:upsert", ci, "")
}

func (r *Room) handleRoomSettings(c *Client, raw json.RawMessage) {
	if !r.isHost(c.uid) {
		return
	}
	var p struct {
		Title *string `json:"title"`
		Owner *string `json:"owner"`
		Set   *struct {
			Timer *string `json:"timer"`
			Wrap  *string `json:"wrap"`
			Draw  *string `json:"draw"`
		} `json:"set"`
	}
	if err := json.Unmarshal(raw, &p); err != nil {
		return
	}
	if p.Title != nil {
		r.snap.Room.Title = trimRunes(strings.TrimSpace(*p.Title), 40)
	}
	if p.Owner != nil {
		if _, ok := r.snap.People[*p.Owner]; ok {
			r.snap.Room.Owner = *p.Owner
		}
	}
	if p.Set != nil {
		if p.Set.Timer != nil {
			r.snap.Room.Set.Timer = sanitizePerm(*p.Set.Timer)
		}
		if p.Set.Wrap != nil {
			r.snap.Room.Set.Wrap = sanitizePerm(*p.Set.Wrap)
		}
		if p.Set.Draw != nil {
			r.snap.Room.Set.Draw = sanitizePerm(*p.Set.Draw)
		}
	}
	_ = r.mgr.store.UpdateRoom(r.snap.Room)
	r.broadcast("room:update", map[string]any{
		"room":      r.snap.Room,
		"blocked":   r.snap.Blocked,
		"serverNow": time.Now().UnixMilli(),
	}, "")
}

func (r *Room) handleRoomKick(c *Client, raw json.RawMessage) {
	if !r.isHost(c.uid) {
		return
	}
	var p struct {
		UserID string `json:"userId"`
	}
	if err := json.Unmarshal(raw, &p); err != nil || p.UserID == "" || p.UserID == c.uid {
		return
	}
	name := "Someone"
	if person, ok := r.snap.People[p.UserID]; ok {
		name = person.Name
	}
	_ = r.mgr.store.BlockUser(r.snap.Room.Code, p.UserID, name)
	delete(r.snap.People, p.UserID)
	delete(r.snap.Items, "card-"+p.UserID)

	filtered := make([]model.BlockedUser, 0, len(r.snap.Blocked)+1)
	for _, b := range r.snap.Blocked {
		if b.ID != p.UserID {
			filtered = append(filtered, b)
		}
	}
	filtered = append(filtered, model.BlockedUser{ID: p.UserID, Name: name})
	r.snap.Blocked = filtered

	// Disconnect active sockets belonging to the kicked user.
	for _, cl := range r.clients {
		if cl.uid == p.UserID {
			r.sendTo(cl, "room:kicked", map[string]string{
				"reason": "The host removed you from this room.",
			})
			go func(conn *websocket.Conn) {
				time.Sleep(50 * time.Millisecond)
				_ = conn.Close(websocket.StatusPolicyViolation, "removed by host")
			}(cl.conn)
		}
	}

	r.broadcast("participant:removed", map[string]string{
		"userId": p.UserID,
		"cardId": "card-" + p.UserID,
	}, "")
	r.broadcast("room:update", map[string]any{
		"room":      r.snap.Room,
		"blocked":   r.snap.Blocked,
		"serverNow": time.Now().UnixMilli(),
	}, "")
}

func (r *Room) handleRoomUnblock(c *Client, raw json.RawMessage) {
	if !r.isHost(c.uid) {
		return
	}
	var p struct {
		UserID string `json:"userId"`
	}
	if err := json.Unmarshal(raw, &p); err != nil || p.UserID == "" {
		return
	}
	_ = r.mgr.store.UnblockUser(r.snap.Room.Code, p.UserID)
	filtered := make([]model.BlockedUser, 0, len(r.snap.Blocked))
	for _, b := range r.snap.Blocked {
		if b.ID != p.UserID {
			filtered = append(filtered, b)
		}
	}
	r.snap.Blocked = filtered
	r.broadcast("room:update", map[string]any{
		"room":      r.snap.Room,
		"blocked":   r.snap.Blocked,
		"serverNow": time.Now().UnixMilli(),
	}, "")
}

func sanitizePerm(v string) string {
	if v == "host" {
		return "host"
	}
	return "all"
}

func (r *Room) cancelTimer() {
	if r.lapTimer != nil {
		r.lapTimer.Stop()
		r.lapTimer = nil
	}
}

func (r *Room) cancelIdleTimer() {
	if r.idleTimer != nil {
		r.idleTimer.Stop()
		r.idleTimer = nil
	}
}

func (r *Room) maybeScheduleIdleEvict() {
	if len(r.clients) > 0 || r.snap.Room.Timer.Status == "running" {
		r.cancelIdleTimer()
		return
	}
	if r.idleTimer != nil {
		return
	}
	r.idleTimer = time.AfterFunc(2*time.Minute, func() {
		r.do(func() {
			if len(r.clients) == 0 && r.snap.Room.Timer.Status != "running" {
				r.mgr.evict(r.snap.Room.Code, r)
				r.stopRoom()
			}
		})
	})
}

func (r *Room) scheduleTimer(d time.Duration) {
	r.cancelTimer()
	if d < 0 {
		d = 0
	}
	r.lapTimer = time.AfterFunc(d, func() {
		r.do(r.finishCurrentLap)
	})
}

func (r *Room) finishCurrentLap() {
	t := &r.snap.Room.Timer
	if t.Status != "running" {
		return
	}
	r.cancelTimer()
	now := time.Now().UnixMilli()
	t.Status = "done"
	t.Left = 0
	t.EndsAt = 0

	mins := max(1, int(math.Round(float64(t.Dur)/60000.0)))
	lap := model.Lap{
		Round:   max(1, t.Round),
		Minutes: mins,
		At:      now,
	}
	r.snap.Laps[fmt.Sprintf("r%d", lap.Round)] = lap
	_ = r.mgr.store.UpdateRoom(r.snap.Room)
	_ = r.mgr.store.SaveLap(r.snap.Room.Code, lap)

	r.broadcast("timer:ended", map[string]any{
		"timer":     r.snap.Room.Timer,
		"lap":       lap,
		"serverNow": now,
	}, "")
	r.maybeScheduleIdleEvict()
}

func (r *Room) handleTimerAction(c *Client, raw json.RawMessage) {
	if !r.can(c.uid, "timer") {
		return
	}
	var p struct {
		Action  string `json:"action"`
		Minutes int    `json:"minutes"`
	}
	if err := json.Unmarshal(raw, &p); err != nil {
		return
	}

	t := &r.snap.Room.Timer
	now := time.Now().UnixMilli()
	base := t.Base
	if base <= 0 {
		base = 1500000
		t.Base = base
	}

	switch p.Action {
	case "toggle":
		switch t.Status {
		case "idle":
			left := t.Left
			if left <= 0 {
				left = base
			}
			t.Status = "running"
			t.EndsAt = now + left
			r.scheduleTimer(time.Duration(left) * time.Millisecond)
		case "running":
			r.cancelTimer()
			t.Status = "paused"
			t.Left = max(int64(0), t.EndsAt-now)
			t.EndsAt = 0
		case "paused":
			left := max(int64(0), t.Left)
			t.Status = "running"
			t.EndsAt = now + left
			r.scheduleTimer(time.Duration(left) * time.Millisecond)
		case "done":
			t.Round = max(1, t.Round) + 1
			t.Status = "running"
			t.Dur = base
			t.Left = base
			t.EndsAt = now + base
			r.scheduleTimer(time.Duration(base) * time.Millisecond)
		}

	case "plus1":
		if t.Status == "done" {
			return
		}
		t.Dur += 60000
		if t.Status == "running" {
			t.EndsAt += 60000
			r.scheduleTimer(time.Duration(max(int64(0), t.EndsAt-now)) * time.Millisecond)
		} else {
			t.Left += 60000
		}

	case "reset":
		r.cancelTimer()
		t.Status = "idle"
		t.Dur = base
		t.Left = base
		t.EndsAt = 0

	case "finish":
		if t.Status != "running" && t.Status != "paused" {
			return
		}
		var left int64
		if t.Status == "running" {
			left = max(int64(0), t.EndsAt-now)
		} else {
			left = max(int64(0), t.Left)
		}
		t.Dur = max(int64(60000), t.Dur-left)
		t.Status = "running"
		r.finishCurrentLap()
		return

	case "setLen":
		if t.Status == "running" {
			return
		}
		mins := clampInt(p.Minutes, 1, 180)
		ms := int64(mins) * 60000
		t.Base = ms
		if t.Status != "done" {
			t.Status = "idle"
			t.Dur = ms
			t.Left = ms
			t.EndsAt = 0
		}
	default:
		return
	}

	_ = r.mgr.store.UpdateRoom(r.snap.Room)
	r.broadcast("timer:update", map[string]any{
		"timer":     r.snap.Room.Timer,
		"serverNow": now,
	}, "")
}

// ServeClient attaches a WebSocket connection to this room until disconnect or context cancellation.
func (r *Room) ServeClient(ctx context.Context, uid string, conn *websocket.Conn) {
	conn.SetReadLimit(1 << 20)

	c := &Client{
		id:   newID("c"),
		uid:  uid,
		room: r,
		conn: conn,
		send: make(chan []byte, 64),
	}

	select {
	case r.register <- c:
	case <-r.stopCh:
		_ = conn.Close(websocket.StatusGoingAway, "room closed")
		return
	case <-ctx.Done():
		return
	}

	defer func() {
		select {
		case r.unregister <- c:
		case <-r.stopCh:
		}
	}()

	writeCtx, cancelWrite := context.WithCancel(ctx)
	defer cancelWrite()

	go func() {
		defer cancelWrite()
		for {
			select {
			case msg, ok := <-c.send:
				if !ok {
					return
				}
				wctx, cancel := context.WithTimeout(writeCtx, 5*time.Second)
				err := conn.Write(wctx, websocket.MessageText, msg)
				cancel()
				if err != nil {
					return
				}
			case <-writeCtx.Done():
				return
			}
		}
	}()

	for {
		_, data, err := conn.Read(writeCtx)
		if err != nil {
			return
		}
		var env Envelope
		if err := json.Unmarshal(data, &env); err != nil || env.Type == "" {
			continue
		}
		select {
		case r.incoming <- clientMsg{client: c, env: env}:
		case <-r.stopCh:
			return
		case <-writeCtx.Done():
			return
		}
	}
}

func clampInt(v, lo, hi int) int {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

func clampFloat(v, lo, hi float64) float64 {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

func trimRunes(s string, maxLen int) string {
	r := []rune(s)
	if len(r) <= maxLen {
		return s
	}
	return string(r[:maxLen])
}
