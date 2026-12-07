import {
  BASELINE_IUCN,
  BIG_FIVE_EXTINCTIONS,
  IUCN_COLORS,
  SYNAPOMORPHY_TRAITS,
} from "../data/species";
import { RETICULATE_EVENTS, RETICULATE_STYLE } from "../data/reticulateEvents";
import { appState } from "../state";
import type {
  CameraState,
  IucnCode,
  LayoutMode,
  LayoutNodeSnapshot,
  ReticulateEvent,
  TaxonNode,
} from "../types";
import {
  applySnapshots,
  captureSnapshots,
  computeLayout,
  interpolateLayout,
} from "./layouts";
import { Quadtree } from "./quadtree";
import { isNodePruned } from "./sandbox";
import {
  hexToRgbNorm,
  WebGL2Scene,
  type GlLineSegment,
  type GlNodeInstance,
} from "./webglRenderer";

export const MIN_ZOOM = 0.45;
export const MAX_ZOOM = 10_000_000;
const MORPH_DURATION_MS = 450;

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function formatZoom(z: number): string {
  if (z >= 1_000_000) return `${(z / 1_000_000).toFixed(2)}M×`;
  if (z >= 1000) return `${Math.round(z).toLocaleString()}×`;
  if (z >= 10) return `${z.toFixed(0)}×`;
  return `${z.toFixed(1)}×`;
}

export class SpiralRenderer {
  private glCanvas: HTMLCanvasElement;
  private overlayCanvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private glScene: WebGL2Scene | null;
  private zoomReadout: HTMLElement;
  private onSelectNode: (node: TaxonNode) => void;

  private root: TaxonNode;
  private allNodes: TaxonNode[] = [];
  private quadtree: Quadtree<TaxonNode>;
  private selectedNode: TaxonNode;
  private hoveredNode: TaxonNode | null = null;
  private compareTargetNode: TaxonNode | null = null;
  private mrcaHighlightNode: TaxonNode | null = null;

  private width = window.innerWidth;
  private height = window.innerHeight;
  private dpr = Math.min(window.devicePixelRatio || 1, 2);

  private cam: CameraState = {
    x: 0,
    y: 0,
    zoom: 1.0,
    tx: 0,
    ty: 0,
    tzoom: 1.0,
  };

  // Layout morphing state
  private morphFrom: Map<string, LayoutNodeSnapshot> | null = null;
  private morphTo: Map<string, LayoutNodeSnapshot> | null = null;
  private morphStartMs = 0;

  // Rasterized PhyloPic silhouette image cache
  private svgImageCache = new Map<string, HTMLImageElement | "pending">();
  private traitMap = new Map<string, string>();

  private isDragging = false;
  private dragMoved = false;
  private lastMouseX = 0;
  private lastMouseY = 0;
  private activeTouches = new Map<number, { x: number; y: number }>();
  private prevPinchDist: number | null = null;
  private rafId: number | null = null;

  private onViewportChange?: (cam: CameraState, immediate: boolean) => void;
  private onHoverBud?: (
    node: TaxonNode | null,
    screenX: number,
    screenY: number
  ) => void;
  private onSelectReticulate?: (ev: ReticulateEvent) => void;
  private reticulateHits: {
    ev: ReticulateEvent;
    x0: number;
    y0: number;
    cpx: number;
    cpy: number;
    x1: number;
    y1: number;
    mx: number;
    my: number;
  }[] = [];
  private paused = false;
  private lastStreamCam = { x: NaN, y: NaN, zoom: NaN };
  private cameraSettledNotified = true;
  private isLodMode = false;

  constructor(
    glCanvas: HTMLCanvasElement,
    overlayCanvas: HTMLCanvasElement,
    zoomReadout: HTMLElement,
    root: TaxonNode,
    allNodes: TaxonNode[],
    onSelectNode: (node: TaxonNode) => void
  ) {
    const context = overlayCanvas.getContext("2d");
    if (!context) {
      throw new Error("Unable to acquire 2D overlay canvas context");
    }
    this.glCanvas = glCanvas;
    this.overlayCanvas = overlayCanvas;
    this.ctx = context;
    this.glScene = WebGL2Scene.create(glCanvas);
    this.zoomReadout = zoomReadout;
    this.root = root;
    this.allNodes = allNodes;
    this.selectedNode = root;
    this.onSelectNode = onSelectNode;

    for (const tr of SYNAPOMORPHY_TRAITS) {
      this.traitMap.set(tr.taxon.toLowerCase(), tr.trait);
    }

    this.quadtree = Quadtree.build(this.allNodes, (n) => ({
      x: n.x,
      y: n.y,
      radius: n.radius,
    }));

    this.resize();
    this.bindEvents();
  }

  public start(): void {
    this.fitToNode(this.root);
    this.animate();
  }

  public destroy(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener("resize", this.handleResize);
    window.removeEventListener("mousemove", this.handleMouseMove);
    window.removeEventListener("mouseup", this.handleMouseUp);
    this.glScene?.dispose();
    this.glScene = null;
    this.clearSvgCache();
  }

  public evictTaxonResources(taxonName: string): void {
    const img = this.svgImageCache.get(taxonName);
    if (img && img !== "pending") {
      img.src = "";
    }
    this.svgImageCache.delete(taxonName);
  }

  public clearSvgCache(): void {
    for (const img of this.svgImageCache.values()) {
      if (img !== "pending") {
        img.src = "";
      }
    }
    this.svgImageCache.clear();
  }

  public getRoot(): TaxonNode {
    return this.root;
  }

  public getSelectedNode(): TaxonNode {
    return this.selectedNode;
  }

  public getCamera(): CameraState {
    return { ...this.cam };
  }

  public setCameraDirect(x: number, y: number, zoom: number): void {
    this.cam.x = x;
    this.cam.y = y;
    this.cam.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
    this.cam.tx = this.cam.x;
    this.cam.ty = this.cam.y;
    this.cam.tzoom = this.cam.zoom;
  }

  public getOverlayCanvas(): HTMLCanvasElement {
    return this.overlayCanvas;
  }

  public getGlCanvas(): HTMLCanvasElement {
    return this.glCanvas;
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
  }

  public setReticulateHandler(cb: (ev: ReticulateEvent) => void): void {
    this.onSelectReticulate = cb;
  }

  public getCompositePngBlob(): Promise<Blob | null> {
    const out = document.createElement("canvas");
    out.width = this.overlayCanvas.width;
    out.height = this.overlayCanvas.height;
    const octx = out.getContext("2d");
    if (!octx) return Promise.resolve(null);
    if (this.glScene) {
      octx.drawImage(this.glCanvas, 0, 0);
    } else {
      octx.fillStyle = "#080a0f";
      octx.fillRect(0, 0, out.width, out.height);
    }
    octx.drawImage(this.overlayCanvas, 0, 0);
    return new Promise((resolve) => out.toBlob(resolve, "image/png"));
  }

  public setLodCallbacks(opts: {
    onViewportChange?: (cam: CameraState, immediate: boolean) => void;
    onHoverBud?: (
      node: TaxonNode | null,
      screenX: number,
      screenY: number
    ) => void;
    lodMode?: boolean;
  }): void {
    this.onViewportChange = opts.onViewportChange;
    this.onHoverBud = opts.onHoverBud;
    if (opts.lodMode !== undefined) {
      this.isLodMode = opts.lodMode;
    }
  }

  public setLodBatch(newRoot: TaxonNode, newAllNodes: TaxonNode[]): void {
    this.root = newRoot;
    this.allNodes = newAllNodes;
    const prevTid = this.selectedNode?.taxonId;
    const prevKey = this.selectedNode?.pathKey;
    const match =
      (prevTid !== undefined
        ? newAllNodes.find((n) => n.taxonId === prevTid)
        : undefined) ??
      (prevKey ? newAllNodes.find((n) => n.pathKey === prevKey) : undefined) ??
      newRoot;
    this.selectedNode = match;
    this.hoveredNode = null;
    this.rebuildQuadtree();
  }

  public flyToWorldCoords(
    x: number,
    y: number,
    radius: number,
    targetNode?: TaxonNode
  ): void {
    if (targetNode) {
      this.selectedNode = targetNode;
    }
    this.cam.tx = x;
    this.cam.ty = y;
    const minDim = Math.min(this.width, this.height);
    const desiredScreenR = minDim * 0.3;
    this.cam.tzoom = Math.max(
      MIN_ZOOM,
      Math.min(MAX_ZOOM, desiredScreenR / Math.max(1e-5, radius))
    );
    this.cameraSettledNotified = false;
    this.onViewportChange?.(this.cam, true);
    if (targetNode) {
      this.onSelectNode(targetNode);
    }
  }

  public setTree(
    newRoot: TaxonNode,
    newAllNodes: TaxonNode[],
    selectedNode: TaxonNode
  ): void {
    this.root = newRoot;
    this.allNodes = newAllNodes;
    this.selectedNode = selectedNode;
    this.hoveredNode = null;
    this.compareTargetNode = null;
    this.mrcaHighlightNode = null;
    this.morphFrom = null;
    this.morphTo = null;
    this.rebuildQuadtree();
  }

  public morphToLayout(mode: LayoutMode): void {
    if (this.isLodMode) {
      this.morphFrom = null;
      this.morphTo = null;
      this.onViewportChange?.(this.cam, true);
      return;
    }
    this.morphFrom = captureSnapshots(this.allNodes);
    this.morphTo = computeLayout(this.root, mode);
    this.morphStartMs = performance.now();
  }

  public rebuildQuadtree(): void {
    this.quadtree = Quadtree.build(this.allNodes, (n) => ({
      x: n.x,
      y: n.y,
      radius: n.radius,
    }));
  }

  public setComparisonHighlight(
    target: TaxonNode | null,
    mrca: TaxonNode | null
  ): void {
    this.compareTargetNode = target;
    this.mrcaHighlightNode = mrca;
  }

  public fitToNode(node: TaxonNode): void {
    this.selectedNode = node;
    this.cam.tx = node.x;
    this.cam.ty = node.y;
    const minDim = Math.min(this.width, this.height);
    const desiredScreenR =
      minDim * (node.isBud ? 0.42 : node.children.length === 0 ? 0.22 : 0.34);
    const targetBySpan = desiredScreenR / Math.max(1e-6, node.radius);
    const nextZoom = node.isBud
      ? Math.max(this.cam.zoom * 2.5, targetBySpan, 24 / Math.max(1e-6, node.radius))
      : targetBySpan;
    this.cam.tzoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoom));
    this.cameraSettledNotified = false;
    this.onViewportChange?.(this.cam, true);
    this.onSelectNode(node);
  }

  public zoomBy(factor: number): void {
    this.cam.tzoom = Math.max(
      MIN_ZOOM,
      Math.min(MAX_ZOOM, this.cam.tzoom * factor)
    );
    this.cameraSettledNotified = false;
  }

  public resetToRoot(): void {
    this.fitToNode(this.root);
  }

  private resize(): void {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    const pw = Math.floor(this.width * this.dpr);
    const ph = Math.floor(this.height * this.dpr);
    this.glCanvas.width = pw;
    this.glCanvas.height = ph;
    this.overlayCanvas.width = pw;
    this.overlayCanvas.height = ph;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.glScene?.resize(pw, ph);
  }

  private handleResize = (): void => {
    this.resize();
  };

  private worldToScreen(wx: number, wy: number): { x: number; y: number } {
    return {
      x: (wx - this.cam.x) * this.cam.zoom + this.width * 0.5,
      y: (wy - this.cam.y) * this.cam.zoom + this.height * 0.5,
    };
  }

  private screenToWorld(sx: number, sy: number): { x: number; y: number } {
    return {
      x: (sx - this.width * 0.5) / this.cam.zoom + this.cam.x,
      y: (sy - this.height * 0.5) / this.cam.zoom + this.cam.y,
    };
  }

  /**
   * O(log n) Spatial Quadtree hit-test returning the deepest visible taxon under cursor.
   */
  private hitTest(sx: number, sy: number): TaxonNode | null {
    const w = this.screenToWorld(sx, sy);
    const searchR = Math.max(48 / this.cam.zoom, 1e-8);
    const candidates = this.quadtree.queryRange({
      x: w.x,
      y: w.y,
      halfW: searchR,
      halfH: searchR,
    });

    let best: TaxonNode | null = null;
    let bestDepth = -1;

    for (const item of candidates) {
      const node = item.data;
      if (!appState.showExtinct && node.extinct) continue;
      if (node.mya !== null && node.mya < appState.timeMya && appState.timeMya > 0 && node.children.length === 0 && !node.isBud) {
        continue;
      }
      const sr = node.radius * this.cam.zoom;
      if (sr < 1.5) continue;
      const p = this.worldToScreen(node.x, node.y);
      const nodeDotR = Math.max(9, Math.min(30, sr * 0.26));
      const d = Math.hypot(sx - p.x, sy - p.y);
      if (d <= nodeDotR && node.rankIndex >= bestDepth) {
        best = node;
        bestDepth = node.rankIndex;
      }
    }
    return best;
  }

  private handleMouseMove = (e: MouseEvent): void => {
    const rect = this.overlayCanvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    if (this.isDragging) {
      const dx = e.clientX - this.lastMouseX;
      const dy = e.clientY - this.lastMouseY;
      if (Math.hypot(dx, dy) > 2) this.dragMoved = true;
      this.cam.x -= dx / this.cam.zoom;
      this.cam.y -= dy / this.cam.zoom;
      this.cam.tx = this.cam.x;
      this.cam.ty = this.cam.y;
      this.lastMouseX = e.clientX;
      this.lastMouseY = e.clientY;
      this.cameraSettledNotified = false;
    } else {
      this.hoveredNode = this.hitTest(mx, my);
      const retHit = !this.hoveredNode ? this.hitTestReticulate(mx, my) : null;
      this.overlayCanvas.style.cursor =
        this.hoveredNode || retHit ? "pointer" : "grab";
      if (this.hoveredNode?.isBud) {
        this.onHoverBud?.(this.hoveredNode, e.clientX, e.clientY);
      } else {
        this.onHoverBud?.(null, e.clientX, e.clientY);
      }
    }
  };

  private handleMouseUp = (e: MouseEvent): void => {
    if (!this.isDragging) return;
    this.isDragging = false;
    if (!this.dragMoved) {
      const rect = this.overlayCanvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const hit = this.hitTest(sx, sy);
      if (hit) {
        this.fitToNode(hit);
      } else {
        const retHit = this.hitTestReticulate(sx, sy);
        if (retHit) {
          this.onSelectReticulate?.(retHit);
        }
      }
    }
  };

  private bindEvents(): void {
    window.addEventListener("resize", this.handleResize);

    this.overlayCanvas.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      this.isDragging = true;
      this.dragMoved = false;
      this.lastMouseX = e.clientX;
      this.lastMouseY = e.clientY;
    });

    window.addEventListener("mousemove", this.handleMouseMove);
    window.addEventListener("mouseup", this.handleMouseUp);

    this.overlayCanvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const rect = this.overlayCanvas.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;

        const zoomFactor = Math.exp(-e.deltaY * 0.0014);
        const nextZoom = Math.max(
          MIN_ZOOM,
          Math.min(MAX_ZOOM, this.cam.tzoom * zoomFactor)
        );

        const wx = (mx - this.width * 0.5) / this.cam.tzoom + this.cam.tx;
        const wy = (my - this.height * 0.5) / this.cam.tzoom + this.cam.ty;
        this.cam.tzoom = nextZoom;
        this.cam.tx = wx - (mx - this.width * 0.5) / this.cam.tzoom;
        this.cam.ty = wy - (my - this.height * 0.5) / this.cam.tzoom;
        this.cameraSettledNotified = false;
      },
      { passive: false }
    );

    this.overlayCanvas.addEventListener(
      "touchstart",
      (e) => {
        e.preventDefault();
        for (const t of Array.from(e.changedTouches)) {
          this.activeTouches.set(t.identifier, { x: t.clientX, y: t.clientY });
        }
        if (this.activeTouches.size === 1) {
          this.dragMoved = false;
        } else if (this.activeTouches.size === 2) {
          const pts = Array.from(this.activeTouches.values());
          this.prevPinchDist = Math.hypot(
            pts[0].x - pts[1].x,
            pts[0].y - pts[1].y
          );
        }
      },
      { passive: false }
    );

    this.overlayCanvas.addEventListener(
      "touchmove",
      (e) => {
        e.preventDefault();
        if (this.activeTouches.size === 1 && e.changedTouches.length === 1) {
          const t = e.changedTouches[0];
          const prev = this.activeTouches.get(t.identifier);
          if (prev) {
            const dx = t.clientX - prev.x;
            const dy = t.clientY - prev.y;
            if (Math.hypot(dx, dy) > 2) this.dragMoved = true;
            this.cam.x -= dx / this.cam.zoom;
            this.cam.y -= dy / this.cam.zoom;
            this.cam.tx = this.cam.x;
            this.cam.ty = this.cam.y;
          }
          this.activeTouches.set(t.identifier, { x: t.clientX, y: t.clientY });
        } else if (this.activeTouches.size === 2) {
          for (const t of Array.from(e.changedTouches)) {
            this.activeTouches.set(t.identifier, { x: t.clientX, y: t.clientY });
          }
          const pts = Array.from(this.activeTouches.values());
          const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          const midX = (pts[0].x + pts[1].x) * 0.5;
          const midY = (pts[0].y + pts[1].y) * 0.5;
          if (this.prevPinchDist && dist > 0) {
            const factor = dist / this.prevPinchDist;
            const nextZoom = Math.max(
              MIN_ZOOM,
              Math.min(MAX_ZOOM, this.cam.zoom * factor)
            );
            const wx = (midX - this.width * 0.5) / this.cam.zoom + this.cam.x;
            const wy = (midY - this.height * 0.5) / this.cam.zoom + this.cam.y;
            this.cam.zoom = nextZoom;
            this.cam.x = wx - (midX - this.width * 0.5) / this.cam.zoom;
            this.cam.y = wy - (midY - this.height * 0.5) / this.cam.zoom;
            this.cam.tx = this.cam.x;
            this.cam.ty = this.cam.y;
            this.cam.tzoom = this.cam.zoom;
          }
          this.prevPinchDist = dist;
        }
      },
      { passive: false }
    );

    this.overlayCanvas.addEventListener("touchend", (e) => {
      for (const t of Array.from(e.changedTouches)) {
        if (!this.dragMoved && this.activeTouches.size === 1) {
          const hit = this.hitTest(t.clientX, t.clientY);
          if (hit) this.fitToNode(hit);
        }
        this.activeTouches.delete(t.identifier);
      }
      if (this.activeTouches.size < 2) this.prevPinchDist = null;
    });
  }

  private resolveNodeColor(node: TaxonNode): string {
    if (appState.showIucnOverlay) {
      const cached = appState.conservationMap.get(node.name.toLowerCase());
      const code = (cached?.iucn_status ||
        node.iucnStatus ||
        BASELINE_IUCN[node.name] ||
        "") as IucnCode;
      if (code && IUCN_COLORS[code]) {
        return IUCN_COLORS[code];
      }
      if (node.children.length === 0) {
        return IUCN_COLORS.NE;
      }
    }
    return node.color;
  }

  private drawLayoutGrid(): void {
    const ctx = this.ctx;
    ctx.save();

    if (appState.layoutMode === "chronogram") {
      // Draw geological timeline vertical guides & Big Five extinction bands
      const leftX = -460;
      const rightX = 460;
      const myaToX = (mya: number) =>
        rightX - Math.sqrt(Math.max(0, Math.min(3800, mya)) / 3800) * (rightX - leftX);

      for (const ev of BIG_FIVE_EXTINCTIONS) {
        const active = !appState.sandbox.cancelledExtinctionIds.has(ev.id);
        const wx = myaToX(ev.mya);
        const s = this.worldToScreen(wx, 0);
        if (s.x < -50 || s.x > this.width + 50) continue;
        ctx.strokeStyle = ev.color;
        ctx.globalAlpha = active ? 0.25 : 0.06;
        ctx.lineWidth = active ? 2 : 1;
        ctx.setLineDash(active ? [5, 5] : [2, 6]);
        ctx.beginPath();
        ctx.moveTo(s.x, 40);
        ctx.lineTo(s.x, this.height - 60);
        ctx.stroke();

        ctx.setLineDash([]);
        ctx.font = "600 10px ui-monospace, monospace";
        ctx.fillStyle = ev.color;
        ctx.globalAlpha = active ? 0.72 : 0.25;
        ctx.textAlign = "center";
        ctx.fillText(`${ev.name} (${ev.mya}M)`, s.x, 86);
      }

      // Active time scrubber cursor
      if (appState.timeMya > 0) {
        const sx = this.worldToScreen(myaToX(appState.timeMya), 0).x;
        ctx.strokeStyle = "#84cc16";
        ctx.globalAlpha = 0.6;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(sx, 50);
        ctx.lineTo(sx, this.height - 70);
        ctx.stroke();
      }
    } else if (appState.layoutMode === "sunburst") {
      // Concentric rank rings
      const p0 = this.worldToScreen(0, 0);
      for (let rIdx = 1; rIdx <= 9; rIdx++) {
        const sr = rIdx * 36 * this.cam.zoom;
        if (sr < 10 || sr > Math.max(this.width, this.height) * 2.5) continue;
        ctx.beginPath();
        ctx.arc(p0.x, p0.y, sr, 0, Math.PI * 2);
        ctx.strokeStyle = "#a78bfa";
        ctx.globalAlpha = 0.12;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    } else {
      // Big Five subtle concentric rings around LUCA in spiral/cladogram mode
      const p0 = this.worldToScreen(0, 0);
      for (const ev of BIG_FIVE_EXTINCTIONS) {
        if (appState.sandbox.cancelledExtinctionIds.has(ev.id)) continue;
        const frac = 1 - Math.sqrt(ev.mya / 3800);
        const sr = 320 * frac * this.cam.zoom;
        if (sr < 18 || sr > this.width * 2.2) continue;
        ctx.beginPath();
        ctx.arc(p0.x, p0.y, sr, 0, Math.PI * 2);
        ctx.strokeStyle = ev.color;
        ctx.globalAlpha = 0.11;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 8]);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    ctx.restore();
  }

  private getOrLoadSvgImage(taxon: string): HTMLImageElement | null {
    const cached = this.svgImageCache.get(taxon);
    if (cached === "pending") return null;
    if (cached) {
      // Touch LRU recency
      this.svgImageCache.delete(taxon);
      this.svgImageCache.set(taxon, cached);
      return cached;
    }

    const sil = appState.silhouetteMap.get(taxon);
    if (!sil || !sil.svg_data) return null;

    while (this.svgImageCache.size >= 256) {
      const oldestKey = this.svgImageCache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldImg = this.svgImageCache.get(oldestKey);
      if (oldImg && oldImg !== "pending") {
        oldImg.src = "";
      }
      this.svgImageCache.delete(oldestKey);
    }

    this.svgImageCache.set(taxon, "pending");
    const img = new Image();
    const blob = new Blob([sil.svg_data], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    img.onload = () => {
      URL.revokeObjectURL(url);
      this.svgImageCache.set(taxon, img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      this.svgImageCache.delete(taxon);
    };
    img.src = url;
    return null;
  }

  private drawSpeculativeBranches(): void {
    if (!appState.sandbox.active || appState.sandbox.speculativeBranches.length === 0) {
      return;
    }
    const ctx = this.ctx;
    ctx.save();

    for (const sp of appState.sandbox.speculativeBranches) {
      const parent = this.allNodes.find((n) => n.pathKey === sp.parentPathKey);
      if (!parent) continue;
      const pParent = this.worldToScreen(parent.x, parent.y);
      const pChild = this.worldToScreen(sp.x, sp.y);
      const sr = sp.radius * this.cam.zoom;

      // Dotted violet branch
      ctx.beginPath();
      ctx.setLineDash([5, 5]);
      ctx.moveTo(pParent.x, pParent.y);
      ctx.quadraticCurveTo(
        (pParent.x + pChild.x) * 0.5 + 14,
        (pParent.y + pChild.y) * 0.5 - 14,
        pChild.x,
        pChild.y
      );
      ctx.strokeStyle = "#c084fc";
      ctx.lineWidth = 2;
      ctx.globalAlpha = 0.85;
      ctx.stroke();
      ctx.setLineDash([]);

      // Speculative node
      const r = Math.max(4, Math.min(13, sr * 0.25));
      ctx.beginPath();
      ctx.arc(pChild.x, pChild.y, r, 0, Math.PI * 2);
      ctx.fillStyle = "#c084fc";
      ctx.globalAlpha = 0.92;
      ctx.fill();
      ctx.strokeStyle = "#f5d0fe";
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.font = "italic 600 11px sans-serif";
      ctx.textAlign = "center";
      ctx.fillStyle = "#f5d0fe";
      ctx.fillText(sp.name, pChild.x, pChild.y - r - 5);

      ctx.font = "700 9px ui-monospace, monospace";
      ctx.fillStyle = "#a855f7";
      ctx.fillText("SPECULATIVE", pChild.x, pChild.y + r + 11);
    }

    ctx.restore();
  }

  private renderScene(): void {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);

    if (!this.glScene) {
      const grad = ctx.createRadialGradient(
        this.width * 0.5,
        this.height * 0.5,
        40,
        this.width * 0.5,
        this.height * 0.5,
        Math.max(this.width, this.height) * 0.75
      );
      grad.addColorStop(0, "#101522");
      grad.addColorStop(1, "#07090e");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, this.width, this.height);
    }

    this.drawLayoutGrid();

    const glLines: GlLineSegment[] = [];
    const glNodes: GlNodeInstance[] = [];

    interface PendingLabel {
      node: TaxonNode;
      px: number;
      py: number;
      sr: number;
      coreR: number;
      labelAlpha: number;
      colorHex: string;
      pruned: boolean;
      priority: number;
    }
    const pendingLabels: PendingLabel[] = [];

    const visit = (node: TaxonNode): void => {
      if (!appState.showExtinct && node.extinct) return;

      const sr = node.radius * this.cam.zoom;
      if (sr < 0.7) return;

      const p = this.worldToScreen(node.x, node.y);
      const cullMargin = sr * 1.6 + 80;
      if (
        p.x < -cullMargin ||
        p.x > this.width + cullMargin ||
        p.y < -cullMargin ||
        p.y > this.height + cullMargin
      ) {
        return;
      }

      const pruned = isNodePruned(node, appState.sandbox);
      const futureAtScrub =
        appState.timeMya > 0 &&
        node.mya !== null &&
        node.mya < appState.timeMya;

      const colorHex = pruned ? "#475569" : this.resolveNodeColor(node);
      const [cr, cg, cb] = hexToRgbNorm(colorHex);
      const stateFade = pruned ? 0.22 : futureAtScrub ? 0.25 : 1.0;

      // Branch curve segments
      if (node.parent && node.curvePts && node.curvePts.length >= 2) {
        const parentSr = node.parent.radius * this.cam.zoom;
        const branchAlpha =
          clamp01((parentSr - 8) / 28) * 0.65 * stateFade;
        if (branchAlpha > 0.02) {
          if (this.glScene) {
            const pts = node.curvePts;
            for (let i = 1; i < pts.length; i++) {
              glLines.push({
                x1: pts[i - 1].x,
                y1: pts[i - 1].y,
                x2: pts[i].x,
                y2: pts[i].y,
                r: cr,
                g: cg,
                b: cb,
                a: branchAlpha,
              });
            }
          } else {
            ctx.beginPath();
            const pts = node.curvePts;
            const p0 = this.worldToScreen(pts[0].x, pts[0].y);
            ctx.moveTo(p0.x, p0.y);
            for (let i = 1; i < pts.length; i++) {
              const pi = this.worldToScreen(pts[i].x, pts[i].y);
              ctx.lineTo(pi.x, pi.y);
            }
            ctx.strokeStyle = colorHex;
            ctx.globalAlpha = branchAlpha;
            ctx.lineWidth = Math.max(0.8, Math.min(5, sr * 0.045));
            ctx.lineCap = "round";
            ctx.stroke();
          }
        }
      }

      // Sunburst wedge or spiral territory ring on 2D overlay
      if (
        appState.layoutMode === "sunburst" &&
        node.rankIndex > 0 &&
        node.arcStart !== undefined &&
        node.arcEnd !== undefined &&
        node.arcInner !== undefined &&
        node.arcOuter !== undefined
      ) {
        const p0 = this.worldToScreen(0, 0);
        const rIn = node.arcInner * this.cam.zoom;
        const rOut = node.arcOuter * this.cam.zoom;
        if (rOut > 10 && rIn < this.width * 2) {
          ctx.beginPath();
          ctx.arc(p0.x, p0.y, rOut, node.arcStart, node.arcEnd);
          ctx.arc(p0.x, p0.y, rIn, node.arcEnd, node.arcStart, true);
          ctx.closePath();
          ctx.fillStyle = colorHex;
          ctx.globalAlpha = 0.14 * stateFade;
          ctx.fill();
          ctx.strokeStyle = colorHex;
          ctx.globalAlpha = 0.35 * stateFade;
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      } else if (
        appState.layoutMode === "spiral" &&
        node.children.length > 0 &&
        sr > 18 &&
        sr < this.width * 2.2
      ) {
        const ringAlpha =
          clamp01((sr - 18) / 50) *
          clamp01(1 - (sr - this.width * 0.7) / (this.width * 1.4)) *
          0.14 *
          stateFade;
        if (ringAlpha > 0.01) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, sr * 0.95, 0, Math.PI * 2);
          ctx.strokeStyle = colorHex;
          ctx.globalAlpha = ringAlpha;
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }

      if (sr > 6) {
        for (const c of node.children) visit(c);
      }

      const isSelected = node === this.selectedNode;
      const isHovered = node === this.hoveredNode;
      const isCompareTarget = node === this.compareTargetNode;
      const isMrca = node === this.mrcaHighlightNode;
      const isPinned = appState.pinnedKeys.includes(node.pathKey);

      const coreR = Math.max(2.2, Math.min(18, sr * 0.11));
      const coreAlpha = clamp01((sr - 1.2) / 6) * stateFade;

      if (coreAlpha > 0.02) {
        if (this.glScene) {
          const [nr, ng, nb] =
            node.children.length === 0 && !appState.showIucnOverlay && !pruned
              ? [0.97, 0.98, 0.99]
              : [cr, cg, cb];
          glNodes.push({
            x: node.x,
            y: node.y,
            radius: coreR * (isSelected ? 2.3 : 1.75),
            r: isCompareTarget || isMrca ? 0.85 : nr,
            g: isCompareTarget || isMrca ? 0.47 : ng,
            b: isCompareTarget || isMrca ? 0.02 : nb,
            a: coreAlpha * 0.95,
          });
        } else {
          if (sr > 10 || isSelected || isHovered || isCompareTarget || isMrca) {
            ctx.beginPath();
            ctx.arc(
              p.x,
              p.y,
              coreR * (isSelected ? 2.4 : 1.75),
              0,
              Math.PI * 2
            );
            ctx.fillStyle =
              isCompareTarget || isMrca ? "#d97706" : colorHex;
            ctx.globalAlpha =
              (isSelected ? 0.28 : isHovered || isCompareTarget ? 0.24 : 0.12) *
              coreAlpha;
            ctx.fill();
          }

          ctx.beginPath();
          ctx.arc(p.x, p.y, coreR, 0, Math.PI * 2);
          ctx.fillStyle =
            node.children.length === 0 && !appState.showIucnOverlay && !pruned
              ? "#f8fafc"
              : colorHex;
          ctx.globalAlpha = 0.92 * coreAlpha;
          ctx.fill();
        }

        if (node.isCustom) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, coreR + 2.5, 0, Math.PI * 2);
          ctx.strokeStyle = "#84cc16";
          ctx.lineWidth = 1.4;
          ctx.globalAlpha = 0.85 * coreAlpha;
          ctx.stroke();
        }

        if (isPinned) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, coreR + 4.5, 0, Math.PI * 2);
          ctx.strokeStyle = "#38bdf8";
          ctx.lineWidth = 1.4;
          ctx.globalAlpha = 0.9;
          ctx.stroke();
        }

        // Luminous fractal bud ring for collapsed clades (isBud)
        if (node.isBud && (node.hiddenSpeciesCount ?? node.speciesCount) > 1) {
          ctx.save();
          ctx.beginPath();
          ctx.setLineDash([3, 3]);
          ctx.arc(p.x, p.y, coreR + 6, 0, Math.PI * 2);
          ctx.strokeStyle = colorHex;
          ctx.lineWidth = 1.5;
          ctx.globalAlpha = 0.78 * coreAlpha;
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.restore();
        }

        if (isSelected || isHovered || isCompareTarget || isMrca) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, coreR + 1, 0, Math.PI * 2);
          ctx.strokeStyle =
            isCompareTarget || isMrca ? "#f59e0b" : "#ffffff";
          ctx.lineWidth = isSelected ? 2 : 1.5;
          ctx.globalAlpha = 0.95;
          ctx.stroke();
        }
      }

      // PhyloPic Silhouette beside major clade anchors or zoomed-in taxa
      if (sr > 42 && sr < this.width * 1.1 && !pruned) {
        const img = this.getOrLoadSvgImage(node.name);
        if (img) {
          const silAlpha =
            clamp01((sr - 42) / 36) *
            clamp01(1 - (sr - this.width * 0.65) / (this.width * 0.45)) *
            0.78 *
            stateFade;
          if (silAlpha > 0.05) {
            const size = Math.max(18, Math.min(44, sr * 0.22));
            ctx.save();
            ctx.globalAlpha = silAlpha;
            ctx.filter = "invert(0.88) brightness(1.05)";
            ctx.drawImage(
              img,
              p.x + coreR + 8,
              p.y - size * 0.5,
              size,
              size
            );
            ctx.restore();
          }
        }
      }

      // Queue LOD Label (with priority decluttering)
      const fadeIn = node.isBud ? clamp01((sr - 10) / 18) : clamp01((sr - 22) / 30);
      const fadeOut =
        node.children.length === 0 || node.isBud
          ? 1
          : clamp01(1 - (sr - this.width * 0.55) / (this.width * 0.45));
      const labelAlpha = fadeIn * fadeOut * stateFade;

      if (labelAlpha > 0.05) {
        const boost =
          isSelected || isHovered || isCompareTarget || isMrca ? 1e9 : 0;
        pendingLabels.push({
          node,
          px: p.x,
          py: p.y,
          sr,
          coreR,
          labelAlpha,
          colorHex,
          pruned,
          priority: boost + sr + Math.log10(Math.max(1, node.speciesCount)) * 12,
        });
      }
      ctx.globalAlpha = 1;
    };

    visit(this.root);

    // Priority-sorted screen-space label & bud-pill decluttering
    pendingLabels.sort((a, b) => b.priority - a.priority);
    const placedRects: Array<{ x0: number; y0: number; x1: number; y1: number }> =
      [];
    const bodyFont = getComputedStyle(document.body).fontFamily;

    for (const item of pendingLabels) {
      const { node, px, py, sr, coreR, labelAlpha, colorHex, pruned } = item;
      const fontSize = Math.max(
        10,
        Math.min(16, 10 + Math.log2(Math.max(1, sr / 20)) * 1.4)
      );
      const isItalic = node.rankIndex >= 7;
      ctx.font = `${isItalic ? "italic " : ""}600 ${fontSize.toFixed(1)}px ${bodyFont}`;
      const budCount = node.isBud
        ? node.hiddenSpeciesCount ?? node.speciesCount
        : 0;
      const displayText =
        node.isBud && budCount > 1
          ? `${node.name} · ${budCount.toLocaleString()} spp.`
          : node.name;
      const metrics = ctx.measureText(displayText);
      const w = metrics.width + (node.isBud ? 14 : 6);
      const h = fontSize * 1.45 + (sr > 48 ? fontSize * 0.95 : 0);
      const box = {
        x0: px - w * 0.5,
        y0: py - coreR - 5 - fontSize * 1.15,
        x1: px + w * 0.5,
        y1: py - coreR - 5 - fontSize * 1.15 + h,
      };

      const isPriority = item.priority >= 1e8;
      if (!isPriority && placedRects.length > 0) {
        let collides = false;
        for (const r of placedRects) {
          if (
            box.x0 < r.x1 &&
            box.x1 > r.x0 &&
            box.y0 < r.y1 &&
            box.y1 > r.y0
          ) {
            collides = true;
            break;
          }
        }
        if (collides) continue;
      }
      placedRects.push(box);

      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      const labelY = py - coreR - 5;

      if (node.isBud && budCount > 1) {
        const pillW = metrics.width + 14;
        const pillH = fontSize + 7;
        const rx = px - pillW * 0.5;
        const ry = labelY - pillH + 2;
        ctx.save();
        ctx.globalAlpha = labelAlpha * 0.88;
        ctx.fillStyle = "rgba(13, 17, 25, 0.88)";
        ctx.strokeStyle = colorHex;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(rx, ry, pillW, pillH, 6);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#f1f5f9";
        ctx.fillText(displayText, px, labelY);
        ctx.restore();
      } else {
        ctx.globalAlpha = labelAlpha * 0.95;
        ctx.lineWidth = 3.2;
        ctx.strokeStyle = "rgba(8, 10, 15, 0.88)";
        ctx.strokeText(displayText, px, labelY);
        ctx.fillStyle = pruned ? "#94a3b8" : "#f1f5f9";
        ctx.fillText(displayText, px, labelY);
      }

      if (sr > 48 && !(node.isBud && budCount > 1)) {
        const trait = appState.showTraits
          ? this.traitMap.get(node.name.toLowerCase())
          : undefined;
        const subText = trait
          ? `◆ ${trait}`
          : node.common
            ? node.common
            : node.rank.toUpperCase();
        ctx.font = `500 ${(fontSize * 0.72).toFixed(1)}px ui-monospace, monospace`;
        ctx.globalAlpha = labelAlpha * 0.75;
        ctx.strokeStyle = "rgba(8, 10, 15, 0.88)";
        ctx.strokeText(subText, px, labelY + fontSize * 0.92);
        ctx.fillStyle = trait ? "#84cc16" : colorHex;
        ctx.fillText(subText, px, labelY + fontSize * 0.92);
      }
      ctx.globalAlpha = 1;
    }

    if (this.glScene) {
      this.glScene.render(
        this.width,
        this.height,
        this.cam.x,
        this.cam.y,
        this.cam.zoom,
        glLines,
        glNodes
      );
    }

    this.drawReticulateWeb();
    this.drawSpeculativeBranches();
  }

  private hitTestReticulate(sx: number, sy: number): ReticulateEvent | null {
    if (!appState.showReticulate || this.reticulateHits.length === 0) return null;
    for (const h of this.reticulateHits) {
      if (Math.hypot(sx - h.mx, sy - h.my) <= 14) return h.ev;
      for (let i = 1; i <= 10; i++) {
        const t = i / 11;
        const mt = 1 - t;
        const bx = mt * mt * h.x0 + 2 * mt * t * h.cpx + t * t * h.x1;
        const by = mt * mt * h.y0 + 2 * mt * t * h.cpy + t * t * h.y1;
        if (Math.hypot(sx - bx, sy - by) <= 9) return h.ev;
      }
    }
    return null;
  }

  private drawReticulateWeb(): void {
    this.reticulateHits = [];
    if (!appState.showReticulate) return;

    const byName = new Map<string, TaxonNode>();
    for (const n of this.allNodes) {
      const k = n.name.toLowerCase();
      if (!byName.has(k)) byName.set(k, n);
    }

    const ctx = this.ctx;
    ctx.save();
    const dashOffset = -(performance.now() * 0.03) % 24;

    for (const ev of RETICULATE_EVENTS) {
      if (appState.timeMya > 0 && ev.mya < appState.timeMya) continue;
      const donor = byName.get(ev.donorName.toLowerCase());
      const recip = byName.get(ev.recipientName.toLowerCase());
      if (!donor || !recip) continue;

      const p0 = this.worldToScreen(donor.x, donor.y);
      const p1 = this.worldToScreen(recip.x, recip.y);
      if (
        (p0.x < -120 && p1.x < -120) ||
        (p0.x > this.width + 120 && p1.x > this.width + 120) ||
        (p0.y < -120 && p1.y < -120) ||
        (p0.y > this.height + 120 && p1.y > this.height + 120)
      ) {
        continue;
      }

      const dx = p1.x - p0.x;
      const dy = p1.y - p0.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 6) continue;

      const nx = -dy / dist;
      const ny = dx / dist;
      const lift = Math.min(180, Math.max(36, dist * 0.28));
      const cpx = (p0.x + p1.x) * 0.5 + nx * lift;
      const cpy = (p0.y + p1.y) * 0.5 + ny * lift;
      const mx = 0.25 * p0.x + 0.5 * cpx + 0.25 * p1.x;
      const my = 0.25 * p0.y + 0.5 * cpy + 0.25 * p1.y;

      const st = RETICULATE_STYLE[ev.mechanism];
      this.reticulateHits.push({
        ev,
        x0: p0.x,
        y0: p0.y,
        cpx,
        cpy,
        x1: p1.x,
        y1: p1.y,
        mx,
        my,
      });

      ctx.strokeStyle = st.glow;
      ctx.lineWidth = 4;
      ctx.setLineDash([]);
      ctx.globalAlpha = 0.4;
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.quadraticCurveTo(cpx, cpy, p1.x, p1.y);
      ctx.stroke();

      ctx.strokeStyle = st.color;
      ctx.lineWidth = 1.9;
      ctx.setLineDash([7, 5]);
      ctx.lineDashOffset = dashOffset;
      ctx.globalAlpha = 0.92;
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.quadraticCurveTo(cpx, cpy, p1.x, p1.y);
      ctx.stroke();

      // Midpoint node pill
      ctx.setLineDash([]);
      ctx.fillStyle = "rgba(10, 14, 22, 0.92)";
      ctx.strokeStyle = st.color;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(mx, my, 6.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = st.color;
      ctx.font = "700 9px ui-monospace, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.fillText(
        `${ev.mechanism === "hgt" ? "HGT" : ev.mechanism === "endosymbiosis" ? "SYMB" : "HYB"} · ${ev.donorName} → ${ev.recipientName}`,
        mx,
        my - 9
      );
    }

    ctx.restore();
  }

  private animate = (): void => {
    if (this.paused) {
      this.rafId = requestAnimationFrame(this.animate);
      return;
    }
    // Handle smooth 450ms layout morphing
    if (this.morphFrom && this.morphTo) {
      const elapsed = performance.now() - this.morphStartMs;
      const t = Math.min(1, elapsed / MORPH_DURATION_MS);
      interpolateLayout(this.allNodes, this.morphFrom, this.morphTo, t);
      if (t >= 1) {
        applySnapshots(this.allNodes, this.morphTo);
        this.morphFrom = null;
        this.morphTo = null;
        this.rebuildQuadtree();
      }
    }

    const lerp = 0.14;
    this.cam.x += (this.cam.tx - this.cam.x) * lerp;
    this.cam.y += (this.cam.ty - this.cam.y) * lerp;
    this.cam.zoom += (this.cam.tzoom - this.cam.zoom) * lerp;

    if (this.onViewportChange) {
      const dx = Math.abs(this.cam.x - this.lastStreamCam.x) * this.cam.zoom;
      const dy = Math.abs(this.cam.y - this.lastStreamCam.y) * this.cam.zoom;
      const zoomRatio =
        this.lastStreamCam.zoom > 0
          ? Math.abs(Math.log2(this.cam.zoom / this.lastStreamCam.zoom))
          : 99;
      if (dx > 36 || dy > 36 || zoomRatio > 0.14 || Number.isNaN(this.lastStreamCam.x)) {
        this.lastStreamCam = {
          x: this.cam.x,
          y: this.cam.y,
          zoom: this.cam.zoom,
        };
        this.cameraSettledNotified = false;
        this.onViewportChange(this.cam, false);
      } else {
        const txDiff = Math.abs(this.cam.tx - this.cam.x) * this.cam.zoom;
        const tyDiff = Math.abs(this.cam.ty - this.cam.y) * this.cam.zoom;
        const tzDiff = Math.abs(this.cam.tzoom - this.cam.zoom) / Math.max(1e-6, this.cam.zoom);
        if (!this.cameraSettledNotified && txDiff < 0.8 && tyDiff < 0.8 && tzDiff < 0.008 && !this.isDragging) {
          this.cameraSettledNotified = true;
          this.lastStreamCam = {
            x: this.cam.x,
            y: this.cam.y,
            zoom: this.cam.zoom,
          };
          this.onViewportChange(this.cam, true);
        }
      }
    }

    this.renderScene();
    this.zoomReadout.textContent = formatZoom(this.cam.zoom);
    this.rafId = requestAnimationFrame(this.animate);
  };
}
