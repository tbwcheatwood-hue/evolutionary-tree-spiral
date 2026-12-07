import { DEEP_TIME_TOURS } from "../data/species";
import { isTauriRuntime, searchTaxaFts } from "../services/tauriApi";
import type { LayoutMode, TaxonNode, TaxonSearchHit } from "../types";

export interface PaletteAction {
  id: string;
  label: string;
  category: string;
  run: () => void;
}

export interface CommandPaletteDeps {
  getAllNodes: () => TaxonNode[];
  onJumpToNode: (node: TaxonNode) => void;
  onJumpToTaxonHit?: (hit: TaxonSearchHit) => void;
  onCompareNodes: (a: TaxonNode, b: TaxonNode) => void;
  onCompareHits?: (a: TaxonSearchHit, b: TaxonSearchHit) => void;
  onSwitchLayout: (mode: LayoutMode) => void;
  onToggleOverlay: (
    key: "iucn" | "paleo" | "sandbox" | "extinct" | "traits" | "reticulate"
  ) => void;
  onLaunchTour: (tourId: string) => void;
  onOpenImportExport: () => void;
  onOpenSettings: (tab?: "ai" | "packs") => void;
  onCreateWorkspace: (name: string) => void;
  onOpenChallenge?: (mode?: "mrca" | "degrees") => void;
  onToggleVideoRecord?: () => void;
}

function fuzzyScore(text: string, query: string): number {
  const t = text.toLowerCase();
  const q = query.toLowerCase().trim();
  if (!q) return 1;
  if (t.startsWith(q)) return 100;
  if (t.includes(q)) return 60;
  let qi = 0;
  for (let i = 0; i < t.length && qi < q.length; i++) {
    if (t[i] === q[qi]) qi++;
  }
  return qi === q.length ? 25 : 0;
}

export class CommandPaletteController {
  private modal = document.getElementById("commandPaletteModal")!;
  private input = document.getElementById("paletteInput") as HTMLInputElement;
  private list = document.getElementById("paletteList")!;
  private activeIndex = 0;
  private currentItems: PaletteAction[] = [];
  private debounceTimer: number | null = null;
  private latestSeq = 0;

  constructor(private deps: CommandPaletteDeps) {
    this.bindEvents();
  }

  public isOpen(): boolean {
    return !this.modal.classList.contains("hidden");
  }

  public open(): void {
    this.modal.classList.remove("hidden");
    this.input.value = "";
    this.render("");
    this.input.focus();
  }

  public close(): void {
    this.modal.classList.add("hidden");
  }

  private buildStaticActions(query: string): PaletteAction[] {
    const q = query.trim();
    const actions: PaletteAction[] = [];

    const wsMatch = q.match(/^workspace\s+(.+)$/i);
    if (wsMatch && wsMatch[1].trim().length >= 2) {
      const wsName = wsMatch[1].trim();
      actions.push({
        id: "dyn-ws",
        label: `Create workspace "${wsName}"`,
        category: "Workspace",
        run: () => this.deps.onCreateWorkspace(wsName),
      });
    }

    const staticActions: PaletteAction[] = [
      {
        id: "open-packs",
        label: "Manage Tree Packs (2.35M+ Open Tree of Life)",
        category: "Packs",
        run: () => this.deps.onOpenSettings("packs"),
      },
      {
        id: "layout-spiral",
        label: "Layout: Logarithmic Spiral",
        category: "Layout",
        run: () => this.deps.onSwitchLayout("spiral"),
      },
      {
        id: "layout-cladogram",
        label: "Layout: Radial Cladogram",
        category: "Layout",
        run: () => this.deps.onSwitchLayout("cladogram"),
      },
      {
        id: "layout-chronogram",
        label: "Layout: Linear Chronogram",
        category: "Layout",
        run: () => this.deps.onSwitchLayout("chronogram"),
      },
      {
        id: "layout-sunburst",
        label: "Layout: Sunburst / Icicle",
        category: "Layout",
        run: () => this.deps.onSwitchLayout("sunburst"),
      },
      {
        id: "layout-helix3d",
        label: "Layout: 3D Time-Helix (Cone of Life)",
        category: "Layout",
        run: () => this.deps.onSwitchLayout("helix3d"),
      },
      {
        id: "tog-reticulate",
        label: "Toggle Reticulate Evolution Web (Endosymbiosis / HGT / Hybridization)",
        category: "Overlay",
        run: () => this.deps.onToggleOverlay("reticulate"),
      },
      {
        id: "challenge-mrca",
        label: "Play Deep Time Challenge: MRCA Sniper",
        category: "Challenge",
        run: () => this.deps.onOpenChallenge?.("mrca"),
      },
      {
        id: "challenge-degrees",
        label: "Play Deep Time Challenge: 6 Degrees of Evolution",
        category: "Challenge",
        run: () => this.deps.onOpenChallenge?.("degrees"),
      },
      {
        id: "record-video",
        label: "Toggle 60 FPS Video Recording",
        category: "Export",
        run: () => this.deps.onToggleVideoRecord?.(),
      },
      {
        id: "tog-iucn",
        label: "Toggle IUCN Conservation Overlay",
        category: "Overlay",
        run: () => this.deps.onToggleOverlay("iucn"),
      },
      {
        id: "tog-paleo",
        label: "Toggle Paleo-Map Drawer",
        category: "Overlay",
        run: () => this.deps.onToggleOverlay("paleo"),
      },
      {
        id: "tog-sandbox",
        label: "Toggle What-If Extinction Sandbox",
        category: "Overlay",
        run: () => this.deps.onToggleOverlay("sandbox"),
      },
      {
        id: "tog-extinct",
        label: "Toggle Extinct Branches",
        category: "Overlay",
        run: () => this.deps.onToggleOverlay("extinct"),
      },
      {
        id: "tog-traits",
        label: "Toggle Synapomorphy Trait Badges",
        category: "Overlay",
        run: () => this.deps.onToggleOverlay("traits"),
      },
      {
        id: "imp-exp",
        label: "Import Newick / JSON or Export SVG / PNG",
        category: "Data",
        run: () => this.deps.onOpenImportExport(),
      },
      {
        id: "settings",
        label: "Open AI Router & TTS Settings",
        category: "Settings",
        run: () => this.deps.onOpenSettings("ai"),
      },
      ...DEEP_TIME_TOURS.map((t) => ({
        id: `tour-${t.id}`,
        label: `Tour: ${t.title}`,
        category: "Tour",
        run: () => this.deps.onLaunchTour(t.id),
      })),
    ];

    for (const sa of staticActions) {
      if (fuzzyScore(`${sa.category} ${sa.label}`, q) > 0) {
        actions.push(sa);
      }
    }

    return actions;
  }

  private render(query: string): void {
    const q = query.trim();
    const actions = this.buildStaticActions(q);

    // Local compare fallback if not Tauri or immediate match exists
    const cmpMatch = q.match(/^compare\s+(\S+)\s+(.+)$/i);
    if (cmpMatch && !isTauriRuntime()) {
      const nodes = this.deps.getAllNodes();
      const aTerm = cmpMatch[1].toLowerCase();
      const bTerm = cmpMatch[2].toLowerCase();
      const nodeA = nodes.find(
        (n) =>
          n.name.toLowerCase().includes(aTerm) ||
          n.common.toLowerCase().includes(aTerm)
      );
      const nodeB = nodes.find(
        (n) =>
          n.name.toLowerCase().includes(bTerm) ||
          n.common.toLowerCase().includes(bTerm)
      );
      if (nodeA && nodeB) {
        actions.unshift({
          id: "dyn-compare",
          label: `Compare ${nodeA.name} vs ${nodeB.name}`,
          category: "Compare",
          run: () => this.deps.onCompareNodes(nodeA, nodeB),
        });
      }
    }

    if (!isTauriRuntime()) {
      const nodes = this.deps.getAllNodes();
      const taxonMatches = nodes
        .map((n) => ({
          node: n,
          score: Math.max(
            fuzzyScore(n.name, q),
            n.common ? fuzzyScore(n.common, q) : 0
          ),
        }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 12);

      for (const m of taxonMatches) {
        actions.push({
          id: `taxon-${m.node.pathKey}`,
          label: m.node.common
            ? `${m.node.name} (${m.node.common})`
            : m.node.name,
          category: m.node.rank,
          run: () => this.deps.onJumpToNode(m.node),
        });
      }
      this.paintItems(actions.slice(0, 18));
      return;
    }

    // Immediate paint with static actions while FTS5 runs (80ms debounced)
    this.paintItems(actions.slice(0, 14));
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = window.setTimeout(() => {
      this.debounceTimer = null;
      void this.augmentWithFts(q);
    }, 80);
  }

  private async augmentWithFts(q: string): Promise<void> {
    const seq = ++this.latestSeq;
    const actions = this.buildStaticActions(q);

    try {
      const cmpMatch = q.match(/^compare\s+(\S+)\s+(.+)$/i);
      if (cmpMatch) {
        const [hitsA, hitsB] = await Promise.all([
          searchTaxaFts(cmpMatch[1], 1),
          searchTaxaFts(cmpMatch[2], 1),
        ]);
        if (seq !== this.latestSeq) return;
        if (hitsA[0] && hitsB[0] && this.deps.onCompareHits) {
          const a = hitsA[0];
          const b = hitsB[0];
          actions.unshift({
            id: `dyn-cmp-${a.id}-${b.id}`,
            label: `Compare ${a.scientific_name} vs ${b.scientific_name}`,
            category: "MRCA",
            run: () => this.deps.onCompareHits?.(a, b),
          });
        }
      }

      if (q.length > 0 && !cmpMatch && !q.toLowerCase().startsWith("workspace ")) {
        const hits = await searchTaxaFts(q, 12);
        if (seq !== this.latestSeq) return;
        for (const h of hits) {
          const countLabel =
            h.leaf_count > 1 ? ` · ${h.leaf_count.toLocaleString()} spp.` : "";
          actions.push({
            id: `fts-${h.id}`,
            label: h.common_name
              ? `${h.scientific_name} (${h.common_name})${countLabel}`
              : `${h.scientific_name}${countLabel}`,
            category: h.extinct ? `${h.rank} †` : h.rank,
            run: () => {
              if (this.deps.onJumpToTaxonHit) {
                this.deps.onJumpToTaxonHit(h);
              }
            },
          });
        }
      }
      this.paintItems(actions.slice(0, 18));
    } catch {
      // Fallback already painted
    }
  }

  private paintItems(items: PaletteAction[]): void {
    this.currentItems = items;
    this.activeIndex = 0;
    this.list.innerHTML = "";

    if (this.currentItems.length === 0) {
      const empty = document.createElement("div");
      empty.className = "palette-empty";
      empty.textContent = "No matching commands or taxa";
      this.list.appendChild(empty);
      return;
    }

    this.currentItems.forEach((item, idx) => {
      const row = document.createElement("button");
      row.className = "palette-item" + (idx === 0 ? " active" : "");

      const lbl = document.createElement("span");
      lbl.textContent = item.label;

      const cat = document.createElement("span");
      cat.className = "search-item-rank";
      cat.textContent = item.category;

      row.appendChild(lbl);
      row.appendChild(cat);
      row.onclick = () => {
        this.close();
        item.run();
      };
      this.list.appendChild(row);
    });
  }

  private bindEvents(): void {
    this.modal.addEventListener("click", (e) => {
      if (e.target === this.modal) this.close();
    });

    this.input.addEventListener("input", () => this.render(this.input.value));

    this.input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        this.close();
        return;
      }
      if (this.currentItems.length === 0) return;

      if (e.key === "ArrowDown") {
        e.preventDefault();
        this.activeIndex = (this.activeIndex + 1) % this.currentItems.length;
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        this.activeIndex =
          (this.activeIndex - 1 + this.currentItems.length) %
          this.currentItems.length;
      } else if (e.key === "Enter") {
        e.preventDefault();
        const item = this.currentItems[this.activeIndex];
        if (item) {
          this.close();
          item.run();
        }
        return;
      }

      Array.from(this.list.children).forEach((el, i) => {
        el.classList.toggle("active", i === this.activeIndex);
      });
    });
  }
}
