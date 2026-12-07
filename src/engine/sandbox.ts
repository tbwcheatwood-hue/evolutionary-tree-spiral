import type { SandboxState, SandboxStats, SpeculativeBranch, TaxonNode } from "../types";

export function isNodePruned(node: TaxonNode, sandbox: SandboxState): boolean {
  if (!sandbox.active) return false;
  let cur: TaxonNode | null = node;
  while (cur) {
    if (sandbox.prunedPathKeys.has(cur.pathKey)) return true;
    cur = cur.parent;
  }
  return false;
}

export function computeSandboxStats(
  root: TaxonNode | null,
  sandbox: SandboxState
): SandboxStats {
  if (!root) {
    return {
      totalSpecies: 0,
      lostSpecies: 0,
      lostPct: 0,
      prunedCladeCount: 0,
      survivingSisters: [],
    };
  }

  let totalSpecies = 0;
  let lostSpecies = 0;
  const sisterSet = new Set<string>();

  function walk(node: TaxonNode, ancestorPruned: boolean) {
    const prunedHere = ancestorPruned || sandbox.prunedPathKeys.has(node.pathKey);
    if (node.children.length === 0) {
      totalSpecies += 1;
      if (prunedHere) lostSpecies += 1;
      return;
    }
    for (const c of node.children) {
      if (!prunedHere && !sandbox.prunedPathKeys.has(c.pathKey) && c.rankIndex >= 1 && c.rankIndex <= 4) {
        sisterSet.add(c.name);
      }
      walk(c, prunedHere);
    }
  }

  walk(root, false);
  const lostPct =
    totalSpecies > 0 ? Math.round((lostSpecies / totalSpecies) * 1000) / 10 : 0;

  return {
    totalSpecies,
    lostSpecies,
    lostPct,
    prunedCladeCount: sandbox.prunedPathKeys.size,
    survivingSisters: Array.from(sisterSet).slice(0, 14),
  };
}

export function positionSpeculativeBranches(
  allNodes: TaxonNode[],
  raw: Omit<SpeculativeBranch, "parentPathKey" | "x" | "y" | "radius">[]
): SpeculativeBranch[] {
  const placed: SpeculativeBranch[] = [];
  raw.forEach((item, idx) => {
    const parent =
      allNodes.find(
        (n) => n.name.toLowerCase() === item.parent_clade.trim().toLowerCase()
      ) ?? allNodes[0];
    if (!parent) return;

    const angle = parent.angle + 0.55 + idx * 0.68;
    const dist = Math.max(24, parent.radius * 0.58);
    placed.push({
      ...item,
      parentPathKey: parent.pathKey,
      x: parent.x + Math.cos(angle) * dist,
      y: parent.y + Math.sin(angle) * dist,
      radius: Math.max(8, parent.radius * 0.24),
    });
  });
  return placed;
}
