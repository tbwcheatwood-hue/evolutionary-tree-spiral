import type { UnlistenFn } from "@tauri-apps/api/event";
import {
  buildFullLifePack,
  cancelPackBuild,
  deletePack,
  importPackFile,
  listInstalledPacks,
  mergePbdbFossilPack,
  pickPackFile,
  subscribePackBuildProgress,
  switchActivePack,
} from "../services/tauriApi";
import type { PackBuildProgress, PackInfo } from "../types";
import { showToast } from "./toast";

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${bytes} B`;
}

export class PackManagerController {
  private activeCardEl = document.getElementById("packActiveCard")!;
  private listEl = document.getElementById("packInstalledList")!;
  private buildOtlBtn = document.getElementById(
    "packBuildOtlBtn"
  ) as HTMLButtonElement;
  private importBtn = document.getElementById(
    "packImportBtn"
  ) as HTMLButtonElement;
  private mergeFossilsBtn = document.getElementById(
    "packMergeFossilsBtn"
  ) as HTMLButtonElement;
  private progressWrap = document.getElementById("packProgressWrap")!;
  private progressBar = document.getElementById("packProgressBar")!;
  private progressText = document.getElementById("packProgressText")!;
  private cancelBtn = document.getElementById(
    "packCancelBtn"
  ) as HTMLButtonElement;

  private packs: PackInfo[] = [];
  private busy = false;
  private unlistenProgress: UnlistenFn | null = null;
  private listenerPending = false;

  constructor(private onPackChanged: (pack: PackInfo) => void) {
    this.bindEvents();
  }

  public async attachListener(): Promise<void> {
    if (this.unlistenProgress || this.listenerPending) return;
    this.listenerPending = true;
    try {
      this.unlistenProgress = await subscribePackBuildProgress((p) =>
        this.handleProgress(p)
      );
    } finally {
      this.listenerPending = false;
    }
  }

  public detachListener(): void {
    if (this.unlistenProgress) {
      this.unlistenProgress();
      this.unlistenProgress = null;
    }
  }

  public onModalClosed(): void {
    if (!this.busy) {
      this.detachListener();
    }
  }

  public async refresh(): Promise<void> {
    await this.attachListener();
    try {
      this.packs = await listInstalledPacks();
      this.render();
    } catch (err) {
      this.activeCardEl.textContent = `Pack load error: ${String(err)}`;
    }
  }

  private handleProgress(p: PackBuildProgress): void {
    this.progressWrap.classList.remove("hidden");
    const pct = Math.max(0, Math.min(100, p.percent));
    this.progressBar.style.width = `${pct.toFixed(1)}%`;
    const countPart =
      p.nodes_processed > 0
        ? ` (${p.nodes_processed.toLocaleString()} nodes)`
        : "";
    this.progressText.textContent = `[${p.stage}] ${pct.toFixed(0)}%${countPart} — ${p.message}`;

    if (p.done) {
      this.setBusy(false);
      if (p.error) {
        showToast(p.error, "error");
      } else {
        showToast(p.message, "success");
      }
      void this.refresh();
    }
  }

  private setBusy(busy: boolean): void {
    this.busy = busy;
    this.buildOtlBtn.disabled = busy;
    this.importBtn.disabled = busy;
    this.mergeFossilsBtn.disabled = busy;
    this.cancelBtn.classList.toggle("hidden", !busy);
  }

  private render(): void {
    const active = this.packs.find((p) => p.is_active) ?? this.packs[0];
    if (active) {
      this.activeCardEl.innerHTML = `
        <div class="pack-active-head">
          <strong>${active.name}</strong>
          <span class="badge">${active.version}</span>
        </div>
        <div class="pack-metrics-grid">
          <div><span>Total Nodes</span><strong>${active.total_nodes.toLocaleString()}</strong></div>
          <div><span>Extant Species</span><strong>${active.extant_species.toLocaleString()}</strong></div>
          <div><span>Extinct Taxa</span><strong>${active.extinct_taxa.toLocaleString()}</strong></div>
          <div><span>Common Names</span><strong>${active.common_names_mapped.toLocaleString()}</strong></div>
          <div><span>Source</span><strong>${active.source}</strong></div>
          <div><span>Disk Size</span><strong>${formatBytes(active.disk_bytes)}</strong></div>
        </div>
      `;
    } else {
      this.activeCardEl.textContent = "No taxonomy pack initialized yet.";
    }

    this.listEl.innerHTML = "";
    for (const pack of this.packs) {
      const row = document.createElement("div");
      row.className = "pack-row" + (pack.is_active ? " active" : "");

      const meta = document.createElement("div");
      meta.className = "pack-row-meta";
      const title = document.createElement("div");
      title.className = "pack-row-title";
      title.textContent = pack.name;
      const sub = document.createElement("div");
      sub.className = "pack-row-sub";
      sub.textContent = `${pack.total_nodes.toLocaleString()} nodes · ${pack.extant_species.toLocaleString()} extant · ${formatBytes(pack.disk_bytes)}`;
      meta.appendChild(title);
      meta.appendChild(sub);

      const actions = document.createElement("div");
      actions.className = "pack-row-actions";

      const actBtn = document.createElement("button");
      actBtn.type = "button";
      actBtn.className = "mini-btn" + (pack.is_active ? " active" : "");
      actBtn.textContent = pack.is_active ? "Active" : "Activate";
      actBtn.disabled = pack.is_active || this.busy;
      actBtn.onclick = () => {
        void (async () => {
          try {
            const activated = await switchActivePack(pack.pack_id);
            showToast(`Switched to ${activated.name}`, "success");
            await this.refresh();
            this.onPackChanged(activated);
          } catch (err) {
            showToast(`Failed to switch pack: ${String(err)}`, "error");
          }
        })();
      };
      actions.appendChild(actBtn);

      if (!pack.is_core) {
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "mini-btn danger";
        delBtn.textContent = "Delete";
        delBtn.disabled = this.busy;
        delBtn.onclick = () => {
          void (async () => {
            try {
              await deletePack(pack.pack_id);
              showToast(`Deleted pack '${pack.name}'`, "info");
              await this.refresh();
              const nextActive =
                this.packs.find((p) => p.is_active) ?? this.packs[0];
              if (nextActive) this.onPackChanged(nextActive);
            } catch (err) {
              showToast(`Delete failed: ${String(err)}`, "error");
            }
          })();
        };
        actions.appendChild(delBtn);
      }

      row.appendChild(meta);
      row.appendChild(actions);
      this.listEl.appendChild(row);
    }
  }

  private bindEvents(): void {
    this.buildOtlBtn.addEventListener("click", () => {
      if (this.busy) return;
      this.setBusy(true);
      this.progressWrap.classList.remove("hidden");
      this.progressBar.style.width = "2%";
      this.progressText.textContent =
        "Starting Open Tree of Life download & compiler...";
      void (async () => {
        try {
          const info = await buildFullLifePack();
          await this.refresh();
          this.onPackChanged(info);
        } catch (err) {
          this.setBusy(false);
          showToast(`Full Tree build failed: ${String(err)}`, "error");
        }
      })();
    });

    this.importBtn.addEventListener("click", () => {
      if (this.busy) return;
      void (async () => {
        try {
          const picked = await pickPackFile();
          if (!picked) return;
          this.setBusy(true);
          this.progressWrap.classList.remove("hidden");
          this.progressBar.style.width = "10%";
          this.progressText.textContent = `Importing ${picked}...`;
          const info = await importPackFile(picked);
          this.setBusy(false);
          await this.refresh();
          this.onPackChanged(info);
        } catch (err) {
          this.setBusy(false);
          showToast(`Import failed: ${String(err)}`, "error");
        }
      })();
    });

    this.mergeFossilsBtn.addEventListener("click", () => {
      if (this.busy) return;
      this.setBusy(true);
      this.progressWrap.classList.remove("hidden");
      this.progressBar.style.width = "15%";
      this.progressText.textContent = "Merging PBDB extinct fossil clades...";
      void (async () => {
        try {
          const info = await mergePbdbFossilPack();
          this.setBusy(false);
          await this.refresh();
          this.onPackChanged(info);
        } catch (err) {
          this.setBusy(false);
          showToast(`Fossil merge failed: ${String(err)}`, "error");
        }
      })();
    });

    this.cancelBtn.addEventListener("click", () => {
      void cancelPackBuild();
      showToast("Cancelling pack build...", "info");
    });
  }
}
