import { DEEP_TIME_TOURS } from "../data/species";
import { findNodeByName } from "../engine/tree";
import { ttsSpeak, ttsStop } from "../services/tauriApi";
import type { AppConfig, TaxonNode, TourDefinition } from "../types";
import { showToast } from "./toast";

export class ToursController {
  private card = document.getElementById("tourCard")!;
  private titleEl = document.getElementById("tourTitle")!;
  private stopTitleEl = document.getElementById("tourStopTitle")!;
  private narrationEl = document.getElementById("tourNarration")!;
  private progressEl = document.getElementById("tourProgress")!;
  private prevBtn = document.getElementById("tourPrevBtn")!;
  private nextBtn = document.getElementById("tourNextBtn")!;
  private muteBtn = document.getElementById("tourMuteBtn")!;
  private closeBtn = document.getElementById("tourCloseBtn")!;

  private activeTour: TourDefinition | null = null;
  private stopIndex = 0;
  private muted = false;

  constructor(
    private getAllNodes: () => TaxonNode[],
    private getConfig: () => AppConfig,
    private onFlyTo: (node: TaxonNode, mya: number) => void,
    private onTourStop?: (title: string, narration: string, isRecordingAudio: boolean) => void,
    private onTourEnd?: () => void
  ) {
    this.bindEvents();
  }

  public startTour(tourId: string): void {
    const found =
      DEEP_TIME_TOURS.find(
        (t) =>
          t.id === tourId ||
          t.title.toLowerCase().includes(tourId.toLowerCase())
      ) ?? DEEP_TIME_TOURS[0];
    this.activeTour = found;
    this.stopIndex = 0;
    this.card.classList.remove("hidden");
    this.renderStop();
  }

  public closeTour(): void {
    this.activeTour = null;
    this.card.classList.add("hidden");
    this.onTourEnd?.();
    void ttsStop();
  }

  private renderStop(): void {
    if (!this.activeTour) return;
    const stop = this.activeTour.stops[this.stopIndex];
    if (!stop) return;

    void ttsStop();

    this.titleEl.textContent = this.activeTour.title;
    this.stopTitleEl.textContent = `${stop.title} (~${stop.mya} MYA)`;
    this.narrationEl.textContent = stop.narration;
    this.progressEl.textContent = `Stop ${this.stopIndex + 1} / ${this.activeTour.stops.length}`;

    const targetNode = findNodeByName(this.getAllNodes(), stop.taxon);
    if (targetNode) {
      this.onFlyTo(targetNode, stop.mya);
    }

    this.onTourStop?.(
      `${this.activeTour.title} · ${stop.title} (~${stop.mya} MYA)`,
      stop.narration,
      !this.muted
    );

    const cfg = this.getConfig();
    if (cfg.tts.enabled && !this.muted) {
      void ttsSpeak({
        baseUrl: cfg.tts.base_url,
        voice: cfg.tts.voice,
        speed: cfg.tts.speed,
        text: `${stop.title}. ${stop.narration}`,
      }).catch((err) => {
        showToast(`TTS narration unavailable: ${String(err)}`, "info");
      });
    }
  }

  private bindEvents(): void {
    this.prevBtn.addEventListener("click", () => {
      if (!this.activeTour) return;
      this.stopIndex =
        (this.stopIndex - 1 + this.activeTour.stops.length) %
        this.activeTour.stops.length;
      this.renderStop();
    });

    this.nextBtn.addEventListener("click", () => {
      if (!this.activeTour) return;
      this.stopIndex = (this.stopIndex + 1) % this.activeTour.stops.length;
      this.renderStop();
    });

    this.muteBtn.addEventListener("click", () => {
      this.muted = !this.muted;
      this.muteBtn.textContent = this.muted ? "Unmute TTS" : "Mute TTS";
      if (this.muted) {
        void ttsStop();
      }
    });

    this.closeBtn.addEventListener("click", () => this.closeTour());
  }
}
