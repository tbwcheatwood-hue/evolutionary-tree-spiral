import {
  BASELINE_IUCN,
  IUCN_COLORS,
  IUCN_LABELS,
  RANKS,
  SYNAPOMORPHY_TRAITS,
} from "../data/species";
import { getLineage } from "../engine/tree";
import {
  compareMolecularMarkers,
  getTaxonChildren,
  getTaxonSilhouette,
  importFastaSequences,
  loadFieldNote,
  resolveTaxonMetadata,
  saveFieldNote,
} from "../services/tauriApi";
import { appState, notifyState, updateSandbox } from "../state";
import type { IucnCode, TaxonNode, TaxonRow } from "../types";
import type { AiPanel } from "./aiPanel";
import { showToast } from "./toast";

type DetailTab = "ai" | "molecular" | "notes";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export class DetailsPanelController {
  private panel = document.getElementById("detailsPanel")!;
  private reopenBtn = document.getElementById("reopenPanelBtn")!;
  private closeBtn = document.getElementById("closePanelBtn")!;

  private rankBadge = document.getElementById("detailRank")!;
  private iucnBadge = document.getElementById("detailIucnBadge")!;
  private silhouetteBox = document.getElementById("detailSilhouette")!;
  private sciEl = document.getElementById("detailSci")!;
  private commonEl = document.getElementById("detailCommon")!;
  private myaEl = document.getElementById("detailMya")!;
  private countEl = document.getElementById("detailCount")!;
  private factEl = document.getElementById("detailFact")!;
  private traitBox = document.getElementById("detailTraitBox")!;
  private childrenTitle = document.getElementById("childrenTitle")!;
  private childrenList = document.getElementById("childrenList")!;

  private pinNodeBtn = document.getElementById("pinNodeBtn")!;
  private pruneNodeBtn = document.getElementById("pruneNodeBtn")!;

  private tabBtns = Array.from(
    document.querySelectorAll<HTMLButtonElement>(".detail-tab-btn")
  );
  private tabAi = document.getElementById("aiSection")!;
  private tabMol = document.getElementById("molecularSection")!;
  private tabNotes = document.getElementById("notesSection")!;

  // Molecular UI
  private molMarkerSelect = document.getElementById(
    "molMarkerSelect"
  ) as HTMLSelectElement;
  private molCompareBtn = document.getElementById("molCompareBtn")!;
  private molFastaBtn = document.getElementById("molFastaBtn")!;
  private molStatsEl = document.getElementById("molStats")!;
  private molRibbonEl = document.getElementById("molRibbon")!;

  // Field Notes UI
  private noteInput = document.getElementById(
    "fieldNoteInput"
  ) as HTMLTextAreaElement;
  private noteSaveBtn = document.getElementById("fieldNoteSaveBtn")!;
  private noteStatus = document.getElementById("fieldNoteStatus")!;

  private activeTab: DetailTab = "ai";
  private currentNode: TaxonNode | null = null;
  private compareNode: TaxonNode | null = null;
  private compareMrcaMya: number | null = null;

  constructor(
    private aiPanel: AiPanel,
    private onSelectNode: (node: TaxonNode) => void,
    private onMetadataUpdated: () => void,
    private onJumpToTaxonId?: (taxonId: number) => void
  ) {
    this.bindEvents();
  }

  public setCompareContext(
    target: TaxonNode | null,
    mrca: TaxonNode | null
  ): void {
    this.compareNode = target;
    this.compareMrcaMya = mrca?.mya ?? null;
    if (this.activeTab === "molecular" && this.currentNode && target) {
      void this.runMolecularDiff();
    }
  }

  public update(node: TaxonNode): void {
    this.currentNode = node;

    this.rankBadge.textContent = node.rank;
    this.rankBadge.style.background = `${node.color}26`;
    this.rankBadge.style.color = node.color;

    this.sciEl.textContent = node.name;
    this.sciEl.classList.toggle("italic", node.rankIndex >= 7);

    this.commonEl.textContent = node.common || `${node.rank} in the Tree of Life`;
    this.myaEl.textContent =
      node.mya !== null ? `~${node.mya.toLocaleString()} MYA` : "—";
    this.countEl.textContent = node.speciesCount.toLocaleString();
    this.factEl.textContent = node.fact;

    // Synapomorphy trait banner if present
    const trait = SYNAPOMORPHY_TRAITS.find(
      (t) => t.taxon.toLowerCase() === node.name.toLowerCase()
    );
    if (trait) {
      this.traitBox.textContent = `Synapomorphy: ${trait.trait} — ${trait.summary}`;
      this.traitBox.classList.remove("hidden");
    } else {
      this.traitBox.classList.add("hidden");
    }

    // Pin / Sandbox Prune button labels
    const isPinned = appState.pinnedKeys.includes(node.pathKey);
    this.pinNodeBtn.textContent = isPinned ? "Pinned" : "Pin";
    this.pinNodeBtn.classList.toggle("active", isPinned);

    this.pruneNodeBtn.classList.toggle("hidden", !appState.sandbox.active || node.rankIndex === 0);
    const isPruned = appState.sandbox.prunedPathKeys.has(node.pathKey);
    this.pruneNodeBtn.textContent = isPruned ? "Restore Clade" : "Prune (Extinct)";

    // Children list (live streamed children OR Rust DB children for collapsed buds)
    this.childrenList.innerHTML = "";
    if (node.children.length === 0 && (!node.isBud || !node.taxonId || node.taxonId <= 0)) {
      this.childrenTitle.textContent = "Terminal Species";
      if (node.parent) {
        const upBtn = document.createElement("button");
        upBtn.className = "child-btn";

        const labelSpan = document.createElement("span");
        labelSpan.textContent = `← Back to ${node.parent.name}`;

        const metaSpan = document.createElement("span");
        metaSpan.className = "child-meta";
        metaSpan.textContent = node.parent.rank;

        upBtn.appendChild(labelSpan);
        upBtn.appendChild(metaSpan);
        const parentNode = node.parent;
        upBtn.onclick = () => this.onSelectNode(parentNode);
        this.childrenList.appendChild(upBtn);
      }
    } else if (node.children.length === 0 && node.isBud && node.taxonId && node.taxonId > 0) {
      this.childrenTitle.textContent = `Sub-clades (${node.speciesCount.toLocaleString()} spp. — Loading...)`;
      void this.loadBudChildren(node);
    } else {
      const nextRank = RANKS[node.rankIndex + 1] || "Clade";
      this.childrenTitle.textContent = `${nextRank} Branches (${node.children.length})`;

      for (const c of node.children) {
        const btn = document.createElement("button");
        btn.className = "child-btn";

        const left = document.createElement("span");
        left.appendChild(document.createTextNode(c.name));
        if (c.common) {
          const small = document.createElement("small");
          small.style.color = "#8b949e";
          small.textContent = ` (${c.common})`;
          left.appendChild(small);
        }
        if (c.isCustom || c.hasCustom) {
          const badge = document.createElement("span");
          badge.className = "custom-tag";
          badge.textContent = "AI";
          left.appendChild(badge);
        }

        const meta = document.createElement("span");
        meta.className = "child-meta";
        meta.textContent = `${c.speciesCount.toLocaleString()} sp.`;

        btn.appendChild(left);
        btn.appendChild(meta);
        btn.onclick = () => this.onSelectNode(c);
        this.childrenList.appendChild(btn);
      }
    }

    this.aiPanel.setNode(node);
    void this.loadSilhouetteAndIucn(node);
    void this.loadCurrentFieldNote(node);
    if (this.activeTab === "molecular") {
      void this.runMolecularDiff();
    }
  }

  private async loadBudChildren(node: TaxonNode): Promise<void> {
    if (!node.taxonId || node.taxonId <= 0) return;
    const tid = node.taxonId;
    try {
      const rows: TaxonRow[] = await getTaxonChildren(tid, 40);
      if (this.currentNode?.taxonId !== tid) return;
      this.childrenTitle.textContent = `Sub-clades (${rows.length}${node.speciesCount > rows.length ? "+" : ""})`;
      this.childrenList.innerHTML = "";
      for (const r of rows) {
        const btn = document.createElement("button");
        btn.className = "child-btn";
        const left = document.createElement("span");
        left.appendChild(document.createTextNode(r.scientific_name));
        if (r.common_name) {
          const small = document.createElement("small");
          small.style.color = "#8b949e";
          small.textContent = ` (${r.common_name})`;
          left.appendChild(small);
        }
        const meta = document.createElement("span");
        meta.className = "child-meta";
        meta.textContent = `${r.leaf_count.toLocaleString()} sp.`;
        btn.appendChild(left);
        btn.appendChild(meta);
        btn.onclick = () => this.onJumpToTaxonId?.(r.id);
        this.childrenList.appendChild(btn);
      }
    } catch {
      this.childrenTitle.textContent = "Collapsed Bud";
    }
  }

  private async loadSilhouetteAndIucn(node: TaxonNode): Promise<void> {
    const targetName = node.name;

    // Immediate offline IUCN badge
    const localCode = (appState.conservationMap.get(targetName.toLowerCase())?.iucn_status ||
      node.iucnStatus ||
      BASELINE_IUCN[targetName] ||
      "") as IucnCode;
    this.renderIucnBadge(localCode || null);

    // Cached silhouette
    const cachedSil = appState.silhouetteMap.get(targetName);
    if (cachedSil) {
      this.silhouetteBox.innerHTML = cachedSil.svg_data;
      this.silhouetteBox.title = cachedSil.attribution;
    } else {
      this.silhouetteBox.innerHTML = "";
    }

    const ancestors = getLineage(node)
      .slice(0, -1)
      .reverse()
      .map((a) => a.name);

    try {
      const sil = await getTaxonSilhouette(targetName, ancestors);
      if (sil) {
        appState.silhouetteMap.set(targetName, sil);
        if (this.currentNode?.name === targetName) {
          this.silhouetteBox.innerHTML = sil.svg_data;
          this.silhouetteBox.title = sil.attribution;
          this.onMetadataUpdated();
        }
      }
    } catch {
      // Offline fallback
    }

    try {
      const meta = await resolveTaxonMetadata(targetName);
      if (meta) {
        appState.conservationMap.set(targetName.toLowerCase(), meta);
        if (this.currentNode?.name === targetName) {
          this.renderIucnBadge(meta.iucn_status as IucnCode);
          this.onMetadataUpdated();
        }
      }
    } catch {
      // Offline fallback
    }
  }

  private renderIucnBadge(code: IucnCode | null): void {
    if (!code || code === "NE") {
      this.iucnBadge.classList.add("hidden");
      return;
    }
    const col = IUCN_COLORS[code] || "#94a3b8";
    const lbl = IUCN_LABELS[code] || code;
    this.iucnBadge.textContent = `${code} · ${lbl}`;
    this.iucnBadge.style.borderColor = col;
    this.iucnBadge.style.color = col;
    this.iucnBadge.classList.remove("hidden");
  }

  private async loadCurrentFieldNote(node: TaxonNode): Promise<void> {
    this.noteStatus.textContent = `Workspace: ${appState.activeWorkspaceName}`;
    try {
      const note = await loadFieldNote(appState.activeWorkspaceId, node.pathKey);
      if (this.currentNode?.pathKey === node.pathKey) {
        this.noteInput.value = note?.markdown ?? "";
      }
    } catch {
      this.noteInput.value = "";
    }
  }

  private async runMolecularDiff(): Promise<void> {
    if (!this.currentNode) return;
    const nodeA = this.currentNode;
    const allNodes = appState.allNodes;
    const fallbackTarget =
      nodeA.name === "Homo sapiens"
        ? allNodes.find((n) => n.name === "Octopus vulgaris") ?? allNodes[0]
        : allNodes.find((n) => n.name === "Homo sapiens") ?? allNodes[0];

    const nodeB = this.compareNode ?? fallbackTarget;
    if (!nodeB) return;

    const marker = this.molMarkerSelect.value || "Cytochrome c";
    const linA = getLineage(nodeA).map((n) => n.name);
    const linB = getLineage(nodeB).map((n) => n.name);

    this.molStatsEl.textContent = `Aligning ${nodeA.name} vs ${nodeB.name} (${marker})...`;
    this.molRibbonEl.innerHTML = "";

    try {
      const res = await compareMolecularMarkers({
        taxonA: nodeA.name,
        taxonB: nodeB.name,
        lineageA: linA,
        lineageB: linB,
        marker,
        mrcaMya: this.compareMrcaMya,
      });

      const rateStr =
        res.divergence_rate_per_100mya !== null
          ? `${res.divergence_rate_per_100mya}% / 100 MYA`
          : "N/A";

      this.molStatsEl.innerHTML = `
        <div class="mol-stat-header">
          <span class="mol-id-badge">${res.identity_pct.toFixed(1)}% Identity</span>
          <span class="muted-note">${escapeHtml(res.resolved_a)} vs ${escapeHtml(res.resolved_b)}</span>
        </div>
        <div class="mol-stat-grid">
          <span>Matches: <strong>${res.exact_matches}</strong></span>
          <span>Conservative: <strong>${res.conservative_subs}</strong></span>
          <span>Mismatches: <strong>${res.mismatches}</strong></span>
          <span>Indels: <strong>${res.indels}</strong></span>
          <span>Levenshtein: <strong>${res.levenshtein_distance}</strong></span>
          <span>Rate: <strong>${escapeHtml(rateStr)}</strong></span>
        </div>
      `;

      // Render color-coded alignment diff ribbon
      const rowA = document.createElement("div");
      rowA.className = "mol-seq-row";
      const rowB = document.createElement("div");
      rowB.className = "mol-seq-row";

      for (let i = 0; i < res.diff_mask.length; i++) {
        const m = res.diff_mask[i];
        const cls =
          m === "|" ? "mol-match" : m === ":" ? "mol-cons" : "mol-mis";

        const ca = document.createElement("span");
        ca.className = cls;
        ca.textContent = res.aligned_a[i] || "-";
        rowA.appendChild(ca);

        const cb = document.createElement("span");
        cb.className = cls;
        cb.textContent = res.aligned_b[i] || "-";
        rowB.appendChild(cb);
      }

      this.molRibbonEl.appendChild(rowA);
      this.molRibbonEl.appendChild(rowB);
    } catch (err) {
      this.molStatsEl.textContent = `Alignment unavailable: ${String(err)}`;
    }
  }

  public setTab(tab: DetailTab): void {
    this.activeTab = tab;
    for (const btn of this.tabBtns) {
      btn.classList.toggle("active", btn.dataset.tab === tab);
    }
    this.tabAi.classList.toggle("hidden", tab !== "ai");
    this.tabMol.classList.toggle("hidden", tab !== "molecular");
    this.tabNotes.classList.toggle("hidden", tab !== "notes");
    if (tab === "molecular") {
      void this.runMolecularDiff();
    }
  }

  private bindEvents(): void {
    this.closeBtn.addEventListener("click", () => {
      this.panel.classList.add("collapsed");
      this.reopenBtn.classList.add("visible");
    });

    this.reopenBtn.addEventListener("click", () => {
      this.panel.classList.remove("collapsed");
      this.reopenBtn.classList.remove("visible");
    });

    for (const btn of this.tabBtns) {
      btn.addEventListener("click", () => {
        const t = (btn.dataset.tab as DetailTab) || "ai";
        this.setTab(t);
      });
    }

    this.pinNodeBtn.addEventListener("click", () => {
      if (!this.currentNode) return;
      const key = this.currentNode.pathKey;
      if (appState.pinnedKeys.includes(key)) {
        appState.pinnedKeys = appState.pinnedKeys.filter((k) => k !== key);
      } else {
        appState.pinnedKeys = [...appState.pinnedKeys, key];
      }
      this.update(this.currentNode);
      notifyState();
    });

    this.pruneNodeBtn.addEventListener("click", () => {
      if (!this.currentNode || this.currentNode.rankIndex === 0) return;
      const key = this.currentNode.pathKey;
      updateSandbox((sb) => {
        if (sb.prunedPathKeys.has(key)) {
          sb.prunedPathKeys.delete(key);
        } else {
          sb.prunedPathKeys.add(key);
        }
      });
      this.update(this.currentNode);
    });

    this.molMarkerSelect.addEventListener("change", () => {
      void this.runMolecularDiff();
    });

    this.molCompareBtn.addEventListener("click", () => {
      void this.runMolecularDiff();
    });

    this.molFastaBtn.addEventListener("click", () => {
      const fasta = window.prompt(
        "Paste FASTA sequence (>TaxonName\\nSEQUENCE):",
        `>${this.currentNode?.name || "Taxon"}\nGDVEKGKKIFVQKCAQCHTVEKGGKHKTGPNLHGLFGRKTGQAPGFSYTDANKNKGITWG`
      );
      if (!fasta) return;
      const marker = this.molMarkerSelect.value || "Cytochrome c";
      void (async () => {
        try {
          const count = await importFastaSequences(fasta, marker);
          showToast(`Imported ${count} FASTA sequence(s) for ${marker}`, "success");
          void this.runMolecularDiff();
        } catch (err) {
          showToast(`FASTA import failed: ${String(err)}`, "error");
        }
      })();
    });

    this.noteSaveBtn.addEventListener("click", () => {
      if (!this.currentNode) return;
      const node = this.currentNode;
      void (async () => {
        try {
          await saveFieldNote(
            appState.activeWorkspaceId,
            node.pathKey,
            this.noteInput.value
          );
          this.noteStatus.textContent = `Saved note for ${node.name}`;
          showToast(`Saved field note for ${node.name}`, "success");
        } catch (err) {
          showToast(`Failed to save field note: ${String(err)}`, "error");
        }
      })();
    });
  }
}
