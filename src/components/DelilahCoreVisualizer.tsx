import React, { useEffect, useRef, useState } from "react";
import { DelilahAudioSession, LiveState } from "../lib/audio";
import { Sparkles } from "lucide-react";

export type DelilahEmotion =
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

interface DelilahCoreVisualizerProps {
  session: DelilahAudioSession | null;
  extraInputAnalyser?: AnalyserNode | null;
  state: LiveState;
  themeColor: string;
  activeEmotion?: DelilahEmotion;
  characterState: "idle" | "thinking" | "talking";
  isBoldMode?: boolean;
}

const EMOTION_META: Record<
  DelilahEmotion,
  { label: string; emoji: string; auraClass: string; primaryRgba: string; secondaryRgba: string }
> = {
  idle: {
    label: "",
    emoji: "",
    auraClass: "",
    primaryRgba: "rgba(34, 211, 238, 1)",
    secondaryRgba: "rgba(99, 102, 241, 0.8)",
  },
  happy: {
    label: "HAPPY",
    emoji: "✨",
    auraClass: "from-amber-400/35 to-pink-500/10",
    primaryRgba: "rgba(251, 191, 36, 1)",
    secondaryRgba: "rgba(244, 114, 182, 0.8)",
  },
  excited: {
    label: "HYPED",
    emoji: "⚡",
    auraClass: "from-fuchsia-500/35 to-amber-400/15",
    primaryRgba: "rgba(232, 121, 249, 1)",
    secondaryRgba: "rgba(251, 191, 36, 0.8)",
  },
  flirty: {
    label: "FLIRTY",
    emoji: "💋",
    auraClass: "from-rose-500/40 to-fuchsia-600/15",
    primaryRgba: "rgba(244, 63, 94, 1)",
    secondaryRgba: "rgba(217, 70, 239, 0.8)",
  },
  angry: {
    label: "FIERY",
    emoji: "🔥",
    auraClass: "from-red-600/45 to-orange-500/15",
    primaryRgba: "rgba(239, 68, 68, 1)",
    secondaryRgba: "rgba(249, 115, 22, 0.8)",
  },
  playful: {
    label: "PLAYFUL",
    emoji: "😏",
    auraClass: "from-violet-500/35 to-cyan-400/15",
    primaryRgba: "rgba(167, 139, 250, 1)",
    secondaryRgba: "rgba(34, 211, 238, 0.8)",
  },
  sad: {
    label: "SOFT / SAD",
    emoji: "💧",
    auraClass: "from-blue-600/30 to-indigo-900/15",
    primaryRgba: "rgba(96, 165, 250, 1)",
    secondaryRgba: "rgba(99, 102, 241, 0.8)",
  },
  curious: {
    label: "CURIOUS",
    emoji: "👀",
    auraClass: "from-cyan-500/30 to-teal-500/10",
    primaryRgba: "rgba(6, 182, 212, 1)",
    secondaryRgba: "rgba(20, 184, 166, 0.8)",
  },
  thinking: {
    label: "THINKING",
    emoji: "💭",
    auraClass: "from-indigo-500/35 to-purple-500/10",
    primaryRgba: "rgba(129, 140, 248, 1)",
    secondaryRgba: "rgba(168, 85, 247, 0.8)",
  },
  proud: {
    label: "PROUD",
    emoji: "👑",
    auraClass: "from-amber-500/35 to-yellow-400/10",
    primaryRgba: "rgba(245, 158, 11, 1)",
    secondaryRgba: "rgba(234, 179, 8, 0.8)",
  },
  surprised: {
    label: "SURPRISED",
    emoji: "😮",
    auraClass: "from-sky-400/35 to-fuchsia-400/10",
    primaryRgba: "rgba(56, 189, 248, 1)",
    secondaryRgba: "rgba(232, 121, 249, 0.8)",
  },
  embarrassed: {
    label: "SHY",
    emoji: "🌸",
    auraClass: "from-pink-500/35 to-rose-400/15",
    primaryRgba: "rgba(236, 72, 153, 1)",
    secondaryRgba: "rgba(251, 113, 133, 0.8)",
  },
  confused: {
    label: "PUZZLED",
    emoji: "🤔",
    auraClass: "from-teal-500/30 to-indigo-500/10",
    primaryRgba: "rgba(45, 212, 191, 1)",
    secondaryRgba: "rgba(129, 140, 248, 0.8)",
  },
};

// Soft elliptical feather mask that eliminates rectangular video bounding edges completely
const SEAMLESS_VIDEO_MASK: React.CSSProperties = {
  maskImage:
    "radial-gradient(ellipse 45% 47% at 50% 47%, rgba(0,0,0,1) 34%, rgba(0,0,0,0.62) 60%, rgba(0,0,0,0) 90%)",
  WebkitMaskImage:
    "radial-gradient(ellipse 45% 47% at 50% 47%, rgba(0,0,0,1) 34%, rgba(0,0,0,0.62) 60%, rgba(0,0,0,0) 90%)",
};

export const DelilahCoreVisualizer: React.FC<DelilahCoreVisualizerProps> = ({
  session,
  extraInputAnalyser = null,
  state,
  themeColor,
  activeEmotion = "idle",
  characterState,
  isBoldMode = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const animationRef = useRef<number | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const idleVideoRef = useRef<HTMLVideoElement | null>(null);
  const thinkingVideoRef = useRef<HTMLVideoElement | null>(null);
  const talkingVideoRef = useRef<HTMLVideoElement | null>(null);
  const boldPortraitRef = useRef<HTMLImageElement | null>(null);
  const [hasError, setHasError] = useState<boolean>(false);
  const [boldFlash, setBoldFlash] = useState<boolean>(false);

  const speechVolumeRef = useRef<number>(0);
  const particlesRef = useRef<
    Array<{ x: number; y: number; speed: number; size: number; opacity: number; ember?: boolean }>
  >([]);

  // Dramatic crimson transformation flash when unleashing DARK DELILAH (BOLD Mode)
  useEffect(() => {
    if (!isBoldMode) {
      setBoldFlash(false);
      return;
    }
    setBoldFlash(true);
    const timer = setTimeout(() => setBoldFlash(false), 750);
    return () => clearTimeout(timer);
  }, [isBoldMode]);

  // Seamless crossfade without jarring currentTime=0 resets (pauses normal videos in BOLD Mode to save iOS battery)
  useEffect(() => {
    const playVideo = (videoEl: HTMLVideoElement | null) => {
      if (!videoEl) return;
      try {
        if (videoEl.paused) {
          const p = videoEl.play();
          if (p !== undefined) p.catch(() => {});
        }
      } catch {}
    };

    const pauseVideo = (videoEl: HTMLVideoElement | null) => {
      if (!videoEl) return;
      try {
        if (!videoEl.paused) videoEl.pause();
      } catch {}
    };

    if (isBoldMode) {
      pauseVideo(idleVideoRef.current);
      pauseVideo(thinkingVideoRef.current);
      pauseVideo(talkingVideoRef.current);
      return;
    }

    if (characterState === "idle") {
      playVideo(idleVideoRef.current);
      pauseVideo(thinkingVideoRef.current);
      pauseVideo(talkingVideoRef.current);
    } else if (characterState === "thinking") {
      playVideo(thinkingVideoRef.current);
      pauseVideo(idleVideoRef.current);
      pauseVideo(talkingVideoRef.current);
    } else if (characterState === "talking") {
      playVideo(talkingVideoRef.current);
      pauseVideo(idleVideoRef.current);
      pauseVideo(thinkingVideoRef.current);
    }
  }, [characterState, isBoldMode]);

  // Subtle desktop cursor parallax (auto-disabled on iOS / touch devices)
  useEffect(() => {
    const isTouch = typeof window !== "undefined" && ("ontouchstart" in window || navigator.maxTouchPoints > 0);
    if (isTouch) return;

    const handleMouseMove = (e: MouseEvent) => {
      if (!stageRef.current) return;
      const dx = (e.clientX / window.innerWidth - 0.5) * 10;
      const dy = (e.clientY / window.innerHeight - 0.5) * 6;
      stageRef.current.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
    };

    window.addEventListener("mousemove", handleMouseMove, { passive: true });
    return () => window.removeEventListener("mousemove", handleMouseMove);
  }, []);

  const getGlowColors = () => {
    if (activeEmotion && activeEmotion !== "idle") {
      const em = EMOTION_META[activeEmotion];
      return { primary: em.primaryRgba, secondary: em.secondaryRgba };
    }
    if (isBoldMode) {
      return { primary: "rgba(244, 63, 94, 1)", secondary: "rgba(234, 88, 12, 0.8)" };
    }
    switch (themeColor) {
      case "violet":
        return { primary: "rgba(168, 85, 247, 1)", secondary: "rgba(192, 38, 211, 0.8)" };
      case "crimson":
        return { primary: "rgba(244, 63, 94, 1)", secondary: "rgba(234, 88, 12, 0.8)" };
      case "emerald":
        return { primary: "rgba(16, 185, 129, 1)", secondary: "rgba(13, 148, 136, 0.8)" };
      case "celestial":
        return { primary: "rgba(14, 165, 233, 1)", secondary: "rgba(8, 145, 178, 0.8)" };
      case "gold":
        return { primary: "rgba(234, 179, 8, 1)", secondary: "rgba(217, 119, 6, 0.8)" };
      case "rose":
        return { primary: "rgba(236, 72, 153, 1)", secondary: "rgba(220, 38, 38, 0.8)" };
      default:
        return { primary: "rgba(34, 211, 238, 1)", secondary: "rgba(99, 102, 241, 0.8)" };
    }
  };

  // Smooth, feather-light Canvas ambient glow + floating stardust (zero hard polygon seams)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let width = (canvas.width = canvas.offsetWidth);
    let height = (canvas.height = canvas.offsetHeight);

    const generateParticles = () => {
      const isCompact = width < 640;
      const count = isCompact ? (isBoldMode ? 22 : 16) : Math.min(isBoldMode ? 48 : 38, Math.floor(width / 32));
      particlesRef.current = Array.from({ length: count }, () => ({
        x: Math.random() * width,
        y: Math.random() * height + height * 0.1,
        speed: Math.random() * (isBoldMode ? 0.55 : 0.32) + (isBoldMode ? 0.22 : 0.1),
        size: Math.random() * (isBoldMode ? 2.1 : 1.4) + 0.6,
        opacity: Math.random() * 0.55 + (isBoldMode ? 0.3 : 0.18),
        ember: isBoldMode && Math.random() > 0.45,
      }));
    };

    generateParticles();

    const handleResize = () => {
      if (!canvas) return;
      width = canvas.width = canvas.offsetWidth;
      height = canvas.height = canvas.offsetHeight;
      generateParticles();
    };

    window.addEventListener("resize", handleResize);
    const dataArray = new Uint8Array(64);

    const render = () => {
      ctx.clearRect(0, 0, width, height);
      const colors = getGlowColors();

      let audioLevel = 0;
      const activeAnalyser =
        (state === "speaking" || characterState === "talking") && session?.outputAnalyser
          ? session.outputAnalyser
          : state === "listening" && (extraInputAnalyser || session?.inputAnalyser)
          ? extraInputAnalyser || session?.inputAnalyser
          : null;

      if (activeAnalyser) {
        try {
          activeAnalyser.getByteFrequencyData(dataArray);
          let sum = 0;
          for (let i = 0; i < dataArray.length; i++) sum += dataArray[i];
          audioLevel = sum / dataArray.length;
        } catch {}
      }

      speechVolumeRef.current += (audioLevel / 255 - speechVolumeRef.current) * 0.22;

      // Live voice-reactive dark crimson aura pulse on DARK DELILAH portrait
      if (isBoldMode && boldPortraitRef.current) {
        const vol = speechVolumeRef.current;
        const glowRadius = 16 + vol * 42;
        const glowAlpha = Math.min(0.95, 0.38 + vol * 0.85).toFixed(2);
        const scaleBoost = 1 + vol * 0.045;
        if (characterState === "talking") {
          boldPortraitRef.current.style.filter = `drop-shadow(0 0 ${glowRadius.toFixed(0)}px rgba(244, 63, 94, ${glowAlpha})) contrast(${(1.06 + vol * 0.14).toFixed(2)}) saturate(${(1.12 + vol * 0.25).toFixed(2)})`;
          boldPortraitRef.current.style.transform = `scale(${scaleBoost.toFixed(4)})`;
        } else {
          boldPortraitRef.current.style.filter = "";
          boldPortraitRef.current.style.transform = "";
        }
      }

      const centerX = width / 2;

      // Soft feathered radial floor aura (deeper crimson smoke in BOLD mode)
      const floorRadius = Math.min(width * (isBoldMode ? 0.56 : 0.48), isBoldMode ? 500 : 420) * (1 + speechVolumeRef.current * 0.18);
      const floorY = height * 0.96;
      const floorGrad = ctx.createRadialGradient(centerX, floorY, 10, centerX, floorY, floorRadius);
      const floorAlpha = ((isBoldMode ? 0.28 : 0.16) + speechVolumeRef.current * 0.22).toFixed(2);
      floorGrad.addColorStop(0, colors.primary.replace("1)", `${floorAlpha})`));
      floorGrad.addColorStop(0.55, colors.secondary.replace("0.8)", isBoldMode ? "0.12)" : "0.06)"));
      floorGrad.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = floorGrad;
      ctx.fillRect(0, height * 0.5, width, height * 0.5);

      // Emotion-reactive floating stardust / fiery BOLD embers
      const emotionBoost =
        activeEmotion === "angry" || activeEmotion === "excited"
          ? 1.95
          : isBoldMode
          ? 1.5
          : activeEmotion === "sad"
          ? 0.55
          : 1.0;

      particlesRef.current.forEach((p) => {
        const riseSpeed = p.speed * emotionBoost * (1 + speechVolumeRef.current * 2.2);
        p.y -= riseSpeed;
        p.x += Math.sin(p.y * 0.016 + p.size) * (isBoldMode ? 0.55 : 0.3);
        const currentOpacity = p.opacity * Math.max(0, Math.min(1, p.y / height));

        if (p.y < height * 0.08) {
          p.y = height + Math.random() * 24;
          p.x = Math.random() * width;
        }

        const particleRgba =
          isBoldMode && p.ember
            ? `rgba(251, 146, 60, ${(currentOpacity * 0.72).toFixed(2)})`
            : colors.primary.replace("1)", `${(currentOpacity * (isBoldMode ? 0.65 : 0.45)).toFixed(2)})`);
        ctx.fillStyle = particleRgba;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      });

      animationRef.current = requestAnimationFrame(render);
    };

    render();

    return () => {
      window.removeEventListener("resize", handleResize);
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
    };
  }, [session, extraInputAnalyser, state, themeColor, activeEmotion, characterState, isBoldMode]);

  const emotionMeta = EMOTION_META[activeEmotion] || EMOTION_META.idle;
  const auraGradient =
    activeEmotion !== "idle" && emotionMeta.auraClass
      ? emotionMeta.auraClass
      : isBoldMode
      ? "from-rose-600/35 to-orange-600/10"
      : themeColor === "violet"
      ? "from-purple-600/30 to-fuchsia-600/5"
      : themeColor === "crimson"
      ? "from-rose-600/30 to-orange-600/5"
      : themeColor === "emerald"
      ? "from-emerald-600/30 to-teal-600/5"
      : themeColor === "celestial"
      ? "from-sky-600/30 to-cyan-600/5"
      : themeColor === "gold"
      ? "from-amber-600/30 to-yellow-600/5"
      : themeColor === "rose"
      ? "from-rose-600/30 to-pink-600/5"
      : "from-indigo-600/30 to-cyan-600/5";

  return (
    <div className="relative w-full h-full flex items-center justify-center overflow-hidden">
      {/* 1. Ambient Backlight Halo */}
      <div className="absolute inset-0 bg-transparent flex items-center justify-center pointer-events-none z-0">
        <div
          className={`w-[340px] h-[340px] sm:w-[540px] sm:h-[540px] -translate-y-8 rounded-full blur-[120px] bg-gradient-to-tr transition-all duration-700 ${
            isBoldMode ? "opacity-55 scale-110" : "opacity-35"
          } ${auraGradient}`}
        />
      </div>

      {/* Crimson Transformation Flash when switching into DARK DELILAH */}
      <div
        className={`pointer-events-none absolute inset-0 z-30 bg-radial from-rose-600/45 via-red-950/30 to-transparent transition-opacity duration-700 ${
          boldFlash ? "opacity-100" : "opacity-0"
        }`}
      />

      {/* 2. Seamlessly Feathered Character Stage (Standard Live Videos OR Dark Evil DELILAH in BOLD Mode) */}
      <div
        id="delilah-animated-presence"
        ref={stageRef}
        className="absolute z-10 w-full h-full flex items-center justify-center pointer-events-none transition-transform duration-300 ease-out"
      >
        <div className="relative w-full max-w-4xl aspect-[16/9] -translate-y-6 sm:-translate-y-8 flex items-center justify-center scale-[1.08] sm:scale-[1.14] select-none pointer-events-none max-h-[68vh]">
          <video
            ref={idleVideoRef}
            src="/assets/idle.mp4"
            loop
            muted
            playsInline
            autoPlay
            preload="auto"
            className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-500 ease-in-out ${
              !isBoldMode && characterState === "idle" ? "opacity-100 z-10" : "opacity-0 z-0"
            }`}
            style={SEAMLESS_VIDEO_MASK}
            onError={() => setHasError(true)}
          />

          <video
            ref={thinkingVideoRef}
            src="/assets/thinking.mp4"
            loop
            muted
            playsInline
            preload="auto"
            className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-500 ease-in-out ${
              !isBoldMode && characterState === "thinking" ? "opacity-100 z-10" : "opacity-0 z-0"
            }`}
            style={SEAMLESS_VIDEO_MASK}
            onError={() => setHasError(true)}
          />

          <video
            ref={talkingVideoRef}
            src="/assets/talking.mp4"
            loop
            muted
            playsInline
            preload="auto"
            className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-500 ease-in-out ${
              !isBoldMode && characterState === "talking" ? "opacity-100 z-10" : "opacity-0 z-0"
            }`}
            style={SEAMLESS_VIDEO_MASK}
            onError={() => setHasError(true)}
          />

          {/* DARK EVIL / BAD-GIRL DELILAH (BOLD MODE ALTER EGO) */}
          <div
            className={`absolute inset-0 w-full h-full transition-all duration-700 ease-out ${
              isBoldMode ? "opacity-100 z-15 scale-100" : "opacity-0 z-0 scale-95"
            } ${isBoldMode && characterState !== "talking" ? "animate-dark-breathe" : ""}`}
            style={SEAMLESS_VIDEO_MASK}
          >
            <img
              ref={boldPortraitRef}
              src="/assets/bold-delilah.jpg"
              alt="DARK DELILAH — BOLD Mode"
              draggable={false}
              className={`w-full h-full object-cover transition-transform duration-150 ${
                isBoldMode && characterState === "thinking" ? "animate-dark-surge scale-[1.03]" : ""
              }`}
            />
          </div>

          {/* Subtle Live Emotion Pill */}
          {activeEmotion !== "idle" && emotionMeta.label && (
            <div className="absolute top-6 left-1/2 -translate-x-1/2 z-20 px-3 py-1 rounded-full bg-slate-950/75 backdrop-blur-md border border-white/15 text-[10px] font-mono tracking-widest text-white/90 flex items-center gap-1.5 shadow-lg">
              <span>{emotionMeta.emoji}</span>
              <span>{emotionMeta.label}</span>
            </div>
          )}

          {hasError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#05060f]/90 backdrop-blur-md rounded-3xl p-6 text-center z-50 border border-white/5 shadow-2xl">
              <Sparkles className="text-cyan-400 mb-2 animate-pulse" size={32} />
              <h3 className="text-sm font-bold tracking-widest font-mono text-white">AWAITING VIDEO CORES</h3>
              <p className="text-xs text-slate-400 mt-2 max-w-xs">
                Place <code className="text-cyan-300">idle.mp4</code>, <code className="text-cyan-300">thinking.mp4</code>, and{" "}
                <code className="text-cyan-300">talking.mp4</code> inside <code className="text-cyan-300">/assets</code>.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* 3. Foreground Lightweight Stardust + Soft Floor Glow */}
      <canvas
        id="delilah-hologram-living-canvas"
        ref={canvasRef}
        className="absolute inset-0 w-full h-full pointer-events-none z-20"
      />
    </div>
  );
};
