import {
  exportTreeSvg,
  parseJsonSpecies,
  parseNewickToSpecies,
  triggerDownload,
} from "../data/importers";
import type { SpeciesRecord, TaxonNode } from "../types";
import { showToast } from "./toast";

export class ImportExportModalController {
  private modal = document.getElementById("importExportModal")!;
  private closeBtn = document.getElementById("ieCloseBtn")!;
  private inputEl = document.getElementById("ieInput") as HTMLTextAreaElement;
  private importNewickBtn = document.getElementById("ieImportNewickBtn")!;
  private importJsonBtn = document.getElementById("ieImportJsonBtn")!;
  private exportSvgBtn = document.getElementById("ieExportSvgBtn")!;
  private exportPngBtn = document.getElementById("ieExportPngBtn")!;
  private recordVideoBtn = document.getElementById("ieRecordVideoBtn")!;

  constructor(
    private getRoot: () => TaxonNode | null,
    private getCompositePng: () => Promise<Blob | null>,
    private onImportSpecies: (records: SpeciesRecord[]) => Promise<void>,
    private onToggleVideoRecord?: () => void
  ) {
    this.bindEvents();
  }

  public isOpen(): boolean {
    return !this.modal.classList.contains("hidden");
  }

  public open(): void {
    this.modal.classList.remove("hidden");
  }

  public close(): void {
    this.modal.classList.add("hidden");
  }

  private bindEvents(): void {
    this.closeBtn.addEventListener("click", () => this.close());
    this.modal.addEventListener("click", (e) => {
      if (e.target === this.modal) this.close();
    });

    this.importNewickBtn.addEventListener("click", () => {
      void (async () => {
        try {
          const recs = parseNewickToSpecies(this.inputEl.value);
          await this.onImportSpecies(recs);
          showToast(`Imported ${recs.length} taxa from Newick`, "success");
          this.close();
        } catch (err) {
          showToast(`Newick error: ${String(err)}`, "error");
        }
      })();
    });

    this.importJsonBtn.addEventListener("click", () => {
      void (async () => {
        try {
          const recs = parseJsonSpecies(this.inputEl.value);
          await this.onImportSpecies(recs);
          showToast(`Imported ${recs.length} taxa from JSON`, "success");
          this.close();
        } catch (err) {
          showToast(`JSON import error: ${String(err)}`, "error");
        }
      })();
    });

    this.exportSvgBtn.addEventListener("click", () => {
      const root = this.getRoot();
      if (!root) return;
      const svg = exportTreeSvg(root);
      triggerDownload("evolutionary-tree-spiral.svg", "image/svg+xml", svg);
      showToast("Exported evolutionary-tree-spiral.svg", "success");
    });

    this.exportPngBtn.addEventListener("click", () => {
      void (async () => {
        const blob = await this.getCompositePng();
        if (!blob) {
          showToast("PNG export failed", "error");
          return;
        }
        triggerDownload("evolutionary-tree-spiral.png", "image/png", blob);
        showToast("Exported evolutionary-tree-spiral.png", "success");
      })();
    });

    this.recordVideoBtn.addEventListener("click", () => {
      this.close();
      this.onToggleVideoRecord?.();
    });
  }
}
