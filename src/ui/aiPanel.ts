import { findMrca, getLineage, getLineagePayload } from "../engine/tree";
import {
  lmChatStream,
  lmExpandClade,
  subscribeLmStream,
} from "../services/tauriApi";
import type {
  LmConnectionState,
  SpeciesRecord,
  TaxonNode,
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
      if (!this.comparePicker.classList.contains("hidden")) {
        this.renderCompareSuggestions(this.compareSearchInput.value);
      }
    }
    this.syncControls();
  }

  public syncConnectionState(): void {
    this.syncControls();
  }

  private syncControls(): void {
    const state = this.callbacks.getState();
    const hasModel = state.connected && state.config.selected_model.trim().length > 0;
    const isTerminalSpecies =
      this.currentNode !== null && this.currentNode.rankIndex >= 8;

    if (state.checking) {
      this.connBadge.textContent = "Checking...";
      this.connBadge.className = "ai-conn-badge checking";
    } else if (hasModel) {
      this.connBadge.textContent = state.config.selected_model;
      this.connBadge.className = "ai-conn-badge online";
    } else if (state.connected) {
      this.connBadge.textContent = "No Model";
      this.connBadge.className = "ai-conn-badge offline";
    } else {
      this.connBadge.textContent = "Offline";
      this.connBadge.className = "ai-conn-badge offline";
    }

    this.offlineBanner.classList.toggle("hidden", state.connected && hasModel);

    this.deepDiveBtn.disabled = !hasModel || this.isBusy || !this.currentNode;
    // Compare Clades allows picking & local MRCA even offline, so enable if node exists
    this.compareBtn.disabled = this.isBusy || !this.currentNode;
    this.expandBtn.disabled =
      !hasModel || this.isBusy || !this.currentNode || isTerminalSpecies;
    this.expandBtn.title = isTerminalSpecies
      ? "Select a higher rank (Genus or above) to expand new descendant species"
      : "Generate and persist 3-5 real descendant species via LM Studio";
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
      }
    });

    this.compareCancelBtn.addEventListener("click", () => {
      this.comparePicker.classList.add("hidden");
      this.compareTarget = null;
      this.callbacks.onHighlightComparison(null, null);
    });

    this.compareSearchInput.addEventListener("input", () => {
      this.renderCompareSuggestions(this.compareSearchInput.value);
    });

    this.expandBtn.addEventListener("click", () => {
      void this.runExpandBranch();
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
    this.outputEl.innerHTML = `<div class="ai-thinking-live">Streaming from LM Studio...</div>`;
    this.outputWrap.classList.remove("hidden");
    this.syncControls();
    return reqId;
  }

  private async runDeepDive(): Promise<void> {
    if (!this.currentNode) return;
    const state = this.callbacks.getState();
    if (!state.connected || !state.config.selected_model) {
      showToast("Connect LM Studio and select a model first.", "error");
      return;
    }

    const node = this.currentNode;
    const lineageStr = getLineage(node)
      .map((n) => `${n.rank}: ${n.name}`)
      .join(" → ");

    const reqId = this.startStreamUi(`Deep Dive: ${node.name}`);

    try {
      await lmChatStream({
        baseUrl: state.config.lm_base_url,
        model: state.config.selected_model,
        temperature: state.config.temperature,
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

  private renderCompareSuggestions(query: string): void {
    const term = query.trim().toLowerCase();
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
    if (!state.connected || !state.config.selected_model) {
      this.outputWrap.classList.remove("hidden");
      this.outputLabel.textContent = `MRCA: ${this.currentNode.name} vs ${target.name}`;
      this.outputEl.innerHTML = `<p class="ai-muted">LM Studio is offline — local MRCA computed above. Connect LM Studio to stream a trait & divergence comparison.</p>`;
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
        baseUrl: state.config.lm_base_url,
        model: state.config.selected_model,
        temperature: state.config.temperature,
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
    if (!state.connected || !state.config.selected_model) {
      showToast("Connect LM Studio and select a model first.", "error");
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
        baseUrl: state.config.lm_base_url,
        model: state.config.selected_model,
        lineage: getLineagePayload(node),
        existingChildren: node.children.map((c) => c.name),
        existingSpecies,
        temperature: Math.min(state.config.temperature, 0.5),
      });

      this.outputWrap.classList.remove("hidden");
      this.outputLabel.textContent = `Expanded: ${node.name}`;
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
      )}</strong> and saved to <code>custom_species.json</code>:</p>${listHtml}`;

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
}
