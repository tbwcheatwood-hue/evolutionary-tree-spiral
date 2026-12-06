import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  AppConfig,
  ChatMessage,
  ExpandCladeResult,
  HealthCheckResult,
  LineageRank,
  SpeciesRecord,
} from "../types";

export const DEFAULT_CONFIG: AppConfig = {
  lm_base_url: "http://localhost:1234/v1",
  selected_model: "",
  temperature: 0.4,
};

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function loadConfig(): Promise<AppConfig> {
  if (!isTauriRuntime()) return { ...DEFAULT_CONFIG };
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

export async function lmHealthCheck(baseUrl: string): Promise<HealthCheckResult> {
  if (!isTauriRuntime()) {
    return {
      connected: false,
      models: [],
      error: "Not running inside Tauri desktop shell",
      endpoint: baseUrl,
    };
  }
  return invoke<HealthCheckResult>("lm_health_check", { baseUrl });
}

export async function lmChatStream(params: {
  baseUrl: string;
  model: string;
  messages: ChatMessage[];
  temperature: number;
  requestId: string;
}): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error("LM Studio IPC requires the Tauri desktop shell");
  }
  return invoke<string>("lm_chat_stream", {
    baseUrl: params.baseUrl,
    model: params.model,
    messages: params.messages,
    temperature: params.temperature,
    requestId: params.requestId,
  });
}

export async function lmExpandClade(params: {
  baseUrl: string;
  model: string;
  lineage: LineageRank[];
  existingChildren: string[];
  existingSpecies: string[];
  temperature: number;
}): Promise<ExpandCladeResult> {
  if (!isTauriRuntime()) {
    throw new Error("LM Studio IPC requires the Tauri desktop shell");
  }
  return invoke<ExpandCladeResult>("lm_expand_clade", {
    baseUrl: params.baseUrl,
    model: params.model,
    lineage: params.lineage,
    existingChildren: params.existingChildren,
    existingSpecies: params.existingSpecies,
    temperature: params.temperature,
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
