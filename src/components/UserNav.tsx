import React, { useState } from "react";
import { useAuth } from "../context/AuthContext";
import {
  Shield,
  ShieldCheck,
  Lock,
  Unlock,
  User,
  KeyRound,
  X,
  Delete,
  AlertCircle,
  Flame,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { PersonaMode } from "../lib/persona";

interface UserNavProps {
  onOpenAdmin: () => void;
  activePersona: PersonaMode;
  onAdminLocked?: () => void;
}

export const UserNav: React.FC<UserNavProps> = ({
  onOpenAdmin,
  activePersona,
  onAdminLocked,
}) => {
  const { isAdmin, authConfig, unlockAdmin, lockAdmin } = useAuth();

  const [showUnlockModal, setShowUnlockModal] = useState(false);
  const [inputMode, setInputMode] = useState<"pin" | "password">("pin");
  const [pinValue, setPinValue] = useState("");
  const [passwordValue, setPasswordValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const resetModal = () => {
    setPinValue("");
    setPasswordValue("");
    setError(null);
    setSubmitting(false);
  };

  const handleOpenModal = () => {
    resetModal();
    setInputMode(authConfig.hasPin ? "pin" : "password");
    setShowUnlockModal(true);
  };

  const handleVerify = async (credentialOverride?: string) => {
    const cred =
      credentialOverride !== undefined
        ? credentialOverride
        : inputMode === "pin"
        ? pinValue
        : passwordValue;

    if (!cred.trim() || submitting) return;
    setSubmitting(true);
    setError(null);

    const res = await unlockAdmin(cred.trim());
    if (res.ok) {
      setShowUnlockModal(false);
      resetModal();
    } else {
      setError(res.error || "Wrong PIN or Password");
      setPinValue("");
      setSubmitting(false);
    }
  };

  const handleDigitPress = (digit: string) => {
    if (submitting || pinValue.length >= 8) return;
    const next = pinValue + digit;
    setPinValue(next);
    setError(null);
  };

  const handleBackspace = () => {
    setPinValue((prev) => prev.slice(0, -1));
    setError(null);
  };

  const handleLock = async () => {
    await lockAdmin();
    onAdminLocked?.();
  };

  return (
    <>
      <div className="relative z-40 flex items-center gap-1.5">
        {isAdmin ? (
          <>
            {activePersona === "bold" && (
              <span className="hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-full bg-rose-500/20 border border-rose-500/40 text-rose-300 text-[10px] font-mono font-bold tracking-wider">
                <Flame size={11} className="text-rose-400" />
                BOLD
              </span>
            )}

            <button
              onClick={onOpenAdmin}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 transition text-[11px] font-mono font-bold cursor-pointer active:scale-95"
              title="Open Admin Console & BOLD Controls"
            >
              <ShieldCheck size={13} className="text-amber-400" />
              <span>ADMIN</span>
            </button>

            <button
              onClick={handleLock}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-white/5 hover:bg-rose-500/20 border border-white/10 hover:border-rose-400/40 text-slate-300 hover:text-rose-200 transition text-[11px] font-mono cursor-pointer active:scale-95"
              title="Lock Admin Mode & Return to Public User Mode"
            >
              <Lock size={12} />
              <span className="hidden sm:inline">LOCK</span>
            </button>
          </>
        ) : (
          <button
            onClick={handleOpenModal}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-900/80 hover:bg-slate-800/90 border border-white/10 hover:border-cyan-400/40 text-slate-200 transition text-[11px] font-mono font-semibold cursor-pointer active:scale-95 shadow-md"
            title="Currently in User Mode — Tap to unlock Admin Mode with PIN or Password"
          >
            <User size={12} className="text-cyan-400" />
            <span>USER</span>
            <span className="text-white/20">|</span>
            <Lock size={11} className="text-amber-400" />
          </button>
        )}
      </div>

      {/* Server-Verified Admin PIN / Password Unlock Modal */}
      <AnimatePresence>
        {showUnlockModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setShowUnlockModal(false)}
            className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/75 backdrop-blur-md"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94, y: 12 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-xs rounded-3xl border border-amber-500/30 bg-slate-950/95 p-5 shadow-2xl text-slate-100"
            >
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2">
                  <div className="p-2 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400">
                    <Shield size={16} />
                  </div>
                  <div>
                    <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-white">
                      Admin Mode Unlock
                    </h3>
                    <p className="text-[10px] text-slate-400">
                      Unlocks Console, Recalls &amp; BOLD Mode
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setShowUnlockModal(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>

              {/* PIN vs Password Switcher */}
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-white/5 border border-white/10 mb-4 text-[11px] font-mono">
                <button
                  type="button"
                  onClick={() => {
                    setInputMode("pin");
                    setError(null);
                  }}
                  className={`py-1.5 rounded-lg font-semibold transition cursor-pointer ${
                    inputMode === "pin"
                      ? "bg-amber-500 text-slate-950"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  PIN Code
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setInputMode("password");
                    setError(null);
                  }}
                  className={`py-1.5 rounded-lg font-semibold transition cursor-pointer ${
                    inputMode === "password"
                      ? "bg-amber-500 text-slate-950"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  Password
                </button>
              </div>

              {error && (
                <div className="mb-3 p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-[11px] flex items-center gap-2">
                  <AlertCircle size={14} className="shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {inputMode === "pin" ? (
                <div className="space-y-3">
                  {/* PIN Dots Display */}
                  <div className="h-12 rounded-2xl bg-slate-900 border border-white/10 flex items-center justify-center gap-2.5 px-4">
                    {pinValue.length === 0 ? (
                      <span className="text-xs font-mono text-slate-500 tracking-widest">
                        ENTER PIN
                      </span>
                    ) : (
                      Array.from({ length: pinValue.length }).map((_, i) => (
                        <span
                          key={i}
                          className="w-3 h-3 rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.7)]"
                        />
                      ))
                    )}
                  </div>

                  {/* Touch-Friendly iOS Keypad */}
                  <div className="grid grid-cols-3 gap-2">
                    {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => handleDigitPress(d)}
                        className="h-12 rounded-2xl bg-white/5 hover:bg-white/15 active:scale-95 border border-white/10 text-lg font-mono font-bold text-white transition cursor-pointer"
                      >
                        {d}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={handleBackspace}
                      className="h-12 rounded-2xl bg-white/5 hover:bg-white/10 active:scale-95 border border-white/10 flex items-center justify-center text-slate-300 transition cursor-pointer"
                      title="Backspace"
                    >
                      <Delete size={18} />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDigitPress("0")}
                      className="h-12 rounded-2xl bg-white/5 hover:bg-white/15 active:scale-95 border border-white/10 text-lg font-mono font-bold text-white transition cursor-pointer"
                    >
                      0
                    </button>
                    <button
                      type="button"
                      disabled={!pinValue || submitting}
                      onClick={() => handleVerify()}
                      className="h-12 rounded-2xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 active:scale-95 text-slate-950 font-mono text-xs font-bold flex items-center justify-center gap-1 transition cursor-pointer"
                    >
                      <Unlock size={14} />
                      <span>GO</span>
                    </button>
                  </div>
                </div>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleVerify();
                  }}
                  className="space-y-3"
                >
                  <div className="relative">
                    <KeyRound size={14} className="absolute left-3 top-3 text-slate-400" />
                    <input
                      type="password"
                      autoFocus
                      value={passwordValue}
                      onChange={(e) => {
                        setPasswordValue(e.target.value);
                        setError(null);
                      }}
                      placeholder="Enter Admin Password or PIN..."
                      className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-slate-900 border border-white/10 text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:border-amber-400"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={!passwordValue.trim() || submitting}
                    className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-mono text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
                  >
                    <Unlock size={14} />
                    <span>{submitting ? "Verifying..." : "Unlock Admin Mode"}</span>
                  </button>
                </form>
              )}

              {authConfig.usingDefaultPin && (
                <p className="mt-3 text-[10px] font-mono text-center text-slate-500">
                  Local dev default PIN: <span className="text-amber-300 font-bold">2468</span> (set <code className="text-slate-400">ADMIN_PIN</code> in .env)
                </p>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};
