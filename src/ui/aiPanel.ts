import { BIG_FIVE_EXTINCTIONS } from "../data/species";
import { computeSandboxStats, positionSpeculativeBranches } from "../engine/sandbox";
import { findMrca, getLineage, getLineagePayload } from "../engine/tree";
import {
  getTaxonLineage,
  getTaxonMrca,
  isTauriRuntime,
  lmChatStream,
  lmExpandClade,
  lmSimulateSandbox,
  searchTaxaFts,
  subscribeLmStream,
} from "../services/tauriApi";
import { appState, setSpeculativeBranches } from "../state";
import type {
  AiProfile,
  LmConnectionState,
  SpeciesRecord,
  TaxonNode,
  TaxonSearchHit,
} from "../types";
import { showToast } from "./toast";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatSimpleMarkdown(raw: string): string {
  let text = raw;
  let thinkHtml = "";

  const thinkMatch = text.match(/<think>([\s\S]*?)<\/think>/i);
  if (thinkMatch) {
    const inner = thinkMatch[1].trim();
    text = text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
    if (inner) {
      thinkHtml = `<details class="ai-think"><summary>Reasoning trace</summary><pre>${escapeHtml(
        inner
      )}</pre></details>`;
    }
  } else if (/^<think>/i.test(text)) {
    return `<div class="ai-thinking-live">Thinking...</div>`;
  }

  const lines = escapeHtml(text).split("\n");
  const formatted = lines
    .map((line) => {
      if (line.startsWith("### ")) {
        return `<h4>${line.slice(4)}</h4>`;
      }
      if (line.startsWith("## ")) {
        return `<h3>${line.slice(3)}</h3>`;
      }
      const withBold = line.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
      const withItalic = withBold.replace(/\*([^*]+)\*/g, "<em>$1</em>");
      if (line.startsWith("- ") || line.startsWith("* ")) {
        return `<div class="ai-bullet">&bull; ${withItalic.slice(2)}</div>`;
      }
      return withItalic ? `<p>${withItalic}</p>` : "";
    })
    .join("");

  return thinkHtml + formatted;
}

export function resolveProfileForRole(
  state: LmConnectionState,
  role: "fast" | "deep"
): AiProfile {
  const cfg = state.config;
  const targetId = role === "fast" ? cfg.fast_profile_id : cfg.deep_profile_id;
  const found = cfg.profiles.find((p) => p.id === targetId);
  if (found) return found;
  if (cfg.profiles.length > 0) return cfg.profiles[0];
  return {
    id: "fallback",
    name: "Local AI",
    provider: "lm_studio",
    base_url: cfg.lm_base_url,
    api_key: "",
    model: cfg.selected_model,
    temperature: cfg.temperature,
  };
}

export interface AiPanelCallbacks {
  getState: () => LmConnectionState;
  getAllNodes: () => TaxonNode[];
  onRetryConnection: () => Promise<void>;
  onOpenSettings: () => void;
  onBranchExpanded: (
    allCustom: SpeciesRecord[],
    addedCount: number,
    parentNode: TaxonNode
  ) => void;
  onHighlightComparison: (
    target: TaxonNode | null,
    mrca: TaxonNode | null
  ) => void;
  onNavigateToNode: (node: TaxonNode) => void;
  onComparisonTargetChanged: (target: TaxonNode | null, mrca: TaxonNode | null) => void;
}

export class AiPanel {
  private callbacks: AiPanelCallbacks;
  private currentNode: TaxonNode | null = null;
  private compareTarget: TaxonNode | null = null;
  private activeRequestId: string | null = null;
  private streamBuffer = "";
  private isBusy = false;

  private connBadge = document.getElementById("aiConnBadge")!;
  private deepDiveBtn = document.getElementById(
    "aiDeepDiveBtn"
  ) as HTMLButtonElement;
  private compareBtn = document.getElementById(
    "aiCompareBtn"
  ) as HTMLButtonElement;
  private expandBtn = document.getElementById(
    "aiExpandBtn"
  ) as HTMLButtonElement;
  private simulateBtn = document.getElementById(
    "aiSimulateSandboxBtn"
  ) as HTMLButtonElement;
  private offlineBanner = document.getElementById("aiOfflineBanner")!;
  private retryConnBtn = document.getElementById("aiRetryConnBtn")!;
  private openSettingsBtn = document.getElementById("aiOpenSettingsBtn")!;

  private comparePicker = document.getElementById("comparePicker")!;
  private compareSourceName = document.getElementById("compareSourceName")!;
  private compareCancelBtn = document.getElementById("compareCancelBtn")!;
  private compareSearchInput = document.getElementById(
    "compareSearchInput"
  ) as HTMLInputElement;
  private compareSuggestions = document.getElementById("compareSuggestions")!;
  private mrcaCard = document.getElementById("mrcaCard")!;

  private outputWrap = document.getElementById("aiOutputWrap")!;
  private outputLabel = document.getElementById("aiOutputLabel")!;
  private outputEl = document.getElementById("aiOutput")!;
  private clearOutputBtn = document.getElementById("aiClearOutputBtn")!;

  constructor(callbacks: AiPanelCallbacks) {
    this.callbacks = callbacks;
    this.bindEvents();
    void this.initStreamListeners();
  }

  private async initStreamListeners(): Promise<void> {
    await subscribeLmStream({
      onToken: ({ request_id, token }) => {
        if (request_id !== this.activeRequestId) return;
        this.streamBuffer += token;
        this.outputEl.innerHTML = formatSimpleMarkdown(this.streamBuffer);
        this.outputEl.scrollTop = this.outputEl.scrollHeight;
      },
      onDone: ({ request_id, full_text }) => {
        if (request_id !== this.activeRequestId) return;
        this.isBusy = false;
        this.streamBuffer = full_text || this.streamBuffer;
        this.outputEl.innerHTML =
          formatSimpleMarkdown(this.streamBuffer) ||
          `<span class="ai-muted">(Empty response)</span>`;
        this.syncControls();
      },
      onError: ({ request_id, error }) => {
        if (request_id !== this.activeRequestId) return;
        this.isBusy = false;
        this.outputEl.innerHTML = `<div class="ai-err">${escapeHtml(error)}</div>`;
        this.syncControls();
      },
    });
  }

  public getCompareTarget(): TaxonNode | null {
    return this.compareTarget;
  }

  public setNode(node: TaxonNode): void {
    const changed = this.currentNode?.pathKey !== node.pathKey;
    this.currentNode = node;
    this.compareSourceName.textContent = node.name;
    if (changed) {
      this.activeRequestId = null;
      this.isBusy = false;
      this.compareTarget = null;
      this.mrcaCard.classList.add("hidden");
      this.mrcaCard.innerHTML = "";
      this.callbacks.onHighlightComparison(null, null);
      this.callbacks.onComparisonTargetChanged(null, null);
      if (!this.comparePicker.classList.contains("hidden")) {
        this.renderCompareSuggestions(this.compareSearchInput.value);
      }
    }
    this.syncControls();
  }

  public syncConnectionState(): void {
    this.syncControls();
  }

  public async compareWith(target: TaxonNode): Promise<void> {
    this.comparePicker.classList.remove("hidden");
    await this.selectCompareTarget(target);
  }

  private hasProfileModel(role: "fast" | "deep"): boolean {
    const state = this.callbacks.getState();
    const prof = resolveProfileForRole(state, role);
    const profStatus = state.profileStatuses[prof.id];
    const isConnected = profStatus ? profStatus.connected : state.connected;
    return isConnected && prof.model.trim().length > 0;
  }

  private syncControls(): void {
    const state = this.callbacks.getState();
    const deepReady = this.hasProfileModel("deep");
    const fastReady = this.hasProfileModel("fast");
    const anyReady = deepReady || fastReady;
    const isTerminalSpecies =
      this.currentNode !== null && this.currentNode.rankIndex >= 8;

    const deepProf = resolveProfileForRole(state, "deep");
    if (state.checking) {
      this.connBadge.textContent = "Checking...";
      this.connBadge.className = "ai-conn-badge checking";
    } else if (anyReady) {
      this.connBadge.textContent = deepProf.model || "Connected";
      this.connBadge.className = "ai-conn-badge online";
    } else if (state.connected) {
      this.connBadge.textContent = "No Model";
      this.connBadge.className = "ai-conn-badge offline";
    } else {
      this.connBadge.textContent = "Offline";
      this.connBadge.className = "ai-conn-badge offline";
    }

    this.offlineBanner.classList.toggle("hidden", anyReady);

    this.deepDiveBtn.disabled = !deepReady || this.isBusy || !this.currentNode;
    this.compareBtn.disabled = this.isBusy || !this.currentNode;
    this.expandBtn.disabled =
      !fastReady || this.isBusy || !this.currentNode || isTerminalSpecies;
    this.simulateBtn.classList.toggle("hidden", !appState.sandbox.active);
    this.simulateBtn.disabled = !fastReady || this.isBusy;
  }

  private bindEvents(): void {
    this.retryConnBtn.addEventListener("click", () => {
      void this.callbacks.onRetryConnection();
    });

    this.openSettingsBtn.addEventListener("click", () => {
      this.callbacks.onOpenSettings();
    });

    this.deepDiveBtn.addEventListener("click", () => {
      void this.runDeepDive();
    });

    this.compareBtn.addEventListener("click", () => {
      const opening = this.comparePicker.classList.contains("hidden");
      this.comparePicker.classList.toggle("hidden", !opening);
      if (opening) {
        this.compareSearchInput.value = "";
        this.renderCompareSuggestions("");
        this.compareSearchInput.focus();
      } else {
        this.callbacks.onHighlightComparison(null, null);
        this.callbacks.onComparisonTargetChanged(null, null);
      }
    });

    this.compareCancelBtn.addEventListener("click", () => {
      this.comparePicker.classList.add("hidden");
      this.compareTarget = null;
      this.callbacks.onHighlightComparison(null, null);
      this.callbacks.onComparisonTargetChanged(null, null);
    });

    this.compareSearchInput.addEventListener("input", () => {
      this.renderCompareSuggestions(this.compareSearchInput.value);
    });

    this.expandBtn.addEventListener("click", () => {
      void this.runExpandBranch();
    });

    this.simulateBtn.addEventListener("click", () => {
      void this.runSimulateSandbox();
    });

    this.clearOutputBtn.addEventListener("click", () => {
      this.activeRequestId = null;
      this.isBusy = false;
      this.streamBuffer = "";
      this.outputEl.innerHTML = "";
      this.outputWrap.classList.add("hidden");
      this.syncControls();
    });
  }

  private startStreamUi(label: string): string {
    const reqId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    this.activeRequestId = reqId;
    this.streamBuffer = "";
    this.isBusy = true;
    this.outputLabel.textContent = label;
    this.outputEl.innerHTML = `<div class="ai-thinking-live">Streaming from AI backend...</div>`;
    this.outputWrap.classList.remove("hidden");
    this.syncControls();
    return reqId;
  }

  private async runDeepDive(): Promise<void> {
    if (!this.currentNode) return;
    const state = this.callbacks.getState();
    const prof = resolveProfileForRole(state, "deep");
    if (!prof.model.trim()) {
      showToast("Connect an AI backend and select a Deep model first.", "error");
      return;
    }

    const node = this.currentNode;
    let lineageList = getLineage(node).map((n) => `${n.rank}: ${n.name}`);
    if (node.taxonId && node.taxonId > 0 && isTauriRuntime()) {
      try {
        const dbLin = await getTaxonLineage(node.taxonId);
        if (dbLin.length > 0) {
          lineageList = dbLin.map((r) => `${r.rank || "Clade"}: ${r.scientific_name}`);
        }
      } catch {
        // Fallback to LOD tree lineage
      }
    }
    const lineageStr = lineageList.join(" → ");

    const reqId = this.startStreamUi(`Deep Dive (${prof.name}): ${node.name}`);

    try {
      await lmChatStream({
        baseUrl: prof.base_url,
        apiKey: prof.api_key || undefined,
        model: prof.model,
        temperature: prof.temperature,
        requestId: reqId,
        messages: [
          {
            role: "system",
            content:
              "You are a concise evolutionary biologist. Provide a clear, accurate breakdown with three short sections: **Key Adaptations**, **Fossil & Divergence Context**, and **Ecological Role**. Keep under 220 words.",
          },
          {
            role: "user",
            content: `Taxon: ${node.name} (${node.rank})\nCommon name: ${
              node.common || "N/A"
            }\nEstimated divergence: ~${
              node.mya ?? "unknown"
            } MYA\nFull taxonomic lineage: ${lineageStr}\nBaseline note: ${node.fact}`,
          },
        ],
      });
    } catch (err) {
      if (this.activeRequestId === reqId) {
        this.isBusy = false;
        this.outputEl.innerHTML = `<div class="ai-err">${escapeHtml(
          String(err)
        )}</div>`;
        this.syncControls();
      }
    }
  }

  public async compareByIds(aId: number, bId: number): Promise<void> {
    if (!isTauriRuntime()) return;
    try {
      const res = await getTaxonMrca(aId, bId);
      if (!res) return;
      const aNode = res.lineage_a[res.lineage_a.length - 1];
      const bNode = res.lineage_b[res.lineage_b.length - 1];
      if (!aNode || !bNode) return;

      const nodes = this.callbacks.getAllNodes();
      const targetLod = nodes.find((n) => n.taxonId === bNode.id) ?? null;
      const mrcaLod = nodes.find((n) => n.taxonId === res.mrca.id) ?? null;
      this.callbacks.onHighlightComparison(targetLod, mrcaLod);
      this.callbacks.onComparisonTargetChanged(targetLod, mrcaLod);

      const mrcaIdxA = res.lineage_a.findIndex((r) => r.id === res.mrca.id);
      const mrcaIdxB = res.lineage_b.findIndex((r) => r.id === res.mrca.id);
      const pathA = (mrcaIdxA >= 0 ? res.lineage_a.slice(mrcaIdxA) : res.lineage_a)
        .map((r) => r.scientific_name)
        .join(" → ");
      const pathB = (mrcaIdxB >= 0 ? res.lineage_b.slice(mrcaIdxB) : res.lineage_b)
        .map((r) => r.scientific_name)
        .join(" → ");
      const divText = `~${res.divergence_mya.toLocaleString()} MYA`;

      this.mrcaCard.classList.remove("hidden");
      this.mrcaCard.innerHTML = `
        <div class="mrca-row">
          <span class="mrca-label">MRCA</span>
          <button class="mrca-jump-btn" id="mrcaJumpBtn">${escapeHtml(
            res.mrca.scientific_name
          )} (${escapeHtml(res.mrca.rank || "Clade")})</button>
        </div>
        <div class="mrca-meta">Estimated split: ${escapeHtml(divText)}</div>
        <div class="mrca-paths">
          <div><strong>A:</strong> ${escapeHtml(pathA)}</div>
          <div><strong>B:</strong> ${escapeHtml(pathB)}</div>
        </div>
      `;

      const jumpBtn = document.getElementById("mrcaJumpBtn");
      jumpBtn?.addEventListener("click", () => {
        if (mrcaLod) {
          this.callbacks.onNavigateToNode(mrcaLod);
        }
      });

      const prof = resolveProfileForRole(this.callbacks.getState(), "deep");
      if (!this.hasProfileModel("deep")) {
        this.outputWrap.classList.remove("hidden");
        this.outputLabel.textContent = `MRCA: ${aNode.scientific_name} vs ${bNode.scientific_name}`;
        this.outputEl.innerHTML = `<p class="ai-muted">AI backend offline — Nested Set MRCA resolved in &lt;1 ms. Connect an AI endpoint to stream comparative analysis.</p>`;
        return;
      }

      const reqId = this.startStreamUi(
        `Compare: ${aNode.scientific_name} vs ${bNode.scientific_name}`
      );
      const linA = res.lineage_a
        .map((n) => `${n.rank || "Clade"}:${n.scientific_name}`)
        .join(" > ");
      const linB = res.lineage_b
        .map((n) => `${n.rank || "Clade"}:${n.scientific_name}`)
        .join(" > ");

      await lmChatStream({
        baseUrl: prof.base_url,
        apiKey: prof.api_key || undefined,
        model: prof.model,
        temperature: prof.temperature,
        requestId: reqId,
        messages: [
          {
            role: "system",
            content:
              "You are a comparative evolutionary biologist. Compare the two clades concisely: shared traits inherited from their MRCA, key anatomical/ecological divergences, and timing. Under 220 words.",
          },
          {
            role: "user",
            content: `Taxon A: ${aNode.scientific_name}\nLineage A: ${linA}\nTaxon B: ${bNode.scientific_name}\nLineage B: ${linB}\nMRCA: ${res.mrca.scientific_name} (${divText})`,
          },
        ],
      });
    } catch (err) {
      showToast(`Compare error: ${String(err)}`, "error");
    }
  }

  private renderCompareSuggestions(query: string): void {
    const term = query.trim().toLowerCase();
    if (isTauriRuntime() && term.length >= 2) {
      void (async () => {
        try {
          const hits: TaxonSearchHit[] = await searchTaxaFts(term, 10);
          this.compareSuggestions.innerHTML = "";
          if (hits.length === 0) {
            const empty = document.createElement("div");
            empty.className = "compare-empty";
            empty.textContent = "No matching clades";
            this.compareSuggestions.appendChild(empty);
            return;
          }
          for (const h of hits) {
            if (this.currentNode?.taxonId === h.id) continue;
            const btn = document.createElement("button");
            btn.className = "compare-item";
            const nameSpan = document.createElement("span");
            nameSpan.textContent = h.common_name
              ? `${h.scientific_name} (${h.common_name})`
              : h.scientific_name;
            const rankSpan = document.createElement("span");
            rankSpan.className = "child-meta";
            rankSpan.textContent = h.rank;
            btn.appendChild(nameSpan);
            btn.appendChild(rankSpan);
            btn.onclick = () => {
              const inLod = this.callbacks
                .getAllNodes()
                .find((n) => n.taxonId === h.id);
              if (inLod) {
                void this.selectCompareTarget(inLod);
              } else if (this.currentNode?.taxonId) {
                void this.compareByIds(this.currentNode.taxonId, h.id);
              }
            };
            this.compareSuggestions.appendChild(btn);
          }
        } catch {
          // fall through to local
        }
      })();
      return;
    }

    const allNodes = this.callbacks.getAllNodes();
    const candidates = allNodes
      .filter((n) => {
        if (this.currentNode && n.pathKey === this.currentNode.pathKey) {
          return false;
        }
        if (!term) {
          return n.rankIndex <= 3 || n.speciesCount >= 2;
        }
        return (
          n.name.toLowerCase().includes(term) ||
          (n.common && n.common.toLowerCase().includes(term)) ||
          n.rank.toLowerCase().includes(term)
        );
      })
      .slice(0, 10);

    this.compareSuggestions.innerHTML = "";
    if (candidates.length === 0) {
      const empty = document.createElement("div");
      empty.className = "compare-empty";
      empty.textContent = "No matching clades";
      this.compareSuggestions.appendChild(empty);
      return;
    }

    for (const candidate of candidates) {
      const btn = document.createElement("button");
      btn.className = "compare-item";
      if (this.compareTarget?.pathKey === candidate.pathKey) {
        btn.classList.add("selected");
      }

      const nameSpan = document.createElement("span");
      nameSpan.textContent = candidate.common
        ? `${candidate.name} (${candidate.common})`
        : candidate.name;

      const rankSpan = document.createElement("span");
      rankSpan.className = "child-meta";
      rankSpan.textContent = candidate.rank;

      btn.appendChild(nameSpan);
      btn.appendChild(rankSpan);
      btn.onclick = () => void this.selectCompareTarget(candidate);
      this.compareSuggestions.appendChild(btn);
    }
  }

  private async selectCompareTarget(target: TaxonNode): Promise<void> {
    if (!this.currentNode) return;
    this.compareTarget = target;
    const mrcaRes = findMrca(this.currentNode, target);
    this.callbacks.onHighlightComparison(target, mrcaRes.mrca);
    this.callbacks.onComparisonTargetChanged(target, mrcaRes.mrca);

    const pathA = mrcaRes.pathAFromMrca.map((n) => n.name).join(" → ");
    const pathB = mrcaRes.pathBFromMrca.map((n) => n.name).join(" → ");
    const divText =
      mrcaRes.divergenceMya !== null
        ? `~${mrcaRes.divergenceMya.toLocaleString()} MYA`
        : "Unknown";

    this.mrcaCard.classList.remove("hidden");
    this.mrcaCard.innerHTML = `
      <div class="mrca-row">
        <span class="mrca-label">MRCA</span>
        <button class="mrca-jump-btn" id="mrcaJumpBtn">${escapeHtml(
          mrcaRes.mrca.name
        )} (${escapeHtml(mrcaRes.mrca.rank)})</button>
      </div>
      <div class="mrca-meta">Estimated split: ${escapeHtml(divText)}</div>
      <div class="mrca-paths">
        <div><strong>A:</strong> ${escapeHtml(pathA)}</div>
        <div><strong>B:</strong> ${escapeHtml(pathB)}</div>
      </div>
    `;

    const jumpBtn = document.getElementById("mrcaJumpBtn");
    jumpBtn?.addEventListener("click", () => {
      this.callbacks.onNavigateToNode(mrcaRes.mrca);
    });

    const state = this.callbacks.getState();
    const prof = resolveProfileForRole(state, "deep");
    if (!this.hasProfileModel("deep")) {
      this.outputWrap.classList.remove("hidden");
      this.outputLabel.textContent = `MRCA: ${this.currentNode.name} vs ${target.name}`;
      this.outputEl.innerHTML = `<p class="ai-muted">AI backend offline — local MRCA & Molecular alignment available. Connect an AI endpoint to stream comparative analysis.</p>`;
      return;
    }

    const reqId = this.startStreamUi(
      `Compare: ${this.currentNode.name} vs ${target.name}`
    );

    const linA = getLineage(this.currentNode)
      .map((n) => `${n.rank}:${n.name}`)
      .join(" > ");
    const linB = getLineage(target)
      .map((n) => `${n.rank}:${n.name}`)
      .join(" > ");

    try {
      await lmChatStream({
        baseUrl: prof.base_url,
        apiKey: prof.api_key || undefined,
        model: prof.model,
        temperature: prof.temperature,
        requestId: reqId,
        messages: [
          {
            role: "system",
            content:
              "You are a comparative evolutionary biologist. Compare two taxa via their Most Recent Common Ancestor (MRCA) in three concise sections: **Shared Ancestral Traits**, **Key Divergences**, and **Evolutionary Significance**. Keep under 230 words.",
          },
          {
            role: "user",
            content: `Taxon A: ${this.currentNode.name} (${this.currentNode.rank}, ~${
              this.currentNode.mya ?? "?"
            } MYA) | Lineage: ${linA}\nTaxon B: ${target.name} (${
              target.rank
            }, ~${target.mya ?? "?"} MYA) | Lineage: ${linB}\nMost Recent Common Ancestor: ${
              mrcaRes.mrca.name
            } (${mrcaRes.mrca.rank}, ${divText})`,
          },
        ],
      });
    } catch (err) {
      if (this.activeRequestId === reqId) {
        this.isBusy = false;
        this.outputEl.innerHTML = `<div class="ai-err">${escapeHtml(
          String(err)
        )}</div>`;
        this.syncControls();
      }
    }
  }

  private async runExpandBranch(): Promise<void> {
    if (!this.currentNode) return;
    const node = this.currentNode;
    if (node.rankIndex >= 8) {
      showToast("Cannot expand below Species rank.", "info");
      return;
    }

    const state = this.callbacks.getState();
    const prof = resolveProfileForRole(state, "fast");
    if (!this.hasProfileModel("fast")) {
      showToast("Connect AI backend and select a Fast/Utility model first.", "error");
      return;
    }

    this.isBusy = true;
    this.expandBtn.textContent = "Expanding...";
    this.syncControls();

    const allNodes = this.callbacks.getAllNodes();
    const existingSpecies = allNodes
      .filter((n) => n.rankIndex === 8)
      .map((n) => n.name);

    try {
      const res = await lmExpandClade({
        baseUrl: prof.base_url,
        apiKey: prof.api_key || undefined,
        model: prof.model,
        lineage: getLineagePayload(node),
        existingChildren: node.children.map((c) => c.name),
        existingSpecies,
        temperature: Math.min(prof.temperature, 0.5),
      });

      this.outputWrap.classList.remove("hidden");
      this.outputLabel.textContent = `Expanded (${prof.name}): ${node.name}`;
      const listHtml = res.added
        .map(
          (s) =>
            `<div class="ai-bullet"><strong><em>${escapeHtml(
              s.species
            )}</em></strong> (${escapeHtml(s.common)}, ~${s.mya} MYA) &mdash; ${escapeHtml(
              s.fact
            )}</div>`
        )
        .join("");
      this.outputEl.innerHTML = `<p>Added <strong>${res.added.length}</strong> new species under <strong>${escapeHtml(
        node.name
      )}</strong>:</p>${listHtml}`;

      showToast(
        `Added ${res.added.length} species under ${node.name}`,
        "success"
      );
      this.callbacks.onBranchExpanded(res.all_custom, res.added.length, node);
    } catch (err) {
      showToast(`Expand failed: ${String(err)}`, "error");
      this.outputWrap.classList.remove("hidden");
      this.outputLabel.textContent = `Expand Failed: ${node.name}`;
      this.outputEl.innerHTML = `<div class="ai-err">${escapeHtml(
        String(err)
      )}</div>`;
    } finally {
      this.isBusy = false;
      this.expandBtn.textContent = "Expand Branch";
      this.syncControls();
    }
  }

  private async runSimulateSandbox(): Promise<void> {
    if (!appState.sandbox.active) return;
    const state = this.callbacks.getState();
    const prof = resolveProfileForRole(state, "fast");
    if (!this.hasProfileModel("fast")) {
      showToast("Select a connected Fast/Utility model in Settings first.", "error");
      return;
    }

    const stats = computeSandboxStats(appState.root, appState.sandbox);
    const prunedNames = Array.from(appState.sandbox.prunedPathKeys).map((k) =>
      k.split("/").pop() || k
    );
    const cancelledNames = BIG_FIVE_EXTINCTIONS.filter((e) =>
      appState.sandbox.cancelledExtinctionIds.has(e.id)
    ).map((e) => `Spared ${e.name} (${e.mya} MYA)`);

    const eventSummary =
      [...cancelledNames, `${stats.lostSpecies} extant species pruned (${stats.lostPct}%)`]
        .filter(Boolean)
        .join("; ") || "Alternate macroevolutionary scenario";

    this.isBusy = true;
    this.simulateBtn.textContent = "Simulating...";
    this.syncControls();

    try {
      const raw = await lmSimulateSandbox({
        baseUrl: prof.base_url,
        apiKey: prof.api_key || undefined,
        model: prof.model,
        temperature: Math.max(0.55, prof.temperature),
        eventSummary,
        prunedClades: prunedNames,
        survivingSisters: stats.survivingSisters,
      });

      const placed = positionSpeculativeBranches(
        this.callbacks.getAllNodes(),
        raw.map((r, i) => ({
          ...r,
          id: `spec_${Date.now()}_${i}`,
        }))
      );
      setSpeculativeBranches(placed);

      this.outputWrap.classList.remove("hidden");
      this.outputLabel.textContent = `Speculative Radiation (${placed.length} branches)`;
      this.outputEl.innerHTML = placed
        .map(
          (sp) =>
            `<div class="ai-bullet"><span class="spec-badge">SPECULATIVE</span> <strong><em>${escapeHtml(
              sp.name
            )}</em></strong> (${escapeHtml(sp.common)}) &rarr; from <strong>${escapeHtml(
              sp.parent_clade
            )}</strong> (~${sp.mya} MYA)<br/><small>${escapeHtml(
              sp.fact
            )} [${escapeHtml(sp.adaptations.join(", "))}]</small></div>`
        )
        .join("");

      showToast(
        `Simulated ${placed.length} speculative branches in volatile sandbox`,
        "success"
      );
    } catch (err) {
      showToast(`Sandbox simulation failed: ${String(err)}`, "error");
    } finally {
      this.isBusy = false;
      this.simulateBtn.textContent = "Simulate Alternate Evolution";
      this.syncControls();
    }
  }
}
