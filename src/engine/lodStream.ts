import { CLADE_COLORS, RANKS } from "../data/species";
import { queryLodViewport } from "../services/tauriApi";
import type {
  CurvePoint,
  IucnCode,
  LayoutMode,
  LodNodeDto,
  LodViewportBatch,
  PackInfo,
  RankName,
  TaxonNode,
} from "../types";

const MAX_LRU_NODES = 15_000;

function normalizeRank(raw: string, depth: number): [RankName, number] {
  const lower = raw.trim().toLowerCase();
  const idx = RANKS.findIndex((r) => r.toLowerCase() === lower);
  if (idx >= 0) return [RANKS[idx], idx];
  const clamped = Math.max(0, Math.min(RANKS.length - 1, depth));
  return [RANKS[clamped], clamped];
}

function buildOrganicCurve(
  parent: TaxonNode,
  childX: number,
  childY: number,
  angle: number,
  layout: LayoutMode
): CurvePoint[] {
  if (layout === "cladogram" || layout === "chronogram") {
    const midX = parent.x + (childX - parent.x) * 0.35;
    return [
      { x: parent.x, y: parent.y },
      { x: midX, y: parent.y },
      { x: midX, y: childY },
      { x: childX, y: childY },
    ];
  }
  const dx = childX - parent.x;
  const dy = childY - parent.y;
  const dist = Math.hypot(dx, dy);
  const ctrl1X = parent.x + Math.cos(parent.angle) * dist * 0.32;
  const ctrl1Y = parent.y + Math.sin(parent.angle) * dist * 0.32;
  const ctrl2X = childX - Math.cos(angle) * dist * 0.32;
  const ctrl2Y = childY - Math.sin(angle) * dist * 0.32;

  const pts: CurvePoint[] = [];
  const steps = 6;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    pts.push({
      x:
        mt * mt * mt * parent.x +
        3 * mt * mt * t * ctrl1X +
        3 * mt * t * t * ctrl2X +
        t * t * t * childX,
      y:
        mt * mt * mt * parent.y +
        3 * mt * mt * t * ctrl1Y +
        3 * mt * t * t * ctrl2Y +
        t * t * t * childY,
    });
  }
  return pts;
}

export function buildTreeFromLodBatch(
  batch: LodViewportBatch,
  layout: LayoutMode
): { root: TaxonNode; allNodes: TaxonNode[]; byTaxonId: Map<number, TaxonNode> } {
  const byTaxonId = new Map<number, TaxonNode>();
  const allNodes: TaxonNode[] = [];
  const dtoMap = new Map<number, LodNodeDto>();

  for (const dto of batch.nodes) {
    dtoMap.set(dto.id, dto);
    const [rankName, rankIdx] = normalizeRank(dto.rank, dto.depth);
    const node: TaxonNode = {
      id: dto.id,
      taxonId: dto.id,
      ottId: dto.ott_id,
      name: dto.scientific_name,
      pathKey: String(dto.id),
      rankIndex: rankIdx,
      rank: rankName,
      parent: null,
      children: [],
      childMap: new Map(),
      common: dto.common_name ?? "",
      mya: Number.isFinite(dto.divergence_mya) ? dto.divergence_mya : null,
      fact:
        dto.summary ??
        `${rankName} ${dto.scientific_name} (${dto.leaf_count.toLocaleString()} descendant taxa).`,
      speciesCount: Math.max(1, dto.leaf_count),
      color: CLADE_COLORS[dto.scientific_name] ?? "#a78bfa",
      isCustom: dto.is_custom,
      hasCustom: dto.is_custom,
      extinct: dto.extinct,
      iucnStatus: (dto.iucn_status as IucnCode | null) ?? null,
      isBud: dto.is_bud,
      hiddenSpeciesCount: dto.hidden_species_count,
      x: dto.x,
      y: dto.y,
      radius: dto.radius,
      angle: dto.angle,
      curvePts: null,
      arcStart: dto.arc_start ?? undefined,
      arcEnd: dto.arc_end ?? undefined,
      arcInner: dto.arc_inner ?? undefined,
      arcOuter: dto.arc_outer ?? undefined,
    };
    byTaxonId.set(dto.id, node);
    allNodes.push(node);
  }

  let root: TaxonNode | null = null;
  for (const dto of batch.nodes) {
    const node = byTaxonId.get(dto.id)!;
    if (dto.parent_id !== null && byTaxonId.has(dto.parent_id)) {
      const p = byTaxonId.get(dto.parent_id)!;
      node.parent = p;
      p.children.push(node);
      p.childMap.set(node.name, node);
    } else if (!root || dto.depth < root.rankIndex) {
      root = node;
    }
  }

  if (!root && allNodes.length > 0) {
    root = allNodes[0];
  }
  if (!root) {
    throw new Error("LOD batch returned 0 nodes");
  }

  // Assign inherited clade colors, hierarchical pathKeys, and organic curves in BFS order
  const queue: TaxonNode[] = [root];
  root.pathKey = root.name;
  root.color = CLADE_COLORS[root.name] ?? "#a78bfa";

  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    for (const child of cur.children) {
      child.pathKey = `${cur.pathKey}>${child.name}`;
      if (CLADE_COLORS[child.name]) {
        child.color = CLADE_COLORS[child.name];
      } else if (cur.rankIndex > 0) {
        child.color = cur.color;
      }
      if (child.isCustom) {
        let p: TaxonNode | null = cur;
        while (p) {
          p.hasCustom = true;
          p = p.parent;
        }
      }
      child.curvePts = buildOrganicCurve(cur, child.x, child.y, child.angle, layout);
      queue.push(child);
    }
  }

  return { root, allNodes, byTaxonId };
}

export interface LodStreamCallbacks {
  onBatchApplied: (
    root: TaxonNode,
    allNodes: TaxonNode[],
    pack: PackInfo,
    truncated: boolean
  ) => void;
  onEvict?: (evicted: LodNodeDto) => void;
  onError?: (err: unknown) => void;
}

export class LodStreamController {
  private lruCache = new Map<number, LodNodeDto>();
  private debounceTimer: number | null = null;
  private inflight = false;
  private pendingImmediate = false;
  private latestSeq = 0;
  private lastAppliedSeq = 0;
  private lastParams: {
    layout: LayoutMode;
    camX: number;
    camY: number;
    viewportW: number;
    viewportH: number;
    zoom: number;
    maxMya?: number;
    showExtinct: boolean;
    focusNodeId: number | null;
    compareIds: number[];
    tourTaxonNames: string[];
  } | null = null;

  constructor(private callbacks: LodStreamCallbacks) {}

  public clearCache(): void {
    for (const node of this.lruCache.values()) {
      this.callbacks.onEvict?.(node);
    }
    this.lruCache.clear();
  }

  public getCacheSize(): number {
    return this.lruCache.size;
  }

  private upsertLru(nodes: LodNodeDto[]): void {
    for (const n of nodes) {
      if (this.lruCache.has(n.id)) {
        this.lruCache.delete(n.id);
      }
      this.lruCache.set(n.id, n);
    }
    while (this.lruCache.size > MAX_LRU_NODES) {
      const oldestKey = this.lruCache.keys().next().value;
      if (oldestKey === undefined) break;
      const evicted = this.lruCache.get(oldestKey);
      this.lruCache.delete(oldestKey);
      if (evicted) {
        this.callbacks.onEvict?.(evicted);
      }
    }
  }

  public scheduleViewportQuery(
    params: NonNullable<LodStreamController["lastParams"]>,
    immediate = false
  ): void {
    this.lastParams = params;

    if (immediate) {
      if (this.debounceTimer !== null) {
        window.clearTimeout(this.debounceTimer);
        this.debounceTimer = null;
      }
      void this.flushQuery();
      return;
    }

    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = window.setTimeout(() => {
      this.debounceTimer = null;
      void this.flushQuery();
    }, 65);
  }

  private async flushQuery(): Promise<void> {
    if (!this.lastParams) return;
    if (this.inflight) {
      this.pendingImmediate = true;
      return;
    }
    this.inflight = true;
    const seq = ++this.latestSeq;
    const p = this.lastParams;

    try {
      const batch = await queryLodViewport({
        request_id: seq,
        layout: p.layout,
        cam_x: p.camX,
        cam_y: p.camY,
        viewport_w: p.viewportW,
        viewport_h: p.viewportH,
        zoom: p.zoom,
        max_mya: p.maxMya,
        show_extinct: p.showExtinct,
        focus_node_id: p.focusNodeId,
        compare_ids: p.compareIds,
        tour_taxon_names: p.tourTaxonNames,
        node_budget: 3500,
      });
      const responseSeq = batch.request_id || seq;
      if (seq !== this.latestSeq || responseSeq < this.lastAppliedSeq) return;
      this.lastAppliedSeq = responseSeq;
      this.upsertLru(batch.nodes);
      const { root, allNodes } = buildTreeFromLodBatch(batch, p.layout);
      this.callbacks.onBatchApplied(
        root,
        allNodes,
        batch.pack,
        batch.truncated_by_budget
      );
    } catch (err) {
      this.callbacks.onError?.(err);
    } finally {
      this.inflight = false;
      if (this.pendingImmediate) {
        this.pendingImmediate = false;
        void this.flushQuery();
      }
    }
  }
}
