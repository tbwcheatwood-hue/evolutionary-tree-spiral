import { getLineage } from "../engine/tree";
import type { TaxonNode } from "../types";

export function renderBreadcrumbs(
  container: HTMLElement,
  node: TaxonNode,
  onSelect: (n: TaxonNode) => void
): void {
  const lineage = getLineage(node);
  container.innerHTML = "";

  lineage.forEach((n, idx) => {
    if (idx > 0) {
      const sep = document.createElement("span");
      sep.className = "crumb-sep";
      sep.textContent = "›";
      container.appendChild(sep);
    }

    const btn = document.createElement("button");
    btn.className = "crumb";

    const rankSpan = document.createElement("span");
    rankSpan.className = "crumb-rank";
    rankSpan.textContent = n.rank.slice(0, 3);

    btn.appendChild(rankSpan);
    btn.appendChild(document.createTextNode(n.name));
    btn.onclick = () => onSelect(n);
    container.appendChild(btn);
  });
}
