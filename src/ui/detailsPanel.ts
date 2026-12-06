import { RANKS } from "../data/species";
import type { TaxonNode } from "../types";
import type { AiPanel } from "./aiPanel";

export class DetailsPanelController {
  private panel = document.getElementById("detailsPanel")!;
  private reopenBtn = document.getElementById("reopenPanelBtn")!;
  private closeBtn = document.getElementById("closePanelBtn")!;

  private rankBadge = document.getElementById("detailRank")!;
  private sciEl = document.getElementById("detailSci")!;
  private commonEl = document.getElementById("detailCommon")!;
  private myaEl = document.getElementById("detailMya")!;
  private countEl = document.getElementById("detailCount")!;
  private factEl = document.getElementById("detailFact")!;
  private childrenTitle = document.getElementById("childrenTitle")!;
  private childrenList = document.getElementById("childrenList")!;

  private aiPanel: AiPanel;
  private onSelectNode: (node: TaxonNode) => void;

  constructor(aiPanel: AiPanel, onSelectNode: (node: TaxonNode) => void) {
    this.aiPanel = aiPanel;
    this.onSelectNode = onSelectNode;

    this.closeBtn.addEventListener("click", () => {
      this.panel.classList.add("collapsed");
      this.reopenBtn.classList.add("visible");
    });

    this.reopenBtn.addEventListener("click", () => {
      this.panel.classList.remove("collapsed");
      this.reopenBtn.classList.remove("visible");
    });
  }

  public update(node: TaxonNode): void {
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

    this.childrenList.innerHTML = "";

    if (node.children.length === 0) {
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
        meta.textContent = `${c.speciesCount} sp.`;

        btn.appendChild(left);
        btn.appendChild(meta);
        btn.onclick = () => this.onSelectNode(c);
        this.childrenList.appendChild(btn);
      }
    }

    this.aiPanel.setNode(node);
  }
}
