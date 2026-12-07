import {
  detectFfmpeg,
  saveVideoRecording,
  ttsSynthesizeWavBase64,
} from "../services/tauriApi";
import type { AppConfig } from "../types";
import { showToast } from "../ui/toast";

function uint8ToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes.buffer;
}

export class VideoRecorderController {
  private getSourceCanvases: () => HTMLCanvasElement[];
  private getConfig: () => AppConfig;
  private onStateChange?: (recording: boolean, elapsedSec: number) => void;

  private compositeCanvas: HTMLCanvasElement;
  private compositeCtx: CanvasRenderingContext2D;
  private recorder: MediaRecorder | null = null;
  private chunks: BlobPart[] = [];
  private audioCtx: AudioContext | null = null;
  private audioDest: MediaStreamAudioDestinationNode | null = null;
  private pumpRafId: number | null = null;
  private timerId: number | null = null;
  private startMs = 0;
  private recording = false;

  private captionTitle = "";
  private captionBody = "";
  private hasFfmpeg = false;

  constructor(opts: {
    getSourceCanvases: () => HTMLCanvasElement[];
    getConfig: () => AppConfig;
    onStateChange?: (recording: boolean, elapsedSec: number) => void;
  }) {
    this.getSourceCanvases = opts.getSourceCanvases;
    this.getConfig = opts.getConfig;
    this.onStateChange = opts.onStateChange;

    this.compositeCanvas = document.createElement("canvas");
    this.compositeCanvas.width = 1920;
    this.compositeCanvas.height = 1080;
    const ctx = this.compositeCanvas.getContext("2d");
    if (!ctx) throw new Error("Failed to acquire video composite 2D canvas");
    this.compositeCtx = ctx;

    void detectFfmpeg().then((ok) => {
      this.hasFfmpeg = ok;
    });
  }

  public isRecording(): boolean {
    return this.recording;
  }

  public setCaption(title: string, body: string): void {
    this.captionTitle = title;
    this.captionBody = body;
  }

  public clearCaption(): void {
    this.captionTitle = "";
    this.captionBody = "";
  }

  public async pushTtsNarration(text: string): Promise<void> {
    if (!this.recording || !this.audioCtx || !this.audioDest) return;
    const cfg = this.getConfig();
    if (!cfg.tts.enabled || !text.trim()) return;
    try {
      const b64 = await ttsSynthesizeWavBase64({
        baseUrl: cfg.tts.base_url,
        voice: cfg.tts.voice,
        speed: cfg.tts.speed,
        text,
      });
      const buf = base64ToArrayBuffer(b64);
      const audioBuf = await this.audioCtx.decodeAudioData(buf);
      const src = this.audioCtx.createBufferSource();
      src.buffer = audioBuf;
      src.connect(this.audioDest);
      src.connect(this.audioCtx.destination);
      src.start();
    } catch {
      // Fail gracefully if TTS server offline
    }
  }

  public async start(): Promise<void> {
    if (this.recording) return;

    const srcList = this.getSourceCanvases();
    const first = srcList[0];
    const targetW = Math.min(1920, Math.max(1280, first?.width || 1280));
    const targetH = Math.min(1080, Math.max(720, first?.height || 720));
    this.compositeCanvas.width = targetW;
    this.compositeCanvas.height = targetH;

    const stream = this.compositeCanvas.captureStream(60);

    try {
      this.audioCtx = new AudioContext();
      this.audioDest = this.audioCtx.createMediaStreamDestination();
      const tracks = this.audioDest?.stream.getAudioTracks() ?? [];
      if (tracks.length > 0) {
        stream.addTrack(tracks[0]);
      }
    } catch {
      this.audioCtx = null;
      this.audioDest = null;
    }

    const mimeCandidates = [
      "video/webm;codecs=vp9,opus",
      "video/webm;codecs=vp8,opus",
      "video/webm;codecs=vp9",
      "video/webm;codecs=vp8",
      "video/webm",
    ];
    const mimeType =
      mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || "";

    this.chunks = [];
    this.recorder = mimeType
      ? new MediaRecorder(stream, {
          mimeType,
          videoBitsPerSecond: 6_500_000,
        })
      : new MediaRecorder(stream);

    this.recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        this.chunks.push(ev.data);
      }
    };

    this.recording = true;
    this.startMs = performance.now();
    this.recorder.start(250);
    this.onStateChange?.(true, 0);

    const pump = () => {
      if (!this.recording) return;
      this.drawCompositeFrame();
      this.pumpRafId = requestAnimationFrame(pump);
    };
    this.pumpRafId = requestAnimationFrame(pump);

    this.timerId = window.setInterval(() => {
      if (!this.recording) return;
      const elapsed = Math.floor((performance.now() - this.startMs) / 1000);
      this.onStateChange?.(true, elapsed);
    }, 500);

    showToast("Recording 60 FPS video...", "info");
  }

  private drawCompositeFrame(): void {
    const ctx = this.compositeCtx;
    const w = this.compositeCanvas.width;
    const h = this.compositeCanvas.height;

    ctx.fillStyle = "#06080f";
    ctx.fillRect(0, 0, w, h);

    for (const c of this.getSourceCanvases()) {
      if (c && c.width > 0 && c.height > 0) {
        ctx.drawImage(c, 0, 0, w, h);
      }
    }

    // Subtle watermark badge
    ctx.save();
    ctx.font = "600 13px ui-monospace, monospace";
    ctx.fillStyle = "rgba(241, 245, 249, 0.55)";
    ctx.textAlign = "right";
    ctx.fillText("EVOLUTIONARY TREE OF LIFE · 4K/60 EXPLORER", w - 24, 28);

    // Lower-third tour caption banner if active
    if (this.captionTitle || this.captionBody) {
      const boxH = 86;
      const y0 = h - boxH - 22;
      ctx.fillStyle = "rgba(8, 11, 20, 0.84)";
      ctx.strokeStyle = "rgba(167, 139, 250, 0.45)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(28, y0, w - 56, boxH, 10);
      ctx.fill();
      ctx.stroke();

      ctx.textAlign = "left";
      ctx.font = "700 18px Inter, sans-serif";
      ctx.fillStyle = "#c4b5fd";
      ctx.fillText(this.captionTitle, 46, y0 + 28);

      ctx.font = "400 14px Inter, sans-serif";
      ctx.fillStyle = "#f1f5f9";
      const truncated =
        this.captionBody.length > 135
          ? `${this.captionBody.slice(0, 132)}...`
          : this.captionBody;
      ctx.fillText(truncated, 46, y0 + 56);
    }

    ctx.restore();
  }

  public async stopAndSave(convertMp4 = true): Promise<string | null> {
    if (!this.recording || !this.recorder) return null;
    this.recording = false;

    if (this.pumpRafId !== null) {
      cancelAnimationFrame(this.pumpRafId);
      this.pumpRafId = null;
    }
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    this.onStateChange?.(false, 0);

    const rec = this.recorder;
    const blob = await new Promise<Blob>((resolve) => {
      rec.onstop = () => {
        resolve(new Blob(this.chunks, { type: "video/webm" }));
      };
      rec.stop();
    });

    if (this.audioCtx) {
      void this.audioCtx.close();
      this.audioCtx = null;
      this.audioDest = null;
    }

    const buf = await blob.arrayBuffer();
    const b64 = uint8ToBase64(new Uint8Array(buf));
    const useMp4 = convertMp4 && this.hasFfmpeg;
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const fname = `evolutionary-tree-${stamp}.${useMp4 ? "mp4" : "webm"}`;
    const saved = await saveVideoRecording(fname, b64, useMp4);
    if (saved) {
      showToast(`Saved video recording to ${saved}`, "success");
    }
    return saved;
  }
}
