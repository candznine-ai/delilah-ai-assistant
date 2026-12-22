import fs from "fs";
import path from "path";
import { saveCharacterConfig } from "./server_character";

export interface ManagedEnvField {
  key: string;
  secret: boolean;
}

export const MANAGED_ENV_FIELDS: ManagedEnvField[] = [
  { key: "GEMINI_API_KEY", secret: true },
  { key: "ADMIN_PIN", secret: true },
  { key: "ADMIN_PASSWORD", secret: true },
  { key: "APP_URL", secret: false },
  { key: "BOLD_LLM_BASE_URL", secret: false },
  { key: "BOLD_LLM_API_KEY", secret: true },
  { key: "BOLD_LLM_MODEL", secret: false },
  { key: "GROQ_API_KEY", secret: true },
  { key: "OPENAI_API_KEY", secret: true },
  { key: "BOLD_TTS_PROVIDER", secret: false },
  { key: "ELEVENLABS_API_KEY", secret: true },
  { key: "ELEVENLABS_VOICE_ID", secret: false },
  { key: "ELEVENLABS_MODEL_ID", secret: false },
  { key: "FISH_AUDIO_API_KEY", secret: true },
  { key: "FISH_AUDIO_VOICE_ID", secret: false },
];

const ENV_FILE_PATH = path.join(process.cwd(), ".env");

function maskSecret(val: string): string {
  const clean = val.trim();
  if (!clean) return "";
  if (clean.length <= 6) return "••••••";
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

export function getManagedEnvSummary() {
  const fields: Record<
    string,
    {
      configured: boolean;
      secret: boolean;
      value: string; // Empty for secrets; real value for non-secrets
      masked: string;
    }
  > = {};

  for (const f of MANAGED_ENV_FIELDS) {
    const raw = (process.env[f.key] || "").trim();
    const isPlaceholder = raw === "MY_GEMINI_API_KEY" || raw === "MY_APP_URL";
    const effective = isPlaceholder ? "" : raw;
    fields[f.key] = {
      configured: Boolean(effective),
      secret: f.secret,
      value: f.secret ? "" : effective,
      masked: f.secret ? maskSecret(effective) : effective,
    };
  }

  return fields;
}

function escapeEnvValue(val: string): string {
  return `"${val.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, "")}"`;
}

/**
 * Updates live process.env and persists changes cleanly to .env on disk.
 * For secret keys:
 *  - passing undefined or "" leaves existing secret unchanged (unless clearKeys includes it).
 *  - passing a non-empty string overwrites it.
 */
export function updateManagedEnv(
  updates: Record<string, string | undefined>,
  clearKeys: string[] = []
) {
  const allowedKeys = new Set(MANAGED_ENV_FIELDS.map((f) => f.key));
  const secretKeys = new Set(MANAGED_ENV_FIELDS.filter((f) => f.secret).map((f) => f.key));
  const clearSet = new Set(clearKeys.filter((k) => allowedKeys.has(k)));

  const changes: Record<string, string> = {};

  for (const key of allowedKeys) {
    if (clearSet.has(key)) {
      process.env[key] = "";
      changes[key] = "";
      continue;
    }
    const incoming = updates[key];
    if (incoming === undefined) continue;
    const trimmed = String(incoming).trim();

    if (secretKeys.has(key)) {
      // Do not overwrite existing secret with blank string unless explicitly cleared
      if (!trimmed) continue;
      process.env[key] = trimmed;
      changes[key] = trimmed;
    } else {
      process.env[key] = trimmed;
      changes[key] = trimmed;
    }
  }

  // Keep character_config.json synchronized when BOLD model/TTS/voice changed via API tab
  const charPatch: Record<string, any> = {};
  if (changes.BOLD_LLM_MODEL !== undefined && changes.BOLD_LLM_MODEL) {
    charPatch.boldLlmModel = changes.BOLD_LLM_MODEL;
  }
  if (
    changes.BOLD_TTS_PROVIDER &&
    ["auto", "elevenlabs", "fish", "gemini"].includes(changes.BOLD_TTS_PROVIDER)
  ) {
    charPatch.boldTtsProvider = changes.BOLD_TTS_PROVIDER;
  }
  if (changes.ELEVENLABS_VOICE_ID) {
    charPatch.boldVoiceId = changes.ELEVENLABS_VOICE_ID;
  } else if (changes.FISH_AUDIO_VOICE_ID) {
    charPatch.boldVoiceId = changes.FISH_AUDIO_VOICE_ID;
  }
  if (Object.keys(charPatch).length > 0) {
    saveCharacterConfig(charPatch);
  }

  // Read existing .env and update/append keys while preserving comments
  let existingLines: string[] = [];
  if (fs.existsSync(ENV_FILE_PATH)) {
    existingLines = fs.readFileSync(ENV_FILE_PATH, "utf-8").split(/\r?\n/);
  }

  const remaining = new Map<string, string>(Object.entries(changes));
  const nextLines = existingLines.map((line) => {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=/);
    if (match && remaining.has(match[1])) {
      const k = match[1];
      const v = remaining.get(k)!;
      remaining.delete(k);
      return `${k}=${escapeEnvValue(v)}`;
    }
    return line;
  });

  if (remaining.size > 0) {
    if (nextLines.length > 0 && nextLines[nextLines.length - 1].trim() !== "") {
      nextLines.push("");
    }
    for (const [k, v] of remaining.entries()) {
      nextLines.push(`${k}=${escapeEnvValue(v)}`);
    }
  }

  fs.writeFileSync(ENV_FILE_PATH, nextLines.join("\n"), "utf-8");

  return getManagedEnvSummary();
}

export async function testConfiguredApis() {
  const results: Record<string, { status: "ok" | "error" | "missing"; detail: string }> = {};

  // 1. Gemini API
  const geminiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!geminiKey || geminiKey === "MY_GEMINI_API_KEY") {
    results.gemini = { status: "missing", detail: "Not configured" };
  } else {
    try {
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(geminiKey)}`
      );
      results.gemini = r.ok
        ? { status: "ok", detail: "Connected & verified" }
        : { status: "error", detail: `HTTP ${r.status}` };
    } catch (e: any) {
      results.gemini = { status: "error", detail: e.message || "Network error" };
    }
  }

  // 2. BOLD LLM (Ollama Local GPU / Groq Fast / OpenRouter / OpenAI-compatible)
  const boldBase = (process.env.BOLD_LLM_BASE_URL || "https://api.groq.com/openai/v1").replace(/\/$/, "");
  const isGroqLlm = boldBase.includes("api.groq.com");
  const isOllamaLlm = boldBase.includes("localhost") || boldBase.includes("127.0.0.1");
  const boldKey = (
    isGroqLlm
      ? process.env.GROQ_API_KEY || process.env.BOLD_LLM_API_KEY || ""
      : process.env.BOLD_LLM_API_KEY || process.env.OPENROUTER_API_KEY || ""
  ).trim();
  if (!boldKey && !isOllamaLlm) {
    results.boldLlm = { status: "missing", detail: "Not configured (using Gemini fallback)" };
  } else {
    try {
      const r = await fetch(`${boldBase}/models`, {
        headers: boldKey && !isOllamaLlm ? { Authorization: `Bearer ${boldKey}` } : {},
      });
      results.boldLlm = r.ok
        ? {
            status: "ok",
            detail: isOllamaLlm
              ? `Ollama Local GPU ready (${process.env.BOLD_LLM_MODEL || "local"})`
              : isGroqLlm
              ? "Groq Fast (~500ms) ready"
              : "Endpoint reachable",
          }
        : { status: "error", detail: `HTTP ${r.status}` };
    } catch (e: any) {
      results.boldLlm = { status: "error", detail: e.message || "Network error" };
    }
  }

  // 3. Groq Whisper STT
  const groqKey = (process.env.GROQ_API_KEY || "").trim();
  if (!groqKey) {
    results.groq = { status: "missing", detail: "Not configured" };
  } else {
    try {
      const r = await fetch("https://api.groq.com/openai/v1/models", {
        headers: { Authorization: `Bearer ${groqKey}` },
      });
      results.groq = r.ok
        ? { status: "ok", detail: "Connected (Whisper ready)" }
        : { status: "error", detail: `HTTP ${r.status}` };
    } catch (e: any) {
      results.groq = { status: "error", detail: e.message || "Network error" };
    }
  }

  // 4. ElevenLabs Emotional TTS (handles scoped TTS-only keys without user_read permission!)
  const elKey = (process.env.ELEVENLABS_API_KEY || "").trim();
  if (!elKey) {
    results.elevenlabs = { status: "missing", detail: "Not configured" };
  } else {
    try {
      const r = await fetch("https://api.elevenlabs.io/v1/user", {
        headers: { "xi-api-key": elKey },
      });
      if (r.ok) {
        results.elevenlabs = { status: "ok", detail: "Connected & verified" };
      } else {
        const errTxt = await r.text().catch(() => "");
        if (errTxt.includes("missing_permissions") || errTxt.includes("user_read")) {
          // Scoped TTS-only API key — verify directly against TTS endpoint
          const voiceId = (process.env.ELEVENLABS_VOICE_ID || "FGY2WhTYpPnrIDTdsKH5").trim();
          const modelId = (process.env.ELEVENLABS_MODEL_ID || "eleven_v3").trim();
          const rt = await fetch(
            `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`,
            {
              method: "POST",
              headers: {
                "xi-api-key": elKey,
                "Content-Type": "application/json",
                Accept: "audio/mpeg",
              },
              body: JSON.stringify({ text: "Hi!", model_id: modelId }),
            }
          );
          results.elevenlabs = rt.ok
            ? { status: "ok", detail: `Connected (${modelId} TTS verified)` }
            : { status: "error", detail: `TTS HTTP ${rt.status}` };
        } else {
          results.elevenlabs = { status: "error", detail: `HTTP ${r.status}` };
        }
      }
    } catch (e: any) {
      results.elevenlabs = { status: "error", detail: e.message || "Network error" };
    }
  }

  // 5. Fish Audio Emotional TTS (auto-checks free s2.1-pro-free fallback)
  const fishKey = (process.env.FISH_AUDIO_API_KEY || "").trim();
  if (!fishKey) {
    results.fish = { status: "missing", detail: "Not configured" };
  } else {
    try {
      const rf = await fetch("https://api.fish.audio/v1/tts", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${fishKey}`,
          "Content-Type": "application/json",
          model: "s2.1-pro-free",
        },
        body: JSON.stringify({ text: "Hi!", format: "mp3", mp3_bitrate: 128 }),
      });
      results.fish = rf.ok
        ? { status: "ok", detail: "Connected (s2.1-pro-free ready)" }
        : { status: "error", detail: `HTTP ${rf.status}` };
    } catch (e: any) {
      results.fish = { status: "error", detail: e.message || "Network error" };
    }
  }

  return results;
}
