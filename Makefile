.PHONY: build build-client build-server run dev-server dev-client clean

build: build-client build-server

build-client:
	npm --prefix client run build

build-server:
	go build -o bin/studyboard ./cmd/studyboard

run: build
	./bin/studyboard

dev-server:
	go run ./cmd/studyboard

dev-client:
	npm --prefix client run dev

clean:
	rm -rf bin internal/webui/dist/*
	touch internal/webui/dist/.gitkeep
