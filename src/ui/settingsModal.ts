import {
  lmHealthCheck,
  mcpStart,
  mcpStatus,
  mcpStop,
  saveConfig,
  ttsTestVoice,
} from "../services/tauriApi";
import type { AiProfile, AppConfig, LmConnectionState } from "../types";
import type { PackManagerController } from "./packManager";
import { showToast } from "./toast";

function pickPreferredModel(models: string[], current: string): string {
  if (current && models.includes(current)) {
    return current;
  }
  const chatModels = models.filter(
    (m) => !m.toLowerCase().includes("embed")
  );
  return chatModels[0] ?? models[0] ?? "";
}

export class SettingsModalController {
  private state: LmConnectionState;
  private onStateChange: (state: LmConnectionState) => void;

  private statusPill = document.getElementById("lmStatusPill")!;
  private statusText = document.getElementById("lmStatusText")!;

  private modal = document.getElementById("settingsModal")!;
  private closeBtn = document.getElementById("settingsCloseBtn")!;
  private cancelBtn = document.getElementById("settingsCancelBtn")!;
  private saveBtn = document.getElementById("settingsSaveBtn")!;

  // Multi-profile controls
  private profileListEl = document.getElementById("settingsProfileList")!;
  private addProfileBtn = document.getElementById("settingsAddProfileBtn")!;
  private delProfileBtn = document.getElementById("settingsDelProfileBtn")!;

  private profileNameInput = document.getElementById(
    "settingsProfileNameInput"
  ) as HTMLInputElement;
  private providerSelect = document.getElementById(
    "settingsProviderSelect"
  ) as HTMLSelectElement;
  private urlInput = document.getElementById(
    "settingsUrlInput"
  ) as HTMLInputElement;
  private apiKeyInput = document.getElementById(
    "settingsApiKeyInput"
  ) as HTMLInputElement;
  private refreshBtn = document.getElementById(
    "settingsRefreshBtn"
  ) as HTMLButtonElement;
  private modelSelect = document.getElementById(
    "settingsModelSelect"
  ) as HTMLSelectElement;
  private tempSlider = document.getElementById(
    "settingsTempSlider"
  ) as HTMLInputElement;
  private tempVal = document.getElementById("settingsTempVal")!;
  private settingsStatus = document.getElementById("settingsStatusText")!;

  private fastRoleSelect = document.getElementById(
    "settingsFastRoleSelect"
  ) as HTMLSelectElement;
  private deepRoleSelect = document.getElementById(
    "settingsDeepRoleSelect"
  ) as HTMLSelectElement;

  // TTS controls
  private ttsEnabledCheck = document.getElementById(
    "settingsTtsEnabled"
  ) as HTMLInputElement;
  private ttsUrlInput = document.getElementById(
    "settingsTtsUrlInput"
  ) as HTMLInputElement;
  private ttsVoiceInput = document.getElementById(
    "settingsTtsVoiceInput"
  ) as HTMLInputElement;
  private ttsSpeedSlider = document.getElementById(
    "settingsTtsSpeedSlider"
  ) as HTMLInputElement;
  private ttsSpeedVal = document.getElementById("settingsTtsSpeedVal")!;
  private ttsTestBtn = document.getElementById(
    "settingsTtsTestBtn"
  ) as HTMLButtonElement;

  // Living World Media + MCP Server controls
  private xenoCantoKeyInput = document.getElementById(
    "settingsXenoCantoKeyInput"
  ) as HTMLInputElement;
  private mcpEnabledCheck = document.getElementById(
    "settingsMcpEnabled"
  ) as HTMLInputElement;
  private mcpPortInput = document.getElementById(
    "settingsMcpPortInput"
  ) as HTMLInputElement;
  private mcpStatusText = document.getElementById("settingsMcpStatusText")!;
  private mcpCopyBtn = document.getElementById(
    "settingsMcpCopyBtn"
  ) as HTMLButtonElement;
  private lastMcpClientConfig = "";

  private draftProfiles: AiProfile[] = [];
  private activeProfileIdx = 0;
  private packManager: PackManagerController | null = null;
  private tabBtns = Array.from(
    document.querySelectorAll<HTMLButtonElement>(".settings-tab-btn")
  );
  private aiTabEl = document.getElementById("settingsAiTab")!;
  private packsTabEl = document.getElementById("settingsPacksTab")!;

  constructor(
    initialConfig: AppConfig,
    onStateChange: (state: LmConnectionState) => void
  ) {
    this.state = {
      connected: false,
      checking: false,
      models: [],
      error: null,
      config: initialConfig,
      profileStatuses: {},
    };
    this.onStateChange = onStateChange;
    this.bindEvents();
    this.renderPill();
  }

  public attachPackManager(pm: PackManagerController): void {
    this.packManager = pm;
  }

  public setTab(tab: "ai" | "packs"): void {
    for (const btn of this.tabBtns) {
      btn.classList.toggle("active", btn.dataset.settingsTab === tab);
    }
    this.aiTabEl.classList.toggle("hidden", tab !== "ai");
    this.packsTabEl.classList.toggle("hidden", tab !== "packs");
    if (tab === "packs") {
      void this.packManager?.refresh();
    }
  }

  public getState(): LmConnectionState {
    return this.state;
  }

  public getConfig(): AppConfig {
    return this.state.config;
  }

  public isOpen(): boolean {
    return !this.modal.classList.contains("hidden");
  }

  public open(tab: "ai" | "packs" = "ai"): void {
    this.draftProfiles = this.state.config.profiles.map((p) => ({ ...p }));
    if (this.draftProfiles.length === 0) {
      this.draftProfiles.push({
        id: "local-lmstudio",
        name: "LM Studio (Local)",
        provider: "lm_studio",
        base_url: this.state.config.lm_base_url,
        api_key: "",
        model: this.state.config.selected_model,
        temperature: this.state.config.temperature,
      });
    }
    this.activeProfileIdx = 0;

    this.ttsEnabledCheck.checked = this.state.config.tts.enabled;
    this.ttsUrlInput.value = this.state.config.tts.base_url;
    this.ttsVoiceInput.value = this.state.config.tts.voice;
    this.ttsSpeedSlider.value = String(this.state.config.tts.speed);
    this.ttsSpeedVal.textContent = `${this.state.config.tts.speed.toFixed(2)}×`;

    this.xenoCantoKeyInput.value = this.state.config.xeno_canto_api_key ?? "";
    this.mcpEnabledCheck.checked = Boolean(this.state.config.mcp_enabled);
    this.mcpPortInput.value = String(this.state.config.mcp_port ?? 8770);
    void this.refreshMcpStatus();

    this.renderProfileTabs();
    this.loadActiveProfileToForm();
    this.populateRoleSelectors();
    this.setTab(tab);
    this.modal.classList.remove("hidden");
    void this.refreshActiveProfileModels();
  }

  public close(): void {
    this.modal.classList.add("hidden");
    this.packManager?.onModalClosed();
  }

  public async checkConnection(): Promise<void> {
    this.state.checking = true;
    this.renderPill();
    this.onStateChange(this.state);

    let anyConnected = false;
    let firstModels: string[] = [];
    let firstError: string | null = null;
    let configChanged = false;

    const updatedProfiles = [...this.state.config.profiles];
    for (let i = 0; i < updatedProfiles.length; i++) {
      const prof = updatedProfiles[i];
      const res = await lmHealthCheck(prof.base_url, prof.api_key || undefined);
      this.state.profileStatuses[prof.id] = res;
      if (res.connected) {
        anyConnected = true;
        if (firstModels.length === 0) firstModels = res.models;
        const preferred = pickPreferredModel(res.models, prof.model);
        if (preferred && preferred !== prof.model) {
          updatedProfiles[i] = { ...prof, model: preferred };
          configChanged = true;
        }
      } else if (!firstError) {
        firstError = res.error;
      }
    }

    this.state.checking = false;
    this.state.connected = anyConnected;
    this.state.models = firstModels;
    this.state.error = anyConnected ? null : firstError;

    if (configChanged) {
      const primary = updatedProfiles[0];
      this.state.config = {
        ...this.state.config,
        lm_base_url: primary?.base_url ?? this.state.config.lm_base_url,
        selected_model: primary?.model ?? this.state.config.selected_model,
        profiles: updatedProfiles,
      };
      try {
        this.state.config = await saveConfig(this.state.config);
      } catch {
        // non-fatal
      }
    }

    this.renderPill();
    this.onStateChange(this.state);
  }

  private renderProfileTabs(): void {
    this.profileListEl.innerHTML = "";
    this.draftProfiles.forEach((p, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className =
        "profile-tab" + (idx === this.activeProfileIdx ? " active" : "");
      btn.textContent = p.name || `Profile ${idx + 1}`;
      btn.onclick = () => {
        this.commitFormToActiveProfile();
        this.activeProfileIdx = idx;
        this.renderProfileTabs();
        this.loadActiveProfileToForm();
        void this.refreshActiveProfileModels();
      };
      this.profileListEl.appendChild(btn);
    });
  }

  private loadActiveProfileToForm(): void {
    const p = this.draftProfiles[this.activeProfileIdx];
    if (!p) return;
    this.profileNameInput.value = p.name;
    this.providerSelect.value = p.provider;
    this.urlInput.value = p.base_url;
    this.apiKeyInput.value = p.api_key;
    this.tempSlider.value = String(p.temperature);
    this.tempVal.textContent = p.temperature.toFixed(2);
    const cached = this.state.profileStatuses[p.id];
    this.populateModelSelect(cached?.models ?? (p.model ? [p.model] : []), p.model);
  }

  private commitFormToActiveProfile(): void {
    const p = this.draftProfiles[this.activeProfileIdx];
    if (!p) return;
    p.name = this.profileNameInput.value.trim() || "AI Profile";
    p.provider = this.providerSelect.value;
    p.base_url = this.urlInput.value.trim() || "http://localhost:1234/v1";
    p.api_key = this.apiKeyInput.value.trim();
    p.model = this.modelSelect.value.trim();
    p.temperature = Number(this.tempSlider.value);
    this.populateRoleSelectors();
  }

  private populateRoleSelectors(): void {
    const fill = (sel: HTMLSelectElement, currentId: string) => {
      sel.innerHTML = "";
      for (const p of this.draftProfiles) {
        const opt = document.createElement("option");
        opt.value = p.id;
        opt.textContent = `${p.name} (${p.model || "auto"})`;
        if (p.id === currentId) opt.selected = true;
        sel.appendChild(opt);
      }
    };
    fill(this.fastRoleSelect, this.state.config.fast_profile_id);
    fill(this.deepRoleSelect, this.state.config.deep_profile_id);
  }

  private async refreshActiveProfileModels(): Promise<void> {
    const p = this.draftProfiles[this.activeProfileIdx];
    if (!p) return;
    const url = this.urlInput.value.trim() || p.base_url;
    const key = this.apiKeyInput.value.trim() || undefined;

    this.refreshBtn.disabled = true;
    this.refreshBtn.textContent = "Testing...";
    this.settingsStatus.textContent = `Testing ${url}...`;
    this.settingsStatus.className = "settings-status";

    const res = await lmHealthCheck(url, key);
    this.refreshBtn.disabled = false;
    this.refreshBtn.textContent = "Test & Refresh";
    this.state.profileStatuses[p.id] = res;

    if (res.connected) {
      const chosen = pickPreferredModel(
        res.models,
        this.modelSelect.value || p.model
      );
      p.model = chosen;
      this.populateModelSelect(res.models, chosen);
      this.populateRoleSelectors();
      this.settingsStatus.textContent =
        res.models.length > 0
          ? `Connected to ${res.endpoint} (${res.models.length} models)`
          : `Connected to ${res.endpoint}, 0 models loaded`;
      this.settingsStatus.className = "settings-status ok";
    } else {
      this.populateModelSelect(p.model ? [p.model] : [], p.model);
      this.settingsStatus.textContent = res.error || `Offline at ${res.endpoint}`;
      this.settingsStatus.className = "settings-status err";
    }
  }

  private populateModelSelect(models: string[], selected: string): void {
    this.modelSelect.innerHTML = "";
    if (models.length === 0) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "(No models available)";
      this.modelSelect.appendChild(opt);
      return;
    }

    for (const m of models) {
      const opt = document.createElement("option");
      opt.value = m;
      opt.textContent = m;
      if (m === selected) opt.selected = true;
      this.modelSelect.appendChild(opt);
    }
  }

  private renderPill(): void {
    this.statusPill.classList.remove("online", "offline", "checking");
    if (this.state.checking) {
      this.statusPill.classList.add("checking");
      this.statusText.textContent = "AI Router: Checking...";
      return;
    }
    if (this.state.connected) {
      this.statusPill.classList.add("online");
      const deepProf =
        this.state.config.profiles.find(
          (p) => p.id === this.state.config.deep_profile_id
        ) ?? this.state.config.profiles[0];
      const model = deepProf?.model || this.state.config.selected_model;
      this.statusText.textContent = model
        ? `AI: Connected (${model})`
        : "AI: Connected";
    } else {
      this.statusPill.classList.add("offline");
      this.statusText.textContent = "AI: Offline";
    }
  }

  private bindEvents(): void {
    this.statusPill.addEventListener("click", () => this.open("ai"));
    for (const btn of this.tabBtns) {
      btn.addEventListener("click", () => {
        const tab = (btn.dataset.settingsTab as "ai" | "packs") || "ai";
        this.setTab(tab);
      });
    }
    this.closeBtn.addEventListener("click", () => this.close());
    this.cancelBtn.addEventListener("click", () => this.close());

    this.modal.addEventListener("click", (e) => {
      if (e.target === this.modal) this.close();
    });

    this.tempSlider.addEventListener("input", () => {
      this.tempVal.textContent = Number(this.tempSlider.value).toFixed(2);
    });

    this.ttsSpeedSlider.addEventListener("input", () => {
      this.ttsSpeedVal.textContent = `${Number(this.ttsSpeedSlider.value).toFixed(2)}×`;
    });

    this.providerSelect.addEventListener("change", () => {
      const v = this.providerSelect.value;
      if (v === "ollama" && this.urlInput.value.includes("1234")) {
        this.urlInput.value = "http://127.0.0.1:11434/v1";
      } else if (v === "lm_studio" && this.urlInput.value.includes("11434")) {
        this.urlInput.value = "http://localhost:1234/v1";
      }
    });

    this.addProfileBtn.addEventListener("click", () => {
      this.commitFormToActiveProfile();
      const idx = this.draftProfiles.length + 1;
      this.draftProfiles.push({
        id: `profile_${Date.now()}`,
        name: `Profile ${idx}`,
        provider: "ollama",
        base_url: "http://127.0.0.1:11434/v1",
        api_key: "",
        model: "",
        temperature: 0.4,
      });
      this.activeProfileIdx = this.draftProfiles.length - 1;
      this.renderProfileTabs();
      this.loadActiveProfileToForm();
      this.populateRoleSelectors();
    });

    this.delProfileBtn.addEventListener("click", () => {
      if (this.draftProfiles.length <= 1) {
        showToast("At least one AI profile is required.", "info");
        return;
      }
      this.draftProfiles.splice(this.activeProfileIdx, 1);
      this.activeProfileIdx = Math.max(0, this.activeProfileIdx - 1);
      this.renderProfileTabs();
      this.loadActiveProfileToForm();
      this.populateRoleSelectors();
    });

    this.refreshBtn.addEventListener("click", () => {
      this.commitFormToActiveProfile();
      void this.refreshActiveProfileModels();
    });

    this.ttsTestBtn.addEventListener("click", () => {
      this.ttsTestBtn.disabled = true;
      this.ttsTestBtn.textContent = "Playing...";
      void (async () => {
        try {
          const res = await ttsTestVoice({
            baseUrl: this.ttsUrlInput.value.trim() || "http://127.0.0.1:8768",
            voice: this.ttsVoiceInput.value.trim() || "father_fox",
            speed: Number(this.ttsSpeedSlider.value),
          });
          if (res.played) {
            showToast(`TTS test played via ${res.backend} (${res.bytes} bytes)`, "success");
          } else {
            showToast(`TTS error: ${res.error ?? "failed"}`, "error");
          }
        } catch (err) {
          showToast(`TTS test failed: ${String(err)}`, "error");
        } finally {
          this.ttsTestBtn.disabled = false;
          this.ttsTestBtn.textContent = "Test Voice";
        }
      })();
    });

    this.mcpEnabledCheck.addEventListener("change", () => {
      void (async () => {
        const port = Number(this.mcpPortInput.value) || 8770;
        const st = this.mcpEnabledCheck.checked
          ? await mcpStart(port)
          : await mcpStop();
        this.renderMcpStatus(st);
      })();
    });

    this.mcpCopyBtn.addEventListener("click", () => {
      if (!this.lastMcpClientConfig) {
        showToast("No MCP config available yet", "info");
        return;
      }
      void navigator.clipboard
        .writeText(this.lastMcpClientConfig)
        .then(() => showToast("Copied MCP client config to clipboard", "success"))
        .catch(() => showToast("Clipboard copy failed", "error"));
    });

    this.saveBtn.addEventListener("click", () => {
      void this.handleSave();
    });
  }

  private async handleSave(): Promise<void> {
    this.commitFormToActiveProfile();
    const primary = this.draftProfiles[0];
    const nextConfig: AppConfig = {
      lm_base_url: primary?.base_url || "http://localhost:1234/v1",
      selected_model: primary?.model || "",
      temperature: primary?.temperature ?? 0.4,
      profiles: this.draftProfiles,
      fast_profile_id: this.fastRoleSelect.value || primary.id,
      deep_profile_id: this.deepRoleSelect.value || primary.id,
      tts: {
        enabled: this.ttsEnabledCheck.checked,
        base_url: this.ttsUrlInput.value.trim() || "http://127.0.0.1:8768",
        voice: this.ttsVoiceInput.value.trim() || "father_fox",
        speed: Number(this.ttsSpeedSlider.value),
      },
      active_pack_id: this.state.config.active_pack_id || "core",
      xeno_canto_api_key: this.xenoCantoKeyInput.value.trim(),
      mcp_enabled: this.mcpEnabledCheck.checked,
      mcp_port: Math.max(1024, Math.min(65535, Number(this.mcpPortInput.value) || 8770)),
    };

    try {
      this.state.config = await saveConfig(nextConfig);
      if (nextConfig.mcp_enabled) {
        const st = await mcpStart(nextConfig.mcp_port);
        this.renderMcpStatus(st);
      } else {
        const st = await mcpStop();
        this.renderMcpStatus(st);
      }
    } catch (err) {
      showToast(`Failed to save settings: ${String(err)}`, "error");
      return;
    }

    await this.checkConnection();
    this.close();
    showToast("Settings saved", "success");
  }

  private async refreshMcpStatus(): Promise<void> {
    try {
      const st = await mcpStatus();
      this.renderMcpStatus(st);
    } catch {
      this.mcpStatusText.textContent = "MCP Status: Unavailable";
    }
  }

  private renderMcpStatus(st: {
    running: boolean;
    port: number;
    endpoint: string;
    tool_calls: number;
    client_config: string;
    error: string | null;
  }): void {
    this.lastMcpClientConfig = st.client_config || "";
    if (st.error) {
      this.mcpStatusText.textContent = `MCP Error: ${st.error}`;
      this.mcpStatusText.className = "settings-status err";
    } else if (st.running) {
      this.mcpStatusText.textContent = `MCP Active at ${st.endpoint} (${st.tool_calls} tool calls)`;
      this.mcpStatusText.className = "settings-status ok";
    } else {
      this.mcpStatusText.textContent = `MCP Stopped (port ${st.port})`;
      this.mcpStatusText.className = "settings-status";
    }
  }
}
