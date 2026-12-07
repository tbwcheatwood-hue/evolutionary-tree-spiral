import { isTauriRuntime, searchTaxaFts } from "../services/tauriApi";
import type { TaxonNode, TaxonSearchHit } from "../types";

export class SearchController {
  private input: HTMLInputElement;
  private results: HTMLElement;
  private allNodes: TaxonNode[];
  private onSelect: (node: TaxonNode) => void;
  private onSelectHit?: (hit: TaxonSearchHit) => void;
  private matches: Array<{ node?: TaxonNode; hit?: TaxonSearchHit }> = [];
  private activeIdx = 0;
  private debounceTimer: number | null = null;
  private latestSeq = 0;

  constructor(
    input: HTMLInputElement,
    results: HTMLElement,
    allNodes: TaxonNode[],
    onSelect: (node: TaxonNode) => void,
    onSelectHit?: (hit: TaxonSearchHit) => void
  ) {
    this.input = input;
    this.results = results;
    this.allNodes = allNodes;
    this.onSelect = onSelect;
    this.onSelectHit = onSelectHit;
    this.bind();
  }

  public setNodes(allNodes: TaxonNode[]): void {
    this.allNodes = allNodes;
  }

  public setSelectHitHandler(fn: (hit: TaxonSearchHit) => void): void {
    this.onSelectHit = fn;
  }

  public isFocused(): boolean {
    return document.activeElement === this.input;
  }

  private openDropdown(): void {
    this.results.classList.remove("hidden");
    this.results.classList.add("open");
  }

  private closeDropdown(): void {
    this.results.classList.remove("open");
    this.results.classList.add("hidden");
  }

  private scheduleSearch(query: string): void {
    const trimmed = query.trim();
    if (!trimmed) {
      this.closeDropdown();
      this.results.innerHTML = "";
      return;
    }

    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
    }

    if (isTauriRuntime()) {
      this.debounceTimer = window.setTimeout(() => {
        this.debounceTimer = null;
        void this.runFtsSearch(trimmed);
      }, 80);
    } else {
      this.renderLocal(trimmed);
    }
  }

  private async runFtsSearch(query: string): Promise<void> {
    const seq = ++this.latestSeq;
    try {
      const hits = await searchTaxaFts(query, 18);
      if (seq !== this.latestSeq) return;
      this.matches = hits.map((hit) => ({ hit }));
      this.renderMatches();
    } catch {
      if (seq !== this.latestSeq) return;
      this.renderLocal(query);
    }
  }

  private renderLocal(query: string): void {
    const term = query.toLowerCase();
    this.matches = this.allNodes
      .filter(
        (n) =>
          n.name.toLowerCase().includes(term) ||
          (n.common && n.common.toLowerCase().includes(term)) ||
          n.rank.toLowerCase().includes(term)
      )
      .slice(0, 14)
      .map((node) => ({ node }));
    this.renderMatches();
  }

  private renderMatches(): void {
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
      this.openDropdown();
      return;
    }

    this.matches.forEach((m, idx) => {
      const div = document.createElement("div");
      div.className = "search-item" + (idx === 0 ? " active" : "");

      const sci = m.hit ? m.hit.scientific_name : m.node!.name;
      const common = m.hit ? m.hit.common_name : m.node!.common;
      const rank = m.hit ? m.hit.rank : m.node!.rank;
      const extinct = m.hit ? m.hit.extinct : m.node!.extinct;
      const count = m.hit ? m.hit.leaf_count : m.node!.speciesCount;
      const isItalics =
        rank.toLowerCase() === "species" || rank.toLowerCase() === "genus";

      const left = document.createElement("div");
      const nameEl = document.createElement("div");
      nameEl.className = "search-item-name" + (isItalics ? " italic" : "");
      nameEl.textContent = extinct ? `${sci} †` : sci;
      left.appendChild(nameEl);

      const subParts: string[] = [];
      if (common) subParts.push(common);
      if (count > 1) subParts.push(`${count.toLocaleString()} spp.`);
      if (subParts.length > 0) {
        const subEl = document.createElement("div");
        subEl.className = "search-item-sub";
        subEl.textContent = subParts.join(" · ");
        left.appendChild(subEl);
      }

      const rankEl = document.createElement("span");
      rankEl.className = "search-item-rank";
      rankEl.textContent = rank;

      div.appendChild(left);
      div.appendChild(rankEl);
      div.onclick = () => this.activateMatch(m);
      this.results.appendChild(div);
    });

    this.openDropdown();
  }

  private activateMatch(m: { node?: TaxonNode; hit?: TaxonSearchHit }): void {
    if (m.hit && this.onSelectHit) {
      this.onSelectHit(m.hit);
    } else if (m.node) {
      this.onSelect(m.node);
    }
    this.input.value = "";
    this.closeDropdown();
  }

  private bind(): void {
    this.input.addEventListener("input", () =>
      this.scheduleSearch(this.input.value)
    );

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
        this.activateMatch(this.matches[this.activeIdx]);
        this.input.blur();
        return;
      } else if (e.key === "Escape") {
        this.closeDropdown();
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
        this.closeDropdown();
      }
    });
  }
}
