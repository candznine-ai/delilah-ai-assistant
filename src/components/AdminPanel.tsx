import React, { useState, useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import {
  AppUser,
  SUPER_ADMIN_EMAIL,
  getStoredFirebaseConfig,
  saveStoredFirebaseConfig,
  clearStoredFirebaseConfig,
} from "../lib/firebase";
import { Memory, MemoryCategory } from "../lib/memoryTypes";
import {
  Shield,
  Users,
  Brain,
  FileText,
  X,
  CheckCircle2,
  Activity,
  Flame,
  RefreshCw,
  Search,
  Database,
  Sliders,
  Clock,
  ArrowRight,
  Download,
  Trash2,
  Check,
  Sparkles,
  History,
  Save,
  Volume2,
  Cpu,
  Plus,
  KeyRound,
  Plug,
  AlertCircle,
} from "lucide-react";
import { motion } from "motion/react";
import {
  PersonaMode,
  PersonaSwitchLog,
  PERSONA_CONFIGS,
  getActivePersona,
  getPersonaSwitchHistory,
  recordPersonaSwitch,
  clearPersonaSwitchHistory,
  getRelativeTimeString,
} from "../lib/persona";

export type AdminTabId = "apis" | "persona" | "overview" | "memories" | "users" | "audit" | "firebase";

export interface AdminCharacterConfig {
  assistantName: string;
  ownerName: string;
  ownerNickname: string;
  liveVoice: string;
  voiceCuteness?: "normal" | "cute" | "super_cute";
  affectiveDialog: boolean;
  userModeGreeting: string;
  boldSystemPrompt: string;
  boldSlangStyle: string;
  boldCustomWords?: string[];
  boldEngine?: "live" | "pipeline";
  boldLlmModel: string;
  boldTtsProvider: "auto" | "elevenlabs" | "fish" | "gemini";
  boldVoiceId: string;
}

export interface BoldProviderStatus {
  llm: { configured: boolean; provider: string; model: string };
  stt: { configured: boolean; provider: string };
  tts: {
    preferred: string;
    elevenLabsConfigured: boolean;
    fishAudioConfigured: boolean;
    geminiConfigured: boolean;
    activeProvider: string;
  };
}

interface EnvFieldInfo {
  configured: boolean;
  secret: boolean;
  value: string;
  masked: string;
}

interface AdminPanelProps {
  onClose: () => void;
  initialTab?: AdminTabId;
  memories: Memory[];
  onAddMemory?: (category: MemoryCategory, text: string) => Promise<void>;
  onDeleteMemory?: (id: string) => Promise<void>;
  currentPersona: PersonaMode;
  onPersonaChange: (newPersona: PersonaMode) => void;
  characterConfig: AdminCharacterConfig | null;
  availableVoices: { id: string; label: string }[];
  boldStatus: BoldProviderStatus | null;
  onSaveCharacterConfig: (patch: Partial<AdminCharacterConfig>) => Promise<boolean>;
  onEnvUpdated?: (nextConfig?: AdminCharacterConfig, nextBoldStatus?: BoldProviderStatus) => void;
  onPreviewVoice?: (provider: "gemini" | "elevenlabs" | "fish", voiceId: string, sampleText?: string) => Promise<void>;
}

const ELEVENLABS_CUTE_VOICES = [
  { id: "cgSgspJ2msm6clMCkdW9", label: "Jessica (Sweet & Playful)" },
  { id: "FGY2WhTYpPnrIDTdsKH5", label: "Laura (Sassy Baddie)" },
  { id: "pFZP5JQG7iQjIQuC4Bku", label: "Lily (Warm & Soft)" },
  { id: "Xb7hH8MSUJpSbSDYk0k2", label: "Alice (Clear & Charming)" },
  { id: "9BWtsMINqrJLrRacOk9x", label: "Aria (Expressive)" },
];

export const AdminPanel: React.FC<AdminPanelProps> = ({
  onClose,
  initialTab = "persona",
  memories,
  onAddMemory,
  onDeleteMemory,
  currentPersona,
  onPersonaChange,
  characterConfig,
  availableVoices,
  boldStatus,
  onSaveCharacterConfig,
  onEnvUpdated,
  onPreviewVoice,
}) => {
  const {
    currentUser,
    isFirebaseLive,
    authConfig,
    refreshSession,
    getAllUsers,
    updateUserRole,
    toggleUserStatus,
    auditLogs,
    addAuditLog,
  } = useAuth();

  const [activeTab, setActiveTab] = useState<AdminTabId>(initialTab);
  const [usersList, setUsersList] = useState<AppUser[]>([]);
  const [isLoadingUsers, setIsLoadingUsers] = useState<boolean>(false);
  const [userSearch, setUserSearch] = useState<string>("");
  const [memorySearch, setMemorySearch] = useState<string>("");

  // API Keys (.env) State
  const [envMeta, setEnvMeta] = useState<Record<string, EnvFieldInfo>>({});
  const [envDraft, setEnvDraft] = useState<Record<string, string>>({});
  const [savingEnv, setSavingEnv] = useState<boolean>(false);
  const [envBanner, setEnvBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [testingApis, setTestingApis] = useState<boolean>(false);
  const [apiTestResults, setApiTestResults] = useState<
    Record<string, { status: "ok" | "error" | "missing"; detail: string }> | null
  >(null);

  // Quick manual memory add
  const [newMemCategory, setNewMemCategory] = useState<MemoryCategory>("preference");
  const [newMemText, setNewMemText] = useState<string>("");
  const [addingMem, setAddingMem] = useState<boolean>(false);

  // Persona & Character Studio state
  const [currentPersonaMode, setCurrentPersonaMode] = useState<PersonaMode>(() => currentPersona || getActivePersona(true));
  const [personaLogs, setPersonaLogs] = useState<PersonaSwitchLog[]>(getPersonaSwitchHistory);

  const [ownerName, setOwnerName] = useState(characterConfig?.ownerName || "Adnan");
  const [ownerNickname, setOwnerNickname] = useState(characterConfig?.ownerNickname || "Baby");
  const [liveVoice, setLiveVoice] = useState(characterConfig?.liveVoice || "Aoede");
  const [voiceCuteness, setVoiceCuteness] = useState<"normal" | "cute" | "super_cute">(
    characterConfig?.voiceCuteness || "normal"
  );
  const [previewingVoice, setPreviewingVoice] = useState<string | null>(null);
  const [affectiveDialog, setAffectiveDialog] = useState(characterConfig?.affectiveDialog ?? true);
  const [boldSlangStyle, setBoldSlangStyle] = useState(
    characterConfig?.boldSlangStyle || "Raw Angry Normal Dhaka Bengali + English"
  );
  const [boldCustomWords, setBoldCustomWords] = useState<string[]>(
    Array.isArray(characterConfig?.boldCustomWords) ? characterConfig.boldCustomWords : []
  );
  const boldCustomWordsRef = React.useRef<string[]>(boldCustomWords);
  const [newCustomWord, setNewCustomWord] = useState("");
  const [customWordsStatus, setCustomWordsStatus] = useState<string | null>(null);
  const [boldEngine, setBoldEngine] = useState<"live" | "pipeline">(
    characterConfig?.boldEngine || "live"
  );
  const [boldSystemPrompt, setBoldSystemPrompt] = useState(characterConfig?.boldSystemPrompt || "");
  const [boldLlmModel, setBoldLlmModel] = useState(
    characterConfig?.boldLlmModel || "qwen/qwen-2.5-72b-instruct"
  );
  const [boldTtsProvider, setBoldTtsProvider] = useState<AdminCharacterConfig["boldTtsProvider"]>(
    characterConfig?.boldTtsProvider || "auto"
  );
  const [boldVoiceId, setBoldVoiceId] = useState(characterConfig?.boldVoiceId || "");
  const [savingConfig, setSavingConfig] = useState(false);
  const [saveBanner, setSaveBanner] = useState<string | null>(null);

  // Firebase manual config states
  const [apiKeyInput, setApiKeyInput] = useState<string>("");
  const [projectIdInput, setProjectIdInput] = useState<string>("");
  const [authDomainInput, setAuthDomainInput] = useState<string>("");

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    setCurrentPersonaMode(currentPersona);
  }, [currentPersona]);

  useEffect(() => {
    if (characterConfig) {
      setOwnerName(characterConfig.ownerName);
      setOwnerNickname(characterConfig.ownerNickname);
      setLiveVoice(characterConfig.liveVoice);
      setVoiceCuteness(characterConfig.voiceCuteness || "cute");
      setAffectiveDialog(characterConfig.affectiveDialog);
      setBoldSlangStyle(characterConfig.boldSlangStyle);
      if (Array.isArray(characterConfig.boldCustomWords)) {
        setBoldCustomWords(characterConfig.boldCustomWords);
        boldCustomWordsRef.current = characterConfig.boldCustomWords;
      }
      setBoldEngine(characterConfig.boldEngine || "live");
      setBoldSystemPrompt(characterConfig.boldSystemPrompt);
      setBoldLlmModel(characterConfig.boldLlmModel);
      setBoldTtsProvider(characterConfig.boldTtsProvider);
      setBoldVoiceId(characterConfig.boldVoiceId);
    }
  }, [characterConfig]);

  const loadEnvSummary = async () => {
    try {
      const res = await fetch("/api/admin/env", { credentials: "same-origin" });
      if (!res.ok) return;
      const data = await res.json();
      if (data.fields) {
        setEnvMeta(data.fields);
        const draft: Record<string, string> = {};
        for (const [k, info] of Object.entries(data.fields as Record<string, EnvFieldInfo>)) {
          draft[k] = info.secret ? "" : info.value;
        }
        setEnvDraft(draft);
      }
    } catch {}
  };

  const refreshUsers = async () => {
    setIsLoadingUsers(true);
    try {
      setUsersList(await getAllUsers());
    } finally {
      setIsLoadingUsers(false);
    }
  };

  useEffect(() => {
    loadEnvSummary();
    refreshUsers();
    const currentConfig = getStoredFirebaseConfig();
    if (currentConfig) {
      setApiKeyInput(currentConfig.apiKey || "");
      setProjectIdInput(currentConfig.projectId || "");
      setAuthDomainInput(currentConfig.authDomain || "");
    }
  }, []);

  const handleSaveEnvKeys = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingEnv(true);
    setEnvBanner(null);
    try {
      const res = await fetch("/api/admin/env", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ updates: envDraft }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed saving API keys.");
      }
      if (data.fields) {
        setEnvMeta(data.fields);
        const nextDraft: Record<string, string> = {};
        for (const [k, info] of Object.entries(data.fields as Record<string, EnvFieldInfo>)) {
          nextDraft[k] = info.secret ? "" : info.value;
        }
        setEnvDraft(nextDraft);
      }
      onEnvUpdated?.(data.config, data.boldStatus);
      await refreshSession();
      await addAuditLog("ENV_KEYS_UPDATED", ".env", "Updated API keys & runtime config live via Admin UI");
      setEnvBanner({ type: "ok", text: "Saved to .env and applied live — no restart needed!" });
      setTimeout(() => setEnvBanner(null), 4000);
    } catch (err: any) {
      setEnvBanner({ type: "err", text: err?.message || "Could not save .env settings." });
    } finally {
      setSavingEnv(false);
    }
  };

  const handleClearSecretKey = async (keyName: string) => {
    if (!confirm(`Clear ${keyName} from .env?`)) return;
    setSavingEnv(true);
    try {
      const res = await fetch("/api/admin/env", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ updates: {}, clearKeys: [keyName] }),
      });
      const data = await res.json();
      if (res.ok && data.fields) {
        setEnvMeta(data.fields);
        onEnvUpdated?.(data.config, data.boldStatus);
        setEnvBanner({ type: "ok", text: `Cleared ${keyName}.` });
      }
    } finally {
      setSavingEnv(false);
    }
  };

  const handleTestApis = async () => {
    setTestingApis(true);
    try {
      const res = await fetch("/api/admin/test-apis", {
        method: "POST",
        credentials: "same-origin",
      });
      const data = await res.json();
      if (res.ok && data.results) {
        setApiTestResults(data.results);
      }
    } finally {
      setTestingApis(false);
    }
  };

  const handleSwitchPersona = async (newMode: PersonaMode) => {
    if (newMode === currentPersonaMode) return;
    const oldMode = currentPersonaMode;
    const newLog = recordPersonaSwitch(
      newMode,
      currentUser?.email || SUPER_ADMIN_EMAIL,
      currentUser?.displayName || "Adnan (Admin)",
      "admin_panel",
      `Switched DELILAH from ${PERSONA_CONFIGS[oldMode].name} to ${PERSONA_CONFIGS[newMode].name}`
    );

    setCurrentPersonaMode(newMode);
    setPersonaLogs(getPersonaSwitchHistory());
    await addAuditLog(
      "PERSONA_SWITCH",
      `persona/${newMode}`,
      `Switched DELILAH to ${PERSONA_CONFIGS[newMode].name} (${newLog.formattedTimestamp})`
    );
    onPersonaChange(newMode);
  };

  const handleSaveCharacterStudio = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    setSaveBanner(null);
    // Also include any pending text typed in the custom-word input even if user clicked Save directly
    const pendingParts = newCustomWord
      .split(/[,\n]+/)
      .map((w) => w.trim())
      .filter(Boolean);
    const mergedCustomWords =
      pendingParts.length > 0
        ? Array.from(new Set([...boldCustomWordsRef.current, ...pendingParts]))
        : boldCustomWordsRef.current;
    if (pendingParts.length > 0) {
      boldCustomWordsRef.current = mergedCustomWords;
      setBoldCustomWords(mergedCustomWords);
      setNewCustomWord("");
    }

    const ok = await onSaveCharacterConfig({
      ownerName: ownerName.trim() || "Adnan",
      ownerNickname: ownerNickname.trim() || "Baby",
      liveVoice,
      voiceCuteness,
      affectiveDialog,
      boldSlangStyle: boldSlangStyle.trim(),
      boldCustomWords: mergedCustomWords,
      boldEngine,
      boldSystemPrompt: boldSystemPrompt.trim(),
      boldLlmModel: boldLlmModel.trim() || "qwen/qwen-2.5-72b-instruct",
      boldTtsProvider,
      boldVoiceId: boldVoiceId.trim(),
    });
    setSavingConfig(false);
    if (ok) {
      setSaveBanner("Character & BOLD Engine settings saved!");
      await addAuditLog("CHARACTER_CONFIG_UPDATED", "character_config", `Updated BOLD prompt, voice (${liveVoice}) & TTS (${boldTtsProvider})`);
      setTimeout(() => setSaveBanner(null), 3500);
    } else {
      setSaveBanner("Failed to save settings — verify Admin Mode is unlocked.");
    }
  };

  const handleAddMemorySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMemText.trim() || !onAddMemory) return;
    setAddingMem(true);
    try {
      await onAddMemory(newMemCategory, newMemText.trim());
      await addAuditLog("ADMIN_MEMORY_ADD", newMemCategory, newMemText.trim().slice(0, 80));
      setNewMemText("");
    } finally {
      setAddingMem(false);
    }
  };

  const handleExportPersonaLogs = () => {
    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(personaLogs, null, 2));
    const downloadAnchor = document.createElement("a");
    downloadAnchor.setAttribute("href", dataStr);
    downloadAnchor.setAttribute("download", `delilah_persona_audit_${Date.now()}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };

  const renderSecretRow = (keyName: string, label: string, placeholder: string, helper?: string) => {
    const info = envMeta[keyName];
    return (
      <div key={keyName} className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <label className="font-mono text-[10px] text-slate-300 uppercase font-semibold">{label}</label>
          <div className="flex items-center gap-1.5">
            {info?.configured ? (
              <>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  SET ({info.masked})
                </span>
                <button
                  type="button"
                  onClick={() => handleClearSecretKey(keyName)}
                  className="text-[10px] font-mono text-rose-400 hover:text-rose-200 underline cursor-pointer"
                >
                  Clear
                </button>
              </>
            ) : (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-300/80 border border-amber-500/20">
                NOT SET
              </span>
            )}
          </div>
        </div>
        <input
          type="password"
          value={envDraft[keyName] || ""}
          onChange={(e) => setEnvDraft((prev) => ({ ...prev, [keyName]: e.target.value }))}
          placeholder={info?.configured ? "Leave blank to keep existing key, or paste new key..." : placeholder}
          className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-white/10 text-slate-100 font-mono text-xs placeholder-slate-500 focus:outline-none focus:border-cyan-400"
        />
        {helper && <p className="text-[10px] text-slate-500">{helper}</p>}
      </div>
    );
  };

  const filteredUsers = usersList.filter(
    (u) =>
      u.email.toLowerCase().includes(userSearch.toLowerCase()) ||
      u.displayName.toLowerCase().includes(userSearch.toLowerCase())
  );

  const filteredMemories = memories.filter(
    (m) =>
      (m.text || "").toLowerCase().includes(memorySearch.toLowerCase()) ||
      (m.category || "").toLowerCase().includes(memorySearch.toLowerCase())
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-5 bg-slate-950/85 backdrop-blur-md">
      <motion.div
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.96 }}
        className="w-full max-w-5xl h-[92dvh] sm:h-[88dvh] bg-slate-900 border border-amber-500/30 rounded-3xl shadow-2xl flex flex-col overflow-hidden text-slate-100"
      >
        {/* Header Bar */}
        <div className="px-4 sm:px-6 py-3.5 border-b border-white/10 flex items-center justify-between bg-slate-950/60">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-500/30 shrink-0">
              <Shield size={18} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm sm:text-base font-bold tracking-tight text-white truncate">
                  DELILAH ADMIN CONSOLE
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40">
                  PIN VERIFIED
                </span>
              </div>
              <p className="text-[11px] text-slate-400 font-mono truncate">
                Mode: <span className="text-amber-300">ADMIN</span> • Active Persona:{" "}
                <span className={currentPersonaMode === "bold" ? "text-rose-400 font-bold" : "text-cyan-300"}>
                  {PERSONA_CONFIGS[currentPersonaMode]?.name}
                </span>
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-white/10 transition cursor-pointer shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        {/* Tab Navigation */}
        <div className="flex items-center gap-1.5 px-4 sm:px-6 pt-2.5 border-b border-white/5 bg-slate-950/40 text-xs font-mono font-semibold overflow-x-auto">
          {[
            { id: "apis", label: "API Keys (.env)", icon: <KeyRound size={13} className="text-cyan-400" /> },
            { id: "persona", label: "BOLD & Personas", icon: <Flame size={13} className="text-rose-400" /> },
            { id: "memories", label: `Memories (${memories.length})`, icon: <Brain size={13} /> },
            { id: "overview", label: "Overview", icon: <Activity size={13} /> },
            { id: "audit", label: "Audit Logs", icon: <FileText size={13} /> },
            { id: "users", label: "Users", icon: <Users size={13} /> },
            { id: "firebase", label: "Firebase", icon: <Database size={13} /> },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as AdminTabId)}
              className={`flex items-center gap-1.5 px-3.5 py-2.5 rounded-t-xl transition cursor-pointer border-b-2 whitespace-nowrap ${
                activeTab === tab.id
                  ? tab.id === "apis"
                    ? "border-cyan-400 text-cyan-300 bg-white/5"
                    : tab.id === "persona"
                    ? "border-rose-400 text-rose-300 bg-white/5"
                    : "border-amber-400 text-amber-300 bg-white/5"
                  : "border-transparent text-slate-400 hover:text-slate-200"
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 custom-scrollbar">
          {/* 0. LIVE API KEYS & .ENV MANAGER TAB */}
          {activeTab === "apis" && (
            <form onSubmit={handleSaveEnvKeys} className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-white/10">
                <div>
                  <h3 className="text-sm font-mono font-bold text-white flex items-center gap-2">
                    <KeyRound size={15} className="text-cyan-400" />
                    API Keys &amp; Voice Engines (.env Live Sync)
                  </h3>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Paste your keys right here — saved securely to <code className="text-cyan-300">.env</code> on the server and applied live without restarting!
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleTestApis}
                    disabled={testingApis}
                    className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 font-mono text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                  >
                    <Plug size={13} className={testingApis ? "animate-spin text-cyan-400" : "text-cyan-400"} />
                    <span>{testingApis ? "Testing..." : "Test APIs"}</span>
                  </button>
                  <button
                    type="submit"
                    disabled={savingEnv}
                    className="px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:brightness-110 text-white font-mono text-xs font-bold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50 shadow-md"
                  >
                    <Save size={13} />
                    <span>{savingEnv ? "Saving..." : "Save & Apply Live"}</span>
                  </button>
                </div>
              </div>

              {envBanner && (
                <div
                  className={`p-3 rounded-xl text-xs font-mono flex items-center gap-2 border ${
                    envBanner.type === "ok"
                      ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-300"
                      : "bg-rose-500/15 border-rose-500/30 text-rose-300"
                  }`}
                >
                  {envBanner.type === "ok" ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
                  <span>{envBanner.text}</span>
                </div>
              )}

              {apiTestResults && (
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px] font-mono">
                  {(Object.entries(apiTestResults) as [string, { status: "ok" | "error" | "missing"; detail: string }][]).map(([name, res]) => (
                    <div
                      key={name}
                      className={`p-2.5 rounded-xl border ${
                        res.status === "ok"
                          ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                          : res.status === "error"
                          ? "bg-rose-500/10 border-rose-500/30 text-rose-300"
                          : "bg-white/[0.03] border-white/10 text-slate-400"
                      }`}
                    >
                      <div className="uppercase font-bold text-[10px]">{name}</div>
                      <div className="truncate mt-0.5 text-[10px]">{res.detail}</div>
                    </div>
                  ))}
                </div>
              )}

              {/* Section 1: Core Gemini + Admin Lock Security */}
              <div className="p-4 rounded-2xl bg-slate-950/60 border border-white/10 space-y-3.5">
                <div className="text-[11px] font-mono font-bold uppercase tracking-wider text-cyan-300">
                  1. Core Live Voice (Gemini) &amp; Admin Lock
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {renderSecretRow(
                    "GEMINI_API_KEY",
                    "Gemini API Key",
                    "AIzaSy...",
                    "Powers User Mode + Standard Admin Live Voice (Affective Dialog)"
                  )}
                  <div className="space-y-1">
                    <label className="font-mono text-[10px] text-slate-300 uppercase font-semibold">
                      Hosted App URL
                    </label>
                    <input
                      type="text"
                      value={envDraft.APP_URL || ""}
                      onChange={(e) => setEnvDraft((p) => ({ ...p, APP_URL: e.target.value }))}
                      placeholder="https://your-delilah-domain.com"
                      className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-white/10 text-slate-100 font-mono text-xs focus:outline-none focus:border-cyan-400"
                    />
                    <p className="text-[10px] text-slate-500">Used for OpenRouter referer headers when hosted.</p>
                  </div>
                  {renderSecretRow(
                    "ADMIN_PIN",
                    "Admin PIN Code",
                    "e.g. 2468 or 6-digit PIN",
                    "Unlocks Admin Mode from the iOS/desktop PIN keypad"
                  )}
                  {renderSecretRow(
                    "ADMIN_PASSWORD",
                    "Admin Password (Optional)",
                    "Optional strong password",
                    "Alternative unlock credential alongside your PIN"
                  )}
                </div>
              </div>

              {/* Section 2: Unfiltered BOLD LLM + Bangla Whisper STT */}
              <div className="p-4 rounded-2xl bg-slate-950/60 border border-rose-500/20 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[11px] font-mono font-bold uppercase tracking-wider text-rose-300 flex items-center gap-1.5">
                    <Flame size={13} />
                    2. BOLD Mode — Unfiltered Open-Weights Brain &amp; Bangla Ears (STT)
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px] font-mono">
                    <button
                      type="button"
                      onClick={() =>
                        setEnvDraft((p) => ({
                          ...p,
                          BOLD_LLM_BASE_URL: "https://api.groq.com/openai/v1",
                          BOLD_LLM_MODEL: "qwen/qwen3.8-27b",
                        }))
                      }
                      className="px-2 py-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-500/30 cursor-pointer"
                    >
                      Groq Fast (~500ms)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setEnvDraft((p) => ({
                          ...p,
                          BOLD_LLM_BASE_URL: "https://openrouter.ai/api/v1",
                          BOLD_LLM_MODEL: "qwen/qwen-2.5-72b-instruct",
                        }))
                      }
                      className="px-2 py-0.5 rounded bg-white/5 hover:bg-white/15 text-slate-300 cursor-pointer"
                    >
                      OpenRouter
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setEnvDraft((p) => ({
                          ...p,
                          BOLD_LLM_BASE_URL: "http://localhost:11434/v1",
                          BOLD_LLM_MODEL: "huihui_ai/qwen2.5-abliterate:7b",
                        }))
                      }
                      className="px-2 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 border border-rose-500/30 cursor-pointer"
                    >
                      Ollama (Local GPU)
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="font-mono text-[10px] text-slate-300 uppercase font-semibold">
                      BOLD LLM Base URL (OpenAI-Compatible)
                    </label>
                    <input
                      type="text"
                      value={envDraft.BOLD_LLM_BASE_URL || ""}
                      onChange={(e) => setEnvDraft((p) => ({ ...p, BOLD_LLM_BASE_URL: e.target.value }))}
                      placeholder="https://openrouter.ai/api/v1"
                      className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-white/10 text-slate-100 font-mono text-xs focus:outline-none focus:border-rose-400"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-mono text-[10px] text-slate-300 uppercase font-semibold">
                      BOLD LLM Model ID
                    </label>
                    <input
                      type="text"
                      value={envDraft.BOLD_LLM_MODEL || ""}
                      onChange={(e) => setEnvDraft((p) => ({ ...p, BOLD_LLM_MODEL: e.target.value }))}
                      placeholder="qwen/qwen-2.5-72b-instruct"
                      className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-white/10 text-slate-100 font-mono text-xs focus:outline-none focus:border-rose-400"
                    />
                  </div>
                  {renderSecretRow(
                    "BOLD_LLM_API_KEY",
                    "BOLD LLM API Key (OpenRouter / Together)",
                    "sk-or-v1-...",
                    "Powers unfiltered open-weights BOLD persona"
                  )}
                  {renderSecretRow(
                    "GROQ_API_KEY",
                    "Groq API Key (Fast Bangla Whisper STT)",
                    "gsk_...",
                    "Ultra-fast Bangla/Banglish voice transcription (~250ms)"
                  )}
                  {renderSecretRow(
                    "OPENAI_API_KEY",
                    "OpenAI API Key (Optional STT Fallback)",
                    "sk-...",
                    "Optional alternative Whisper transcription key"
                  )}
                </div>
              </div>

              {/* Section 3: Emotional Voice TTS (Gemini Bangla / Fish Audio / ElevenLabs v3) */}
              <div className="p-4 rounded-2xl bg-slate-950/60 border border-purple-500/20 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[11px] font-mono font-bold uppercase tracking-wider text-purple-300 flex items-center gap-1.5">
                    <Volume2 size={13} />
                    3. Realistic BOLD Voice Acting TTS (Bangla &amp; Cloning)
                  </div>
                  {onPreviewVoice && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                      <button
                        type="button"
                        disabled={previewingVoice !== null}
                        onClick={async () => {
                          setPreviewingVoice("cmp-gemini");
                          try { await onPreviewVoice("gemini", liveVoice || "Aoede"); } catch {} finally { setPreviewingVoice(null); }
                        }}
                        className="px-2 py-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/35 text-emerald-200 border border-emerald-500/30 cursor-pointer disabled:opacity-40"
                      >
                        {previewingVoice === "cmp-gemini" ? "🔊 Playing..." : "▶ Hear Bangla (Gemini)"}
                      </button>
                      <button
                        type="button"
                        disabled={previewingVoice !== null}
                        onClick={async () => {
                          setPreviewingVoice("cmp-fish");
                          try { await onPreviewVoice("fish", envDraft.FISH_AUDIO_VOICE_ID || ""); } catch {} finally { setPreviewingVoice(null); }
                        }}
                        className="px-2 py-0.5 rounded bg-cyan-500/20 hover:bg-cyan-500/35 text-cyan-200 border border-cyan-500/30 cursor-pointer disabled:opacity-40"
                      >
                        {previewingVoice === "cmp-fish" ? "🔊 Playing..." : "▶ Hear Bangla (Fish)"}
                      </button>
                      <button
                        type="button"
                        disabled={previewingVoice !== null}
                        onClick={async () => {
                          setPreviewingVoice("cmp-el");
                          try { await onPreviewVoice("elevenlabs", envDraft.ELEVENLABS_VOICE_ID || "FGY2WhTYpPnrIDTdsKH5"); } catch {} finally { setPreviewingVoice(null); }
                        }}
                        className="px-2 py-0.5 rounded bg-purple-500/20 hover:bg-purple-500/35 text-purple-200 border border-purple-500/30 cursor-pointer disabled:opacity-40"
                      >
                        {previewingVoice === "cmp-el" ? "🔊 Playing..." : "▶ Hear Bangla (ElevenLabs v3)"}
                      </button>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="space-y-1">
                    <label className="font-mono text-[10px] text-slate-300 uppercase font-semibold">
                      Active BOLD TTS Engine
                    </label>
                    <select
                      value={envDraft.BOLD_TTS_PROVIDER || "auto"}
                      onChange={(e) => setEnvDraft((p) => ({ ...p, BOLD_TTS_PROVIDER: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-white/10 text-slate-100 font-mono text-xs focus:outline-none focus:border-purple-400"
                    >
                      <option value="auto">Auto Smart (Native Bangla Gemini → Fish → ElevenLabs)</option>
                      <option value="gemini">Gemini Native Bangla TTS (Most Realistic Bangla)</option>
                      <option value="fish">Fish Audio (Fast Bangla + 15s Voice Clone)</option>
                      <option value="elevenlabs">ElevenLabs v3 (Cloned / Library Voice + Tags)</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="font-mono text-[10px] text-slate-300 uppercase font-semibold">
                      ElevenLabs Model ID
                    </label>
                    <input
                      type="text"
                      value={envDraft.ELEVENLABS_MODEL_ID || "eleven_turbo_v2_5"}
                      onChange={(e) => setEnvDraft((p) => ({ ...p, ELEVENLABS_MODEL_ID: e.target.value }))}
                      placeholder="eleven_turbo_v2_5"
                      className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-white/10 text-slate-100 font-mono text-xs focus:outline-none focus:border-purple-400"
                    />
                    <div className="flex gap-1 pt-0.5 text-[10px] font-mono">
                      <button
                        type="button"
                        onClick={() => setEnvDraft((p) => ({ ...p, ELEVENLABS_MODEL_ID: "eleven_turbo_v2_5" }))}
                        className="px-2 py-0.5 rounded bg-emerald-500/15 hover:bg-emerald-500/30 text-emerald-200 cursor-pointer"
                      >
                        Turbo 2.5 (~270ms Fast)
                      </button>
                      <button
                        type="button"
                        onClick={() => setEnvDraft((p) => ({ ...p, ELEVENLABS_MODEL_ID: "eleven_v3" }))}
                        className="px-2 py-0.5 rounded bg-purple-500/15 hover:bg-purple-500/30 text-purple-200 cursor-pointer"
                      >
                        v3 (Audio Tags)
                      </button>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <label className="font-mono text-[10px] text-slate-300 uppercase font-semibold">
                        ElevenLabs Voice (Click to Select &amp; Hear)
                      </label>
                      {onPreviewVoice && (
                        <button
                          type="button"
                          disabled={previewingVoice !== null}
                          onClick={async () => {
                            const vid = envDraft.ELEVENLABS_VOICE_ID || "cgSgspJ2msm6clMCkdW9";
                            setPreviewingVoice(vid);
                            try {
                              await onPreviewVoice("elevenlabs", vid);
                            } catch {} finally {
                              setPreviewingVoice(null);
                            }
                          }}
                          className="text-[10px] font-mono text-cyan-300 hover:text-cyan-200 underline cursor-pointer disabled:opacity-40"
                        >
                          {previewingVoice === (envDraft.ELEVENLABS_VOICE_ID || "cgSgspJ2msm6clMCkdW9") ? "Playing..." : "▶ Hear"}
                        </button>
                      )}
                    </div>
                    <input
                      type="text"
                      value={envDraft.ELEVENLABS_VOICE_ID || ""}
                      onChange={(e) => setEnvDraft((p) => ({ ...p, ELEVENLABS_VOICE_ID: e.target.value }))}
                      placeholder="cgSgspJ2msm6clMCkdW9 (Jessica)"
                      className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-white/10 text-slate-100 font-mono text-xs focus:outline-none focus:border-purple-400"
                    />
                    <div className="flex flex-wrap gap-1 pt-0.5 text-[10px] font-mono">
                      {ELEVENLABS_CUTE_VOICES.map((v) => (
                        <button
                          key={v.id}
                          type="button"
                          onClick={async () => {
                            setEnvDraft((p) => ({ ...p, ELEVENLABS_VOICE_ID: v.id }));
                            if (onPreviewVoice) {
                              setPreviewingVoice(v.id);
                              try { await onPreviewVoice("elevenlabs", v.id); } catch {} finally { setPreviewingVoice(null); }
                            }
                          }}
                          className={`px-2 py-0.5 rounded cursor-pointer transition ${
                            envDraft.ELEVENLABS_VOICE_ID === v.id
                              ? "bg-pink-500/35 text-white border border-pink-400/50"
                              : "bg-white/5 hover:bg-pink-500/20 text-pink-200"
                          }`}
                        >
                          {previewingVoice === v.id ? "🔊 " : "▶ "}
                          {v.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {renderSecretRow(
                    "ELEVENLABS_API_KEY",
                    "ElevenLabs API Key",
                    "sk_...",
                    "Best inline emotional acting: [angry], [laughs], [whispers], [sighs]"
                  )}
                  {renderSecretRow(
                    "FISH_AUDIO_API_KEY",
                    "Fish Audio API Key",
                    "Fish API key...",
                    "Great Bangla expressiveness + 10s voice cloning"
                  )}
                  <div className="space-y-1">
                    <label className="font-mono text-[10px] text-slate-300 uppercase font-semibold">
                      Fish Audio Reference Voice ID (Paste Cloned Bangla Voice ID)
                    </label>
                    <input
                      type="text"
                      value={envDraft.FISH_AUDIO_VOICE_ID || ""}
                      onChange={(e) => setEnvDraft((p) => ({ ...p, FISH_AUDIO_VOICE_ID: e.target.value }))}
                      placeholder="Optional Fish reference_id (from fish.audio)"
                      className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-white/10 text-slate-100 font-mono text-xs focus:outline-none focus:border-purple-400"
                    />
                  </div>
                </div>
                <p className="text-[10px] text-slate-400 bg-purple-950/30 border border-purple-500/20 rounded-xl p-2.5 leading-relaxed">
                  <strong className="text-purple-200">Pro Tip for 100% Realistic Custom Voice:</strong>{" "}
                  Upload a 15–30s clean audio clip of any real Bangladeshi female voice (or pick a Bengali Community Voice) on{" "}
                  <span className="text-cyan-300">fish.audio</span> or <span className="text-cyan-300">elevenlabs.io</span>, copy its Voice ID, and paste it above — then click{" "}
                  <span className="text-emerald-300">Save &amp; Apply Live</span>!
                </p>
              </div>
            </form>
          )}

          {/* 1. PERSONA & BOLD CHARACTER STUDIO */}
          {activeTab === "persona" && (
            <div className="space-y-6">
              <div className="space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <h3 className="text-xs font-mono uppercase tracking-wider text-slate-300 font-bold flex items-center gap-2">
                    <Sliders size={14} className="text-amber-400" />
                    Select DELILAH Mode (BOLD is Admin-Only)
                  </h3>
                  <button
                    type="button"
                    onClick={() => setActiveTab("apis")}
                    className="text-[11px] font-mono text-cyan-300 hover:text-cyan-200 underline cursor-pointer"
                  >
                    Configure API Keys →
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {(Object.keys(PERSONA_CONFIGS) as PersonaMode[]).map((modeKey) => {
                    const cfg = PERSONA_CONFIGS[modeKey];
                    const isSelected = currentPersonaMode === modeKey;
                    const isBoldCard = modeKey === "bold";

                    return (
                      <div
                        key={modeKey}
                        className={`p-4 rounded-2xl border transition-all flex flex-col justify-between ${
                          isBoldCard
                            ? isSelected
                              ? "bg-gradient-to-br from-rose-950/70 via-slate-950 to-orange-950/40 border-rose-400 shadow-lg shadow-rose-500/20 ring-1 ring-rose-400/40"
                              : "bg-gradient-to-br from-rose-950/30 via-slate-950 to-slate-950 border-rose-500/35 hover:border-rose-400/70"
                            : isSelected
                            ? "bg-slate-950/90 border-violet-400/60 shadow-lg ring-1 ring-violet-400/30"
                            : "bg-slate-950/50 border-white/10 hover:border-white/20"
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2 mb-2">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold uppercase border ${
                                isBoldCard
                                  ? "bg-rose-500/25 text-rose-200 border-rose-400/50"
                                  : modeKey === "standard"
                                  ? "bg-violet-500/20 text-violet-300 border-violet-500/30"
                                  : modeKey === "analyst"
                                  ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/30"
                                  : modeKey === "creative"
                                  ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/30"
                                  : "bg-amber-500/20 text-amber-300 border-amber-500/30"
                              }`}
                            >
                              {cfg.badge}
                            </span>
                            {isSelected && (
                              <span className="flex items-center gap-1 text-[10px] font-mono font-bold text-emerald-400 bg-emerald-500/15 px-2 py-0.5 rounded-full border border-emerald-500/30">
                                <Check size={11} /> ACTIVE
                              </span>
                            )}
                          </div>

                          <h4 className="text-sm font-bold text-white font-mono flex items-center gap-1.5">
                            {isBoldCard && <Flame size={14} className="text-rose-400" />}
                            {cfg.name}
                          </h4>
                          <p className="text-xs text-slate-400 mt-1 leading-relaxed">{cfg.description}</p>
                        </div>

                        <div className="mt-4 pt-3 border-t border-white/5 flex justify-end">
                          <button
                            type="button"
                            onClick={() => handleSwitchPersona(modeKey)}
                            disabled={isSelected}
                            className={`px-3 py-1.5 rounded-xl text-xs font-mono font-bold transition flex items-center gap-1.5 cursor-pointer ${
                              isSelected
                                ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 cursor-default"
                                : isBoldCard
                                ? "bg-gradient-to-r from-rose-600 to-orange-500 hover:brightness-110 text-white shadow-md"
                                : "bg-amber-500 hover:bg-amber-400 text-slate-950"
                            }`}
                          >
                            {isSelected ? (
                              <>
                                <Check size={12} /> Active
                              </>
                            ) : (
                              <>
                                <span>{isBoldCard ? "Unleash BOLD" : "Activate"}</span>
                                <ArrowRight size={12} />
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* BOLD Character & Voice Studio */}
              <form
                onSubmit={handleSaveCharacterStudio}
                className="p-4 sm:p-5 rounded-2xl bg-slate-950/70 border border-rose-500/25 space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-white/10">
                  <div>
                    <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-rose-300 flex items-center gap-2">
                      <Flame size={14} className="text-rose-400" />
                      BOLD Character &amp; Emotional Voice Studio
                    </h4>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Define DELILAH&apos;s exact unfiltered BOLD personality, Bangla slang rules, and live voice
                    </p>
                  </div>
                  <button
                    type="submit"
                    disabled={savingConfig}
                    className="px-4 py-2 rounded-xl bg-gradient-to-r from-rose-600 to-amber-500 hover:brightness-110 text-white font-mono text-xs font-bold flex items-center gap-1.5 transition cursor-pointer shrink-0 disabled:opacity-50"
                  >
                    <Save size={13} />
                    <span>{savingConfig ? "Saving..." : "Save Character"}</span>
                  </button>
                </div>

                {saveBanner && (
                  <div className="p-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-mono">
                    {saveBanner}
                  </div>
                )}

                {boldStatus && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[11px] font-mono">
                    <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10">
                      <div className="text-slate-400 flex items-center gap-1.5">
                        <Cpu size={12} className="text-rose-400" />
                        <span>BOLD BRAIN (LLM)</span>
                      </div>
                      <div className={`mt-1 font-bold truncate ${boldStatus.llm.configured ? "text-emerald-300" : "text-amber-300"}`}>
                        {boldStatus.llm.configured ? boldStatus.llm.model : "Gemini Fallback"}
                      </div>
                    </div>

                    <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10">
                      <div className="text-slate-400 flex items-center gap-1.5">
                        <Volume2 size={12} className="text-cyan-400" />
                        <span>EMOTIONAL VOICE (TTS)</span>
                      </div>
                      <div className="mt-1 font-bold text-cyan-300 uppercase">
                        {boldStatus.tts.activeProvider}
                      </div>
                    </div>

                    <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10">
                      <div className="text-slate-400 flex items-center gap-1.5">
                        <Sparkles size={12} className="text-violet-400" />
                        <span>SPEECH-TO-TEXT (STT)</span>
                      </div>
                      <div className="mt-1 font-bold text-slate-200 truncate">{boldStatus.stt.provider}</div>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                  <div>
                    <label className="block font-mono text-[10px] text-slate-400 uppercase mb-1">Owner Name</label>
                    <input
                      type="text"
                      value={ownerName}
                      onChange={(e) => setOwnerName(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-white/10 text-slate-100 font-mono text-xs focus:outline-none focus:border-amber-400"
                    />
                  </div>
                  <div>
                    <label className="block font-mono text-[10px] text-slate-400 uppercase mb-1">Pet Name</label>
                    <input
                      type="text"
                      value={ownerNickname}
                      onChange={(e) => setOwnerNickname(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-white/10 text-slate-100 font-mono text-xs focus:outline-none focus:border-amber-400"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block font-mono text-[10px] text-slate-400 uppercase">Live Voice</label>
                      {onPreviewVoice && (
                        <button
                          type="button"
                          disabled={previewingVoice !== null}
                          onClick={async () => {
                            setPreviewingVoice(liveVoice);
                            try {
                              await onPreviewVoice("gemini", liveVoice);
                            } catch {} finally {
                              setPreviewingVoice(null);
                            }
                          }}
                          className="text-[10px] font-mono text-cyan-300 hover:text-cyan-200 underline cursor-pointer disabled:opacity-40"
                        >
                          {previewingVoice === liveVoice ? "Playing..." : "▶ Hear"}
                        </button>
                      )}
                    </div>
                    <select
                      value={liveVoice}
                      onChange={(e) => setLiveVoice(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-white/10 text-slate-100 font-mono text-xs focus:outline-none focus:border-amber-400"
                    >
                      {(availableVoices.length > 0
                        ? availableVoices
                        : [{ id: "Aoede", label: "Aoede (Warm & Expressive)" }]
                      ).map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="block font-mono text-[10px] text-slate-400 uppercase">Voice Cuteness Pitch</label>
                    <select
                      value={voiceCuteness}
                      onChange={(e) => setVoiceCuteness(e.target.value as "normal" | "cute" | "super_cute")}
                      className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-pink-500/30 text-pink-200 font-mono text-xs focus:outline-none focus:border-pink-400"
                    >
                      <option value="normal">Normal Natural Pitch</option>
                      <option value="cute">Cute ✨ (Bright &amp; Youthful)</option>
                      <option value="super_cute">Super Cute 💖 (Anime Pitch Lift)</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/25">
                    <div>
                      <div className="text-[11px] font-mono font-bold text-rose-200">DARK DELILAH Voice Engine</div>
                      <div className="text-[10px] text-slate-400">
                        {boldEngine === "live"
                          ? "Same instant Live API as normal DELILAH (~0.6s, hands-free)"
                          : "Separate Open-Weights LLM + Fish/ElevenLabs pipeline"}
                      </div>
                    </div>
                    <select
                      value={boldEngine}
                      onChange={(e) => setBoldEngine(e.target.value as "live" | "pipeline")}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-rose-400/40 text-rose-100 font-mono text-[11px] focus:outline-none"
                    >
                      <option value="live">Instant Live API (Recommended)</option>
                      <option value="pipeline">Open-Weights Pipeline</option>
                    </select>
                  </div>

                  <div className="flex items-center justify-between p-2.5 rounded-xl bg-white/[0.03] border border-white/10">
                    <span className="text-[11px] font-mono text-slate-300">Gemini Affective Emotional Dialog</span>
                    <button
                      type="button"
                      onClick={() => setAffectiveDialog(!affectiveDialog)}
                      className={`py-1 px-3 rounded-lg border font-mono text-[11px] font-bold transition cursor-pointer ${
                        affectiveDialog
                          ? "bg-emerald-500/20 border-emerald-400/40 text-emerald-300"
                          : "bg-white/5 border-white/10 text-slate-400"
                      }`}
                    >
                      {affectiveDialog ? "ENABLED" : "OFF"}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block font-mono text-[10px] text-slate-400 uppercase mb-1">
                    BOLD Slang &amp; Dialect Style
                  </label>
                  <input
                    type="text"
                    value={boldSlangStyle}
                    onChange={(e) => setBoldSlangStyle(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-white/10 text-slate-100 font-mono text-xs focus:outline-none focus:border-rose-400"
                  />
                </div>

                <div className="p-3 rounded-xl bg-rose-500/[0.06] border border-rose-500/25 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <label className="block font-mono text-[10px] text-rose-300 uppercase font-bold">
                        Custom Argument Words &amp; Slang (Manual List)
                      </label>
                      <p className="text-[10px] text-slate-400">
                        Add any Bengali, Banglish, or English words/phrases (comma-separated or one by one) for DARK DELILAH to use when arguing, then click Save.
                      </p>
                    </div>
                    {boldCustomWords.length > 0 && (
                      <button
                        type="button"
                        onClick={async () => {
                          boldCustomWordsRef.current = [];
                          setBoldCustomWords([]);
                          setCustomWordsStatus("Saving...");
                          const ok = await onSaveCharacterConfig({ boldCustomWords: [] });
                          setCustomWordsStatus(ok ? "Cleared & saved ✓" : "Save failed — unlock Admin Mode!");
                          setTimeout(() => setCustomWordsStatus(null), 3000);
                        }}
                        className="text-[10px] font-mono text-rose-400 hover:text-rose-200 underline shrink-0 cursor-pointer"
                      >
                        Clear All
                      </button>
                    )}
                  </div>

                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newCustomWord}
                      onChange={(e) => setNewCustomWord(e.target.value)}
                      onKeyDown={async (e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          const parts = newCustomWord
                            .split(/[,\n]+/)
                            .map((w) => w.trim())
                            .filter(Boolean);
                          if (parts.length > 0) {
                            const nextWords = Array.from(new Set([...boldCustomWordsRef.current, ...parts]));
                            boldCustomWordsRef.current = nextWords;
                            setBoldCustomWords(nextWords);
                            setNewCustomWord("");
                            setCustomWordsStatus("Saving...");
                            const ok = await onSaveCharacterConfig({ boldCustomWords: nextWords });
                            setCustomWordsStatus(ok ? `Saved (${nextWords.length}) ✓` : "Save failed — unlock Admin Mode!");
                            setTimeout(() => setCustomWordsStatus(null), 3000);
                          }
                        }
                      }}
                      placeholder="Type custom Bangla/English word or phrase and press Enter..."
                      className="flex-1 px-3 py-2 rounded-xl bg-slate-900 border border-white/10 text-slate-100 font-mono text-xs focus:outline-none focus:border-rose-400"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        const parts = newCustomWord
                          .split(/[,\n]+/)
                          .map((w) => w.trim())
                          .filter(Boolean);
                        if (parts.length > 0) {
                          const nextWords = Array.from(new Set([...boldCustomWordsRef.current, ...parts]));
                          boldCustomWordsRef.current = nextWords;
                          setBoldCustomWords(nextWords);
                          setNewCustomWord("");
                          setCustomWordsStatus("Saving...");
                          const ok = await onSaveCharacterConfig({ boldCustomWords: nextWords });
                          setCustomWordsStatus(ok ? `Saved (${nextWords.length}) ✓` : "Save failed — unlock Admin Mode!");
                          setTimeout(() => setCustomWordsStatus(null), 3000);
                        }
                      }}
                      className="px-3 py-2 rounded-xl bg-rose-500/25 hover:bg-rose-500/35 border border-rose-400/40 text-rose-100 font-mono text-xs font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <Plus size={13} /> Add
                    </button>
                  </div>

                  {customWordsStatus && (
                    <div
                      className={`text-[10px] font-mono ${
                        customWordsStatus.includes("failed") ? "text-amber-300" : "text-emerald-300"
                      }`}
                    >
                      {customWordsStatus}
                    </div>
                  )}

                  {boldCustomWords.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {boldCustomWords.map((word) => (
                        <span
                          key={word}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-500/20 border border-rose-400/30 text-rose-100 font-mono text-[11px]"
                        >
                          {word}
                          <button
                            type="button"
                            onClick={async () => {
                              const nextWords = boldCustomWordsRef.current.filter((w) => w !== word);
                              boldCustomWordsRef.current = nextWords;
                              setBoldCustomWords(nextWords);
                              setCustomWordsStatus("Saving...");
                              const ok = await onSaveCharacterConfig({ boldCustomWords: nextWords });
                              setCustomWordsStatus(ok ? `Saved (${nextWords.length}) ✓` : "Save failed — unlock Admin Mode!");
                              setTimeout(() => setCustomWordsStatus(null), 3000);
                            }}
                            className="text-rose-300 hover:text-white cursor-pointer"
                            title="Remove word"
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div className="text-[10px] font-mono text-slate-500 italic">
                      No custom words added yet — type any words above and click Add.
                    </div>
                  )}
                </div>

                <div>
                  <label className="block font-mono text-[10px] text-slate-400 uppercase mb-1">
                    BOLD Character Bible &amp; Acting Instructions
                  </label>
                  <textarea
                    rows={7}
                    value={boldSystemPrompt}
                    onChange={(e) => setBoldSystemPrompt(e.target.value)}
                    className="w-full p-3 rounded-xl bg-slate-900 border border-white/10 text-slate-100 font-mono text-xs leading-relaxed focus:outline-none focus:border-rose-400 custom-scrollbar"
                  />
                </div>
              </form>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-mono uppercase text-slate-300 font-bold flex items-center gap-1.5">
                    <Clock size={13} className="text-cyan-400" />
                    Recent Mode Switches ({personaLogs.length})
                  </h4>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleExportPersonaLogs}
                      className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-[11px] font-mono text-slate-300 flex items-center gap-1 cursor-pointer"
                    >
                      <Download size={12} /> Export
                    </button>
                    {personaLogs.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          clearPersonaSwitchHistory();
                          setPersonaLogs(getPersonaSwitchHistory());
                        }}
                        className="px-2.5 py-1 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-[11px] font-mono text-rose-300 flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 size={12} /> Clear
                      </button>
                    )}
                  </div>
                </div>

                <div className="rounded-2xl border border-white/10 bg-slate-950/60 divide-y divide-white/5 font-mono text-xs">
                  {personaLogs.slice(0, 6).map((log) => (
                    <div key={log.id} className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px]">{log.fromName}</span>
                        <ArrowRight size={11} className="text-amber-400" />
                        <span className="px-2 py-0.5 rounded bg-violet-500/20 text-violet-300 text-[10px] font-bold">
                          {log.toName}
                        </span>
                      </div>
                      <span className="text-[10px] text-slate-400">
                        {log.formattedTimestamp} ({getRelativeTimeString(log.timestamp)})
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* 2. OVERVIEW TAB */}
          {activeTab === "overview" && (
            <div className="space-y-5">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="p-4 rounded-2xl bg-slate-950/60 border border-white/5">
                  <div className="text-slate-400 text-[10px] font-mono">ACTIVE MODE</div>
                  <div className="text-base font-bold font-mono text-amber-300 mt-1">ADMIN MODE</div>
                  <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                    {authConfig.usingDefaultPin ? "Default PIN (2468)" : "Custom .env PIN/Pass"}
                  </div>
                </div>
                <div className="p-4 rounded-2xl bg-slate-950/60 border border-white/5">
                  <div className="text-slate-400 text-[10px] font-mono">PERSONA</div>
                  <div className="text-base font-bold font-mono text-white mt-1 uppercase">{currentPersonaMode}</div>
                  <div className="text-[10px] text-violet-400 font-mono mt-0.5">Live-wired to backend</div>
                </div>
                <div className="p-4 rounded-2xl bg-slate-950/60 border border-white/5">
                  <div className="text-slate-400 text-[10px] font-mono">PRIVATE MEMORIES</div>
                  <div className="text-2xl font-bold font-mono text-purple-200 mt-1">{memories.length}</div>
                  <div className="text-[10px] text-purple-400 font-mono">Hidden in User Mode</div>
                </div>
                <div className="p-4 rounded-2xl bg-slate-950/60 border border-white/5">
                  <div className="text-slate-400 text-[10px] font-mono">iOS / WEB STATUS</div>
                  <div className="text-sm font-bold font-mono text-emerald-300 mt-2">LIGHTWEIGHT PWA</div>
                  <div className="text-[10px] text-slate-400 font-mono">Server-side AI offload</div>
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-slate-950/50 border border-white/10 space-y-2 text-xs text-slate-300">
                <div className="font-mono font-bold text-emerald-400 flex items-center gap-1.5">
                  <CheckCircle2 size={15} /> Security Isolation Active
                </div>
                <p className="leading-relaxed text-slate-400">
                  Public website visitors start in <strong className="text-slate-200">User Mode</strong> with zero access to your private memories, API keys, or <strong className="text-rose-300">BOLD Mode</strong>. Unlocking Admin Mode verifies your PIN or Password on the Node server via an <code className="text-amber-300">HttpOnly</code> cookie.
                </p>
              </div>
            </div>
          )}

          {/* 3. COMPANION MEMORIES TAB */}
          {activeTab === "memories" && (
            <div className="space-y-4">
              <form
                onSubmit={handleAddMemorySubmit}
                className="p-3.5 rounded-2xl bg-slate-950/60 border border-white/10 flex flex-col sm:flex-row gap-2.5"
              >
                <select
                  value={newMemCategory}
                  onChange={(e) => setNewMemCategory(e.target.value as MemoryCategory)}
                  className="px-3 py-2 rounded-xl bg-slate-900 border border-white/10 text-xs font-mono text-slate-200"
                >
                  <option value="identity">Identity</option>
                  <option value="preference">Preference</option>
                  <option value="goal">Goal</option>
                  <option value="project">Project</option>
                  <option value="relationship">Relationship</option>
                  <option value="emotional">Emotional</option>
                  <option value="behavior">Behavior</option>
                </select>
                <input
                  type="text"
                  value={newMemText}
                  onChange={(e) => setNewMemText(e.target.value)}
                  placeholder="Add a durable memory for DELILAH..."
                  className="flex-1 px-3 py-2 rounded-xl bg-slate-900 border border-white/10 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-400"
                />
                <button
                  type="submit"
                  disabled={addingMem || !newMemText.trim()}
                  className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-mono text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Plus size={14} />
                  <span>{addingMem ? "Adding..." : "Add"}</span>
                </button>
              </form>

              <div className="relative max-w-sm">
                <Search size={14} className="absolute left-3 top-2.5 text-slate-400" />
                <input
                  type="text"
                  value={memorySearch}
                  onChange={(e) => setMemorySearch(e.target.value)}
                  placeholder="Filter memories..."
                  className="w-full pl-9 pr-4 py-2 rounded-xl bg-slate-950/60 border border-white/10 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-amber-400"
                />
              </div>

              {filteredMemories.length === 0 ? (
                <div className="p-8 text-center text-slate-400 text-xs font-mono rounded-2xl bg-slate-950/40 border border-white/5">
                  No memories matching your filter.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {filteredMemories.map((m) => (
                    <div
                      key={m.id}
                      className="p-4 rounded-2xl bg-slate-950/60 border border-white/5 flex items-start justify-between gap-3 hover:border-white/15 transition"
                    >
                      <div className="min-w-0">
                        <span className="px-2 py-0.5 rounded-md bg-purple-500/20 text-purple-300 font-mono text-[10px] font-bold uppercase">
                          {m.category}
                        </span>
                        <p className="text-xs text-slate-200 mt-2 leading-relaxed break-words">{m.text}</p>
                        {m.createdAt && (
                          <span className="text-[9px] font-mono text-slate-500 block mt-2">
                            {new Date(m.createdAt).toLocaleDateString()}
                          </span>
                        )}
                      </div>
                      {onDeleteMemory && (
                        <button
                          onClick={async () => {
                            if (confirm("Delete this memory?")) {
                              await onDeleteMemory(m.id);
                              await addAuditLog("ADMIN_MEMORY_DELETE", m.id, `Deleted memory: ${m.text.slice(0, 60)}`);
                            }
                          }}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition cursor-pointer shrink-0"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 4. AUDIT LOGS TAB */}
          {activeTab === "audit" && (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs font-mono text-slate-400">
                <span>SECURITY AUDIT TRAIL</span>
                <span>{auditLogs.length} Events</span>
              </div>
              <div className="rounded-2xl border border-white/10 overflow-hidden bg-slate-950/60 divide-y divide-white/5 font-mono text-xs">
                {auditLogs.length === 0 ? (
                  <div className="p-8 text-center text-slate-500">
                    <History size={24} className="mx-auto mb-2" />
                    No audit events yet.
                  </div>
                ) : (
                  auditLogs.map((log) => (
                    <div key={log.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-start sm:items-center gap-2.5">
                        <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 font-bold text-[10px] shrink-0">
                          {log.action}
                        </span>
                        <div>
                          <div className="text-slate-200">{log.details}</div>
                          <div className="text-[10px] text-slate-500">
                            {log.actorEmail} • {log.target}
                          </div>
                        </div>
                      </div>
                      <span className="text-[10px] text-slate-500 shrink-0">
                        {new Date(log.timestamp).toLocaleTimeString()}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* 5. USERS TAB */}
          {activeTab === "users" && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Search users..."
                  className="px-3 py-2 rounded-xl bg-slate-950/60 border border-white/10 text-xs text-slate-100 max-w-xs w-full"
                />
                <button
                  onClick={refreshUsers}
                  className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-mono flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw size={13} className={isLoadingUsers ? "animate-spin" : ""} /> Refresh
                </button>
              </div>
              <div className="rounded-2xl border border-white/10 overflow-x-auto bg-slate-950/50">
                <table className="w-full text-left text-xs">
                  <thead className="bg-white/5 text-slate-400 font-mono text-[10px] uppercase border-b border-white/5">
                    <tr>
                      <th className="p-3">User</th>
                      <th className="p-3">Email</th>
                      <th className="p-3">Role</th>
                      <th className="p-3">Status</th>
                      <th className="p-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {filteredUsers.map((u) => {
                      const isSuper = u.email.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase();
                      return (
                        <tr key={u.uid}>
                          <td className="p-3 font-medium text-slate-200">{u.displayName}</td>
                          <td className="p-3 font-mono text-slate-400">{u.email}</td>
                          <td className="p-3 font-mono uppercase text-[10px] text-amber-300">{u.role}</td>
                          <td className="p-3 font-mono uppercase text-[10px] text-emerald-400">{u.status}</td>
                          <td className="p-3 text-right space-x-1.5">
                            {!isSuper && (
                              <>
                                <button
                                  onClick={async () => {
                                    await updateUserRole(u.uid, u.role === "admin" ? "user" : "admin");
                                    refreshUsers();
                                  }}
                                  className="px-2 py-1 rounded bg-white/5 hover:bg-white/10 text-[10px] font-mono cursor-pointer"
                                >
                                  Toggle Role
                                </button>
                                <button
                                  onClick={async () => {
                                    await toggleUserStatus(u.uid);
                                    refreshUsers();
                                  }}
                                  className="px-2 py-1 rounded bg-white/5 hover:bg-white/10 text-[10px] font-mono cursor-pointer"
                                >
                                  {u.status === "active" ? "Suspend" : "Activate"}
                                </button>
                              </>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 6. FIREBASE TAB */}
          {activeTab === "firebase" && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!apiKeyInput || !projectIdInput) return;
                saveStoredFirebaseConfig({
                  apiKey: apiKeyInput.trim(),
                  authDomain: authDomainInput.trim() || `${projectIdInput.trim()}.firebaseapp.com`,
                  projectId: projectIdInput.trim(),
                  storageBucket: `${projectIdInput.trim()}.appspot.com`,
                  appId: "1:manual:web:delilah",
                  firestoreDatabaseId: "(default)",
                });
              }}
              className="space-y-4 max-w-xl p-5 rounded-2xl bg-slate-950/60 border border-white/10 text-xs"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-bold font-mono uppercase text-slate-200">Optional Firebase Cloud Sync</h3>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-amber-500/20 text-amber-300">
                  {isFirebaseLive ? "CONNECTED" : "LIGHTWEIGHT LOCAL"}
                </span>
              </div>
              <input
                type="text"
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder="Firebase API Key (optional)"
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-white/10 font-mono"
              />
              <input
                type="text"
                value={projectIdInput}
                onChange={(e) => setProjectIdInput(e.target.value)}
                placeholder="Firebase Project ID (optional)"
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-white/10 font-mono"
              />
              <input
                type="text"
                value={authDomainInput}
                onChange={(e) => setAuthDomainInput(e.target.value)}
                placeholder="Auth Domain (optional)"
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-white/10 font-mono"
              />
              <div className="flex gap-2">
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-amber-500 text-slate-950 font-mono font-bold cursor-pointer"
                >
                  Save Firebase Config
                </button>
                <button
                  type="button"
                  onClick={() => clearStoredFirebaseConfig()}
                  className="px-3 py-2 rounded-xl bg-white/5 text-slate-400 font-mono cursor-pointer"
                >
                  Reset
                </button>
              </div>
            </form>
          )}
        </div>
      </motion.div>
    </div>
  );
};
