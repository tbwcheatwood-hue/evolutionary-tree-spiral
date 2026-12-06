import type { TaxonNode } from "../types";

const LEGEND_TARGETS = [
  "LUCA",
  "Bacteria",
  "Archaea",
  "Animalia",
  "Plantae",
  "Fungi",
  "Protista",
];

export function renderLegend(
  container: HTMLElement,
  allNodes: TaxonNode[],
  onSelect: (node: TaxonNode) => void
): void {
  container.innerHTML = "";
  for (const name of LEGEND_TARGETS) {
    const target = allNodes.find((n) => n.name === name);
    if (!target) continue;

    const pill = document.createElement("button");
    pill.className = "legend-pill";

    const swatch = document.createElement("span");
    swatch.className = "legend-swatch";
    swatch.style.background = target.color;

    pill.appendChild(swatch);
    pill.appendChild(document.createTextNode(name));
    pill.onclick = () => onSelect(target);
    container.appendChild(pill);
  }
}
