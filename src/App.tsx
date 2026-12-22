import { useState, useEffect, useRef, useCallback, type ChangeEvent } from "react";
import { DelilahAudioSession, HandsFreeBoldSession, LiveState, LatencyInfo } from "./lib/audio";
import { DelilahCoreVisualizer, DelilahEmotion } from "./components/DelilahCoreVisualizer";
import { BrowserAgent } from "./components/BrowserAgent";
import { LatencyTracker } from "./components/LatencyTracker";
import { FileChamber, GeneratedFile, AnalyzedFileResult } from "./components/FileChamber";
import { parseAndStripFileIntent, triggerFileDownload } from "./lib/fileIntentParser";
import {
  Power,
  Volume2,
  Globe,
  Maximize2,
  Compass,
  CircleAlert,
  MicOff,
  Mic,
  X,
  Brain,
  Monitor,
  Play,
  Pause,
  RefreshCw,
  Camera,
  FolderKanban,
  Send,
  Flame,
  ImagePlus,
  Sliders,
  LayoutGrid,
  KeyRound,
  Palette,
  Clapperboard,
  Sparkles,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { Memory, MemoryCategory } from "./lib/memoryTypes";
import { MemoryDashboard } from "./components/MemoryDashboard";
import { UserNav } from "./components/UserNav";
import {
  AdminPanel,
  AdminCharacterConfig,
  BoldProviderStatus,
  AdminTabId,
} from "./components/AdminPanel";
import { useAuth } from "./context/AuthContext";
import {
  PersonaMode,
  PERSONA_CONFIGS,
  getActivePersona,
  setStoredActivePersona,
} from "./lib/persona";

interface BoldTurnMessage {
  role: "user" | "assistant";
  content: string;
}

const THEME_SWATCHES = [
  { id: "charcoal", label: "Cyber", dot: "bg-cyan-400" },
  { id: "violet", label: "Violet", dot: "bg-purple-500" },
  { id: "crimson", label: "Crimson", dot: "bg-rose-500" },
  { id: "emerald", label: "Emerald", dot: "bg-emerald-400" },
  { id: "celestial", label: "Sky", dot: "bg-sky-400" },
  { id: "gold", label: "Gold", dot: "bg-amber-400" },
  { id: "rose", label: "Rose", dot: "bg-pink-400" },
];

type MoviePace = "1m" | "natural" | "2m";

const MOVIE_PARTNER_CUES: string[] = [
  "[MOVIE_PARTNER_CUE: Scene Reaction] Look at what is happening in the movie right now on screen and react casually like a real companion sitting next to me watching together — comment naturally on the scene, tension, lighting, acting, or funny moment in 1–2 short cozy sentences. Never mention 'screenshots' or 'frames'.",
  "[MOVIE_PARTNER_CUE: Plot Guess] Based on what we've been watching on screen, lean over casually and drop a fun prediction, curiosity, or playful question about what might happen next in the story (1–2 short natural sentences).",
  "[MOVIE_PARTNER_CUE: Cozy Company] Give warm movie-night company right now — react lightly to the vibe of the movie we're watching and playfully check in (like asking if they're hooked, teasing about snacks/popcorn, or sharing how fun it is watching together) in 1–2 short warm sentences.",
  "[MOVIE_PARTNER_CUE: Story / Topic Spark] Notice something in the current movie scene (a place, food, character vibe, music, or situation) and casually spark a quick relatable mini-story, fun thought, or conversation topic inspired by it in 1–2 engaging sentences.",
  "[MOVIE_PARTNER_CUE: Character Commentary] React playfully to one of the characters currently on screen — hype them up, tease a questionable decision they're making, or say whether you trust them or not in 1–2 natural human sentences.",
  "[MOVIE_PARTNER_CUE: Atmosphere & Vibe] Comment softly on the mood or cinematography of this part of the movie and ask a casual, cozy question to keep great company together (1–2 short sentences).",
];

function getNextMovieDelayMs(pace: MoviePace): number {
  if (pace === "1m") return (56 + Math.floor(Math.random() * 14)) * 1000; // ~56s–70s
  if (pace === "2m") return (112 + Math.floor(Math.random() * 20)) * 1000; // ~112s–132s
  return (68 + Math.floor(Math.random() * 48)) * 1000; // Natural 1–2 min (~68s–116s)
}

function detectEmotionBilingual(text: string): DelilahEmotion {
  const lower = text.toLowerCase();
  if (/\b(angry|mad|furious|shut up|annoyed|rag|raagi|gussa|dhur|chup|beshi kotha|matha thik)\b|রাগ|চুপ|ধুর/i.test(lower)) {
    return "angry";
  }
  if (/\b(flirt|kiss|baby|jaan|babu|darling|sweetheart|sexy|hot|bhalobashi|love you)\b|জান|ভালোবাসি|সোনা/i.test(lower)) {
    return "flirty";
  }
  if (/\b(haha|hehe|lol|funny|joke|wink|savage|fatafati|maja|chill mar)\b|হাহা|মজা|ফাটাফাটি/i.test(lower)) {
    return "playful";
  }
  if (/\b(wow|awesome|excited|amazing|yay|incredible|hype|agun|fire|lit)\b|আগুন|অসাধারণ/i.test(lower)) {
    return "excited";
  }
  if (/\b(happy|glad|joy|wonderful|smile|khushi|bhalo lagse)\b|খুশি|ভালো লাগছে/i.test(lower)) {
    return "happy";
  }
  if (/\b(sad|sorry|unfortunate|grief|cry|dukkho|kanna|mon kharap|miss you|kosto)\b|দুঃখ|কষ্ট|মন খারাপ/i.test(lower)) {
    return "sad";
  }
  if (/\b(shock|surprise|gasp|seriously|oh my|ki bolos|sotti)\b|সত্যি/i.test(lower)) {
    return "surprised";
  }
  if (/\b(blush|shy|embarrass|nervous|oops|lojja)\b|লজ্জা/i.test(lower)) {
    return "embarrassed";
  }
  if (/\b(really\?|curious|interest|tell me more|wonder|kita oise|ki hoise)\b/i.test(lower)) {
    return "curious";
  }
  if (/\b(think|calculat|analyz|hmmm|let me see)\b/i.test(lower)) {
    return "thinking";
  }
  if (/\b(proud|achieved|boss|king|queen|succeed)\b/i.test(lower)) {
    return "proud";
  }
  return "idle";
}

export default function App() {
  const { isAdmin } = useAuth();
  const [isAdminPanelOpen, setIsAdminPanelOpen] = useState<boolean>(false);
  const [adminInitialTab, setAdminInitialTab] = useState<AdminTabId>("persona");
  const [activePersona, setActivePersona] = useState<PersonaMode>(() => getActivePersona(false));

  // Unified Single Tools Popover Menu
  const [isToolsMenuOpen, setIsToolsMenuOpen] = useState<boolean>(false);

  // Server-loaded character & BOLD engine config
  const [characterConfig, setCharacterConfig] = useState<AdminCharacterConfig | null>(null);
  const [availableVoices, setAvailableVoices] = useState<{ id: string; label: string }[]>([]);
  const [boldStatus, setBoldStatus] = useState<BoldProviderStatus | null>(null);

  const [state, setState] = useState<LiveState>("disconnected");
  const [latencyInfo, setLatencyInfo] = useState<LatencyInfo | null>(null);

  const [micStatus, setMicStatus] = useState<{ hasMic: boolean; isMuted: boolean; error: string | null }>({
    hasMic: false,
    isMuted: false,
    error: null,
  });
  const [textPrompt, setTextPrompt] = useState<string>("");

  // Admin-Only BOLD Mode state (Instant Live API by default; optional Open-Weights Pipeline toggle in Admin Panel)
  const isBoldActive = isAdmin && activePersona === "bold";
  const useBoldPipeline = isBoldActive && characterConfig?.boldEngine === "pipeline";
  const [isBoldHandsFree, setIsBoldHandsFree] = useState<boolean>(false);
  const [isBoldUserSpeaking, setIsBoldUserSpeaking] = useState<boolean>(false);
  const [isBoldMicMuted, setIsBoldMicMuted] = useState<boolean>(false);
  const [isBoldThinking, setIsBoldThinking] = useState<boolean>(false);
  const [boldHistory, setBoldHistory] = useState<BoldTurnMessage[]>([]);
  const boldHistoryRef = useRef<BoldTurnMessage[]>([]);
  const [boldNotice, setBoldNotice] = useState<string | null>(null);
  const [boldEngineTag, setBoldEngineTag] = useState<string | null>(null);
  const boldHandsFreeRef = useRef<HandsFreeBoldSession | null>(null);
  const isBoldTurnBusyRef = useRef<boolean>(false);

  // File Chamber state
  const [generatedFiles, setGeneratedFiles] = useState<GeneratedFile[]>([]);
  const [isFileChamberOpen, setIsFileChamberOpen] = useState<boolean>(false);
  const processedIntentsRef = useRef<Set<string>>(new Set());

  // Feature detection: iOS Safari does NOT support getDisplayMedia
  const supportsScreenShare =
    typeof navigator !== "undefined" && Boolean(navigator.mediaDevices && "getDisplayMedia" in navigator.mediaDevices);
  const mobilePhotoInputRef = useRef<HTMLInputElement | null>(null);

  // Screen Sharing & Movie Partner ("Watch Together") state (DELILAH Mode)
  const [isScreenSharing, setIsScreenSharing] = useState<boolean>(false);
  const [isScreenSharingPaused, setIsScreenSharingPaused] = useState<boolean>(false);
  const [screenVisionMode, setScreenVisionMode] = useState<boolean>(true);
  const [isMovieMode, setIsMovieMode] = useState<boolean>(false);
  const [moviePace, setMoviePace] = useState<MoviePace>("natural");
  const [nextMovieCheckInSec, setNextMovieCheckInSec] = useState<number | null>(null);
  const [movieReacting, setMovieReacting] = useState<boolean>(false);
  const [isSnapping, setIsSnapping] = useState<boolean>(false);
  const [snapSuccess, setSnapSuccess] = useState<string | null>(null);

  const screenStreamRef = useRef<MediaStream | null>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const screenCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const screenIntervalRef = useRef<any>(null);
  const isMovieModeRef = useRef<boolean>(false);
  const movieCueIdxRef = useRef<number>(0);
  const nextMovieTriggerAtRef = useRef<number>(0);
  const lastActivityAtRef = useRef<number>(Date.now());

  const isPausedRef = useRef<boolean>(false);
  const screenVisionRef = useRef<boolean>(true);
  const stateRef = useRef<LiveState>("disconnected");

  const [activeEmotion, setActiveEmotion] = useState<DelilahEmotion>("idle");
  const [themeColor, setThemeColor] = useState<string>("charcoal");
  const [userCaption, setUserCaption] = useState<string>("");
  const [modelCaption, setModelCaption] = useState<string>("");
  const [characterState, setCharacterState] = useState<"idle" | "thinking" | "talking">("idle");
  const [activeProjectorUrl, setActiveProjectorUrl] = useState<string | null>(null);
  const activeProjectorUrlRef = useRef<string | null>(null);
  const [showGuide, setShowGuide] = useState<boolean>(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const [browserTrigger, setBrowserTrigger] = useState<{
    type: string;
    args: any;
    id: string;
    callback: (res: any) => void;
  } | null>(null);

  const [memories, setMemories] = useState<Memory[]>([]);
  const [showMemoryDashboard, setShowMemoryDashboard] = useState<boolean>(false);

  const sessionRef = useRef<DelilahAudioSession | null>(null);
  const latestFileContextRef = useRef<string | null>(null);
  const lastSentContextRef = useRef<string | null>(null);
  const resetCaptionOnNextModelChunkRef = useRef<boolean>(false);

  useEffect(() => {
    isPausedRef.current = isScreenSharingPaused;
  }, [isScreenSharingPaused]);

  useEffect(() => {
    screenVisionRef.current = screenVisionMode;
  }, [screenVisionMode]);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    activeProjectorUrlRef.current = activeProjectorUrl;
  }, [activeProjectorUrl]);

  const openAdminOnTab = (tab: AdminTabId) => {
    setAdminInitialTab(tab);
    setIsToolsMenuOpen(false);
    setIsAdminPanelOpen(true);
  };

  const refreshCharacterAndMemories = useCallback(async (adminNow: boolean) => {
    try {
      const charRes = await fetch("/api/character", { credentials: "same-origin" });
      if (charRes.ok) {
        const charData = await charRes.json();
        if (charData.availableVoices) setAvailableVoices(charData.availableVoices);
        if (charData.config?.voiceCuteness) {
          sessionRef.current?.setVoiceCuteness(charData.config.voiceCuteness);
        }
        if (charData.isAdmin && charData.config) {
          setCharacterConfig(charData.config);
          if (charData.boldStatus) setBoldStatus(charData.boldStatus);
        } else {
          setCharacterConfig(null);
          setBoldStatus(null);
        }
      }
    } catch {}

    if (adminNow) {
      try {
        const memRes = await fetch("/api/memories", { credentials: "same-origin" });
        if (memRes.ok) {
          const data = await memRes.json();
          if (Array.isArray(data)) setMemories(data);
        }
      } catch {}
    } else {
      setMemories([]);
      setShowMemoryDashboard(false);
      setIsAdminPanelOpen(false);
      setActivePersona((prev) => {
        if (PERSONA_CONFIGS[prev]?.adminOnly) {
          setStoredActivePersona("standard");
          return "standard";
        }
        return prev;
      });
    }
  }, []);

  const prevIsAdminRef = useRef<boolean>(isAdmin);

  useEffect(() => {
    const adminChanged = prevIsAdminRef.current !== isAdmin;
    prevIsAdminRef.current = isAdmin;

    refreshCharacterAndMemories(isAdmin);
    if (isAdmin) {
      const nextPersona = getActivePersona(true);
      setActivePersona(nextPersona);

      // If a Live session was ALREADY open in User Mode when Admin unlocked, reconnect immediately as Admin with ALL memories!
      if (adminChanged && !(nextPersona === "bold" && characterConfig?.boldEngine === "pipeline") && sessionRef.current && sessionRef.current.getState() !== "disconnected") {
        sessionRef.current.unlockOutputAudio();
        sessionRef.current.disconnect();
        setTimeout(() => {
          sessionRef.current?.connect({
            persona: nextPersona,
            voice: characterConfig?.liveVoice || "Aoede",
          });
        }, 180);
      }
    } else if (adminChanged && sessionRef.current && sessionRef.current.getState() !== "disconnected") {
      // Locked back to User Mode while connected -> reconnect cleanly as public guest with ZERO private memories!
      sessionRef.current.disconnect();
      setTimeout(() => {
        sessionRef.current?.connect({
          persona: "standard",
          voice: "Aoede",
        });
      }, 180);
    }
  }, [isAdmin, refreshCharacterAndMemories]);

  useEffect(() => {
    boldHistoryRef.current = boldHistory;
  }, [boldHistory]);

  useEffect(() => {
    isMovieModeRef.current = isMovieMode;
  }, [isMovieMode]);

  useEffect(() => {
    if (isBoldActive) {
      setThemeColor("crimson");
      setErrorText(null);
      setIsMovieMode(false); // Movie Partner is exclusively for sweet DELILAH Mode!
      if (useBoldPipeline) {
        sessionRef.current?.disconnect();
      }
    } else {
      // Leaving BOLD Mode -> release optional pipeline hands-free mic cleanly
      boldHandsFreeRef.current?.stop();
      boldHandsFreeRef.current = null;
      setIsBoldHandsFree(false);
      setIsBoldUserSpeaking(false);
      setIsBoldMicMuted(false);
    }
  }, [isBoldActive, useBoldPipeline]);

  useEffect(() => {
    return () => {
      if (screenIntervalRef.current) clearInterval(screenIntervalRef.current);
      boldHandsFreeRef.current?.stop();
    };
  }, []);

  const handleSaveCharacterConfig = async (patch: Partial<AdminCharacterConfig>): Promise<boolean> => {
    try {
      const res = await fetch("/api/character", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(patch),
      });
      if (!res.ok) return false;
      const data = await res.json();
      if (data.config) {
        setCharacterConfig(data.config);
        if (data.config.voiceCuteness) {
          sessionRef.current?.setVoiceCuteness(data.config.voiceCuteness);
        }
        // Auto-reconnect active Live session so updated prompt, voice, or custom words apply immediately!
        if (stateRef.current !== "disconnected" && sessionRef.current) {
          const nextVoice = data.config.liveVoice || "Aoede";
          const nextPersona = activePersona;
          sessionRef.current.disconnect();
          setTimeout(() => {
            sessionRef.current?.connect({
              persona: nextPersona,
              voice: nextVoice,
            });
          }, 180);
        }
      }
      if (data.boldStatus) setBoldStatus(data.boldStatus);
      return true;
    } catch {
      return false;
    }
  };

  const captureFrameAndSend = () => {
    const video = screenVideoRef.current;
    if (!video || isPausedRef.current || !screenVisionRef.current || stateRef.current === "disconnected") return;
    try {
      if (video.videoWidth === 0 || video.videoHeight === 0) return;
      if (!screenCanvasRef.current) screenCanvasRef.current = document.createElement("canvas");
      const canvas = screenCanvasRef.current;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const maxDim = isMovieModeRef.current ? 768 : 960;
      let width = video.videoWidth;
      let height = video.videoHeight;
      if (width > maxDim || height > maxDim) {
        if (width > height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }
      canvas.width = width;
      canvas.height = height;
      ctx.drawImage(video, 0, 0, width, height);

      const base64 = canvas.toDataURL("image/jpeg", isMovieModeRef.current ? 0.5 : 0.55).split(",")[1];
      if (sessionRef.current && stateRef.current !== "disconnected") {
        sessionRef.current.sendVideoFrame(base64);
      }
    } catch {}
  };

  // Triggers an immediate natural Movie Partner comment based on the current movie scene
  const triggerMoviePartnerReaction = useCallback(
    (isOpening: boolean = false) => {
      if (
        !sessionRef.current ||
        stateRef.current !== "listening" ||
        isPausedRef.current ||
        !screenVisionRef.current ||
        isBoldActive
      ) {
        return;
      }
      captureFrameAndSend();
      setMovieReacting(true);
      const cue = isOpening
        ? "[MOVIE_PARTNER_CUE: Movie Night Opening] We just started screen-sharing a movie together! Take a quick look at the screen and give a super warm, excited, natural 1–2 sentence movie-night opening comment as my movie partner (like settling in on the couch together — never say 'screenshot' or 'screen share')."
        : MOVIE_PARTNER_CUES[movieCueIdxRef.current++ % MOVIE_PARTNER_CUES.length];

      setTimeout(() => {
        if (sessionRef.current && stateRef.current === "listening") {
          sessionRef.current.sendMovieCue(cue);
          lastActivityAtRef.current = Date.now();
          nextMovieTriggerAtRef.current = Date.now() + getNextMovieDelayMs(moviePace);
        }
        setMovieReacting(false);
      }, 280);
    },
    [isBoldActive, moviePace]
  );

  // Adaptive frame cadence: every 4.5s in Movie Partner Mode (smooth for 2h movies), every 2s in normal Vision
  useEffect(() => {
    if (!isScreenSharing) return;
    if (screenIntervalRef.current) clearInterval(screenIntervalRef.current);
    const intervalMs = isMovieMode ? 4500 : 2000;
    screenIntervalRef.current = setInterval(captureFrameAndSend, intervalMs);
    return () => {
      if (screenIntervalRef.current) {
        clearInterval(screenIntervalRef.current);
        screenIntervalRef.current = null;
      }
    };
  }, [isScreenSharing, isMovieMode]);

  // Cozy 1–2 Minute Movie Partner Check-In Loop (resets naturally whenever you or DELILAH are chatting!)
  useEffect(() => {
    if (!isScreenSharing || !isMovieMode || isBoldActive || isScreenSharingPaused || !screenVisionMode) {
      setNextMovieCheckInSec(null);
      return;
    }

    nextMovieTriggerAtRef.current = Date.now() + getNextMovieDelayMs(moviePace);

    const ticker = setInterval(() => {
      const now = Date.now();
      if (stateRef.current !== "listening") {
        // While DELILAH is speaking or connecting, pause countdown & give a fresh cushion after speech ends
        const minCushion = now + 20000;
        if (nextMovieTriggerAtRef.current < minCushion) {
          nextMovieTriggerAtRef.current = now + getNextMovieDelayMs(moviePace);
        }
        setNextMovieCheckInSec(Math.max(1, Math.round((nextMovieTriggerAtRef.current - now) / 1000)));
        return;
      }

      // If you and DELILAH just talked less than 35s ago, push the spontaneous cue back so she never interrupts your chat!
      const quietForMs = now - lastActivityAtRef.current;
      if (quietForMs < 35000 && nextMovieTriggerAtRef.current - now < 20000) {
        nextMovieTriggerAtRef.current = lastActivityAtRef.current + getNextMovieDelayMs(moviePace);
      }

      const remainingMs = nextMovieTriggerAtRef.current - now;
      if (remainingMs <= 0) {
        triggerMoviePartnerReaction(false);
      } else {
        setNextMovieCheckInSec(Math.ceil(remainingMs / 1000));
      }
    }, 1000);

    return () => clearInterval(ticker);
  }, [isScreenSharing, isMovieMode, isBoldActive, isScreenSharingPaused, screenVisionMode, moviePace, triggerMoviePartnerReaction]);

  const startScreenSharing = async (enableMoviePartner: boolean = false) => {
    setErrorText(null);
    setIsToolsMenuOpen(false);
    if (!supportsScreenShare) {
      mobilePhotoInputRef.current?.click();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 5 } },
        audio: false,
      });
      screenStreamRef.current = stream;

      const video = document.createElement("video");
      video.srcObject = stream;
      video.muted = true;
      video.playsInline = true;
      video.play().catch(() => {});
      screenVideoRef.current = video;

      setIsScreenSharing(true);
      setIsScreenSharingPaused(false);
      if (enableMoviePartner && !isBoldActive) {
        setIsMovieMode(true);
        setScreenVisionMode(true);
        // Automatically awaken DELILAH voice if not connected yet so Movie Night starts effortlessly!
        if (sessionRef.current && stateRef.current === "disconnected") {
          sessionRef.current.unlockOutputAudio();
          sessionRef.current.connect({
            persona: activePersona === "bold" ? "standard" : activePersona,
            voice: characterConfig?.liveVoice || "Aoede",
          });
        }
        // Give a cozy warm movie-night opening comment once the first movie frames arrive!
        setTimeout(() => {
          if (isMovieModeRef.current && stateRef.current === "listening") {
            triggerMoviePartnerReaction(true);
          }
        }, 3200);
      }

      stream.getVideoTracks()[0].onended = () => stopScreenSharing();
      setTimeout(captureFrameAndSend, 600);
    } catch (e: any) {
      if (e.name !== "NotAllowedError") {
        setErrorText(`Could not capture screen: ${e.message || e}`);
      }
    }
  };

  const stopScreenSharing = () => {
    if (screenIntervalRef.current) {
      clearInterval(screenIntervalRef.current);
      screenIntervalRef.current = null;
    }
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => {
        try { t.stop(); } catch {}
      });
      screenStreamRef.current = null;
    }
    if (screenVideoRef.current) {
      screenVideoRef.current.pause();
      screenVideoRef.current = null;
    }
    setIsScreenSharing(false);
    setIsScreenSharingPaused(false);
    setIsMovieMode(false);
    setNextMovieCheckInSec(null);
  };

  const handleMobileVisionFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const reader = new FileReader();
      reader.onload = async () => {
        const dataUrl = String(reader.result || "");
        const base64 = dataUrl.split(",")[1];
        if (!base64) return;
        if (sessionRef.current && stateRef.current !== "disconnected") {
          sessionRef.current.sendVideoFrame(base64);
          sessionRef.current.sendTextMessage("I just shared a photo/screenshot with you — take a look!");
        } else if (isAdmin) {
          const res = await fetch("/api/memories/snap", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "same-origin",
            body: JSON.stringify({ imageBase64: dataUrl }),
          });
          if (res.ok) {
            const d = await res.json();
            if (Array.isArray(d.memories)) setMemories(d.memories);
            setModelCaption("Saved your snapshot into visual memory!");
          }
        }
      };
      reader.readAsDataURL(file);
    } finally {
      if (mobilePhotoInputRef.current) mobilePhotoInputRef.current.value = "";
    }
  };

  const handleSnapScreen = async () => {
    const video = screenVideoRef.current;
    if (!video || isSnapping || !isAdmin) return;
    if (video.videoWidth === 0 || video.videoHeight === 0) return;

    setIsSnapping(true);
    setSnapSuccess(null);
    try {
      const tempCanvas = document.createElement("canvas");
      const maxDim = 1280;
      let width = video.videoWidth;
      let height = video.videoHeight;
      if (width > maxDim || height > maxDim) {
        if (width > height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }
      tempCanvas.width = width;
      tempCanvas.height = height;
      const ctx = tempCanvas.getContext("2d");
      if (!ctx) throw new Error("Canvas unavailable");
      ctx.drawImage(video, 0, 0, width, height);
      const dataUrl = tempCanvas.toDataURL("image/jpeg", 0.7);

      const res = await fetch("/api/memories/snap", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ imageBase64: dataUrl }),
      });
      if (!res.ok) throw new Error("Failed to save visual memory");
      const data = await res.json();
      if (Array.isArray(data.memories)) setMemories(data.memories);
      setSnapSuccess("Snap saved!");
      setTimeout(() => setSnapSuccess(null), 3000);
    } catch (err: any) {
      setErrorText(`Snap failed: ${err.message || err}`);
    } finally {
      setIsSnapping(false);
    }
  };

  const syncMemoriesToLiveSession = (summaryNote: string, updatedList: Memory[]) => {
    if (sessionRef.current && sessionRef.current.getState() !== "disconnected") {
      const compactFacts = updatedList.map((m) => `- [${m.category}] ${m.text}`).join("\n");
      sessionRef.current.sendContextMessage(
        `[SYSTEM MEMORY SYNC — ALREADY SAVED ON DISK, DO NOT CALL saveCustomMemory AND DO NOT SPEAK UNTIL USER TALKS. ${summaryNote} Current authoritative facts about Adnan:]\n${compactFacts}`
      );
    }
  };

  const handleRefreshMemories = useCallback(async () => {
    if (!isAdmin) return;
    const resp = await fetch("/api/memories", { credentials: "same-origin" });
    if (!resp.ok) throw new Error("Could not load memories.");
    const data = await resp.json();
    if (Array.isArray(data)) setMemories(data);
  }, [isAdmin]);

  const handleAddManualMemory = async (category: MemoryCategory, text: string) => {
    const resp = await fetch("/api/memories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ category, text }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data.error || `Failed to save memory (HTTP ${resp.status})`);
    }
    if (Array.isArray(data.memories)) {
      setMemories(data.memories);
      syncMemoriesToLiveSession(`Admin added memory: "${text}".`, data.memories);
    } else if (data?.memory?.id || data?.id) {
      const saved = data.memory || data;
      setMemories((prev) => {
        const next = [...prev.filter((m) => m.id !== saved.id), saved];
        syncMemoriesToLiveSession(`Admin added memory: "${text}".`, next);
        return next;
      });
    }
  };

  const handleDeleteMemory = async (id: string) => {
    const resp = await fetch(`/api/memories/${encodeURIComponent(id)}`, {
      method: "DELETE",
      credentials: "same-origin",
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data?.success) {
      throw new Error(data.error || `Failed to delete memory (HTTP ${resp.status})`);
    }
    if (Array.isArray(data.memories)) {
      setMemories(data.memories);
      syncMemoriesToLiveSession("Admin deleted a memory entry — forget the deleted fact.", data.memories);
    } else {
      setMemories((prev) => {
        const next = prev.filter((m) => m.id !== id);
        syncMemoriesToLiveSession("Admin deleted a memory entry — forget the deleted fact.", next);
        return next;
      });
    }
  };

  const handleUpdateMemory = async (id: string, category: MemoryCategory, text: string) => {
    const resp = await fetch(`/api/memories/${encodeURIComponent(id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ category, text }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data.error || `Failed to update memory (HTTP ${resp.status})`);
    }
    if (Array.isArray(data.memories)) {
      setMemories(data.memories);
      syncMemoriesToLiveSession(`Admin updated memory to: "${text}".`, data.memories);
    } else {
      const updated = data.memory || data;
      if (updated?.id) {
        setMemories((prev) => {
          const next = prev.map((m) => (m.id === id ? updated : m));
          syncMemoriesToLiveSession(`Admin updated memory to: "${text}".`, next);
          return next;
        });
      }
    }
  };

  const handleImportMemories = async (importedItems: Memory[], mode: "merge" | "replace") => {
    const resp = await fetch("/api/memories/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ memories: importedItems, mode }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data.error || `Failed to import memories (HTTP ${resp.status})`);
    }
    const updatedList = Array.isArray(data.memories) ? data.memories : Array.isArray(data) ? data : null;
    if (updatedList) {
      setMemories(updatedList);
      syncMemoriesToLiveSession(`Admin imported memories (${mode}).`, updatedList);
    }
  };

  const handleGenerateFile = async (intent: { type: string; filename: string; data?: any[]; content?: string }) => {
    try {
      const response = await fetch("/api/generate-file", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(intent),
      });
      const result = await response.json();
      if (result.success && result.file) {
        const fileWithContent = { ...result.file, content: intent.content };
        setGeneratedFiles((prev) => [fileWithContent, ...prev.filter((f) => f.id !== result.file.id)]);
        setIsFileChamberOpen(true);
      }
    } catch {}
  };

  const handleFileUploadAnalysis = (result: AnalyzedFileResult) => {
    const contentSnippet = result.rawText ? result.rawText.slice(0, 4000) : "No raw text available";
    const systemContext = `[System Context: The user just uploaded a file named '${result.filename}'. Content: '${contentSnippet}'. Analysis: '${result.analysis || "None"}'.]`;
    latestFileContextRef.current = systemContext;
    if (sessionRef.current && sessionRef.current.getState() !== "disconnected") {
      sessionRef.current.sendContextMessage(systemContext);
      lastSentContextRef.current = systemContext;
    }
  };

  useEffect(() => {
    sessionRef.current = new DelilahAudioSession({
      onStateChange: (newState) => {
        setState(newState);
        if (newState === "disconnected") {
          setCharacterState("idle");
          setMicStatus({ hasMic: false, isMuted: false, error: null });
        } else if (newState === "listening") {
          setCharacterState("idle");
          resetCaptionOnNextModelChunkRef.current = true;
          if (latestFileContextRef.current && latestFileContextRef.current !== lastSentContextRef.current) {
            sessionRef.current?.sendContextMessage(latestFileContextRef.current);
            lastSentContextRef.current = latestFileContextRef.current;
          }
        } else if (newState === "speaking") {
          setCharacterState("talking");
        }
      },
      onTranscription: (role, text) => {
        lastActivityAtRef.current = Date.now();
        if (role === "user") {
          setUserCaption(text);
          setModelCaption("");
          resetCaptionOnNextModelChunkRef.current = true;
          setCharacterState("thinking");
        } else if (role === "model") {
          setModelCaption((prev) => {
            const shouldReset = resetCaptionOnNextModelChunkRef.current;
            resetCaptionOnNextModelChunkRef.current = false;
            const rawNext = shouldReset ? text : prev + text;
            const { cleanText, fileIntent } = parseAndStripFileIntent(rawNext);
            if (fileIntent && (fileIntent.filename || fileIntent.content)) {
              const intentKey = `${fileIntent.filename}_${JSON.stringify(fileIntent.data || fileIntent.content || "")}`;
              if (!processedIntentsRef.current.has(intentKey)) {
                processedIntentsRef.current.add(intentKey);
                const downloadContent =
                  fileIntent.content || (fileIntent.data ? JSON.stringify(fileIntent.data, null, 2) : "");
                const downloadFilename = fileIntent.filename || "Updated_Note.txt";
                const mimeType =
                  fileIntent.type === "txt" || fileIntent.type === "text"
                    ? "text/plain"
                    : fileIntent.type === "csv"
                    ? "text/csv"
                    : "application/octet-stream";
                if (downloadContent) triggerFileDownload(downloadContent, downloadFilename, mimeType);
                handleGenerateFile(fileIntent);
              }
            }
            const detected = detectEmotionBilingual(cleanText);
            if (detected !== "idle") setActiveEmotion(detected);
            return cleanText;
          });
          setUserCaption("");
        }
      },
      onToolCall: (name, args, callback) => {
        if (name === "setEmotion") {
          const validEmotions: DelilahEmotion[] = [
            "idle", "happy", "excited", "curious", "thinking", "proud",
            "sad", "confused", "surprised", "embarrassed", "playful", "angry", "flirty",
          ];
          const em = String(args?.emotion || "idle").toLowerCase() as DelilahEmotion;
          if (validEmotions.includes(em)) {
            setActiveEmotion(em);
            callback({ result: `Visual emotion updated to ${em}.` });
          } else {
            callback({ result: "Emotion ignored." });
          }
          return;
        }

        const browserTools = [
          "browserOpen", "browserSearch", "browserClick", "browserMediaControl",
          "browserScroll", "browserType", "browserGoBack", "browserTabAction", "openWebsite",
        ];

        if (browserTools.includes(name)) {
          if (!activeProjectorUrlRef.current) {
            setActiveProjectorUrl("about:blank");
          }

          setBrowserTrigger({
            type: name === "openWebsite" ? "browserOpen" : name,
            args,
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            callback: (res) => {
              callback(res);
              setBrowserTrigger(null);
            },
          });
        } else if (name === "changeBackground") {
          const colorName = args.color?.toLowerCase();
          const validColors = ["violet", "crimson", "emerald", "celestial", "gold", "rose", "charcoal"];
          if (colorName && validColors.includes(colorName)) {
            setThemeColor(colorName);
            callback({ result: `Atmosphere shifted to ${colorName}.` });
          } else {
            callback({ error: `Unsupported color '${colorName}'.` });
          }
        } else {
          callback({ error: `Tool ${name} is not implemented.` });
        }
      },
      onError: (err) => setErrorText(err),
      onMemorySync: (updatedMemories) => {
        if (Array.isArray(updatedMemories)) setMemories(updatedMemories);
      },
      onLatencyUpdate: (info) => setLatencyInfo(info),
      onMicStatusChange: (hasMic, err) => {
        setMicStatus({
          hasMic,
          isMuted: sessionRef.current?.isMuted() || false,
          error: err || null,
        });
      },
    });

    return () => {
      sessionRef.current?.disconnect();
    };
  }, []);

  const dispatchBoldTurn = async (payload: { text?: string; audioBlob?: Blob; mimeType?: string }) => {
    if (isBoldTurnBusyRef.current) return;
    isBoldTurnBusyRef.current = true;
    boldHandsFreeRef.current?.setPaused(true);

    setErrorText(null);
    setIsBoldThinking(true);
    setCharacterState("thinking");
    setModelCaption("");
    if (payload.text) {
      setUserCaption(payload.text);
    } else {
      setUserCaption("Listening...");
    }

    sessionRef.current?.unlockOutputAudio();
    const startTs = performance.now();
    let receivedAudioChunks = 0;
    let llmProviderLabel = "";
    let latestSpokenInput = payload.text || "";
    let latestCleanReply = "";

    const resumeHandsFree = () => {
      isBoldTurnBusyRef.current = false;
      setCharacterState("idle");
      setIsBoldThinking(false);
      boldHandsFreeRef.current?.setPaused(false);
    };

    try {
      sessionRef.current?.beginExternalAudioStream(resumeHandsFree);

      let resp: Response;
      if (payload.audioBlob) {
        const mime = payload.mimeType || "audio/wav";
        const ext = mime.includes("wav") ? "wav" : mime.includes("mp4") || mime.includes("m4a") ? "m4a" : "webm";
        const fd = new FormData();
        fd.append("audio", payload.audioBlob, `voice.${ext}`);
        fd.append("mimeType", mime);
        fd.append("history", JSON.stringify(boldHistoryRef.current.slice(-10)));
        resp = await fetch("/api/bold/stream", {
          method: "POST",
          credentials: "same-origin",
          body: fd,
        });
      } else {
        resp = await fetch("/api/bold/stream", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({
            text: payload.text,
            history: boldHistoryRef.current.slice(-10),
          }),
        });
      }

      if (!resp.ok || !resp.body) {
        const errData = await resp.json().catch(() => ({}));
        throw new Error(errData.error || `BOLD stream HTTP ${resp.status}`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      const handleStreamEvent = async (ev: any) => {
        if (ev.type === "ignored") {
          // Background noise / silence detected — quietly resume hands-free listening without fake replies!
          setUserCaption("");
          resumeHandsFree();
          return;
        }
        if (ev.type === "error") {
          throw new Error(ev.error || "BOLD stream error.");
        }
        if (ev.type === "transcript" && ev.text) {
          latestSpokenInput = ev.text;
          setUserCaption(ev.text);
          return;
        }
        if (ev.type === "reply") {
          llmProviderLabel = ev.llmProvider || "";
          const { cleanText, fileIntent } = parseAndStripFileIntent(ev.displayText || ev.rawText || "");
          latestCleanReply = cleanText;
          if (fileIntent && (fileIntent.filename || fileIntent.content)) {
            handleGenerateFile(fileIntent);
          }
          setModelCaption(cleanText);
          setActiveEmotion((ev.emotion as DelilahEmotion) || detectEmotionBilingual(cleanText));
          setBoldNotice(ev.notice || null);
          setBoldHistory((prev) =>
            [
              ...prev,
              ...(latestSpokenInput ? [{ role: "user" as const, content: latestSpokenInput }] : []),
              { role: "assistant" as const, content: ev.rawText || cleanText },
            ].slice(-12)
          );
          return;
        }
        if (ev.type === "audio_chunk" && ev.audioBase64 && sessionRef.current) {
          const isFirstChunk = receivedAudioChunks === 0;
          receivedAudioChunks++;
          if (isFirstChunk) {
            setIsBoldThinking(false);
            setCharacterState("talking");
          }
          if (ev.mimeType === "audio/pcm") {
            sessionRef.current.playAudioPCMChunk(
              ev.audioBase64,
              ev.sampleRate || 24000,
              isFirstChunk ? startTs : undefined,
              "bold_tts"
            );
          } else {
            await sessionRef.current.playEncodedAudio(
              ev.audioBase64,
              ev.mimeType || "audio/mpeg",
              isFirstChunk ? startTs : undefined
            );
          }
          return;
        }
        if (ev.type === "done") {
          if (llmProviderLabel || ev.ttsProvider) {
            setBoldEngineTag(`${llmProviderLabel}${ev.ttsProvider ? ` • ${ev.ttsProvider}` : ""}`);
          }
        }
      };

      while (true) {
        const { value, done } = await reader.read();
        if (value) {
          buffer += decoder.decode(value, { stream: true });
          let nlIndex: number;
          while ((nlIndex = buffer.indexOf("\n")) !== -1) {
            const line = buffer.slice(0, nlIndex).trim();
            buffer = buffer.slice(nlIndex + 1);
            if (line) {
              await handleStreamEvent(JSON.parse(line));
            }
          }
        }
        if (done) break;
      }

      if (buffer.trim()) {
        await handleStreamEvent(JSON.parse(buffer.trim()));
      }

      if (receivedAudioChunks > 0 && sessionRef.current) {
        // Unlocks hands-free listening the instant the last queued PCM/MP3 chunk finishes playing!
        sessionRef.current.markExternalStreamComplete();
      } else if (typeof window !== "undefined" && "speechSynthesis" in window && latestCleanReply) {
        try {
          window.speechSynthesis.cancel();
          const utter = new SpeechSynthesisUtterance(latestCleanReply);
          utter.onstart = () => {
            setIsBoldThinking(false);
            setCharacterState("talking");
          };
          utter.onend = () => resumeHandsFree();
          utter.onerror = () => resumeHandsFree();
          window.speechSynthesis.speak(utter);
        } catch {
          resumeHandsFree();
        }
      } else {
        resumeHandsFree();
      }
    } catch (err: any) {
      setErrorText(err?.message || "BOLD Mode failed.");
      sessionRef.current?.stopAllAudio();
      resumeHandsFree();
    }
  };

  const handleToggleBoldVoice = async () => {
    sessionRef.current?.unlockOutputAudio();

    if (isBoldHandsFree) {
      // Single tap hangs up Hands-Free DARK DELILAH Call cleanly
      boldHandsFreeRef.current?.stop();
      boldHandsFreeRef.current = null;
      sessionRef.current?.stopAllAudio();
      isBoldTurnBusyRef.current = false;
      setIsBoldHandsFree(false);
      setIsBoldUserSpeaking(false);
      setIsBoldMicMuted(false);
      setIsBoldThinking(false);
      setCharacterState("idle");
      setUserCaption("");
      return;
    }

    try {
      setErrorText(null);
      sessionRef.current?.stopAllAudio();
      const hf = new HandsFreeBoldSession({
        onSpeechStateChange: (speaking) => {
          setIsBoldUserSpeaking(speaking);
          if (speaking) {
            setUserCaption("Hearing you...");
          }
        },
        onUtterance: (wavBlob, mimeType) => {
          setIsBoldUserSpeaking(false);
          dispatchBoldTurn({ audioBlob: wavBlob, mimeType });
        },
      });
      await hf.start();
      boldHandsFreeRef.current = hf;
      setIsBoldHandsFree(true);
      setIsBoldMicMuted(false);
      setUserCaption("");
    } catch (err: any) {
      setErrorText(err?.message || "Microphone permission denied.");
    }
  };

  const handleToggleConnection = async () => {
    setErrorText(null);
    if (useBoldPipeline) {
      await handleToggleBoldVoice();
      return;
    }

    if (!sessionRef.current) return;
    sessionRef.current.unlockOutputAudio();

    if (state === "disconnected") {
      await sessionRef.current.connect({
        persona: activePersona,
        voice: characterConfig?.liveVoice || "Aoede",
      });
    } else {
      sessionRef.current.disconnect();
    }
  };

  const handleSendTextMessage = async (customText?: string) => {
    const textToSend = (customText !== undefined ? customText : textPrompt).trim();
    if (!textToSend) return;
    setTextPrompt("");

    if (useBoldPipeline) {
      await dispatchBoldTurn({ text: textToSend });
      return;
    }

    if (!sessionRef.current) return;
    sessionRef.current.unlockOutputAudio();

    if (state === "disconnected") {
      sessionRef.current.connect({
        persona: activePersona,
        voice: characterConfig?.liveVoice || "Aoede",
      });
      sessionRef.current.sendTextMessage(textToSend);
      return;
    }

    sessionRef.current.sendTextMessage(textToSend);
  };

  const handleToggleMic = async () => {
    if (useBoldPipeline) {
      if (!isBoldHandsFree) {
        await handleToggleBoldVoice();
      } else if (boldHandsFreeRef.current) {
        const nextMuted = boldHandsFreeRef.current.toggleMute();
        setIsBoldMicMuted(nextMuted);
      }
      return;
    }
    if (!sessionRef.current) return;
    sessionRef.current.unlockOutputAudio();
    if (state === "disconnected") {
      await sessionRef.current.connect({
        persona: activePersona,
        voice: characterConfig?.liveVoice || "Aoede",
      });
      return;
    }
    if (!micStatus.hasMic) {
      const granted = await sessionRef.current.enableMicrophone();
      setMicStatus({
        hasMic: granted,
        isMuted: false,
        error: granted ? null : sessionRef.current.getMicError(),
      });
    } else {
      const isMuted = await sessionRef.current.toggleMute();
      setMicStatus((prev) => ({ ...prev, isMuted }));
    }
  };

  const getAmbientStyles = () => {
    if (isBoldActive) return "from-rose-950/70 via-[#0a0106] to-[#020103]";
    switch (themeColor) {
      case "violet":
        return "from-purple-950/40 via-[#05030d] to-[#020205]";
      case "crimson":
        return "from-red-950/40 via-[#090206] to-[#020205]";
      case "emerald":
        return "from-emerald-950/35 via-[#020a09] to-[#020205]";
      case "celestial":
        return "from-sky-950/40 via-[#030712] to-[#020205]";
      case "gold":
        return "from-amber-950/30 via-[#080602] to-[#020205]";
      case "rose":
        return "from-rose-950/40 via-[#09030a] to-[#020205]";
      default:
        return "from-slate-900/40 via-[#03050c] to-[#020205]";
    }
  };

  const handlePersonaSwitch = async (newPersona: PersonaMode) => {
    if (PERSONA_CONFIGS[newPersona]?.adminOnly && !isAdmin) return;
    sessionRef.current?.unlockOutputAudio();
    setActivePersona(newPersona);
    setStoredActivePersona(newPersona);

    const willUsePipeline = newPersona === "bold" && characterConfig?.boldEngine === "pipeline";
    if (!willUsePipeline && state !== "disconnected") {
      sessionRef.current?.disconnect();
      setTimeout(() => {
        sessionRef.current?.connect({
          persona: newPersona,
          voice: characterConfig?.liveVoice || "Aoede",
        });
      }, 160);
    }
  };

  const hasActiveToolDot = isScreenSharing || Boolean(activeProjectorUrl) || generatedFiles.length > 0;

  return (
    <div
      id="delilah-holographic-desktop"
      className={`relative w-full h-[100dvh] overflow-hidden bg-[#020205] text-white bg-gradient-to-b ${getAmbientStyles()} theme-transition flex flex-col justify-between safe-area-shell select-none`}
    >
      {/* Hidden iOS/Mobile Photo Vision Picker */}
      <input
        ref={mobilePhotoInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleMobileVisionFile}
      />

      {/* Full-Viewport Seamless Character Stage */}
      <div className="absolute inset-0 z-0 pointer-events-none select-none">
        <DelilahCoreVisualizer
          session={sessionRef.current}
          extraInputAnalyser={useBoldPipeline ? boldHandsFreeRef.current?.inputAnalyser || null : null}
          state={useBoldPipeline ? (isBoldHandsFree ? (characterState === "talking" ? "speaking" : "listening") : "disconnected") : state}
          themeColor={themeColor}
          activeEmotion={activeEmotion}
          characterState={characterState}
          isBoldMode={isBoldActive}
        />
      </div>

      {/* Bottom Readability Scrim — Keeps Subtitles & Controls Crisp Without Hard Edges */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-[#020205] via-[#020205]/80 to-transparent z-10" />

      {/* ULTRA-CLEAN MINIMAL HEADER — Brand on Left, ONE Unified Menu Button + Mode Pill on Right */}
      <header className="relative z-40 flex items-center justify-between gap-2 w-full max-w-5xl mx-auto">
        <div className="flex items-center gap-2.5">
          <span
            className={`text-xs sm:text-sm font-semibold tracking-[0.38em] uppercase font-sans transition-colors duration-500 ${
              isBoldActive
                ? "text-rose-200 drop-shadow-[0_0_12px_rgba(244,63,94,0.85)]"
                : "text-white/80"
            }`}
          >
            {isBoldActive ? "DARK DELILAH" : "DELILAH"}
          </span>
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              isBoldActive
                ? "bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.9)] animate-pulse"
                : state === "listening" || state === "speaking"
                ? "bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.8)]"
                : "bg-white/25"
            }`}
          />
        </div>

        <div className="flex items-center gap-2 relative">
          {/* ONE UNIFIED TOOLS / SETTINGS POPUP BUTTON */}
          <button
            id="delilah-tools-menu-btn"
            onClick={() => setIsToolsMenuOpen((v) => !v)}
            className={`relative flex items-center gap-1.5 px-3 py-1.5 rounded-full border transition text-[11px] font-mono font-semibold cursor-pointer active:scale-95 backdrop-blur-xl ${
              isToolsMenuOpen
                ? "bg-white/15 border-cyan-400/60 text-white shadow-[0_0_18px_rgba(34,211,238,0.2)]"
                : "bg-slate-900/75 hover:bg-slate-800/90 border-white/12 text-slate-200 hover:border-white/25"
            }`}
            title="Open Tools, Browser, Files, Vision, Topics & Settings"
          >
            <LayoutGrid size={13} className={isToolsMenuOpen ? "text-cyan-300" : "text-slate-300"} />
            <span>MENU</span>
            {hasActiveToolDot && (
              <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse" />
            )}
          </button>

          {/* User Mode / Admin Mode PIN Gate */}
          <UserNav
            onOpenAdmin={() => openAdminOnTab("persona")}
            activePersona={activePersona}
            onAdminLocked={() => {
              sessionRef.current?.disconnect();
              setActivePersona("standard");
              setStoredActivePersona("standard");
              setThemeColor("charcoal");
              setBoldHistory([]);
              setBoldNotice(null);
            }}
          />

          {/* UNIFIED GLASS COMMAND POPOVER */}
          <AnimatePresence>
            {isToolsMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setIsToolsMenuOpen(false)}
                />
                <motion.div
                  id="delilah-tools-popover"
                  initial={{ opacity: 0, y: 10, scale: 0.95 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 10, scale: 0.95 }}
                  transition={{ duration: 0.18 }}
                  className="absolute right-0 top-11 z-50 w-72 sm:w-80 p-3.5 rounded-3xl bg-slate-950/95 border border-white/15 backdrop-blur-2xl shadow-[0_20px_60px_rgba(0,0,0,0.85)] space-y-3"
                >
                  <div className="flex items-center justify-between px-1">
                    <span className="text-[10px] font-mono font-bold uppercase tracking-widest text-slate-400">
                      DELILAH Command Menu
                    </span>
                    <button
                      onClick={() => setIsToolsMenuOpen(false)}
                      className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
                    >
                      <X size={13} />
                    </button>
                  </div>

                  {/* Tool Action Tiles */}
                  <div className="grid grid-cols-2 gap-2 text-left">
                    <button
                      onClick={() => {
                        setIsToolsMenuOpen(false);
                        setActiveProjectorUrl(activeProjectorUrl ? null : "about:blank");
                      }}
                      className={`p-3 rounded-2xl border transition flex flex-col gap-1.5 cursor-pointer ${
                        activeProjectorUrl
                          ? "bg-indigo-500/20 border-indigo-400/50 text-indigo-200"
                          : "bg-white/[0.04] hover:bg-white/[0.08] border-white/10 text-slate-200"
                      }`}
                    >
                      <Globe size={16} className="text-indigo-400" />
                      <div>
                        <div className="text-xs font-semibold">Browser</div>
                        <div className="text-[10px] text-slate-400 font-mono">Web &amp; YouTube</div>
                      </div>
                    </button>

                    <button
                      onClick={() => {
                        setIsToolsMenuOpen(false);
                        setIsFileChamberOpen(true);
                      }}
                      className={`p-3 rounded-2xl border transition flex flex-col gap-1.5 cursor-pointer relative ${
                        generatedFiles.length > 0
                          ? "bg-cyan-500/15 border-cyan-400/40 text-cyan-200"
                          : "bg-white/[0.04] hover:bg-white/[0.08] border-white/10 text-slate-200"
                      }`}
                    >
                      <div className="flex items-center justify-between w-full">
                        <FolderKanban size={16} className="text-cyan-400" />
                        {generatedFiles.length > 0 && (
                          <span className="px-1.5 py-0.5 rounded-full bg-cyan-500 text-slate-950 font-mono text-[9px] font-bold">
                            {generatedFiles.length}
                          </span>
                        )}
                      </div>
                      <div>
                        <div className="text-xs font-semibold">Files</div>
                        <div className="text-[10px] text-slate-400 font-mono">Upload &amp; Export</div>
                      </div>
                    </button>

                    <button
                      onClick={isScreenSharing ? () => { stopScreenSharing(); setIsToolsMenuOpen(false); } : () => startScreenSharing(false)}
                      className={`p-3 rounded-2xl border transition flex flex-col gap-1.5 cursor-pointer ${
                        isScreenSharing && !isMovieMode
                          ? "bg-cyan-500/20 border-cyan-400/50 text-cyan-200"
                          : "bg-white/[0.04] hover:bg-white/[0.08] border-white/10 text-slate-200"
                      }`}
                    >
                      {supportsScreenShare ? (
                        <Monitor size={16} className="text-emerald-400" />
                      ) : (
                        <ImagePlus size={16} className="text-emerald-400" />
                      )}
                      <div>
                        <div className="text-xs font-semibold">
                          {supportsScreenShare ? (isScreenSharing ? "Stop Screen" : "Screen Share") : "Vision Photo"}
                        </div>
                        <div className="text-[10px] text-slate-400 font-mono">
                          {supportsScreenShare ? "Live Vision" : "iOS Snapshot"}
                        </div>
                      </div>
                    </button>

                    {!isBoldActive && supportsScreenShare && (
                      <button
                        onClick={() => {
                          setIsToolsMenuOpen(false);
                          if (isScreenSharing && isMovieMode) {
                            setIsMovieMode(false);
                          } else if (isScreenSharing) {
                            setIsMovieMode(true);
                            setScreenVisionMode(true);
                            triggerMoviePartnerReaction(true);
                          } else {
                            startScreenSharing(true);
                          }
                        }}
                        className={`p-3 rounded-2xl border transition flex flex-col gap-1.5 cursor-pointer ${
                          isMovieMode && isScreenSharing
                            ? "bg-violet-500/25 border-violet-400/60 text-violet-100 shadow-[0_0_20px_rgba(167,139,250,0.2)]"
                            : "bg-violet-500/10 hover:bg-violet-500/20 border-violet-500/25 text-violet-200"
                        }`}
                      >
                        <div className="flex items-center justify-between w-full">
                          <Clapperboard size={16} className="text-violet-300" />
                          {isMovieMode && isScreenSharing && (
                            <span className="w-1.5 h-1.5 rounded-full bg-violet-300 animate-ping" />
                          )}
                        </div>
                        <div>
                          <div className="text-xs font-semibold">Movie Night</div>
                          <div className="text-[10px] text-violet-300/80 font-mono">
                            {isMovieMode && isScreenSharing ? "Watching Together" : "Watch Partner"}
                          </div>
                        </div>
                      </button>
                    )}

                    <button
                      onClick={() => {
                        setIsToolsMenuOpen(false);
                        setShowGuide((v) => !v);
                      }}
                      className="p-3 rounded-2xl border bg-white/[0.04] hover:bg-white/[0.08] border-white/10 text-slate-200 transition flex flex-col gap-1.5 cursor-pointer"
                    >
                      <Compass size={16} className="text-amber-400" />
                      <div>
                        <div className="text-xs font-semibold">Topics</div>
                        <div className="text-[10px] text-slate-400 font-mono">Voice Prompts</div>
                      </div>
                    </button>

                    {isAdmin && (
                      <>
                        <button
                          onClick={() => {
                            setIsToolsMenuOpen(false);
                            setShowMemoryDashboard(true);
                          }}
                          className="p-3 rounded-2xl border bg-purple-500/10 hover:bg-purple-500/20 border-purple-500/30 text-purple-200 transition flex flex-col gap-1.5 cursor-pointer"
                        >
                          <div className="flex items-center justify-between w-full">
                            <Brain size={16} className="text-purple-400" />
                            <span className="text-[10px] font-mono text-purple-300">{memories.length}</span>
                          </div>
                          <div>
                            <div className="text-xs font-semibold">Recalls</div>
                            <div className="text-[10px] text-purple-300/70 font-mono">Memory Vault</div>
                          </div>
                        </button>

                        <button
                          onClick={() => openAdminOnTab("apis")}
                          className="p-3 rounded-2xl border bg-amber-500/10 hover:bg-amber-500/20 border-amber-500/30 text-amber-200 transition flex flex-col gap-1.5 cursor-pointer"
                        >
                          <KeyRound size={16} className="text-amber-400" />
                          <div>
                            <div className="text-xs font-semibold">API Keys</div>
                            <div className="text-[10px] text-amber-300/75 font-mono">.env &amp; Engines</div>
                          </div>
                        </button>
                      </>
                    )}
                  </div>

                  {/* Admin Quick BOLD Studio Shortcut */}
                  {isAdmin && (
                    <button
                      onClick={() => openAdminOnTab("persona")}
                      className="w-full py-2 px-3 rounded-2xl bg-gradient-to-r from-rose-500/20 to-amber-500/15 hover:from-rose-500/30 hover:to-amber-500/25 border border-rose-500/30 text-rose-200 text-xs font-mono font-bold flex items-center justify-between transition cursor-pointer"
                    >
                      <span className="flex items-center gap-1.5">
                        <Flame size={13} className="text-rose-400" />
                        BOLD &amp; Persona Studio
                      </span>
                      <span className="text-[10px] uppercase text-rose-300">{activePersona}</span>
                    </button>
                  )}

                  {/* Quick Theme Atmosphere Swatches */}
                  <div className="pt-2 border-t border-white/10">
                    <div className="flex items-center justify-between mb-2 px-1">
                      <span className="text-[10px] font-mono uppercase text-slate-400 flex items-center gap-1">
                        <Palette size={11} /> Atmosphere
                      </span>
                      <span className="text-[10px] font-mono text-slate-500 uppercase">{themeColor}</span>
                    </div>
                    <div className="flex items-center justify-between gap-1.5 px-1">
                      {THEME_SWATCHES.map((sw) => (
                        <button
                          key={sw.id}
                          type="button"
                          onClick={() => setThemeColor(sw.id)}
                          title={sw.label}
                          className={`w-6 h-6 rounded-full ${sw.dot} transition cursor-pointer ${
                            themeColor === sw.id
                              ? "ring-2 ring-white ring-offset-2 ring-offset-slate-950 scale-110"
                              : "opacity-60 hover:opacity-100"
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                </motion.div>
              </>
            )}
          </AnimatePresence>
        </div>
      </header>

      {/* MAIN CENTER STAGE */}
      <main className="relative z-20 flex-1 w-full max-w-4xl mx-auto flex flex-col items-center justify-between py-2">
        {/* Compact Admin BOLD Status Bar */}
        <AnimatePresence>
          {isBoldActive && (
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="mt-1 flex items-center flex-wrap justify-center gap-2 px-3 py-1 rounded-full bg-rose-950/70 border border-rose-500/40 backdrop-blur-xl text-[10px] font-mono shadow-lg"
            >
              <Flame size={12} className="text-rose-400 animate-pulse" />
              <span className="font-bold text-rose-200 tracking-wider">DARK DELILAH • BOLD</span>
              <span className="hidden sm:inline text-rose-300/80">
                • {useBoldPipeline ? boldEngineTag || "Open-Weights Pipeline" : "Instant Live Voice"}
              </span>
              <button
                onClick={() => openAdminOnTab("persona")}
                className="px-2 py-0.5 rounded-full bg-white/10 hover:bg-white/20 text-rose-100 flex items-center gap-1 cursor-pointer"
              >
                <Sliders size={10} /> Tune
              </button>
              <button
                onClick={() => openAdminOnTab("apis")}
                className="px-2 py-0.5 rounded-full bg-cyan-500/15 hover:bg-cyan-500/30 text-cyan-200 flex items-center gap-1 cursor-pointer"
              >
                <KeyRound size={10} /> APIs
              </button>
              <button
                onClick={() => handlePersonaSwitch("standard")}
                className="px-2 py-0.5 rounded-full bg-rose-500/20 hover:bg-rose-500/35 text-rose-200 cursor-pointer"
              >
                Exit
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Browser Projection Mini-Pill */}
        <AnimatePresence>
          {activeProjectorUrl && (
            <div className="absolute inset-x-0 top-12 z-30 flex justify-center p-2">
              <motion.div
                initial={{ opacity: 0, y: -15 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -15 }}
                className="flex items-center justify-between gap-3 p-3 rounded-2xl border border-indigo-500/25 bg-indigo-950/60 backdrop-blur-xl shadow-lg w-full max-w-md"
              >
                <div className="flex items-center gap-2.5 overflow-hidden">
                  <Globe size={16} className="text-indigo-300 shrink-0" />
                  <p className="text-xs text-indigo-200 truncate">{activeProjectorUrl}</p>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => setActiveProjectorUrl(activeProjectorUrl)}
                    className="p-1.5 rounded-lg bg-indigo-500 text-white"
                  >
                    <Maximize2 size={13} />
                  </button>
                  <button
                    onClick={() => setActiveProjectorUrl(null)}
                    className="p-1.5 rounded-lg hover:bg-white/10 text-slate-300"
                  >
                    <X size={13} />
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        <div className="flex-1" />

        {/* Subtitles & Live Status */}
        <div
          id="cinematic-subtitles"
          className="w-full max-w-2xl flex flex-col items-center justify-center text-center px-4 relative z-25 mb-2 pointer-events-none min-h-[3.5rem]"
        >
          <AnimatePresence mode="wait">
            {(() => {
              const textType = modelCaption ? "model" : userCaption ? "user" : "status";
              const activeText = modelCaption
                ? modelCaption
                : userCaption
                ? userCaption
                : useBoldPipeline
                ? isBoldThinking
                  ? "DARK DELILAH is cooking a reply..."
                  : isBoldUserSpeaking
                  ? "Hearing you — pause naturally when done..."
                  : isBoldHandsFree
                  ? isBoldMicMuted
                    ? "Hands-free muted — tap mic to resume."
                    : "Hands-free live — speak freely in Bangla or English."
                  : "Tap the flame orb once for hands-free DARK DELILAH, or type below."
                : state === "listening"
                ? isBoldActive
                  ? "DARK DELILAH is listening. Speak freely..."
                  : "I am listening. Speak freely..."
                : state === "connecting"
                ? isBoldActive
                  ? "Awakening DARK DELILAH..."
                  : "Awakening emotional voice link..."
                : isBoldActive
                ? "Tap the flame orb to awaken DARK DELILAH."
                : isAdmin
                ? "Tap the orb to awaken DELILAH."
                : "Tap the orb to talk with DELILAH.";

              return (
                <motion.div
                  key={`${textType}-${activeText.slice(0, 24)}`}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.3 }}
                  className="w-full"
                >
                  {textType === "model" && (
                    <h2 className="text-base sm:text-xl font-light text-white leading-relaxed font-display drop-shadow-[0_2px_16px_rgba(0,0,0,0.95)]">
                      {activeText}
                    </h2>
                  )}
                  {textType === "user" && (
                    <p className="text-cyan-300 font-mono text-xs sm:text-sm tracking-wide flex items-center justify-center gap-2 drop-shadow">
                      <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse" />
                      <span>&ldquo;{activeText}&rdquo;</span>
                    </p>
                  )}
                  {textType === "status" && (
                    <span className="text-[11px] sm:text-xs uppercase tracking-[0.22em] font-medium text-white/45 font-sans">
                      {activeText}
                    </span>
                  )}
                </motion.div>
              );
            })()}
          </AnimatePresence>

          {boldNotice && isBoldActive && (
            <p className="mt-2 text-[10px] font-mono text-amber-300/85 bg-amber-950/50 border border-amber-500/25 px-2.5 py-1 rounded-full">
              {boldNotice}
            </p>
          )}
        </div>

        {/* Quick Topics Popover */}
        <AnimatePresence>
          {showGuide && (
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="p-4 rounded-2xl border border-white/15 bg-slate-950/95 backdrop-blur-2xl max-w-md w-full absolute top-14 z-40 shadow-2xl text-left"
            >
              <div className="flex items-center justify-between mb-2.5">
                <span className="font-mono text-xs font-bold text-indigo-300 uppercase">Try Asking DELILAH</span>
                <button onClick={() => setShowGuide(false)} className="text-slate-400 hover:text-white cursor-pointer">
                  <X size={14} />
                </button>
              </div>
              <div className="space-y-1.5 text-xs text-slate-200">
                {[
                  "Open YouTube and play lofi music",
                  "Shift your atmosphere to violet or gold",
                  "Speak with me in Bangla / Sylheti!",
                ].map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    onClick={() => {
                      setShowGuide(false);
                      handleSendTextMessage(sample);
                    }}
                    className="w-full text-left p-2.5 rounded-xl bg-white/5 hover:bg-white/10 transition cursor-pointer"
                  >
                    &quot;{sample}&quot;
                  </button>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Global Error Banner */}
        <AnimatePresence>
          {errorText && (
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 12 }}
              className="mb-2 flex items-start gap-2.5 p-3 rounded-2xl border border-rose-500/30 bg-rose-950/75 backdrop-blur-xl max-w-md w-full text-left z-30"
            >
              <CircleAlert className="text-rose-400 shrink-0 mt-0.5" size={16} />
              <div className="min-w-0 flex-1">
                <p className="text-xs text-rose-100 leading-relaxed">{errorText}</p>
                <div className="mt-1.5 flex items-center gap-3">
                  {isAdmin && (
                    <button
                      onClick={() => {
                        setErrorText(null);
                        openAdminOnTab("apis");
                      }}
                      className="text-[10px] font-bold text-cyan-300 underline font-mono uppercase cursor-pointer"
                    >
                      Open API Keys
                    </button>
                  )}
                  <button
                    onClick={() => setErrorText(null)}
                    className="text-[10px] font-bold text-rose-300 underline font-mono uppercase cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      {/* FOOTER CONTROLS (Clean, Balanced & iOS-Friendly) */}
      <footer className="relative z-20 w-full max-w-lg mx-auto flex flex-col items-center gap-3 pb-1">
        {!useBoldPipeline && state !== "disconnected" && !micStatus.hasMic && (
          <div className="flex flex-wrap items-center justify-center gap-2 px-3 py-1.5 rounded-2xl bg-amber-500/10 border border-amber-500/25 text-amber-200 text-[11px] max-w-md text-center">
            <MicOff size={12} className="text-amber-400 shrink-0" />
            <span>{micStatus.error || "Speaker & Text mode (mic inactive)"}</span>
            <button
              onClick={handleToggleMic}
              className="px-2 py-0.5 rounded bg-amber-500/25 hover:bg-amber-500/35 text-amber-100 text-[10px] font-semibold cursor-pointer"
            >
              Retry Mic
            </button>
          </div>
        )}

        {!useBoldPipeline && state !== "disconnected" && micStatus.hasMic && (
          <div
            className={`flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[10px] font-mono ${
              isBoldActive
                ? "bg-rose-500/15 border-rose-500/35 text-rose-200"
                : "bg-cyan-500/10 border-cyan-500/25 text-cyan-300"
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                micStatus.isMuted
                  ? "bg-amber-400"
                  : isBoldActive
                  ? "bg-rose-400 animate-ping"
                  : "bg-cyan-400 animate-ping"
              }`}
            />
            <span>
              {micStatus.isMuted
                ? "MIC MUTED"
                : isBoldActive
                ? "DARK DELILAH LIVE MIC"
                : "LIVE MIC ACTIVE"}
            </span>
          </div>
        )}

        {useBoldPipeline && isBoldHandsFree && (
          <div className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-rose-500/15 border border-rose-500/35 text-rose-200 text-[10px] font-mono">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                isBoldMicMuted
                  ? "bg-amber-400"
                  : isBoldUserSpeaking
                  ? "bg-orange-400 animate-ping"
                  : characterState === "talking"
                  ? "bg-rose-400 animate-pulse"
                  : "bg-emerald-400 animate-pulse"
              }`}
            />
            <span>
              {isBoldMicMuted
                ? "HANDS-FREE MUTED"
                : isBoldUserSpeaking
                ? "HEARING YOUR VOICE..."
                : isBoldThinking
                ? "COOKING REPLY..."
                : characterState === "talking"
                ? "DARK DELILAH SPEAKING"
                : "HANDS-FREE LIVE • SPEAK FREELY"}
            </span>
          </div>
        )}

        {/* Text Prompt Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSendTextMessage();
          }}
          className="w-full relative flex items-center"
        >
          <input
            type="text"
            value={textPrompt}
            onChange={(e) => setTextPrompt(e.target.value)}
            placeholder={
              isBoldActive
                ? "Type in Bangla / Banglish / English (BOLD)..."
                : state === "disconnected"
                ? "Type a message or tap the orb to speak..."
                : "Speak aloud or type your message..."
            }
            className={`w-full pl-4 pr-24 py-2.5 rounded-full bg-slate-900/80 border text-sm sm:text-xs text-slate-100 placeholder-slate-500 backdrop-blur-xl focus:outline-none transition shadow-lg ${
              isBoldActive
                ? "border-rose-500/35 focus:border-rose-400"
                : "border-white/12 hover:border-white/25 focus:border-cyan-400/70"
            }`}
          />
          <div className="absolute right-1.5 flex items-center gap-1">
            <button
              type="button"
              onClick={handleToggleMic}
              className={`p-2 rounded-full transition cursor-pointer ${
                useBoldPipeline
                  ? isBoldHandsFree && !isBoldMicMuted
                    ? "text-rose-400 bg-rose-500/20 animate-pulse"
                    : "text-slate-400 hover:text-white hover:bg-white/10"
                  : micStatus.hasMic && !micStatus.isMuted
                  ? isBoldActive
                    ? "text-rose-400 hover:bg-rose-500/15"
                    : "text-cyan-400 hover:bg-cyan-500/10"
                  : "text-slate-400 hover:text-white hover:bg-white/10"
              }`}
              title={
                useBoldPipeline
                  ? isBoldHandsFree
                    ? isBoldMicMuted
                      ? "Unmute Hands-Free Mic"
                      : "Mute Hands-Free Mic"
                    : "Start Hands-Free BOLD Voice"
                  : "Toggle Microphone"
              }
            >
              {(useBoldPipeline ? isBoldHandsFree && !isBoldMicMuted : micStatus.hasMic && !micStatus.isMuted) ? (
                <Mic size={15} />
              ) : (
                <MicOff size={15} />
              )}
            </button>
            <button
              type="submit"
              disabled={!textPrompt.trim() || isBoldThinking}
              className={`p-2 rounded-full text-white disabled:opacity-30 transition cursor-pointer shadow-md ${
                isBoldActive
                  ? "bg-gradient-to-r from-rose-600 to-orange-500"
                  : "bg-gradient-to-r from-cyan-500 to-blue-600"
              }`}
              title="Send"
            >
              <Send size={14} />
            </button>
          </div>
        </form>

        {/* Primary Voice Orb */}
        <div className="flex items-center justify-center relative">
          <button
            onClick={handleToggleConnection}
            className={`w-16 h-16 sm:w-[74px] sm:h-[74px] rounded-full flex items-center justify-center transition-all duration-300 cursor-pointer active:scale-95 ${
              useBoldPipeline
                ? isBoldHandsFree
                  ? isBoldUserSpeaking
                    ? "bg-orange-600 border-2 border-amber-300 text-white shadow-[0_0_46px_rgba(249,115,22,0.75)] scale-110 animate-pulse"
                    : isBoldThinking
                    ? "bg-rose-700/90 border border-rose-300 text-white animate-pulse"
                    : "bg-rose-600/90 border-2 border-rose-300 text-white shadow-[0_0_40px_rgba(244,63,94,0.65)] scale-105"
                  : isBoldThinking
                  ? "bg-orange-600/80 border border-amber-300 text-white animate-pulse"
                  : "bg-gradient-to-br from-rose-600 to-orange-500 hover:brightness-110 border border-rose-300/60 text-white shadow-[0_0_32px_rgba(244,63,94,0.45)]"
                : isBoldActive
                ? state === "disconnected"
                  ? "bg-gradient-to-br from-rose-600 to-orange-600 hover:brightness-110 border border-rose-300/60 text-white hover:scale-105 shadow-[0_0_32px_rgba(244,63,94,0.45)]"
                  : state === "listening"
                  ? "bg-rose-600/30 border-2 border-rose-400 text-rose-100 shadow-[0_0_38px_rgba(244,63,94,0.5)] animate-pulse scale-105"
                  : state === "speaking"
                  ? "bg-rose-600 border-2 border-rose-200 text-white shadow-[0_0_42px_rgba(244,63,94,0.7)] scale-105"
                  : "bg-orange-600 border border-amber-300 text-white"
                : state === "disconnected"
                ? "bg-white/10 hover:bg-white/15 border border-white/20 text-white hover:scale-105 shadow-[0_0_24px_rgba(255,255,255,0.06)]"
                : state === "listening"
                ? "bg-cyan-500/20 border border-cyan-400/80 text-cyan-200 shadow-[0_0_35px_rgba(34,211,238,0.35)] animate-pulse scale-105"
                : state === "speaking"
                ? "bg-purple-500/90 border border-purple-300 text-white shadow-[0_0_35px_rgba(168,85,247,0.45)] scale-105"
                : "bg-amber-600 border border-amber-300 text-white"
            }`}
            title={
              useBoldPipeline
                ? isBoldHandsFree
                  ? "Tap to end Hands-Free DARK DELILAH call"
                  : "Tap once for Hands-Free DARK DELILAH call"
                : state === "disconnected"
                ? isBoldActive
                  ? "Awaken DARK DELILAH"
                  : "Awaken DELILAH"
                : "Disconnect voice"
            }
          >
            {useBoldPipeline ? (
              isBoldThinking ? (
                <div className="w-6 h-6 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : isBoldHandsFree ? (
                characterState === "talking" ? (
                  <Volume2 size={24} className="text-white" />
                ) : (
                  <Mic size={24} className="text-white" />
                )
              ) : (
                <Flame size={25} />
              )
            ) : state === "disconnected" ? (
              isBoldActive ? <Flame size={25} /> : <Power className="opacity-85" size={23} />
            ) : state === "connecting" ? (
              <div className="w-6 h-6 border-2 border-white border-t-transparent rounded-full animate-spin" />
            ) : state === "listening" ? (
              <Mic size={23} className={isBoldActive ? "text-rose-200" : "text-cyan-200"} />
            ) : (
              <Volume2 size={23} className="text-white" />
            )}
          </button>
        </div>
      </footer>

      {/* Browser Agent Modal */}
      <AnimatePresence>
        {activeProjectorUrl && (
          <BrowserAgent
            url={activeProjectorUrl}
            onClose={() => {
              setActiveProjectorUrl(null);
              setBrowserTrigger(null);
            }}
            actionTrigger={browserTrigger}
          />
        )}
      </AnimatePresence>

      {/* Desktop Screen Sharing & Movie Night Partner Floating Hub */}
      <AnimatePresence>
        {isScreenSharing && (
          <motion.div
            initial={{ opacity: 0, scale: 0.9, x: 30 }}
            animate={{ opacity: 1, scale: 1, x: 0 }}
            exit={{ opacity: 0, scale: 0.9, x: 30 }}
            className={`hidden sm:block fixed bottom-12 right-5 z-40 w-76 p-3.5 rounded-2xl border backdrop-blur-2xl shadow-2xl space-y-2.5 ${
              isMovieMode && !isBoldActive
                ? "border-violet-400/40 bg-[#0b0718]/90 shadow-[0_0_40px_rgba(139,92,246,0.22)]"
                : "border-cyan-500/25 bg-slate-950/85"
            }`}
          >
            <div className="flex items-center justify-between">
              <span
                className={`text-[10px] font-bold font-mono flex items-center gap-1.5 ${
                  isMovieMode && !isBoldActive ? "text-violet-300" : "text-cyan-300"
                }`}
              >
                {isMovieMode && !isBoldActive ? (
                  <>
                    <Clapperboard size={12} className="text-violet-400 animate-pulse" />
                    <span>MOVIE PARTNER LIVE</span>
                  </>
                ) : (
                  <span>{isScreenSharingPaused ? "VISION PAUSED" : "SCREEN VISION LIVE"}</span>
                )}
              </span>
              <button onClick={stopScreenSharing} className="text-slate-400 hover:text-white cursor-pointer">
                <X size={13} />
              </button>
            </div>

            <div className="relative aspect-video w-full rounded-xl overflow-hidden bg-slate-900 border border-white/10">
              <video
                ref={(el) => {
                  if (el && screenStreamRef.current && el.srcObject !== screenStreamRef.current) {
                    el.srcObject = screenStreamRef.current;
                    el.muted = true;
                    el.play().catch(() => {});
                  }
                }}
                className={`w-full h-full object-cover ${isScreenSharingPaused ? "opacity-30 blur-sm" : "opacity-90"}`}
                autoPlay
                playsInline
                muted
              />
              {snapSuccess && (
                <div className="absolute inset-0 bg-cyan-950/85 flex items-center justify-center text-cyan-200 text-xs font-mono font-bold">
                  {snapSuccess}
                </div>
              )}
              {isMovieMode && !isBoldActive && nextMovieCheckInSec !== null && !isScreenSharingPaused && (
                <div className="absolute bottom-1.5 left-1.5 px-2 py-0.5 rounded-full bg-black/75 border border-violet-400/35 text-[9px] font-mono text-violet-200 backdrop-blur-md">
                  🍿 Watching together • next chat ~{Math.floor(nextMovieCheckInSec / 60)}m{" "}
                  {String(nextMovieCheckInSec % 60).padStart(2, "0")}s
                </div>
              )}
            </div>

            {/* Movie Partner Controls (DELILAH Mode only) */}
            {!isBoldActive && (
              <div className="p-2 rounded-xl bg-violet-500/10 border border-violet-400/20 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const next = !isMovieMode;
                      setIsMovieMode(next);
                      if (next) {
                        setScreenVisionMode(true);
                        if (state === "disconnected") {
                          sessionRef.current?.unlockOutputAudio();
                          sessionRef.current?.connect({
                            persona: activePersona,
                            voice: characterConfig?.liveVoice || "Aoede",
                          });
                        }
                      }
                    }}
                    className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-mono font-bold transition cursor-pointer ${
                      isMovieMode
                        ? "bg-violet-500 text-white shadow"
                        : "bg-white/5 hover:bg-white/10 text-violet-200 border border-violet-400/30"
                    }`}
                  >
                    <Clapperboard size={11} />
                    <span>{isMovieMode ? "Movie Partner: ON" : "Enable Movie Partner"}</span>
                  </button>

                  {isMovieMode && (
                    <button
                      type="button"
                      disabled={movieReacting || state !== "listening" || isScreenSharingPaused}
                      onClick={() => triggerMoviePartnerReaction(false)}
                      className="flex items-center gap-1 px-2 py-1 rounded-lg bg-pink-500/25 hover:bg-pink-500/40 border border-pink-400/40 text-pink-100 text-[10px] font-mono font-bold transition cursor-pointer disabled:opacity-40"
                      title="Make DELILAH react to this scene right now!"
                    >
                      <Sparkles size={10} />
                      <span>{movieReacting ? "..." : "React Now"}</span>
                    </button>
                  )}
                </div>

                {isMovieMode && (
                  <div className="flex items-center justify-between gap-1 text-[10px] font-mono">
                    <span className="text-slate-400">Pace:</span>
                    <div className="flex items-center gap-1">
                      {(
                        [
                          { id: "1m", label: "1m" },
                          { id: "natural", label: "1–2m" },
                          { id: "2m", label: "2m" },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setMoviePace(opt.id)}
                          className={`px-2 py-0.5 rounded-md cursor-pointer transition ${
                            moviePace === opt.id
                              ? "bg-violet-400/35 text-white border border-violet-300/60 font-bold"
                              : "bg-white/5 text-slate-400 hover:text-white"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={handleToggleMic}
                      className={`px-2 py-0.5 rounded-md border cursor-pointer transition ${
                        micStatus.isMuted
                          ? "bg-amber-500/25 border-amber-400/50 text-amber-200"
                          : "bg-white/5 border-white/10 text-slate-300 hover:text-white"
                      }`}
                      title="Mute mic while watching on loud speakers (she still watches & chats every 1–2m!)"
                    >
                      {micStatus.isMuted ? "Mic Off" : "Mic On"}
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-between gap-1.5">
              {isAdmin && (
                <button
                  onClick={handleSnapScreen}
                  disabled={isSnapping || isScreenSharingPaused}
                  className="py-1 px-2 bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 rounded-lg text-[11px] font-mono text-cyan-200 flex items-center gap-1 cursor-pointer"
                >
                  <Camera size={11} />
                  <span>{isSnapping ? "..." : "Snap"}</span>
                </button>
              )}
              <button
                onClick={() => setIsScreenSharingPaused(!isScreenSharingPaused)}
                className="py-1 px-2 bg-amber-500/15 rounded-lg text-[11px] font-mono text-amber-300 flex items-center gap-1 cursor-pointer"
              >
                {isScreenSharingPaused ? <Play size={10} /> : <Pause size={10} />}
                <span>{isScreenSharingPaused ? "Resume" : "Pause"}</span>
              </button>
              <button
                onClick={() => setScreenVisionMode(!screenVisionMode)}
                className="py-1 px-2 bg-white/5 rounded-lg text-[11px] font-mono text-slate-300 cursor-pointer"
                title="Toggle Vision Frame Streaming"
              >
                <RefreshCw size={10} className={screenVisionMode ? "text-cyan-400" : "text-slate-500"} />
              </button>
              <button
                onClick={stopScreenSharing}
                className="py-1 px-2 bg-rose-500/15 rounded-lg text-[11px] font-mono text-rose-300 cursor-pointer"
              >
                Stop
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <LatencyTracker latencyInfo={latencyInfo} />

      {/* Admin-Only Memory Dashboard */}
      {isAdmin && (
        <MemoryDashboard
          isOpen={showMemoryDashboard}
          onClose={() => setShowMemoryDashboard(false)}
          memories={memories}
          onAddMemory={handleAddManualMemory}
          onDeleteMemory={handleDeleteMemory}
          onUpdateMemory={handleUpdateMemory}
          onImportMemories={handleImportMemories}
          onRefreshMemories={handleRefreshMemories}
          isLiveConnected={state !== "disconnected"}
          themeColor={themeColor}
        />
      )}

      <FileChamber
        isOpen={isFileChamberOpen}
        onClose={() => setIsFileChamberOpen(false)}
        generatedFiles={generatedFiles}
        onGenerateFile={handleGenerateFile}
        onFileUploadAnalysis={handleFileUploadAnalysis}
        onClearFiles={() => setGeneratedFiles([])}
        latestUserVoiceCommand={userCaption || ""}
        themeColor={themeColor}
      />

      {/* Admin-Only Console (API Keys + BOLD Studio + Memories) */}
      <AnimatePresence>
        {isAdmin && isAdminPanelOpen && (
          <AdminPanel
            onClose={() => setIsAdminPanelOpen(false)}
            initialTab={adminInitialTab}
            memories={memories}
            onAddMemory={handleAddManualMemory}
            onDeleteMemory={handleDeleteMemory}
            currentPersona={activePersona}
            onPersonaChange={handlePersonaSwitch}
            characterConfig={characterConfig}
            availableVoices={availableVoices}
            boldStatus={boldStatus}
            onSaveCharacterConfig={handleSaveCharacterConfig}
            onEnvUpdated={(nextCfg, nextStatus) => {
              if (nextCfg) setCharacterConfig(nextCfg);
              if (nextStatus) setBoldStatus(nextStatus);
            }}
            onPreviewVoice={async (provider, voiceId, sampleText) => {
              sessionRef.current?.unlockOutputAudio();
              const res = await fetch("/api/voice-preview", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                credentials: "same-origin",
                body: JSON.stringify({ provider, voiceId, ...(sampleText ? { sampleText } : {}) }),
              });
              const data = await res.json();
              if (!res.ok || !data.audio) {
                throw new Error(data.error || "Voice preview failed");
              }
              if (data.mimeType === "audio/pcm") {
                sessionRef.current?.playAudioPCMChunk(data.audio, data.sampleRate || 24000, undefined, "tts");
              } else {
                await sessionRef.current?.playEncodedAudio(data.audio, data.mimeType || "audio/mpeg");
              }
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
