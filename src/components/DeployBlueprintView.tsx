import React, { useState } from 'react';
import { Check, Copy, Download, FileCode2, Server } from 'lucide-react';

interface BlueprintFile {
  path: string;
  label: string;
  language: string;
  content: string;
}

const BLUEPRINT_FILES: BlueprintFile[] = [
  {
    path: 'docker-compose.yml',
    label: 'docker-compose.yml',
    language: 'yaml',
    content: `services:
  postgres:
    image: postgres:16-alpine
    container_name: pinerung-db
    environment:
      POSTGRES_USER: pinerung
      POSTGRES_PASSWORD: change_me_in_env
      POSTGRES_DB: pinerung_meta
    volumes:
      - pgdata:/var/lib/postgresql/data
      - ./backend/schema.sql:/docker-entrypoint-initdb.d/01_schema.sql:ro
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U pinerung -d pinerung_meta"]
      interval: 5s
      timeout: 3s
      retries: 10
    networks: [pinerung]

  api:
    build:
      context: .
      dockerfile: Dockerfile.backend
    container_name: pinerung-api
    environment:
      PORT: "8080"
      PGHOST: postgres
      PGPORT: "5432"
      PGUSER: pinerung
      PGPASSWORD: change_me_in_env
      PGDATABASE: pinerung_meta
      GEMINI_API_KEY: \${GEMINI_API_KEY}
      GIT_REPO_ROOT: /var/lib/pinerung/repos
    volumes:
      - gitrepos:/var/lib/pinerung/repos
    depends_on:
      postgres:
        condition: service_healthy
    ports:
      - "8080:8080"
    networks: [pinerung]

  web:
    build:
      context: .
      dockerfile: Dockerfile.frontend
    container_name: pinerung-web
    ports:
      - "3000:80"
    depends_on: [api]
    networks: [pinerung]

volumes:
  pgdata:
  gitrepos:

networks:
  pinerung:
    driver: bridge`,
  },
  {
    path: 'backend/schema.sql',
    label: 'PostgreSQL Schema',
    language: 'sql',
    content: `CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS diagrams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug VARCHAR(120) UNIQUE NOT NULL,
  title VARCHAR(200) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  diagram_type VARCHAR(32) NOT NULL DEFAULT 'sequence',
  default_branch VARCHAR(64) NOT NULL DEFAULT 'main',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS branches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  diagram_id UUID NOT NULL REFERENCES diagrams(id) ON DELETE CASCADE,
  name VARCHAR(80) NOT NULL,
  head_sha CHAR(40) NOT NULL,
  source_uml TEXT NOT NULL,
  updated_by VARCHAR(100) NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (diagram_id, name)
);

CREATE TABLE IF NOT EXISTS commits (
  sha CHAR(40) PRIMARY KEY,
  diagram_id UUID NOT NULL REFERENCES diagrams(id) ON DELETE CASCADE,
  branch_name VARCHAR(80) NOT NULL,
  parent_sha CHAR(40),
  author_name VARCHAR(100) NOT NULL,
  message TEXT NOT NULL,
  source_uml TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pull_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pr_number SERIAL UNIQUE NOT NULL,
  diagram_id UUID NOT NULL REFERENCES diagrams(id) ON DELETE CASCADE,
  title VARCHAR(240) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  author_name VARCHAR(100) NOT NULL,
  source_branch VARCHAR(80) NOT NULL,
  target_branch VARCHAR(80) NOT NULL DEFAULT 'main',
  status VARCHAR(24) NOT NULL DEFAULT 'open',
  approvals TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  merged_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_pr_diagram_status ON pull_requests(diagram_id, status);
CREATE INDEX IF NOT EXISTS idx_commits_diagram ON commits(diagram_id, created_at DESC);`,
  },
  {
    path: 'backend/main.go',
    label: 'Go Backend (main.go)',
    language: 'go',
    content: `package main

import (
\t"context"
\t"encoding/json"
\t"log"
\t"net/http"
\t"os"
\t"sync"

\t"github.com/gorilla/websocket"
\t"github.com/jackc/pgx/v5/pgxpool"
)

type Hub struct {
\tmu      sync.RWMutex
\tclients map[*websocket.Conn]bool
}

func (h *Hub) Broadcast(msg []byte, sender *websocket.Conn) {
\th.mu.RLock()
\tdefer h.mu.RUnlock()
\tfor c := range h.clients {
\t\tif c == sender {
\t\t\tcontinue
\t\t}
\t\t_ = c.WriteMessage(websocket.TextMessage, msg)
\t}
}

var upgrader = websocket.Upgrader{
\tCheckOrigin: func(r *http.Request) bool { return true },
}

func main() {
\tctx := context.Background()
\tpool, err := pgxpool.New(ctx, "")
\tif err != nil {
\t\tlog.Fatalf("postgres init failed: %v", err)
\t}
\tdefer pool.Close()

\thub := &Hub{clients: make(map[*websocket.Conn]bool)}
\tmux := http.NewServeMux()

\tmux.HandleFunc("/healthz", func(w http.ResponseWriter, _ *http.Request) {
\t\tw.WriteHeader(http.StatusOK)
\t\t_, _ = w.Write([]byte("ok"))
\t})

\tmux.HandleFunc("/ws", func(w http.ResponseWriter, r *http.Request) {
\t\tconn, err := upgrader.Upgrade(w, r, nil)
\t\tif err != nil {
\t\t\treturn
\t\t}
\t\thub.mu.Lock()
\t\thub.clients[conn] = true
\t\thub.mu.Unlock()
\t\tdefer func() {
\t\t\thub.mu.Lock()
\t\t\tdelete(hub.clients, conn)
\t\t\thub.mu.Unlock()
\t\t\tconn.Close()
\t\t}()
\t\tfor {
\t\t\t_, msg, err := conn.ReadMessage()
\t\t\tif err != nil {
\t\t\t\treturn
\t\t\t}
\t\t\thub.Broadcast(msg, conn)
\t\t}
\t})

\tmux.HandleFunc("/api/state", func(w http.ResponseWriter, r *http.Request) {
\t\trows, err := pool.Query(r.Context(), "SELECT id, slug, title, diagram_type, default_branch FROM diagrams ORDER BY updated_at DESC")
\t\tif err != nil {
\t\t\thttp.Error(w, "database error", http.StatusInternalServerError)
\t\t\treturn
\t\t}
\t\tdefer rows.Close()
\t\ttype item struct {
\t\t\tID            string \`json:"id"\`
\t\t\tSlug          string \`json:"slug"\`
\t\t\tTitle         string \`json:"title"\`
\t\t\tType          string \`json:"type"\`
\t\t\tDefaultBranch string \`json:"defaultBranch"\`
\t\t}
\t\tout := []item{}
\t\tfor rows.Next() {
\t\t\tvar it item
\t\t\tif err := rows.Scan(&it.ID, &it.Slug, &it.Title, &it.Type, &it.DefaultBranch); err == nil {
\t\t\t\tout = append(out, it)
\t\t\t}
\t\t}
\t\tw.Header().Set("Content-Type", "application/json")
\t\t_ = json.NewEncoder(w).Encode(map[string]any{"diagrams": out})
\t})

\tport := os.Getenv("PORT")
\tif port == "" {
\t\tport = "8080"
\t}
\tlog.Printf("PineRung Go server listening on :%s", port)
\tlog.Fatal(http.ListenAndServe(":"+port, mux))
}`,
  },
  {
    path: 'Dockerfile.backend',
    label: 'Dockerfile.backend',
    language: 'dockerfile',
    content: `FROM golang:1.23-alpine AS builder
WORKDIR /app
RUN apk add --no-cache git
COPY backend/go.mod backend/go.sum* ./
RUN go mod download || true
COPY backend/ .
RUN CGO_ENABLED=0 GOOS=linux go build -o /pinerung-api .

FROM alpine:3.20
RUN apk add --no-cache ca-certificates git
COPY --from=builder /pinerung-api /usr/local/bin/pinerung-api
EXPOSE 8080
ENTRYPOINT ["pinerung-api"]`,
  },
  {
    path: 'Dockerfile.frontend',
    label: 'Dockerfile.frontend',
    language: 'dockerfile',
    content: `FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:1.27-alpine
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]`,
  },
];

export function DeployBlueprintView() {
  const [selected, setSelected] = useState<string>(BLUEPRINT_FILES[0].path);
  const [copied, setCopied] = useState(false);

  const file = BLUEPRINT_FILES.find((f) => f.path === selected) ?? BLUEPRINT_FILES[0];

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(file.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Ignore
    }
  };

  const handleDownload = () => {
    const blob = new Blob([file.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.path.split('/').pop() || 'file.txt';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-slate-50 dark:bg-[#0d1113] p-6">
      <div className="max-w-6xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
            Docker, Go & PostgreSQL Deployment
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400 max-w-3xl">
            PineRung runs live inside this preview with Express, WebSockets, and a file-backed Git store. Use these ready-to-run container definitions to self-host the Vite frontend, Go backend, and PostgreSQL 16 database via Docker Compose.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-4 gap-5">
          <aside className="space-y-1.5">
            {BLUEPRINT_FILES.map((item) => {
              const active = item.path === selected;
              return (
                <button
                  key={item.path}
                  type="button"
                  onClick={() => setSelected(item.path)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-left rounded-lg border text-xs transition-colors ${
                    active
                      ? 'bg-white dark:bg-[#141a1d] border-pine-600/50 text-slate-900 dark:text-slate-100 font-semibold'
                      : 'bg-transparent border-transparent text-slate-600 dark:text-slate-400 hover:bg-white/70 dark:hover:bg-slate-900/50'
                  }`}
                >
                  {item.path.endsWith('.go') ? (
                    <Server className="w-4 h-4 text-pine-600 shrink-0" />
                  ) : (
                    <FileCode2 className="w-4 h-4 text-slate-500 shrink-0" />
                  )}
                  <span className="truncate font-mono">{item.path}</span>
                </button>
              );
            })}
          </aside>

          <div className="lg:col-span-3 bg-white dark:bg-[#141a1d] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden flex flex-col">
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40">
              <span className="text-xs font-mono font-medium text-slate-700 dark:text-slate-300">
                {file.path}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleCopy}
                  className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-pine-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownload}
                  className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </button>
              </div>
            </div>
            <pre className="p-4 text-[12px] font-mono leading-relaxed text-slate-800 dark:text-slate-200 overflow-x-auto max-h-[600px]">
              {file.content}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
