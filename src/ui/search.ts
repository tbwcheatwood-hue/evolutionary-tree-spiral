import type { TaxonNode } from "../types";

export class SearchController {
  private input: HTMLInputElement;
  private results: HTMLElement;
  private allNodes: TaxonNode[];
  private onSelect: (node: TaxonNode) => void;
  private matches: TaxonNode[] = [];
  private activeIdx = 0;

  constructor(
    input: HTMLInputElement,
    results: HTMLElement,
    allNodes: TaxonNode[],
    onSelect: (node: TaxonNode) => void
  ) {
    this.input = input;
    this.results = results;
    this.allNodes = allNodes;
    this.onSelect = onSelect;
    this.bind();
  }

  public setNodes(allNodes: TaxonNode[]): void {
    this.allNodes = allNodes;
    if (this.results.classList.contains("open")) {
      this.render(this.input.value);
    }
  }

  public isFocused(): boolean {
    return document.activeElement === this.input;
  }

  private render(query: string): void {
    const term = query.trim().toLowerCase();
    if (!term) {
      this.results.classList.remove("open");
      this.results.innerHTML = "";
      return;
    }

    this.matches = this.allNodes
      .filter(
        (n) =>
          n.name.toLowerCase().includes(term) ||
          (n.common && n.common.toLowerCase().includes(term)) ||
          n.rank.toLowerCase().includes(term)
      )
      .slice(0, 14);

    this.activeIdx = 0;
    this.results.innerHTML = "";

    if (this.matches.length === 0) {
      const emptyDiv = document.createElement("div");
      emptyDiv.className = "search-item";
      const sub = document.createElement("span");
      sub.className = "search-item-sub";
      sub.textContent = "No matching clades or species";
      emptyDiv.appendChild(sub);
      this.results.appendChild(emptyDiv);
      this.results.classList.add("open");
      return;
    }

    this.matches.forEach((n, idx) => {
      const div = document.createElement("div");
      div.className = "search-item" + (idx === 0 ? " active" : "");

      const left = document.createElement("div");
      const nameEl = document.createElement("div");
      nameEl.className = "search-item-name";
      nameEl.textContent = n.name;
      left.appendChild(nameEl);

      if (n.common) {
        const subEl = document.createElement("div");
        subEl.className = "search-item-sub";
        subEl.textContent = n.common;
        left.appendChild(subEl);
      }

      const rankEl = document.createElement("span");
      rankEl.className = "search-item-rank";
      rankEl.textContent = n.rank;

      div.appendChild(left);
      div.appendChild(rankEl);
      div.onclick = () => {
        this.onSelect(n);
        this.input.value = "";
        this.results.classList.remove("open");
      };
      this.results.appendChild(div);
    });

    this.results.classList.add("open");
  }

  private bind(): void {
    this.input.addEventListener("input", () => this.render(this.input.value));

    this.input.addEventListener("keydown", (e) => {
      if (
        !this.results.classList.contains("open") ||
        this.matches.length === 0
      ) {
        return;
      }

      if (e.key === "ArrowDown") {
        e.preventDefault();
        this.activeIdx = (this.activeIdx + 1) % this.matches.length;
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        this.activeIdx =
          (this.activeIdx - 1 + this.matches.length) % this.matches.length;
      } else if (e.key === "Enter") {
        e.preventDefault();
        this.onSelect(this.matches[this.activeIdx]);
        this.input.value = "";
        this.results.classList.remove("open");
        this.input.blur();
        return;
      } else if (e.key === "Escape") {
        this.results.classList.remove("open");
        this.input.blur();
        return;
      }

      Array.from(this.results.children).forEach((el, i) => {
        el.classList.toggle("active", i === this.activeIdx);
      });
    });

    document.addEventListener("click", (e) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest(".search-wrap")) {
        this.results.classList.remove("open");
      }
    });
  }
}
