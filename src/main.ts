import "./styles.css";
import {
  BASELINE_SPECIES,
  BIG_FIVE_EXTINCTIONS,
  IUCN_COLORS,
  IUCN_LABELS,
  mergeSpecies,
} from "./data/species";
import { RETICULATE_STYLE } from "./data/reticulateEvents";
import { Helix3DRenderer } from "./engine/helix3d";
import { layoutRoot } from "./engine/layout";
import { LodStreamController } from "./engine/lodStream";
import { SpiralRenderer } from "./engine/renderer";
import { computeSandboxStats } from "./engine/sandbox";
import {
  buildTree,
  findNodeByName,
  findNodeByPathKey,
} from "./engine/tree";
import { VideoRecorderController } from "./engine/videoRecorder";
import {
  DEFAULT_CONFIG,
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
  subscribeMcpEvents,
} from "./services/tauriApi";
import { appState, subscribeState, updateSandbox } from "./state";
import type {
  IucnCode,
  LayoutMode,
  PackInfo,
  ReticulateEvent,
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
import { ChallengeModeController } from "./ui/challengeMode";
import { CommandPaletteController } from "./ui/commandPalette";
import { DetailsPanelController } from "./ui/detailsPanel";
import { ImportExportModalController } from "./ui/importExportModal";
import { renderLegend } from "./ui/legend";
import { PackManagerController } from "./ui/packManager";
import { PaleoMapDrawer } from "./ui/paleoMap";
import { SearchController } from "./ui/search";
import { SettingsModalController } from "./ui/settingsModal";
import { SpecimenViewerController } from "./ui/specimenViewer";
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
  const toggleReticulateBtn = document.getElementById("toggleReticulateBtn")!;
  const openToursBtn = document.getElementById("openToursBtn")!;
  const openChallengeBtn = document.getElementById("openChallengeBtn")!;
  const recordVideoBtn = document.getElementById("recordVideoBtn")!;
  const openImportExportBtn = document.getElementById("openImportExportBtn")!;
  const openPaletteBtn = document.getElementById("openPaletteBtn")!;
  const helix3dHost = document.getElementById("helix3dHost")!;

  const reticulateCard = document.getElementById("reticulateCard")!;
  const reticulateBadge = document.getElementById("reticulateBadge")!;
  const reticulateTitle = document.getElementById("reticulateTitle")!;
  const reticulateSummary = document.getElementById("reticulateSummary")!;
  const reticulateEvidence = document.getElementById("reticulateEvidence")!;
  const reticulateFlyDonorBtn = document.getElementById("reticulateFlyDonorBtn")!;
  const reticulateFlyRecipBtn = document.getElementById("reticulateFlyRecipBtn")!;
  const reticulateCloseBtn = document.getElementById("reticulateCloseBtn")!;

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
      loadConfig().catch(() => structuredClone(DEFAULT_CONFIG)),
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
      handleNodeSelection(node);
    }
  );

  let activeReticulateEvent: ReticulateEvent | null = null;
  const openReticulateCard = (ev: ReticulateEvent) => {
    activeReticulateEvent = ev;
    const st = RETICULATE_STYLE[ev.mechanism];
    reticulateBadge.textContent = `${st.label} · ~${ev.mya} MYA`;
    reticulateBadge.style.color = st.color;
    reticulateBadge.style.borderColor = st.color;
    reticulateTitle.textContent = `${ev.title} (${ev.donorName} → ${ev.recipientName})`;
    reticulateSummary.textContent = ev.summary;
    reticulateEvidence.textContent = `Evidence: ${ev.evidence}`;
    reticulateCard.classList.remove("hidden");
  };
  reticulateCloseBtn.addEventListener("click", () => {
    reticulateCard.classList.add("hidden");
  });
  reticulateFlyDonorBtn.addEventListener("click", () => {
    if (activeReticulateEvent) {
      void flyToTaxonByNameOrId(activeReticulateEvent.donorName);
    }
  });
  reticulateFlyRecipBtn.addEventListener("click", () => {
    if (activeReticulateEvent) {
      void flyToTaxonByNameOrId(activeReticulateEvent.recipientName);
    }
  });

  const handleNodeSelection = (node: TaxonNode) => {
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
  };

  const helix3d = new Helix3DRenderer(
    helix3dHost,
    (node) => {
      handleNodeSelection(node);
    },
    (ev) => openReticulateCard(ev)
  );
  renderer.setReticulateHandler(openReticulateCard);

  const fitOrFlyNode = (node: TaxonNode) => {
    if (appState.layoutMode === "helix3d") {
      helix3d.flyToNode(node);
      handleNodeSelection(node);
    } else {
      renderer.fitToNode(node);
    }
  };

  const flyToTaxonByNameOrId = async (
    name: string,
    taxonId?: number
  ): Promise<void> => {
    if (taxonId && taxonId > 0) {
      await flyToTaxonById(taxonId);
      return;
    }
    const local = findNodeByName(allNodes, name);
    if (local) {
      fitOrFlyNode(local);
      return;
    }
    if (useLodStreaming) {
      const row = await getTaxonByName(name).catch(() => null);
      if (row) {
        await flyToTaxonById(row.id);
      }
    }
  };

  const flyToTaxonById = async (taxonId: number): Promise<void> => {
    const existing = allNodes.find((n) => n.taxonId === taxonId);
    if (!useLodStreaming) {
      if (existing) renderer.fitToNode(existing);
      return;
    }

    focusNodeId = taxonId;
    try {
      const lodLayout =
        appState.layoutMode === "helix3d" ? "spiral" : appState.layoutMode;
      const loc = await locateTaxonWorldCoords(
        taxonId,
        lodLayout,
        appState.showExtinct
      );
      if (loc) {
        if (appState.layoutMode === "helix3d") {
          if (existing) {
            helix3d.flyToNode(existing);
            handleNodeSelection(existing);
          }
          triggerLodQuery(true);
        } else {
          renderer.flyToWorldCoords(
            loc.x,
            loc.y,
            loc.radius,
            existing ?? undefined
          );
          triggerLodQuery(true);
        }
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
      fitOrFlyNode(existing);
    }
  };

  const triggerLodQuery = (immediate = false) => {
    if (!lodStreamer) return;
    const cam = renderer.getCamera();
    const lodLayout =
      appState.layoutMode === "helix3d" ? "spiral" : appState.layoutMode;
    lodStreamer.scheduleViewportQuery(
      {
        layout: lodLayout,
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
            if (appState.layoutMode === "helix3d") {
              helix3d.flyToNode(focused);
            }
          }
        }
        if (appState.layoutMode === "helix3d") {
          helix3d.rebuildSceneGeometry();
        }
        renderLegend(legendEl, lodNodes, (n) => fitOrFlyNode(n));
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

  const specimenViewer = new SpecimenViewerController({
    inlineContainer: document.getElementById("specimenInlineViewport")!,
    modalEl: document.getElementById("specimenCompareModal")!,
    primaryHost: document.getElementById("specimenPrimaryHost")!,
    compareHost: document.getElementById("specimenCompareHost")!,
    modalStatusEl: document.getElementById("specimenCompareStatus")!,
    caliperReadoutEl: document.getElementById("specimenCaliperReadout")!,
    syncToggleEl: document.getElementById("specimenSyncOrbitChk") as HTMLInputElement,
    caliperToggleEl: document.getElementById("specimenCaliperChk") as HTMLInputElement,
    closeBtnEl: document.getElementById("specimenCompareCloseBtn")!,
    loadPrimaryBtnEl: document.getElementById("specimenLoadPrimaryBtn")!,
    loadCompareBtnEl: document.getElementById("specimenLoadCompareBtn")!,
  });

  detailsPanel = new DetailsPanelController(
    aiPanel,
    (node) => fitOrFlyNode(node),
    () => {},
    (taxonId) => {
      void flyToTaxonById(taxonId);
    },
    specimenViewer,
    () => settingsModal.getConfig()
  );

  const challengeModal = new ChallengeModeController({
    modalEl: document.getElementById("challengeModal")!,
    closeBtn: document.getElementById("challengeCloseBtn")!,
    tabMrcaBtn: document.getElementById("challengeTabMrca")!,
    tabDegreesBtn: document.getElementById("challengeTabDegrees")!,
    bodyEl: document.getElementById("challengeBody")!,
    leaderboardEl: document.getElementById("challengeLeaderboard")!,
    onFlyToTaxon: (name, tid) => {
      challengeModal.close();
      void flyToTaxonByNameOrId(name, tid);
    },
  });

  const videoRecorder = new VideoRecorderController({
    getSourceCanvases: () =>
      helix3d.isVisible()
        ? helix3d.getCaptureCanvases()
        : [renderer.getGlCanvas(), renderer.getOverlayCanvas()],
    getConfig: () => settingsModal.getConfig(),
    onStateChange: (recording, elapsed) => {
      recordVideoBtn.classList.toggle("rec-active", recording);
      if (recording) {
        const mins = String(Math.floor(elapsed / 60)).padStart(2, "0");
        const secs = String(elapsed % 60).padStart(2, "0");
        recordVideoBtn.textContent = `■ ${mins}:${secs}`;
      } else {
        recordVideoBtn.textContent = "● Rec";
      }
    },
  });

  const toggleVideoRecording = async () => {
    if (videoRecorder.isRecording()) {
      await videoRecorder.stopAndSave(true);
    } else {
      await videoRecorder.start();
    }
  };

  paleoDrawer = new PaleoMapDrawer(() => {
    appState.showPaleoMap = false;
    togglePaleoBtn.classList.remove("active");
    paleoDrawer.setVisible(false);
  });

  timeScrubber = new TimeScrubberController(() => {
    if (appState.showPaleoMap) {
      paleoDrawer.render();
    }
    if (appState.layoutMode === "helix3d") {
      helix3d.rebuildSceneGeometry();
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
            fitOrFlyNode(node);
          }
        });
      } else {
        fitOrFlyNode(node);
      }
    },
    (title, narration, audioEnabled) => {
      if (videoRecorder.isRecording()) {
        videoRecorder.setCaption(title, narration);
        if (audioEnabled) {
          void videoRecorder.pushTtsNarration(`${title}. ${narration}`);
        }
      }
    },
    () => {
      videoRecorder.clearCaption();
    }
  );

  const switchLayout = (mode: LayoutMode) => {
    if (appState.layoutMode === mode) return;
    appState.layoutMode = mode;
    for (const b of layoutBtns) {
      b.classList.toggle("active", b.dataset.layout === mode);
    }

    const is3d = mode === "helix3d";
    renderer.setPaused(is3d);
    glCanvas.classList.toggle("hidden", is3d);
    overlayCanvas.classList.toggle("hidden", is3d);
    helix3d.setVisible(is3d);
    if (is3d) {
      helix3d.setSelectedNode(selectedNode);
      helix3d.rebuildSceneGeometry();
    } else {
      renderer.morphToLayout(mode);
      if (useLodStreaming) {
        triggerLodQuery(true);
      }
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
    key: "iucn" | "paleo" | "sandbox" | "extinct" | "traits" | "reticulate"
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
    } else if (key === "reticulate") {
      appState.showReticulate = !appState.showReticulate;
      toggleReticulateBtn.classList.toggle("active", appState.showReticulate);
      if (!appState.showReticulate) {
        reticulateCard.classList.add("hidden");
      }
    }
    if (appState.layoutMode === "helix3d") {
      helix3d.rebuildSceneGeometry();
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
    },
    () => {
      void toggleVideoRecording();
    }
  );

  const commandPalette = new CommandPaletteController({
    getAllNodes: () => allNodes,
    onJumpToNode: (n) => fitOrFlyNode(n),
    onJumpToTaxonHit: (hit) => {
      void flyToTaxonById(hit.id);
    },
    onCompareNodes: (a, b) => {
      fitOrFlyNode(a);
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
    onOpenChallenge: (mode) => {
      void challengeModal.open(mode ?? "mrca");
    },
    onToggleVideoRecord: () => {
      void toggleVideoRecording();
    },
  });

  searchCtrl = new SearchController(
    searchInput,
    searchResults,
    allNodes,
    (node) => fitOrFlyNode(node),
    (hit) => {
      void flyToTaxonById(hit.id);
    }
  );

  renderLegend(legendEl, allNodes, (node) => fitOrFlyNode(node));
  renderBreadcrumbs(breadcrumbsEl, root, (node) => fitOrFlyNode(node));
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
  toggleReticulateBtn.addEventListener("click", () => toggleOverlay("reticulate"));
  openChallengeBtn.addEventListener("click", () => {
    void challengeModal.open("mrca");
  });
  recordVideoBtn.addEventListener("click", () => {
    void toggleVideoRecording();
  });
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
    if (appState.layoutMode === "helix3d") {
      helix3d.rebuildSceneGeometry();
    }
  });

  document
    .getElementById("zoomInBtn")!
    .addEventListener("click", () => {
      if (appState.layoutMode === "helix3d") helix3d.zoomBy(1.35);
      else renderer.zoomBy(1.4);
    });
  document
    .getElementById("zoomOutBtn")!
    .addEventListener("click", () => {
      if (appState.layoutMode === "helix3d") helix3d.zoomBy(1 / 1.35);
      else renderer.zoomBy(1 / 1.4);
    });
  document
    .getElementById("resetBtn")!
    .addEventListener("click", () => {
      focusNodeId = null;
      if (appState.layoutMode === "helix3d") helix3d.resetCamera();
      else renderer.resetToRoot();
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
    subscribeMcpEvents({
      onFlyTo: (payload) => {
        if (payload.layout) {
          const m = payload.layout.toLowerCase();
          if (
            m === "spiral" ||
            m === "cladogram" ||
            m === "chronogram" ||
            m === "sunburst" ||
            m === "helix3d"
          ) {
            switchLayout(m);
          }
        }
        void flyToTaxonByNameOrId(payload.taxon, payload.taxon_id ?? undefined);
      },
      onCompare: (payload) => {
        if (payload.taxon_a_id && payload.taxon_b_id) {
          compareTaxonIds = [payload.taxon_a_id, payload.taxon_b_id];
          void flyToTaxonById(payload.taxon_a_id);
          void aiPanel.compareByIds(payload.taxon_a_id, payload.taxon_b_id);
        } else {
          void flyToTaxonByNameOrId(payload.taxon_a);
        }
      },
      onSetTime: (payload) => {
        timeScrubber.setMya(payload.mya);
      },
    }),
  ]);
}

void bootstrap();
