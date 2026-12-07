import { appState } from "../state";
import type { IucnCode, SpeciesRecord, TaxonNode } from "../types";
import { BASELINE_IUCN, IUCN_COLORS } from "./species";

/**
 * Minimal Newick parser turning leaf names and optional branch lengths into
 * 8-rank SpeciesRecord entries under Eukarya / Imported so imported trees
 * render seamlessly alongside or instead of baseline clades.
 */
export function parseNewickToSpecies(newick: string): SpeciesRecord[] {
  const cleaned = newick.trim().replace(/;$/, "");
  if (!cleaned) {
    throw new Error("Empty Newick input");
  }

  interface NwNode {
    name: string;
    length: number | null;
    children: NwNode[];
  }

  let i = 0;
  function skipWs() {
    while (i < cleaned.length && /\s/.test(cleaned[i])) i++;
  }

  function readLabel(): string {
    skipWs();
    if (cleaned[i] === "'" || cleaned[i] === '"') {
      const q = cleaned[i++];
      let s = "";
      while (i < cleaned.length && cleaned[i] !== q) s += cleaned[i++];
      if (cleaned[i] === q) i++;
      return s.trim();
    }
    let s = "";
    while (i < cleaned.length && !/[,():;\s]/.test(cleaned[i])) {
      s += cleaned[i++];
    }
    return s.replace(/_/g, " ").trim();
  }

  function readLength(): number | null {
    skipWs();
    if (cleaned[i] !== ":") return null;
    i++;
    skipWs();
    let num = "";
    while (i < cleaned.length && /[0-9eE.+\-]/.test(cleaned[i])) {
      num += cleaned[i++];
    }
    const parsed = Number(num);
    return Number.isFinite(parsed) ? parsed : null;
  }

  function parseNode(): NwNode {
    skipWs();
    const children: NwNode[] = [];
    if (cleaned[i] === "(") {
      i++;
      while (true) {
        children.push(parseNode());
        skipWs();
        if (cleaned[i] === ",") {
          i++;
          continue;
        }
        if (cleaned[i] === ")") {
          i++;
          break;
        }
        throw new Error(`Unexpected Newick token at index ${i}`);
      }
    }
    const name = readLabel();
    const length = readLength();
    return { name, length, children };
  }

  const root = parseNode();
  const out: SpeciesRecord[] = [];
  let leafIdx = 1;

  function walk(node: NwNode, path: string[], cumAge: number) {
    const label = node.name || `Clade_${leafIdx}`;
    const nextPath = node.name ? [...path, label] : path;
    if (node.children.length === 0) {
      const rawName = node.name || `Imported taxon_${leafIdx++}`;
      const words = rawName.split(/\s+/).filter(Boolean);
      const genus = words[0] || "Imported";
      const binomial = words.length >= 2 ? words.slice(0, 2).join(" ") : `${genus} sp.${leafIdx}`;
      const ranks = [
        "Eukarya",
        nextPath[0] || "Imported",
        nextPath[1] || "NewickPhylum",
        nextPath[2] || "NewickClass",
        nextPath[3] || "NewickOrder",
        nextPath[4] || "NewickFamily",
        genus,
        binomial,
      ];
      out.push({
        domain: ranks[0],
        kingdom: ranks[1],
        phylum: ranks[2],
        class: ranks[3],
        order: ranks[4],
        family: ranks[5],
        genus: ranks[6],
        species: ranks[7],
        common: rawName,
        mya: Math.max(1, Math.round((node.length ?? Math.max(5, 120 - cumAge)) * 10) / 10),
        fact: `Imported via Newick tree notation (path: ${nextPath.join(" → ") || binomial}).`,
        isCustom: true,
      });
      return;
    }
    for (const c of node.children) {
      walk(c, nextPath, cumAge + (node.length ?? 10));
    }
  }

  walk(root, [], 0);
  if (out.length === 0) {
    throw new Error("No leaf taxa found in Newick string");
  }
  return out;
}

export function parseJsonSpecies(jsonText: string): SpeciesRecord[] {
  const parsed: unknown = JSON.parse(jsonText);
  const arr = Array.isArray(parsed)
    ? parsed
    : typeof parsed === "object" && parsed !== null && Array.isArray((parsed as { species?: unknown }).species)
      ? (parsed as { species: unknown[] }).species
      : null;
  if (!arr) {
    throw new Error("JSON must be an array of 8-rank species records or { species: [...] }");
  }
  const records: SpeciesRecord[] = [];
  for (const item of arr) {
    if (typeof item !== "object" || item === null) continue;
    const obj = item as Record<string, unknown>;
    const species = String(obj.species ?? "").trim();
    if (!species) continue;
    records.push({
      domain: String(obj.domain ?? "Eukarya").trim() || "Eukarya",
      kingdom: String(obj.kingdom ?? "Imported").trim() || "Imported",
      phylum: String(obj.phylum ?? "ImportedPhylum").trim() || "ImportedPhylum",
      class: String(obj.class ?? "ImportedClass").trim() || "ImportedClass",
      order: String(obj.order ?? "ImportedOrder").trim() || "ImportedOrder",
      family: String(obj.family ?? "ImportedFamily").trim() || "ImportedFamily",
      genus: String(obj.genus ?? (species.split(/\s+/)[0] || "Imported")).trim(),
      species,
      common: String(obj.common ?? species).trim(),
      mya: Number(obj.mya ?? 25),
      fact: String(obj.fact ?? "Imported species record.").trim(),
      isCustom: true,
    });
  }
  if (records.length === 0) {
    throw new Error("No valid species records found in JSON");
  }
  return records;
}

export function exportTreeSvg(root: TaxonNode, width = 1440, height = 900): string {
  // Iterative BFS/stack collection (zero recursion)
  const nodes: TaxonNode[] = [];
  const stack: TaxonNode[] = [root];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    nodes.push(cur);
    for (let i = cur.children.length - 1; i >= 0; i--) {
      stack.push(cur.children[i]);
    }
  }

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const n of nodes) {
    minX = Math.min(minX, n.x - n.radius);
    maxX = Math.max(maxX, n.x + n.radius);
    minY = Math.min(minY, n.y - n.radius);
    maxY = Math.max(maxY, n.y + n.radius);
  }
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  const scale = Math.min((width - 80) / spanX, (height - 80) / spanY);
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const tx = (wx: number) => (wx - cx) * scale + width * 0.5;
  const ty = (wy: number) => (wy - cy) * scale + height * 0.5;

  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  const nodeColor = (n: TaxonNode): string => {
    if (appState.showIucnOverlay) {
      const code = (appState.conservationMap.get(n.name.toLowerCase())?.iucn_status ||
        n.iucnStatus ||
        BASELINE_IUCN[n.name] ||
        "") as IucnCode;
      if (code && IUCN_COLORS[code]) return IUCN_COLORS[code];
    }
    return n.color;
  };

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect width="100%" height="100%" fill="#080a0f"/>`,
  ];

  for (const n of nodes) {
    const col = nodeColor(n);
    if (n.parent) {
      if (n.curvePts && n.curvePts.length >= 2) {
        const d = n.curvePts
          .map((p, idx) => `${idx === 0 ? "M" : "L"}${tx(p.x).toFixed(1)},${ty(p.y).toFixed(1)}`)
          .join(" ");
        parts.push(`<path d="${d}" fill="none" stroke="${col}" stroke-opacity="0.55" stroke-width="${Math.max(0.6, Math.min(3.5, n.radius * scale * 0.04)).toFixed(2)}"/>`);
      } else {
        parts.push(`<line x1="${tx(n.parent.x).toFixed(1)}" y1="${ty(n.parent.y).toFixed(1)}" x2="${tx(n.x).toFixed(1)}" y2="${ty(n.y).toFixed(1)}" stroke="${col}" stroke-opacity="0.5" stroke-width="1"/>`);
      }
    }
  }

  for (const n of nodes) {
    const col = nodeColor(n);
    const r = Math.max(1.5, Math.min(10, n.radius * scale * 0.08));
    const px = tx(n.x).toFixed(1);
    const py = ty(n.y).toFixed(1);
    parts.push(`<circle cx="${px}" cy="${py}" r="${r.toFixed(1)}" fill="${n.children.length === 0 && !n.isBud ? "#f8fafc" : col}"/>`);
    if (n.isBud && (n.hiddenSpeciesCount ?? n.speciesCount) > 1) {
      parts.push(`<circle cx="${px}" cy="${py}" r="${(r + 3.5).toFixed(1)}" fill="none" stroke="${col}" stroke-dasharray="2.5 2.5" stroke-opacity="0.8"/>`);
    }
    if (n.rankIndex <= 2 || n.children.length === 0 || n.isBud) {
      const lbl =
        n.isBud && (n.hiddenSpeciesCount ?? n.speciesCount) > 1
          ? `${n.name} · ${(n.hiddenSpeciesCount ?? n.speciesCount).toLocaleString()} spp.`
          : n.name;
      parts.push(`<text x="${px}" y="${(Number(py) - r - 3).toFixed(1)}" font-family="sans-serif" font-size="${n.rankIndex <= 2 ? 12 : 8}" fill="#e6edf3" text-anchor="middle">${esc(lbl)}</text>`);
    }
  }

  parts.push("</svg>");
  return parts.join("\n");
}

export function triggerDownload(filename: string, mimeType: string, content: string | Blob): void {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
