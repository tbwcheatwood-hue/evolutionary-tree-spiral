export type RankName =
  | "Root"
  | "Domain"
  | "Kingdom"
  | "Phylum"
  | "Class"
  | "Order"
  | "Family"
  | "Genus"
  | "Species";

export type LayoutMode =
  | "spiral"
  | "cladogram"
  | "chronogram"
  | "sunburst"
  | "helix3d";

export type IucnCode =
  | "LC"
  | "NT"
  | "VU"
  | "EN"
  | "CR"
  | "EW"
  | "EX"
  | "DD"
  | "NE";

export interface SpeciesRecord {
  domain: string;
  kingdom: string;
  phylum: string;
  class: string;
  order: string;
  family: string;
  genus: string;
  species: string;
  common: string;
  mya: number;
  fact: string;
  isCustom?: boolean;
  extinct?: boolean;
}

export interface CurvePoint {
  x: number;
  y: number;
}

export interface TaxonNode {
  id: number;
  taxonId?: number;
  ottId?: number | null;
  name: string;
  pathKey: string;
  rankIndex: number;
  rank: RankName;
  parent: TaxonNode | null;
  children: TaxonNode[];
  childMap: Map<string, TaxonNode>;
  common: string;
  mya: number | null;
  fact: string;
  speciesCount: number;
  color: string;
  isCustom: boolean;
  hasCustom: boolean;
  extinct: boolean;
  iucnStatus?: IucnCode | null;
  isBud?: boolean;
  hiddenSpeciesCount?: number;
  // Current rendered geometry (Float64 CPU coordinates)
  x: number;
  y: number;
  radius: number;
  angle: number;
  curvePts: CurvePoint[] | null;
  // Sunburst optional arc metadata
  arcStart?: number;
  arcEnd?: number;
  arcInner?: number;
  arcOuter?: number;
}

export interface LayoutNodeSnapshot {
  x: number;
  y: number;
  radius: number;
  angle: number;
  curvePts: CurvePoint[] | null;
  arcStart?: number;
  arcEnd?: number;
  arcInner?: number;
  arcOuter?: number;
}

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
  tx: number;
  ty: number;
  tzoom: number;
}

export interface AiProfile {
  id: string;
  name: string;
  provider: string;
  base_url: string;
  api_key: string;
  model: string;
  temperature: number;
}

export interface TtsConfig {
  enabled: boolean;
  base_url: string;
  voice: string;
  speed: number;
}

export interface AppConfig {
  lm_base_url: string;
  selected_model: string;
  temperature: number;
  profiles: AiProfile[];
  fast_profile_id: string;
  deep_profile_id: string;
  tts: TtsConfig;
  active_pack_id?: string;
  xeno_canto_api_key?: string;
  mcp_enabled?: boolean;
  mcp_port?: number;
}

export interface HealthCheckResult {
  connected: boolean;
  models: string[];
  error: string | null;
  endpoint: string;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface LineageRank {
  rank: string;
  name: string;
}

export interface ExpandCladeResult {
  added: SpeciesRecord[];
  all_custom: SpeciesRecord[];
  raw_count: number;
  skipped_count: number;
}

export interface MrcaResult {
  mrca: TaxonNode;
  pathAFromMrca: TaxonNode[];
  pathBFromMrca: TaxonNode[];
  divergenceMya: number | null;
}

export interface LmConnectionState {
  connected: boolean;
  checking: boolean;
  models: string[];
  error: string | null;
  config: AppConfig;
  profileStatuses: Record<string, HealthCheckResult>;
}

export interface SynapomorphyTrait {
  taxon: string;
  mya: number;
  trait: string;
  summary: string;
}

export interface ExtinctionEvent {
  id: string;
  name: string;
  mya: number;
  lossPct: number;
  color: string;
  summary: string;
}

export interface SilhouetteResult {
  taxon_id: string;
  svg_data: string;
  attribution: string;
  source_url: string;
  cached: boolean;
}

export interface ConservationResult {
  taxon_id: string;
  gbif_key: number | null;
  ott_id: number | null;
  iucn_status: string;
  canonical_name: string;
  cached?: boolean;
}

export interface FossilOccurrence {
  taxon_name: string;
  occurrence_id: string;
  lat: number | null;
  lng: number | null;
  paleolat: number | null;
  paleolng: number | null;
  interval: string;
  formation: string;
  locality: string;
  mya: number | null;
}

export interface FossilResult {
  taxon_name: string;
  occurrences: FossilOccurrence[];
  cached: boolean;
  offline_fallback: boolean;
}

export interface AlignmentResult {
  taxon_a: string;
  taxon_b: string;
  resolved_a: string;
  resolved_b: string;
  marker: string;
  is_protein: boolean;
  identity_pct: number;
  exact_matches: number;
  conservative_subs: number;
  mismatches: number;
  indels: number;
  levenshtein_distance: number;
  aligned_a: string;
  aligned_b: string;
  diff_mask: string;
  divergence_rate_per_100mya: number | null;
}

export interface SpeculativeBranch {
  id: string;
  name: string;
  common: string;
  parent_clade: string;
  parentPathKey: string;
  mya: number;
  fact: string;
  adaptations: string[];
  x: number;
  y: number;
  radius: number;
}

export interface SandboxStats {
  totalSpecies: number;
  lostSpecies: number;
  lostPct: number;
  prunedCladeCount: number;
  survivingSisters: string[];
}

export interface SandboxState {
  active: boolean;
  prunedPathKeys: Set<string>;
  cancelledExtinctionIds: Set<string>;
  triggeredExtinctionIds: Set<string>;
  speculativeBranches: SpeculativeBranch[];
}

export interface TtsSpeakResult {
  played: boolean;
  backend: string;
  bytes: number;
  latency_ms: number;
  error: string | null;
}

export interface WorkspaceStateSnapshot {
  camX: number;
  camY: number;
  camZoom: number;
  selectedPathKey: string;
  comparePathKey: string | null;
  layoutMode: LayoutMode;
  timeMya: number;
  showExtinct: boolean;
  showIucnOverlay: boolean;
  showTraits: boolean;
  showPaleoMap: boolean;
  pinnedKeys: string[];
}

export interface WorkspaceRecord {
  id: string;
  name: string;
  state_json: string;
  updated_at: number;
}

export interface FieldNote {
  workspace_id: string;
  taxon_id: string;
  markdown: string;
  updated_at: number;
}

export interface TourStop {
  taxon: string;
  title: string;
  mya: number;
  narration: string;
}

export interface TourDefinition {
  id: string;
  title: string;
  subtitle: string;
  stops: TourStop[];
}

/* =====================================================================
 * Phase 3: Massive-Scale Tree Packs, Nested Sets, FTS5 & LOD Types
 * ===================================================================== */

export interface PackInfo {
  pack_id: string;
  name: string;
  version: string;
  source: string;
  total_nodes: number;
  extant_species: number;
  extinct_taxa: number;
  common_names_mapped: number;
  built_at: number;
  disk_bytes: number;
  file_path: string;
  is_active: boolean;
  is_core: boolean;
}

export interface PackBuildProgress {
  stage: string;
  percent: number;
  nodes_processed: number;
  message: string;
  done: boolean;
  error: string | null;
}

export interface TaxonRow {
  id: number;
  parent_id: number | null;
  lft: number;
  rgt: number;
  depth: number;
  leaf_count: number;
  scientific_name: string;
  common_name: string | null;
  rank: string | null;
  divergence_mya: number;
  extinct: boolean;
  iucn_status: string | null;
  ott_id: number | null;
  gbif_id: number | null;
  summary: string | null;
}

export interface TaxonSearchHit {
  id: number;
  scientific_name: string;
  common_name: string | null;
  rank: string;
  depth: number;
  leaf_count: number;
  divergence_mya: number;
  extinct: boolean;
  iucn_status: string | null;
  ott_id: number | null;
}

export interface MrcaPackResult {
  mrca: TaxonRow;
  lineage_a: TaxonRow[];
  lineage_b: TaxonRow[];
  divergence_mya: number;
}

export interface LodQueryRequest {
  request_id?: number;
  layout: LayoutMode;
  cam_x: number;
  cam_y: number;
  viewport_w: number;
  viewport_h: number;
  zoom: number;
  max_mya?: number;
  show_extinct?: boolean;
  focus_node_id?: number | null;
  compare_ids?: number[];
  tour_taxon_names?: string[];
  node_budget?: number;
}

export interface LodNodeDto {
  id: number;
  parent_id: number | null;
  scientific_name: string;
  common_name: string | null;
  rank: string;
  depth: number;
  leaf_count: number;
  divergence_mya: number;
  extinct: boolean;
  iucn_status: string | null;
  ott_id: number | null;
  summary: string | null;
  is_custom: boolean;
  is_bud: boolean;
  hidden_species_count: number;
  x: number;
  y: number;
  radius: number;
  angle: number;
  arc_start: number | null;
  arc_end: number | null;
  arc_inner: number | null;
  arc_outer: number | null;
}

export interface LodViewportBatch {
  request_id: number;
  pack: PackInfo;
  layout: string;
  nodes: LodNodeDto[];
  total_in_pack: number;
  truncated_by_budget: boolean;
}

export interface LocateTaxonResult {
  taxon: TaxonRow;
  lineage: TaxonRow[];
  x: number;
  y: number;
  radius: number;
}

export type ReticulateMechanism = "endosymbiosis" | "hybridization" | "hgt";

export interface ReticulateEvent {
  id: string;
  mechanism: ReticulateMechanism;
  title: string;
  donorName: string;
  recipientName: string;
  mya: number;
  summary: string;
  evidence: string;
}

export interface SpecimenResult {
  found: boolean;
  taxon_name: string;
  format: string;
  title: string;
  attribution: string;
  source_url: string;
  file_path: string;
  data_base64: string | null;
  cached: boolean;
  error: string | null;
}

export interface FieldMediaResult {
  taxon_name: string;
  photo_url: string | null;
  photo_attribution: string | null;
  inat_taxon_id: number | null;
  observation_count: number | null;
  common_name: string | null;
  cached: boolean;
}

export interface BioacousticsResult {
  taxon_name: string;
  found: boolean;
  audio_url: string | null;
  attribution: string | null;
  sound_type: string | null;
  requires_api_key: boolean;
  cached: boolean;
  note: string | null;
}

export interface ChallengeScore {
  id: number;
  mode: string;
  score: number;
  streak: number;
  details_json: string;
  played_at: number;
}

export interface McpStatus {
  running: boolean;
  port: number;
  endpoint: string;
  tool_calls: number;
  client_config: string;
  error: string | null;
}

export interface McpFlyToPayload {
  taxon: string;
  taxon_id: number | null;
  layout: string | null;
}

export interface McpComparePayload {
  taxon_a: string;
  taxon_b: string;
  taxon_a_id: number | null;
  taxon_b_id: number | null;
}

export interface McpSetTimePayload {
  mya: number;
}
