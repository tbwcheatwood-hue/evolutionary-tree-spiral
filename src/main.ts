import "./styles.css";
import { BASELINE_SPECIES, mergeSpecies } from "./data/species";
import { layoutRoot } from "./engine/layout";
import { SpiralRenderer } from "./engine/renderer";
import { buildTree, findNodeByPathKey } from "./engine/tree";
import {
  DEFAULT_CONFIG,
  loadConfig,
  loadCustomSpecies,
} from "./services/tauriApi";
import type { SpeciesRecord, TaxonNode } from "./types";
import { AiPanel } from "./ui/aiPanel";
import { renderBreadcrumbs } from "./ui/breadcrumbs";
import { DetailsPanelController } from "./ui/detailsPanel";
import { renderLegend } from "./ui/legend";
import { SearchController } from "./ui/search";
import { SettingsModalController } from "./ui/settingsModal";

async function bootstrap(): Promise<void> {
  const [config, customSpecies] = await Promise.all([
    loadConfig().catch(() => ({ ...DEFAULT_CONFIG })),
    loadCustomSpecies().catch(() => [] as SpeciesRecord[]),
  ]);

  let currentSpecies = mergeSpecies(BASELINE_SPECIES, customSpecies);
  let tree = buildTree(currentSpecies);
  layoutRoot(tree.root);

  const canvas = document.getElementById("canvas") as HTMLCanvasElement;
  const zoomReadout = document.getElementById("zoomReadout")!;
  const breadcrumbsEl = document.getElementById("breadcrumbs")!;
  const legendCard = document.getElementById("legendCard")!;
  const searchInput = document.getElementById("searchInput") as HTMLInputElement;
  const searchResults = document.getElementById("searchResults")!;
  const speciesTotalBadge = document.getElementById("speciesTotalBadge")!;

  const updateSpeciesBadge = (total: number, customCount: number): void => {
    speciesTotalBadge.textContent =
      customCount > 0
        ? `${total} species (+${customCount} AI)`
        : `${total} species`;
  };
  updateSpeciesBadge(tree.root.speciesCount, tree.customSpeciesCount);

  let renderer!: SpiralRenderer;
  let searchController!: SearchController;
  let detailsController!: DetailsPanelController;
  let aiPanel!: AiPanel;

  const settingsModal = new SettingsModalController(config, () => {
    aiPanel?.syncConnectionState();
  });

  const handleSelectNode = (node: TaxonNode): void => {
    renderBreadcrumbs(breadcrumbsEl, node, (target) => {
      renderer.fitToNode(target);
    });
    detailsController.update(node);
  };

  aiPanel = new AiPanel({
    getState: () => settingsModal.getState(),
    getAllNodes: () => tree.allNodes,
    onRetryConnection: () => settingsModal.checkConnection(),
    onOpenSettings: () => settingsModal.open(),
    onHighlightComparison: (target, mrca) => {
      renderer.setComparisonHighlight(target, mrca);
    },
    onNavigateToNode: (node) => {
      renderer.fitToNode(node);
    },
    onBranchExpanded: (allCustom, _addedCount, parentNode) => {
      const targetPathKey = parentNode.pathKey;
      currentSpecies = mergeSpecies(BASELINE_SPECIES, allCustom);
      tree = buildTree(currentSpecies);
      layoutRoot(tree.root);

      const nextSelected =
        findNodeByPathKey(tree.allNodes, targetPathKey) ?? tree.root;
      renderer.setTree(tree.root, nextSelected);
      searchController.setNodes(tree.allNodes);
      renderLegend(legendCard, tree.allNodes, (n) => renderer.fitToNode(n));
      updateSpeciesBadge(tree.root.speciesCount, tree.customSpeciesCount);
      renderer.fitToNode(nextSelected);
    },
  });

  detailsController = new DetailsPanelController(aiPanel, (node) => {
    renderer.fitToNode(node);
  });

  renderer = new SpiralRenderer(
    canvas,
    zoomReadout,
    tree.root,
    handleSelectNode
  );

  searchController = new SearchController(
    searchInput,
    searchResults,
    tree.allNodes,
    (node) => renderer.fitToNode(node)
  );

  renderLegend(legendCard, tree.allNodes, (n) => renderer.fitToNode(n));

  document.getElementById("zoomInBtn")?.addEventListener("click", () => {
    renderer.zoomBy(2.1);
  });
  document.getElementById("zoomOutBtn")?.addEventListener("click", () => {
    renderer.zoomBy(1 / 2.1);
  });
  document.getElementById("resetBtn")?.addEventListener("click", () => {
    renderer.resetToRoot();
  });

  window.addEventListener("keydown", (e) => {
    if (settingsModal.isOpen()) {
      if (e.key === "Escape") {
        settingsModal.close();
      }
      return;
    }

    const activeTag = document.activeElement?.tagName.toLowerCase();
    if (
      searchController.isFocused() ||
      activeTag === "input" ||
      activeTag === "textarea" ||
      activeTag === "select"
    ) {
      return;
    }

    if (e.key === "Escape") {
      renderer.resetToRoot();
    } else if (e.key === "+" || e.key === "=") {
      renderer.zoomBy(1.8);
    } else if (e.key === "-") {
      renderer.zoomBy(1 / 1.8);
    }
  });

  renderer.start();
  void settingsModal.checkConnection();
}

void bootstrap();
