import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  AlignmentResult,
  AppConfig,
  BioacousticsResult,
  ChallengeScore,
  ChatMessage,
  ConservationResult,
  ExpandCladeResult,
  FieldMediaResult,
  FieldNote,
  FossilResult,
  HealthCheckResult,
  LineageRank,
  LocateTaxonResult,
  LodQueryRequest,
  LodViewportBatch,
  McpComparePayload,
  McpFlyToPayload,
  McpSetTimePayload,
  McpStatus,
  MrcaPackResult,
  PackBuildProgress,
  PackInfo,
  SilhouetteResult,
  SpeciesRecord,
  SpecimenResult,
  TaxonRow,
  TaxonSearchHit,
  TtsSpeakResult,
  WorkspaceRecord,
} from "../types";

export const DEFAULT_CONFIG: AppConfig = {
  lm_base_url: "http://localhost:1234/v1",
  selected_model: "",
  temperature: 0.4,
  profiles: [
    {
      id: "local-lmstudio",
      name: "LM Studio (Local)",
      provider: "lm_studio",
      base_url: "http://localhost:1234/v1",
      api_key: "",
      model: "",
      temperature: 0.4,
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
  xeno_canto_api_key: "",
  mcp_enabled: false,
  mcp_port: 8770,
};

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function loadConfig(): Promise<AppConfig> {
  if (!isTauriRuntime()) return structuredClone(DEFAULT_CONFIG);
  return invoke<AppConfig>("load_config");
}

export async function saveConfig(config: AppConfig): Promise<AppConfig> {
  if (!isTauriRuntime()) return config;
  return invoke<AppConfig>("save_config", { config });
}

export async function loadCustomSpecies(): Promise<SpeciesRecord[]> {
  if (!isTauriRuntime()) return [];
  return invoke<SpeciesRecord[]>("load_custom_species");
}

export async function saveCustomSpecies(
  species: SpeciesRecord[]
): Promise<SpeciesRecord[]> {
  if (!isTauriRuntime()) return species;
  return invoke<SpeciesRecord[]>("save_custom_species", { species });
}

export async function lmHealthCheck(
  baseUrl: string,
  apiKey?: string
): Promise<HealthCheckResult> {
  if (!isTauriRuntime()) {
    return {
      connected: false,
      models: [],
      error: "Not running inside Tauri desktop shell",
      endpoint: baseUrl,
    };
  }
  return invoke<HealthCheckResult>("lm_health_check", {
    baseUrl,
    apiKey: apiKey ?? null,
  });
}

export async function lmChatStream(params: {
  baseUrl: string;
  apiKey?: string;
  model: string;
  messages: ChatMessage[];
  temperature: number;
  requestId: string;
}): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error("AI streaming requires the Tauri desktop shell");
  }
  return invoke<string>("lm_chat_stream", {
    baseUrl: params.baseUrl,
    apiKey: params.apiKey ?? null,
    model: params.model,
    messages: params.messages,
    temperature: params.temperature,
    requestId: params.requestId,
  });
}

export async function lmExpandClade(params: {
  baseUrl: string;
  apiKey?: string;
  model: string;
  lineage: LineageRank[];
  existingChildren: string[];
  existingSpecies: string[];
  temperature: number;
}): Promise<ExpandCladeResult> {
  if (!isTauriRuntime()) {
    throw new Error("Clade expansion requires the Tauri desktop shell");
  }
  return invoke<ExpandCladeResult>("lm_expand_clade", {
    baseUrl: params.baseUrl,
    apiKey: params.apiKey ?? null,
    model: params.model,
    lineage: params.lineage,
    existingChildren: params.existingChildren,
    existingSpecies: params.existingSpecies,
    temperature: params.temperature,
  });
}

export interface SpeculativeTaxonDto {
  name: string;
  common: string;
  parent_clade: string;
  mya: number;
  fact: string;
  adaptations: string[];
}

export async function lmSimulateSandbox(params: {
  baseUrl: string;
  apiKey?: string;
  model: string;
  temperature: number;
  eventSummary: string;
  prunedClades: string[];
  survivingSisters: string[];
}): Promise<SpeculativeTaxonDto[]> {
  if (!isTauriRuntime()) {
    throw new Error("Sandbox simulation requires the Tauri desktop shell");
  }
  return invoke<SpeculativeTaxonDto[]>("lm_simulate_sandbox", {
    baseUrl: params.baseUrl,
    apiKey: params.apiKey ?? null,
    model: params.model,
    temperature: params.temperature,
    eventSummary: params.eventSummary,
    prunedClades: params.prunedClades,
    survivingSisters: params.survivingSisters,
  });
}

export async function getTaxonSilhouette(
  taxon: string,
  ancestors?: string[]
): Promise<SilhouetteResult | null> {
  if (!isTauriRuntime()) return null;
  return invoke<SilhouetteResult>("get_taxon_silhouette", {
    taxon,
    ancestors: ancestors ?? null,
  });
}

export async function resolveTaxonMetadata(
  taxon: string
): Promise<ConservationResult | null> {
  if (!isTauriRuntime()) return null;
  return invoke<ConservationResult>("resolve_taxon_metadata", { taxon });
}

export async function listCachedConservation(): Promise<ConservationResult[]> {
  if (!isTauriRuntime()) return [];
  return invoke<ConservationResult[]>("list_cached_conservation");
}

export async function getFossilOccurrences(
  taxonName: string
): Promise<FossilResult> {
  if (!isTauriRuntime()) {
    return {
      taxon_name: taxonName,
      occurrences: [],
      cached: false,
      offline_fallback: true,
    };
  }
  return invoke<FossilResult>("get_fossil_occurrences", { taxonName });
}

export async function compareMolecularMarkers(params: {
  taxonA: string;
  taxonB: string;
  lineageA: string[];
  lineageB: string[];
  marker: string;
  mrcaMya: number | null;
}): Promise<AlignmentResult> {
  if (!isTauriRuntime()) {
    throw new Error("Molecular alignment requires the Tauri desktop shell");
  }
  return invoke<AlignmentResult>("compare_molecular_markers", {
    taxonA: params.taxonA,
    taxonB: params.taxonB,
    lineageA: params.lineageA,
    lineageB: params.lineageB,
    marker: params.marker,
    mrcaMya: params.mrcaMya,
  });
}

export async function importFastaSequences(
  fastaText: string,
  marker: string
): Promise<number> {
  if (!isTauriRuntime()) return 0;
  return invoke<number>("import_fasta_sequences", { fastaText, marker });
}

export async function ttsSpeak(params: {
  baseUrl: string;
  voice: string;
  speed: number;
  text: string;
}): Promise<TtsSpeakResult> {
  if (!isTauriRuntime()) {
    return {
      played: false,
      backend: "none",
      bytes: 0,
      latency_ms: 0,
      error: "Requires Tauri shell",
    };
  }
  return invoke<TtsSpeakResult>("tts_speak", params);
}

export async function ttsStop(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return invoke<boolean>("tts_stop");
}

export async function ttsTestVoice(params: {
  baseUrl: string;
  voice: string;
  speed: number;
}): Promise<TtsSpeakResult> {
  if (!isTauriRuntime()) {
    return {
      played: false,
      backend: "none",
      bytes: 0,
      latency_ms: 0,
      error: "Requires Tauri shell",
    };
  }
  return invoke<TtsSpeakResult>("tts_test_voice", params);
}

export async function listWorkspaces(): Promise<WorkspaceRecord[]> {
  if (!isTauriRuntime()) return [];
  return invoke<WorkspaceRecord[]>("list_workspaces");
}

export async function saveWorkspace(
  id: string,
  name: string,
  stateJson: string
): Promise<WorkspaceRecord> {
  if (!isTauriRuntime()) {
    return { id, name, state_json: stateJson, updated_at: Date.now() };
  }
  return invoke<WorkspaceRecord>("save_workspace", { id, name, stateJson });
}

export async function renameWorkspace(id: string, name: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke<void>("rename_workspace", { id, name });
}

export async function loadWorkspace(
  id: string
): Promise<WorkspaceRecord | null> {
  if (!isTauriRuntime()) return null;
  return invoke<WorkspaceRecord | null>("load_workspace", { id });
}

export async function deleteWorkspace(id: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke<void>("delete_workspace", { id });
}

export async function saveFieldNote(
  workspaceId: string,
  taxonId: string,
  markdown: string
): Promise<FieldNote> {
  if (!isTauriRuntime()) {
    return {
      workspace_id: workspaceId,
      taxon_id: taxonId,
      markdown,
      updated_at: Date.now(),
    };
  }
  return invoke<FieldNote>("save_field_note", {
    workspaceId,
    taxonId,
    markdown,
  });
}

export async function loadFieldNote(
  workspaceId: string,
  taxonId: string
): Promise<FieldNote | null> {
  if (!isTauriRuntime()) return null;
  return invoke<FieldNote | null>("load_field_note", {
    workspaceId,
    taxonId,
  });
}

export interface StreamHandlers {
  onToken: (payload: { request_id: string; token: string }) => void;
  onDone: (payload: { request_id: string; full_text: string }) => void;
  onError: (payload: { request_id: string; error: string }) => void;
}

export async function subscribeLmStream(
  handlers: StreamHandlers
): Promise<UnlistenFn[]> {
  if (!isTauriRuntime()) return [];
  const u1 = await listen<{ request_id: string; token: string }>(
    "lm-token",
    (e) => handlers.onToken(e.payload)
  );
  const u2 = await listen<{ request_id: string; full_text: string }>(
    "lm-done",
    (e) => handlers.onDone(e.payload)
  );
  const u3 = await listen<{ request_id: string; error: string }>(
    "lm-error",
    (e) => handlers.onError(e.payload)
  );
  return [u1, u2, u3];
}

/* =====================================================================
 * Phase 3: Massive-Scale Taxonomy Packs, FTS5 Search & LOD Streaming
 * ===================================================================== */

export async function getActivePackInfo(): Promise<PackInfo | null> {
  if (!isTauriRuntime()) return null;
  return invoke<PackInfo>("get_active_pack_info");
}

export async function listInstalledPacks(): Promise<PackInfo[]> {
  if (!isTauriRuntime()) return [];
  return invoke<PackInfo[]>("list_installed_packs");
}

export async function switchActivePack(packId: string): Promise<PackInfo> {
  if (!isTauriRuntime()) {
    throw new Error("Taxonomy packs require the Tauri desktop shell");
  }
  return invoke<PackInfo>("switch_active_pack", { packId });
}

export async function deletePack(packId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke<void>("delete_pack", { packId });
}

export async function cancelPackBuild(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke<void>("cancel_pack_build");
}

export async function pickPackFile(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  return invoke<string | null>("pick_pack_file");
}

export async function importPackFile(
  filePath: string,
  packName?: string
): Promise<PackInfo> {
  if (!isTauriRuntime()) {
    throw new Error("Pack import requires the Tauri desktop shell");
  }
  return invoke<PackInfo>("import_pack_file", {
    filePath,
    packName: packName ?? null,
  });
}

export async function buildFullLifePack(): Promise<PackInfo> {
  if (!isTauriRuntime()) {
    throw new Error("Building the 2.35M pack requires the Tauri desktop shell");
  }
  return invoke<PackInfo>("build_full_life_pack");
}

export async function mergePbdbFossilPack(): Promise<PackInfo> {
  if (!isTauriRuntime()) {
    throw new Error("PBDB fossil pack merge requires the Tauri desktop shell");
  }
  return invoke<PackInfo>("merge_pbdb_fossil_pack");
}

export async function subscribePackBuildProgress(
  onProgress: (payload: PackBuildProgress) => void
): Promise<UnlistenFn | null> {
  if (!isTauriRuntime()) return null;
  return listen<PackBuildProgress>("pack-build-progress", (e) =>
    onProgress(e.payload)
  );
}

export async function queryLodViewport(
  request: LodQueryRequest
): Promise<LodViewportBatch> {
  return invoke<LodViewportBatch>("query_lod_viewport", { request });
}

export async function locateTaxonWorldCoords(
  taxonId: number,
  layout: string,
  showExtinct = true
): Promise<LocateTaxonResult | null> {
  if (!isTauriRuntime()) return null;
  return invoke<LocateTaxonResult | null>("locate_taxon_world_coords", {
    taxonId,
    layout,
    showExtinct,
  });
}

export async function searchTaxaFts(
  query: string,
  limit = 18
): Promise<TaxonSearchHit[]> {
  if (!isTauriRuntime()) return [];
  return invoke<TaxonSearchHit[]>("search_taxa_fts", { query, limit });
}

export async function getTaxonLineage(taxonId: number): Promise<TaxonRow[]> {
  if (!isTauriRuntime()) return [];
  return invoke<TaxonRow[]>("get_taxon_lineage", { taxonId });
}

export async function getTaxonMrca(
  taxonAId: number,
  taxonBId: number
): Promise<MrcaPackResult | null> {
  if (!isTauriRuntime()) return null;
  return invoke<MrcaPackResult | null>("get_taxon_mrca", {
    taxonAId,
    taxonBId,
  });
}

export async function getTaxonChildren(
  taxonId: number,
  limit = 50
): Promise<TaxonRow[]> {
  if (!isTauriRuntime()) return [];
  return invoke<TaxonRow[]>("get_taxon_children", { taxonId, limit });
}

export async function getTaxonByName(
  scientificName: string
): Promise<TaxonRow | null> {
  if (!isTauriRuntime()) return null;
  return invoke<TaxonRow | null>("get_taxon_by_name", { scientificName });
}

export async function pickSpecimenFile(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  return invoke<string | null>("pick_specimen_file");
}

export async function importLocalSpecimen(
  taxonName: string,
  sourcePath: string
): Promise<SpecimenResult> {
  if (!isTauriRuntime()) {
    throw new Error("Specimen import requires the Tauri desktop shell");
  }
  return invoke<SpecimenResult>("import_local_specimen", {
    taxonName,
    sourcePath,
  });
}

export async function saveDroppedSpecimenBytes(
  taxonName: string,
  filename: string,
  dataBase64: string
): Promise<SpecimenResult> {
  if (!isTauriRuntime()) {
    throw new Error("Specimen import requires the Tauri desktop shell");
  }
  return invoke<SpecimenResult>("save_dropped_specimen_bytes", {
    taxonName,
    filename,
    dataBase64,
  });
}

export async function fetchTaxonSpecimen(
  taxonName: string
): Promise<SpecimenResult> {
  if (!isTauriRuntime()) {
    return {
      found: false,
      taxon_name: taxonName,
      format: "",
      title: "",
      attribution: "",
      source_url: "",
      file_path: "",
      data_base64: null,
      cached: false,
      error: "Requires Tauri desktop shell",
    };
  }
  return invoke<SpecimenResult>("fetch_taxon_specimen", { taxonName });
}

export async function getInaturalistMedia(
  taxonName: string
): Promise<FieldMediaResult | null> {
  if (!isTauriRuntime()) return null;
  return invoke<FieldMediaResult>("get_inaturalist_media", { taxonName });
}

export async function getTaxonBioacoustics(
  taxonName: string,
  apiKey?: string
): Promise<BioacousticsResult> {
  if (!isTauriRuntime()) {
    return {
      taxon_name: taxonName,
      found: false,
      audio_url: null,
      attribution: null,
      sound_type: null,
      requires_api_key: false,
      cached: false,
      note: "Requires Tauri desktop shell",
    };
  }
  return invoke<BioacousticsResult>("get_taxon_bioacoustics", {
    taxonName,
    apiKey: apiKey ?? null,
  });
}

export async function ttsSynthesizeWavBase64(params: {
  baseUrl: string;
  voice: string;
  speed: number;
  text: string;
}): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error("TTS synthesis requires the Tauri desktop shell");
  }
  return invoke<string>("tts_synthesize_wav_base64", {
    baseUrl: params.baseUrl,
    voice: params.voice,
    speed: params.speed,
    text: params.text,
  });
}

export async function detectFfmpeg(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return invoke<boolean>("detect_ffmpeg");
}

export async function saveVideoRecording(
  defaultFilename: string,
  webmBase64: string,
  convertMp4 = false
): Promise<string | null> {
  if (!isTauriRuntime()) {
    throw new Error("Video export requires the Tauri desktop shell");
  }
  return invoke<string | null>("save_video_recording", {
    defaultFilename,
    webmBase64,
    convertMp4,
  });
}

export async function mcpStart(port?: number): Promise<McpStatus> {
  if (!isTauriRuntime()) {
    return {
      running: false,
      port: port ?? 8770,
      endpoint: "",
      tool_calls: 0,
      client_config: "",
      error: "Requires Tauri desktop shell",
    };
  }
  return invoke<McpStatus>("mcp_start", { port: port ?? null });
}

export async function mcpStop(): Promise<McpStatus> {
  if (!isTauriRuntime()) {
    return {
      running: false,
      port: 8770,
      endpoint: "",
      tool_calls: 0,
      client_config: "",
      error: null,
    };
  }
  return invoke<McpStatus>("mcp_stop");
}

export async function mcpStatus(): Promise<McpStatus> {
  if (!isTauriRuntime()) {
    return {
      running: false,
      port: 8770,
      endpoint: "",
      tool_calls: 0,
      client_config: "",
      error: null,
    };
  }
  return invoke<McpStatus>("mcp_status");
}

export async function subscribeMcpEvents(handlers: {
  onFlyTo?: (payload: McpFlyToPayload) => void;
  onCompare?: (payload: McpComparePayload) => void;
  onSetTime?: (payload: McpSetTimePayload) => void;
}): Promise<UnlistenFn[]> {
  if (!isTauriRuntime()) return [];
  const unlisteners: UnlistenFn[] = [];
  if (handlers.onFlyTo) {
    unlisteners.push(
      await listen<McpFlyToPayload>("mcp-fly-to-taxon", (e) =>
        handlers.onFlyTo!(e.payload)
      )
    );
  }
  if (handlers.onCompare) {
    unlisteners.push(
      await listen<McpComparePayload>("mcp-compare-clades", (e) =>
        handlers.onCompare!(e.payload)
      )
    );
  }
  if (handlers.onSetTime) {
    unlisteners.push(
      await listen<McpSetTimePayload>("mcp-set-time", (e) =>
        handlers.onSetTime!(e.payload)
      )
    );
  }
  return unlisteners;
}

export async function saveChallengeScore(
  mode: string,
  score: number,
  streak: number,
  detailsJson: string
): Promise<ChallengeScore> {
  if (!isTauriRuntime()) {
    return {
      id: Date.now(),
      mode,
      score,
      streak,
      details_json: detailsJson,
      played_at: Math.floor(Date.now() / 1000),
    };
  }
  return invoke<ChallengeScore>("save_challenge_score", {
    mode,
    score,
    streak,
    detailsJson,
  });
}

export async function listChallengeScores(
  limit = 15
): Promise<ChallengeScore[]> {
  if (!isTauriRuntime()) return [];
  return invoke<ChallengeScore[]>("list_challenge_scores", { limit });
}

export async function getRandomChallengeTaxa(
  count = 16
): Promise<TaxonRow[]> {
  if (!isTauriRuntime()) return [];
  return invoke<TaxonRow[]>("get_random_challenge_taxa", { count });
}
