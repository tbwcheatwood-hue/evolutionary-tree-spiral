import { BIG_FIVE_EXTINCTIONS } from "../data/species";
import { appState } from "../state";

export class TimeScrubberController {
  private slider = document.getElementById("timeScrubber") as HTMLInputElement;
  private readout = document.getElementById("timeReadout")!;
  private playBtn = document.getElementById("timePlayBtn")!;
  private markersEl = document.getElementById("extinctionMarkers")!;

  private playing = false;
  private rafId: number | null = null;
  private lastTick = 0;

  constructor(private onTimeChange: (mya: number) => void) {
    this.renderExtinctionMarkers();
    this.bindEvents();
    this.syncReadout();
  }

  public setMya(mya: number): void {
    const clamped = Math.max(0, Math.min(3800, Math.round(mya)));
    appState.timeMya = clamped;
    this.slider.value = String(3800 - clamped);
    this.syncReadout();
    this.onTimeChange(clamped);
  }

  public renderExtinctionMarkers(): void {
    this.markersEl.innerHTML = "";
    for (const ev of BIG_FIVE_EXTINCTIONS) {
      const btn = document.createElement("button");
      btn.className = "ext-chip";
      const cancelled = appState.sandbox.cancelledExtinctionIds.has(ev.id);
      if (cancelled) btn.classList.add("cancelled");
      btn.style.borderColor = ev.color;
      btn.title = `${ev.name} (${ev.mya} MYA): ${ev.summary}`;
      btn.textContent = `${ev.name.split(" ")[0]} ${ev.mya}M`;
      btn.onclick = () => this.setMya(ev.mya);
      this.markersEl.appendChild(btn);
    }
  }

  private syncReadout(): void {
    this.readout.textContent =
      appState.timeMya === 0
        ? "Present (0 MYA)"
        : `${appState.timeMya.toLocaleString()} MYA`;
  }

  private bindEvents(): void {
    this.slider.addEventListener("input", () => {
      const sliderVal = Number(this.slider.value);
      const mya = Math.max(0, 3800 - sliderVal);
      appState.timeMya = mya;
      this.syncReadout();
      this.onTimeChange(mya);
    });

    this.playBtn.addEventListener("click", () => {
      if (this.playing) {
        this.stopPlayback();
      } else {
        this.startPlayback();
      }
    });
  }

  private startPlayback(): void {
    this.playing = true;
    this.playBtn.textContent = "❚❚";
    if (appState.timeMya <= 0) {
      this.setMya(3800);
    }
    this.lastTick = performance.now();
    const step = (now: number) => {
      if (!this.playing) return;
      const dt = (now - this.lastTick) / 1000;
      this.lastTick = now;
      const next = Math.max(0, appState.timeMya - dt * 260);
      this.setMya(next);
      if (next <= 0) {
        this.stopPlayback();
        return;
      }
      this.rafId = requestAnimationFrame(step);
    };
    this.rafId = requestAnimationFrame(step);
  }

  private stopPlayback(): void {
    this.playing = false;
    this.playBtn.textContent = "▶";
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }
}
