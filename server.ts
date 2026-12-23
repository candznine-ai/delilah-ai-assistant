import express from "express";
import http from "http";
import path from "path";
import fs from "fs";
import multer from "multer";
import ExcelJS from "exceljs";
import mammoth from "mammoth";
import { WebSocketServer } from "ws";
import { GoogleGenAI, Modality, Type, LiveServerMessage, StartSensitivity, EndSensitivity } from "@google/genai";
import { createServer as createViteServer } from "vite";
import dotenv from "dotenv";
import {
  loadMemories,
  saveMemories,
  ensureMemoryStoreInitialized,
  processConversationSlice,
  upsertSingleMemory,
  deduplicateMemoryStore,
} from "./server_memory";
import { Memory } from "./src/lib/memoryTypes";
import {
  checkRateLimit,
  clearAdminSessionCookie,
  clearAuthFailures,
  createAdminSessionToken,
  getAdminSessionInfo,
  isRequestAdmin,
  isUsingDefaultPin,
  recordAuthFailure,
  requireAdmin,
  setAdminSessionCookie,
  verifyAdminCredential,
} from "./server_auth";
import {
  AVAILABLE_LIVE_VOICES,
  FEMALE_LIVE_VOICE_IDS,
  ServerPersonaMode,
  appendSessionSummary,
  buildLiveSystemInstruction,
  loadCharacterConfig,
  loadSessionSummaries,
  saveCharacterConfig,
} from "./server_character";
import {
  BoldChatMessage,
  getBoldProviderStatus,
  runBoldTurn,
  runBoldTurnStream,
} from "./server_bold_pipeline";
import {
  initDelilahDatabase,
  hydrateDatabaseFromCloud,
  dbStartConversation,
  dbEndConversation,
  dbLogMessage,
  dbSearchEverything,
  dbGetStats,
  dbGetRecentConversations,
  dbGetConversationMessages,
  dbDeleteConversation,
  dbExportFullBackup,
} from "./server_db";
import { cloudSaveCharacterConfig } from "./server_cloud_sync";
import {
  getManagedEnvSummary,
  testConfiguredApis,
  updateManagedEnv,
} from "./server_env";

dotenv.config();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
});

/**
 * Blocks private/loopback/link-local addresses to prevent SSRF on /api/proxy & /api/web-proxy.
 */
function isBlockedProxyTarget(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return true;
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "0.0.0.0" ||
      host === "::1" ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

async function startServer() {
  async function generateContentWithFallback(aiInstance: GoogleGenAI, params: any): Promise<any> {
    const models = ["gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-flash-latest", "gemini-3.1-flash-lite"];
    let lastError: any = null;

    for (const modelName of models) {
      try {
        const response = await aiInstance.models.generateContent({
          ...params,
          model: modelName,
        });
        if (response) return response;
      } catch (err: any) {
        lastError = err;
        console.warn(`[Gemini API Model ${modelName} Error]:`, err?.message || err);
        continue;
      }
    }
    throw lastError;
  }

  await ensureMemoryStoreInitialized();
  loadCharacterConfig();

  const downloadsDir = path.join(process.cwd(), "downloads");
  if (!fs.existsSync(downloadsDir)) {
    fs.mkdirSync(downloadsDir, { recursive: true });
  }

  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: "15mb" }));

  // ==========================================
  // HEALTH & SERVER-SIDE ADMIN AUTH (USER vs ADMIN MODE)
  // ==========================================

  app.get("/api/health", (req, res) => {
    const cfg = loadCharacterConfig();
    res.json({
      status: "ok",
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== "MY_GEMINI_API_KEY"),
      boldStatus: getBoldProviderStatus(cfg),
    });
  });

  app.get("/api/auth/session", (req, res) => {
    res.json(getAdminSessionInfo(req));
  });

  app.post("/api/auth/unlock", (req, res) => {
    const clientIp = req.ip || req.socket.remoteAddress || "unknown";
    const rate = checkRateLimit(clientIp);
    if (!rate.allowed) {
      return res.status(429).json({
        success: false,
        error: `Too many failed attempts. Try again in ${rate.retryAfterSec}s.`,
      });
    }

    const credential = String(req.body?.credential || req.body?.pin || req.body?.password || "");
    if (!verifyAdminCredential(credential)) {
      recordAuthFailure(clientIp);
      return res.status(401).json({
        success: false,
        error: "Invalid Admin PIN or Password.",
      });
    }

    clearAuthFailures(clientIp);
    const { token, expiresAt } = createAdminSessionToken();
    setAdminSessionCookie(res, token, req);

    return res.json({
      success: true,
      isAdmin: true,
      mode: "admin",
      expiresAt,
      token,
    });
  });

  app.post("/api/auth/lock", (req, res) => {
    clearAdminSessionCookie(res);
    res.json({
      success: true,
      isAdmin: false,
      mode: "user",
    });
  });

  // ==========================================
  // CHARACTER BIBLE & ADMIN BOLD CONFIG
  // ==========================================

  app.get("/api/character", async (req, res) => {
    const isAdmin = isRequestAdmin(req);
    let config = loadCharacterConfig();

    if (!isAdmin) {
      return res.json({
        isAdmin: false,
        config: {
          assistantName: config.assistantName,
          liveVoice: config.liveVoice,
          voiceCuteness: config.voiceCuteness,
          affectiveDialog: config.affectiveDialog,
          userModeGreeting: config.userModeGreeting,
        },
        availableVoices: AVAILABLE_LIVE_VOICES,
      });
    }

    // Keep Render & localhost in sync: pull latest character_config from Supabase if newer
    try {
      const remote = await hydrateDatabaseFromCloud();
      if (remote.characterConfig && remote.characterConfig.updatedAt) {
        const remoteTs = Date.parse(remote.characterConfig.updatedAt) || 0;
        const localTs = Date.parse(config.updatedAt || "") || 0;
        if (remoteTs > localTs) {
          config = saveCharacterConfig(remote.characterConfig, { skipCloudSync: true });
        }
      }
    } catch {}

    return res.json({
      isAdmin: true,
      config,
      availableVoices: AVAILABLE_LIVE_VOICES,
      boldStatus: getBoldProviderStatus(config),
      recentSessions: loadSessionSummaries(),
    });
  });

  app.put("/api/character", requireAdmin, async (req, res) => {
    try {
      const allowedFields = [
        "assistantName",
        "ownerName",
        "ownerNickname",
        "liveVoice",
        "voiceCuteness",
        "affectiveDialog",
        "userModeGreeting",
        "boldSystemPrompt",
        "boldSlangStyle",
        "boldCustomWords",
        "boldEngine",
        "boldLlmModel",
        "boldTtsProvider",
        "boldVoiceId",
      ] as const;

      const patch: Record<string, any> = {};
      for (const field of allowedFields) {
        if (req.body[field] !== undefined) {
          patch[field] = req.body[field];
        }
      }

      const updated = saveCharacterConfig(patch, { skipCloudSync: true });
      await cloudSaveCharacterConfig(updated).catch(() => {});
      res.json({
        success: true,
        config: updated,
        boldStatus: getBoldProviderStatus(updated),
      });
    } catch (e: any) {
      res.status(500).json({ error: e.message || "Failed saving character config." });
    }
  });

  // ==========================================
  // ADMIN-ONLY LIVE .ENV API KEY MANAGEMENT
  // ==========================================

  app.get("/api/admin/env", requireAdmin, (req, res) => {
    const config = loadCharacterConfig();
    res.json({
      fields: getManagedEnvSummary(),
      boldStatus: getBoldProviderStatus(config),
    });
  });

  app.put("/api/admin/env", requireAdmin, (req, res) => {
    try {
      const updates = req.body?.updates || {};
      const clearKeys = Array.isArray(req.body?.clearKeys) ? req.body.clearKeys : [];
      const fields = updateManagedEnv(updates, clearKeys);
      const config = loadCharacterConfig();
      res.json({
        success: true,
        fields,
        config,
        boldStatus: getBoldProviderStatus(config),
      });
    } catch (e: any) {
      res.status(500).json({ success: false, error: e.message || "Failed saving .env configuration." });
    }
  });

  app.post("/api/admin/test-apis", requireAdmin, async (req, res) => {
    try {
      const results = await testConfiguredApis();
      res.json({ success: true, results });
    } catch (e: any) {
      res.status(500).json({ success: false, error: e.message || "Failed testing APIs." });
    }
  });

  // Voice Preview Endpoint so Admin can audition Gemini / ElevenLabs / Fish voices with 1 click
  app.post("/api/voice-preview", requireAdmin, async (req, res) => {
    try {
      const {
        provider = "gemini",
        voiceId = "Aoede",
        sampleText = "কী রে আদনান! তোর মাথা ঠিক আছে? আমি ডার্ক ডেলাইলা, আমার ভয়েস এখন কেমন লাগছে?",
      } = req.body || {};

      const isBanglaSample = /[\u0980-\u09FF]/.test(sampleText);

      if (provider === "elevenlabs" && process.env.ELEVENLABS_API_KEY) {
        const modelId = isBanglaSample ? "eleven_v3" : (process.env.ELEVENLABS_MODEL_ID || "eleven_v3");
        const r = await fetch(
          `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`,
          {
            method: "POST",
            headers: {
              "xi-api-key": process.env.ELEVENLABS_API_KEY,
              "Content-Type": "application/json",
              Accept: "audio/mpeg",
            },
            body: JSON.stringify({
              text: sampleText,
              model_id: modelId,
              voice_settings: { stability: 0.38, similarity_boost: 0.84, style: 0.68 },
            }),
          }
        );
        if (!r.ok) {
          throw new Error(`ElevenLabs preview HTTP ${r.status}`);
        }
        const buf = Buffer.from(await r.arrayBuffer());
        return res.json({ audio: buf.toString("base64"), mimeType: "audio/mpeg" });
      }

      if (provider === "fish" && process.env.FISH_AUDIO_API_KEY) {
        const payload: any = { text: sampleText, format: "mp3", mp3_bitrate: 128 };
        if (voiceId) payload.reference_id = voiceId;
        const r = await fetch("https://api.fish.audio/v1/tts", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${process.env.FISH_AUDIO_API_KEY}`,
            "Content-Type": "application/json",
            model: "s2.1-pro-free",
          },
          body: JSON.stringify(payload),
        });
        if (!r.ok) throw new Error(`Fish Audio preview HTTP ${r.status}`);
        const buf = Buffer.from(await r.arrayBuffer());
        return res.json({ audio: buf.toString("base64"), mimeType: "audio/mpeg" });
      }

      // Default: Gemini Expressive Bangla/English Voice Preview
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) return res.status(400).json({ error: "GEMINI_API_KEY missing" });
      const ai = new GoogleGenAI({ apiKey });
      for (const m of ["gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts", "gemini-2.5-flash-preview-tts"]) {
        try {
          const resp = await ai.models.generateContent({
            model: m,
            contents: [
              {
                parts: [
                  {
                    text: `Speak naturally in an expressive realistic human female voice with natural Bangladeshi Bangla & English pronunciation: ${sampleText}`,
                  },
                ],
              },
            ],
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voiceId || "Aoede" } } },
            },
          });
          const b64 = resp.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
          if (b64) {
            return res.json({ audio: b64, mimeType: "audio/pcm", sampleRate: 24000 });
          }
        } catch {
          continue;
        }
      }
      throw new Error("Could not synthesize Gemini voice preview.");
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "Voice preview failed" });
    }
  });

  // ==========================================
  // ADMIN-ONLY "BOLD" MODE EMOTIONAL VOICE & CHAT PIPELINE
  // ==========================================

  // Streaming NDJSON BOLD endpoint — sends transcript (~250ms), reply (~500ms), and live audio chunks (~900ms)!
  app.post("/api/bold/stream", requireAdmin, upload.single("audio"), async (req, res) => {
    res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    if (typeof (res as any).flushHeaders === "function") {
      (res as any).flushHeaders();
    }

    const writeEvent = (obj: any) => {
      try {
        res.write(JSON.stringify(obj) + "\n");
      } catch {}
    };

    try {
      const config = loadCharacterConfig();
      const memories = await loadMemories();

      let history: BoldChatMessage[] = [];
      if (typeof req.body?.history === "string") {
        try {
          history = JSON.parse(req.body.history);
        } catch {}
      } else if (Array.isArray(req.body?.history)) {
        history = req.body.history;
      }

      const textInput = typeof req.body?.text === "string" ? req.body.text : "";
      const audioBuffer = req.file?.buffer;
      const audioMimeType = req.file?.mimetype || req.body?.mimeType || "audio/wav";

      let capturedUserText = textInput.trim();
      const boldDayConvId = `bold-${new Date().toISOString().slice(0, 10)}`;

      await runBoldTurnStream({
        text: textInput,
        audioBuffer,
        audioMimeType,
        history,
        config,
        memories,
        onEvent: (ev) => {
          writeEvent(ev);
          if (ev.type === "transcript" && ev.text) {
            capturedUserText = ev.text.trim();
          }
          if (ev.type === "reply") {
            try {
              if (capturedUserText) {
                dbLogMessage({
                  conversationId: boldDayConvId,
                  role: "user",
                  persona: "bold",
                  content: capturedUserText,
                });
              }
              if (ev.displayText) {
                dbLogMessage({
                  conversationId: boldDayConvId,
                  role: "assistant",
                  persona: "bold",
                  content: ev.displayText,
                  emotion: ev.emotion,
                });
              }
            } catch {}
          }
        },
      });
    } catch (err: any) {
      console.error("[BOLD Stream Error]:", err?.message || err);
      writeEvent({ type: "error", error: err?.message || "BOLD Mode stream failed." });
    } finally {
      try {
        res.end();
      } catch {}
    }
  });

  // ============================================================================
  // PERMANENT SQLITE DATABASE API (Admin-Only — Full Memories & Chat History!)
  // ============================================================================
  app.get("/api/db/stats", requireAdmin, (_req, res) => {
    try {
      res.json(dbGetStats());
    } catch (e: any) {
      res.status(500).json({ error: e.message || "Failed reading DB stats." });
    }
  });

  app.get("/api/db/conversations", requireAdmin, (req, res) => {
    try {
      const limit = Math.min(Number(req.query.limit) || 30, 100);
      res.json({ conversations: dbGetRecentConversations(limit), stats: dbGetStats() });
    } catch (e: any) {
      res.status(500).json({ error: e.message || "Failed loading conversations." });
    }
  });

  app.get("/api/db/conversations/:id/messages", requireAdmin, (req, res) => {
    try {
      const messages = dbGetConversationMessages(String(req.params.id));
      res.json({ messages });
    } catch (e: any) {
      res.status(500).json({ error: e.message || "Failed loading conversation messages." });
    }
  });

  app.delete("/api/db/conversations/:id", requireAdmin, (req, res) => {
    try {
      const deleted = dbDeleteConversation(String(req.params.id));
      res.json({ success: deleted, stats: dbGetStats() });
    } catch (e: any) {
      res.status(500).json({ error: e.message || "Failed deleting conversation." });
    }
  });

  app.get("/api/db/search", requireAdmin, (req, res) => {
    try {
      const q = String(req.query.q || "").trim();
      const results = dbSearchEverything(q, 20);
      res.json(results);
    } catch (e: any) {
      res.status(500).json({ error: e.message || "Failed searching database." });
    }
  });

  app.get("/api/db/export", requireAdmin, (_req, res) => {
    try {
      const backup = dbExportFullBackup();
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="delilah-database-backup-${new Date().toISOString().slice(0, 10)}.json"`
      );
      res.send(JSON.stringify(backup, null, 2));
    } catch (e: any) {
      res.status(500).json({ error: e.message || "Failed exporting database." });
    }
  });

  app.post("/api/bold/chat", requireAdmin, upload.single("audio"), async (req, res) => {
    try {
      const config = loadCharacterConfig();
      const memories = await loadMemories();

      let history: BoldChatMessage[] = [];
      if (typeof req.body?.history === "string") {
        try {
          history = JSON.parse(req.body.history);
        } catch {}
      } else if (Array.isArray(req.body?.history)) {
        history = req.body.history;
      }

      const textInput = typeof req.body?.text === "string" ? req.body.text : "";
      const audioBuffer = req.file?.buffer;
      const audioMimeType = req.file?.mimetype || req.body?.mimeType || "audio/webm";

      const result = await runBoldTurn({
        text: textInput,
        audioBuffer,
        audioMimeType,
        history,
        config,
        memories,
      });

      res.json({
        success: true,
        ...result,
      });
    } catch (err: any) {
      console.error("[BOLD Chat Error]:", err?.message || err);
      res.status(500).json({
        success: false,
        error: err?.message || "BOLD Mode request failed.",
      });
    }
  });

  app.use("/downloads", express.static(downloadsDir));

  // ==========================================
  // MEMORY REST API ENDPOINTS (PRIVATE TO ADMIN MODE)
  // ==========================================

  app.get("/api/memories", async (req, res) => {
    try {
      // Protect private owner recollections from public User Mode visitors
      if (!isRequestAdmin(req)) {
        return res.json([]);
      }
      const memories = await loadMemories();
      res.json(memories);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/memories/snap", requireAdmin, async (req, res) => {
    try {
      const { imageBase64 } = req.body;
      if (!imageBase64) {
        return res.status(400).json({ error: "imageBase64 parameter is required." });
      }

      const timestampFormatted = new Date().toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
      });

      let summaryText = `Visual snapshot captured at ${timestampFormatted}.`;
      const currentApiKey = process.env.GEMINI_API_KEY || "";

      if (currentApiKey && currentApiKey !== "MY_GEMINI_API_KEY") {
        try {
          const ai = new GoogleGenAI({
            apiKey: currentApiKey,
            httpOptions: { headers: { "User-Agent": "aistudio-build" } },
          });

          const cleanBase64 = imageBase64.includes(",")
            ? imageBase64.split(",")[1].trim()
            : imageBase64.trim();

          const response = await generateContentWithFallback(ai, {
            contents: [
              {
                role: "user",
                parts: [
                  {
                    inlineData: {
                      mimeType: "image/jpeg",
                      data: cleanBase64,
                    },
                  },
                  {
                    text: "Analyze this capture concisely in 1-2 factual declarative sentences without conversational filler.",
                  },
                ],
              },
            ],
          });

          const description = response.text?.trim();
          if (description) {
            summaryText = description;
          }
        } catch (visionErr: any) {
          console.error("[Screen Snap Vision Error]:", visionErr?.message || visionErr);
        }
      }

      const fullMemoryText = `📸 [Visual Memory - ${timestampFormatted}]: ${summaryText}`;

      if (currentApiKey && currentApiKey !== "MY_GEMINI_API_KEY") {
        const { memories: updatedList, targetMemory } = await upsertSingleMemory(currentApiKey, "project", fullMemoryText);
        return res.status(201).json({ memory: targetMemory, memories: updatedList });
      } else {
        const memories = await loadMemories();
        const timestamp = new Date().toISOString();
        const newMemory: Memory = {
          id: Math.random().toString(36).substring(2, 11),
          category: "project",
          text: fullMemoryText,
          createdAt: timestamp,
          updatedAt: timestamp,
        };
        memories.push(newMemory);
        await saveMemories(memories);
        return res.status(201).json({ memory: newMemory, memories });
      }
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/memories", requireAdmin, async (req, res) => {
    try {
      const { category, text } = req.body;
      if (!category || !text || !String(text).trim()) {
        return res.status(400).json({ error: "Category and text parameters are required." });
      }
      const validCategories = ["identity", "preference", "goal", "project", "relationship", "emotional", "behavior"];
      const safeCategory = validCategories.includes(category) ? category : "identity";
      const cleanText = String(text).trim();

      // Manual Admin saves are always deterministic & immediate (never silently dropped by an LLM!)
      const memories = await loadMemories();
      const timestamp = new Date().toISOString();
      const existing = memories.find((m) => m.text.toLowerCase().trim() === cleanText.toLowerCase());
      if (existing) {
        existing.category = safeCategory;
        existing.updatedAt = timestamp;
        await saveMemories(memories);
        return res.status(200).json({ success: true, memory: existing, memories });
      }

      const newMemory: Memory = {
        id: Math.random().toString(36).substring(2, 11),
        category: safeCategory,
        text: cleanText,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      memories.push(newMemory);
      await saveMemories(memories);
      return res.status(201).json({ success: true, memory: newMemory, memories });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.put("/api/memories/:id", requireAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      const { category, text } = req.body;
      let memories = await loadMemories();
      const index = memories.findIndex((m) => m.id === id);
      if (index === -1) {
        return res.status(404).json({ error: "Memory not found" });
      }
      memories[index] = {
        ...memories[index],
        category: category || memories[index].category,
        text: text !== undefined ? String(text).trim() : memories[index].text,
        updatedAt: new Date().toISOString(),
      };
      await saveMemories(memories);
      res.json({ success: true, memory: memories[index], memories });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.delete("/api/memories/:id", requireAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      let memories = await loadMemories();
      const before = memories.length;
      memories = memories.filter((m) => m.id !== id);
      if (memories.length === before) {
        return res.status(404).json({ error: "Memory not found" });
      }
      await saveMemories(memories);
      res.json({ success: true, memories });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/memories/import", requireAdmin, async (req, res) => {
    try {
      const { memories: importedItems, mode = "merge" } = req.body;
      if (!Array.isArray(importedItems)) {
        return res.status(400).json({ error: "Invalid payload format. Expected an array of memories." });
      }

      const existingMemories = mode === "replace" ? [] : await loadMemories();
      const existingIds = new Set(existingMemories.map((m) => m.id));
      const existingTexts = new Set(existingMemories.map((m) => m.text.toLowerCase().trim()));

      const timestamp = new Date().toISOString();
      const validCategories = ["identity", "preference", "goal", "project", "relationship", "emotional", "behavior"];

      const newItems: Memory[] = [];
      for (const raw of importedItems) {
        if (!raw || typeof raw.text !== "string" || !raw.text.trim()) continue;

        const cleanText = raw.text.trim();
        if (mode === "merge" && existingTexts.has(cleanText.toLowerCase())) {
          continue;
        }

        const cat = validCategories.includes(raw.category) ? raw.category : "identity";
        const id = raw.id && !existingIds.has(raw.id) ? raw.id : Math.random().toString(36).substring(2, 11);

        const memItem: Memory = {
          id,
          category: cat as any,
          text: cleanText,
          createdAt: raw.createdAt || timestamp,
          updatedAt: raw.updatedAt || timestamp,
        };

        newItems.push(memItem);
        existingIds.add(id);
        existingTexts.add(cleanText.toLowerCase());
      }

      const finalMemories = [...existingMemories, ...newItems];
      await saveMemories(finalMemories);
      res.json({ success: true, memories: finalMemories });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ==========================================
  // FILE PROCESSING PIPELINE ENDPOINTS
  // ==========================================

  app.post("/api/upload-analyze", upload.single("file"), async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ success: false, error: "No file was uploaded." });
      }

      const { originalname, buffer, mimetype } = req.file;
      const ext = path.extname(originalname).toLowerCase();
      let rawText = "";
      let dataPreview: any[] = [];

      if (ext === ".xlsx" || ext === ".xls" || mimetype.includes("spreadsheet") || mimetype.includes("excel")) {
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(buffer as any);
        const worksheet = workbook.worksheets[0];

        if (worksheet) {
          const rows: any[] = [];
          let headers: string[] = [];

          worksheet.eachRow((row, rowNumber) => {
            const rowValues = Array.isArray(row.values)
              ? row.values.slice(1).map((v) => (v && typeof v === "object" && "result" in v ? (v as any).result : v ?? ""))
              : [];

            if (rowNumber === 1) {
              headers = rowValues.map((h) => String(h || `Col_${Math.random().toString(36).substring(2, 6)}`));
            } else {
              const rowObj: Record<string, any> = {};
              headers.forEach((h, idx) => {
                rowObj[h] = rowValues[idx] !== undefined ? String(rowValues[idx]) : "";
              });
              rows.push(rowObj);
            }
          });

          dataPreview = rows.slice(0, 10);
          rawText =
            `Spreadsheet Sheet Name: "${worksheet.name}" (${rows.length} total rows):\n` +
            `Headers: ${headers.join(", ")}\n` +
            `Sample Data Rows:\n` +
            JSON.stringify(rows.slice(0, 15), null, 2);
        } else {
          rawText = "Empty Excel spreadsheet workbook.";
        }
      } else if (ext === ".docx" || ext === ".doc" || mimetype.includes("word")) {
        const result = await mammoth.extractRawText({ buffer });
        rawText = result.value || "No readable text found in document.";
      } else {
        rawText = buffer.toString("utf-8");
        if (ext === ".csv" || mimetype.includes("csv")) {
          const lines = rawText.split("\n").filter((l) => l.trim());
          if (lines.length > 0) {
            const headers = lines[0].split(",").map((h) => h.trim().replace(/^"|"$/g, ""));
            const sampleRows = lines.slice(1, 10).map((line) => {
              const vals = line.split(",").map((v) => v.trim().replace(/^"|"$/g, ""));
              const obj: Record<string, string> = {};
              headers.forEach((h, i) => {
                obj[h] = vals[i] || "";
              });
              return obj;
            });
            dataPreview = sampleRows;
          }
        }
      }

      let analysis = "File extracted successfully. Clean structure detected.";
      let issuesFound = false;

      const currentApiKey = process.env.GEMINI_API_KEY || "";
      if (currentApiKey && currentApiKey !== "MY_GEMINI_API_KEY") {
        try {
          const ai = new GoogleGenAI({
            apiKey: currentApiKey,
            httpOptions: { headers: { "User-Agent": "aistudio-build" } },
          });

          const isDataFile =
            ext === ".xlsx" || ext === ".xls" || ext === ".csv" || mimetype.includes("spreadsheet") || mimetype.includes("excel");

          const promptText = `You are DELILAH, a warm, intelligent AI companion. You are reviewing an uploaded file named "${originalname}" (file type: ${ext || "text"}).

RAW FILE CONTENT:
${rawText.slice(0, 8000)}

Instructions:
${
  isDataFile
    ? `
1. This is a structured spreadsheet/data file. Perform a data audit: provide a concise 2-sentence summary of the dataset.
2. Identify any formatting errors, bad or missing values, typos, or schema anomalies.
3. State clearly how to fix or correct the data.
`
    : `
1. This is a text/document note. Maintain your warm, caring, empathetic AI companion persona (DELILAH).
2. If this is a personal, creative, or conversational text note, respond warmly, conversationally, and empathetically in 2-3 sentences.
3. Only report typos or formatting issues if it is a technical/code document or specifically requested.
`
}`;

          const response = await generateContentWithFallback(ai, {
            contents: [{ role: "user", parts: [{ text: promptText }] }],
          });

          if (response && response.text) {
            analysis = response.text.trim();
            issuesFound = isDataFile ? /error|missing|issue|invalid|incorrect|fix|problem|anomaly/i.test(analysis) : false;
          }
        } catch (aiErr: any) {
          console.warn("[File Analyze AI Error]:", aiErr.message);
        }
      }

      res.json({
        success: true,
        filename: originalname,
        fileType: ext.replace(".", "") || "txt",
        rawText,
        analysis,
        issuesFound,
        dataPreview,
      });
    } catch (err: any) {
      console.error("[Upload Analyze Route Error]:", err);
      res.status(500).json({ success: false, error: err.message || "Failed analyzing file." });
    }
  });

  app.post("/api/generate-file", async (req, res) => {
    try {
      const { type = "xlsx", filename = "generated_data", data, content } = req.body;

      const cleanType = String(type).toLowerCase().replace(".", "");
      const cleanFilenameBase =
        String(filename)
          .replace(/\.[^/.]+$/, "")
          .replace(/[^a-zA-Z0-9_-]/g, "_")
          .replace(/^_+|_+$/g, "") || "delilah_file";
      const timestampStr = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const extStr = cleanType === "excel" ? "xlsx" : cleanType;
      const finalFilename = `${cleanFilenameBase}_${timestampStr}.${extStr}`;

      const filePath = path.join(downloadsDir, finalFilename);

      let rowCount = 0;
      let dataPreview: any[] = [];

      if (cleanType === "xlsx" || cleanType === "xls") {
        const workbook = new ExcelJS.Workbook();
        workbook.creator = "DELILAH AI Assistant";
        workbook.created = new Date();

        const worksheet = workbook.addWorksheet("DELILAH Data");

        if (Array.isArray(data) && data.length > 0) {
          dataPreview = data.slice(0, 5);
          rowCount = data.length;

          const firstRow = data[0];
          const keys = typeof firstRow === "object" && firstRow !== null ? Object.keys(firstRow) : ["Data"];

          worksheet.columns = keys.map((key) => ({
            header: key.toUpperCase(),
            key,
            width: Math.max(key.length + 5, 18),
          }));

          const headerRow = worksheet.getRow(1);
          headerRow.font = { name: "Arial", size: 11, bold: true, color: { argb: "FFFFFFFF" } };
          headerRow.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: "FF0F172A" },
          };
          headerRow.alignment = { vertical: "middle", horizontal: "center" };

          data.forEach((item) => {
            if (typeof item === "object" && item !== null) {
              worksheet.addRow(item);
            } else {
              worksheet.addRow({ Data: String(item) });
            }
          });

          worksheet.eachRow((row) => {
            row.eachCell((cell) => {
              cell.border = {
                top: { style: "thin", color: { argb: "FF334155" } },
                left: { style: "thin", color: { argb: "FF334155" } },
                bottom: { style: "thin", color: { argb: "FF334155" } },
                right: { style: "thin", color: { argb: "FF334155" } },
              };
            });
          });
        } else if (content) {
          const lines = String(content).split("\n").filter((l) => l.trim());
          rowCount = lines.length;
          worksheet.columns = [{ header: "CONTENT", key: "content", width: 50 }];
          lines.forEach((l) => worksheet.addRow({ content: l }));
        } else {
          worksheet.columns = [{ header: "DELILAH REPORT", key: "text", width: 35 }];
          worksheet.addRow({ text: "Generated by DELILAH AI Voice Assistant." });
          rowCount = 1;
        }

        await workbook.xlsx.writeFile(filePath);
      } else if (cleanType === "csv") {
        let csvContent = "";
        if (Array.isArray(data) && data.length > 0) {
          rowCount = data.length;
          dataPreview = data.slice(0, 5);
          const keys = Object.keys(data[0]);
          csvContent += keys.join(",") + "\n";
          data.forEach((item) => {
            const rowVals = keys.map((k) => {
              const val = item[k] !== undefined ? String(item[k]) : "";
              return val.includes(",") ? `"${val.replace(/"/g, '""')}"` : val;
            });
            csvContent += rowVals.join(",") + "\n";
          });
        } else {
          csvContent = content || "DELILAH AI Generated CSV Report";
        }
        fs.writeFileSync(filePath, csvContent, "utf-8");
      } else {
        let textContent = content || "";
        if (!textContent && Array.isArray(data)) {
          textContent = data
            .map((d) =>
              typeof d === "object"
                ? Object.entries(d)
                    .map(([k, v]) => `${k}: ${v}`)
                    .join(" | ")
                : String(d)
            )
            .join("\n");
        }
        if (!textContent) {
          textContent = "DELILAH AI Generated Document Report.";
        }
        rowCount = textContent.split("\n").length;
        fs.writeFileSync(filePath, textContent, "utf-8");
      }

      const stats = fs.statSync(filePath);
      const downloadUrl = `/downloads/${encodeURIComponent(finalFilename)}`;

      res.json({
        success: true,
        file: {
          id: Math.random().toString(36).substring(2, 11),
          name: finalFilename,
          type: cleanType as any,
          size: stats.size,
          createdAt: new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true }),
          downloadUrl,
          rowCount,
          dataPreview,
        },
      });
    } catch (err: any) {
      console.error("[Generate File Error]:", err);
      res.status(500).json({ success: false, error: err.message || "Failed generating file." });
    }
  });

  app.post(["/api/process-file-update", "/api/fix-file"], async (req, res) => {
    try {
      const {
        originalFileContent = "",
        latestUserVoiceCommand = "",
        filename = "Updated_Note.txt",
        fileType = "txt",
        rawText = "",
        analysis = "",
        dataPreview,
      } = req.body;

      const currentApiKey = process.env.GEMINI_API_KEY || "";
      if (!currentApiKey || currentApiKey === "MY_GEMINI_API_KEY") {
        return res.status(400).json({ error: "Gemini API key is required" });
      }

      const ai = new GoogleGenAI({
        apiKey: currentApiKey,
        httpOptions: { headers: { "User-Agent": "aistudio-build" } },
      });

      const cleanExt = (fileType || filename.split(".").pop() || "txt").toLowerCase().replace(".", "");
      const isTxt = cleanExt === "txt" || cleanExt === "text" || cleanExt === "doc" || cleanExt === "docx";
      const isCsv = cleanExt === "csv";

      const effectiveOriginalContent = originalFileContent || rawText || (dataPreview ? JSON.stringify(dataPreview) : "");
      const effectiveCommand = latestUserVoiceCommand || analysis || "Apply required modifications and fixes to the text.";

      const systemInstruction = `You are a raw data file processor. Output ONLY the final, updated raw text with zero conversational filler, markdown fences, or headers.`;

      const promptText = `
ORIGINAL FILE CONTENT:
${effectiveOriginalContent || "Empty file content"}

USER MODIFICATION REQUEST / COMMAND:
${effectiveCommand}

Output ONLY the raw updated file content.`;

      let rawOutput = "";
      try {
        const response = await generateContentWithFallback(ai, {
          contents: [{ role: "user", parts: [{ text: promptText }] }],
          config: { systemInstruction },
        });
        rawOutput = (response?.text || "").trim();
      } catch (genErr: any) {
        console.warn("[Process File Update] Fallback text modification:", genErr.message);
        const cmdText = String(effectiveCommand).trim();
        const origText = String(effectiveOriginalContent).trim();
        const addMatch = cmdText.match(/add\s+(?:the\s+name\s+)?["']?([^"'\n]+)["']?/i);
        if (addMatch && addMatch[1]) {
          const toAdd = addMatch[1].replace(/to the note|to note|to text|to file/i, "").trim();
          rawOutput = origText ? `${origText} ${toAdd}` : toAdd;
        } else {
          rawOutput = origText;
        }
      }

      rawOutput = rawOutput
        .replace(/^```[a-z]*\n?/i, "")
        .replace(/\n?```$/i, "")
        .replace(/^(Original Note|Delilah's Response|My Response|Updated Note|Response|Note):\s*\n?/gi, "")
        .trim();

      const intentRegex = /\[FILE_INTENT:\s*({[\s\S]*?})\]/i;
      const match = rawOutput.match(intentRegex);
      let extractedContent = rawOutput;

      if (match && match[1]) {
        try {
          const parsed = JSON.parse(match[1]);
          if (parsed && parsed.content) {
            extractedContent = parsed.content;
          }
        } catch {}
      }

      extractedContent = extractedContent
        .replace(/^```[a-z]*\n?/i, "")
        .replace(/\n?```$/i, "")
        .replace(/^(Original Note|Delilah's Response|My Response|Updated Note|Response|Note):\s*\n?/gi, "")
        .trim();

      const baseName = filename.replace(/\.[^/.]+$/, "");
      const finalFilename = `Delilah_Updated_${baseName}.${cleanExt}`;

      const fileIntent = {
        type: isTxt ? "txt" : isCsv ? "csv" : "xlsx",
        filename: finalFilename,
        content: extractedContent,
      };

      res.json({
        success: true,
        rawContent: extractedContent,
        fileIntent,
      });
    } catch (err: any) {
      console.error("[Process File Update Error]:", err);
      res.status(500).json({ success: false, error: err.message || "Failed processing file update." });
    }
  });

  // ==========================================
  // SSRF-SAFE SCRAPER, WEB PROXY & YOUTUBE SEARCH
  // ==========================================

  app.get("/api/proxy", async (req, res) => {
    try {
      const url = req.query.url as string;
      if (!url) {
        return res.status(400).json({ error: "Missing 'url' parameter." });
      }
      if (isBlockedProxyTarget(url)) {
        return res.status(403).json({ error: "Access to local or private network addresses is blocked." });
      }

      const response = await fetch(url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        },
      });

      if (!response.ok) {
        throw new Error(`Scraper failed to load page: status ${response.status}`);
      }

      const html = await response.text();
      const titleMatch = html.match(/<title>(.*?)<\/title>/i);
      const title = titleMatch ? titleMatch[1].trim() : "";

      const headings: string[] = [];
      for (const match of html.matchAll(/<h([1-3])\b[^>]*>(.*?)<\/h\1>/gi)) {
        const text = match[2].replace(/<[^>]*>/g, "").trim();
        if (text && text.length > 3 && text.length < 120 && !headings.includes(text)) {
          headings.push(text);
        }
      }

      const links: { text: string; href: string }[] = [];
      for (const match of html.matchAll(/<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>(.*?)<\/a>/gi)) {
        let href = match[1].trim();
        const text = match[2].replace(/<[^>]*>/g, "").trim();
        if (text && text.length > 2 && text.length < 100) {
          if (href.startsWith("/")) {
            try {
              const u = new URL(url);
              href = `${u.protocol}//${u.host}${href}`;
            } catch {}
          }
          if (href.startsWith("http://") || href.startsWith("https://")) {
            links.push({ text, href });
          }
        }
      }

      const paragraphs: string[] = [];
      for (const match of html.matchAll(/<p\b[^>]*>(.*?)<\/p>/gi)) {
        const text = match[1].replace(/<[^>]*>/g, "").trim();
        if (text && text.length > 25 && text.length < 600 && !paragraphs.includes(text)) {
          paragraphs.push(text);
        }
      }

      const buttons: string[] = [];
      for (const match of html.matchAll(/<button\b[^>]*>(.*?)<\/button>/gi)) {
        const text = match[1].replace(/<[^>]*>/g, "").trim();
        if (text && text.length > 1 && text.length < 60 && !buttons.includes(text)) {
          buttons.push(text);
        }
      }

      res.json({
        url,
        title,
        headings: headings.slice(0, 15),
        links: links.filter((l) => !l.href.includes("javascript:")).slice(0, 30),
        buttons: buttons.slice(0, 15),
        paragraphs: paragraphs.slice(0, 12),
      });
    } catch (err: any) {
      res.status(500).json({ error: `Scraper error: ${err.message}` });
    }
  });

  app.get("/api/web-proxy", async (req, res) => {
    let targetUrl = "";
    try {
      const urlParam = req.query.url as string;
      if (!urlParam) {
        return res.status(400).send("DELILAH Web Proxy Error: Missing target 'url' parameter");
      }

      targetUrl = urlParam.trim();
      if (targetUrl.startsWith("/")) {
        return res.status(400).send(`DELILAH Web Proxy Error: Relative paths are not supported (${targetUrl}).`);
      }

      try {
        if (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://")) {
          targetUrl = "https://" + targetUrl;
        }
        const parsed = new URL(targetUrl);
        if (!parsed.hostname || !parsed.hostname.includes(".")) {
          throw new Error("Missing or invalid domain name extension.");
        }
      } catch {
        return res.status(400).send(`DELILAH Web Proxy Error: Invalid URL specified: "${urlParam}".`);
      }

      if (isBlockedProxyTarget(targetUrl)) {
        return res.status(403).send("DELILAH Web Proxy Error: Access to private/local network hosts is blocked.");
      }

      let response: globalThis.Response;
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 12000);
        response = await fetch(targetUrl, {
          redirect: "follow",
          signal: controller.signal,
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
            Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
            "Accept-Language": "en-US,en;q=0.9",
          },
        });
        clearTimeout(timeoutId);
      } catch (fetchErr: any) {
        return res.status(502).send(`DELILAH Web Proxy Error: Unable to fetch "${targetUrl}". Details: ${fetchErr.message}`);
      }

      // Use actual post-redirect URL so relative links & assets resolve properly!
      const finalUrl = response.url && !isBlockedProxyTarget(response.url) ? response.url : targetUrl;

      if (!response.ok) {
        return res
          .status(response.status)
          .send(`DELILAH Web Proxy Error: Server returned status ${response.status} (${response.statusText})`);
      }

      const contentType = response.headers.get("content-type") || "";
      if (!contentType.includes("text/html") && !contentType.includes("application/xhtml+xml")) {
        const arrayBuffer = await response.arrayBuffer();
        res.setHeader("Content-Type", contentType || "application/octet-stream");
        return res.send(Buffer.from(arrayBuffer));
      }

      let htmlContents = await response.text();

      // Strip embedded meta CSP / X-Frame-Options tags that block our iframe & click interceptor
      htmlContents = htmlContents
        .replace(/<meta[^>]+http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/gi, "")
        .replace(/<meta[^>]+http-equiv\s*=\s*["']?x-frame-options["']?[^>]*>/gi, "")
        .replace(/<base\b[^>]*>/gi, "");

      const escapedFinalUrl = finalUrl.replace(/"/g, "&quot;");
      const baseUrlTag = `<base href="${escapedFinalUrl}" />`;
      const interceptorScript = `
        <script>
          (function() {
            var __DELILAH_BASE__ = ${JSON.stringify(finalUrl)};
            function resolveAgainstTarget(rawHref) {
              try {
                return new URL(rawHref, __DELILAH_BASE__).href;
              } catch (err) {
                return rawHref;
              }
            }
            document.addEventListener('click', function(e) {
              var target = e.target;
              var anchor = target && target.closest ? target.closest('a') : null;
              if (anchor) {
                var href = anchor.getAttribute('href');
                if (href && !href.startsWith('#') && !href.startsWith('javascript:') && !href.startsWith('mailto:')) {
                  e.preventDefault();
                  e.stopPropagation();
                  var resolvedUrl = resolveAgainstTarget(href);
                  window.parent.postMessage({ type: 'NAVIGATE', url: resolvedUrl }, '*');
                }
              }
            }, true);
            document.addEventListener('submit', function(e) {
              var form = e.target;
              if (form && form.tagName === 'FORM') {
                e.preventDefault();
                try {
                  var formData = new FormData(form);
                  var params = new URLSearchParams();
                  formData.forEach(function(value, key) {
                    if (typeof value === 'string') params.append(key, value);
                  });
                  var actionAttr = form.getAttribute('action') || __DELILAH_BASE__;
                  var actionUrl = resolveAgainstTarget(actionAttr);
                  if (!form.method || form.method.toLowerCase() === 'get') {
                    actionUrl += (actionUrl.indexOf('?') !== -1 ? '&' : '?') + params.toString();
                  }
                  window.parent.postMessage({ type: 'NAVIGATE', url: actionUrl }, '*');
                } catch (err) {}
              }
            }, true);
            window.alert = function() {};
            window.confirm = function() { return true; };
            window.open = function(url) {
              if (url) window.parent.postMessage({ type: 'NAVIGATE', url: resolveAgainstTarget(url) }, '*');
              return null;
            };
          })();
        </script>
      `;

      const headRegex = /<head\b[^>]*>/i;
      if (headRegex.test(htmlContents)) {
        htmlContents = htmlContents.replace(headRegex, (match) => `${match}\n${baseUrlTag}\n${interceptorScript}`);
      } else {
        htmlContents = `${baseUrlTag}\n${interceptorScript}\n${htmlContents}`;
      }

      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("X-DELILAH-Proxied", "true");
      res.removeHeader("X-Frame-Options");
      res.removeHeader("Content-Security-Policy");
      res.status(200).send(htmlContents);
    } catch (e: any) {
      res.status(500).send(`DELILAH Web Proxy Error: ${e.message}`);
    }
  });

  // Helper: decode JSON-escaped Unicode strings (e.g. \u0026 -> &)
  function decodeYtString(str: string): string {
    try {
      return JSON.parse(`"${str.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`);
    } catch {
      return str
        .replace(/\\u0026/g, "&")
        .replace(/\\u003c/g, "<")
        .replace(/\\u003e/g, ">")
        .replace(/\\"/g, '"');
    }
  }

  async function fetchYouTubeVideos(query: string, limit: number = 14) {
    const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&hl=en`;
    const response = await fetch(searchUrl, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        "Accept-Language": "en-US,en;q=0.9",
      },
    });
    const html = await response.text();

    const videoList: any[] = [];
    const seen = new Set<string>();

    // Primary: Parse full ytInitialData JSON reliably by locating the assignment boundary
    const marker = "var ytInitialData = ";
    const startIdx = html.indexOf(marker);
    if (startIdx !== -1) {
      const jsonStart = startIdx + marker.length;
      const scriptEnd = html.indexOf("</script>", jsonStart);
      if (scriptEnd !== -1) {
        let candidate = html.slice(jsonStart, scriptEnd).trim();
        if (candidate.endsWith(";")) candidate = candidate.slice(0, -1);
        try {
          const data = JSON.parse(candidate);
          const sections =
            data?.contents?.twoColumnSearchResultRenderer?.primaryContents?.sectionListRenderer?.contents || [];
          for (const sec of sections) {
            const items = sec?.itemSectionRenderer?.contents || [];
            for (const item of items) {
              const vr = item?.videoRenderer;
              if (vr?.videoId && !seen.has(vr.videoId)) {
                seen.add(vr.videoId);
                videoList.push({
                  videoId: vr.videoId,
                  title: vr.title?.runs?.[0]?.text || vr.title?.simpleText || "YouTube Video",
                  thumbnail: `https://i.ytimg.com/vi/${vr.videoId}/hqdefault.jpg`,
                  author:
                    vr.ownerText?.runs?.[0]?.text ||
                    vr.longBylineText?.runs?.[0]?.text ||
                    vr.shortBylineText?.runs?.[0]?.text ||
                    "YouTube",
                  duration: vr.lengthText?.simpleText || "LIVE",
                  views: vr.shortViewCountText?.simpleText || vr.viewCountText?.simpleText || "",
                  published: vr.publishedTimeText?.simpleText || "",
                });
              }
            }
          }
        } catch {}
      }
    }

    // Secondary regex extractor if YouTube changes wrapper structure
    if (videoList.length === 0) {
      const blockRegex =
        /"videoRenderer":\{"videoId":"([a-zA-Z0-9_-]{11})"[\s\S]{0,1400}?"title":\{"runs":\[\{"text":"([^"]+)"\}/g;
      for (const m of html.matchAll(blockRegex)) {
        const vId = m[1];
        if (!seen.has(vId)) {
          seen.add(vId);
          videoList.push({
            videoId: vId,
            title: decodeYtString(m[2]),
            thumbnail: `https://i.ytimg.com/vi/${vId}/hqdefault.jpg`,
            author: "YouTube",
            duration: "",
            views: "",
          });
        }
      }
    }

    return videoList.slice(0, limit);
  }

  app.get("/api/youtube-search", async (req, res) => {
    try {
      const query = String(req.query.q || "").trim();
      if (!query) {
        return res.status(400).json({ error: "Missing query q" });
      }
      const results = await fetchYouTubeVideos(query, 15);
      res.setHeader("Cache-Control", "public, max-age=60");
      res.status(200).json({ results });
    } catch (err: any) {
      res.status(500).json({ error: err.message, results: [] });
    }
  });

  // Real, zero-CAPTCHA, zero-quota live Web Search API (DuckDuckGo Instant Answer + Wikipedia + Google News RSS + YouTube)
  app.get("/api/web-search", async (req, res) => {
    try {
      const query = String(req.query.q || "").trim();
      if (!query) {
        return res.status(400).json({ error: "Missing query q" });
      }

      const ua = {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        "Accept-Language": "en-US,en;q=0.9",
      };

      const decodeHtml = (s: string) =>
        s
          .replace(/<!\[CDATA\[|\]\]>/g, "")
          .replace(/<[^>]+>/g, " ")
          .replace(/&amp;/g, "&")
          .replace(/&quot;/g, '"')
          .replace(/&#39;|&apos;/g, "'")
          .replace(/&lt;/g, "<")
          .replace(/&gt;/g, ">")
          .replace(/\s+/g, " ")
          .trim();

      const [ddgRes, wikiRes, newsRes, ytRes] = await Promise.allSettled([
        fetch(
          `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`,
          { headers: ua }
        ).then((r) => r.json()),
        fetch(
          `https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=6&srsearch=${encodeURIComponent(query)}`,
          { headers: ua }
        ).then((r) => r.json()),
        fetch(
          `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`,
          { headers: ua }
        ).then((r) => r.text()),
        fetchYouTubeVideos(query, 6),
      ]);

      let instantAnswer: { heading: string; text: string; url: string; source: string; image?: string } | null = null;
      const webResults: Array<{ title: string; url: string; snippet: string; source: string; type: "web" | "news" | "wiki" }> = [];

      if (ddgRes.status === "fulfilled" && ddgRes.value) {
        const d = ddgRes.value;
        if (d.AbstractText) {
          instantAnswer = {
            heading: d.Heading || query,
            text: d.AbstractText,
            url: d.AbstractURL || "",
            source: d.AbstractSource || "Instant Answer",
            image: d.Image ? (d.Image.startsWith("http") ? d.Image : `https://duckduckgo.com${d.Image}`) : undefined,
          };
        }
        if (Array.isArray(d.RelatedTopics)) {
          for (const topic of d.RelatedTopics.slice(0, 4)) {
            if (topic?.Text && topic?.FirstURL) {
              webResults.push({
                title: topic.Text.split(" - ")[0].slice(0, 90),
                url: topic.FirstURL,
                snippet: topic.Text,
                source: "DuckDuckGo",
                type: "web",
              });
            }
          }
        }
      }

      if (wikiRes.status === "fulfilled" && Array.isArray(wikiRes.value?.query?.search)) {
        for (const w of wikiRes.value.query.search) {
          webResults.push({
            title: w.title,
            url: `https://en.wikipedia.org/wiki/${encodeURIComponent(String(w.title).replace(/ /g, "_"))}`,
            snippet: decodeHtml(w.snippet || ""),
            source: "Wikipedia",
            type: "wiki",
          });
        }
      }

      const newsResults: Array<{ title: string; url: string; source: string; pubDate: string }> = [];
      if (newsRes.status === "fulfilled" && typeof newsRes.value === "string") {
        const xml = newsRes.value;
        const itemRegex =
          /<item>[\s\S]*?<title>([\s\S]*?)<\/title>[\s\S]*?<link>([\s\S]*?)<\/link>[\s\S]*?(?:<pubDate>([\s\S]*?)<\/pubDate>)?[\s\S]*?(?:<source[^>]*>([\s\S]*?)<\/source>)?[\s\S]*?<\/item>/gi;
        for (const m of xml.matchAll(itemRegex)) {
          if (newsResults.length >= 6) break;
          newsResults.push({
            title: decodeHtml(m[1]),
            url: m[2].trim(),
            pubDate: m[3] ? m[3].replace(/\s*GMT$/i, "").trim() : "",
            source: m[4] ? decodeHtml(m[4]) : "News",
          });
        }
      }

      const videos = ytRes.status === "fulfilled" && Array.isArray(ytRes.value) ? ytRes.value : [];

      res.setHeader("Cache-Control", "public, max-age=45");
      res.json({
        query,
        instantAnswer,
        webResults,
        newsResults,
        videos,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Search failed", webResults: [], newsResults: [], videos: [] });
    }
  });

  app.post("/api/tts", async (req, res) => {
    try {
      const { text, voice } = req.body;
      if (!text || typeof text !== "string") {
        return res.status(400).json({ error: "Missing required 'text' parameter." });
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
        return res.status(500).json({ error: "GEMINI_API_KEY is missing from environment." });
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { "User-Agent": "aistudio-build" } },
      });

      const rawVoice = String(voice || loadCharacterConfig().liveVoice || "Aoede");
      const voiceName = (FEMALE_LIVE_VOICE_IDS as readonly string[]).includes(rawVoice) ? rawVoice : "Aoede";
      let response: any = null;
      const ttsModels = [
        "gemini-3.8-flash-lite-tts",
        "gemini-3.8-flash-tts",
        "gemini-3.1-flash-tts-preview",
        "gemini-2.5-flash-preview-tts",
      ];
      let lastTtsError: any = null;

      for (const ttsModel of ttsModels) {
        try {
          response = await ai.models.generateContent({
            model: ttsModel,
            contents: [{ parts: [{ text }] }],
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: { prebuiltVoiceConfig: { voiceName } },
              },
              systemInstruction:
                "You are DELILAH's expressive bilingual speech synthesizer. Speak fluently and emotionally in English and Bangla (Bengali) with natural human prosody.",
            },
          });
          if (response) break;
        } catch (ttsErr: any) {
          lastTtsError = ttsErr;
          continue;
        }
      }

      if (!response) {
        throw lastTtsError || new Error("No audio data returned from Gemini TTS models.");
      }

      const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!base64Audio) {
        throw new Error("No audio data returned from Gemini TTS model.");
      }

      res.json({ audio: base64Audio, mimeType: "audio/pcm", sampleRate: 24000 });
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed generating speech via Gemini API." });
    }
  });

  // ==========================================
  // HTTP SERVER & REAL-TIME /live WEBSOCKET
  // ==========================================

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (request, socket, head) => {
    try {
      const url = request.url || "";
      if (url === "/live" || url.startsWith("/live?") || url.startsWith("/live/")) {
        wss.handleUpgrade(request, socket, head, (ws) => {
          wss.emit("connection", ws, request);
        });
      }
    } catch (e) {
      console.error("[Upgrade Handler Error]:", e);
    }
  });

  wss.on("connection", async (clientWs, request) => {
    const isAdmin = isRequestAdmin(request);
    const reqUrl = new URL(request.url || "/live", `http://${request.headers.host || "localhost"}`);
    const requestedPersona = (reqUrl.searchParams.get("persona") || "standard") as ServerPersonaMode;
    const validPersonas: ServerPersonaMode[] = ["standard", "analyst", "creative", "casual", "bold"];
    let activePersona: ServerPersonaMode = validPersonas.includes(requestedPersona) ? requestedPersona : "standard";

    // Hard server-side guard: public User Mode can NEVER load BOLD mode
    if (!isAdmin && activePersona === "bold") {
      activePersona = "standard";
    }

    const config = loadCharacterConfig();
    const rawRequestedVoice = String(reqUrl.searchParams.get("voice") || config.liveVoice || "Aoede");
    // Enforce strictly female prebuilt voice so a male voice can never be loaded
    const requestedVoice = (FEMALE_LIVE_VOICE_IDS as readonly string[]).includes(rawRequestedVoice)
      ? rawRequestedVoice
      : "Aoede";

    console.log(`[DELILAH Live] Client connected | Mode: ${isAdmin ? "ADMIN" : "USER"} | Persona: ${activePersona} | Voice: ${requestedVoice}`);

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
      clientWs.send(
        JSON.stringify({
          type: "error",
          error: "GEMINI_API_KEY is not configured yet. Add your key in .env and restart the server to awaken live voice.",
        })
      );
      clientWs.close();
      return;
    }

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { "User-Agent": "aistudio-build" } },
      });

      clientWs.send(JSON.stringify({ type: "status", status: "connecting_gemini" }));

      const memories = isAdmin ? await loadMemories() : [];
      const finalInstructions = buildLiveSystemInstruction({
        isAdmin,
        persona: activePersona,
        memories,
        config,
      });

      let dialogueHistory: { role: string; text: string }[] = [];
      let currentModelResponseText = "";
      let currentUserTurnText = "";
      const dbConversationId = isAdmin ? dbStartConversation("admin", activePersona) : null;

      const functionDeclarations: any[] = [
        {
          name: "browserOpen",
          description: "Opens a designated website URL inside DELILAH's web agent console.",
          parameters: {
            type: Type.OBJECT,
            properties: {
              url: { type: Type.STRING, description: "Website address, e.g. youtube.com, wikipedia.org." },
            },
            required: ["url"],
          },
        },
        {
          name: "browserSearch",
          description: "Enters a search query inside the active website or Bing/YouTube.",
          parameters: {
            type: Type.OBJECT,
            properties: {
              query: { type: Type.STRING, description: "Search query text." },
            },
            required: ["query"],
          },
        },
        {
          name: "browserClick",
          description: "Clicks a target button, link, or video item inside the active webpage.",
          parameters: {
            type: Type.OBJECT,
            properties: {
              selector: { type: Type.STRING, description: "Target selector or video ID." },
              description: { type: Type.STRING, description: "Friendly label of the element." },
            },
            required: ["selector"],
          },
        },
        {
          name: "browserMediaControl",
          description: "Controls video/audio playback on YouTube.",
          parameters: {
            type: Type.OBJECT,
            properties: {
              action: {
                type: Type.STRING,
                enum: ["play", "pause", "volume", "fullscreen", "exit_fullscreen", "mute", "unmute", "skip"],
              },
              value: { type: Type.INTEGER, description: "Volume percentage (0-100)." },
            },
            required: ["action"],
          },
        },
        {
          name: "browserScroll",
          description: "Scrolls the active webpage up or down.",
          parameters: {
            type: Type.OBJECT,
            properties: {
              direction: { type: Type.STRING, enum: ["up", "down"] },
              amount: { type: Type.INTEGER },
            },
          },
        },
        {
          name: "browserType",
          description: "Types text into the active input element.",
          parameters: {
            type: Type.OBJECT,
            properties: { text: { type: Type.STRING } },
            required: ["text"],
          },
        },
        {
          name: "browserGoBack",
          description: "Navigates back in browser history.",
          parameters: { type: Type.OBJECT, properties: {} },
        },
        {
          name: "browserTabAction",
          description: "Opens, closes, or switches browser tabs.",
          parameters: {
            type: Type.OBJECT,
            properties: {
              action: { type: Type.STRING, enum: ["new", "close", "switch"] },
              tabId: { type: Type.STRING },
              url: { type: Type.STRING },
            },
            required: ["action"],
          },
        },
        {
          name: "changeBackground",
          description: "Changes DELILAH's visual atmosphere theme color.",
          parameters: {
            type: Type.OBJECT,
            properties: {
              color: {
                type: Type.STRING,
                description: "violet, crimson, emerald, celestial, gold, rose, charcoal",
              },
            },
            required: ["color"],
          },
        },
      ];

      if (isAdmin) {
        functionDeclarations.push(
          {
            name: "saveCustomMemory",
            description: "Saves an important durable fact about Adnan to persistent memory.",
            parameters: {
              type: Type.OBJECT,
              properties: {
                category: {
                  type: Type.STRING,
                  enum: ["identity", "preference", "goal", "project", "relationship", "emotional", "behavior"],
                },
                text: { type: Type.STRING, description: "Precise third-person statement." },
              },
              required: ["category", "text"],
            },
          },
          {
            name: "recallPastConversations",
            description:
              "Searches DELILAH's permanent SQLite database (all past conversations and memories with Adnan) by keyword or topic. Call this whenever Adnan asks if you remember something you talked about earlier or on a previous day.",
            parameters: {
              type: Type.OBJECT,
              properties: {
                query: {
                  type: Type.STRING,
                  description: "Topic, keyword, name, or phrase to search in past talks and memories.",
                },
              },
              required: ["query"],
            },
          }
        );
      }

      const buildAttemptConfig = (
        instructions: string,
        affective: boolean,
        resumptionHandle?: string
      ): any => ({
        responseModalities: [Modality.AUDIO],
        speechConfig: {
          voiceConfig: { prebuiltVoiceConfig: { voiceName: requestedVoice } },
        },
        systemInstruction: instructions,
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        // Unlimited session duration (prevents Gemini Live's 2-10 minute auto-cutoff!)
        contextWindowCompression: { slidingWindow: {} },
        // Seamless server-side session resumption if Google ever refreshes the backend socket
        sessionResumption: resumptionHandle ? { handle: resumptionHandle } : {},
        // Prevent short thinking pauses or soft background noise from splitting 1 sentence into 2 replies
        realtimeInputConfig: {
          automaticActivityDetection: {
            startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_LOW,
            endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_LOW,
            silenceDurationMs: 850,
          },
        },
        tools: [{ functionDeclarations }],
        ...(affective ? { enableAffectiveDialog: true } : {}),
      });

      let session: any = null;
      let sessionReady = false;
      let clientClosed = false;
      let isReconnectingUpstream = false;
      let upstreamRecoveryCount = 0;
      let latestResumptionHandle: string | undefined = undefined;
      let activeSessionId = 0;
      let turnSawOutputTranscription = false;
      const earlyClientFrames: any[] = [];

      // Keep browser/proxy WebSocket alive cleanly (prevents idle disconnects on hosted apps / iOS)
      const wsPingInterval = setInterval(() => {
        if (clientWs.readyState === 1) {
          try { clientWs.ping(); } catch {}
        }
      }, 25000);

      const forwardClientFrame = (msg: any) => {
        if (!session || !sessionReady) {
          if (msg.type === "text" || msg.type === "context") {
            earlyClientFrames.push(msg);
          }
          return;
        }
        try {
          if (msg.audio) {
            session.sendRealtimeInput({
              audio: { data: msg.audio, mimeType: "audio/pcm;rate=16000" },
            });
          } else if (msg.type === "video" && msg.video) {
            session.sendRealtimeInput({
              video: { data: msg.video, mimeType: "image/jpeg" },
            });
          } else if (msg.type === "context" && msg.text) {
            // Silent background context update (e.g. Memory Shell edits) -> turnComplete: false so DELILAH doesn't randomly speak!
            try {
              if (typeof (session as any).sendClientContent === "function") {
                (session as any).sendClientContent({
                  turns: [{ role: "user", parts: [{ text: msg.text }] }],
                  turnComplete: false,
                });
              }
            } catch {}
          } else if (msg.type === "movie_cue" && msg.text) {
            // Hidden Movie Night companion cue -> prompts DELILAH to speak naturally about the movie without cluttering user captions/memory
            try {
              if (typeof (session as any).sendClientContent === "function") {
                (session as any).sendClientContent({
                  turns: [{ role: "user", parts: [{ text: msg.text }] }],
                  turnComplete: true,
                });
              } else {
                session.sendRealtimeInput({ text: msg.text });
              }
            } catch {}
          } else if (msg.type === "text" && msg.text) {
            try {
              if (typeof (session as any).sendClientContent === "function") {
                (session as any).sendClientContent({
                  turns: [{ role: "user", parts: [{ text: msg.text }] }],
                  turnComplete: true,
                });
              } else {
                session.sendRealtimeInput({ text: msg.text });
              }
            } catch {
              try {
                session.sendRealtimeInput({ text: msg.text });
              } catch {}
            }
          } else if (msg.type === "toolResponse") {
            session.sendToolResponse({
              functionResponses: [
                {
                  name: msg.name,
                  response: { output: msg.output },
                  id: msg.id,
                },
              ],
            });
          }
        } catch (e) {
          console.error("[DELILAH Live] Frame forward error:", e);
        }
      };

      // Register listener IMMEDIATELY so no client frames are ever missed during handshake!
      clientWs.on("message", (rawMsg) => {
        try {
          forwardClientFrame(JSON.parse(rawMsg.toString()));
        } catch {}
      });

      const handleLiveMessage = (message: LiveServerMessage) => {
        if (!sessionReady) return;

        // Track Google's live session resumption handle so upstream refreshes keep the exact conversation!
        const newHandle = (message as any)?.sessionResumptionUpdate?.newHandle;
        if (newHandle) {
          latestResumptionHandle = newHandle;
        }

        // Proactively refresh upstream session BEFORE Google's goAway deadline (zero mic drop!)
        if ((message as any)?.goAway && !clientClosed && !isReconnectingUpstream) {
          console.log("[DELILAH Live] Received goAway notice — proactively refreshing upstream session silently...");
          reconnectUpstreamSession("goAway");
          return;
        }

        // Native audio output transcription (preferred over part.text so captions NEVER duplicate!)
        const outTrx = (message.serverContent as any)?.outputTranscription?.text;
        if (outTrx && clientWs.readyState === 1) {
          turnSawOutputTranscription = true;
          clientWs.send(JSON.stringify({ type: "transcription", role: "model", text: outTrx }));
          currentModelResponseText += outTrx;
        }

        // Iterate ALL parts; strictly skip internal model thinking (part.thought === true)!
        const parts = message.serverContent?.modelTurn?.parts || [];
        for (const part of parts) {
          if ((part as any)?.thought) continue;
          const audio = (part as any)?.inlineData?.data;
          if (audio && clientWs.readyState === 1) {
            clientWs.send(JSON.stringify({ type: "audio", audio }));
          }
          const partText = (part as any)?.text;
          if (
            partText &&
            !turnSawOutputTranscription &&
            !partText.trim().startsWith("**") &&
            clientWs.readyState === 1
          ) {
            clientWs.send(JSON.stringify({ type: "transcription", role: "model", text: partText }));
            currentModelResponseText += partText;
          }
        }

        // Native audio input transcription (user spoken words)
        const inTrx =
          (message.serverContent as any)?.inputTranscription?.text ||
          (message.serverContent as any)?.userTurn?.parts?.[0]?.text;
        if (inTrx && clientWs.readyState === 1) {
          clientWs.send(JSON.stringify({ type: "transcription", role: "user", text: inTrx }));
          dialogueHistory.push({ role: "user", text: inTrx });
          currentUserTurnText += (currentUserTurnText ? " " : "") + String(inTrx).trim();
        }

        if (message.serverContent?.interrupted && clientWs.readyState === 1) {
          turnSawOutputTranscription = false;
          clientWs.send(JSON.stringify({ type: "interrupted" }));
        }

        if (message.serverContent?.turnComplete && clientWs.readyState === 1) {
          turnSawOutputTranscription = false;
          clientWs.send(JSON.stringify({ type: "turnComplete" }));

          if (isAdmin && dbConversationId && currentUserTurnText.trim()) {
            try {
              dbLogMessage({
                conversationId: dbConversationId,
                role: "user",
                persona: activePersona,
                content: currentUserTurnText.trim(),
              });
            } catch {}
            currentUserTurnText = "";
          }

          if (currentModelResponseText.trim()) {
            const finalReply = currentModelResponseText.trim();
            dialogueHistory.push({ role: "model", text: finalReply });
            if (isAdmin && dbConversationId) {
              try {
                dbLogMessage({
                  conversationId: dbConversationId,
                  role: "assistant",
                  persona: activePersona,
                  content: finalReply,
                });
              } catch {}
            }
            currentModelResponseText = "";
          }

          if (isAdmin && dialogueHistory.length >= 4 && dialogueHistory.length % 4 === 0) {
            (async () => {
              try {
                const updated = await processConversationSlice(apiKey, dialogueHistory);
                if (updated && clientWs.readyState === 1) {
                  clientWs.send(JSON.stringify({ type: "memory_sync", memories: updated }));
                }
              } catch (err) {
                console.error("[Memory Sync] Consolidation error:", err);
              }
            })();
          }
        }

        if (message.toolCall?.functionCalls) {
          for (const fc of message.toolCall.functionCalls) {
            if (fc.name === "saveCustomMemory" && isAdmin) {
              (async () => {
                let toolOutput: any = { result: "Memory saved." };
                try {
                  const args = fc.args as any;
                  const cleanText = String(args?.text || "").trim();
                  const validCats = ["identity", "preference", "goal", "project", "relationship", "emotional", "behavior"];
                  const safeCat = validCats.includes(args?.category) ? args.category : "identity";
                  if (cleanText) {
                    // Instant local save (< 5ms!) so Live voice NEVER stalls waiting on an LLM deduplication call
                    const current = await loadMemories();
                    const norm = cleanText.toLowerCase();
                    const dup = current.find(
                      (m) => m.text.toLowerCase().trim() === norm || m.text.toLowerCase().includes(norm)
                    );
                    if (!dup) {
                      const ts = new Date().toISOString();
                      current.push({
                        id: Math.random().toString(36).substring(2, 11),
                        category: safeCat as any,
                        text: cleanText,
                        createdAt: ts,
                        updatedAt: ts,
                      });
                      await saveMemories(current);
                      if (clientWs.readyState === 1) {
                        clientWs.send(JSON.stringify({ type: "memory_sync", memories: current }));
                      }
                      toolOutput = { result: "Memory saved instantly." };
                    } else {
                      toolOutput = { result: "Memory already known." };
                    }
                  }
                } catch (err) {
                  console.error("saveCustomMemory failed:", err);
                  toolOutput = { result: "Memory could not be saved right now." };
                } finally {
                  try {
                    session?.sendToolResponse({
                      functionResponses: [
                        {
                          name: fc.name,
                          response: { output: toolOutput },
                          id: fc.id,
                        },
                      ],
                    });
                  } catch {}
                }
              })();
            } else if (fc.name === "recallPastConversations" && isAdmin) {
              try {
                const query = String((fc.args as any)?.query || "").trim();
                const found = dbSearchEverything(query, 8, activePersona === "bold" ? "bold" : "non_bold");
                const memLines = found.memories.map((m) => `[Memory:${m.category}] ${m.text}`);
                const msgLines = found.messages.map((m) => {
                  const when = new Date(m.createdAt).toLocaleString("en-US", {
                    month: "short",
                    day: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                  });
                  return `[${when} • ${m.role === "user" ? config.ownerName : "DELILAH"}]: ${m.content.slice(0, 180)}`;
                });
                const summary =
                  memLines.length === 0 && msgLines.length === 0
                    ? `No past records found for "${query}".`
                    : [...memLines, ...msgLines].join("\n");
                session?.sendToolResponse({
                  functionResponses: [
                    {
                      name: fc.name,
                      response: { output: { result: summary } },
                      id: fc.id,
                    },
                  ],
                });
              } catch (err) {
                console.error("recallPastConversations failed:", err);
                try {
                  session?.sendToolResponse({
                    functionResponses: [
                      {
                        name: fc.name,
                        response: { output: { result: "Database search temporarily unavailable." } },
                        id: fc.id,
                      },
                    ],
                  });
                } catch {}
              }
            } else if (clientWs.readyState === 1) {
              clientWs.send(
                JSON.stringify({
                  type: "toolCall",
                  callId: fc.id,
                  name: fc.name,
                  args: fc.args,
                })
              );
            }
          }
        }
      };

      const liveAttempts: Array<{ model: string; apiVersion?: string; affective: boolean }> = [
        { model: "gemini-4-live", affective: false },
        { model: "gemini-3.1-flash-live-preview", affective: false },
        { model: "gemini-2.5-flash-native-audio-latest", affective: false },
        { model: "gemini-2.5-flash-native-audio-preview-12-2025", affective: false },
      ];

      const connectUpstreamSession = async (instructions: string, resumptionHandle?: string): Promise<any> => {
        let lastLiveError: any = null;
        const mySessionId = ++activeSessionId;

        for (const attempt of liveAttempts) {
          try {
            const attemptAi = new GoogleGenAI({
              apiKey,
              httpOptions: {
                ...(attempt.apiVersion ? { apiVersion: attempt.apiVersion } : {}),
                headers: { "User-Agent": "aistudio-build" },
              },
            });

            const attemptConfig = buildAttemptConfig(instructions, attempt.affective, resumptionHandle);

            const verifiedSession = await new Promise<any>((resolve, reject) => {
              let settled = false;
              let localSession: any = null;

              const timer = setTimeout(() => {
                if (!settled) {
                  settled = true;
                  try { localSession?.close(); } catch {}
                  reject(new Error(`Timeout waiting for setupComplete on ${attempt.model}`));
                }
              }, 5000);

              attemptAi.live
                .connect({
                  model: attempt.model,
                  config: attemptConfig,
                  callbacks: {
                    onmessage: (msg: LiveServerMessage) => {
                      if (mySessionId !== activeSessionId) return;
                      if (!settled && (msg as any).setupComplete) {
                        settled = true;
                        clearTimeout(timer);
                        sessionReady = true;
                        resolve(localSession);
                        return;
                      }
                      handleLiveMessage(msg);
                    },
                    onerror: (err: any) => {
                      console.warn(`[DELILAH Live] Error on ${attempt.model}:`, err?.message || err);
                      if (!settled) {
                        settled = true;
                        clearTimeout(timer);
                        reject(err instanceof Error ? err : new Error(String(err?.message || err)));
                      }
                    },
                    onclose: (ev: any) => {
                      const reason = ev?.reason || "";
                      const code = ev?.code || "";
                      if (!settled) {
                        settled = true;
                        clearTimeout(timer);
                        reject(new Error(`Closed during setup (${code}): ${reason}`));
                        return;
                      }
                      if (mySessionId !== activeSessionId) return;
                      console.log(`[DELILAH Live] Gemini upstream closed (${code} ${reason})`);
                      // If client is still connected, transparently recover upstream WITHOUT turning off mic!
                      if (!clientClosed && clientWs.readyState === 1) {
                        reconnectUpstreamSession(`upstream_close_${code}`);
                      }
                    },
                  },
                })
                .then((s) => {
                  localSession = s;
                })
                .catch((err) => {
                  if (!settled) {
                    settled = true;
                    clearTimeout(timer);
                    reject(err);
                  }
                });
            });

            if (verifiedSession) {
              console.log(
                `[DELILAH Live] Setup verified & live with ${attempt.model} (resumed=${Boolean(resumptionHandle)})`
              );
              return verifiedSession;
            }
          } catch (liveErr: any) {
            lastLiveError = liveErr;
            console.warn(`[DELILAH Live] Attempt ${attempt.model} failed:`, liveErr?.message || liveErr);
            // If a stale resumption handle failed, retry cleanly without the handle
            if (resumptionHandle) {
              resumptionHandle = undefined;
              latestResumptionHandle = undefined;
            }
            continue;
          }
        }
        throw lastLiveError || new Error("Failed to connect to Gemini Live API with supported models.");
      };

      const reconnectUpstreamSession = async (reason: string) => {
        if (clientClosed || isReconnectingUpstream || clientWs.readyState !== 1) return;
        if (upstreamRecoveryCount >= 6) {
          console.warn("[DELILAH Live] Max upstream recoveries reached; notifying client.");
          if (clientWs.readyState === 1) {
            clientWs.send(JSON.stringify({ type: "status", status: "session_closed" }));
          }
          return;
        }

        isReconnectingUpstream = true;
        upstreamRecoveryCount++;
        sessionReady = false;
        const oldSession = session;

        try {
          console.log(`[DELILAH Live] Transparent upstream recovery #${upstreamRecoveryCount} (${reason}) — keeping client mic ON!`);
          const freshMemories = isAdmin ? await loadMemories() : [];
          let refreshedInstructions = buildLiveSystemInstruction({
            isAdmin,
            persona: activePersona,
            memories: freshMemories,
            config: loadCharacterConfig(),
          });

          // Carry over the recent turns so conversation continuity feels 100% seamless even without a resumption handle!
          if (dialogueHistory.length > 0) {
            const recentSnippet = dialogueHistory
              .slice(-8)
              .map((d) => `${d.role === "user" ? (isAdmin ? config.ownerName : "User") : "DELILAH"}: ${d.text}`)
              .join("\n");
            refreshedInstructions += `\n\n=== ACTIVE ONGOING CONVERSATION CONTEXT (CONTINUE SEAMLESSLY WITHOUT RE-GREETING) ===\n${recentSnippet}\n========================================================================`;
          }

          const newSession = await connectUpstreamSession(refreshedInstructions, latestResumptionHandle);
          session = newSession;
          try { oldSession?.close(); } catch {}
          upstreamRecoveryCount = 0; // Reset counter after successful recovery!
          console.log("[DELILAH Live] Transparent recovery succeeded — conversation continues seamlessly!");
        } catch (err: any) {
          console.error("[DELILAH Live] Upstream recovery failed:", err?.message || err);
          if (clientWs.readyState === 1) {
            clientWs.send(JSON.stringify({ type: "status", status: "session_closed" }));
          }
        } finally {
          isReconnectingUpstream = false;
        }
      };

      session = await connectUpstreamSession(finalInstructions);

      clientWs.send(JSON.stringify({ type: "status", status: "connected" }));

      // Flush any early queued text/context frames sent during setup
      while (earlyClientFrames.length > 0) {
        const frame = earlyClientFrames.shift();
        if (frame) forwardClientFrame(frame);
      }

      clientWs.on("close", () => {
        clientClosed = true;
        clearInterval(wsPingInterval);
        console.log("[DELILAH Live] Client disconnected");
        try {
          session?.close();
        } catch {}

        // Save compact rolling continuity summary + finalize SQLite conversation after admin calls
        if (isAdmin) {
          let sliceText: string | undefined;
          if (dialogueHistory.length >= 2) {
            sliceText = dialogueHistory
              .slice(-6)
              .map((d) => `${d.role === "user" ? config.ownerName : "DELILAH"}: ${d.text}`)
              .join(" | ")
              .slice(0, 400);
            if (dialogueHistory.length >= 4) {
              appendSessionSummary(activePersona, sliceText);
            }
          }
          if (dbConversationId) {
            try {
              if (currentUserTurnText.trim()) {
                dbLogMessage({
                  conversationId: dbConversationId,
                  role: "user",
                  persona: activePersona,
                  content: currentUserTurnText.trim(),
                });
              }
              dbEndConversation(dbConversationId, sliceText);
            } catch {}
          }
        }
      });
    } catch (err: any) {
      console.error("[DELILAH Live] Connection error:", err);
      clientWs.send(
        JSON.stringify({
          type: "error",
          error: `Could not connect to Gemini Live: ${err.message || err}`,
        })
      );
      clientWs.close();
    }
  });

  // Static assets with browser caching for lightweight iOS Safari loads
  app.use(
    "/assets",
    express.static(path.join(process.cwd(), "assets"), {
      maxAge: "7d",
    })
  );

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  initDelilahDatabase();
  const cloudInit = await hydrateDatabaseFromCloud();
  if (cloudInit.characterConfig) {
    saveCharacterConfig(cloudInit.characterConfig, { skipCloudSync: true });
  }
  const dbStats = dbGetStats();

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`\n=======================================================`);
    console.log(`✨ DELILAH AI Assistant Server Running!`);
    console.log(`🌐 Local URL: http://localhost:${PORT}`);
    console.log(`🗄️  Database: ${dbStats.engine} (${dbStats.memoryCount} memories • ${dbStats.messageCount} messages • ${dbStats.conversationCount} sessions)`);
    console.log(`☁️  Cloud Sync: ${dbStats.cloudSync}`);
    console.log(
      isUsingDefaultPin()
        ? `🔐 Admin PIN: 2468 (default — set ADMIN_PIN / ADMIN_PASSWORD in .env before hosting!)`
        : `🔐 Admin Auth: Custom ADMIN_PIN / ADMIN_PASSWORD loaded from environment`
    );
    console.log(`=======================================================\n`);
  });
}

startServer().catch((error) => {
  console.error("Failed to start server startup sequence:", error);
});
