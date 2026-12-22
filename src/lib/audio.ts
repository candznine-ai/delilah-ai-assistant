/**
 * Studio-Grade, Zero-Glitch, iOS Safari-Compatible Audio Engine for DELILAH.
 *
 * Key Anti-Glitch Architecture:
 * 1. Continuous AudioWorkletNode Ring-Buffer Playback (runs on dedicated real-time audio thread!):
 *    - Eliminates 100% of AudioBufferSourceNode boundary clicks & Chrome 24kHz->48kHz resampler resets.
 *    - Smooth 140ms initial jitter pre-roll absorbs 100-120ms WebSocket burst gaps cleanly (zero mid-word stutters!).
 *    - Continuous fractional-phase linear interpolation across every incoming chunk.
 *    - Click-free 2.6ms smooth gain ramp on barge-in interrupts & buffer drains right inside the audio thread.
 * 2. Dedicated AudioWorklet Mic Capture (with ScriptProcessorNode fallback):
 *    - Box-averaged anti-aliasing 48kHz/44.1kHz -> 16kHz downsampling off the main UI thread.
 * 3. Zero UI Re-Render Storms:
 *    - Deduplicates state updates (never fires React setState 50x/sec while audio streams).
 *    - Throttles latency telemetry updates to once per 450ms.
 */

export type LiveState = "disconnected" | "connecting" | "listening" | "speaking";

export interface LatencyInfo {
  latencyMs: number;
  avgLatencyMs: number;
  packetCount: number;
  sampleRate: number;
  sizeBytes: number;
  source: "tts" | "live_ws" | "bold_tts";
  timestamp: number;
}

// Inline AudioWorklet processor for continuous, zero-glitch ring-buffer streaming playback
const PLAYBACK_WORKLET_CODE = `
class DelilahStreamPlayerProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    // 30 seconds ring buffer at 24kHz (720,000 float32 samples ~2.8MB) so long replies never overflow
    this.capacity = 720000;
    this.ring = new Float32Array(this.capacity);
    this.readPos = 0;
    this.writePos = 0;
    this.available = 0;
    this.fracIndex = 0;

    this.inputRate = 24000;
    this.playbackRate = 1.0;

    // 140ms pre-roll absorbs network jitter bursts (100-120ms) with zero mid-word crackling
    this.preRollSamples = Math.floor(24000 * 0.14);
    this.buffering = true;
    this.active = false;
    this.fadingOut = false;
    this.gain = 0;
    this.lastSample = 0;
    this.emptyFrames = 0;

    this.port.onmessage = (e) => {
      const msg = e.data;
      if (!msg) return;

      if (msg.type === "push") {
        const samples = msg.samples;
        if (msg.sampleRate && msg.sampleRate > 0) {
          this.inputRate = msg.sampleRate;
          this.preRollSamples = Math.floor(this.inputRate * 0.14);
        }
        if (msg.playbackRate && msg.playbackRate > 0) {
          this.playbackRate = msg.playbackRate;
        }
        // If a previous clear fade was finishing, reset cleanly for new speech
        if (this.fadingOut && this.available === 0) {
          this.fadingOut = false;
        }
        const len = samples.length;
        for (let i = 0; i < len; i++) {
          if (this.available < this.capacity - 1) {
            this.ring[this.writePos] = samples[i];
            this.writePos++;
            if (this.writePos >= this.capacity) this.writePos = 0;
            this.available++;
          }
        }
        if (!this.active && this.available > 0) {
          this.active = true;
          this.emptyFrames = 0;
          this.port.postMessage({ type: "started" });
        }
      } else if (msg.type === "rate") {
        if (msg.playbackRate > 0) this.playbackRate = msg.playbackRate;
      } else if (msg.type === "flush_now") {
        // Play whatever is buffered immediately (e.g., very short turnComplete clip < 140ms)
        if (this.available > 0) {
          this.buffering = false;
        }
      } else if (msg.type === "clear") {
        // Click-free fade-out over 128 samples (~2.6ms) before flushing FIFO
        if (this.gain > 0.001) {
          this.fadingOut = true;
        } else {
          this.resetFifo();
        }
      }
    };
  }

  resetFifo() {
    this.readPos = 0;
    this.writePos = 0;
    this.available = 0;
    this.fracIndex = 0;
    this.buffering = true;
    this.fadingOut = false;
    this.gain = 0;
    this.lastSample = 0;
    if (this.active) {
      this.active = false;
      this.port.postMessage({ type: "drained" });
    }
  }

  peekSample(offset) {
    let idx = this.readPos + offset;
    if (idx >= this.capacity) idx -= this.capacity;
    return this.ring[idx];
  }

  process(_inputs, outputs) {
    const out = outputs[0]?.[0];
    if (!out) return true;
    const blockLen = out.length;

    // Handle click-free barge-in fade-out
    if (this.fadingOut) {
      for (let i = 0; i < blockLen; i++) {
        this.gain = Math.max(0, this.gain - 1 / 128);
        out[i] = this.lastSample * this.gain;
      }
      if (this.gain <= 0.0001) {
        this.resetFifo();
      }
      return true;
    }

    if (this.buffering) {
      if (this.available >= this.preRollSamples) {
        this.buffering = false;
      } else {
        for (let i = 0; i < blockLen; i++) {
          this.gain = Math.max(0, this.gain - 1 / 64);
          out[i] = this.lastSample * this.gain;
        }
        return true;
      }
    }

    const step = (this.inputRate * this.playbackRate) / sampleRate;

    for (let i = 0; i < blockLen; i++) {
      if (this.available >= 2) {
        const s0 = this.peekSample(0);
        const s1 = this.peekSample(1);
        const val = s0 + (s1 - s0) * this.fracIndex;
        this.lastSample = val;

        // Smooth 1.5ms fade-in from silence prevents any startup click
        if (this.gain < 1.0) {
          this.gain = Math.min(1.0, this.gain + 1 / 72);
        }
        out[i] = val * this.gain;

        this.fracIndex += step;
        const advance = Math.floor(this.fracIndex);
        if (advance > 0) {
          this.fracIndex -= advance;
          const actualAdvance = Math.min(advance, this.available);
          this.readPos += actualAdvance;
          if (this.readPos >= this.capacity) this.readPos -= this.capacity;
          this.available -= actualAdvance;
        }
        this.emptyFrames = 0;
      } else {
        // Buffer ran dry: smooth micro-fade down to 0 so zero digital pop ever occurs
        if (this.gain > 0) {
          this.gain = Math.max(0, this.gain - 1 / 64);
          out[i] = this.lastSample * this.gain;
        } else {
          out[i] = 0;
        }
        this.emptyFrames++;
      }
    }

    // After ~120ms of true dry silence (end of utterance), re-arm pre-roll and notify drained
    if (this.active && this.available < 2 && this.emptyFrames > Math.floor(sampleRate * 0.12)) {
      this.available = 0;
      this.readPos = 0;
      this.writePos = 0;
      this.fracIndex = 0;
      this.buffering = true;
      this.active = false;
      this.lastSample = 0;
      this.gain = 0;
      this.port.postMessage({ type: "drained" });
    }

    return true;
  }
}
registerProcessor("delilah-stream-player", DelilahStreamPlayerProcessor);
`;

// Inline AudioWorklet processor for clean, off-main-thread 16kHz box-averaged mic capture
const MIC_CAPTURE_WORKLET_CODE = `
class DelilahMicCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetRate = 16000;
    this.outBuf = new Float32Array(2048); // ~128ms chunks at 16kHz -> smooth, low WebSocket overhead
    this.outIdx = 0;
    this.accum = 0;
    this.accumCount = 0;
    this.phase = 0;
    this.ratio = sampleRate / this.targetRate;
  }

  process(inputs) {
    const input = inputs[0]?.[0];
    if (!input) return true;

    if (this.ratio <= 1.001) {
      for (let i = 0; i < input.length; i++) {
        this.outBuf[this.outIdx++] = input[i];
        if (this.outIdx >= this.outBuf.length) {
          const copy = this.outBuf.slice(0);
          this.port.postMessage(copy, [copy.buffer]);
          this.outIdx = 0;
        }
      }
    } else {
      for (let i = 0; i < input.length; i++) {
        this.accum += input[i];
        this.accumCount++;
        this.phase += 1;
        if (this.phase >= this.ratio) {
          this.phase -= this.ratio;
          this.outBuf[this.outIdx++] = this.accum / this.accumCount;
          this.accum = 0;
          this.accumCount = 0;
          if (this.outIdx >= this.outBuf.length) {
            const copy = this.outBuf.slice(0);
            this.port.postMessage(copy, [copy.buffer]);
            this.outIdx = 0;
          }
        }
      }
    }
    return true;
  }
}
registerProcessor("delilah-mic-capture", DelilahMicCaptureProcessor);
`;

function floatTo16BitPCM(input: Float32Array): ArrayBuffer {
  const buffer = new ArrayBuffer(input.length * 2);
  const view = new DataView(buffer);
  let offset = 0;
  for (let i = 0; i < input.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, input[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return buffer;
}

function pcm16ToFloats(uint8Array: Uint8Array): Float32Array {
  const sampleCount = Math.floor(uint8Array.byteLength / 2);
  if (sampleCount <= 0) return new Float32Array(0);
  const view = new DataView(uint8Array.buffer, uint8Array.byteOffset, sampleCount * 2);
  const floats = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    const sample = view.getInt16(i * 2, true) / 32768.0;
    floats[i] = sample > 1 ? 1 : sample < -1 ? -1 : sample;
  }
  return floats;
}

function downsampleTo16k(input: Float32Array, inputSampleRate: number): Float32Array {
  if (inputSampleRate <= 16000) return input;
  const ratio = inputSampleRate / 16000;
  const outLen = Math.floor(input.length / ratio);
  const out = new Float32Array(outLen);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < outLen) {
    const nextOffsetBuffer = Math.min(input.length, Math.round((offsetResult + 1) * ratio));
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
      accum += input[i];
      count++;
    }
    out[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return out;
}

function encodeWav16k(chunks: Float32Array[]): Blob {
  let totalSamples = 0;
  for (const c of chunks) totalSamples += c.length;
  const dataBytes = totalSamples * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeStr = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16000, true);
  view.setUint32(28, 32000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++, offset += 2) {
      const s = Math.max(-1, Math.min(1, chunk[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
  }
  return new Blob([buffer], { type: "audio/wav" });
}

function base64ArrayBuffer(arrayBuffer: ArrayBuffer): string {
  let binary = "";
  const bytes = new Uint8Array(arrayBuffer);
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.byteLength));
    binary += String.fromCharCode.apply(null, Array.from(sub));
  }
  return window.btoa(binary);
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binaryString = window.atob(base64);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

export class DelilahAudioSession {
  private ws: WebSocket | null = null;
  private inputAudioCtx: AudioContext | null = null;
  private outputAudioCtx: AudioContext | null = null;

  private micStream: MediaStream | null = null;
  private micSourceNode: MediaStreamAudioSourceNode | null = null;
  private micWorkletNode: AudioWorkletNode | null = null;
  private micProcessorNode: ScriptProcessorNode | null = null;
  private micMuteSinkNode: GainNode | null = null;

  public inputAnalyser: AnalyserNode | null = null;
  public outputAnalyser: AnalyserNode | null = null;
  private outputGainNode: GainNode | null = null;
  private outputCompressor: DynamicsCompressorNode | null = null;

  // Dedicated real-time AudioWorklet streaming player
  private streamPlayerNode: AudioWorkletNode | null = null;
  private streamPlayerReady = false;
  private streamPlayerLoading = false;
  private pendingWorkletPushes: Array<{ samples: Float32Array; sampleRate: number }> = [];
  private streamPlayerActive = false;
  private lastAudioChunkAt = 0;
  private playbackEndedAt = 0;
  private cachedSilenceBase64 = "";

  // Fallback / Encoded MP3 playback
  private activeSources: AudioBufferSourceNode[] = [];
  private nextStartTime = 0;
  private onPlaybackDrainCallback: (() => void) | null = null;
  private externalStreamComplete = true;

  private onStateChange: (state: LiveState) => void;
  private onTranscription: (role: "user" | "model", text: string) => void;
  private onToolCall: (name: string, args: any, callback: (result: any) => void) => void;
  private onError: (error: string) => void;
  private onMemorySync?: (memories: any[]) => void;
  public onLatencyUpdate?: (info: LatencyInfo) => void;

  private latencyHistory: number[] = [];
  private packetCount = 0;
  private lastLatencyEmitAt = 0;

  private hasMicPermission = false;
  private isMicMuted = false;
  private micError: string | null = null;
  private onMicStatusChange?: (hasMic: boolean, error?: string | null) => void;

  private currentState: LiveState = "disconnected";
  private isActivated = false;
  private serverReady = false;
  private pendingTexts: string[] = [];
  private voiceCutenessRate = 1.0;
  private lastConnectOptions: { persona?: string; voice?: string } = {};
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  public setVoiceCuteness(level: "normal" | "cute" | "super_cute") {
    this.voiceCutenessRate = level === "super_cute" ? 1.05 : level === "cute" ? 1.02 : 1.0;
    if (this.streamPlayerNode) {
      this.streamPlayerNode.port.postMessage({ type: "rate", playbackRate: this.voiceCutenessRate });
    }
  }

  constructor(handlers: {
    onStateChange: (state: LiveState) => void;
    onTranscription: (role: "user" | "model", text: string) => void;
    onToolCall: (name: string, args: any, callback: (result: any) => void) => void;
    onError: (error: string) => void;
    onMemorySync?: (memories: any[]) => void;
    onLatencyUpdate?: (info: LatencyInfo) => void;
    onMicStatusChange?: (hasMic: boolean, error?: string | null) => void;
  }) {
    this.onStateChange = handlers.onStateChange;
    this.onTranscription = handlers.onTranscription;
    this.onToolCall = handlers.onToolCall;
    this.onError = handlers.onError;
    this.onMemorySync = handlers.onMemorySync;
    this.onLatencyUpdate = handlers.onLatencyUpdate;
    this.onMicStatusChange = handlers.onMicStatusChange;
  }

  /**
   * Must be called synchronously inside a user tap/click handler so iOS Safari unlocks Web Audio!
   * Sets up the studio soft-limiter chain and boots the continuous AudioWorklet streaming player.
   */
  public unlockOutputAudio() {
    try {
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioContextClass) return;

      if (!this.outputAudioCtx || this.outputAudioCtx.state === "closed") {
        this.outputAudioCtx = new AudioContextClass();
        this.outputGainNode = this.outputAudioCtx.createGain();
        this.outputGainNode.gain.value = 1.0;

        this.outputCompressor = this.outputAudioCtx.createDynamicsCompressor();
        this.outputCompressor.threshold.value = -5;
        this.outputCompressor.knee.value = 12;
        this.outputCompressor.ratio.value = 6;
        this.outputCompressor.attack.value = 0.003;
        this.outputCompressor.release.value = 0.12;

        this.outputAnalyser = this.outputAudioCtx.createAnalyser();
        this.outputAnalyser.fftSize = 256;
        this.outputAnalyser.smoothingTimeConstant = 0.8;

        this.outputGainNode.connect(this.outputCompressor);
        this.outputCompressor.connect(this.outputAnalyser);
        this.outputAnalyser.connect(this.outputAudioCtx.destination);

        this.initPlaybackWorklet(this.outputAudioCtx);
      }

      if (this.outputAudioCtx.state === "suspended") {
        this.outputAudioCtx.resume().catch(() => {});
      }
    } catch (e) {
      console.warn("[Audio] AudioContext unlock note:", e);
    }
  }

  private async initPlaybackWorklet(ctx: AudioContext) {
    if (this.streamPlayerLoading || this.streamPlayerReady) return;
    if (!ctx.audioWorklet || typeof AudioWorkletNode === "undefined") return;
    this.streamPlayerLoading = true;
    try {
      const blob = new Blob([PLAYBACK_WORKLET_CODE], { type: "application/javascript" });
      const url = URL.createObjectURL(blob);
      await ctx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);

      if (ctx !== this.outputAudioCtx || ctx.state === "closed") return;

      const node = new AudioWorkletNode(ctx, "delilah-stream-player", {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [1],
      });
      node.connect(this.outputGainNode!);

      node.port.onmessage = (e) => {
        const msg = e.data;
        if (msg?.type === "started") {
          this.streamPlayerActive = true;
          this.setState("speaking");
        } else if (msg?.type === "drained") {
          this.streamPlayerActive = false;
          this.playbackEndedAt = performance.now();
          if (this.activeSources.length === 0) {
            if (this.isActivated && this.currentState === "speaking") {
              this.setState("listening");
            } else if (!this.isActivated && this.currentState === "speaking") {
              this.setState("disconnected");
            }
            this.checkExternalDrain();
          }
        }
      };

      this.streamPlayerNode = node;
      this.streamPlayerReady = true;

      // Flush any PCM chunks that arrived while the worklet module was compiling (~10ms)
      while (this.pendingWorkletPushes.length > 0) {
        const item = this.pendingWorkletPushes.shift()!;
        node.port.postMessage(
          {
            type: "push",
            samples: item.samples,
            sampleRate: item.sampleRate,
            playbackRate: this.voiceCutenessRate || 1.0,
          },
          [item.samples.buffer]
        );
      }
    } catch (err) {
      console.warn("[Audio] Playback AudioWorklet unavailable, using fallback queue:", err);
      this.streamPlayerReady = false;
    } finally {
      this.streamPlayerLoading = false;
    }
  }

  public hasMic(): boolean {
    return this.hasMicPermission;
  }

  public isMuted(): boolean {
    return this.isMicMuted;
  }

  public getMicError(): string | null {
    return this.micError;
  }

  public getState(): LiveState {
    return this.currentState;
  }

  public isPlayingAudio(): boolean {
    return this.streamPlayerActive || this.activeSources.length > 0;
  }

  public beginExternalAudioStream(onAllDrained: () => void) {
    this.stopAllAudio();
    this.externalStreamComplete = false;
    this.onPlaybackDrainCallback = onAllDrained;
  }

  public markExternalStreamComplete() {
    this.externalStreamComplete = true;
    if (this.streamPlayerNode) {
      this.streamPlayerNode.port.postMessage({ type: "flush_now" });
    }
    this.checkExternalDrain();
  }

  private checkExternalDrain() {
    if (!this.externalStreamComplete) return;
    if (!this.streamPlayerActive && this.activeSources.length === 0 && this.onPlaybackDrainCallback) {
      const cb = this.onPlaybackDrainCallback;
      this.onPlaybackDrainCallback = null;
      cb();
    }
  }

  public async toggleMute(): Promise<boolean> {
    if (!this.hasMicPermission) {
      const granted = await this.enableMicrophone();
      return !granted;
    }
    this.isMicMuted = !this.isMicMuted;
    this.onMicStatusChange?.(this.hasMicPermission, this.isMicMuted ? "Microphone muted" : null);
    return this.isMicMuted;
  }

  private sendMicPcm16k(pcm16k: Float32Array) {
    if (!this.serverReady || this.currentState === "disconnected" || this.currentState === "connecting") return;
    if (this.isMicMuted) return;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    // Echo-Guard Gate: While DELILAH is speaking + 550ms room-echo tail cooldown,
    // stream pure digital silence so laptop/phone speaker playback NEVER loops back into
    // Gemini Live (prevents double replies & self-interruption glitches!).
    const now = performance.now();
    const isSpeakerOutputActive =
      this.streamPlayerActive ||
      this.activeSources.length > 0 ||
      now - this.lastAudioChunkAt < 450 ||
      now - this.playbackEndedAt < 550;

    if (isSpeakerOutputActive) {
      const expectedBytes = pcm16k.length * 2;
      if (!this.cachedSilenceBase64 || this.cachedSilenceBase64.length !== Math.ceil(expectedBytes / 3) * 4) {
        this.cachedSilenceBase64 = base64ArrayBuffer(new ArrayBuffer(expectedBytes));
      }
      this.ws.send(JSON.stringify({ audio: this.cachedSilenceBase64 }));
      return;
    }

    const pcmBuffer = floatTo16BitPCM(pcm16k);
    const base64 = base64ArrayBuffer(pcmBuffer);
    this.ws.send(JSON.stringify({ audio: base64 }));
  }

  public async enableMicrophone(): Promise<boolean> {
    try {
      if (!navigator?.mediaDevices?.getUserMedia) {
        throw new Error("Microphone API is unavailable in this browser.");
      }

      this.cleanupMicNodes();

      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioContextClass) {
        throw new Error("Web Audio API missing.");
      }

      if (!this.inputAudioCtx || this.inputAudioCtx.state === "closed") {
        // Use native hardware sampleRate on Windows/macOS/iOS to avoid OS resampler glitches!
        this.inputAudioCtx = new AudioContextClass();
      }
      if (this.inputAudioCtx.state === "suspended") {
        await this.inputAudioCtx.resume().catch(() => {});
      }

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
      } catch (constraintErr: any) {
        if (constraintErr?.name === "NotAllowedError" || constraintErr?.name === "PermissionDeniedError") {
          throw constraintErr;
        }
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }

      if (!this.isActivated) {
        stream.getTracks().forEach((t) => {
          try { t.stop(); } catch {}
        });
        return false;
      }

      this.micStream = stream;
      this.inputAnalyser = this.inputAudioCtx.createAnalyser();
      this.inputAnalyser.fftSize = 256;

      this.micSourceNode = this.inputAudioCtx.createMediaStreamSource(this.micStream);
      this.micSourceNode.connect(this.inputAnalyser);

      // Prefer dedicated AudioWorklet mic capture (zero main-thread audio glitches!)
      let workletAttached = false;
      if (this.inputAudioCtx.audioWorklet && typeof AudioWorkletNode !== "undefined") {
        try {
          const blob = new Blob([MIC_CAPTURE_WORKLET_CODE], { type: "application/javascript" });
          const url = URL.createObjectURL(blob);
          await this.inputAudioCtx.audioWorklet.addModule(url);
          URL.revokeObjectURL(url);

          if (!this.isActivated || !this.micSourceNode) return false;

          this.micWorkletNode = new AudioWorkletNode(this.inputAudioCtx, "delilah-mic-capture", {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [1],
          });
          this.micWorkletNode.port.onmessage = (e) => {
            const pcm16k = e.data as Float32Array;
            if (pcm16k && pcm16k.length > 0) {
              this.sendMicPcm16k(pcm16k);
            }
          };
          // Connect through a zero-gain sink so Chrome/Safari ALWAYS pull the worklet graph with zero echo!
          this.micMuteSinkNode = this.inputAudioCtx.createGain();
          this.micMuteSinkNode.gain.value = 0;
          this.micSourceNode.connect(this.micWorkletNode);
          this.micWorkletNode.connect(this.micMuteSinkNode);
          this.micMuteSinkNode.connect(this.inputAudioCtx.destination);
          workletAttached = true;
        } catch (err) {
          console.warn("[Audio] Mic AudioWorklet fallback to ScriptProcessor:", err);
        }
      }

      if (!workletAttached) {
        const inputSampleRate = this.inputAudioCtx.sampleRate;
        this.micProcessorNode = this.inputAudioCtx.createScriptProcessor(4096, 1, 1);
        this.micMuteSinkNode = this.inputAudioCtx.createGain();
        this.micMuteSinkNode.gain.value = 0;

        this.micSourceNode.connect(this.micProcessorNode);
        this.micProcessorNode.connect(this.micMuteSinkNode);
        this.micMuteSinkNode.connect(this.inputAudioCtx.destination);

        this.micProcessorNode.onaudioprocess = (e) => {
          const raw = e.inputBuffer.getChannelData(0);
          const channelData = downsampleTo16k(raw, inputSampleRate);
          this.sendMicPcm16k(channelData);
        };
      }

      this.hasMicPermission = true;
      this.isMicMuted = false;
      this.micError = null;
      this.onMicStatusChange?.(true, null);
      return true;
    } catch (audioError: any) {
      this.hasMicPermission = false;
      const errName = audioError?.name || "";
      if (errName === "NotAllowedError" || errName === "PermissionDeniedError") {
        this.micError = "Mic blocked by browser — allow microphone permission or open http://localhost:3000 in Chrome/Safari.";
      } else if (errName === "NotFoundError" || errName === "DevicesNotFoundError") {
        this.micError = "No microphone detected on this device.";
      } else {
        this.micError = audioError?.message || "Microphone access unavailable.";
      }
      this.onMicStatusChange?.(false, this.micError);
      return false;
    }
  }

  private cleanupMicNodes() {
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => {
        try { t.stop(); } catch {}
      });
      this.micStream = null;
    }
    if (this.micWorkletNode) {
      try { this.micWorkletNode.disconnect(); } catch {}
      this.micWorkletNode = null;
    }
    if (this.micProcessorNode) {
      try { this.micProcessorNode.disconnect(); } catch {}
      this.micProcessorNode = null;
    }
    if (this.micSourceNode) {
      try { this.micSourceNode.disconnect(); } catch {}
      this.micSourceNode = null;
    }
    if (this.micMuteSinkNode) {
      try { this.micMuteSinkNode.disconnect(); } catch {}
      this.micMuteSinkNode = null;
    }
  }

  public sendTextMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed) return;
    this.onTranscription("user", trimmed);
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.serverReady) {
      this.ws.send(JSON.stringify({ type: "text", text: trimmed }));
    } else {
      this.pendingTexts.push(trimmed);
    }
  }

  public sendVideoFrame(base64Data: string) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.currentState !== "disconnected") {
      this.ws.send(JSON.stringify({ type: "video", video: base64Data }));
    }
  }

  public sendContextMessage(contextText: string) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "context", text: contextText }));
    }
  }

  /**
   * Sends a hidden Movie Partner cue to Gemini Live without showing a fake user caption on screen.
   */
  public sendMovieCue(cueText: string) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.serverReady) {
      this.ws.send(JSON.stringify({ type: "movie_cue", text: cueText }));
    }
  }

  /**
   * Deduplicated state setter: prevents 50+ React re-renders/sec during live audio streaming!
   */
  private setState(state: LiveState) {
    if (this.currentState === state) return;
    this.currentState = state;
    this.onStateChange(state);
  }

  public async connect(options?: { persona?: string; voice?: string }) {
    if (this.isActivated) return;
    this.isActivated = true;
    this.lastConnectOptions = options || {};
    this.reconnectAttempts = 0;
    this.unlockOutputAudio();
    this.setState("connecting");
    this.openWebSocket(false);
  }

  private async openWebSocket(isAutoRecovery: boolean) {
    if (!this.isActivated) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    try {
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const params = new URLSearchParams();
      if (this.lastConnectOptions?.persona) params.set("persona", this.lastConnectOptions.persona);
      if (this.lastConnectOptions?.voice) params.set("voice", this.lastConnectOptions.voice);
      const qs = params.toString() ? `?${params.toString()}` : "";

      const ws = new WebSocket(`${protocol}//${window.location.host}/live${qs}`);
      ws.binaryType = "blob";
      this.ws = ws;

      ws.onopen = async () => {
        if (!this.isActivated || this.ws !== ws) return;
        this.unlockOutputAudio();
        // Keep existing mic alive during transparent auto-recovery!
        if (!isAutoRecovery || !this.hasMicPermission || !this.micStream) {
          await this.enableMicrophone();
        }
      };

      ws.onmessage = async (event) => {
        if (this.ws !== ws) return;
        try {
          const data = JSON.parse(event.data);

          if (data.type === "error") {
            this.onError(data.error);
            this.disconnect();
            return;
          }

          if (data.type === "status") {
            if (data.status === "connected") {
              this.serverReady = true;
              this.reconnectAttempts = 0;
              this.setState("listening");
              while (this.pendingTexts.length > 0 && ws.readyState === WebSocket.OPEN) {
                const queued = this.pendingTexts.shift();
                if (queued) ws.send(JSON.stringify({ type: "text", text: queued }));
              }
            } else if (data.status === "session_closed") {
              // Attempt transparent reconnect keeping mic ON before giving up!
              this.scheduleAutoReconnect();
            }
            return;
          }

          if (data.type === "audio" && data.audio) {
            this.playAudioPCMChunk(data.audio);
          }

          if (data.type === "interrupted") {
            this.stopAllAudio();
            this.setState("listening");
          }

          if (data.type === "turnComplete") {
            if (this.streamPlayerNode) {
              this.streamPlayerNode.port.postMessage({ type: "flush_now" });
            }
            setTimeout(() => {
              if (!this.streamPlayerActive && this.activeSources.length === 0 && this.currentState === "speaking") {
                this.setState("listening");
              }
            }, 180);
          }

          if (data.type === "transcription") {
            this.onTranscription(data.role, data.text);
          }

          if (data.type === "memory_sync" && data.memories) {
            this.onMemorySync?.(data.memories);
          }

          if (data.type === "toolCall") {
            const { callId, name, args } = data;
            this.onToolCall(name, args, (result) => {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(
                  JSON.stringify({
                    type: "toolResponse",
                    id: callId,
                    name,
                    output: result,
                  })
                );
              }
            });
          }
        } catch (parseError) {
          console.error("[Audio] Packet parse error:", parseError);
        }
      };

      ws.onerror = () => {
        if (this.ws !== ws) return;
        // Let onclose handle transparent auto-recovery without killing mic!
      };

      ws.onclose = () => {
        if (this.ws !== ws) return;
        this.serverReady = false;
        if (this.isActivated) {
          this.scheduleAutoReconnect();
        }
      };
    } catch (e: any) {
      this.onError(e.message || "Failed to initialize voice session.");
      this.disconnect();
    }
  }

  private scheduleAutoReconnect() {
    if (!this.isActivated) return;
    if (this.reconnectTimer) return;
    this.serverReady = false;

    if (this.reconnectAttempts >= 4) {
      this.onError("Voice link dropped after multiple reconnect attempts. Tap the orb to reconnect.");
      this.disconnect();
      return;
    }

    this.reconnectAttempts++;
    const delayMs = 500 * this.reconnectAttempts;
    if (this.ws) {
      const oldWs = this.ws;
      this.ws = null;
      try { oldWs.close(); } catch {}
    }

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.isActivated) {
        this.openWebSocket(true);
      }
    }, delayMs);
  }

  /**
   * Click-free stop: signals the AudioWorklet to smoothly ramp gain -> 0 over 2.6ms before clearing FIFO.
   */
  public stopAllAudio() {
    this.onPlaybackDrainCallback = null;
    this.externalStreamComplete = true;
    this.pendingWorkletPushes = [];

    if (this.streamPlayerNode) {
      this.streamPlayerNode.port.postMessage({ type: "clear" });
    }
    this.streamPlayerActive = false;
    this.playbackEndedAt = performance.now();

    const oldSources = this.activeSources;
    this.activeSources = [];
    this.nextStartTime = 0;
    oldSources.forEach((source) => {
      try { source.stop(); } catch {}
      try { source.disconnect(); } catch {}
    });
  }

  private recordLatency(
    t0: number,
    byteSize: number,
    sampleRate: number,
    source: LatencyInfo["source"],
    startTimestamp?: number
  ) {
    const processingMs = Math.round(performance.now() - t0);
    const totalLatencyMs = startTimestamp ? Math.round(performance.now() - startTimestamp) : Math.max(8, processingMs);

    this.packetCount++;
    this.latencyHistory.push(totalLatencyMs);
    if (this.latencyHistory.length > 20) this.latencyHistory.shift();

    // Throttle React telemetry updates to at most once every 450ms (unless first packet with startTimestamp)
    const now = performance.now();
    if (!startTimestamp && now - this.lastLatencyEmitAt < 450) return;
    this.lastLatencyEmitAt = now;

    const avgLatencyMs = Math.round(
      this.latencyHistory.reduce((a, b) => a + b, 0) / this.latencyHistory.length
    );

    this.onLatencyUpdate?.({
      latencyMs: totalLatencyMs,
      avgLatencyMs,
      packetCount: this.packetCount,
      sampleRate,
      sizeBytes: byteSize,
      source,
      timestamp: Date.now(),
    });
  }

  /**
   * Streams 24kHz PCM audio cleanly into the dedicated AudioWorklet continuous ring buffer.
   */
  public playAudioPCMChunk(
    base64Audio: string,
    sampleRate: number = 24000,
    startTimestamp?: number,
    sourceType: LatencyInfo["source"] = "live_ws",
    onFinished?: () => void
  ) {
    const t0 = performance.now();
    this.unlockOutputAudio();
    if (!this.outputAudioCtx || !this.outputGainNode) return;

    try {
      const uint8Array = base64ToUint8Array(base64Audio);
      const floats = pcm16ToFloats(uint8Array);
      if (floats.length === 0) return;
      this.lastAudioChunkAt = performance.now();

      // Primary path: Continuous AudioWorklet ring buffer (ZERO clicks, ZERO resampler resets!)
      if (this.streamPlayerReady && this.streamPlayerNode) {
        this.setState("speaking");
        if (onFinished) {
          this.externalStreamComplete = true;
          this.onPlaybackDrainCallback = onFinished;
        }
        this.streamPlayerNode.port.postMessage(
          {
            type: "push",
            samples: floats,
            sampleRate,
            playbackRate: this.voiceCutenessRate || 1.0,
          },
          [floats.buffer]
        );
        if (sourceType === "tts") {
          this.streamPlayerNode.port.postMessage({ type: "flush_now" });
        }
        this.recordLatency(t0, uint8Array.byteLength, sampleRate, sourceType, startTimestamp);
        return;
      }

      // If worklet is still compiling (~10ms on very first tap), queue into it!
      if (this.streamPlayerLoading) {
        this.setState("speaking");
        if (onFinished) {
          this.externalStreamComplete = true;
          this.onPlaybackDrainCallback = onFinished;
        }
        this.pendingWorkletPushes.push({ samples: floats, sampleRate });
        this.recordLatency(t0, uint8Array.byteLength, sampleRate, sourceType, startTimestamp);
        return;
      }

      // Legacy fallback ONLY for browsers without AudioWorklet
      this.setState("speaking");
      const buffer = this.outputAudioCtx.createBuffer(1, floats.length, sampleRate);
      buffer.getChannelData(0).set(floats);

      const source = this.outputAudioCtx.createBufferSource();
      source.buffer = buffer;
      const rate = this.voiceCutenessRate || 1.0;
      source.playbackRate.value = rate;
      source.connect(this.outputGainNode);

      const currentTime = this.outputAudioCtx.currentTime;
      if (this.nextStartTime < currentTime) {
        this.nextStartTime = currentTime + 0.12;
      }
      source.start(this.nextStartTime);
      this.nextStartTime += buffer.duration / rate;

      this.recordLatency(t0, uint8Array.byteLength, sampleRate, sourceType, startTimestamp);

      source.onended = () => {
        const index = this.activeSources.indexOf(source);
        if (index > -1) this.activeSources.splice(index, 1);
        if (this.activeSources.length === 0) {
          if (this.isActivated && this.currentState === "speaking") {
            this.setState("listening");
          } else if (!this.isActivated) {
            this.setState("disconnected");
          }
          onFinished?.();
          this.checkExternalDrain();
        }
      };

      this.activeSources.push(source);
    } catch (playbackError) {
      console.error("[Audio] PCM playback failed:", playbackError);
    }
  }

  /**
   * Decodes & plays MP3/WAV audio (ElevenLabs v3 / Fish Audio) through the soft-limited Web Audio chain.
   */
  public async playEncodedAudio(
    base64Audio: string,
    mimeType: string = "audio/mpeg",
    startTimestamp?: number,
    onFinished?: () => void
  ) {
    const t0 = performance.now();
    this.unlockOutputAudio();
    if (!this.outputAudioCtx || !this.outputGainNode) {
      onFinished?.();
      this.checkExternalDrain();
      return;
    }

    try {
      this.setState("speaking");
      const bytes = base64ToUint8Array(base64Audio);
      const arrayBuf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      const decoded = await this.outputAudioCtx.decodeAudioData(arrayBuf);

      const source = this.outputAudioCtx.createBufferSource();
      source.buffer = decoded;
      const rate = this.voiceCutenessRate || 1.0;
      source.playbackRate.value = rate;
      source.connect(this.outputGainNode);

      const now = this.outputAudioCtx.currentTime;
      const startAt = this.nextStartTime > now + 0.01 ? this.nextStartTime : now + 0.02;
      source.start(startAt);
      this.nextStartTime = startAt + decoded.duration / rate;

      this.recordLatency(t0, bytes.byteLength, decoded.sampleRate, "bold_tts", startTimestamp);

      source.onended = () => {
        const idx = this.activeSources.indexOf(source);
        if (idx > -1) this.activeSources.splice(idx, 1);
        if (this.activeSources.length === 0 && !this.streamPlayerActive) {
          this.setState(this.isActivated ? "listening" : "disconnected");
          onFinished?.();
          this.checkExternalDrain();
        }
      };
      this.activeSources.push(source);
    } catch (err) {
      console.warn("[Audio] Encoded audio decode fallback to HTMLAudioElement:", err);
      try {
        const audio = new Audio(`data:${mimeType};base64,${base64Audio}`);
        audio.onended = () => {
          this.setState(this.isActivated ? "listening" : "disconnected");
          onFinished?.();
          this.checkExternalDrain();
        };
        await audio.play();
      } catch {
        this.setState(this.isActivated ? "listening" : "disconnected");
        onFinished?.();
        this.checkExternalDrain();
      }
    }
  }

  public disconnect() {
    this.isActivated = false;
    this.serverReady = false;
    this.pendingTexts = [];
    this.reconnectAttempts = 0;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.stopAllAudio();
    this.setState("disconnected");

    if (this.ws) {
      try { this.ws.close(); } catch {}
      this.ws = null;
    }
    this.cleanupMicNodes();
    if (this.inputAudioCtx) {
      try { this.inputAudioCtx.close(); } catch {}
      this.inputAudioCtx = null;
    }

    this.inputAnalyser = null;
    this.hasMicPermission = false;
    this.isMicMuted = false;
    this.micError = null;
    this.onMicStatusChange?.(false, null);
  }
}

/**
 * Optional Hands-Free Auto-VAD Session when Admin explicitly chooses the Open-Weights Pipeline engine.
 */
export class HandsFreeBoldSession {
  private audioCtx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private muteSinkNode: GainNode | null = null;
  public inputAnalyser: AnalyserNode | null = null;

  private active = false;
  private paused = false;
  private muted = false;
  private resumeUnlockAt = 0;

  private noiseFloor = 0.01;
  private isSpeaking = false;
  private speechStartedAt = 0;
  private lastLoudAt = 0;

  private preRollChunks: Float32Array[] = [];
  private preRollSamples = 0;
  private readonly MAX_PREROLL_SAMPLES = 6400;
  private utteranceChunks: Float32Array[] = [];
  private utteranceSamples = 0;

  private readonly SILENCE_END_MS = 1150;
  private readonly MIN_SPEECH_MS = 450;
  private readonly MAX_UTTERANCE_MS = 18000;
  private consecutiveLoudFrames = 0;

  private onSpeechStateChange: (speaking: boolean) => void;
  private onUtterance: (wavBlob: Blob, mimeType: string) => void;

  constructor(handlers: {
    onSpeechStateChange: (speaking: boolean) => void;
    onUtterance: (wavBlob: Blob, mimeType: string) => void;
  }) {
    this.onSpeechStateChange = handlers.onSpeechStateChange;
    this.onUtterance = handlers.onUtterance;
  }

  public isActive(): boolean {
    return this.active;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.muted) this.resetCaptureBuffer();
    return this.muted;
  }

  public setPaused(pause: boolean) {
    this.paused = pause;
    if (pause) {
      this.resetCaptureBuffer();
      this.consecutiveLoudFrames = 0;
    } else {
      // 750ms post-playback cooldown prevents laptop speaker echo/reverb from re-triggering the mic!
      this.resumeUnlockAt = performance.now() + 750;
      this.preRollChunks = [];
      this.preRollSamples = 0;
      this.consecutiveLoudFrames = 0;
    }
  }

  private resetCaptureBuffer() {
    if (this.isSpeaking) {
      this.isSpeaking = false;
      this.onSpeechStateChange(false);
    }
    this.utteranceChunks = [];
    this.utteranceSamples = 0;
  }

  public async start(): Promise<void> {
    if (this.active) return;
    if (!navigator?.mediaDevices?.getUserMedia) {
      throw new Error("Microphone not supported in this browser.");
    }

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (err: any) {
      if (err?.name === "NotAllowedError" || err?.name === "PermissionDeniedError") {
        throw new Error("Microphone blocked — allow mic access in Chrome/Safari.");
      }
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    }

    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    this.audioCtx = new AudioContextClass();
    if (this.audioCtx.state === "suspended") {
      await this.audioCtx.resume().catch(() => {});
    }

    this.inputAnalyser = this.audioCtx.createAnalyser();
    this.inputAnalyser.fftSize = 256;

    this.sourceNode = this.audioCtx.createMediaStreamSource(this.stream);
    this.sourceNode.connect(this.inputAnalyser);

    const sampleRate = this.audioCtx.sampleRate;
    this.processorNode = this.audioCtx.createScriptProcessor(4096, 1, 1);
    this.muteSinkNode = this.audioCtx.createGain();
    this.muteSinkNode.gain.value = 0;

    this.sourceNode.connect(this.processorNode);
    this.processorNode.connect(this.muteSinkNode);
    this.muteSinkNode.connect(this.audioCtx.destination);

    this.active = true;
    this.paused = false;
    this.muted = false;
    this.noiseFloor = 0.01;
    this.resumeUnlockAt = performance.now() + 200;

    this.processorNode.onaudioprocess = (e) => {
      if (!this.active || this.paused || this.muted) return;
      const now = performance.now();
      if (now < this.resumeUnlockAt) return;

      const raw = e.inputBuffer.getChannelData(0);
      const pcm16k = downsampleTo16k(raw, sampleRate);

      let sumSq = 0;
      for (let i = 0; i < pcm16k.length; i++) sumSq += pcm16k[i] * pcm16k[i];
      const rms = Math.sqrt(sumSq / Math.max(1, pcm16k.length));

      if (!this.isSpeaking) {
        this.noiseFloor = this.noiseFloor * 0.94 + Math.min(rms, 0.035) * 0.06;
      }

      const startThreshold = Math.max(0.036, this.noiseFloor * 3.1);
      const keepThreshold = Math.max(0.022, this.noiseFloor * 2.1);

      if (!this.isSpeaking) {
        const copy = new Float32Array(pcm16k);
        this.preRollChunks.push(copy);
        this.preRollSamples += copy.length;
        while (this.preRollSamples > this.MAX_PREROLL_SAMPLES && this.preRollChunks.length > 1) {
          const dropped = this.preRollChunks.shift();
          if (dropped) this.preRollSamples -= dropped.length;
        }

        if (rms >= startThreshold) {
          this.consecutiveLoudFrames++;
          // Require 2 consecutive loud frames (~170ms) so single clicks, pops, or fan spikes never trigger a fake turn
          if (this.consecutiveLoudFrames >= 2) {
            this.isSpeaking = true;
            this.speechStartedAt = now;
            this.lastLoudAt = now;
            this.utteranceChunks = [...this.preRollChunks];
            this.utteranceSamples = this.preRollSamples;
            this.preRollChunks = [];
            this.preRollSamples = 0;
            this.consecutiveLoudFrames = 0;
            this.onSpeechStateChange(true);
          }
        } else {
          this.consecutiveLoudFrames = 0;
        }
      } else {
        const copy = new Float32Array(pcm16k);
        this.utteranceChunks.push(copy);
        this.utteranceSamples += copy.length;

        if (rms >= keepThreshold) this.lastLoudAt = now;

        const silenceDuration = now - this.lastLoudAt;
        const speechDuration = now - this.speechStartedAt;

        if (silenceDuration >= this.SILENCE_END_MS || speechDuration >= this.MAX_UTTERANCE_MS) {
          const chunksToSend = this.utteranceChunks;
          const hadEnoughSpeech = speechDuration >= this.MIN_SPEECH_MS && this.utteranceSamples > 4800;
          this.resetCaptureBuffer();

          if (hadEnoughSpeech) {
            this.paused = true;
            const wavBlob = encodeWav16k(chunksToSend);
            this.onUtterance(wavBlob, "audio/wav");
          }
        }
      }
    };
  }

  public stop() {
    this.active = false;
    this.paused = false;
    this.resetCaptureBuffer();
    this.preRollChunks = [];
    this.preRollSamples = 0;

    if (this.processorNode) {
      try { this.processorNode.disconnect(); } catch {}
      this.processorNode = null;
    }
    if (this.sourceNode) {
      try { this.sourceNode.disconnect(); } catch {}
      this.sourceNode = null;
    }
    if (this.muteSinkNode) {
      try { this.muteSinkNode.disconnect(); } catch {}
      this.muteSinkNode = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => {
        try { t.stop(); } catch {}
      });
      this.stream = null;
    }
    if (this.audioCtx) {
      try { this.audioCtx.close(); } catch {}
      this.audioCtx = null;
    }
    this.inputAnalyser = null;
  }
}

export async function requestGeminiTTS(text: string, voice: string = "Aoede"): Promise<{ audio: string; sampleRate: number }> {
  const response = await fetch("/api/tts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, voice }),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({ error: "TTS generation failed" }));
    throw new Error(errorData.error || `TTS request failed with status ${response.status}`);
  }
  return response.json();
}
