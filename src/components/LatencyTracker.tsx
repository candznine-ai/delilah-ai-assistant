import React, { useState } from "react";
import { Zap, X } from "lucide-react";
import { LatencyInfo } from "../lib/audio";

interface LatencyTrackerProps {
  latencyInfo: LatencyInfo | null;
}

/**
 * Ultra-minimal single-pill latency badge (minimized by default so it stays out of the way).
 */
export const LatencyTracker: React.FC<LatencyTrackerProps> = ({ latencyInfo }) => {
  const [isExpanded, setIsExpanded] = useState<boolean>(false);

  if (!latencyInfo) {
    return null;
  }

  const { latencyMs, avgLatencyMs, packetCount, sampleRate, source, sizeBytes } = latencyInfo;

  const dotColor =
    latencyMs < 500
      ? "bg-emerald-400 text-emerald-300"
      : latencyMs < 1500
      ? "bg-cyan-400 text-cyan-300"
      : "bg-amber-400 text-amber-300";

  if (!isExpanded) {
    return (
      <button
        type="button"
        onClick={() => setIsExpanded(true)}
        className="fixed bottom-2.5 right-3 z-30 flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-slate-950/70 hover:bg-slate-900/90 border border-white/10 backdrop-blur-md font-mono text-[10px] text-slate-300 transition cursor-pointer opacity-60 hover:opacity-100"
        title="Click to inspect audio telemetry"
      >
        <span className={`w-1.5 h-1.5 rounded-full ${dotColor.split(" ")[0]}`} />
        <Zap size={9} className="text-cyan-400" />
        <span>{latencyMs}ms</span>
      </button>
    );
  }

  return (
    <div className="fixed bottom-3 right-3 z-40 rounded-2xl border border-white/15 bg-slate-950/90 backdrop-blur-xl px-3 py-2.5 font-mono text-[10px] text-slate-300 shadow-2xl min-w-[185px]">
      <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-white/10">
        <span className="text-cyan-300 font-bold flex items-center gap-1">
          <Zap size={10} /> AUDIO TELEMETRY
        </span>
        <button
          type="button"
          onClick={() => setIsExpanded(false)}
          className="text-slate-400 hover:text-white cursor-pointer"
          title="Minimize"
        >
          <X size={11} />
        </button>
      </div>
      <div className="mt-2 space-y-1">
        <div className="flex justify-between">
          <span className="text-slate-500">LAST / AVG:</span>
          <span className="text-white font-bold">
            {latencyMs}ms / {avgLatencyMs}ms
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-slate-500">FORMAT:</span>
          <span>{Math.round(sampleRate / 1000)} kHz</span>
        </div>
        <div className="flex justify-between">
          <span className="text-slate-500">CHUNKS:</span>
          <span>
            #{packetCount} ({(sizeBytes / 1024).toFixed(1)} KB)
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-slate-500">ENGINE:</span>
          <span className="text-cyan-300 uppercase">
            {source === "bold_tts" ? "BOLD TTS" : source === "tts" ? "TTS" : "LIVE"}
          </span>
        </div>
      </div>
    </div>
  );
};
