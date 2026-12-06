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
}

export interface CurvePoint {
  x: number;
  y: number;
}

export interface TaxonNode {
  id: number;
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
  // Geometry computed in layout()
  x: number;
  y: number;
  radius: number;
  angle: number;
  curvePts: CurvePoint[] | null;
}

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
  tx: number;
  ty: number;
  tzoom: number;
}

export interface AppConfig {
  lm_base_url: string;
  selected_model: string;
  temperature: number;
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
}
