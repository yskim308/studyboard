package main

import (
	"context"
	"encoding/hex"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"studyboard/internal/auth"
	"studyboard/internal/db"
	"studyboard/internal/hub"
	"studyboard/internal/server"
	"studyboard/internal/webui"
)

func main() {
	logger := slog.New(slog.NewTextHandler(os.Stdout, nil))

	dbPath := os.Getenv("DB_PATH")
	if dbPath == "" {
		dbPath = "studyboard.db"
	}

	store, err := db.Open(dbPath)
	if err != nil {
		logger.Error("open database", "path", dbPath, "err", err)
		os.Exit(1)
	}
	defer func() { _ = store.Close() }()

	var secret []byte
	if envSec := os.Getenv("STUDYBOARD_SECRET"); envSec != "" {
		if b, err := hex.DecodeString(envSec); err == nil && len(b) >= 32 {
			secret = b
		} else {
			secret = []byte(envSec)
		}
	} else {
		secret, err = store.GetOrCreateSecret()
		if err != nil {
			logger.Error("load cookie secret", "err", err)
			os.Exit(1)
		}
	}

	secureCookies := os.Getenv("SECURE_COOKIES") == "true"
	authMgr := auth.New(secret, secureCookies)
	hubMgr := hub.NewManager(store, logger)

	addr := os.Getenv("ADDR")
	if addr == "" {
		port := os.Getenv("PORT")
		if port == "" {
			port = "3000"
		}
		addr = ":" + port
	}

	srv := &http.Server{
		Addr:              addr,
		Handler:           server.New(store, authMgr, hubMgr, webui.DistFS(), logger),
		ReadHeaderTimeout: 10 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if ttlHours, err := strconv.Atoi(os.Getenv("ROOM_TTL_HOURS")); err == nil && ttlHours > 0 {
		ttl := time.Duration(ttlHours) * time.Hour
		logger.Info("room TTL cleanup enabled", "ttl", ttl.String())
		go func() {
			ticker := time.NewTicker(time.Hour)
			defer ticker.Stop()
			for {
				select {
				case <-ticker.C:
					if n, err := store.CleanupExpiredRooms(ttl); err == nil && n > 0 {
						logger.Info("cleaned expired rooms", "count", n)
					}
				case <-ctx.Done():
					return
				}
			}
		}()
	}

	go func() {
		logger.Info("studyboard listening", "addr", addr, "db", dbPath)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			logger.Error("server error", "err", err)
			os.Exit(1)
		}
	}()

	<-ctx.Done()
	logger.Info("shutting down")

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	hubMgr.Shutdown(shutdownCtx)
	if err := srv.Shutdown(shutdownCtx); err != nil {
		logger.Error("shutdown error", "err", err)
	}
}
