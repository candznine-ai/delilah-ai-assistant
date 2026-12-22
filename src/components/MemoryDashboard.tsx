import React, { useState, useRef, useEffect } from "react";
import { Memory, MemoryCategory } from "../lib/memoryTypes";
import { 
  Brain, 
  X, 
  Trash2, 
  Plus, 
  User, 
  Heart, 
  Target, 
  Briefcase, 
  Users, 
  Flame, 
  Sparkles,
  RefreshCw,
  Pencil,
  Check,
  Download,
  Upload,
  FileText,
  AlertCircle,
  Search,
  Database,
  MessageSquare,
  ChevronDown,
  ChevronRight
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";

interface MemoryDashboardProps {
  isOpen: boolean;
  onClose: () => void;
  memories: Memory[];
  onAddMemory: (category: MemoryCategory, text: string) => Promise<void>;
  onDeleteMemory: (id: string) => Promise<void>;
  onUpdateMemory: (id: string, category: MemoryCategory, text: string) => Promise<void>;
  onImportMemories?: (imported: Memory[], mode: "merge" | "replace") => Promise<void>;
  onRefreshMemories?: () => Promise<void>;
  isLiveConnected?: boolean;
  themeColor: string;
}

export function MemoryDashboard({
  isOpen,
  onClose,
  memories,
  onAddMemory,
  onDeleteMemory,
  onUpdateMemory,
  onImportMemories,
  onRefreshMemories,
  isLiveConnected = false,
  themeColor
}: MemoryDashboardProps) {
  const [activeTab, setActiveTab] = useState<MemoryCategory | "all">("all");
  const [newText, setNewText] = useState("");
  const [newCategory, setNewCategory] = useState<MemoryCategory>("identity");
  const [isAdding, setIsAdding] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [statusNotice, setStatusNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"memories" | "history">("memories");
  const [dbStats, setDbStats] = useState<{
    engine: string;
    dbFile: string;
    sizeBytes: number;
    memoryCount: number;
    conversationCount: number;
    messageCount: number;
  } | null>(null);
  const [conversations, setConversations] = useState<
    Array<{ id: string; persona: string; startedAt: string; summary: string | null; messageCount?: number }>
  >([]);
  const [expandedConvId, setExpandedConvId] = useState<string | null>(null);
  const [convMessages, setConvMessages] = useState<
    Record<string, Array<{ id: number; role: string; persona: string; content: string; createdAt: string }>>
  >({});
  const [dbSearchQuery, setDbSearchQuery] = useState("");
  const [dbSearchResults, setDbSearchResults] = useState<
    Array<{ id: number; role: string; persona: string; content: string; createdAt: string }> | null
  >(null);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const loadDbHistory = async () => {
    setLoadingHistory(true);
    try {
      const res = await fetch("/api/db/conversations?limit=40", { credentials: "same-origin" });
      if (res.ok) {
        const data = await res.json();
        setConversations(data.conversations || []);
        if (data.stats) setDbStats(data.stats);
      }
    } catch {}
    finally {
      setLoadingHistory(false);
    }
  };

  const handleToggleConv = async (convId: string) => {
    if (expandedConvId === convId) {
      setExpandedConvId(null);
      return;
    }
    setExpandedConvId(convId);
    if (!convMessages[convId]) {
      try {
        const res = await fetch(`/api/db/conversations/${encodeURIComponent(convId)}/messages`, {
          credentials: "same-origin",
        });
        if (res.ok) {
          const data = await res.json();
          setConvMessages((prev) => ({ ...prev, [convId]: data.messages || [] }));
        }
      } catch {}
    }
  };

  const handleDeleteConv = async (convId: string) => {
    try {
      const res = await fetch(`/api/db/conversations/${encodeURIComponent(convId)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (res.ok) {
        const data = await res.json();
        setConversations((prev) => prev.filter((c) => c.id !== convId));
        if (data.stats) setDbStats(data.stats);
        showNotice("ok", "Conversation deleted from delilah.db.");
      }
    } catch {}
  };

  const handleRunDbSearch = async (q: string) => {
    setDbSearchQuery(q);
    if (!q.trim()) {
      setDbSearchResults(null);
      return;
    }
    try {
      const res = await fetch(`/api/db/search?q=${encodeURIComponent(q.trim())}`, {
        credentials: "same-origin",
      });
      if (res.ok) {
        const data = await res.json();
        setDbSearchResults(data.messages || []);
      }
    } catch {}
  };

  const showNotice = (type: "ok" | "err", text: string) => {
    setStatusNotice({ type, text });
    setTimeout(() => setStatusNotice((prev) => (prev?.text === text ? null : prev)), 3200);
  };

  // Auto-sync fresh memories & SQLite DB stats whenever Memory Shell opens
  useEffect(() => {
    if (isOpen) {
      if (onRefreshMemories) {
        setIsRefreshing(true);
        onRefreshMemories()
          .catch(() => {})
          .finally(() => setIsRefreshing(false));
      }
      loadDbHistory();
    }
  }, [isOpen, onRefreshMemories]);

  const [searchQuery, setSearchQuery] = useState("");

  // Editing state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editCategory, setEditCategory] = useState<MemoryCategory>("identity");
  const [editText, setEditText] = useState("");
  const [isUpdating, setIsUpdating] = useState(false);

  // File Import state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingImportItems, setPendingImportItems] = useState<Memory[] | null>(null);
  const [importFileName, setImportFileName] = useState<string>("");
  const [importError, setImportError] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState<boolean>(false);

  // Category Configuration
  const categoryConfig: Record<MemoryCategory, { label: string; icon: any; color: string; bg: string }> = {
    identity: { 
      label: "Identity Core", 
      icon: User, 
      color: "text-amber-400 border-amber-500/25", 
      bg: "bg-amber-500/5 hover:bg-amber-500/10" 
    },
    preference: { 
      label: "Preferences", 
      icon: Heart, 
      color: "text-pink-400 border-pink-500/25", 
      bg: "bg-pink-500/5 hover:bg-pink-500/10" 
    },
    goal: { 
      label: "Life Goals", 
      icon: Target, 
      color: "text-emerald-400 border-emerald-500/25", 
      bg: "bg-emerald-500/5 hover:bg-emerald-500/10" 
    },
    project: { 
      label: "Active Projects", 
      icon: Briefcase, 
      color: "text-cyan-400 border-cyan-500/25", 
      bg: "bg-cyan-500/5 hover:bg-cyan-500/10" 
    },
    relationship: { 
      label: "Relationships", 
      icon: Users, 
      color: "text-purple-400 border-purple-500/25", 
      bg: "bg-purple-500/5 hover:bg-purple-500/10" 
    },
    emotional: { 
      label: "Milestones", 
      icon: Flame, 
      color: "text-red-400 border-red-500/25", 
      bg: "bg-red-500/5 hover:bg-red-500/10" 
    },
    behavior: { 
      label: "Behaviors & Habits", 
      icon: Brain, 
      color: "text-indigo-400 border-indigo-500/25", 
      bg: "bg-indigo-500/5 hover:bg-indigo-500/10" 
    },
  };

  const getThemeBadgeGlow = () => {
    switch (themeColor) {
      case "violet": return "border-purple-500/30 text-purple-400 bg-purple-500/10";
      case "crimson": return "border-rose-500/30 text-rose-400 bg-rose-500/10";
      case "emerald": return "border-emerald-500/30 text-emerald-400 bg-emerald-500/10";
      case "celestial": return "border-sky-500/30 text-sky-400 bg-sky-500/10";
      case "gold": return "border-amber-500/30 text-amber-400 bg-amber-500/10";
      case "rose": return "border-pink-500/30 text-pink-400 bg-pink-500/10";
      case "charcoal":
      default:
        return "border-indigo-500/30 text-indigo-400 bg-indigo-500/10";
    }
  };

  const filteredMemories = memories.filter((m) => {
    const matchesTab = activeTab === "all" || m.category === activeTab;
    const query = searchQuery.toLowerCase().trim();
    const matchesSearch = !query || 
      m.text.toLowerCase().includes(query) ||
      m.category.toLowerCase().includes(query);
    return matchesTab && matchesSearch;
  });

  const handleManualAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newText.trim()) return;

    setSubmitting(true);
    try {
      await onAddMemory(newCategory, newText.trim());
      setNewText("");
      setIsAdding(false);
      showNotice("ok", isLiveConnected ? "Saved & synced live to DELILAH!" : "Memory saved to disk!");
    } catch (err: any) {
      console.error(err);
      showNotice("err", err?.message || "Failed to save memory.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteClick = async (id: string) => {
    setDeletingId(id);
    try {
      await onDeleteMemory(id);
      showNotice("ok", isLiveConnected ? "Deleted & synced live!" : "Memory deleted.");
    } catch (err: any) {
      console.error(err);
      showNotice("err", err?.message || "Failed to delete memory.");
    } finally {
      setDeletingId(null);
    }
  };

  const handleStartEdit = (m: Memory) => {
    setEditingId(m.id);
    setEditCategory(categoryConfig[m.category] ? m.category : "identity");
    setEditText(m.text);
  };

  const handleCancelEdit = () => {
    setEditingId(null);
    setEditText("");
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingId || !editText.trim()) return;
    setIsUpdating(true);
    try {
      await onUpdateMemory(editingId, editCategory, editText.trim());
      setEditingId(null);
      setEditText("");
      showNotice("ok", isLiveConnected ? "Updated & synced live to DELILAH!" : "Memory updated!");
    } catch (err: any) {
      console.error(err);
      showNotice("err", err?.message || "Failed to update memory.");
    } finally {
      setIsUpdating(false);
    }
  };

  const formatDate = (isoStr: string) => {
    try {
      const d = new Date(isoStr);
      return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
    } catch (e) {
      return "Durable Record";
    }
  };

  const handleDownloadMemories = () => {
    if (!memories || memories.length === 0) return;

    const exportDate = new Date().toLocaleString();
    const timestamp = new Date().toISOString().slice(0, 10);

    let content = `=====================================================\n`;
    content += `   DELILAH MEMORY CORE - RECOLLECTIONS BACKUP\n`;
    content += `   Export Date: ${exportDate}\n`;
    content += `   Total Memory Files: ${memories.length}\n`;
    content += `=====================================================\n\n`;

    const categories: MemoryCategory[] = [
      "identity", 
      "preference", 
      "goal", 
      "project", 
      "relationship", 
      "emotional", 
      "behavior"
    ];

    categories.forEach(cat => {
      const catMemories = memories.filter(m => m.category === cat);
      if (catMemories.length > 0) {
        content += `[ ${categoryConfig[cat].label.toUpperCase()} ] (${catMemories.length})\n`;
        content += `-----------------------------------------------------\n`;
        catMemories.forEach((m, idx) => {
          content += `${idx + 1}. ${m.text}\n`;
          content += `   • ID: ${m.id} | Recorded: ${formatDate(m.createdAt)}\n`;
        });
        content += `\n`;
      }
    });

    content += `=====================================================\n`;
    content += `   RAW STRUCTURED DATA (JSON)\n`;
    content += `=====================================================\n`;
    content += JSON.stringify(memories, null, 2);

    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `DELILAH_Memories_Backup_${timestamp}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setImportError(null);
    setImportFileName(file.name);

    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target?.result as string;
      if (!text) {
        setImportError("Uploaded file is empty.");
        return;
      }

      let parsedItems: any[] = [];

      try {
        // Attempt direct JSON parse
        const data = JSON.parse(text);
        if (Array.isArray(data)) {
          parsedItems = data;
        } else if (data && Array.isArray(data.memories)) {
          parsedItems = data.memories;
        }
      } catch (jsonErr) {
        // Fallback: look for RAW STRUCTURED DATA (JSON) in backup TXT file
        const rawJsonMatch = text.match(/RAW STRUCTURED DATA \(JSON\)\s*=*\s*([\s\S]*)$/i);
        if (rawJsonMatch && rawJsonMatch[1]) {
          try {
            parsedItems = JSON.parse(rawJsonMatch[1].trim());
          } catch (e2) {
            console.warn("Could not parse JSON block from backup text");
          }
        }
      }

      // If still empty, attempt line-by-line text parsing
      if (parsedItems.length === 0) {
        const lines = text.split("\n");
        let currentCategory: MemoryCategory = "identity";
        for (const line of lines) {
          const trimmed = line.trim();
          if (trimmed.startsWith("[") && trimmed.includes("]")) {
            const catLabel = trimmed.replace(/\[|\]/g, "").split("(")[0].trim().toLowerCase();
            if (catLabel.includes("preference")) currentCategory = "preference";
            else if (catLabel.includes("goal")) currentCategory = "goal";
            else if (catLabel.includes("project")) currentCategory = "project";
            else if (catLabel.includes("relationship")) currentCategory = "relationship";
            else if (catLabel.includes("emotional") || catLabel.includes("milestone")) currentCategory = "emotional";
            else if (catLabel.includes("habit") || catLabel.includes("behavior")) currentCategory = "behavior";
            else currentCategory = "identity";
          } else if (trimmed.match(/^\d+\.\s+/)) {
            const memoryText = trimmed.replace(/^\d+\.\s+/, "").trim();
            if (memoryText) {
              parsedItems.push({
                category: currentCategory,
                text: memoryText
              });
            }
          }
        }
      }

      const validCategories: MemoryCategory[] = ["identity", "preference", "goal", "project", "relationship", "emotional", "behavior"];
      const cleanedMemories: Memory[] = parsedItems
        .filter(item => item && typeof item.text === "string" && item.text.trim().length > 0)
        .map(item => ({
          id: item.id || Math.random().toString(36).substring(2, 11),
          category: validCategories.includes(item.category) ? item.category : "identity",
          text: item.text.trim(),
          createdAt: item.createdAt || new Date().toISOString(),
          updatedAt: item.updatedAt || new Date().toISOString()
        }));

      if (cleanedMemories.length === 0) {
        setImportError("No valid memory records found in the selected file.");
        setPendingImportItems(null);
      } else {
        setPendingImportItems(cleanedMemories);
      }

      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    };

    reader.onerror = () => {
      setImportError("Failed reading file from local storage.");
      if (fileInputRef.current) fileInputRef.current.value = "";
    };

    reader.readAsText(file);
  };

  const handleConfirmImport = async (mode: "merge" | "replace") => {
    if (!pendingImportItems || !onImportMemories) return;
    setIsImporting(true);
    try {
      await onImportMemories(pendingImportItems, mode);
      setPendingImportItems(null);
      setImportFileName("");
      setImportError(null);
    } catch (err) {
      console.error(err);
      setImportError("Failed importing memories to backend database.");
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          {/* Hidden File Input for Import */}
          <input
            type="file"
            ref={fileInputRef}
            accept=".json,.txt"
            onChange={handleFileSelected}
            className="hidden"
          />

          {/* Backdrop Overlay */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/60 z-40 backdrop-blur-sm"
          />

          {/* Slide-over Container */}
          <motion.div
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", damping: 25, stiffness: 200 }}
            className="absolute inset-y-0 right-0 w-full max-w-lg bg-[#020206]/95 border-l border-white/15 backdrop-blur-2xl z-50 flex flex-col shadow-[0_0_50px_rgba(0,0,0,0.8)]"
          >
            {/* Header */}
            <div className="p-6 border-b border-white/10 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className={`p-2.5 rounded-xl border ${getThemeBadgeGlow()}`}>
                  <Brain size={22} className="animate-pulse" />
                </div>
                <div>
                  <h3 className="font-display font-medium text-lg tracking-tight text-white flex items-center gap-2">
                    DELILAH Memory Core
                    <Sparkles size={14} className="text-cyan-400" />
                  </h3>
                  <p className="text-[10px] font-mono uppercase tracking-widest text-slate-400 mt-0.5 flex items-center gap-2">
                    <span>Persistent recollect files ({memories.length})</span>
                    {isLiveConnected && (
                      <span className="text-emerald-400">• LIVE SYNCED</span>
                    )}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {onRefreshMemories && (
                  <button
                    onClick={async () => {
                      setIsRefreshing(true);
                      try {
                        await onRefreshMemories();
                        showNotice("ok", "Refreshed from disk.");
                      } catch (err: any) {
                        showNotice("err", err?.message || "Refresh failed.");
                      } finally {
                        setIsRefreshing(false);
                      }
                    }}
                    className="p-2 rounded-xl border border-white/5 bg-white/5 hover:bg-white/10 text-slate-400 hover:text-cyan-300 transition cursor-pointer"
                    title="Reload memories from server"
                  >
                    <RefreshCw size={15} className={isRefreshing ? "animate-spin text-cyan-400" : ""} />
                  </button>
                )}
                <button
                  onClick={onClose}
                  className="p-2 rounded-xl border border-white/5 bg-white/5 hover:bg-white/10 text-slate-400 hover:text-white transition cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            {statusNotice && (
              <div
                className={`px-6 py-2.5 text-xs font-mono border-b flex items-center justify-between gap-2 ${
                  statusNotice.type === "ok"
                    ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-300"
                    : "bg-red-950/50 border-red-500/30 text-red-300"
                }`}
              >
                <span>{statusNotice.text}</span>
                <button onClick={() => setStatusNotice(null)} className="opacity-70 hover:opacity-100 cursor-pointer">
                  <X size={12} />
                </button>
              </div>
            )}

            {/* Quick stats & action row + SQLite DB View Switcher */}
            <div className="px-6 py-3.5 bg-white/5 border-b border-white/5 flex items-center justify-between gap-2.5 flex-wrap">
              <div className="flex items-center gap-2 flex-wrap">
                <div className="inline-flex p-0.5 rounded-xl bg-black/40 border border-white/10">
                  <button
                    type="button"
                    onClick={() => setViewMode("memories")}
                    className={`px-3 py-1 rounded-lg text-[11px] font-mono font-bold transition cursor-pointer flex items-center gap-1.5 ${
                      viewMode === "memories"
                        ? "bg-white text-slate-950"
                        : "text-slate-400 hover:text-white"
                    }`}
                  >
                    <Brain size={12} /> Memories ({memories.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setViewMode("history");
                      loadDbHistory();
                    }}
                    className={`px-3 py-1 rounded-lg text-[11px] font-mono font-bold transition cursor-pointer flex items-center gap-1.5 ${
                      viewMode === "history"
                        ? "bg-cyan-400 text-slate-950"
                        : "text-slate-400 hover:text-white"
                    }`}
                  >
                    <MessageSquare size={12} /> Chat History ({dbStats?.messageCount ?? 0})
                  </button>
                </div>
                {dbStats && (
                  <span className="text-[10px] font-mono text-emerald-300/90 bg-emerald-500/10 border border-emerald-500/25 px-2 py-0.5 rounded-full flex items-center gap-1">
                    <Database size={10} /> {dbStats.dbFile} • {(dbStats.sizeBytes / 1024).toFixed(0)} KB
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href="/api/db/export"
                  download
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-violet-500/30 bg-violet-500/10 hover:bg-violet-500/20 text-[11px] font-mono tracking-wider text-violet-200 transition cursor-pointer"
                  title="Download complete SQLite JSON backup (memories + all conversations)"
                >
                  <Database size={12} />
                  <span>EXPORT DB</span>
                </a>
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-cyan-500/30 bg-cyan-500/10 hover:bg-cyan-500/20 text-xs font-mono tracking-wider text-cyan-300 transition cursor-pointer"
                  title="Import memories from a JSON or TXT backup file"
                >
                  <Upload size={12} />
                  <span>IMPORT</span>
                </button>
                <button
                  onClick={handleDownloadMemories}
                  disabled={memories.length === 0}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-indigo-500/30 bg-indigo-500/10 hover:bg-indigo-500/20 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-mono tracking-wider text-indigo-300 transition cursor-pointer"
                  title="Download a local text backup of all current memories"
                >
                  <Download size={12} />
                  <span>BACKUP</span>
                </button>
                {!isAdding && viewMode === "memories" && (
                  <button
                    onClick={() => setIsAdding(true)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-xs font-mono tracking-wider text-emerald-300 transition cursor-pointer"
                  >
                    <Plus size={12} />
                    <span>MANUAL SEED</span>
                  </button>
                )}
              </div>
            </div>

            {/* Import Error Alert if any */}
            {importError && (
              <div className="px-6 py-3 bg-red-950/40 border-b border-red-500/30 text-red-300 text-xs flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-mono">
                  <AlertCircle size={14} className="text-red-400 shrink-0" />
                  <span>{importError}</span>
                </div>
                <button
                  onClick={() => setImportError(null)}
                  className="text-red-400 hover:text-white p-1"
                >
                  <X size={12} />
                </button>
              </div>
            )}

            {/* Import Confirmation Drawer */}
            <AnimatePresence>
              {pendingImportItems && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  className="overflow-hidden border-b border-cyan-500/30 bg-[#040d18] p-5"
                >
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-2 text-cyan-400 font-mono text-xs font-bold uppercase tracking-wider">
                      <FileText size={15} />
                      <span>Ready to Import ({pendingImportItems.length} Records)</span>
                    </div>
                    <button
                      onClick={() => setPendingImportItems(null)}
                      className="text-slate-400 hover:text-white p-1"
                    >
                      <X size={14} />
                    </button>
                  </div>

                  <p className="text-xs text-slate-300 font-sans mb-3">
                    Detected <span className="text-cyan-300 font-semibold">{pendingImportItems.length} memory entries</span> from file <span className="font-mono text-slate-200 bg-white/10 px-1.5 py-0.5 rounded text-[11px]">{importFileName}</span>. Choose how you want to apply them:
                  </p>

                  {/* Preview of first 3 items */}
                  <div className="max-h-36 overflow-y-auto space-y-1.5 mb-4 p-2.5 rounded-xl bg-black/40 border border-white/10 text-xs font-mono">
                    {pendingImportItems.slice(0, 4).map((item, idx) => (
                      <div key={idx} className="flex items-start gap-2 text-slate-300">
                        <span className="text-cyan-400 shrink-0 font-bold">•</span>
                        <span className="text-amber-300/80 uppercase text-[10px] shrink-0 font-semibold bg-amber-500/10 px-1 rounded border border-amber-500/20">
                          {item.category}
                        </span>
                        <span className="truncate text-[11px]">{item.text}</span>
                      </div>
                    ))}
                    {pendingImportItems.length > 4 && (
                      <div className="text-[10px] text-slate-500 italic pt-1 pl-3">
                        ...and {pendingImportItems.length - 4} more recollections
                      </div>
                    )}
                  </div>

                  {/* Action buttons */}
                  <div className="flex items-center gap-2 justify-end">
                    <button
                      onClick={() => setPendingImportItems(null)}
                      disabled={isImporting}
                      className="px-3 py-1.5 rounded-xl border border-white/10 hover:bg-white/10 text-xs font-mono text-slate-400 hover:text-white transition cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={() => handleConfirmImport("merge")}
                      disabled={isImporting}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/20 hover:bg-cyan-500/30 text-xs font-mono font-semibold text-cyan-300 transition cursor-pointer"
                    >
                      {isImporting ? <RefreshCw size={12} className="animate-spin" /> : <Upload size={12} />}
                      <span>MERGE ({pendingImportItems.length})</span>
                    </button>
                    <button
                      onClick={() => handleConfirmImport("replace")}
                      disabled={isImporting}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-amber-500/40 bg-amber-500/20 hover:bg-amber-500/30 text-xs font-mono font-semibold text-amber-300 transition cursor-pointer"
                      title="Replace all existing memories with the imported list"
                    >
                      <span>REPLACE ALL</span>
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Manual entry card drawer inside dashboard */}
            <AnimatePresence>
              {isAdding && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  className="overflow-hidden border-b border-white/15 bg-[#080812]"
                >
                  <form onSubmit={handleManualAdd} className="p-5 space-y-4">
                    <div>
                      <label className="block text-[11px] font-mono tracking-wider text-slate-300 uppercase mb-2">
                        Memory Archetype Category
                      </label>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {(Object.keys(categoryConfig) as MemoryCategory[]).map((cat) => {
                          const Icon = categoryConfig[cat].icon;
                          const active = newCategory === cat;
                          return (
                            <button
                              key={cat}
                              type="button"
                              onClick={() => setNewCategory(cat)}
                              className={`flex items-center gap-2 p-1.5 rounded-lg border text-xs tracking-wide transition cursor-pointer ${
                                active 
                                  ? "border-cyan-400 bg-cyan-400/10 text-cyan-300"
                                  : "border-white/5 bg-white/5 text-slate-400 hover:bg-white/10"
                              }`}
                            >
                              <Icon size={12} />
                              <span className="truncate">{categoryConfig[cat].label.split(" ")[0]}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-mono tracking-wider text-slate-300 uppercase mb-2">
                        Recollection Statement (3rd Person declarative)
                      </label>
                      <textarea
                        value={newText}
                        onChange={(e) => setNewText(e.target.value)}
                        placeholder="e.g. The user's startup is called DELILAH, a voice AI platform."
                        required
                        className="w-full h-18 text-xs p-3 rounded-lg border border-white/10 bg-black/40 text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500/60 resize-none font-sans"
                      />
                    </div>

                    <div className="flex gap-2.5 justify-end">
                      <button
                        type="button"
                        onClick={() => setIsAdding(false)}
                        className="px-3.5 py-1.5 rounded-lg border border-white/5 text-xs font-mono tracking-wide text-slate-400 hover:text-white transition cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={submitting}
                        className="px-4 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs uppercase font-mono tracking-widest transition disabled:opacity-50 cursor-pointer"
                      >
                        {submitting ? "Saving..." : "Commit Memory"}
                      </button>
                    </div>
                  </form>
                </motion.div>
              )}
            </AnimatePresence>

            {/* SEARCH FILTER INPUT */}
            <div className="px-6 py-2.5 bg-black/40 border-b border-white/10 flex items-center gap-2 shrink-0">
              <div className="relative flex-1">
                <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter memories by keyword or content..."
                  className="w-full pl-9 pr-8 py-1.5 bg-white/5 border border-white/10 rounded-xl text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-cyan-500/50 font-sans transition"
                />
                {searchQuery && (
                  <button
                    onClick={() => setSearchQuery("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white p-0.5"
                    title="Clear search filter"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
              {searchQuery && (
                <span className="text-[10px] font-mono text-cyan-400 shrink-0 bg-cyan-950/60 border border-cyan-500/30 px-2 py-1 rounded-lg">
                  {filteredMemories.length} match{filteredMemories.length === 1 ? "" : "es"}
                </span>
              )}
            </div>

            {viewMode === "history" ? (
              <div className="flex-1 flex flex-col min-h-0">
                {/* Full-Text SQLite FTS5 Search Bar */}
                <div className="px-6 py-3 bg-white/[0.02] border-b border-white/10 flex items-center gap-2 shrink-0">
                  <div className="relative flex-1">
                    <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-cyan-400" />
                    <input
                      type="text"
                      value={dbSearchQuery}
                      onChange={(e) => handleRunDbSearch(e.target.value)}
                      placeholder="Search everything you ever talked about (English or Bangla)..."
                      className="w-full pl-9 pr-8 py-2 rounded-xl bg-black/50 border border-cyan-500/30 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                    />
                    {dbSearchQuery && (
                      <button
                        type="button"
                        onClick={() => handleRunDbSearch("")}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                      >
                        <X size={12} />
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={loadDbHistory}
                    className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 cursor-pointer"
                    title="Refresh conversation history"
                  >
                    <RefreshCw size={13} className={loadingHistory ? "animate-spin" : ""} />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-6 space-y-3 custom-scrollbar">
                  {dbSearchResults !== null ? (
                    dbSearchResults.length === 0 ? (
                      <div className="text-center py-12 text-xs font-mono text-slate-500">
                        No past conversation messages matched "{dbSearchQuery}".
                      </div>
                    ) : (
                      dbSearchResults.map((m) => (
                        <div
                          key={m.id}
                          className="p-3.5 rounded-xl bg-white/[0.04] border border-white/10 space-y-1"
                        >
                          <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                            <span className={m.role === "user" ? "text-cyan-300 font-bold" : "text-rose-300 font-bold"}>
                              {m.role === "user" ? "ADNAN" : "DELILAH"} ({m.persona.toUpperCase()})
                            </span>
                            <span>{new Date(m.createdAt).toLocaleString()}</span>
                          </div>
                          <p className="text-xs text-slate-200 leading-relaxed">{m.content}</p>
                        </div>
                      ))
                    )
                  ) : conversations.length === 0 ? (
                    <div className="text-center py-12 space-y-2 text-slate-400">
                      <Database size={28} className="mx-auto text-cyan-400/50" />
                      <p className="text-xs font-mono">
                        Permanent SQLite database (<span className="text-cyan-300">delilah.db</span>) is active!
                      </p>
                      <p className="text-[11px] text-slate-500 max-w-md mx-auto">
                        Every Admin voice call &amp; BOLD chat from now on is automatically saved here so DELILAH remembers everything you talk about across sessions.
                      </p>
                    </div>
                  ) : (
                    conversations.map((conv) => {
                      const isExpanded = expandedConvId === conv.id;
                      const msgs = convMessages[conv.id] || [];
                      return (
                        <div
                          key={conv.id}
                          className="rounded-xl bg-white/[0.03] border border-white/10 overflow-hidden"
                        >
                          <div className="flex items-center justify-between px-4 py-3 hover:bg-white/[0.03]">
                            <button
                              type="button"
                              onClick={() => handleToggleConv(conv.id)}
                              className="flex-1 flex items-center gap-2.5 text-left cursor-pointer min-w-0"
                            >
                              {isExpanded ? (
                                <ChevronDown size={14} className="text-cyan-400 shrink-0" />
                              ) : (
                                <ChevronRight size={14} className="text-slate-400 shrink-0" />
                              )}
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-[10px] font-mono font-bold uppercase px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                                    {conv.persona}
                                  </span>
                                  <span className="text-xs font-mono text-slate-200">
                                    {new Date(conv.startedAt).toLocaleString()}
                                  </span>
                                  <span className="text-[10px] font-mono text-slate-400">
                                    ({conv.messageCount || 0} msgs)
                                  </span>
                                </div>
                                {conv.summary && (
                                  <p className="text-[11px] text-slate-400 truncate mt-0.5">{conv.summary}</p>
                                )}
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteConv(conv.id)}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer shrink-0"
                              title="Delete conversation from DB"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>

                          {isExpanded && (
                            <div className="px-4 pb-3.5 pt-1 border-t border-white/5 bg-black/30 space-y-2 max-h-72 overflow-y-auto custom-scrollbar">
                              {msgs.length === 0 ? (
                                <div className="text-[11px] font-mono text-slate-500 py-2">Loading messages...</div>
                              ) : (
                                msgs.map((m) => (
                                  <div key={m.id} className="text-xs space-y-0.5">
                                    <span
                                      className={`font-mono text-[10px] font-bold ${
                                        m.role === "user" ? "text-cyan-300" : "text-rose-300"
                                      }`}
                                    >
                                      {m.role === "user" ? "ADNAN" : "DELILAH"}:
                                    </span>{" "}
                                    <span className="text-slate-200">{m.content}</span>
                                  </div>
                                ))
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            ) : (
            <>
            {/* TAB SELECTOR SCROLLER */}
            <div className="px-6 py-3.5 flex gap-1.5 overflow-x-auto custom-scrollbar border-b border-white/10 shrink-0">
              <button
                onClick={() => setActiveTab("all")}
                className={`px-3 py-1.5 rounded-full border text-[11px] tracking-wider uppercase transition cursor-pointer shrink-0 ${
                  activeTab === "all"
                    ? "border-white bg-white text-slate-950 font-bold"
                    : "border-white/5 bg-white/5 text-slate-400 hover:border-white/15"
                }`}
              >
                All Memories
              </button>
              {(Object.keys(categoryConfig) as MemoryCategory[]).map((cat) => {
                const config = categoryConfig[cat];
                const active = activeTab === cat;
                return (
                  <button
                    key={cat}
                    onClick={() => setActiveTab(cat)}
                    className={`px-3 py-1.5 rounded-full border text-[11px] tracking-wider uppercase transition shrink-0 cursor-pointer ${
                      active
                        ? "border-white bg-white text-slate-950 font-bold"
                        : "border-white/5 bg-white/5 text-slate-400 hover:border-white/15"
                    }`}
                  >
                    {config.label.split(" ")[0]}
                  </button>
                );
              })}
            </div>

            {/* RECOLLECTION ITEMS CARDS CONTAINER */}
            <div className="flex-1 overflow-y-auto p-6 space-y-3.5 custom-scrollbar">
              <AnimatePresence initial={false}>
                {filteredMemories.length === 0 ? (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    className="h-full flex flex-col items-center justify-center p-8 text-center text-slate-500"
                  >
                    <div className="p-4 rounded-full border border-dashed border-white/10 bg-white/[0.02] mb-4">
                      <Brain size={32} className="opacity-40" />
                    </div>
                    <h4 className="text-sm font-semibold tracking-wide text-slate-300">
                      {searchQuery ? "No matching memories found" : "No memories recorded yet"}
                    </h4>
                    <p className="text-xs max-w-xs mt-1.5 leading-relaxed font-mono">
                      {searchQuery
                        ? `No recollections contain "${searchQuery}". Try a different keyword.`
                        : activeTab === "all" 
                        ? "Start talking aloud with DELILAH! Her background consolidator analyzes transcript slices and builds a life context naturally."
                        : `No persistent recollections saved in Category "${categoryConfig[activeTab as MemoryCategory]?.label}". Add one or speak with DELILAH.`}
                    </p>
                    {searchQuery && (
                      <button
                        onClick={() => setSearchQuery("")}
                        className="mt-4 px-3 py-1.5 rounded-xl border border-cyan-500/30 bg-cyan-500/10 hover:bg-cyan-500/20 text-xs font-mono text-cyan-300 transition cursor-pointer"
                      >
                        Clear Search Filter
                      </button>
                    )}
                  </motion.div>
                ) : (
                  filteredMemories.map((m) => {
                    const cfg = categoryConfig[m.category] || categoryConfig.identity;
                    const Icon = cfg.icon;
                    const isEditingThis = editingId === m.id;

                    if (isEditingThis) {
                      return (
                        <motion.form
                          key={m.id}
                          initial={{ opacity: 0, scale: 0.98 }}
                          animate={{ opacity: 1, scale: 1 }}
                          onSubmit={handleSaveEdit}
                          className="p-4 rounded-xl border border-cyan-500/30 bg-cyan-950/20 backdrop-blur-md space-y-3"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-mono uppercase tracking-wider text-cyan-400 font-bold flex items-center gap-1.5">
                              <Pencil size={12} />
                              Edit Memory
                            </span>
                            <select
                              value={editCategory}
                              onChange={(e) => setEditCategory(e.target.value as MemoryCategory)}
                              className="text-xs font-mono px-2.5 py-1 rounded-lg border border-white/10 bg-black/60 text-slate-200 focus:outline-none focus:border-cyan-500"
                            >
                              {(Object.keys(categoryConfig) as MemoryCategory[]).map((cat) => (
                                <option key={cat} value={cat} className="bg-slate-900 text-slate-200">
                                  {categoryConfig[cat].label}
                                </option>
                              ))}
                            </select>
                          </div>

                          <textarea
                            value={editText}
                            onChange={(e) => setEditText(e.target.value)}
                            required
                            rows={3}
                            className="w-full text-xs p-3 rounded-lg border border-white/10 bg-black/60 text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500/60 resize-none font-sans"
                          />

                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={handleCancelEdit}
                              className="px-3 py-1.5 rounded-lg border border-white/10 text-xs font-mono text-slate-400 hover:text-white transition cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              disabled={isUpdating}
                              className="px-4 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs uppercase font-mono tracking-widest transition disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
                            >
                              <Check size={12} />
                              {isUpdating ? "Saving..." : "Save Changes"}
                            </button>
                          </div>
                        </motion.form>
                      );
                    }

                    return (
                      <motion.div
                        key={m.id}
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.95 }}
                        className={`flex items-start justify-between gap-4 p-4 rounded-xl border border-white/5 backdrop-blur-md bg-white/[0.02] ${cfg.bg} transition-colors group relative`}
                      >
                        <div className="flex gap-3.5 overflow-hidden flex-1">
                          <div className={`p-2 rounded-lg border mt-0.5 shrink-0 bg-black/40 ${cfg.color}`}>
                            <Icon size={14} />
                          </div>
                          <div className="overflow-hidden flex-1">
                            <span className={`text-[9px] font-mono uppercase tracking-wider block ${cfg.color}`}>
                              {cfg.label}
                            </span>
                            <p className="text-xs text-slate-200 mt-1 font-sans leading-relaxed break-words font-medium">
                              {m.text}
                            </p>
                            <span className="text-[9px] font-mono text-slate-500 mt-2 block">
                              Recalled: {formatDate(m.createdAt)}
                            </span>
                          </div>
                        </div>

                        {/* Edit & Delete action triggers (always accessible on mobile/touch + hover-bright on desktop) */}
                        <div className="flex items-center gap-1.5 opacity-90 sm:opacity-55 sm:group-hover:opacity-100 transition duration-150 shrink-0">
                          <button
                            onClick={() => handleStartEdit(m)}
                            className="p-2 rounded-lg border border-cyan-500/25 bg-cyan-950/25 text-cyan-400 hover:bg-cyan-500 hover:text-slate-950 transition duration-150 cursor-pointer"
                            title="Edit memory details"
                          >
                            <Pencil size={13} />
                          </button>
                          <button
                            onClick={() => handleDeleteClick(m.id)}
                            disabled={deletingId === m.id}
                            className="p-2 rounded-lg border border-red-500/25 bg-red-950/25 text-red-400 hover:bg-red-500 hover:text-white transition duration-150 cursor-pointer disabled:opacity-40"
                            title="Forget this memory"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </motion.div>
                    );
                  })
                )}
              </AnimatePresence>
            </div>
            </>
            )}

            {/* Technical visual core footprint footer */}
            <div className="p-5 border-t border-white/10 bg-black/40 flex items-center justify-between text-[9px] font-mono text-slate-500 tracking-wider">
              <span className="flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shadow-[0_0_5px_rgba(52,211,153,0.7)] animate-pulse" />
                <span>SQLITE MEM-SYNC ACTIVE</span>
              </span>
              <span>DELILAH.DB • SQLITE 3 (WAL + FTS5)</span>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
