import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import {
  fetchTaxonSpecimen,
  importLocalSpecimen,
  pickSpecimenFile,
  saveDroppedSpecimenBytes,
} from "../services/tauriApi";
import type { SpecimenResult } from "../types";

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes.buffer;
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

class SpecimenViewportPane {
  private host: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  public camera: THREE.PerspectiveCamera;
  public controls: OrbitControls;
  private rootGroup = new THREE.Group();
  private caliperGroup = new THREE.Group();
  private points: THREE.Vector3[] = [];
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private caliperMode = false;
  private turntable = true;
  private wireframe = false;
  private resizeObs: ResizeObserver;
  private downPos = { x: 0, y: 0 };

  public normalizedSpan = 0;
  public onCaliperMeasure?: (distanceUnits: number | null) => void;
  public onSyncCamera?: (pos: THREE.Vector3, target: THREE.Vector3) => void;

  constructor(host: HTMLElement) {
    this.host = host;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x090d16, 1);
    this.renderer.domElement.style.cssText = "width:100%;height:100%;display:block;";
    this.host.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.05, 100);
    this.camera.position.set(2.4, 1.5, 3.2);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.addEventListener("change", () => {
      this.onSyncCamera?.(this.camera.position, this.controls.target);
    });

    // Studio rim lighting
    this.scene.add(new THREE.AmbientLight(0xdbeafe, 0.75));
    const key = new THREE.DirectionalLight(0xffffff, 1.5);
    key.position.set(4, 6, 5);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x38bdf8, 0.9);
    rim.position.set(-5, 2, -4);
    this.scene.add(rim);
    const warm = new THREE.DirectionalLight(0xfde68a, 0.45);
    warm.position.set(1, -4, 3);
    this.scene.add(warm);

    const grid = new THREE.GridHelper(4.5, 12, 0x1e293b, 0x111827);
    grid.position.y = -1.25;
    this.scene.add(grid);

    this.scene.add(this.rootGroup);
    this.scene.add(this.caliperGroup);

    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(this.host);
    this.resize();

    this.renderer.domElement.addEventListener("pointerdown", (e) => {
      this.downPos = { x: e.clientX, y: e.clientY };
    });
    this.renderer.domElement.addEventListener("pointerup", (e) => {
      if (!this.caliperMode) return;
      if (Math.hypot(e.clientX - this.downPos.x, e.clientY - this.downPos.y) > 4) {
        return;
      }
      const rect = this.renderer.domElement.getBoundingClientRect();
      this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const hits = this.raycaster.intersectObjects(this.rootGroup.children, true);
      if (hits.length > 0) {
        this.addCaliperPoint(hits[0].point.clone());
      }
    });
  }

  public resize(): void {
    const w = Math.max(10, this.host.clientWidth);
    const h = Math.max(10, this.host.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  public setCaliperMode(enabled: boolean): void {
    this.caliperMode = enabled;
    this.renderer.domElement.style.cursor = enabled ? "crosshair" : "grab";
    if (!enabled) this.clearCaliper();
  }

  public setTurntable(enabled: boolean): void {
    this.turntable = enabled;
  }

  public setWireframe(enabled: boolean): void {
    this.wireframe = enabled;
    this.rootGroup.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mat = (obj as THREE.Mesh).material;
        if (Array.isArray(mat)) {
          mat.forEach((m) => {
            if ("wireframe" in m) (m as THREE.MeshStandardMaterial).wireframe = enabled;
          });
        } else if (mat && "wireframe" in mat) {
          (mat as THREE.MeshStandardMaterial).wireframe = enabled;
        }
      }
    });
  }

  public clearCaliper(): void {
    this.points = [];
    while (this.caliperGroup.children.length > 0) {
      const ch = this.caliperGroup.children.pop();
      if (ch && (ch as THREE.Mesh).geometry) (ch as THREE.Mesh).geometry.dispose();
    }
    this.onCaliperMeasure?.(null);
  }

  private addCaliperPoint(pt: THREE.Vector3): void {
    if (this.points.length >= 2) this.clearCaliper();
    this.points.push(pt);

    const sphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.045, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0xf43f5e })
    );
    sphere.position.copy(pt);
    this.caliperGroup.add(sphere);

    if (this.points.length === 2) {
      const geo = new THREE.BufferGeometry().setFromPoints(this.points);
      const line = new THREE.Line(
        geo,
        new THREE.LineBasicMaterial({ color: 0xfacc15, linewidth: 2 })
      );
      this.caliperGroup.add(line);
      const dist = this.points[0].distanceTo(this.points[1]);
      this.onCaliperMeasure?.(dist);
    }
  }

  public clearModel(): void {
    this.clearCaliper();
    while (this.rootGroup.children.length > 0) {
      const ch = this.rootGroup.children.pop();
      if (ch) {
        ch.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) {
            (o as THREE.Mesh).geometry?.dispose();
          }
        });
      }
    }
    this.normalizedSpan = 0;
  }

  public async loadFromSpecimenResult(res: SpecimenResult): Promise<void> {
    this.clearModel();
    if (!res.found || !res.data_base64) return;
    const buf = base64ToArrayBuffer(res.data_base64);
    const fmt = (res.format || "glb").toLowerCase();

    if (fmt === "stl") {
      const loader = new STLLoader();
      const geo = loader.parse(buf);
      geo.computeVertexNormals();
      const mat = new THREE.MeshStandardMaterial({
        color: 0xd6cfc2,
        roughness: 0.42,
        metalness: 0.08,
        wireframe: this.wireframe,
      });
      const mesh = new THREE.Mesh(geo, mat);
      this.mountNormalized(mesh);
      return;
    }

    const loader = new GLTFLoader();
    await new Promise<void>((resolve, reject) => {
      loader.parse(
        buf,
        "",
        (gltf) => {
          this.mountNormalized(gltf.scene);
          resolve();
        },
        (err) => reject(err)
      );
    });
  }

  private mountNormalized(obj: THREE.Object3D): void {
    const box = new THREE.Box3().setFromObject(obj);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);
    const maxDim = Math.max(size.x, size.y, size.z, 1e-4);
    const scale = 2.2 / maxDim;
    obj.position.sub(center).multiplyScalar(scale);
    obj.scale.multiplyScalar(scale);
    this.normalizedSpan = size.length() * scale;
    this.rootGroup.add(obj);
    if (this.wireframe) this.setWireframe(true);
    this.camera.position.set(2.2, 1.3, 2.9);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }

  public renderTick(): void {
    if (this.turntable && !this.caliperMode && this.rootGroup.children.length > 0) {
      this.rootGroup.rotation.y += 0.004;
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  public dispose(): void {
    this.resizeObs.disconnect();
    this.controls.dispose();
    this.renderer.dispose();
  }
}

export class SpecimenViewerController {
  private inlineContainer: HTMLElement;
  private modalEl: HTMLElement;
  private primaryHost: HTMLElement;
  private compareHost: HTMLElement;
  private modalStatusEl: HTMLElement;
  private caliperReadoutEl: HTMLElement;
  private syncToggleEl: HTMLInputElement;
  private caliperToggleEl: HTMLInputElement;

  private inlinePane: SpecimenViewportPane | null = null;
  private modalLeftPane: SpecimenViewportPane | null = null;
  private modalRightPane: SpecimenViewportPane | null = null;

  private currentTaxon = "";
  private currentPrimaryResult: SpecimenResult | null = null;
  private currentCompareResult: SpecimenResult | null = null;
  private primaryCaliperDist: number | null = null;
  private compareCaliperDist: number | null = null;
  private syncingLock = false;
  private rafId: number | null = null;

  constructor(opts: {
    inlineContainer: HTMLElement;
    modalEl: HTMLElement;
    primaryHost: HTMLElement;
    compareHost: HTMLElement;
    modalStatusEl: HTMLElement;
    caliperReadoutEl: HTMLElement;
    syncToggleEl: HTMLInputElement;
    caliperToggleEl: HTMLInputElement;
    closeBtnEl: HTMLElement;
    loadPrimaryBtnEl: HTMLElement;
    loadCompareBtnEl: HTMLElement;
  }) {
    this.inlineContainer = opts.inlineContainer;
    this.modalEl = opts.modalEl;
    this.primaryHost = opts.primaryHost;
    this.compareHost = opts.compareHost;
    this.modalStatusEl = opts.modalStatusEl;
    this.caliperReadoutEl = opts.caliperReadoutEl;
    this.syncToggleEl = opts.syncToggleEl;
    this.caliperToggleEl = opts.caliperToggleEl;

    opts.closeBtnEl.addEventListener("click", () => this.closeCompareModal());
    opts.loadPrimaryBtnEl.addEventListener("click", () =>
      this.importLocalForSlot("primary")
    );
    opts.loadCompareBtnEl.addEventListener("click", () =>
      this.importLocalForSlot("compare")
    );
    this.caliperToggleEl.addEventListener("change", () => {
      const on = this.caliperToggleEl.checked;
      this.modalLeftPane?.setCaliperMode(on);
      this.modalRightPane?.setCaliperMode(on);
      this.updateCaliperReadout();
    });

    this.bindDropZone(this.inlineContainer, () => this.currentTaxon || "Custom Specimen", (res) => {
      this.currentPrimaryResult = res;
      this.showSpecimenInInlinePane(res);
    });
    this.bindDropZone(this.primaryHost, () => this.currentTaxon || "Specimen A", (res) => {
      this.currentPrimaryResult = res;
      this.modalLeftPane?.loadFromSpecimenResult(res);
    });
    this.bindDropZone(this.compareHost, () => "Specimen B", (res) => {
      this.currentCompareResult = res;
      this.modalRightPane?.loadFromSpecimenResult(res);
    });

    this.rafId = requestAnimationFrame(this.tick);
  }

  private bindDropZone(
    el: HTMLElement,
    getTaxon: () => string,
    onLoaded: (res: SpecimenResult) => void
  ): void {
    el.addEventListener("dragover", (e) => {
      e.preventDefault();
      el.classList.add("drag-hover");
    });
    el.addEventListener("dragleave", () => el.classList.remove("drag-hover"));
    el.addEventListener("drop", async (e) => {
      e.preventDefault();
      el.classList.remove("drag-hover");
      const file = e.dataTransfer?.files?.[0];
      if (!file) return;
      const lower = file.name.toLowerCase();
      if (!lower.endsWith(".glb") && !lower.endsWith(".gltf") && !lower.endsWith(".stl")) {
        this.modalStatusEl.textContent = "Unsupported mesh file. Drop a .glb, .gltf, or .stl file.";
        return;
      }
      const buf = await file.arrayBuffer();
      const b64 = arrayBufferToBase64(buf);
      try {
        const res = await saveDroppedSpecimenBytes(getTaxon(), file.name, b64);
        onLoaded(res);
      } catch (err) {
        this.modalStatusEl.textContent = `Drop failed: ${String(err)}`;
      }
    });
  }

  public async loadForTaxon(
    taxonName: string,
    onMetaUpdate: (res: SpecimenResult) => void
  ): Promise<void> {
    this.currentTaxon = taxonName;
    const res = await fetchTaxonSpecimen(taxonName);
    this.currentPrimaryResult = res;
    onMetaUpdate(res);
    if (res.found) {
      await this.showSpecimenInInlinePane(res);
    } else {
      this.inlinePane?.clearModel();
    }
  }

  public async importLocalForTaxon(
    taxonName: string,
    onMetaUpdate: (res: SpecimenResult) => void
  ): Promise<void> {
    const path = await pickSpecimenFile();
    if (!path) return;
    this.currentTaxon = taxonName;
    const res = await importLocalSpecimen(taxonName, path);
    this.currentPrimaryResult = res;
    onMetaUpdate(res);
    await this.showSpecimenInInlinePane(res);
  }

  private async importLocalForSlot(slot: "primary" | "compare"): Promise<void> {
    const path = await pickSpecimenFile();
    if (!path) return;
    const taxon = slot === "primary" ? this.currentTaxon || "Specimen A" : "Specimen B";
    const res = await importLocalSpecimen(taxon, path);
    if (slot === "primary") {
      this.currentPrimaryResult = res;
      await this.modalLeftPane?.loadFromSpecimenResult(res);
    } else {
      this.currentCompareResult = res;
      await this.modalRightPane?.loadFromSpecimenResult(res);
    }
    this.modalStatusEl.textContent = `Loaded ${res.title} (${res.format.toUpperCase()})`;
  }

  private ensureInlinePane(): SpecimenViewportPane {
    if (!this.inlinePane) {
      this.inlinePane = new SpecimenViewportPane(this.inlineContainer);
    }
    return this.inlinePane;
  }

  private async showSpecimenInInlinePane(res: SpecimenResult): Promise<void> {
    const pane = this.ensureInlinePane();
    await pane.loadFromSpecimenResult(res);
  }

  public setInlineWireframe(wireframe: boolean): void {
    this.inlinePane?.setWireframe(wireframe);
  }

  public async openCompareModal(compareTaxonName?: string): Promise<void> {
    this.modalEl.classList.remove("hidden");
    if (!this.modalLeftPane) {
      this.modalLeftPane = new SpecimenViewportPane(this.primaryHost);
      this.modalLeftPane.setTurntable(false);
      this.modalLeftPane.onCaliperMeasure = (d) => {
        this.primaryCaliperDist = d;
        this.updateCaliperReadout();
      };
      this.modalLeftPane.onSyncCamera = (pos, target) => {
        if (!this.syncToggleEl.checked || this.syncingLock || !this.modalRightPane) return;
        this.syncingLock = true;
        this.modalRightPane.camera.position.copy(pos);
        this.modalRightPane.controls.target.copy(target);
        this.syncingLock = false;
      };
    }
    if (!this.modalRightPane) {
      this.modalRightPane = new SpecimenViewportPane(this.compareHost);
      this.modalRightPane.setTurntable(false);
      this.modalRightPane.onCaliperMeasure = (d) => {
        this.compareCaliperDist = d;
        this.updateCaliperReadout();
      };
      this.modalRightPane.onSyncCamera = (pos, target) => {
        if (!this.syncToggleEl.checked || this.syncingLock || !this.modalLeftPane) return;
        this.syncingLock = true;
        this.modalLeftPane.camera.position.copy(pos);
        this.modalLeftPane.controls.target.copy(target);
        this.syncingLock = false;
      };
    }

    this.modalLeftPane.resize();
    this.modalRightPane.resize();

    if (this.currentPrimaryResult?.found) {
      await this.modalLeftPane.loadFromSpecimenResult(this.currentPrimaryResult);
    }

    if (compareTaxonName) {
      this.modalStatusEl.textContent = `Fetching open-access specimen for ${compareTaxonName}...`;
      const cmp = await fetchTaxonSpecimen(compareTaxonName);
      this.currentCompareResult = cmp;
      if (cmp.found) {
        await this.modalRightPane.loadFromSpecimenResult(cmp);
        this.modalStatusEl.textContent = `Comparing ${this.currentTaxon || "Primary"} vs. ${compareTaxonName}`;
      } else {
        this.modalStatusEl.textContent = `Drop or pick a .glb/.stl file into Specimen B to compare against ${this.currentTaxon}.`;
      }
    } else if (this.currentCompareResult?.found) {
      await this.modalRightPane.loadFromSpecimenResult(this.currentCompareResult);
    } else {
      this.modalStatusEl.textContent = "Drop .glb/.stl files onto either pane or click Load Specimen.";
    }
  }

  public closeCompareModal(): void {
    this.modalEl.classList.add("hidden");
  }

  private updateCaliperReadout(): void {
    if (!this.caliperToggleEl.checked) {
      this.caliperReadoutEl.textContent = "Enable 2-Point Caliper to click landmarks on specimens.";
      return;
    }
    const leftStr =
      this.primaryCaliperDist !== null
        ? `${this.primaryCaliperDist.toFixed(3)} units`
        : "click 2 pts (A)";
    const rightStr =
      this.compareCaliperDist !== null
        ? `${this.compareCaliperDist.toFixed(3)} units`
        : "click 2 pts (B)";
    let ratioStr = "";
    if (
      this.primaryCaliperDist !== null &&
      this.compareCaliperDist !== null &&
      this.compareCaliperDist > 1e-6
    ) {
      ratioStr = ` · Ratio A/B = ${(this.primaryCaliperDist / this.compareCaliperDist).toFixed(2)}×`;
    }
    this.caliperReadoutEl.textContent = `A: ${leftStr} | B: ${rightStr}${ratioStr}`;
  }

  private tick = (): void => {
    if (!this.inlineContainer.classList.contains("hidden") && this.inlinePane) {
      this.inlinePane.renderTick();
    }
    if (!this.modalEl.classList.contains("hidden")) {
      this.modalLeftPane?.renderTick();
      this.modalRightPane?.renderTick();
    }
    this.rafId = requestAnimationFrame(this.tick);
  };

  public dispose(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.inlinePane?.dispose();
    this.modalLeftPane?.dispose();
    this.modalRightPane?.dispose();
  }
}
