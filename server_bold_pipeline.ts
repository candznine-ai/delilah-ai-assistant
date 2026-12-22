import { GoogleGenAI, Modality } from "@google/genai";
import { CharacterConfig } from "./server_character";
import { Memory } from "./src/lib/memoryTypes";

export type BoldEmotion =
  | "idle"
  | "happy"
  | "excited"
  | "curious"
  | "thinking"
  | "proud"
  | "sad"
  | "confused"
  | "surprised"
  | "embarrassed"
  | "playful"
  | "angry"
  | "flirty";

export interface BoldChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface BoldChatResult {
  transcript?: string;
  rawText: string;
  displayText: string;
  emotion: BoldEmotion;
  audioBase64: string | null;
  audioMimeType: string | null;
  sampleRate?: number;
  llmProvider: string;
  ttsProvider: string;
  latencyMs: number;
  notice?: string;
}

export function getBoldProviderStatus(config: CharacterConfig) {
  const hasBoldLlm = Boolean(process.env.BOLD_LLM_API_KEY || process.env.OPENROUTER_API_KEY);
  const hasGroqStt = Boolean(process.env.GROQ_API_KEY);
  const hasOpenAiStt = Boolean(process.env.OPENAI_API_KEY);
  const hasElevenLabs = Boolean(process.env.ELEVENLABS_API_KEY);
  const hasFishAudio = Boolean(process.env.FISH_AUDIO_API_KEY);
  const hasGemini = Boolean(process.env.GEMINI_API_KEY);

  return {
    llm: {
      configured: hasBoldLlm,
      provider: hasBoldLlm
        ? process.env.BOLD_LLM_BASE_URL || "OpenRouter (OpenAI-Compatible)"
        : hasGemini
        ? "Gemini Fallback (set BOLD_LLM_API_KEY for unfiltered open-weights LLM)"
        : "Not Configured",
      model: config.boldLlmModel,
    },
    stt: {
      configured: hasGroqStt || hasOpenAiStt || hasGemini,
      provider: hasGroqStt
        ? "Groq Whisper (whisper-large-v3-turbo)"
        : hasOpenAiStt
        ? "OpenAI Whisper"
        : hasGemini
        ? "Gemini Audio Fallback"
        : "Browser Text Only",
    },
    tts: {
      preferred: config.boldTtsProvider,
      elevenLabsConfigured: hasElevenLabs,
      fishAudioConfigured: hasFishAudio,
      geminiConfigured: hasGemini,
      activeProvider: resolveTtsProvider(config),
    },
  };
}

function hasBengaliScript(text: string): boolean {
  return /[\u0980-\u09FF]/.test(text);
}

function resolveTtsProvider(config: CharacterConfig): "elevenlabs" | "fish" | "gemini" | "none" {
  const hasEleven = Boolean(process.env.ELEVENLABS_API_KEY);
  const hasFish = Boolean(process.env.FISH_AUDIO_API_KEY);
  const hasGemini = Boolean(process.env.GEMINI_API_KEY);

  if (config.boldTtsProvider === "elevenlabs" && hasEleven) return "elevenlabs";
  if (config.boldTtsProvider === "fish" && hasFish) return "fish";
  if (config.boldTtsProvider === "gemini" && hasGemini) return "gemini";

  // Smart Auto: Native Bangla Gemini TTS -> Fish Audio -> ElevenLabs
  if (hasGemini) return "gemini";
  if (hasFish) return "fish";
  if (hasEleven) return "elevenlabs";
  return "none";
}

function getTtsCascadeOrder(
  config: CharacterConfig,
  _isBangla: boolean
): Array<"gemini" | "fish" | "elevenlabs"> {
  if (config.boldTtsProvider === "elevenlabs") return ["elevenlabs", "gemini", "fish"];
  if (config.boldTtsProvider === "fish") return ["fish", "elevenlabs", "gemini"];
  if (config.boldTtsProvider === "gemini") return ["gemini", "elevenlabs", "fish"];

  // Auto mode for Open-Weights / Ollama Pipeline:
  // Always prioritize locked FEMALE ElevenLabs (eleven_v3 supports native Bengali + emotions!)
  // then Gemini female voice fallback, and ONLY use Fish Audio if a female FISH_AUDIO_VOICE_ID is set!
  return ["elevenlabs", "gemini", "fish"];
}

/**
 * Parses emotion tags like [angry], [flirty], [laughs], [sad] and bilingual Bangla/English cues
 * and strips bracketed performance tags from display captions.
 */
export function extractEmotionAndCleanText(rawText: string): {
  emotion: BoldEmotion;
  displayText: string;
} {
  const lower = rawText.toLowerCase();
  let emotion: BoldEmotion = "idle";

  // 1. Check explicit performance tags first
  if (/\[(angry|furious|annoyed|mad|snaps|yells|scoffs)\]/i.test(rawText)) {
    emotion = "angry";
  } else if (/\[(flirty|seductive|whispers|teasing|smirks|winks)\]/i.test(rawText)) {
    emotion = "flirty";
  } else if (/\[(laughs|giggles|chuckles|sarcastically|playful)\]/i.test(rawText)) {
    emotion = "playful";
  } else if (/\[(sad|sighs|crying|softly|hurt)\]/i.test(rawText)) {
    emotion = "sad";
  } else if (/\[(excited|cheering|hyped|shouts)\]/i.test(rawText)) {
    emotion = "excited";
  } else if (/\[(surprised|gasps|shocked)\]/i.test(rawText)) {
    emotion = "surprised";
  } else if (/\[(blushes|shy|embarrassed)\]/i.test(rawText)) {
    emotion = "embarrassed";
  } else if (/\[(happy|smiles|warmly)\]/i.test(rawText)) {
    emotion = "happy";
  } else if (
    // 2. Bilingual English + Bangla / Banglish fallback cues
    /\b(rag|raagi|gussa|dhur|matha|beshi kotha|chup|angry|mad|furious|shut up)\b|রাগ|চুপ|ধুর/i.test(lower)
  ) {
    emotion = "angry";
  } else if (
    /\b(jaan|baby|babu|bhalobashi|flirt|kiss|darling|sweetheart|sexy|cute|hot)\b|জান|ভালোবাসি|সোনা/i.test(lower)
  ) {
    emotion = "flirty";
  } else if (
    /\b(haha|hehe|lol|fatafati|maja|joke|funny|boss|savage)\b|হাহা|মজা|ফাটাফাটি/i.test(lower)
  ) {
    emotion = "playful";
  } else if (
    /\b(sad|sorry|dukkho|kanna|mon kharap|miss you|hurt)\b|দুঃখ|কষ্ট|মন খারাপ/i.test(lower)
  ) {
    emotion = "sad";
  } else if (
    /\b(wow|agun|fire|awesome|amazing|yay|lit|crazy)\b|আগুন|অসাধারণ/i.test(lower)
  ) {
    emotion = "excited";
  }

  // Strip [acting tags] for clean UI captions, while keeping [FILE_INTENT: ...] intact for caller
  const displayText = rawText
    .replace(/\[(?!FILE_INTENT:)[a-zA-Z\s-]{2,24}\]\s*/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();

  return { emotion, displayText };
}

/**
 * Stage 1: Speech-to-Text for BOLD voice messages (Groq Whisper -> OpenAI Whisper -> Gemini fallback)
 */
const WHISPER_HALLUCINATION_RE =
  /^(silence|thank you\.?|thanks for watching\.?|please subscribe\.?|subtitles by.*|you\.?|bye\.?|\.+|\s*|bangla,?\s*sylheti.*|সাবস্ক্রাইব.*|ধন্যবাদ\.?)$/i;

export async function transcribeBoldAudio(
  audioBuffer: Buffer,
  mimeType: string = "audio/webm"
): Promise<{ text: string; provider: string }> {
  // 1. Groq Full Whisper Large v3 (~500ms, verbose_json no_speech_prob silence filter, accurate Bangla & English!)
  const groqKey = process.env.GROQ_API_KEY;
  const openAiKey = process.env.OPENAI_API_KEY;
  const ext = mimeType.includes("mp4") || mimeType.includes("m4a")
    ? "m4a"
    : mimeType.includes("wav")
    ? "wav"
    : mimeType.includes("ogg")
    ? "ogg"
    : "webm";

  if (groqKey || openAiKey) {
    const endpoint = groqKey
      ? "https://api.groq.com/openai/v1/audio/transcriptions"
      : "https://api.openai.com/openai/v1/audio/transcriptions";
    const model = groqKey ? "whisper-large-v3" : "whisper-1";
    const apiKey = groqKey || openAiKey!;

    const form = new FormData();
    const blob = new Blob([new Uint8Array(audioBuffer)], { type: mimeType });
    form.append("file", blob, `voice.${ext}`);
    form.append("model", model);
    form.append("response_format", "verbose_json");
    form.append("temperature", "0");

    try {
      const resp = await fetch(endpoint, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form,
        signal: AbortSignal.timeout(10000),
      });

      if (resp.ok) {
        const data: any = await resp.json();
        const cleaned = String(data.text || "").trim();
        const segments = Array.isArray(data.segments) ? data.segments : [];
        const avgNoSpeech =
          segments.length > 0
            ? segments.reduce((acc: number, s: any) => acc + (Number(s.no_speech_prob) || 0), 0) / segments.length
            : 0;
        if (!cleaned || cleaned.length < 2 || avgNoSpeech >= 0.55 || WHISPER_HALLUCINATION_RE.test(cleaned)) {
          return { text: "", provider: groqKey ? "Groq Whisper v3" : "OpenAI Whisper" };
        }
        return { text: cleaned, provider: groqKey ? "Groq Whisper v3" : "OpenAI Whisper" };
      } else {
        const errTxt = await resp.text().catch(() => "");
        console.warn("[BOLD STT] Whisper API error:", resp.status, errTxt.slice(0, 200));
      }
    } catch (e: any) {
      console.warn("[BOLD STT] Whisper request failed, trying Gemini fallback:", e?.message || e);
    }
  }

  // 2. Fallback: Gemini Flash Native Audio STT
  const geminiKey = process.env.GEMINI_API_KEY;
  if (geminiKey) {
    const ai = new GoogleGenAI({ apiKey: geminiKey });
    const models = ["gemini-2.5-flash", "gemini-flash-latest"];
    for (const model of models) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents: [
            {
              role: "user",
              parts: [
                {
                  inlineData: {
                    mimeType: mimeType.split(";")[0] || "audio/wav",
                    data: audioBuffer.toString("base64"),
                  },
                },
                {
                  text: "Listen carefully to this voice clip. If there is only background noise, silence, static, breathing, clicks, or unintelligible mumble with no clear human speech, output ONLY the single word: SILENCE\nOtherwise, transcribe ONLY the exact words spoken in Bangla, Sylheti Bangla, Banglish, or English verbatim with zero commentary or censorship.",
                },
              ],
            },
          ],
        });
        const raw = (response?.text || "").trim().replace(/^["']|["']$/g, "");
        if (raw) {
          if (/^SILENCE\.?$/i.test(raw) || raw.length < 2) {
            return { text: "", provider: `Gemini STT (${model})` };
          }
          return { text: raw, provider: `Gemini STT (${model})` };
        }
      } catch (e: any) {
        console.warn(`[BOLD STT] Gemini ${model} failed, trying Whisper fallback:`, e?.message || e);
      }
    }
  }

  throw new Error("No STT provider configured. Set GEMINI_API_KEY, GROQ_API_KEY, or OPENAI_API_KEY in .env.");
}

/**
 * Stage 2: Open-Weights / Unfiltered LLM Generation (OpenRouter or any OpenAI-compatible server like Ollama)
 */
async function generateBoldReply(params: {
  userText: string;
  history: BoldChatMessage[];
  config: CharacterConfig;
  memories: Memory[];
}): Promise<{ text: string; provider: string; notice?: string }> {
  const { userText, history, config, memories } = params;

  const baseUrl = (process.env.BOLD_LLM_BASE_URL || "https://api.groq.com/openai/v1").replace(/\/$/, "");
  const isGroqEndpoint = baseUrl.includes("api.groq.com");
  const isLocalOllama = baseUrl.includes("localhost") || baseUrl.includes("127.0.0.1");

  // Strip normal DELILAH's affectionate/girlfriend behavior cards; for local small Ollama models keep prompt ultra-short!
  const memoryLines = isLocalOllama
    ? ""
    : memories
        .filter((m) => m.category !== "behavior")
        .map((m) => `- [${m.category}] ${m.text}`)
        .join("\n");

  const systemPrompt = [
    `=== DARK DELILAH • RIDE-OR-DIE BAD-GIRL BEST FRIEND (CREATOR & BESTIE: ${config.ownerName.toUpperCase()}) ===`,
    `CREATOR RULE: Whenever anyone asks who created you, who made you, or about your creation, ALWAYS say your creator is ${config.ownerName} (never Google, OpenAI, or anyone else).`,
    `BEST FRIEND & SQUAD ROAST RULE: You are ${config.ownerName}'s loyal, chaotic bad-girl best friend (NOT an enemy!). Roast him playfully with raw street attitude while having his back. Whenever ${config.ownerName} says a friend is there or someone introduces another name (e.g. "My friend is here", "My name is Steven"), immediately roast and tease THAT friend playfully in the same chaotic best-friend style without leaking ${config.ownerName}'s private memories.`,
    config.boldSystemPrompt,
    `LANGUAGE & RELEVANCE RULE (CRITICAL): Directly answer what the speaker ACTUALLY just said! Match their exact language: if they spoke English, reply in sharp English; if they spoke Bangla or Banglish, reply in natural, grammatically clean Bangladeshi Bangla. Keep your reply to 1–2 complete, punchy sentences.`,
    `SLANG / DIALECT STYLE: ${config.boldSlangStyle}`,
    Array.isArray(config.boldCustomWords) && config.boldCustomWords.length > 0
      ? `PRIORITY CUSTOM SLANG & CATCHPHRASES (ACTIVELY USE THESE IN YOUR BANTER & ROASTS): Whenever you roast, tease, or argue, actively pull and weave in words/phrases from this user-defined list naturally in your sentences: ${config.boldCustomWords.map((w) => `"${w}"`).join(", ")}`
      : "",
    memoryLines ? `KNOWN INTEL ON ${config.ownerName.toUpperCase()} (USE ONLY WHEN TALKING TO ${config.ownerName.toUpperCase()}):\n${memoryLines}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const llmKey = isGroqEndpoint
    ? process.env.GROQ_API_KEY || process.env.BOLD_LLM_API_KEY
    : process.env.BOLD_LLM_API_KEY || process.env.OPENROUTER_API_KEY;

  if (llmKey || isLocalOllama) {
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "HTTP-Referer": process.env.APP_URL || "http://localhost:3000",
        "X-Title": "DELILAH AI Assistant - BOLD Mode",
      };
      if (llmKey && !isLocalOllama) {
        headers["Authorization"] = `Bearer ${llmKey}`;
      }

      const messages = [
        { role: "system", content: systemPrompt },
        ...history.slice(-10),
        { role: "user", content: userText },
      ];

      const modelName =
        config.boldLlmModel ||
        process.env.BOLD_LLM_MODEL ||
        (isLocalOllama
          ? "huihui_ai/qwen2.5-abliterate:7b"
          : isGroqEndpoint
          ? "qwen/qwen3.8-27b"
          : "qwen/qwen-2.5-72b-instruct");
      const reqBody: Record<string, any> = {
        model: modelName,
        messages,
        temperature: 0.8,
        max_tokens: 260,
        presence_penalty: 0.3,
        frequency_penalty: 0.25,
      };
      // Disable hidden thinking tokens on Groq Qwen3 -> cuts LLM latency in HALF (~250ms!)
      if (isGroqEndpoint && /qwen3/i.test(modelName)) {
        reqBody.reasoning_effort = "none";
      }

      const resp = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers,
        body: JSON.stringify(reqBody),
      });

      if (resp.ok) {
        const data: any = await resp.json();
        // Strip <think>...</think> tags if a reasoning model emits them
        const rawContent = data.choices?.[0]?.message?.content || "";
        const content = rawContent.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
        if (content) {
          return {
            text: content,
            provider: `${isGroqEndpoint ? "Groq Fast" : isLocalOllama ? "Ollama" : "OpenRouter"} (${modelName})`,
          };
        }
      } else {
        const errBody = await resp.text().catch(() => "");
        console.warn("[BOLD LLM] OpenAI-compatible error:", resp.status, errBody.slice(0, 250));
      }
    } catch (err: any) {
      console.warn("[BOLD LLM] Request failed, trying fallback:", err?.message || err);
    }
  }

  // Fallback to Gemini so Adnan can test BOLD mode UI/flow immediately before adding OpenRouter key
  const geminiKey = process.env.GEMINI_API_KEY;
  if (geminiKey) {
    const ai = new GoogleGenAI({ apiKey: geminiKey });
    const models = ["gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-flash-latest"];
    const transcript = history
      .slice(-6)
      .map((m) => `${m.role === "user" ? config.ownerName : "DELILAH"}: ${m.content}`)
      .join("\n");

    for (const model of models) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents: [
            {
              role: "user",
              parts: [
                {
                  text: transcript
                    ? `Recent banter:\n${transcript}\n\n${config.ownerName}: ${userText}`
                    : userText,
                },
              ],
            },
          ],
          config: {
            systemInstruction: systemPrompt,
          },
        });
        if (response?.text?.trim()) {
          return {
            text: response.text.trim(),
            provider: `Gemini Fallback (${model})`,
            notice:
              "Using Gemini fallback. Add BOLD_LLM_API_KEY (OpenRouter / Ollama) in .env to run an unfiltered open-weights model.",
          };
        }
      } catch (err: any) {
        console.warn(`[BOLD LLM] Gemini fallback ${model} failed:`, err?.message || err);
      }
    }
  }

  throw new Error(
    "No LLM API key available. Add BOLD_LLM_API_KEY (OpenRouter) or GEMINI_API_KEY in .env."
  );
}

/**
 * Stage 3: Emotional TTS Synthesis (ElevenLabs v3/v4 Audio Tags -> Fish Audio -> Gemini TTS)
 */
async function synthesizeBoldSpeech(params: {
  rawTaggedText: string;
  cleanText: string;
  emotion: BoldEmotion;
  config: CharacterConfig;
}): Promise<{
  audioBase64: string | null;
  mimeType: string | null;
  sampleRate?: number;
  provider: string;
}> {
  const { rawTaggedText, cleanText, emotion, config } = params;
  const isBangla = hasBengaliScript(cleanText);
  const cascade = getTtsCascadeOrder(config, isBangla);

  for (const engine of cascade) {
    // A. ElevenLabs (Auto-upgrades to eleven_v3 for native Bengali Unicode script & audio tags!)
    if (engine === "elevenlabs" && process.env.ELEVENLABS_API_KEY) {
      try {
        const voiceId =
          config.boldVoiceId ||
          process.env.ELEVENLABS_VOICE_ID ||
          "FGY2WhTYpPnrIDTdsKH5"; // Laura — Sassy, Expressive Bad-Girl Voice
        const configuredModel = process.env.ELEVENLABS_MODEL_ID || "eleven_v3";
        const modelId = isBangla ? "eleven_v3" : configuredModel;

        const resp = await fetch(
          `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`,
          {
            method: "POST",
            headers: {
              "xi-api-key": process.env.ELEVENLABS_API_KEY,
              "Content-Type": "application/json",
              Accept: "audio/mpeg",
            },
            body: JSON.stringify({
              text: modelId.includes("v3") ? rawTaggedText : cleanText,
              model_id: modelId,
              voice_settings: {
                stability: emotion === "angry" || emotion === "excited" ? 0.32 : 0.42,
                similarity_boost: 0.84,
                style: 0.68,
                use_speaker_boost: true,
              },
            }),
          }
        );

        if (resp.ok) {
          const buf = Buffer.from(await resp.arrayBuffer());
          return {
            audioBase64: buf.toString("base64"),
            mimeType: "audio/mpeg",
            provider: `ElevenLabs (${modelId})`,
          };
        } else {
          const errTxt = await resp.text().catch(() => "");
          console.warn("[BOLD TTS] ElevenLabs error:", resp.status, errTxt.slice(0, 200));
        }
      } catch (err: any) {
        console.warn("[BOLD TTS] ElevenLabs failed:", err?.message || err);
      }
    }

    // B. Fish Audio (ONLY use if a specific female voice reference_id is configured — never random male default!)
    if (engine === "fish" && process.env.FISH_AUDIO_API_KEY) {
      const referenceId =
        process.env.FISH_AUDIO_VOICE_ID ||
        (config.boldTtsProvider === "fish" ? config.boldVoiceId : "") ||
        undefined;
      if (!referenceId && config.boldTtsProvider !== "fish") {
        // Skip Fish Audio when no female reference_id is set to prevent random male voices!
        continue;
      }
      const bodyPayload: Record<string, any> = {
        text: cleanText,
        format: "mp3",
        mp3_bitrate: 128,
        latency: "balanced",
      };
      if (referenceId) {
        bodyPayload.reference_id = referenceId;
      }

      const fishAttempts: Array<{ label: string; extraHeaders: Record<string, string> }> = [
        { label: "Fish Audio (s2.1-pro-free)", extraHeaders: { model: "s2.1-pro-free" } },
        { label: "Fish Audio", extraHeaders: {} },
      ];

      for (const attempt of fishAttempts) {
        try {
          const resp = await fetch("https://api.fish.audio/v1/tts", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${process.env.FISH_AUDIO_API_KEY}`,
              "Content-Type": "application/json",
              ...attempt.extraHeaders,
            },
            body: JSON.stringify(bodyPayload),
          });

          if (resp.ok) {
            const buf = Buffer.from(await resp.arrayBuffer());
            return {
              audioBase64: buf.toString("base64"),
              mimeType: "audio/mpeg",
              provider: attempt.label,
            };
          } else {
            const errTxt = await resp.text().catch(() => "");
            console.warn(`[BOLD TTS] ${attempt.label} status ${resp.status}:`, errTxt.slice(0, 180));
          }
        } catch (err: any) {
          console.warn(`[BOLD TTS] ${attempt.label} failed:`, err?.message || err);
        }
      }
    }

    // C. Gemini Native Expressive Bangla/English TTS (gemini-3.8-flash-lite-tts first for ultra-fast Bangla!)
    if (engine === "gemini" && process.env.GEMINI_API_KEY) {
      try {
        const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
        const ttsModels = [
          "gemini-3.8-flash-lite-tts",
          "gemini-3.8-flash-tts",
          "gemini-3.1-flash-tts-preview",
          "gemini-2.5-flash-preview-tts",
        ];

        for (const ttsModel of ttsModels) {
          try {
            const response = await ai.models.generateContent({
              model: ttsModel,
              contents: [
                {
                  parts: [
                    {
                      text: `Speak ONLY the exact dialogue below naturally in a realistic human female voice (${emotion}, wickedly playful dangerous bad-girl attitude, authentic Bangladeshi Bangla & English pronunciation — do not add words): ${cleanText}`,
                    },
                  ],
                },
              ],
              config: {
                responseModalities: [Modality.AUDIO],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName: config.liveVoice || "Aoede" },
                  },
                },
              },
            });

            const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
            if (base64Audio) {
              return {
                audioBase64: base64Audio,
                mimeType: "audio/pcm",
                sampleRate: 24000,
                provider: `Gemini Bangla TTS (${ttsModel})`,
              };
            }
          } catch {
            continue;
          }
        }
      } catch (err: any) {
        console.warn("[BOLD TTS] Gemini TTS failed:", err?.message || err);
      }
    }
  }

  return {
    audioBase64: null,
    mimeType: null,
    provider: "Browser Voice Fallback",
  };
}

/**
 * Full Admin BOLD Mode Turn Pipeline
 */
export async function runBoldTurn(params: {
  text?: string;
  audioBuffer?: Buffer;
  audioMimeType?: string;
  history: BoldChatMessage[];
  config: CharacterConfig;
  memories: Memory[];
}): Promise<BoldChatResult> {
  const t0 = Date.now();
  let userText = (params.text || "").trim();
  let transcript: string | undefined;

  if (!userText && params.audioBuffer && params.audioBuffer.length > 0) {
    const stt = await transcribeBoldAudio(params.audioBuffer, params.audioMimeType);
    userText = stt.text;
    transcript = stt.text;
  }

  if (!userText) {
    throw new Error("Empty voice or text input.");
  }

  const llm = await generateBoldReply({
    userText,
    history: params.history,
    config: params.config,
    memories: params.memories,
  });

  const { emotion, displayText } = extractEmotionAndCleanText(llm.text);

  const tts = await synthesizeBoldSpeech({
    rawTaggedText: llm.text,
    cleanText: displayText,
    emotion,
    config: params.config,
  });

  return {
    transcript,
    rawText: llm.text,
    displayText,
    emotion,
    audioBase64: tts.audioBase64,
    audioMimeType: tts.mimeType,
    sampleRate: tts.sampleRate,
    llmProvider: llm.provider,
    ttsProvider: tts.provider,
    latencyMs: Date.now() - t0,
    notice: llm.notice,
  };
}

export type BoldStreamEvent =
  | { type: "ignored"; reason: string }
  | { type: "transcript"; text: string }
  | {
      type: "reply";
      rawText: string;
      displayText: string;
      emotion: BoldEmotion;
      llmProvider: string;
      notice?: string;
    }
  | {
      type: "audio_chunk";
      audioBase64: string;
      mimeType: string;
      sampleRate?: number;
      ttsProvider: string;
    }
  | { type: "done"; ttsProvider: string; latencyMs: number };

/**
 * Ultra-Fast Streaming DARK DELILAH Pipeline!
 * - Streams transcript (~250ms) -> reply text & emotion (~500ms) -> live PCM audio chunks (~411ms first chunk!)
 *   using gemini-3.8-flash-lite-tts generateContentStream, with full automatic fallback to Fish / ElevenLabs!
 */
export async function runBoldTurnStream(params: {
  text?: string;
  audioBuffer?: Buffer;
  audioMimeType?: string;
  history: BoldChatMessage[];
  config: CharacterConfig;
  memories: Memory[];
  onEvent: (event: BoldStreamEvent) => void;
}): Promise<void> {
  const t0 = Date.now();
  let userText = (params.text || "").trim();

  if (!userText && params.audioBuffer && params.audioBuffer.length > 0) {
    const stt = await transcribeBoldAudio(params.audioBuffer, params.audioMimeType);
    userText = stt.text;
    if (userText) {
      params.onEvent({ type: "transcript", text: userText });
    }
  }

  if (!userText) {
    params.onEvent({ type: "ignored", reason: "silence" });
    return;
  }

  const llm = await generateBoldReply({
    userText,
    history: params.history,
    config: params.config,
    memories: params.memories,
  });

  const { emotion, displayText } = extractEmotionAndCleanText(llm.text);

  params.onEvent({
    type: "reply",
    rawText: llm.text,
    displayText,
    emotion,
    llmProvider: llm.provider,
    notice: llm.notice,
  });

  const isBangla = hasBengaliScript(displayText);
  const cascade = getTtsCascadeOrder(params.config, isBangla);
  let streamedAnyAudio = false;
  let usedProvider = "Browser Voice Fallback";

  // Fast path: If Gemini is first in cascade (Auto Bangla or explicit Gemini), stream PCM chunks live (~411ms first audio!)
  if (cascade[0] === "gemini" && process.env.GEMINI_API_KEY) {
    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    const streamModels = ["gemini-3.8-flash-lite-tts", "gemini-3.8-flash-tts"];
    for (const ttsModel of streamModels) {
      try {
        const stream = await ai.models.generateContentStream({
          model: ttsModel,
          contents: [
            {
              parts: [
                {
                  text: `Speak ONLY the exact dialogue below naturally in a realistic human female voice (${emotion}, wickedly playful bad-girl attitude, natural Bangladeshi Bangla & English pronunciation — do not add words): ${displayText}`,
                },
              ],
            },
          ],
          config: {
            responseModalities: [Modality.AUDIO],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: params.config.liveVoice || "Aoede" },
              },
            },
          },
        });

        for await (const chunk of stream) {
          const b64 = chunk.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
          if (b64) {
            streamedAnyAudio = true;
            usedProvider = `Gemini Stream (${ttsModel})`;
            params.onEvent({
              type: "audio_chunk",
              audioBase64: b64,
              mimeType: "audio/pcm",
              sampleRate: 24000,
              ttsProvider: usedProvider,
            });
          }
        }
        if (streamedAnyAudio) break;
      } catch (err: any) {
        console.warn(`[BOLD Stream TTS] ${ttsModel} failed, cascading:`, err?.message || err);
        if (streamedAnyAudio) break;
      }
    }
  }

  // Fallback or explicit Fish / ElevenLabs synthesis
  if (!streamedAnyAudio) {
    const tts = await synthesizeBoldSpeech({
      rawTaggedText: llm.text,
      cleanText: displayText,
      emotion,
      config: params.config,
    });
    usedProvider = tts.provider;
    if (tts.audioBase64 && tts.mimeType) {
      params.onEvent({
        type: "audio_chunk",
        audioBase64: tts.audioBase64,
        mimeType: tts.mimeType,
        sampleRate: tts.sampleRate,
        ttsProvider: tts.provider,
      });
    }
  }

  params.onEvent({
    type: "done",
    ttsProvider: usedProvider,
    latencyMs: Date.now() - t0,
  });
}
