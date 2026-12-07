import { getPaleoSnapshot } from "../data/paleoContinents";
import { getFossilOccurrences, getInaturalistMedia } from "../services/tauriApi";
import { appState } from "../state";
import type { FossilOccurrence } from "../types";

export class PaleoMapDrawer {
  private drawer = document.getElementById("paleoDrawer")!;
  private closeBtn = document.getElementById("paleoCloseBtn")!;
  private canvas = document.getElementById("paleoCanvas") as HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private epochLabel = document.getElementById("paleoEpochLabel")!;
  private countLabel = document.getElementById("paleoCountLabel")!;
  private tooltip = document.getElementById("paleoTooltip")!;

  private occurrences: FossilOccurrence[] = [];
  private activeTaxon = "LUCA";
  private lastLoadedTaxon = "";
  private plottedPts: { sx: number; sy: number; occ: FossilOccurrence }[] = [];
  private inatTaxonId: number | null = null;
  private inatObsCount: number | null = null;
  private inatTileImages = new Map<string, HTMLImageElement>();

  constructor(private onClose: () => void) {
    const context = this.canvas.getContext("2d");
    if (!context) throw new Error("Unable to acquire PaleoMap 2D context");
    this.ctx = context;
    this.bindEvents();
  }

  public setVisible(visible: boolean): void {
    this.drawer.classList.toggle("hidden", !visible);
    if (visible) {
      this.render();
    }
  }

  public async loadForTaxon(taxonName: string): Promise<void> {
    this.activeTaxon = taxonName;
    if (taxonName === this.lastLoadedTaxon) {
      this.render();
      return;
    }
    this.lastLoadedTaxon = taxonName;
    this.inatTaxonId = null;
    this.inatObsCount = null;
    this.countLabel.textContent = `Loading PBDB fossils & sightings for ${taxonName}...`;
    try {
      const [res, inat] = await Promise.all([
        getFossilOccurrences(taxonName),
        appState.fieldMediaMap.get(taxonName.toLowerCase())
          ? Promise.resolve(appState.fieldMediaMap.get(taxonName.toLowerCase())!)
          : getInaturalistMedia(taxonName).catch(() => null),
      ]);
      if (inat) {
        appState.fieldMediaMap.set(taxonName.toLowerCase(), inat);
        this.inatTaxonId = inat.inat_taxon_id;
        this.inatObsCount = inat.observation_count;
        if (this.inatTaxonId) {
          this.prefetchInatHeatmapTiles(this.inatTaxonId);
        }
      }
      this.occurrences = res.occurrences;
      const modeTag = res.offline_fallback
        ? "local fallback"
        : res.cached
          ? "cached"
          : "PBDB live";
      const inatTag =
        this.inatObsCount && this.inatObsCount > 0
          ? ` · ${this.inatObsCount.toLocaleString()} iNat sightings`
          : "";
      this.countLabel.textContent = `${this.occurrences.length} fossils (${modeTag})${inatTag}`;
    } catch {
      this.occurrences = [];
      this.countLabel.textContent = "0 occurrences";
    }
    this.render();
  }

  private prefetchInatHeatmapTiles(taxonId: number): void {
    for (let tx = 0; tx < 2; tx++) {
      for (let ty = 0; ty < 2; ty++) {
        const key = `${taxonId}:${tx}:${ty}`;
        if (this.inatTileImages.has(key)) continue;
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () => {
          this.inatTileImages.set(key, img);
          if (appState.timeMya === 0) this.render();
        };
        img.onerror = () => {
          // Offline or blocked; skip gracefully
        };
        img.src = `https://api.inaturalist.org/v1/colored_heatmap/1/${tx}/${ty}.png?taxon_id=${taxonId}`;
      }
    }
  }

  public render(): void {
    if (this.drawer.classList.contains("hidden")) return;

    const snap = getPaleoSnapshot(appState.timeMya);
    this.epochLabel.textContent = `${snap.label} · ${this.activeTaxon}`;

    const w = this.canvas.width;
    const h = this.canvas.height;
    const ctx = this.ctx;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#070b14";
    ctx.fillRect(0, 0, w, h);

    // Equirectangular projection helper
    const proj = (lng: number, lat: number): [number, number] => [
      ((lng + 180) / 360) * w,
      ((90 - lat) / 180) * h,
    ];

    // Graticule grid
    ctx.strokeStyle = "rgba(167, 139, 250, 0.12)";
    ctx.lineWidth = 1;
    for (let lat = -60; lat <= 60; lat += 30) {
      const [, y] = proj(0, lat);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    for (let lng = -120; lng <= 120; lng += 60) {
      const [x] = proj(lng, 0);
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }

    // Continents
    for (const poly of snap.continents) {
      if (poly.coords.length < 3) continue;
      ctx.beginPath();
      poly.coords.forEach(([lng, lat], i) => {
        const [px, py] = proj(lng, lat);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.fillStyle = "rgba(132, 204, 22, 0.16)";
      ctx.fill();
      ctx.strokeStyle = "rgba(132, 204, 22, 0.48)";
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    // Live iNaturalist Sightings heatmap tiles at Present (timeMya === 0)
    if (appState.timeMya === 0 && this.inatTaxonId) {
      ctx.save();
      ctx.globalAlpha = 0.72;
      // Draw zoom=1 2x2 heatmap tiles aligned over WebMercator lat span (+/-85 deg)
      const tileW = w * 0.5;
      const tileH = h * 0.5;
      for (let tx = 0; tx < 2; tx++) {
        for (let ty = 0; ty < 2; ty++) {
          const img = this.inatTileImages.get(`${this.inatTaxonId}:${tx}:${ty}`);
          if (img && img.complete && img.naturalWidth > 0) {
            ctx.drawImage(img, tx * tileW, ty * tileH, tileW, tileH);
          }
        }
      }
      ctx.restore();
    }

    // Fossil occurrences (use paleoloc when scrubbing > 5 MYA, else modern coords)
    const usePaleo = appState.timeMya > 5;
    this.plottedPts = [];
    for (const occ of this.occurrences) {
      const lat = usePaleo ? occ.paleolat ?? occ.lat : occ.lat ?? occ.paleolat;
      const lng = usePaleo ? occ.paleolng ?? occ.lng : occ.lng ?? occ.paleolng;
      if (lat === null || lng === null || !Number.isFinite(lat) || !Number.isFinite(lng)) {
        continue;
      }
      const [sx, sy] = proj(lng, lat);
      this.plottedPts.push({ sx, sy, occ });

      ctx.beginPath();
      ctx.arc(sx, sy, 4, 0, Math.PI * 2);
      ctx.fillStyle = "#f59e0b";
      ctx.fill();
      ctx.strokeStyle = "#080a0f";
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  private bindEvents(): void {
    this.closeBtn.addEventListener("click", () => this.onClose());

    this.canvas.addEventListener("mousemove", (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const mx = ((e.clientX - rect.left) / rect.width) * this.canvas.width;
      const my = ((e.clientY - rect.top) / rect.height) * this.canvas.height;

      let best: { sx: number; sy: number; occ: FossilOccurrence } | null = null;
      let bestDist = 12;
      for (const pt of this.plottedPts) {
        const d = Math.hypot(pt.sx - mx, pt.sy - my);
        if (d < bestDist) {
          bestDist = d;
          best = pt;
        }
      }

      if (!best) {
        this.tooltip.classList.add("hidden");
        return;
      }

      const o = best.occ;
      const ageStr = o.mya !== null ? `${o.mya} MYA` : "Unknown age";
      const formStr = o.formation || o.interval || "Fossil Horizon";
      const locStr = o.locality || "Recorded Locality";
      this.tooltip.textContent = `${formStr} · ${ageStr} · ${locStr}`;
      this.tooltip.classList.remove("hidden");
    });

    this.canvas.addEventListener("mouseleave", () => {
      this.tooltip.classList.add("hidden");
    });
  }
}
