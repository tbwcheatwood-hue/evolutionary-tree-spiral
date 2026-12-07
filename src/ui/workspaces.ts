import {
  deleteWorkspace,
  listWorkspaces,
  loadWorkspace,
  renameWorkspace,
  saveWorkspace,
} from "../services/tauriApi";
import { appState } from "../state";
import type { WorkspaceRecord, WorkspaceStateSnapshot } from "../types";
import { showToast } from "./toast";

export class WorkspacesController {
  private select = document.getElementById("workspaceSelect") as HTMLSelectElement;
  private saveBtn = document.getElementById("workspaceSaveBtn")!;
  private newBtn = document.getElementById("workspaceNewBtn")!;
  private renameBtn = document.getElementById("workspaceRenameBtn")!;
  private delBtn = document.getElementById("workspaceDelBtn")!;

  private workspaces: WorkspaceRecord[] = [];

  constructor(
    private captureSnapshot: () => WorkspaceStateSnapshot,
    private applySnapshot: (snap: WorkspaceStateSnapshot) => void
  ) {
    this.bindEvents();
  }

  public async init(): Promise<void> {
    try {
      this.workspaces = await listWorkspaces();
      if (this.workspaces.length === 0) {
        const initial = await saveWorkspace(
          "default",
          "Default Research",
          JSON.stringify(this.captureSnapshot())
        );
        this.workspaces = [initial];
      }
      appState.activeWorkspaceId = this.workspaces[0].id;
      appState.activeWorkspaceName = this.workspaces[0].name;
      this.renderSelect();
    } catch {
      this.renderSelect();
    }
  }

  public async createWorkspaceByName(name: string): Promise<void> {
    const clean = name.trim();
    if (!clean) return;
    const id = `ws_${Date.now()}`;
    const snap = this.captureSnapshot();
    const rec = await saveWorkspace(id, clean, JSON.stringify(snap));
    this.workspaces.unshift(rec);
    appState.activeWorkspaceId = rec.id;
    appState.activeWorkspaceName = rec.name;
    this.renderSelect();
    showToast(`Created workspace "${rec.name}"`, "success");
  }

  private renderSelect(): void {
    this.select.innerHTML = "";
    if (this.workspaces.length === 0) {
      const opt = document.createElement("option");
      opt.value = "default";
      opt.textContent = "Default Research";
      this.select.appendChild(opt);
      return;
    }
    for (const w of this.workspaces) {
      const opt = document.createElement("option");
      opt.value = w.id;
      opt.textContent = w.name;
      if (w.id === appState.activeWorkspaceId) opt.selected = true;
      this.select.appendChild(opt);
    }
  }

  private bindEvents(): void {
    this.select.addEventListener("change", () => {
      void (async () => {
        const id = this.select.value;
        const rec = await loadWorkspace(id);
        if (!rec) return;
        appState.activeWorkspaceId = rec.id;
        appState.activeWorkspaceName = rec.name;
        try {
          const parsed = JSON.parse(rec.state_json) as WorkspaceStateSnapshot;
          this.applySnapshot(parsed);
          showToast(`Loaded workspace "${rec.name}"`, "info");
        } catch {
          showToast("Workspace state corrupted", "error");
        }
      })();
    });

    this.saveBtn.addEventListener("click", () => {
      void (async () => {
        const snap = this.captureSnapshot();
        const saved = await saveWorkspace(
          appState.activeWorkspaceId,
          appState.activeWorkspaceName,
          JSON.stringify(snap)
        );
        const idx = this.workspaces.findIndex((w) => w.id === saved.id);
        if (idx >= 0) this.workspaces[idx] = saved;
        else this.workspaces.unshift(saved);
        showToast(`Saved "${saved.name}"`, "success");
      })();
    });

    this.newBtn.addEventListener("click", () => {
      const name = window.prompt("New workspace name:", "Deep Time Study");
      if (name && name.trim()) {
        void this.createWorkspaceByName(name);
      }
    });

    this.renameBtn.addEventListener("click", () => {
      const next = window.prompt(
        "Rename workspace:",
        appState.activeWorkspaceName
      );
      if (!next || !next.trim()) return;
      void (async () => {
        await renameWorkspace(appState.activeWorkspaceId, next.trim());
        appState.activeWorkspaceName = next.trim();
        const found = this.workspaces.find(
          (w) => w.id === appState.activeWorkspaceId
        );
        if (found) found.name = next.trim();
        this.renderSelect();
        showToast(`Renamed workspace to "${next.trim()}"`, "success");
      })();
    });

    this.delBtn.addEventListener("click", () => {
      if (this.workspaces.length <= 1) {
        showToast("Cannot delete the last remaining workspace.", "info");
        return;
      }
      const targetId = appState.activeWorkspaceId;
      void (async () => {
        await deleteWorkspace(targetId);
        this.workspaces = this.workspaces.filter((w) => w.id !== targetId);
        const next = this.workspaces[0];
        appState.activeWorkspaceId = next.id;
        appState.activeWorkspaceName = next.name;
        this.renderSelect();
        try {
          this.applySnapshot(
            JSON.parse(next.state_json) as WorkspaceStateSnapshot
          );
        } catch {
          // ignore
        }
        showToast("Deleted workspace", "info");
      })();
    });
  }
}
