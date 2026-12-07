import { CLADE_COLORS, CLADE_NOTES, RANKS } from "../data/species";
import type { LineageRank, MrcaResult, SpeciesRecord, TaxonNode } from "../types";

export interface BuiltTree {
  root: TaxonNode;
  allNodes: TaxonNode[];
  customSpeciesCount: number;
}

export function buildTree(speciesList: SpeciesRecord[]): BuiltTree {
  let nextId = 1;

  function createNode(
    name: string,
    pathKey: string,
    rankIndex: number,
    parent: TaxonNode | null,
    extra: Partial<
      Pick<TaxonNode, "common" | "mya" | "fact" | "isCustom" | "extinct">
    > = {}
  ): TaxonNode {
    return {
      id: nextId++,
      name,
      pathKey,
      rankIndex,
      rank: RANKS[rankIndex],
      parent,
      children: [],
      childMap: new Map<string, TaxonNode>(),
      common: extra.common ?? "",
      mya: extra.mya ?? null,
      fact: extra.fact ?? CLADE_NOTES[name] ?? "",
      speciesCount: 0,
      color: "#a78bfa",
      isCustom: Boolean(extra.isCustom),
      hasCustom: Boolean(extra.isCustom),
      extinct: Boolean(extra.extinct),
      x: 0,
      y: 0,
      radius: 1,
      angle: 0,
      curvePts: null,
    };
  }

  const root = createNode("LUCA", "LUCA", 0, null, {
    common: "Last Universal Common Ancestor",
    mya: 3800,
    fact: CLADE_NOTES["LUCA"],
  });

  const allNodes: TaxonNode[] = [root];
  let customSpeciesCount = 0;

  for (const row of speciesList) {
    if (row.isCustom) customSpeciesCount++;
    const path = [
      row.domain,
      row.kingdom,
      row.phylum,
      row.class,
      row.order,
      row.family,
      row.genus,
      row.species,
    ];
    let curr = root;
    for (let i = 0; i < path.length; i++) {
      const label = path[i];
      const rIdx = i + 1;
      let child = curr.childMap.get(label);
      if (!child) {
        const isSpecies = rIdx === 8;
        const pathKey = `${curr.pathKey}/${label}`;
        child = createNode(
          label,
          pathKey,
          rIdx,
          curr,
          isSpecies
            ? {
                common: row.common,
                mya: row.mya,
                fact: row.fact,
                isCustom: Boolean(row.isCustom),
                extinct: Boolean(row.extinct),
              }
            : {}
        );
        curr.childMap.set(label, child);
        curr.children.push(child);
        allNodes.push(child);
      }
      curr = child;
    }
  }

  function finalizeStats(node: TaxonNode, inheritedColor: string): void {
    const col = CLADE_COLORS[node.name] || inheritedColor;
    node.color = col;

    if (node.children.length === 0) {
      node.speciesCount = 1;
      node.hasCustom = node.isCustom;
      return;
    }

    let sum = 0;
    let maxMya = 0;
    let anyCustom = node.isCustom;
    let allChildrenExtinct = true;

    for (const c of node.children) {
      finalizeStats(c, col);
      sum += c.speciesCount;
      if (c.mya !== null && c.mya > maxMya) maxMya = c.mya;
      if (c.hasCustom) anyCustom = true;
      if (!c.extinct) allChildrenExtinct = false;
    }

    node.speciesCount = sum;
    node.hasCustom = anyCustom;
    node.extinct = allChildrenExtinct && node.children.length > 0;

    if (node.mya === null) {
      const rankBump = (8 - node.rankIndex) * 45;
      node.mya = Math.min(3700, Math.round(maxMya + rankBump));
    }
    if (!node.fact) {
      node.fact = `Taxonomic ${node.rank.toLowerCase()} containing ${node.speciesCount} species in this explorer across ${node.children.length} ${
        node.children.length === 1 ? "branch" : "branches"
      }.`;
    }

    node.children.sort((a, b) => b.speciesCount - a.speciesCount);
  }

  finalizeStats(root, "#a78bfa");

  return { root, allNodes, customSpeciesCount };
}

export function getLineage(node: TaxonNode): TaxonNode[] {
  const lineage: TaxonNode[] = [];
  let cur: TaxonNode | null = node;
  while (cur) {
    lineage.unshift(cur);
    cur = cur.parent;
  }
  return lineage;
}

export function getLineagePayload(node: TaxonNode): LineageRank[] {
  return getLineage(node).map((n) => ({
    rank: n.rank,
    name: n.name,
  }));
}

export function findMrca(a: TaxonNode, b: TaxonNode): MrcaResult {
  const linA = getLineage(a);
  const linB = getLineage(b);
  let i = 0;
  while (i < linA.length && i < linB.length && linA[i] === linB[i]) {
    i++;
  }
  const mrcaIdx = Math.max(0, i - 1);
  const mrca = linA[mrcaIdx];
  return {
    mrca,
    pathAFromMrca: linA.slice(mrcaIdx),
    pathBFromMrca: linB.slice(mrcaIdx),
    divergenceMya: mrca.mya,
  };
}

export function findNodeByPathKey(
  allNodes: TaxonNode[],
  pathKey: string
): TaxonNode | undefined {
  return allNodes.find((n) => n.pathKey === pathKey);
}

export function findNodeByName(
  allNodes: TaxonNode[],
  name: string
): TaxonNode | undefined {
  const target = name.trim().toLowerCase();
  return (
    allNodes.find((n) => n.name.toLowerCase() === target) ??
    allNodes.find((n) => n.common.toLowerCase() === target)
  );
}
