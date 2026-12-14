# Stage 1: Build React/Vite frontend
FROM node:22-alpine AS client-builder
WORKDIR /src/client
COPY client/package*.json ./
RUN npm ci
COPY client/ ./
RUN npm run build

# Stage 2: Build Go single binary with embedded frontend
FROM golang:1.26-alpine AS server-builder
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd/ ./cmd/
COPY internal/ ./internal/
COPY --from=client-builder /src/internal/webui/dist ./internal/webui/dist
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/studyboard ./cmd/studyboard

# Stage 3: Minimal runtime image
FROM alpine:3.21
RUN apk add --no-cache ca-certificates
WORKDIR /app
COPY --from=server-builder /out/studyboard /usr/local/bin/studyboard
ENV DB_PATH=/data/studyboard.db
VOLUME ["/data"]
EXPOSE 3000
ENTRYPOINT ["studyboard"]
