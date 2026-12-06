import type { CameraState, TaxonNode } from "../types";

export const MIN_ZOOM = 0.45;
export const MAX_ZOOM = 200000;

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function formatZoom(z: number): string {
  if (z >= 1000) return `${Math.round(z).toLocaleString()}×`;
  if (z >= 10) return `${z.toFixed(0)}×`;
  return `${z.toFixed(1)}×`;
}

export class SpiralRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private zoomReadout: HTMLElement;
  private onSelectNode: (node: TaxonNode) => void;

  private root: TaxonNode;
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

  private isDragging = false;
  private dragMoved = false;
  private lastMouseX = 0;
  private lastMouseY = 0;
  private activeTouches = new Map<number, { x: number; y: number }>();
  private prevPinchDist: number | null = null;
  private rafId: number | null = null;

  constructor(
    canvas: HTMLCanvasElement,
    zoomReadout: HTMLElement,
    root: TaxonNode,
    onSelectNode: (node: TaxonNode) => void
  ) {
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Unable to acquire 2D canvas context");
    }
    this.canvas = canvas;
    this.ctx = context;
    this.zoomReadout = zoomReadout;
    this.root = root;
    this.selectedNode = root;
    this.onSelectNode = onSelectNode;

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
  }

  public getRoot(): TaxonNode {
    return this.root;
  }

  public getSelectedNode(): TaxonNode {
    return this.selectedNode;
  }

  public setTree(newRoot: TaxonNode, selectedNode: TaxonNode): void {
    this.root = newRoot;
    this.selectedNode = selectedNode;
    this.hoveredNode = null;
    this.compareTargetNode = null;
    this.mrcaHighlightNode = null;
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
    const desiredScreenR = minDim * (node.children.length === 0 ? 0.22 : 0.34);
    this.cam.tzoom = Math.max(
      MIN_ZOOM,
      Math.min(MAX_ZOOM, desiredScreenR / node.radius)
    );
    this.onSelectNode(node);
  }

  public zoomBy(factor: number): void {
    this.cam.tzoom = Math.max(
      MIN_ZOOM,
      Math.min(MAX_ZOOM, this.cam.tzoom * factor)
    );
  }

  public resetToRoot(): void {
    this.fitToNode(this.root);
  }

  private resize(): void {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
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

  private hitTest(sx: number, sy: number): TaxonNode | null {
    let best: TaxonNode | null = null;
    let bestDepth = -1;

    const visit = (node: TaxonNode): void => {
      const sr = node.radius * this.cam.zoom;
      if (sr < 3.5) return;
      const p = this.worldToScreen(node.x, node.y);
      const margin = sr * 1.4 + 40;
      if (
        p.x < -margin ||
        p.x > this.width + margin ||
        p.y < -margin ||
        p.y > this.height + margin
      ) {
        return;
      }

      const nodeDotR = Math.max(7, Math.min(28, sr * 0.24));
      const d = Math.hypot(sx - p.x, sy - p.y);
      if (d <= nodeDotR && node.rankIndex >= bestDepth) {
        best = node;
        bestDepth = node.rankIndex;
      }
      for (const c of node.children) visit(c);
    };

    visit(this.root);
    return best;
  }

  private handleMouseMove = (e: MouseEvent): void => {
    const rect = this.canvas.getBoundingClientRect();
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
    } else {
      this.hoveredNode = this.hitTest(mx, my);
      this.canvas.style.cursor = this.hoveredNode ? "pointer" : "grab";
    }
  };

  private handleMouseUp = (e: MouseEvent): void => {
    if (!this.isDragging) return;
    this.isDragging = false;
    if (!this.dragMoved) {
      const rect = this.canvas.getBoundingClientRect();
      const hit = this.hitTest(e.clientX - rect.left, e.clientY - rect.top);
      if (hit) this.fitToNode(hit);
    }
  };

  private bindEvents(): void {
    window.addEventListener("resize", this.handleResize);

    this.canvas.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      this.isDragging = true;
      this.dragMoved = false;
      this.lastMouseX = e.clientX;
      this.lastMouseY = e.clientY;
    });

    window.addEventListener("mousemove", this.handleMouseMove);
    window.addEventListener("mouseup", this.handleMouseUp);

    this.canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const rect = this.canvas.getBoundingClientRect();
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
      },
      { passive: false }
    );

    this.canvas.addEventListener(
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

    this.canvas.addEventListener(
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

    this.canvas.addEventListener("touchend", (e) => {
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

  private drawBackground(): void {
    const grad = this.ctx.createRadialGradient(
      this.width * 0.5,
      this.height * 0.5,
      40,
      this.width * 0.5,
      this.height * 0.5,
      Math.max(this.width, this.height) * 0.75
    );
    grad.addColorStop(0, "#101522");
    grad.addColorStop(1, "#07090e");
    this.ctx.fillStyle = grad;
    this.ctx.fillRect(0, 0, this.width, this.height);
  }

  private drawNode(node: TaxonNode): void {
    const ctx = this.ctx;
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

    if (node.parent && node.curvePts) {
      const parentSr = node.parent.radius * this.cam.zoom;
      const branchAlpha = clamp01((parentSr - 8) / 28) * 0.65;
      if (branchAlpha > 0.02) {
        ctx.beginPath();
        const pts = node.curvePts;
        const p0 = this.worldToScreen(pts[0].x, pts[0].y);
        ctx.moveTo(p0.x, p0.y);
        for (let i = 1; i < pts.length; i++) {
          const pi = this.worldToScreen(pts[i].x, pts[i].y);
          ctx.lineTo(pi.x, pi.y);
        }
        ctx.strokeStyle = node.color;
        ctx.globalAlpha = branchAlpha;
        ctx.lineWidth = Math.max(0.8, Math.min(5, sr * 0.045));
        ctx.lineCap = "round";
        ctx.stroke();
      }
    }

    if (node.children.length > 0 && sr > 18 && sr < this.width * 2.2) {
      const ringAlpha =
        clamp01((sr - 18) / 50) *
        clamp01(1 - (sr - this.width * 0.7) / (this.width * 1.4)) *
        0.14;
      if (ringAlpha > 0.01) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, sr * 0.95, 0, Math.PI * 2);
        ctx.strokeStyle = node.color;
        ctx.globalAlpha = ringAlpha;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }

    if (sr > 6) {
      for (const c of node.children) this.drawNode(c);
    }

    const isSelected = node === this.selectedNode;
    const isHovered = node === this.hoveredNode;
    const isCompareTarget = node === this.compareTargetNode;
    const isMrca = node === this.mrcaHighlightNode;

    const coreR = Math.max(2.2, Math.min(18, sr * 0.11));
    const coreAlpha = clamp01((sr - 1.2) / 6);

    if (coreAlpha > 0.02) {
      if (sr > 10 || isSelected || isHovered || isCompareTarget || isMrca) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, coreR * (isSelected ? 2.4 : 1.75), 0, Math.PI * 2);
        ctx.fillStyle = isCompareTarget || isMrca ? "#d97706" : node.color;
        ctx.globalAlpha =
          (isSelected ? 0.28 : isHovered || isCompareTarget ? 0.24 : 0.12) *
          coreAlpha;
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(p.x, p.y, coreR, 0, Math.PI * 2);
      ctx.fillStyle = node.children.length === 0 ? "#f8fafc" : node.color;
      ctx.globalAlpha = 0.92 * coreAlpha;
      ctx.fill();

      if (node.isCustom) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, coreR + 2.5, 0, Math.PI * 2);
        ctx.strokeStyle = "#84cc16";
        ctx.lineWidth = 1.4;
        ctx.globalAlpha = 0.85 * coreAlpha;
        ctx.stroke();
      }

      if (isSelected || isHovered || isCompareTarget || isMrca) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, coreR, 0, Math.PI * 2);
        ctx.strokeStyle = isCompareTarget || isMrca ? "#f59e0b" : "#ffffff";
        ctx.lineWidth = isSelected ? 2 : 1.5;
        ctx.globalAlpha = 0.95;
        ctx.stroke();
      }
    }

    const fadeIn = clamp01((sr - 22) / 30);
    const fadeOut =
      node.children.length === 0
        ? 1
        : clamp01(1 - (sr - this.width * 0.55) / (this.width * 0.45));
    const labelAlpha = fadeIn * fadeOut;

    if (labelAlpha > 0.05) {
      const fontSize = Math.max(
        10,
        Math.min(16, 10 + Math.log2(Math.max(1, sr / 22)) * 1.5)
      );
      const isItalic = node.rankIndex >= 7;
      ctx.font = `${isItalic ? "italic " : ""}600 ${fontSize.toFixed(1)}px ${
        getComputedStyle(document.body).fontFamily
      }`;
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";

      const labelY = p.y - coreR - 5;
      ctx.globalAlpha = labelAlpha * 0.95;

      ctx.lineWidth = 3.2;
      ctx.strokeStyle = "rgba(8, 10, 15, 0.88)";
      ctx.strokeText(node.name, p.x, labelY);
      ctx.fillStyle = "#f1f5f9";
      ctx.fillText(node.name, p.x, labelY);

      if (sr > 48) {
        const subText = node.common ? node.common : node.rank.toUpperCase();
        ctx.font = `500 ${(fontSize * 0.72).toFixed(1)}px ui-monospace, monospace`;
        ctx.globalAlpha = labelAlpha * 0.72;
        ctx.strokeText(subText, p.x, labelY + fontSize * 0.92);
        ctx.fillStyle = node.color;
        ctx.fillText(subText, p.x, labelY + fontSize * 0.92);
      }
    }
    ctx.globalAlpha = 1;
  }

  private animate = (): void => {
    const lerp = 0.14;
    this.cam.x += (this.cam.tx - this.cam.x) * lerp;
    this.cam.y += (this.cam.ty - this.cam.y) * lerp;
    this.cam.zoom += (this.cam.tzoom - this.cam.zoom) * lerp;

    this.drawBackground();
    this.drawNode(this.root);
    this.zoomReadout.textContent = formatZoom(this.cam.zoom);
    this.rafId = requestAnimationFrame(this.animate);
  };
}
