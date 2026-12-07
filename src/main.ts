import "./styles.css";
import {
  BASELINE_SPECIES,
  BIG_FIVE_EXTINCTIONS,
  IUCN_COLORS,
  IUCN_LABELS,
  mergeSpecies,
} from "./data/species";
import { layoutRoot } from "./engine/layout";
import { LodStreamController } from "./engine/lodStream";
import { SpiralRenderer } from "./engine/renderer";
import { computeSandboxStats } from "./engine/sandbox";
import {
  buildTree,
  findNodeByName,
  findNodeByPathKey,
} from "./engine/tree";
import {
  getActivePackInfo,
  getTaxonByName,
  getTaxonChildren,
  getTaxonLineage,
  isTauriRuntime,
  listCachedConservation,
  loadConfig,
  loadCustomSpecies,
  locateTaxonWorldCoords,
  saveCustomSpecies,
} from "./services/tauriApi";
import { appState, subscribeState, updateSandbox } from "./state";
import type {
  IucnCode,
  LayoutMode,
  PackInfo,
  SpeciesRecord,
  TaxonNode,
  TaxonRow,
  WorkspaceStateSnapshot,
} from "./types";
import { AiPanel } from "./ui/aiPanel";
import {
  renderBreadcrumbs,
  renderBreadcrumbsFromRows,
} from "./ui/breadcrumbs";
import { CommandPaletteController } from "./ui/commandPalette";
import { DetailsPanelController } from "./ui/detailsPanel";
import { ImportExportModalController } from "./ui/importExportModal";
import { renderLegend } from "./ui/legend";
import { PackManagerController } from "./ui/packManager";
import { PaleoMapDrawer } from "./ui/paleoMap";
import { SearchController } from "./ui/search";
import { SettingsModalController } from "./ui/settingsModal";
import { TimeScrubberController } from "./ui/timeScrubber";
import { showToast } from "./ui/toast";
import { ToursController } from "./ui/tours";
import { WorkspacesController } from "./ui/workspaces";

function renderIucnLegend(): void {
  const el = document.getElementById("iucnLegend");
  if (!el) return;
  const codes: IucnCode[] = ["LC", "NT", "VU", "EN", "CR", "EW", "EX"];
  el.innerHTML = `<div class="iucn-legend-title">IUCN Red List</div>`;
  const grid = document.createElement("div");
  grid.className = "iucn-legend-grid";
  for (const code of codes) {
    const item = document.createElement("div");
    item.className = "iucn-legend-item";
    const sw = document.createElement("span");
    sw.className = "iucn-swatch";
    sw.style.background = IUCN_COLORS[code];
    const lbl = document.createElement("span");
    lbl.textContent = `${code} · ${IUCN_LABELS[code]}`;
    item.appendChild(sw);
    item.appendChild(lbl);
    grid.appendChild(item);
  }
  el.appendChild(grid);
}

async function bootstrap(): Promise<void> {
  const glCanvas = document.getElementById("glCanvas") as HTMLCanvasElement;
  const overlayCanvas = document.getElementById(
    "overlayCanvas"
  ) as HTMLCanvasElement;
  const zoomReadout = document.getElementById("zoomReadout")!;
  const breadcrumbsEl = document.getElementById("breadcrumbs")!;
  const legendEl = document.getElementById("legendCard")!;
  const speciesTotalBadge = document.getElementById("speciesTotalBadge")!;
  const budPreviewTooltip = document.getElementById("budPreviewTooltip")!;
  const searchInput = document.getElementById(
    "searchInput"
  ) as HTMLInputElement;
  const searchResults = document.getElementById("searchResults")!;

  const toggleIucnBtn = document.getElementById("toggleIucnBtn")!;
  const togglePaleoBtn = document.getElementById("togglePaleoBtn")!;
  const toggleSandboxBtn = document.getElementById("toggleSandboxBtn")!;
  const toggleExtinctBtn = document.getElementById("toggleExtinctBtn")!;
  const toggleTraitsBtn = document.getElementById("toggleTraitsBtn")!;
  const openToursBtn = document.getElementById("openToursBtn")!;
  const openImportExportBtn = document.getElementById("openImportExportBtn")!;
  const openPaletteBtn = document.getElementById("openPaletteBtn")!;

  const iucnLegendEl = document.getElementById("iucnLegend")!;
  const sandboxBanner = document.getElementById("sandboxBanner")!;
  const sandboxStatsText = document.getElementById("sandboxStatsText")!;
  const sandboxResetBtn = document.getElementById("sandboxResetBtn")!;
  const sandboxExtToggles = document.getElementById(
    "sandboxExtinctionToggles"
  )!;

  const layoutBtns = Array.from(
    document.querySelectorAll<HTMLButtonElement>("#layoutSwitcher .layout-btn")
  );

  // Load persisted config, custom species, cached conservation, and active taxonomy pack info
  const [config, customSpecies, cachedConservation, initialPack] =
    await Promise.all([
      loadConfig().catch(() => ({
        lm_base_url: "http://localhost:1234/v1",
        selected_model: "",
        temperature: 0.35,
        profiles: [
          {
            id: "local-lmstudio",
            name: "LM Studio (Local)",
            provider: "lm_studio" as const,
            base_url: "http://localhost:1234/v1",
            api_key: "",
            model: "",
            temperature: 0.35,
          },
        ],
        fast_profile_id: "local-lmstudio",
        deep_profile_id: "local-lmstudio",
        tts: {
          enabled: false,
          base_url: "http://127.0.0.1:8768",
          voice: "father_fox",
          speed: 1.0,
        },
        active_pack_id: "core",
      })),
      loadCustomSpecies().catch(() => [] as SpeciesRecord[]),
      listCachedConservation().catch(() => []),
      getActivePackInfo().catch(() => null),
    ]);

  for (const c of cachedConservation) {
    appState.conservationMap.set(c.taxon_id.toLowerCase(), c);
  }

  const useLodStreaming = isTauriRuntime();
  let activePack: PackInfo | null = initialPack;
  let currentCustomSpecies: SpeciesRecord[] = customSpecies;
  let focusNodeId: number | null = null;
  let compareTaxonIds: number[] = [];
  let activeTourNames: string[] = [];

  const buildLocalFallbackTree = (speciesList: SpeciesRecord[]) => {
    const built = buildTree(speciesList);
    layoutRoot(built.root, appState.layoutMode);
    appState.root = built.root;
    appState.allNodes = built.allNodes;
    appState.customSpeciesCount = Math.max(
      0,
      speciesList.length - BASELINE_SPECIES.length
    );
    return built;
  };

  let { root, allNodes } = buildLocalFallbackTree(
    mergeSpecies(BASELINE_SPECIES, currentCustomSpecies)
  );
  let selectedNode: TaxonNode = root;

  const updateHudPackBadge = (visibleCount: number) => {
    if (activePack) {
      speciesTotalBadge.textContent = `${activePack.total_nodes.toLocaleString()} taxa · LOD ${visibleCount.toLocaleString()} visible`;
    } else {
      speciesTotalBadge.textContent = `${root.speciesCount.toLocaleString()} Species`;
    }
  };
  updateHudPackBadge(allNodes.length);
  renderIucnLegend();

  let detailsPanel: DetailsPanelController;
  let paleoDrawer: PaleoMapDrawer;
  let searchCtrl: SearchController;
  let timeScrubber: TimeScrubberController;
  let lodStreamer: LodStreamController | null = null;
  const budChildrenCache = new Map<number, TaxonRow[]>();
  let hoveredBudTaxonId: number | null = null;
  let budHoverTimer: number | null = null;

  const updateBreadcrumbsForNode = (node: TaxonNode) => {
    if (useLodStreaming && node.taxonId && node.taxonId > 0) {
      void getTaxonLineage(node.taxonId)
        .then((rows) => {
          if (selectedNode.taxonId === node.taxonId && rows.length > 0) {
            renderBreadcrumbsFromRows(breadcrumbsEl, rows, (tid) => {
              void flyToTaxonById(tid);
            });
          }
        })
        .catch(() => {
          renderBreadcrumbs(breadcrumbsEl, node, (target) =>
            renderer.fitToNode(target)
          );
        });
    } else {
      renderBreadcrumbs(breadcrumbsEl, node, (target) =>
        renderer.fitToNode(target)
      );
    }
  };

  const renderer = new SpiralRenderer(
    glCanvas,
    overlayCanvas,
    zoomReadout,
    root,
    allNodes,
    (node) => {
      selectedNode = node;
      appState.selectedPathKey = node.pathKey;
      if (node.taxonId && node.taxonId > 0) {
        focusNodeId = node.taxonId;
      }
      updateBreadcrumbsForNode(node);
      detailsPanel.update(node);
      if (appState.showPaleoMap) {
        void paleoDrawer.loadForTaxon(node.name);
      }
    }
  );

  const flyToTaxonById = async (taxonId: number): Promise<void> => {
    const existing = allNodes.find((n) => n.taxonId === taxonId);
    if (!useLodStreaming) {
      if (existing) renderer.fitToNode(existing);
      return;
    }

    focusNodeId = taxonId;
    try {
      const loc = await locateTaxonWorldCoords(
        taxonId,
        appState.layoutMode,
        appState.showExtinct
      );
      if (loc) {
        renderer.flyToWorldCoords(
          loc.x,
          loc.y,
          loc.radius,
          existing ?? undefined
        );
        triggerLodQuery(true);
        if (!existing && loc.taxon) {
          // Details & breadcrumbs refresh when the immediate LOD batch returns
          renderBreadcrumbsFromRows(breadcrumbsEl, loc.lineage, (tid) => {
            void flyToTaxonById(tid);
          });
        }
        return;
      }
    } catch {
      // fallback below
    }
    if (existing) {
      renderer.fitToNode(existing);
    }
  };

  const triggerLodQuery = (immediate = false) => {
    if (!lodStreamer) return;
    const cam = renderer.getCamera();
    lodStreamer.scheduleViewportQuery(
      {
        layout: appState.layoutMode,
        camX: cam.x,
        camY: cam.y,
        viewportW: window.innerWidth,
        viewportH: window.innerHeight,
        zoom: cam.zoom,
        maxMya: appState.timeMya,
        showExtinct: appState.showExtinct,
        focusNodeId,
        compareIds: compareTaxonIds,
        tourTaxonNames: activeTourNames,
      },
      immediate
    );
  };

  if (useLodStreaming) {
    lodStreamer = new LodStreamController({
      onBatchApplied: (lodRoot, lodNodes, packInfo) => {
        activePack = packInfo;
        root = lodRoot;
        allNodes = lodNodes;
        appState.root = lodRoot;
        appState.allNodes = lodNodes;
        renderer.setLodBatch(lodRoot, lodNodes);

        if (focusNodeId) {
          const focused = lodNodes.find((n) => n.taxonId === focusNodeId);
          if (focused && selectedNode.taxonId !== focused.taxonId) {
            selectedNode = focused;
            appState.selectedPathKey = focused.pathKey;
            updateBreadcrumbsForNode(focused);
            detailsPanel.update(focused);
          }
        }
        renderLegend(legendEl, lodNodes, (n) => renderer.fitToNode(n));
        updateHudPackBadge(lodNodes.length);
      },
      onEvict: (evicted) => {
        renderer.evictTaxonResources(evicted.scientific_name);
      },
      onError: () => {
        // Keep current rendered frame on transient error
      },
    });

    renderer.setLodCallbacks({
      lodMode: true,
      onViewportChange: (_cam, immediate) => triggerLodQuery(immediate),
      onHoverBud: (node, sx, sy) => {
        if (budHoverTimer !== null) {
          window.clearTimeout(budHoverTimer);
          budHoverTimer = null;
        }
        if (!node || !node.taxonId || node.taxonId <= 0) {
          hoveredBudTaxonId = null;
          budPreviewTooltip.classList.add("hidden");
          return;
        }
        const tid = node.taxonId;
        budPreviewTooltip.style.left = `${Math.min(window.innerWidth - 270, sx + 14)}px`;
        budPreviewTooltip.style.top = `${Math.min(window.innerHeight - 130, sy + 14)}px`;
        budPreviewTooltip.classList.remove("hidden");

        hoveredBudTaxonId = tid;

        const paintPreview = (children: TaxonRow[]) => {
          if (hoveredBudTaxonId !== tid) return;
          const topList = children
            .slice(0, 4)
            .map(
              (c) =>
                `<div>• <strong>${c.scientific_name}</strong> (${c.leaf_count.toLocaleString()} spp.)</div>`
            )
            .join("");
          budPreviewTooltip.innerHTML = `<div style="font-weight:700;margin-bottom:3px">${node.name} · ${node.speciesCount.toLocaleString()} spp.</div>${topList || "<div>Click to zoom &amp; expand</div>"}`;
        };

        const cached = budChildrenCache.get(tid);
        if (cached) {
          budChildrenCache.delete(tid);
          budChildrenCache.set(tid, cached);
          paintPreview(cached);
        } else {
          budPreviewTooltip.innerHTML = `<strong>${node.name}</strong> · ${node.speciesCount.toLocaleString()} spp.<br/><span style="color:#8b949e">Hovering...</span>`;
          budHoverTimer = window.setTimeout(() => {
            budHoverTimer = null;
            if (hoveredBudTaxonId !== tid) return;
            void getTaxonChildren(tid, 4).then((rows) => {
              while (budChildrenCache.size >= 500) {
                const oldest = budChildrenCache.keys().next().value;
                if (oldest === undefined) break;
                budChildrenCache.delete(oldest);
              }
              budChildrenCache.set(tid, rows);
              paintPreview(rows);
            });
          }, 120);
        }
      },
    });
  }

  const settingsModal = new SettingsModalController(config, () => {
    aiPanel.syncConnectionState();
  });

  const packManager = new PackManagerController((packInfo) => {
    activePack = packInfo;
    focusNodeId = null;
    compareTaxonIds = [];
    budChildrenCache.clear();
    lodStreamer?.clearCache();
    renderer.setCameraDirect(0, 0, 1.0);
    updateHudPackBadge(allNodes.length);
    triggerLodQuery(true);
  });
  settingsModal.attachPackManager(packManager);

  speciesTotalBadge.addEventListener("click", () => {
    settingsModal.open("packs");
  });

  const applyCustomTreeUpdate = (
    allCustom: SpeciesRecord[],
    focusParentPathKey?: string
  ) => {
    currentCustomSpecies = allCustom;
    if (useLodStreaming) {
      triggerLodQuery(true);
      return;
    }
    const rebuilt = buildLocalFallbackTree(
      mergeSpecies(BASELINE_SPECIES, currentCustomSpecies)
    );
    root = rebuilt.root;
    allNodes = rebuilt.allNodes;
    const nextSelected =
      (focusParentPathKey
        ? findNodeByPathKey(allNodes, focusParentPathKey)
        : null) ??
      findNodeByPathKey(allNodes, appState.selectedPathKey) ??
      root;
    selectedNode = nextSelected;
    renderer.setTree(root, allNodes, selectedNode);
    searchCtrl.setNodes(allNodes);
    renderLegend(legendEl, allNodes, (n) => renderer.fitToNode(n));
    renderer.fitToNode(selectedNode);
    updateHudPackBadge(allNodes.length);
  };

  const aiPanel = new AiPanel({
    getState: () => settingsModal.getState(),
    getAllNodes: () => allNodes,
    onRetryConnection: () => settingsModal.checkConnection(),
    onOpenSettings: () => settingsModal.open("ai"),
    onBranchExpanded: (allCustom, addedCount, parentNode) => {
      showToast(
        `Merged ${addedCount} new taxa under ${parentNode.name}`,
        "success"
      );
      applyCustomTreeUpdate(allCustom, parentNode.pathKey);
    },
    onHighlightComparison: (target, mrca) => {
      appState.comparePathKey = target?.pathKey ?? null;
      appState.mrcaPathKey = mrca?.pathKey ?? null;
      compareTaxonIds = target?.taxonId ? [target.taxonId] : [];
      renderer.setComparisonHighlight(target, mrca);
      if (useLodStreaming) triggerLodQuery(true);
    },
    onNavigateToNode: (node) => renderer.fitToNode(node),
    onComparisonTargetChanged: (target, mrca) => {
      detailsPanel.setCompareContext(target, mrca);
    },
  });

  detailsPanel = new DetailsPanelController(
    aiPanel,
    (node) => renderer.fitToNode(node),
    () => {},
    (taxonId) => {
      void flyToTaxonById(taxonId);
    }
  );

  paleoDrawer = new PaleoMapDrawer(() => {
    appState.showPaleoMap = false;
    togglePaleoBtn.classList.remove("active");
    paleoDrawer.setVisible(false);
  });

  timeScrubber = new TimeScrubberController(() => {
    if (appState.showPaleoMap) {
      paleoDrawer.render();
    }
  });

  const toursCtrl = new ToursController(
    () => allNodes,
    () => settingsModal.getState().config,
    (node, mya) => {
      timeScrubber.setMya(mya);
      if (useLodStreaming && node.name) {
        activeTourNames = [node.name];
        void getTaxonByName(node.name).then((row) => {
          if (row) {
            void flyToTaxonById(row.id);
          } else {
            renderer.fitToNode(node);
          }
        });
      } else {
        renderer.fitToNode(node);
      }
    }
  );

  const switchLayout = (mode: LayoutMode) => {
    if (appState.layoutMode === mode) return;
    appState.layoutMode = mode;
    for (const b of layoutBtns) {
      b.classList.toggle("active", b.dataset.layout === mode);
    }
    renderer.morphToLayout(mode);
    if (useLodStreaming) {
      triggerLodQuery(true);
    }
  };

  const syncSandboxUi = () => {
    const sb = appState.sandbox;
    toggleSandboxBtn.classList.toggle("active", sb.active);
    sandboxBanner.classList.toggle("hidden", !sb.active);
    const stats = computeSandboxStats(root, sb);
    sandboxStatsText.textContent = `${stats.prunedCladeCount} pruned · ${stats.lostSpecies}/${stats.totalSpecies} species lost (${stats.lostPct}%)`;

    sandboxExtToggles.innerHTML = "";
    for (const ev of BIG_FIVE_EXTINCTIONS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ext-chip";
      const isCancelled = sb.cancelledExtinctionIds.has(ev.id);
      if (isCancelled) btn.classList.add("cancelled");
      btn.style.borderColor = ev.color;
      btn.textContent = isCancelled
        ? `Avert ${ev.name.split(" ")[0]} (Off)`
        : `Trigger ${ev.name.split(" ")[0]} (${ev.mya}M)`;
      btn.onclick = () => {
        updateSandbox((s) => {
          if (s.cancelledExtinctionIds.has(ev.id)) {
            s.cancelledExtinctionIds.delete(ev.id);
          } else {
            s.cancelledExtinctionIds.add(ev.id);
          }
        });
        timeScrubber.renderExtinctionMarkers();
      };
      sandboxExtToggles.appendChild(btn);
    }
    detailsPanel.update(selectedNode);
  };

  const toggleOverlay = (
    key: "iucn" | "paleo" | "sandbox" | "extinct" | "traits"
  ) => {
    if (key === "iucn") {
      appState.showIucnOverlay = !appState.showIucnOverlay;
      toggleIucnBtn.classList.toggle("active", appState.showIucnOverlay);
      iucnLegendEl.classList.toggle("hidden", !appState.showIucnOverlay);
    } else if (key === "paleo") {
      appState.showPaleoMap = !appState.showPaleoMap;
      togglePaleoBtn.classList.toggle("active", appState.showPaleoMap);
      paleoDrawer.setVisible(appState.showPaleoMap);
      if (appState.showPaleoMap) {
        void paleoDrawer.loadForTaxon(selectedNode.name);
      }
    } else if (key === "sandbox") {
      updateSandbox((sb) => {
        sb.active = !sb.active;
      });
    } else if (key === "extinct") {
      appState.showExtinct = !appState.showExtinct;
      toggleExtinctBtn.classList.toggle("active", appState.showExtinct);
      if (useLodStreaming) {
        triggerLodQuery(true);
      }
    } else if (key === "traits") {
      appState.showTraits = !appState.showTraits;
      toggleTraitsBtn.classList.toggle("active", appState.showTraits);
    }
  };

  const captureWorkspaceSnapshot = (): WorkspaceStateSnapshot => {
    const cam = renderer.getCamera();
    return {
      camX: cam.tx,
      camY: cam.ty,
      camZoom: cam.tzoom,
      layoutMode: appState.layoutMode,
      timeMya: appState.timeMya,
      selectedPathKey: selectedNode.pathKey,
      comparePathKey: appState.comparePathKey,
      showExtinct: appState.showExtinct,
      showIucnOverlay: appState.showIucnOverlay,
      showTraits: appState.showTraits,
      showPaleoMap: appState.showPaleoMap,
      pinnedKeys: [...appState.pinnedKeys],
    };
  };

  const applyWorkspaceSnapshot = (snap: WorkspaceStateSnapshot) => {
    appState.showExtinct = snap.showExtinct;
    appState.showIucnOverlay = snap.showIucnOverlay;
    appState.showTraits = snap.showTraits;
    appState.showPaleoMap = snap.showPaleoMap;
    appState.pinnedKeys = [...(snap.pinnedKeys ?? [])];

    toggleExtinctBtn.classList.toggle("active", snap.showExtinct);
    toggleIucnBtn.classList.toggle("active", snap.showIucnOverlay);
    iucnLegendEl.classList.toggle("hidden", !snap.showIucnOverlay);
    toggleTraitsBtn.classList.toggle("active", snap.showTraits);
    togglePaleoBtn.classList.toggle("active", snap.showPaleoMap);
    paleoDrawer.setVisible(snap.showPaleoMap);

    if (snap.layoutMode && snap.layoutMode !== appState.layoutMode) {
      switchLayout(snap.layoutMode);
    }
    timeScrubber.setMya(snap.timeMya ?? 0);

    const target = findNodeByPathKey(allNodes, snap.selectedPathKey) ?? root;
    selectedNode = target;
    appState.selectedPathKey = target.pathKey;
    renderer.setCameraDirect(snap.camX, snap.camY, snap.camZoom);
    triggerLodQuery(true);
    updateBreadcrumbsForNode(target);
    detailsPanel.update(target);

    if (snap.comparePathKey) {
      const cmp = findNodeByPathKey(allNodes, snap.comparePathKey);
      if (cmp) {
        void aiPanel.compareWith(cmp);
      }
    }
  };

  const workspacesCtrl = new WorkspacesController(
    captureWorkspaceSnapshot,
    applyWorkspaceSnapshot
  );

  const importExportModal = new ImportExportModalController(
    () => root,
    () => renderer.getCompositePngBlob(),
    async (records) => {
      const existingSci = new Set(
        [...BASELINE_SPECIES, ...currentCustomSpecies].map((s) =>
          s.species.toLowerCase()
        )
      );
      const fresh = records.filter(
        (r) => !existingSci.has(r.species.toLowerCase())
      );
      const merged = [...currentCustomSpecies, ...fresh];
      await saveCustomSpecies(merged);
      applyCustomTreeUpdate(merged);
    }
  );

  const commandPalette = new CommandPaletteController({
    getAllNodes: () => allNodes,
    onJumpToNode: (n) => renderer.fitToNode(n),
    onJumpToTaxonHit: (hit) => {
      void flyToTaxonById(hit.id);
    },
    onCompareNodes: (a, b) => {
      renderer.fitToNode(a);
      void aiPanel.compareWith(b);
    },
    onCompareHits: (a, b) => {
      compareTaxonIds = [a.id, b.id];
      void flyToTaxonById(a.id);
      void aiPanel.compareByIds(a.id, b.id);
    },
    onSwitchLayout: (mode) => switchLayout(mode),
    onToggleOverlay: (key) => toggleOverlay(key),
    onLaunchTour: (tourId) => toursCtrl.startTour(tourId),
    onOpenImportExport: () => importExportModal.open(),
    onOpenSettings: (tab) => settingsModal.open(tab ?? "ai"),
    onCreateWorkspace: (name) => {
      void workspacesCtrl.createWorkspaceByName(name);
    },
  });

  searchCtrl = new SearchController(
    searchInput,
    searchResults,
    allNodes,
    (node) => renderer.fitToNode(node),
    (hit) => {
      void flyToTaxonById(hit.id);
    }
  );

  renderLegend(legendEl, allNodes, (node) => renderer.fitToNode(node));
  renderBreadcrumbs(breadcrumbsEl, root, (node) => renderer.fitToNode(node));
  detailsPanel.update(root);

  for (const btn of layoutBtns) {
    btn.addEventListener("click", () => {
      const mode = (btn.dataset.layout as LayoutMode) || "spiral";
      switchLayout(mode);
    });
  }

  toggleIucnBtn.addEventListener("click", () => toggleOverlay("iucn"));
  togglePaleoBtn.addEventListener("click", () => toggleOverlay("paleo"));
  toggleSandboxBtn.addEventListener("click", () => toggleOverlay("sandbox"));
  toggleExtinctBtn.addEventListener("click", () => toggleOverlay("extinct"));
  toggleTraitsBtn.addEventListener("click", () => toggleOverlay("traits"));
  openImportExportBtn.addEventListener("click", () => importExportModal.open());
  openPaletteBtn.addEventListener("click", () => commandPalette.open());
  openToursBtn.addEventListener("click", () => {
    const first = findNodeByName(allNodes, "LUCA");
    if (first || useLodStreaming) {
      toursCtrl.startTour("luca");
    }
  });

  sandboxResetBtn.addEventListener("click", () => {
    updateSandbox((sb) => {
      sb.prunedPathKeys.clear();
      sb.cancelledExtinctionIds.clear();
      sb.triggeredExtinctionIds.clear();
      sb.speculativeBranches = [];
    });
    timeScrubber.renderExtinctionMarkers();
    showToast("Sandbox reset to baseline phylogeny", "info");
  });

  subscribeState(() => {
    syncSandboxUi();
  });

  document
    .getElementById("zoomInBtn")!
    .addEventListener("click", () => renderer.zoomBy(1.4));
  document
    .getElementById("zoomOutBtn")!
    .addEventListener("click", () => renderer.zoomBy(1 / 1.4));
  document
    .getElementById("resetBtn")!
    .addEventListener("click", () => {
      focusNodeId = null;
      renderer.resetToRoot();
    });

  window.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (commandPalette.isOpen()) {
        commandPalette.close();
      } else {
        commandPalette.open();
      }
      return;
    }

    if (
      settingsModal.isOpen() ||
      commandPalette.isOpen() ||
      importExportModal.isOpen() ||
      searchCtrl.isFocused()
    ) {
      if (e.key === "Escape") {
        if (settingsModal.isOpen()) settingsModal.close();
        if (commandPalette.isOpen()) commandPalette.close();
        if (importExportModal.isOpen()) importExportModal.close();
      }
      return;
    }

    const activeTag = document.activeElement?.tagName.toLowerCase();
    if (
      activeTag === "input" ||
      activeTag === "textarea" ||
      activeTag === "select"
    ) {
      return;
    }

    if (e.key === "+" || e.key === "=") {
      renderer.zoomBy(1.35);
    } else if (e.key === "-" || e.key === "_") {
      renderer.zoomBy(1 / 1.35);
    } else if (e.key === "Escape") {
      focusNodeId = null;
      renderer.resetToRoot();
    }
  });

  renderer.start();
  if (useLodStreaming) {
    triggerLodQuery(true);
  }
  await Promise.allSettled([
    settingsModal.checkConnection(),
    workspacesCtrl.init(),
  ]);
}

void bootstrap();
