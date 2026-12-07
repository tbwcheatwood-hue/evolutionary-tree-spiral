import type {
  ConservationResult,
  FieldMediaResult,
  LayoutMode,
  SandboxState,
  SilhouetteResult,
  SpeculativeBranch,
  TaxonNode,
} from "./types";

export interface AppState {
  root: TaxonNode | null;
  allNodes: TaxonNode[];
  customSpeciesCount: number;
  selectedPathKey: string;
  comparePathKey: string | null;
  mrcaPathKey: string | null;
  layoutMode: LayoutMode;
  timeMya: number;
  showExtinct: boolean;
  showIucnOverlay: boolean;
  showTraits: boolean;
  showPaleoMap: boolean;
  showReticulate: boolean;
  pinnedKeys: string[];
  activeWorkspaceId: string;
  activeWorkspaceName: string;
  conservationMap: Map<string, ConservationResult>;
  silhouetteMap: Map<string, SilhouetteResult>;
  fieldMediaMap: Map<string, FieldMediaResult>;
  sandbox: SandboxState;
}

type Listener = (state: AppState) => void;

const listeners = new Set<Listener>();

export const appState: AppState = {
  root: null,
  allNodes: [],
  customSpeciesCount: 0,
  selectedPathKey: "LUCA",
  comparePathKey: null,
  mrcaPathKey: null,
  layoutMode: "spiral",
  timeMya: 0,
  showExtinct: true,
  showIucnOverlay: false,
  showTraits: true,
  showPaleoMap: false,
  showReticulate: false,
  pinnedKeys: [],
  activeWorkspaceId: "default",
  activeWorkspaceName: "Default Research",
  conservationMap: new Map(),
  silhouetteMap: new Map(),
  fieldMediaMap: new Map(),
  sandbox: {
    active: false,
    prunedPathKeys: new Set(),
    cancelledExtinctionIds: new Set(),
    triggeredExtinctionIds: new Set(),
    speculativeBranches: [],
  },
};

export function subscribeState(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function notifyState(): void {
  for (const listener of listeners) {
    listener(appState);
  }
}

export function updateSandbox(mutator: (sb: SandboxState) => void): void {
  mutator(appState.sandbox);
  notifyState();
}

export function setSpeculativeBranches(branches: SpeculativeBranch[]): void {
  appState.sandbox.speculativeBranches = branches;
  notifyState();
}
