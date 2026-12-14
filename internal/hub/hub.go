package hub

import (
	"context"
	"encoding/json"
	"log/slog"
	"sync"

	"studyboard/internal/db"
	"studyboard/internal/model"
)

type Envelope struct {
	Type    string          `json:"type"`
	Payload json.RawMessage `json:"payload,omitempty"`
}

type Cursor struct {
	ConnID string `json:"connId"`
	UID    string `json:"uid"`
	Name   string `json:"name"`
	Color  string `json:"color"`
	X      int    `json:"x"`
	Y      int    `json:"y"`
}

type Manager struct {
	store  *db.Store
	logger *slog.Logger

	mu    sync.Mutex
	rooms map[string]*Room
}

func NewManager(store *db.Store, logger *slog.Logger) *Manager {
	return &Manager{
		store:  store,
		logger: logger,
		rooms:  make(map[string]*Room),
	}
}

func (m *Manager) GetOrLoad(code string) (*Room, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	if r, ok := m.rooms[code]; ok {
		return r, nil
	}

	snap, err := m.store.LoadSnapshot(code)
	if err != nil {
		return nil, err
	}

	r := newRoom(m, snap)
	m.rooms[code] = r
	go r.run()
	return r, nil
}

// NotifyJoin pushes a newly joined participant & card into an active room hub if loaded.
func (m *Manager) NotifyJoin(code string, p model.Participant, card model.Item) {
	m.mu.Lock()
	r, ok := m.rooms[code]
	m.mu.Unlock()
	if !ok {
		return
	}
	r.do(func() {
		r.snap.People[p.ID] = p
		r.snap.Items[card.ID] = card
		r.broadcast("participant:joined", map[string]any{
			"person": p,
			"card":   card,
		}, "")
	})
}

func (m *Manager) evict(code string, r *Room) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if cur, ok := m.rooms[code]; ok && cur == r {
		delete(m.rooms, code)
	}
}

func (m *Manager) Shutdown(ctx context.Context) {
	m.mu.Lock()
	rooms := make([]*Room, 0, len(m.rooms))
	for _, r := range m.rooms {
		rooms = append(rooms, r)
	}
	m.rooms = make(map[string]*Room)
	m.mu.Unlock()

	for _, r := range rooms {
		r.stopRoom()
	}
}
