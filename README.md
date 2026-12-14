# Studyboard

A calm, self-hostable collaborative study room with a shared whiteboard, server-authoritative lap timer, check-ins, and session recaps.

Built as a **single Go binary** (Go HTTP + WebSockets + pure-Go SQLite) with the React + TypeScript + Tailwind frontend embedded directly via `//go:embed`.

## Quick Start (Local)

```sh
# Install frontend deps once
npm --prefix client install

# Build & run the single binary on http://localhost:3000
make run
```

For hot-reload development:
```sh
make dev-server   # terminal 1: Go server on :3000
make dev-client   # terminal 2: Vite dev server on :5173 (proxies /api and /ws)
```

## Self-Hosting with Docker

```sh
docker compose up -d --build
```

Put Caddy (see `Caddyfile.example`), Nginx, or a Cloudflare Tunnel in front of port `3000` for HTTPS, and set `SECURE_COOKIES=true`.

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | HTTP listen port |
| `ADDR` | `:<PORT>` | Explicit listen address (overrides `PORT`) |
| `DB_PATH` | `studyboard.db` | SQLite database file path |
| `STUDYBOARD_SECRET` | *(auto-generated in DB)* | Hex or string secret for signing guest session cookies |
| `SECURE_COOKIES` | `false` | Set to `true` when serving over HTTPS |
| `ROOM_TTL_HOURS` | `0` | Auto-delete rooms inactive for N hours (`0` disables cleanup) |
