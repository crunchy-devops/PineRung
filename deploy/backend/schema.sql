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

-- Greenfield DAG Stack Engine (replaces brittle branch-pointer PR chains)
CREATE TABLE IF NOT EXISTS stacks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stack_key VARCHAR(64) UNIQUE NOT NULL,
  title VARCHAR(240) NOT NULL,
  target_trunk VARCHAR(64) NOT NULL DEFAULT 'main',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS stack_nodes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stack_id UUID NOT NULL REFERENCES stacks(id) ON DELETE CASCADE,
  change_id VARCHAR(48) UNIQUE NOT NULL,       -- Logical immutable identity surviving amends & rebases
  diagram_id UUID REFERENCES diagrams(id) ON DELETE SET NULL,
  layer VARCHAR(32) NOT NULL DEFAULT 'spec',
  title VARCHAR(240) NOT NULL,
  intent TEXT NOT NULL DEFAULT '',
  parent_ids TEXT[] NOT NULL DEFAULT '{}',     -- DAG edges (change_id references)
  revision INTEGER NOT NULL DEFAULT 1,
  content_hash CHAR(12) NOT NULL,
  patch_id CHAR(12) NOT NULL,                  -- Semantic diff hash used to preserve approvals on rebase
  base_source TEXT NOT NULL,
  head_source TEXT NOT NULL,
  last_reviewed_rev INTEGER,
  last_reviewed_source TEXT,
  status VARCHAR(24) NOT NULL DEFAULT 'stacked',
  verification_status VARCHAR(24) NOT NULL DEFAULT 'pending',
  conflicts_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  rebased_from_main_at TIMESTAMPTZ,
  landed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS stack_node_approvals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  change_id VARCHAR(48) NOT NULL REFERENCES stack_nodes(change_id) ON DELETE CASCADE,
  reviewer VARCHAR(100) NOT NULL,
  approved_rev INTEGER NOT NULL,
  approved_patch_id CHAR(12) NOT NULL,
  preserved BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (change_id, reviewer)
);

CREATE TABLE IF NOT EXISTS stack_node_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  change_id VARCHAR(48) NOT NULL REFERENCES stack_nodes(change_id) ON DELETE CASCADE,
  author VARCHAR(100) NOT NULL,
  rev INTEGER NOT NULL,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS merge_queue_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stack_id UUID NOT NULL REFERENCES stacks(id) ON DELETE CASCADE,
  change_ids TEXT[] NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'queued', -- queued | testing | merged | partially_ejected | ejected
  results_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  summary TEXT NOT NULL DEFAULT '',
  actor VARCHAR(100) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_stack_nodes_stack ON stack_nodes(stack_id);
CREATE INDEX IF NOT EXISTS idx_stack_nodes_change_id ON stack_nodes(change_id);
CREATE INDEX IF NOT EXISTS idx_merge_queue_status ON merge_queue_batches(status, created_at DESC);

-- Zero-Trust AI Agent Identities, Signed Proofs & Semantic Contract Checks
CREATE TABLE IF NOT EXISTS agent_identities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_name VARCHAR(100) UNIQUE NOT NULL,
  key_algorithm VARCHAR(24) NOT NULL DEFAULT 'ed25519',
  key_fingerprint VARCHAR(128) UNIQUE NOT NULL,
  public_key_pem TEXT NOT NULL,
  scopes TEXT[] NOT NULL DEFAULT '{draft:write,stack:push}',
  allowed_workspace VARCHAR(120) NOT NULL,
  can_approve_self BOOLEAN NOT NULL DEFAULT FALSE,
  can_edit_trunk_rules BOOLEAN NOT NULL DEFAULT FALSE,
  can_land BOOLEAN NOT NULL DEFAULT FALSE,
  revoked BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS verification_proofs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  proof_id VARCHAR(64) UNIQUE NOT NULL,
  change_id VARCHAR(48) NOT NULL REFERENCES stack_nodes(change_id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  content_hash CHAR(12) NOT NULL,
  patch_id CHAR(12) NOT NULL,
  gates_json JSONB NOT NULL,
  signature VARCHAR(128) NOT NULL,
  verifier_id VARCHAR(64) NOT NULL,
  signed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS semantic_conflicts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stack_id UUID NOT NULL REFERENCES stacks(id) ON DELETE CASCADE,
  contract_kind VARCHAR(32) NOT NULL,          -- schema_field | api_payload | endpoint
  severity VARCHAR(16) NOT NULL DEFAULT 'error',
  source_change_id VARCHAR(48) NOT NULL,
  target_change_id VARCHAR(48) NOT NULL,
  symbol VARCHAR(120) NOT NULL,
  summary TEXT NOT NULL,
  remediation TEXT NOT NULL,
  detected_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS trunk_protection_rules (
  trunk_name VARCHAR(64) PRIMARY KEY DEFAULT 'main',
  require_signed_proof BOOLEAN NOT NULL DEFAULT TRUE,
  require_human_approval BOOLEAN NOT NULL DEFAULT TRUE,
  block_semantic_conflicts BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by VARCHAR(100) NOT NULL DEFAULT 'System',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sonarqube_webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id VARCHAR(64) NOT NULL,
  project_key VARCHAR(128) NOT NULL,
  change_id VARCHAR(48) REFERENCES stack_nodes(change_id) ON DELETE SET NULL,
  quality_gate_status VARCHAR(16) NOT NULL,    -- OK | ERROR | WARN
  dashboard_url TEXT,
  payload_json JSONB NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
