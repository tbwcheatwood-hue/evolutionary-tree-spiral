import type { CurvePoint, TaxonNode } from "../types";

export const WORLD_RADIUS = 320;

export function layoutTree(
  node: TaxonNode,
  x: number,
  y: number,
  radius: number,
  startAngle: number
): void {
  node.x = x;
  node.y = y;
  node.radius = radius;
  node.angle = startAngle;

  const k = node.children.length;
  if (k === 0) return;

  const baseScale = k === 1 ? 0.36 : Math.min(0.35, 0.72 / (k + 0.9));
  const totalSweep = k === 1 ? 0.85 : Math.min(Math.PI * 1.85, 0.9 + k * 0.62);
  const rStart = radius * 0.42;
  const rEnd = radius * 0.88;

  for (let i = 0; i < k; i++) {
    const child = node.children[i];
    const t = k === 1 ? 0.65 : i / (k - 1);
    const theta = startAngle + 0.35 + t * totalSweep;

    const logDist = rStart * Math.pow(rEnd / rStart, t);
    const cx = x + Math.cos(theta) * logDist;
    const cy = y + Math.sin(theta) * logDist;

    const weight = 0.82 + 0.32 * Math.sqrt(child.speciesCount / node.speciesCount);
    const childRadius = radius * baseScale * weight;

    const steps = 10;
    const pts: CurvePoint[] = [];
    for (let s = 0; s <= steps; s++) {
      const u = s / steps;
      const a = startAngle + (theta - startAngle) * u - Math.sin(u * Math.PI) * 0.28;
      const d = logDist * Math.pow(u, 0.92);
      pts.push({
        x: x + Math.cos(a) * d,
        y: y + Math.sin(a) * d,
      });
    }
    child.curvePts = pts;

    layoutTree(child, cx, cy, childRadius, theta + 0.55);
  }
}

export function layoutRoot(root: TaxonNode): void {
  layoutTree(root, 0, 0, WORLD_RADIUS, -Math.PI * 0.65);
}
