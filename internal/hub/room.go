package hub

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"sync"
	"time"

	"github.com/coder/websocket"

	"studyboard/internal/model"
)

const (
	boardW = 2400
	boardH = 1600
)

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

	clients map[string]*Client
	cursors map[string]Cursor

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

func newConnID() string {
	b := make([]byte, 6)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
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

func (r *Room) run() {
	for {
		select {
		case c := <-r.register:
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
			}

		case msg := <-r.incoming:
			r.handleMessage(msg.client, msg.env)

		case fn := <-r.actions:
			fn()

		case <-r.stopCh:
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
		// Slow client: drop ephemeral update rather than blocking the room loop.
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
	}
}

// ServeClient attaches a WebSocket connection to this room until disconnect or context cancellation.
func (r *Room) ServeClient(ctx context.Context, uid string, conn *websocket.Conn) {
	conn.SetReadLimit(1 << 20) // 1 MB max message size

	c := &Client{
		id:   newConnID(),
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
