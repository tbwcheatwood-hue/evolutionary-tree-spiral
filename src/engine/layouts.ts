import type {
  CurvePoint,
  LayoutMode,
  LayoutNodeSnapshot,
  TaxonNode,
} from "../types";

export const WORLD_RADIUS = 320;

export function captureSnapshots(
  allNodes: TaxonNode[]
): Map<string, LayoutNodeSnapshot> {
  const map = new Map<string, LayoutNodeSnapshot>();
  for (const n of allNodes) {
    map.set(n.pathKey, {
      x: n.x,
      y: n.y,
      radius: n.radius,
      angle: n.angle,
      curvePts: n.curvePts ? n.curvePts.map((p) => ({ ...p })) : null,
      arcStart: n.arcStart,
      arcEnd: n.arcEnd,
      arcInner: n.arcInner,
      arcOuter: n.arcOuter,
    });
  }
  return map;
}

export function applySnapshots(
  allNodes: TaxonNode[],
  target: Map<string, LayoutNodeSnapshot>
): void {
  for (const n of allNodes) {
    const snap = target.get(n.pathKey);
    if (!snap) continue;
    n.x = snap.x;
    n.y = snap.y;
    n.radius = snap.radius;
    n.angle = snap.angle;
    n.curvePts = snap.curvePts ? snap.curvePts.map((p) => ({ ...p })) : null;
    n.arcStart = snap.arcStart;
    n.arcEnd = snap.arcEnd;
    n.arcInner = snap.arcInner;
    n.arcOuter = snap.arcOuter;
  }
}

export function interpolateLayout(
  allNodes: TaxonNode[],
  fromMap: Map<string, LayoutNodeSnapshot>,
  toMap: Map<string, LayoutNodeSnapshot>,
  tRaw: number
): void {
  // Cubic ease-in-out
  const t =
    tRaw < 0.5
      ? 4 * tRaw * tRaw * tRaw
      : 1 - Math.pow(-2 * tRaw + 2, 3) / 2;

  for (const n of allNodes) {
    const a = fromMap.get(n.pathKey);
    const b = toMap.get(n.pathKey);
    if (!a || !b) continue;
    n.x = a.x + (b.x - a.x) * t;
    n.y = a.y + (b.y - a.y) * t;
    n.radius = a.radius + (b.radius - a.radius) * t;
    n.angle = a.angle + (b.angle - a.angle) * t;
    n.arcStart = b.arcStart;
    n.arcEnd = b.arcEnd;
    n.arcInner = b.arcInner;
    n.arcOuter = b.arcOuter;

    if (b.curvePts && a.curvePts && a.curvePts.length === b.curvePts.length) {
      n.curvePts = b.curvePts.map((bp, idx) => ({
        x: a.curvePts![idx].x + (bp.x - a.curvePts![idx].x) * t,
        y: a.curvePts![idx].y + (bp.y - a.curvePts![idx].y) * t,
      }));
    } else if (t > 0.5) {
      n.curvePts = b.curvePts;
    }
  }
}

export function computeSpiralLayout(
  root: TaxonNode
): Map<string, LayoutNodeSnapshot> {
  const out = new Map<string, LayoutNodeSnapshot>();

  function visit(
    node: TaxonNode,
    x: number,
    y: number,
    radius: number,
    startAngle: number,
    curvePts: CurvePoint[] | null
  ): void {
    out.set(node.pathKey, { x, y, radius, angle: startAngle, curvePts });

    const k = node.children.length;
    if (k === 0) return;

    const baseScale = k === 1 ? 0.36 : Math.min(0.35, 0.72 / (k + 0.9));
    const totalSweep =
      k === 1 ? 0.85 : Math.min(Math.PI * 1.85, 0.9 + k * 0.62);
    const rStart = radius * 0.42;
    const rEnd = radius * 0.88;

    for (let i = 0; i < k; i++) {
      const child = node.children[i];
      const t = k === 1 ? 0.65 : i / (k - 1);
      const theta = startAngle + 0.35 + t * totalSweep;
      const logDist = rStart * Math.pow(rEnd / rStart, t);
      const cx = x + Math.cos(theta) * logDist;
      const cy = y + Math.sin(theta) * logDist;

      const weight =
        0.82 + 0.32 * Math.sqrt(child.speciesCount / Math.max(1, node.speciesCount));
      const childRadius = radius * baseScale * weight;

      const steps = 10;
      const pts: CurvePoint[] = [];
      for (let s = 0; s <= steps; s++) {
        const u = s / steps;
        const a =
          startAngle + (theta - startAngle) * u - Math.sin(u * Math.PI) * 0.28;
        const d = logDist * Math.pow(u, 0.92);
        pts.push({
          x: x + Math.cos(a) * d,
          y: y + Math.sin(a) * d,
        });
      }

      visit(child, cx, cy, childRadius, theta + 0.55, pts);
    }
  }

  visit(root, 0, 0, WORLD_RADIUS, -Math.PI * 0.65, null);
  return out;
}

export function computeCladogramLayout(
  root: TaxonNode
): Map<string, LayoutNodeSnapshot> {
  const out = new Map<string, LayoutNodeSnapshot>();

  const leaves: TaxonNode[] = [];
  function collectLeaves(n: TaxonNode) {
    if (n.children.length === 0) {
      leaves.push(n);
      return;
    }
    for (const c of n.children) collectLeaves(c);
  }
  collectLeaves(root);

  const leafAngle = new Map<string, number>();
  const totalLeaves = Math.max(1, leaves.length);
  leaves.forEach((leaf, idx) => {
    leafAngle.set(
      leaf.pathKey,
      -Math.PI * 0.5 + (idx / totalLeaves) * Math.PI * 2
    );
  });

  function assign(node: TaxonNode): number {
    if (node.children.length === 0) {
      const a = leafAngle.get(node.pathKey) ?? 0;
      const r = WORLD_RADIUS * 0.96;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      out.set(node.pathKey, { x, y, radius: 13, angle: a, curvePts: null });
      return a;
    }

    const childAngles = node.children.map((c) => assign(c));
    const avgAngle =
      childAngles.reduce((acc, v) => acc + v, 0) / Math.max(1, childAngles.length);

    const r = node.rankIndex === 0 ? 0 : (node.rankIndex / 8) * WORLD_RADIUS * 0.96;
    const x = Math.cos(avgAngle) * r;
    const y = Math.sin(avgAngle) * r;
    const nodeRadius =
      node.rankIndex === 0
        ? WORLD_RADIUS
        : Math.max(12, (1 - node.rankIndex / 9) * 58);

    out.set(node.pathKey, {
      x,
      y,
      radius: nodeRadius,
      angle: avgAngle,
      curvePts: null,
    });
    return avgAngle;
  }

  assign(root);

  // Build radial curved connectors from parent to child
  function buildCurves(node: TaxonNode) {
    const pSnap = out.get(node.pathKey);
    if (!pSnap) return;
    for (const c of node.children) {
      const cSnap = out.get(c.pathKey);
      if (cSnap) {
        const steps = 8;
        const pts: CurvePoint[] = [];
        const pR = Math.hypot(pSnap.x, pSnap.y);
        const cR = Math.hypot(cSnap.x, cSnap.y);
        for (let s = 0; s <= steps; s++) {
          const u = s / steps;
          const rInterp = pR + (cR - pR) * u;
          const aInterp =
            pSnap.angle + (cSnap.angle - pSnap.angle) * Math.pow(u, 0.55);
          pts.push({
            x: Math.cos(aInterp) * rInterp,
            y: Math.sin(aInterp) * rInterp,
          });
        }
        cSnap.curvePts = pts;
      }
      buildCurves(c);
    }
  }
  buildCurves(root);

  return out;
}

export function computeChronogramLayout(
  root: TaxonNode
): Map<string, LayoutNodeSnapshot> {
  const out = new Map<string, LayoutNodeSnapshot>();
  const leftX = -460;
  const rightX = 460;
  const heightSpan = 580;

  const leaves: TaxonNode[] = [];
  function collectLeaves(n: TaxonNode) {
    if (n.children.length === 0) {
      leaves.push(n);
      return;
    }
    for (const c of n.children) collectLeaves(c);
  }
  collectLeaves(root);

  const totalLeaves = Math.max(1, leaves.length);
  const leafY = new Map<string, number>();
  leaves.forEach((leaf, idx) => {
    const t = totalLeaves === 1 ? 0.5 : idx / (totalLeaves - 1);
    leafY.set(leaf.pathKey, -heightSpan * 0.5 + t * heightSpan);
  });

  function myaToX(mya: number | null, rankIndex: number): number {
    const val = mya ?? Math.max(0, 3800 - rankIndex * 450);
    // Slight sqrt compression so Cenozoic/Mesozoic are legible alongside Precambrian
    const frac = Math.sqrt(Math.max(0, Math.min(3800, val)) / 3800);
    return rightX - frac * (rightX - leftX);
  }

  function assign(node: TaxonNode): number {
    if (node.children.length === 0) {
      const y = leafY.get(node.pathKey) ?? 0;
      const x = myaToX(node.mya, node.rankIndex);
      out.set(node.pathKey, { x, y, radius: 10, angle: 0, curvePts: null });
      return y;
    }
    const ys = node.children.map((c) => assign(c));
    const avgY = ys.reduce((a, b) => a + b, 0) / Math.max(1, ys.length);
    const x = node.rankIndex === 0 ? leftX : myaToX(node.mya, node.rankIndex);
    const radius = node.rankIndex === 0 ? WORLD_RADIUS : Math.max(11, 34 - node.rankIndex * 2.5);
    out.set(node.pathKey, { x, y: avgY, radius, angle: 0, curvePts: null });
    return avgY;
  }
  assign(root);

  function buildElbowCurves(node: TaxonNode) {
    const p = out.get(node.pathKey);
    if (!p) return;
    for (const c of node.children) {
      const ch = out.get(c.pathKey);
      if (ch) {
        const midX = p.x + (ch.x - p.x) * 0.25;
        const pts: CurvePoint[] = [];
        const steps = 8;
        for (let s = 0; s <= steps; s++) {
          const u = s / steps;
          if (u < 0.35) {
            const k = u / 0.35;
            pts.push({
              x: p.x + (midX - p.x) * k,
              y: p.y + (ch.y - p.y) * k * k,
            });
          } else {
            const k = (u - 0.35) / 0.65;
            pts.push({
              x: midX + (ch.x - midX) * k,
              y: ch.y,
            });
          }
        }
        ch.curvePts = pts;
      }
      buildElbowCurves(c);
    }
  }
  buildElbowCurves(root);

  return out;
}

export function computeSunburstLayout(
  root: TaxonNode
): Map<string, LayoutNodeSnapshot> {
  const out = new Map<string, LayoutNodeSnapshot>();
  const ringStep = 36;

  function assign(
    node: TaxonNode,
    aStart: number,
    aEnd: number
  ): void {
    const midA = (aStart + aEnd) * 0.5;
    const innerR = node.rankIndex === 0 ? 0 : node.rankIndex * ringStep;
    const outerR = (node.rankIndex + 1) * ringStep;
    const midR = node.rankIndex === 0 ? 0 : (innerR + outerR) * 0.5;

    const x = Math.cos(midA) * midR;
    const y = Math.sin(midA) * midR;
    const arcSpan = Math.max(0.02, aEnd - aStart);
    const radius =
      node.rankIndex === 0
        ? WORLD_RADIUS
        : Math.max(8, Math.min(34, midR * arcSpan * 0.45));

    out.set(node.pathKey, {
      x,
      y,
      radius,
      angle: midA,
      curvePts: null,
      arcStart: aStart,
      arcEnd: aEnd,
      arcInner: innerR,
      arcOuter: outerR,
    });

    const total = Math.max(1, node.speciesCount);
    let cursor = aStart;
    for (const c of node.children) {
      const span = ((aEnd - aStart) * c.speciesCount) / total;
      assign(c, cursor, cursor + span);
      cursor += span;
    }
  }

  assign(root, -Math.PI * 0.5, Math.PI * 1.5);

  function buildArcLines(node: TaxonNode) {
    const p = out.get(node.pathKey);
    if (!p) return;
    for (const c of node.children) {
      const ch = out.get(c.pathKey);
      if (ch) {
        ch.curvePts = [
          { x: p.x, y: p.y },
          { x: (p.x + ch.x) * 0.5, y: (p.y + ch.y) * 0.5 },
          { x: ch.x, y: ch.y },
        ];
      }
      buildArcLines(c);
    }
  }
  buildArcLines(root);

  return out;
}

export function computeLayout(
  root: TaxonNode,
  mode: LayoutMode
): Map<string, LayoutNodeSnapshot> {
  switch (mode) {
    case "cladogram":
      return computeCladogramLayout(root);
    case "chronogram":
      return computeChronogramLayout(root);
    case "sunburst":
      return computeSunburstLayout(root);
    case "spiral":
    default:
      return computeSpiralLayout(root);
  }
}

export function layoutRoot(root: TaxonNode, mode: LayoutMode = "spiral"): void {
  const snaps = computeLayout(root, mode);
  const all: TaxonNode[] = [];
  const collect = (n: TaxonNode) => {
    all.push(n);
    for (const c of n.children) collect(c);
  };
  collect(root);
  applySnapshots(all, snaps);
}
