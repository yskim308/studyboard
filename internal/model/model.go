package model

// Valid pastel color keys matching reference.html.
var ValidColors = map[string]bool{
	"pink":  true,
	"sun":   true,
	"mint":  true,
	"sky":   true,
	"grape": true,
	"tang":  true,
}

func SanitizeColor(c string) string {
	if ValidColors[c] {
		return c
	}
	return "pink"
}

type Permissions struct {
	Timer string `json:"timer"` // "all" or "host"
	Wrap  string `json:"wrap"`  // "all" or "host"
	Draw  string `json:"draw"`  // "all" or "host"
}

type TimerState struct {
	Status string `json:"status"` // "idle", "running", "paused", "done"
	Base   int64  `json:"base"`   // ms
	Dur    int64  `json:"dur"`    // ms
	Left   int64  `json:"left"`   // ms
	EndsAt int64  `json:"endsAt"` // unix ms
	Round  int    `json:"round"`
}

type Room struct {
	Code      string      `json:"code"`
	Title     string      `json:"title"`
	Owner     string      `json:"owner"`
	Ended     bool        `json:"ended"`
	EndedAt   int64       `json:"endedAt,omitempty"`
	CreatedAt int64       `json:"created"`
	UpdatedAt int64       `json:"updated"`
	Set       Permissions `json:"set"`
	Timer     TimerState  `json:"timer"`
}

type Participant struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Color    string `json:"color"`
	JoinedAt int64  `json:"joined"`
	SeenAt   int64  `json:"seen"`
}

type Task struct {
	ID   string `json:"id"`
	Text string `json:"t"`
	Done bool   `json:"done"`
	DR   int    `json:"dr"` // round when marked done
}

type Item struct {
	ID    string  `json:"id"`
	Kind  string  `json:"kind"` // "card", "sticky", "stamp"
	By    string  `json:"by"`
	X     int     `json:"x"`
	Y     int     `json:"y"`
	R     float64 `json:"r"`
	Color string  `json:"c,omitempty"`
	Text  string  `json:"text,omitempty"`
	Emoji string  `json:"e,omitempty"`
	Tasks []Task  `json:"tasks,omitempty"`
}

type Stroke struct {
	ID          string `json:"id"`
	By          string `json:"by"`
	Color       string `json:"c"`
	Width       int    `json:"w"`
	Highlighter bool   `json:"hl"`
	Points      []int  `json:"pts"`
	At          int64  `json:"at"`
}

type Lap struct {
	Round   int   `json:"round"`
	Minutes int   `json:"min"`
	At      int64 `json:"at"`
}

type Checkin struct {
	ID        string   `json:"id"`
	By        string   `json:"by"`
	Round     int      `json:"round"`
	Mood      int      `json:"mood"`
	Focus     int      `json:"focus"`
	Tags      []string `json:"tags"`
	Note      string   `json:"note"`
	DoneCount int      `json:"done"`
	At        int64    `json:"at"`
}

type BlockedUser struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type RoomSnapshot struct {
	Room      Room                   `json:"room"`
	People    map[string]Participant `json:"people"`
	Items     map[string]Item        `json:"items"`
	Ink       map[string]Stroke      `json:"ink"`
	Laps      map[string]Lap         `json:"laps"`
	Checkins  map[string]Checkin     `json:"checkins"`
	Blocked   []BlockedUser          `json:"blocked"`
	OnlineIDs []string               `json:"onlineIds"`
	ServerNow int64                  `json:"serverNow"`
}
