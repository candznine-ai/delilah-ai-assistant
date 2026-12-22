-- ============================================================================
-- DELILAH AI ASSISTANT — SUPABASE FREE TIER CLOUD DATABASE SCHEMA
-- Paste & run this once in Supabase Dashboard -> SQL Editor -> New Query
-- ============================================================================

CREATE TABLE IF NOT EXISTS delilah_memories (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS delilah_conversations (
  id TEXT PRIMARY KEY,
  mode TEXT NOT NULL DEFAULT 'admin',
  persona TEXT NOT NULL DEFAULT 'standard',
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ,
  summary TEXT
);

CREATE TABLE IF NOT EXISTS delilah_messages (
  id BIGSERIAL PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  role TEXT NOT NULL,
  persona TEXT NOT NULL DEFAULT 'standard',
  content TEXT NOT NULL,
  emotion TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_delilah_messages_conv ON delilah_messages(conversation_id);
CREATE INDEX IF NOT EXISTS idx_delilah_messages_created ON delilah_messages(created_at DESC);

CREATE TABLE IF NOT EXISTS delilah_config (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
