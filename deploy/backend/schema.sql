CREATE EXTENSION IF NOT EXISTS pgcrypto;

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
CREATE INDEX IF NOT EXISTS idx_commits_diagram ON commits(diagram_id, created_at DESC);
