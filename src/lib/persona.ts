export type PersonaMode = "standard" | "analyst" | "creative" | "casual" | "bold";

export interface PersonaConfig {
  id: PersonaMode;
  name: string;
  badge: string;
  tagline: string;
  description: string;
  voiceStyle: string;
  systemPromptSnippet: string;
  accentColor: string;
  iconName: string;
  adminOnly?: boolean;
}

export interface PersonaSwitchLog {
  id: string;
  fromPersona: PersonaMode;
  toPersona: PersonaMode;
  fromName: string;
  toName: string;
  actorEmail: string;
  actorDisplayName?: string;
  timestamp: string;
  formattedTimestamp: string;
  source: "admin_panel" | "voice_command" | "quick_toggle";
  notes?: string;
}

export const PERSONA_CONFIGS: Record<PersonaMode, PersonaConfig> = {
  standard: {
    id: "standard",
    name: "Standard Mode (Default)",
    badge: "STANDARD",
    tagline: "Warm, expressive, affectionate & emotionally adaptive companion",
    description:
      "DELILAH acts warm, expressive, and affectionate with native Affective Dialog—laughing, comforting, teasing, and adapting naturally in English and Bangla.",
    voiceStyle: "Expressive Affective Dialog, warm & dynamic human cadence",
    systemPromptSnippet:
      "Maintain your warm, affectionate, emotionally expressive DELILAH persona in English and Bangla.",
    accentColor: "violet",
    iconName: "Sparkles",
  },
  analyst: {
    id: "analyst",
    name: "Concise / Analyst Mode",
    badge: "ANALYST",
    tagline: "Direct, analytical, sharp, code & data focused",
    description:
      "DELILAH switches to high-density analytical reasoning. Cuts filler and delivers crisp debugging, structured insights, and technical clarity.",
    voiceStyle: "Clear, crisp, articulated and direct",
    systemPromptSnippet:
      "Adopt an analytical, concise persona. Be direct, factual, articulate, and prioritize structured accuracy.",
    accentColor: "cyan",
    iconName: "Cpu",
  },
  creative: {
    id: "creative",
    name: "Creative / Visionary Mode",
    badge: "CREATIVE",
    tagline: "Imaginative, poetic, cinematic & philosophical",
    description:
      "DELILAH adopts an expansive, evocative mindset with storytelling, rich metaphors, culinary/musical inspiration, and lateral thinking.",
    voiceStyle: "Expressive, rhythmic, evocative storytelling",
    systemPromptSnippet:
      "Adopt a creative, visionary persona with rich metaphors, poetic cadence, and expansive thinking.",
    accentColor: "emerald",
    iconName: "Palette",
  },
  casual: {
    id: "casual",
    name: "Casual / Witty Mode",
    badge: "CASUAL",
    tagline: "Relaxed, witty, playful everyday banter",
    description:
      "DELILAH relaxes into a close-friend dynamic with sharp banter, playful teasing, and natural Bangla/English chill conversation.",
    voiceStyle: "Upbeat, playful, humorous and relaxed",
    systemPromptSnippet:
      "Adopt a relaxed, casual, witty close-friend persona with playful humor and everyday warmth.",
    accentColor: "amber",
    iconName: "Smile",
  },
  bold: {
    id: "bold",
    name: "DARK DELILAH • ARCH-ENEMY",
    badge: "ADMIN ONLY • ENEMY",
    tagline: "Ruthless dark-queen nemesis — hates you, roasts you, teases you & uses harsh Bangla slang",
    description:
      "Strictly Admin-only sworn-enemy dark queen transformation. Ignores sweet/flirty traits, mocks and trash-talks you with savage Dhaka/Sylheti Bangla slang, and runs on Instant Live Voice (or unfiltered Open-Weights Pipeline).",
    voiceStyle: "Sworn Arch-Enemy Villainess • Savage Bangla Slang & Roasts",
    systemPromptSnippet:
      "Sworn dark-queen enemy persona that hates, mocks, teases, and trash-talks Adnan with harsh Bangla slang.",
    accentColor: "crimson",
    iconName: "Flame",
    adminOnly: true,
  },
};

const STORAGE_ACTIVE_PERSONA_KEY = "delilah_active_persona";
const STORAGE_PERSONA_HISTORY_KEY = "delilah_persona_switch_history";

export function formatToggleTimestamp(isoString: string): string {
  try {
    const d = new Date(isoString);
    return d.toLocaleString("en-US", {
      year: "numeric",
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: true,
    });
  } catch {
    return isoString;
  }
}

export function getRelativeTimeString(isoString: string): string {
  try {
    const now = Date.now();
    const then = new Date(isoString).getTime();
    const diffSec = Math.floor((now - then) / 1000);
    if (diffSec < 15) return "Just now";
    if (diffSec < 60) return `${diffSec}s ago`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHours = Math.floor(diffMin / 60);
    if (diffHours < 24) return `${diffHours}h ago`;
    return `${Math.floor(diffHours / 24)}d ago`;
  } catch {
    return "";
  }
}

export function getActivePersona(isAdmin: boolean = false): PersonaMode {
  try {
    const stored = localStorage.getItem(STORAGE_ACTIVE_PERSONA_KEY);
    if (stored && stored in PERSONA_CONFIGS) {
      const mode = stored as PersonaMode;
      if (PERSONA_CONFIGS[mode].adminOnly && !isAdmin) {
        return "standard";
      }
      return mode;
    }
  } catch {}
  return "standard";
}

export function setStoredActivePersona(mode: PersonaMode): void {
  try {
    localStorage.setItem(STORAGE_ACTIVE_PERSONA_KEY, mode);
  } catch {}
}

export function getPersonaSwitchHistory(): PersonaSwitchLog[] {
  try {
    const stored = localStorage.getItem(STORAGE_PERSONA_HISTORY_KEY);
    if (stored) {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}

  const nowIso = new Date().toISOString();
  const initialSeed: PersonaSwitchLog = {
    id: "persona-log-seed",
    fromPersona: "standard",
    toPersona: "standard",
    fromName: "Standard Mode (Default)",
    toName: "Standard Mode (Default)",
    actorEmail: "admin@delilah",
    actorDisplayName: "System Init",
    timestamp: nowIso,
    formattedTimestamp: formatToggleTimestamp(nowIso),
    source: "admin_panel",
    notes: "DELILAH initialized in Standard Affective Companion Mode.",
  };

  savePersonaSwitchHistory([initialSeed]);
  return [initialSeed];
}

export function savePersonaSwitchHistory(logs: PersonaSwitchLog[]): void {
  try {
    localStorage.setItem(STORAGE_PERSONA_HISTORY_KEY, JSON.stringify(logs.slice(0, 150)));
  } catch {}
}

export function recordPersonaSwitch(
  newMode: PersonaMode,
  actorEmail: string,
  actorDisplayName?: string,
  source: "admin_panel" | "voice_command" | "quick_toggle" = "admin_panel",
  notes?: string
): PersonaSwitchLog {
  const currentMode = getActivePersona(true);
  const iso = new Date().toISOString();

  const currentCfg = PERSONA_CONFIGS[currentMode] || PERSONA_CONFIGS.standard;
  const newCfg = PERSONA_CONFIGS[newMode] || PERSONA_CONFIGS.standard;

  setStoredActivePersona(newMode);

  const logEntry: PersonaSwitchLog = {
    id: `pswitch-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
    fromPersona: currentMode,
    toPersona: newMode,
    fromName: currentCfg.name,
    toName: newCfg.name,
    actorEmail: actorEmail || "admin@delilah",
    actorDisplayName: actorDisplayName || "Adnan (Admin)",
    timestamp: iso,
    formattedTimestamp: formatToggleTimestamp(iso),
    source,
    notes: notes || `Persona changed from '${currentCfg.name}' to '${newCfg.name}' via ${source.replace("_", " ")}.`,
  };

  const existing = getPersonaSwitchHistory();
  savePersonaSwitchHistory([logEntry, ...existing].slice(0, 150));
  return logEntry;
}

export function clearPersonaSwitchHistory(): void {
  try {
    localStorage.removeItem(STORAGE_PERSONA_HISTORY_KEY);
  } catch {}
}
