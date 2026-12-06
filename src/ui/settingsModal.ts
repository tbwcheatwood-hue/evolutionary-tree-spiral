import { lmHealthCheck, saveConfig } from "../services/tauriApi";
import type { AppConfig, LmConnectionState } from "../types";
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
  private refreshBtn = document.getElementById(
    "settingsRefreshBtn"
  ) as HTMLButtonElement;

  private urlInput = document.getElementById(
    "settingsUrlInput"
  ) as HTMLInputElement;
  private modelSelect = document.getElementById(
    "settingsModelSelect"
  ) as HTMLSelectElement;
  private tempSlider = document.getElementById(
    "settingsTempSlider"
  ) as HTMLInputElement;
  private tempVal = document.getElementById("settingsTempVal")!;
  private settingsStatus = document.getElementById("settingsStatusText")!;

  private draftModels: string[] = [];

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
    };
    this.onStateChange = onStateChange;
    this.bindEvents();
    this.renderPill();
  }

  public getState(): LmConnectionState {
    return this.state;
  }

  public isOpen(): boolean {
    return !this.modal.classList.contains("hidden");
  }

  public open(): void {
    this.urlInput.value = this.state.config.lm_base_url;
    this.tempSlider.value = String(this.state.config.temperature);
    this.tempVal.textContent = this.state.config.temperature.toFixed(2);
    this.draftModels = [...this.state.models];
    this.populateModelSelect(
      this.draftModels,
      this.state.config.selected_model
    );
    this.updateModalStatus();
    this.modal.classList.remove("hidden");
    void this.refreshModelsInModal(this.urlInput.value);
  }

  public close(): void {
    this.modal.classList.add("hidden");
  }

  public async checkConnection(baseUrl?: string): Promise<void> {
    const url = baseUrl ?? this.state.config.lm_base_url;
    this.state.checking = true;
    this.renderPill();
    this.onStateChange(this.state);

    const res = await lmHealthCheck(url);
    this.state.checking = false;
    this.state.connected = res.connected;
    this.state.models = res.models;
    this.state.error = res.error;

    if (res.connected && res.models.length > 0) {
      const preferred = pickPreferredModel(
        res.models,
        this.state.config.selected_model
      );
      if (preferred && preferred !== this.state.config.selected_model) {
        this.state.config = {
          ...this.state.config,
          selected_model: preferred,
        };
        try {
          this.state.config = await saveConfig(this.state.config);
        } catch {
          // Non-fatal in preview mode
        }
      }
    }

    this.renderPill();
    this.onStateChange(this.state);
  }

  private async refreshModelsInModal(url: string): Promise<void> {
    this.refreshBtn.disabled = true;
    this.refreshBtn.textContent = "Checking...";
    this.settingsStatus.textContent = `Checking ${url}...`;
    this.settingsStatus.className = "settings-status";

    const res = await lmHealthCheck(url);
    this.refreshBtn.disabled = false;
    this.refreshBtn.textContent = "Refresh Models";

    if (res.connected) {
      this.draftModels = res.models;
      const chosen = pickPreferredModel(
        res.models,
        this.modelSelect.value || this.state.config.selected_model
      );
      this.populateModelSelect(res.models, chosen);
      this.settingsStatus.textContent =
        res.models.length > 0
          ? `Connected to ${res.endpoint} (${res.models.length} models found)`
          : `Connected to ${res.endpoint}, but no models are loaded`;
      this.settingsStatus.className = "settings-status ok";
    } else {
      this.draftModels = [];
      this.populateModelSelect([], "");
      this.settingsStatus.textContent =
        res.error || `Unable to reach ${res.endpoint}`;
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

  private updateModalStatus(): void {
    if (this.state.connected) {
      this.settingsStatus.textContent = `Connected (${this.state.models.length} models loaded)`;
      this.settingsStatus.className = "settings-status ok";
    } else {
      this.settingsStatus.textContent =
        this.state.error || "LM Studio offline";
      this.settingsStatus.className = "settings-status err";
    }
  }

  private renderPill(): void {
    this.statusPill.classList.remove("online", "offline", "checking");
    if (this.state.checking) {
      this.statusPill.classList.add("checking");
      this.statusText.textContent = "LM Studio: Checking...";
      return;
    }
    if (this.state.connected) {
      this.statusPill.classList.add("online");
      const model = this.state.config.selected_model;
      this.statusText.textContent = model
        ? `LM Studio: Connected (${model})`
        : "LM Studio: Connected (No model)";
    } else {
      this.statusPill.classList.add("offline");
      this.statusText.textContent = "LM Studio: Offline";
    }
  }

  private bindEvents(): void {
    this.statusPill.addEventListener("click", () => this.open());
    this.closeBtn.addEventListener("click", () => this.close());
    this.cancelBtn.addEventListener("click", () => this.close());

    this.modal.addEventListener("click", (e) => {
      if (e.target === this.modal) this.close();
    });

    this.tempSlider.addEventListener("input", () => {
      this.tempVal.textContent = Number(this.tempSlider.value).toFixed(2);
    });

    this.refreshBtn.addEventListener("click", () => {
      void this.refreshModelsInModal(this.urlInput.value);
    });

    this.saveBtn.addEventListener("click", () => {
      void this.handleSave();
    });
  }

  private async handleSave(): Promise<void> {
    const nextConfig: AppConfig = {
      lm_base_url:
        this.urlInput.value.trim() || "http://localhost:1234/v1",
      selected_model: this.modelSelect.value.trim(),
      temperature: Number(this.tempSlider.value),
    };

    try {
      this.state.config = await saveConfig(nextConfig);
    } catch (err) {
      showToast(`Failed to save settings: ${String(err)}`, "error");
      return;
    }

    await this.checkConnection(this.state.config.lm_base_url);
    this.close();
    showToast("LM Studio settings saved", "success");
  }
}
