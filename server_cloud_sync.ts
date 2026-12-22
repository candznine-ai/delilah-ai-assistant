import { Memory } from "./src/lib/memoryTypes";

/**
 * Lightweight zero-dependency Supabase Cloud Sync (PostgREST over HTTPS).
 * - Keeps local SQLite (delilah.db) blazing fast (<2ms)
 * - Hydrates delilah.db from Supabase on cold starts (Cloud Run / Render Free Tier)
 * - Mirrors every new memory, conversation, message, and character config to Supabase in real time!
 */

function getSupabaseConfig(): { url: string; key: string } | null {
  const url = (process.env.SUPABASE_URL || "").trim().replace(/\/$/, "");
  const key = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    ""
  ).trim();
  if (!url || !key) return null;
  return { url, key };
}

export function isCloudSyncEnabled(): boolean {
  return Boolean(getSupabaseConfig());
}

async function sbFetch(pathAndQuery: string, init: RequestInit = {}): Promise<Response | null> {
  const cfg = getSupabaseConfig();
  if (!cfg) return null;
  try {
    const headers: Record<string, string> = {
      apikey: cfg.key,
      Authorization: `Bearer ${cfg.key}`,
      "Content-Type": "application/json",
      ...((init.headers as Record<string, string>) || {}),
    };
    return await fetch(`${cfg.url}/rest/v1/${pathAndQuery}`, {
      ...init,
      headers,
      signal: AbortSignal.timeout(8000),
    });
  } catch (err: any) {
    console.warn("[CloudSync] Supabase request failed:", err?.message || err);
    return null;
  }
}

export async function cloudPullAllData(): Promise<{
  memories: Memory[];
  conversations: Array<{
    id: string;
    mode: string;
    persona: string;
    started_at: string;
    ended_at: string | null;
    summary: string | null;
  }>;
  messages: Array<{
    conversation_id: string;
    role: string;
    persona: string;
    content: string;
    emotion: string | null;
    created_at: string;
  }>;
  characterConfig: Record<string, any> | null;
} | null> {
  if (!isCloudSyncEnabled()) return null;

  try {
    const [memR, convR, msgR, cfgR] = await Promise.all([
      sbFetch("delilah_memories?select=id,category,text,created_at,updated_at&order=created_at.asc"),
      sbFetch("delilah_conversations?select=id,mode,persona,started_at,ended_at,summary&order=started_at.desc&limit=100"),
      sbFetch("delilah_messages?select=conversation_id,role,persona,content,emotion,created_at&order=created_at.asc&limit=500"),
      sbFetch("delilah_config?select=key,value&key=eq.character_config"),
    ]);

    if (!memR?.ok) {
      const errTxt = memR ? await memR.text().catch(() => "") : "no response";
      console.warn("[CloudSync] Pull skipped (check Supabase tables/keys):", errTxt.slice(0, 160));
      return null;
    }

    const rawMems = (await memR.json()) as any[];
    const memories: Memory[] = Array.isArray(rawMems)
      ? rawMems.map((m) => ({
          id: String(m.id),
          category: m.category || "preference",
          text: String(m.text),
          createdAt: String(m.created_at || new Date().toISOString()),
          updatedAt: String(m.updated_at || new Date().toISOString()),
        }))
      : [];

    const conversations = convR?.ok ? ((await convR.json()) as any[]) : [];
    const messages = msgR?.ok ? ((await msgR.json()) as any[]) : [];
    const cfgRows = cfgR?.ok ? ((await cfgR.json()) as any[]) : [];
    const characterConfig = Array.isArray(cfgRows) && cfgRows[0]?.value ? cfgRows[0].value : null;

    return { memories, conversations, messages, characterConfig };
  } catch (err: any) {
    console.warn("[CloudSync] Hydrate failed:", err?.message || err);
    return null;
  }
}

export async function cloudSyncMemories(memories: Memory[]): Promise<void> {
  if (!isCloudSyncEnabled()) return;
  try {
    // Replace-sync: upsert all current memories, then delete removed IDs
    if (memories.length > 0) {
      const payload = memories.map((m) => ({
        id: m.id,
        category: m.category,
        text: m.text,
        created_at: m.createdAt || new Date().toISOString(),
        updated_at: m.updatedAt || new Date().toISOString(),
      }));
      await sbFetch("delilah_memories", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates" },
        body: JSON.stringify(payload),
      });
    }
    const existingR = await sbFetch("delilah_memories?select=id");
    if (existingR?.ok) {
      const existing = (await existingR.json()) as Array<{ id: string }>;
      const keep = new Set(memories.map((m) => m.id));
      const toDelete = existing.map((e) => e.id).filter((id) => !keep.has(id));
      for (const id of toDelete) {
        await sbFetch(`delilah_memories?id=eq.${encodeURIComponent(id)}`, { method: "DELETE" });
      }
    }
  } catch (err: any) {
    console.warn("[CloudSync] Memory sync failed:", err?.message || err);
  }
}

export async function cloudUpsertConversation(conv: {
  id: string;
  mode: string;
  persona: string;
  startedAt: string;
  endedAt?: string | null;
  summary?: string | null;
}): Promise<void> {
  if (!isCloudSyncEnabled()) return;
  await sbFetch("delilah_conversations", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates" },
    body: JSON.stringify({
      id: conv.id,
      mode: conv.mode,
      persona: conv.persona,
      started_at: conv.startedAt,
      ...(conv.endedAt !== undefined ? { ended_at: conv.endedAt } : {}),
      ...(conv.summary !== undefined ? { summary: conv.summary } : {}),
    }),
  });
}

export async function cloudInsertMessage(msg: {
  conversationId: string;
  role: string;
  persona: string;
  content: string;
  emotion?: string | null;
  createdAt: string;
}): Promise<void> {
  if (!isCloudSyncEnabled()) return;
  await sbFetch("delilah_messages", {
    method: "POST",
    body: JSON.stringify({
      conversation_id: msg.conversationId,
      role: msg.role,
      persona: msg.persona,
      content: msg.content,
      emotion: msg.emotion || null,
      created_at: msg.createdAt,
    }),
  });
}

export async function cloudDeleteConversation(conversationId: string): Promise<void> {
  if (!isCloudSyncEnabled()) return;
  await sbFetch(`delilah_messages?conversation_id=eq.${encodeURIComponent(conversationId)}`, {
    method: "DELETE",
  });
  await sbFetch(`delilah_conversations?id=eq.${encodeURIComponent(conversationId)}`, {
    method: "DELETE",
  });
}

export async function cloudSaveCharacterConfig(config: Record<string, any>): Promise<void> {
  if (!isCloudSyncEnabled()) return;
  await sbFetch("delilah_config", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates" },
    body: JSON.stringify({
      key: "character_config",
      value: config,
      updated_at: new Date().toISOString(),
    }),
  });
}
