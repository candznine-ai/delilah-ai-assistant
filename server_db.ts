import fs from "fs";
import path from "path";
import { DatabaseSync } from "node:sqlite";
import { Memory } from "./src/lib/memoryTypes";
import {
  isCloudSyncEnabled,
  cloudPullAllData,
  cloudSyncMemories,
  cloudUpsertConversation,
  cloudInsertMessage,
  cloudDeleteConversation,
} from "./server_cloud_sync";

const DB_PATH = path.join(process.cwd(), "delilah.db");
const LEGACY_MEMORY_FILE = path.join(process.cwd(), "memories.json");

export interface ConversationRow {
  id: string;
  mode: "admin" | "user";
  persona: string;
  startedAt: string;
  endedAt: string | null;
  summary: string | null;
  messageCount?: number;
}

export interface MessageRow {
  id: number;
  conversationId: string;
  role: "user" | "assistant";
  persona: string;
  content: string;
  emotion: string | null;
  createdAt: string;
}

export interface DatabaseStats {
  engine: string;
  dbFile: string;
  sizeBytes: number;
  memoryCount: number;
  conversationCount: number;
  messageCount: number;
  latestActivityAt: string | null;
  cloudSync: string;
}

let dbInstance: DatabaseSync | null = null;

function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;

  const db = new DatabaseSync(DB_PATH);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS memories (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      mode TEXT NOT NULL DEFAULT 'admin',
      persona TEXT NOT NULL DEFAULT 'standard',
      started_at TEXT NOT NULL,
      ended_at TEXT,
      summary TEXT
    );

    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id TEXT NOT NULL,
      role TEXT NOT NULL,
      persona TEXT NOT NULL DEFAULT 'standard',
      content TEXT NOT NULL,
      emotion TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id);
    CREATE INDEX IF NOT EXISTS idx_messages_created ON messages(created_at DESC);

    CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
      id UNINDEXED,
      category,
      text,
      tokenize = 'unicode61'
    );

    CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
      msg_id UNINDEXED,
      conversation_id UNINDEXED,
      role UNINDEXED,
      content,
      tokenize = 'unicode61'
    );
  `);

  dbInstance = db;

  // One-time auto-migration from legacy memories.json into SQLite (zero data loss!)
  const countRow = db.prepare("SELECT COUNT(*) as c FROM memories").get() as { c: number };
  if (countRow.c === 0 && fs.existsSync(LEGACY_MEMORY_FILE)) {
    try {
      const raw = fs.readFileSync(LEGACY_MEMORY_FILE, "utf-8");
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const insertMem = db.prepare(
          "INSERT OR REPLACE INTO memories (id, category, text, created_at, updated_at) VALUES (?, ?, ?, ?, ?)"
        );
        const insertFts = db.prepare(
          "INSERT INTO memories_fts (id, category, text) VALUES (?, ?, ?)"
        );
        for (const m of parsed) {
          if (!m?.id || !m?.text) continue;
          const now = new Date().toISOString();
          insertMem.run(
            String(m.id),
            String(m.category || "preference"),
            String(m.text),
            String(m.createdAt || now),
            String(m.updatedAt || now)
          );
          insertFts.run(String(m.id), String(m.category || "preference"), String(m.text));
        }
        console.log(`[SQLite DB] Migrated ${parsed.length} existing memories from memories.json -> delilah.db`);
      }
    } catch (err) {
      console.warn("[SQLite DB] Legacy memories.json migration skipped:", err);
    }
  }

  return db;
}

export function initDelilahDatabase(): DatabaseStats {
  getDb();
  return dbGetStats();
}

/**
 * Hydrates local SQLite from Supabase on cold starts (Google Cloud Run / Render Free Tier).
 * If Supabase is brand new/empty, seeds Supabase with local memories automatically!
 */
export async function hydrateDatabaseFromCloud(): Promise<{
  hydrated: boolean;
  characterConfig?: Record<string, any> | null;
}> {
  const db = getDb();
  if (!isCloudSyncEnabled()) return { hydrated: false };

  const remote = await cloudPullAllData();
  if (!remote) return { hydrated: false };

  // 1. Memories: if cloud has memories, hydrate local SQLite; else push local memories up!
  if (remote.memories.length > 0) {
    db.exec("BEGIN;");
    try {
      db.exec("DELETE FROM memories;");
      const ins = db.prepare(
        "INSERT OR REPLACE INTO memories (id, category, text, created_at, updated_at) VALUES (?, ?, ?, ?, ?)"
      );
      for (const m of remote.memories) {
        ins.run(m.id, m.category, m.text, m.createdAt, m.updatedAt);
      }
      rebuildMemoriesFts(db);
      db.exec("COMMIT;");
    } catch (err) {
      db.exec("ROLLBACK;");
      console.warn("[CloudSync] Failed hydrating memories:", err);
    }
  } else {
    const localMems = dbGetAllMemories();
    if (localMems.length > 0) {
      void cloudSyncMemories(localMems).catch(() => {});
    }
  }

  // 2. Conversations & Messages: hydrate if local DB is empty (fresh Cloud Run container)
  const localMsgCount = (db.prepare("SELECT COUNT(*) as c FROM messages").get() as { c: number }).c;
  if (localMsgCount === 0 && (remote.conversations.length > 0 || remote.messages.length > 0)) {
    db.exec("BEGIN;");
    try {
      const insConv = db.prepare(
        "INSERT OR IGNORE INTO conversations (id, mode, persona, started_at, ended_at, summary) VALUES (?, ?, ?, ?, ?, ?)"
      );
      for (const c of remote.conversations) {
        insConv.run(c.id, c.mode || "admin", c.persona || "standard", c.started_at, c.ended_at || null, c.summary || null);
      }
      const insMsg = db.prepare(
        "INSERT INTO messages (conversation_id, role, persona, content, emotion, created_at) VALUES (?, ?, ?, ?, ?, ?)"
      );
      const insFts = db.prepare(
        "INSERT INTO messages_fts (msg_id, conversation_id, role, content) VALUES (?, ?, ?, ?)"
      );
      for (const m of remote.messages) {
        const res = insMsg.run(
          m.conversation_id,
          m.role,
          m.persona || "standard",
          m.content,
          m.emotion || null,
          m.created_at
        );
        insFts.run(Number(res.lastInsertRowid), m.conversation_id, m.role, m.content);
      }
      db.exec("COMMIT;");
      console.log(
        `[CloudSync] Hydrated ${remote.memories.length} memories, ${remote.conversations.length} sessions, ${remote.messages.length} messages from Supabase.`
      );
    } catch (err) {
      db.exec("ROLLBACK;");
      console.warn("[CloudSync] Failed hydrating messages:", err);
    }
  }

  return { hydrated: true, characterConfig: remote.characterConfig };
}

function rebuildMemoriesFts(db: DatabaseSync) {
  db.exec("DELETE FROM memories_fts;");
  const rows = db.prepare("SELECT id, category, text FROM memories").all() as Array<{
    id: string;
    category: string;
    text: string;
  }>;
  const ins = db.prepare("INSERT INTO memories_fts (id, category, text) VALUES (?, ?, ?)");
  for (const r of rows) {
    ins.run(r.id, r.category, r.text);
  }
}

export function dbGetAllMemories(): Memory[] {
  const db = getDb();
  const rows = db
    .prepare(
      "SELECT id, category, text, created_at as createdAt, updated_at as updatedAt FROM memories ORDER BY created_at ASC"
    )
    .all() as unknown as Memory[];
  return rows;
}

export function dbReplaceAllMemories(memories: Memory[]): void {
  const db = getDb();
  db.exec("BEGIN;");
  try {
    db.exec("DELETE FROM memories;");
    const ins = db.prepare(
      "INSERT OR REPLACE INTO memories (id, category, text, created_at, updated_at) VALUES (?, ?, ?, ?, ?)"
    );
    const now = new Date().toISOString();
    for (const m of memories) {
      ins.run(m.id, m.category, m.text, m.createdAt || now, m.updatedAt || now);
    }
    rebuildMemoriesFts(db);
    db.exec("COMMIT;");
    void cloudSyncMemories(memories).catch(() => {});
  } catch (err) {
    db.exec("ROLLBACK;");
    throw err;
  }
}

export function dbUpsertMemory(memory: Memory): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    "INSERT OR REPLACE INTO memories (id, category, text, created_at, updated_at) VALUES (?, ?, ?, ?, ?)"
  ).run(memory.id, memory.category, memory.text, memory.createdAt || now, memory.updatedAt || now);
  db.prepare("DELETE FROM memories_fts WHERE id = ?").run(memory.id);
  db.prepare("INSERT INTO memories_fts (id, category, text) VALUES (?, ?, ?)").run(
    memory.id,
    memory.category,
    memory.text
  );
}

export function dbDeleteMemory(id: string): boolean {
  const db = getDb();
  const res = db.prepare("DELETE FROM memories WHERE id = ?").run(id);
  db.prepare("DELETE FROM memories_fts WHERE id = ?").run(id);
  return Number(res.changes || 0) > 0;
}

export function dbStartConversation(mode: "admin" | "user", persona: string): string {
  const db = getDb();
  const id = `conv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const now = new Date().toISOString();
  db.prepare(
    "INSERT INTO conversations (id, mode, persona, started_at) VALUES (?, ?, ?, ?)"
  ).run(id, mode, persona, now);
  if (mode === "admin") {
    void cloudUpsertConversation({ id, mode, persona, startedAt: now }).catch(() => {});
  }
  return id;
}

export function dbEndConversation(conversationId: string, summary?: string): void {
  if (!conversationId) return;
  const db = getDb();
  const now = new Date().toISOString();
  if (summary && summary.trim()) {
    db.prepare("UPDATE conversations SET ended_at = ?, summary = ? WHERE id = ?").run(
      now,
      summary.trim(),
      conversationId
    );
  } else {
    db.prepare("UPDATE conversations SET ended_at = ? WHERE id = ?").run(now, conversationId);
  }
  const row = db
    .prepare("SELECT id, mode, persona, started_at as startedAt FROM conversations WHERE id = ?")
    .get(conversationId) as { id: string; mode: string; persona: string; startedAt: string } | undefined;
  if (row && row.mode === "admin") {
    void cloudUpsertConversation({
      id: row.id,
      mode: row.mode,
      persona: row.persona,
      startedAt: row.startedAt,
      endedAt: now,
      summary: summary?.trim() || null,
    }).catch(() => {});
  }
}

export function dbLogMessage(params: {
  conversationId: string;
  role: "user" | "assistant";
  persona: string;
  content: string;
  emotion?: string | null;
}): number | null {
  const clean = (params.content || "").trim();
  if (!clean) return null;
  const db = getDb();
  const now = new Date().toISOString();

  // Ensure conversation exists
  const exists = db.prepare("SELECT id FROM conversations WHERE id = ?").get(params.conversationId);
  if (!exists) {
    db.prepare(
      "INSERT INTO conversations (id, mode, persona, started_at) VALUES (?, 'admin', ?, ?)"
    ).run(params.conversationId, params.persona || "standard", now);
  }

  const res = db
    .prepare(
      "INSERT INTO messages (conversation_id, role, persona, content, emotion, created_at) VALUES (?, ?, ?, ?, ?, ?)"
    )
    .run(
      params.conversationId,
      params.role,
      params.persona || "standard",
      clean,
      params.emotion || null,
      now
    );

  const msgId = Number(res.lastInsertRowid);
  try {
    db.prepare(
      "INSERT INTO messages_fts (msg_id, conversation_id, role, content) VALUES (?, ?, ?, ?)"
    ).run(msgId, params.conversationId, params.role, clean);
  } catch (err) {
    console.warn("[SQLite DB] FTS message index warning:", err);
  }
  void cloudInsertMessage({
    conversationId: params.conversationId,
    role: params.role,
    persona: params.persona || "standard",
    content: clean,
    emotion: params.emotion || null,
    createdAt: now,
  }).catch(() => {});
  return msgId;
}

export function dbGetRecentMessages(
  limit: number = 24,
  excludeConversationId?: string,
  personaFilter?: "bold" | "non_bold"
): MessageRow[] {
  const db = getDb();
  const safeLimit = Math.max(1, Math.min(limit, 100));
  const personaClause =
    personaFilter === "bold"
      ? "AND m.persona = 'bold'"
      : personaFilter === "non_bold"
      ? "AND m.persona != 'bold'"
      : "";
  const rows = excludeConversationId
    ? (db
        .prepare(
          `SELECT m.id, m.conversation_id as conversationId, m.role, m.persona, m.content, m.emotion, m.created_at as createdAt
           FROM messages m
           JOIN conversations c ON c.id = m.conversation_id
           WHERE c.mode = 'admin' ${personaClause} AND m.conversation_id != ?
           ORDER BY m.id DESC
           LIMIT ?`
        )
        .all(excludeConversationId, safeLimit) as unknown as MessageRow[])
    : (db
        .prepare(
          `SELECT m.id, m.conversation_id as conversationId, m.role, m.persona, m.content, m.emotion, m.created_at as createdAt
           FROM messages m
           JOIN conversations c ON c.id = m.conversation_id
           WHERE c.mode = 'admin' ${personaClause}
           ORDER BY m.id DESC
           LIMIT ?`
        )
        .all(safeLimit) as unknown as MessageRow[]);

  return rows.reverse();
}

export function dbGetRecentConversations(limit: number = 25): ConversationRow[] {
  const db = getDb();
  const safeLimit = Math.max(1, Math.min(limit, 100));
  return db
    .prepare(
      `SELECT c.id, c.mode, c.persona, c.started_at as startedAt, c.ended_at as endedAt, c.summary,
              COUNT(m.id) as messageCount
       FROM conversations c
       LEFT JOIN messages m ON m.conversation_id = c.id
       WHERE c.mode = 'admin'
       GROUP BY c.id
       HAVING COUNT(m.id) > 0 OR c.summary IS NOT NULL
       ORDER BY c.started_at DESC
       LIMIT ?`
    )
    .all(safeLimit) as unknown as ConversationRow[];
}

export function dbGetConversationMessages(conversationId: string): MessageRow[] {
  const db = getDb();
  return db
    .prepare(
      `SELECT id, conversation_id as conversationId, role, persona, content, emotion, created_at as createdAt
       FROM messages
       WHERE conversation_id = ?
       ORDER BY id ASC`
    )
    .all(conversationId) as unknown as MessageRow[];
}

export function dbDeleteConversation(conversationId: string): boolean {
  const db = getDb();
  db.prepare("DELETE FROM messages_fts WHERE conversation_id = ?").run(conversationId);
  db.prepare("DELETE FROM messages WHERE conversation_id = ?").run(conversationId);
  const res = db.prepare("DELETE FROM conversations WHERE id = ?").run(conversationId);
  void cloudDeleteConversation(conversationId).catch(() => {});
  return Number(res.changes || 0) > 0;
}

function buildFtsQuery(raw: string): string {
  const tokens = raw
    .replace(/["'*():^~]/g, " ")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2)
    .slice(0, 6);
  if (tokens.length === 0) return "";
  return tokens.map((t) => `"${t}"*`).join(" OR ");
}

export function dbSearchEverything(
  query: string,
  limit: number = 12,
  personaFilter?: "bold" | "non_bold"
): { memories: Memory[]; messages: MessageRow[] } {
  const db = getDb();
  const clean = (query || "").trim();
  const personaClause =
    personaFilter === "bold"
      ? "AND m.persona = 'bold'"
      : personaFilter === "non_bold"
      ? "AND m.persona != 'bold'"
      : "";
  if (!clean) {
    return {
      memories: dbGetAllMemories().slice(0, limit),
      messages: dbGetRecentMessages(limit, undefined, personaFilter),
    };
  }

  const safeLimit = Math.max(1, Math.min(limit, 40));
  const ftsQuery = buildFtsQuery(clean);
  const likePattern = `%${clean}%`;

  let memResults: Memory[] = [];
  let msgResults: MessageRow[] = [];

  if (ftsQuery) {
    try {
      memResults = db
        .prepare(
          `SELECT m.id, m.category, m.text, m.created_at as createdAt, m.updated_at as updatedAt
           FROM memories_fts f
           JOIN memories m ON m.id = f.id
           WHERE memories_fts MATCH ?
           LIMIT ?`
        )
        .all(ftsQuery, safeLimit) as unknown as Memory[];
    } catch {}

    try {
      msgResults = db
        .prepare(
          `SELECT m.id, m.conversation_id as conversationId, m.role, m.persona, m.content, m.emotion, m.created_at as createdAt
           FROM messages_fts f
           JOIN messages m ON m.id = f.msg_id
           JOIN conversations c ON c.id = m.conversation_id
           WHERE c.mode = 'admin' ${personaClause} AND messages_fts MATCH ?
           ORDER BY m.id DESC
           LIMIT ?`
        )
        .all(ftsQuery, safeLimit) as unknown as MessageRow[];
    } catch {}
  }

  // Substring LIKE fallback (especially helpful for Bengali Unicode compound words)
  if (memResults.length === 0) {
    memResults = db
      .prepare(
        `SELECT id, category, text, created_at as createdAt, updated_at as updatedAt
         FROM memories
         WHERE text LIKE ? OR category LIKE ?
         LIMIT ?`
      )
      .all(likePattern, likePattern, safeLimit) as unknown as Memory[];
  }

  if (msgResults.length === 0) {
    msgResults = db
      .prepare(
        `SELECT m.id, m.conversation_id as conversationId, m.role, m.persona, m.content, m.emotion, m.created_at as createdAt
         FROM messages m
         JOIN conversations c ON c.id = m.conversation_id
         WHERE c.mode = 'admin' ${personaClause} AND m.content LIKE ?
         ORDER BY m.id DESC
         LIMIT ?`
      )
      .all(likePattern, safeLimit) as unknown as MessageRow[];
  }

  return { memories: memResults, messages: msgResults };
}

export function dbGetStats(): DatabaseStats {
  const db = getDb();
  const memCount = (db.prepare("SELECT COUNT(*) as c FROM memories").get() as { c: number }).c;
  const convCount = (
    db
      .prepare(
        "SELECT COUNT(*) as c FROM conversations WHERE mode = 'admin' AND (id IN (SELECT DISTINCT conversation_id FROM messages) OR summary IS NOT NULL)"
      )
      .get() as { c: number }
  ).c;
  const msgCount = (
    db
      .prepare(
        "SELECT COUNT(*) as c FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.mode = 'admin'"
      )
      .get() as { c: number }
  ).c;
  const latest = db
    .prepare("SELECT MAX(created_at) as ts FROM messages")
    .get() as { ts: string | null };

  let sizeBytes = 0;
  try {
    if (fs.existsSync(DB_PATH)) {
      sizeBytes = fs.statSync(DB_PATH).size;
    }
  } catch {}

  return {
    engine: isCloudSyncEnabled() ? "SQLite 3 + Supabase Cloud" : "SQLite 3 (WAL + FTS5)",
    dbFile: "delilah.db",
    sizeBytes,
    memoryCount: memCount,
    conversationCount: convCount,
    messageCount: msgCount,
    latestActivityAt: latest?.ts || null,
    cloudSync: isCloudSyncEnabled() ? "Supabase Connected" : "Local Only (Add SUPABASE_URL to sync)",
  };
}

export function dbExportFullBackup() {
  const db = getDb();
  const memories = dbGetAllMemories();
  const conversations = dbGetRecentConversations(200);
  const messages = db
    .prepare(
      `SELECT m.id, m.conversation_id as conversationId, m.role, m.persona, m.content, m.emotion, m.created_at as createdAt
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       WHERE c.mode = 'admin'
       ORDER BY m.id ASC`
    )
    .all() as unknown as MessageRow[];

  return {
    exportedAt: new Date().toISOString(),
    engine: "SQLite 3 (delilah.db)",
    stats: dbGetStats(),
    memories,
    conversations,
    messages,
  };
}
