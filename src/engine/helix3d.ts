import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { BIG_FIVE_EXTINCTIONS, BASELINE_IUCN, IUCN_COLORS } from "../data/species";
import { RETICULATE_EVENTS, RETICULATE_STYLE } from "../data/reticulateEvents";
import { appState } from "../state";
import type { IucnCode, ReticulateEvent, TaxonNode } from "../types";

const MAX_3D_NODES = 10000;
const Z_LUCA = -460;
const Z_PRESENT = 220;
const RIM_RADIUS = 360;

function myaToZ(mya: number): number {
  const clamped = Math.max(0, Math.min(3800, mya));
  const t = 1 - Math.sqrt(clamped / 3800);
  return Z_LUCA + t * (Z_PRESENT - Z_LUCA);
}

function coneRadiusAtMya(mya: number): number {
  const clamped = Math.max(0, Math.min(3800, mya));
  const t = 1 - Math.sqrt(clamped / 3800);
  return 10 + t * RIM_RADIUS;
}

export class Helix3DRenderer {
  private container: HTMLElement;
  private glCanvas: HTMLCanvasElement;
  private labelCanvas: HTMLCanvasElement;
  private labelCtx: CanvasRenderingContext2D;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;

  private nodeMesh: THREE.InstancedMesh;
  private branchLines: THREE.LineSegments | null = null;
  private branchMat: THREE.LineBasicMaterial;
  private shockwaveGroup = new THREE.Group();
  private shockwaveMeshes = new Map<string, THREE.Mesh>();
  private presentPlane: THREE.Mesh;
  private reticulateGroup = new THREE.Group();
  private reticulateMarkers: { mesh: THREE.Mesh; ev: ReticulateEvent; pos: THREE.Vector3 }[] = [];

  private starField: THREE.Points;

  private visibleNodes: TaxonNode[] = [];
  private nodePositions = new Map<string, THREE.Vector3>();
  private hoveredNode: TaxonNode | null = null;
  private selectedNode: TaxonNode | null = null;

  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private downPos = { x: 0, y: 0 };

  private flyTargetCam: THREE.Vector3 | null = null;
  private flyTargetLook: THREE.Vector3 | null = null;
  private visible = false;
  private rafId: number | null = null;
  private disposed = false;

  private onSelectNode: (node: TaxonNode) => void;
  private onSelectReticulate?: (ev: ReticulateEvent) => void;
  private onCameraMove?: (pos: THREE.Vector3, target: THREE.Vector3) => void;
  private lastStreamCam = new THREE.Vector3();

  private dummy = new THREE.Object3D();
  private tmpColor = new THREE.Color();

  constructor(
    container: HTMLElement,
    onSelectNode: (node: TaxonNode) => void,
    onSelectReticulate?: (ev: ReticulateEvent) => void,
    onCameraMove?: (pos: THREE.Vector3, target: THREE.Vector3) => void
  ) {
    this.container = container;
    this.onSelectNode = onSelectNode;
    this.onSelectReticulate = onSelectReticulate;
    this.onCameraMove = onCameraMove;

    this.glCanvas = document.createElement("canvas");
    this.glCanvas.id = "helix3dCanvas";
    this.glCanvas.style.cssText =
      "position:absolute;inset:0;width:100%;height:100%;display:block;";
    this.container.appendChild(this.glCanvas);

    this.labelCanvas = document.createElement("canvas");
    this.labelCanvas.id = "helix3dLabelCanvas";
    this.labelCanvas.style.cssText =
      "position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;";
    this.container.appendChild(this.labelCanvas);
    const lctx = this.labelCanvas.getContext("2d");
    if (!lctx) throw new Error("Failed to acquire 2D label canvas for Helix3D");
    this.labelCtx = lctx;

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.glCanvas,
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: true,
      powerPreference: "high-performance",
    });
    this.renderer.setClearColor(0x06080f, 1);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x06080f, 0.00055);

    this.camera = new THREE.PerspectiveCamera(
      52,
      Math.max(1, window.innerWidth) / Math.max(1, window.innerHeight),
      1,
      5000
    );
    this.camera.position.set(420, 290, 560);

    this.controls = new OrbitControls(this.camera, this.glCanvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.maxDistance = 2400;
    this.controls.minDistance = 14;
    this.controls.target.set(0, 0, -40);

    // Lighting
    const ambient = new THREE.AmbientLight(0xdbeafe, 0.85);
    this.scene.add(ambient);
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.15);
    keyLight.position.set(280, 420, 520);
    this.scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.65);
    rimLight.position.set(-340, -260, -420);
    this.scene.add(rimLight);

    // Background deep-time starfield
    this.starField = this.buildStarField();
    this.scene.add(this.starField);

    // Axis spine line (LUCA -> Present)
    const axisGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, Z_LUCA - 20),
      new THREE.Vector3(0, 0, Z_PRESENT + 20),
    ]);
    const axisMat = new THREE.LineBasicMaterial({
      color: 0x334155,
      transparent: true,
      opacity: 0.55,
    });
    this.scene.add(new THREE.Line(axisGeo, axisMat));

    // GPU-instanced taxon nodes
    const sphereGeo = new THREE.IcosahedronGeometry(1, 2);
    const nodeMat = new THREE.MeshStandardMaterial({
      roughness: 0.28,
      metalness: 0.12,
    });
    this.nodeMesh = new THREE.InstancedMesh(sphereGeo, nodeMat, MAX_3D_NODES);
    this.nodeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.nodeMesh.count = 0;
    // Initialize white instanceColor buffer so vertexColors/instanceColor works cleanly
    for (let i = 0; i < MAX_3D_NODES; i++) {
      this.nodeMesh.setColorAt(i, new THREE.Color(0xffffff));
    }
    this.scene.add(this.nodeMesh);

    this.branchMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.62,
    });

    // Big Five Extinction Shockwave Planes
    for (const ev of BIG_FIVE_EXTINCTIONS) {
      const z = myaToZ(ev.mya);
      const r = coneRadiusAtMya(ev.mya) * 1.16;
      const geo = new THREE.RingGeometry(Math.max(12, r * 0.22), r, 64);
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(ev.color || "#ef4444"),
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(geo, mat);
      ring.position.set(0, 0, z);
      this.shockwaveGroup.add(ring);
      this.shockwaveMeshes.set(ev.id, ring);

      // Outer luminous perimeter loop
      const rimPts: THREE.Vector3[] = [];
      for (let i = 0; i <= 64; i++) {
        const a = (i / 64) * Math.PI * 2;
        rimPts.push(new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, z));
      }
      const rimGeo = new THREE.BufferGeometry().setFromPoints(rimPts);
      const rimMat = new THREE.LineBasicMaterial({
        color: new THREE.Color(ev.color || "#ef4444"),
        transparent: true,
        opacity: 0.48,
      });
      this.shockwaveGroup.add(new THREE.Line(rimGeo, rimMat));
    }
    this.scene.add(this.shockwaveGroup);

    // Dynamic Present Time Scrubber Plane
    const pGeo = new THREE.RingGeometry(14, RIM_RADIUS * 1.12, 72);
    const pMat = new THREE.MeshBasicMaterial({
      color: 0x84cc16,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.12,
      depthWrite: false,
    });
    this.presentPlane = new THREE.Mesh(pGeo, pMat);
    this.scene.add(this.presentPlane);

    this.scene.add(this.reticulateGroup);

    this.handleResize();
    window.addEventListener("resize", this.handleResize);
    this.glCanvas.addEventListener("pointerdown", this.handlePointerDown);
    this.glCanvas.addEventListener("pointermove", this.handlePointerMove);
    this.glCanvas.addEventListener("pointerup", this.handlePointerUp);

    this.rafId = requestAnimationFrame(this.animate);
  }

  private buildStarField(): THREE.Points {
    const count = 900;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const r = 700 + Math.random() * 1100;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      pos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      pos[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
      pos[i * 3 + 2] = r * Math.cos(phi) - 100;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color: 0x94a3b8,
      size: 2.1,
      transparent: true,
      opacity: 0.38,
    });
    return new THREE.Points(geo, mat);
  }

  public setVisible(visible: boolean): void {
    this.visible = visible;
    this.container.classList.toggle("hidden", !visible);
    if (visible) {
      this.handleResize();
      this.rebuildSceneGeometry();
    }
  }

  public isVisible(): boolean {
    return this.visible;
  }

  public getCaptureCanvases(): HTMLCanvasElement[] {
    return [this.glCanvas, this.labelCanvas];
  }

  public zoomBy(factor: number): void {
    const dir = new THREE.Vector3().subVectors(
      this.camera.position,
      this.controls.target
    );
    dir.multiplyScalar(1 / Math.max(0.2, factor));
    const len = dir.length();
    if (len < 16) dir.setLength(16);
    if (len > 2300) dir.setLength(2300);
    this.flyTargetLook = this.controls.target.clone();
    this.flyTargetCam = this.controls.target.clone().add(dir);
  }

  public resetCamera(): void {
    this.flyTargetLook = new THREE.Vector3(0, 0, -60);
    this.flyTargetCam = new THREE.Vector3(420, 290, 560);
  }

  public setSelectedNode(node: TaxonNode | null): void {
    this.selectedNode = node;
  }

  public flyToNode(node: TaxonNode): void {
    this.selectedNode = node;
    const pos = this.nodePositions.get(node.pathKey) ?? this.computeNodePos(node);
    this.flyTargetLook = pos.clone();
    const radial = new THREE.Vector3(pos.x, pos.y, 0);
    if (radial.lengthSq() < 1) radial.set(1, 0.6, 0);
    radial.normalize();
    const dist = node.rankIndex <= 2 ? 220 : node.children.length === 0 ? 72 : 120;
    this.flyTargetCam = pos
      .clone()
      .addScaledVector(radial, dist * 0.72)
      .add(new THREE.Vector3(0, dist * 0.28, dist * 0.62));
  }

  private computeNodePos(node: TaxonNode): THREE.Vector3 {
    const mya =
      node.mya !== null
        ? node.mya
        : Math.max(0, 3800 * Math.pow(0.62, node.rankIndex));
    const z = myaToZ(mya);
    const maxR = coneRadiusAtMya(mya);
    const angle = Number.isFinite(node.angle)
      ? node.angle
      : Math.atan2(node.y || 0, node.x || 1);
    const worldDist = Math.hypot(node.x || 0, node.y || 0);
    const blendR =
      node.rankIndex === 0
        ? 0
        : Math.min(maxR, Math.max(12, maxR * 0.78 + worldDist * 0.14));
    // Subtle helical twist along deep geological time
    const helixTwist = angle + (1 - Math.sqrt(Math.max(0, Math.min(3800, mya)) / 3800)) * 1.15;
    return new THREE.Vector3(
      Math.cos(helixTwist) * blendR,
      Math.sin(helixTwist) * blendR,
      z
    );
  }

  private resolveColorHex(node: TaxonNode): string {
    if (appState.showIucnOverlay) {
      const cached = appState.conservationMap.get(node.name.toLowerCase());
      const code = (cached?.iucn_status ||
        node.iucnStatus ||
        BASELINE_IUCN[node.name] ||
        "") as IucnCode;
      if (code && IUCN_COLORS[code]) return IUCN_COLORS[code];
      if (node.children.length === 0) return IUCN_COLORS.NE;
    }
    return node.color || "#60a5fa";
  }

  public rebuildSceneGeometry(): void {
    const nodes = appState.allNodes;
    if (!nodes || nodes.length === 0) {
      this.nodeMesh.count = 0;
      return;
    }

    this.visibleNodes = [];
    this.nodePositions.clear();

    const activeTime = appState.timeMya;
    const zPresent = myaToZ(activeTime);
    const rRatio =
      coneRadiusAtMya(activeTime) / Math.max(1, RIM_RADIUS);
    this.presentPlane.position.set(0, 0, zPresent);
    this.presentPlane.scale.set(rRatio, rRatio, 1);
    (this.presentPlane.material as THREE.MeshBasicMaterial).opacity =
      activeTime > 0 ? 0.22 : 0.08;

    for (const ev of BIG_FIVE_EXTINCTIONS) {
      const mesh = this.shockwaveMeshes.get(ev.id);
      if (mesh) {
        const active = !appState.sandbox.cancelledExtinctionIds.has(ev.id);
        (mesh.material as THREE.MeshBasicMaterial).opacity = active ? 0.14 : 0.03;
      }
    }

    // Prioritize selected, root, higher ranks, and cap cleanly at MAX_3D_NODES
    const ranked = [...nodes].sort((a, b) => {
      if (a.pathKey === appState.selectedPathKey) return -1;
      if (b.pathKey === appState.selectedPathKey) return 1;
      return a.rankIndex - b.rankIndex || b.speciesCount - a.speciesCount;
    });

    let count = 0;
    for (const n of ranked) {
      if (count >= MAX_3D_NODES) break;
      if (!appState.showExtinct && n.extinct) continue;

      const pos = this.computeNodePos(n);
      this.nodePositions.set(n.pathKey, pos);
      this.visibleNodes.push(n);

      const future = activeTime > 0 && n.mya !== null && n.mya < activeTime;
      const baseSize = n.rankIndex === 0 ? 11 : Math.max(1.8, 7.5 - n.rankIndex * 0.65);
      const selBoost =
        this.selectedNode?.pathKey === n.pathKey ||
        appState.selectedPathKey === n.pathKey
          ? 1.75
          : this.hoveredNode?.pathKey === n.pathKey
            ? 1.45
            : 1.0;

      this.dummy.position.copy(pos);
      this.dummy.scale.setScalar((future ? 0.45 : 1.0) * baseSize * selBoost);
      this.dummy.updateMatrix();
      this.nodeMesh.setMatrixAt(count, this.dummy.matrix);

      this.tmpColor.set(this.resolveColorHex(n));
      if (future) this.tmpColor.multiplyScalar(0.28);
      else if (n.extinct) this.tmpColor.lerp(new THREE.Color(0x94a3b8), 0.35);
      this.nodeMesh.setColorAt(count, this.tmpColor);

      count++;
    }

    this.nodeMesh.count = count;
    this.nodeMesh.instanceMatrix.needsUpdate = true;
    if (this.nodeMesh.instanceColor) {
      this.nodeMesh.instanceColor.needsUpdate = true;
    }

    // Build 3D branch curves
    if (this.branchLines) {
      this.scene.remove(this.branchLines);
      this.branchLines.geometry.dispose();
      this.branchLines = null;
    }

    const linePositions: number[] = [];
    const lineColors: number[] = [];
    const cTmp = new THREE.Color();

    for (const n of this.visibleNodes) {
      if (!n.parent) continue;
      const pPos = this.nodePositions.get(n.parent.pathKey);
      const nPos = this.nodePositions.get(n.pathKey);
      if (!pPos || !nPos) continue;

      const future = activeTime > 0 && n.mya !== null && n.mya < activeTime;
      cTmp.set(this.resolveColorHex(n));
      if (future) cTmp.multiplyScalar(0.22);

      // 2-segment gentle curve midpoint along helix Z
      const mid = new THREE.Vector3().lerpVectors(pPos, nPos, 0.5);
      mid.z = pPos.z + (nPos.z - pPos.z) * 0.38;

      linePositions.push(pPos.x, pPos.y, pPos.z, mid.x, mid.y, mid.z);
      lineColors.push(cTmp.r, cTmp.g, cTmp.b, cTmp.r, cTmp.g, cTmp.b);

      linePositions.push(mid.x, mid.y, mid.z, nPos.x, nPos.y, nPos.z);
      lineColors.push(cTmp.r, cTmp.g, cTmp.b, cTmp.r, cTmp.g, cTmp.b);
    }

    if (linePositions.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(linePositions, 3)
      );
      geo.setAttribute(
        "color",
        new THREE.Float32BufferAttribute(lineColors, 3)
      );
      this.branchLines = new THREE.LineSegments(geo, this.branchMat);
      this.scene.add(this.branchLines);
    }

    this.rebuildReticulateArcs();
  }

  private rebuildReticulateArcs(): void {
    while (this.reticulateGroup.children.length > 0) {
      const ch = this.reticulateGroup.children.pop();
      if (ch) {
        this.reticulateGroup.remove(ch);
        if ((ch as THREE.Mesh).geometry) (ch as THREE.Mesh).geometry.dispose();
      }
    }
    this.reticulateMarkers = [];

    if (!appState.showReticulate) return;

    const byName = new Map<string, TaxonNode>();
    for (const n of this.visibleNodes) {
      const k = n.name.toLowerCase();
      if (!byName.has(k)) byName.set(k, n);
    }

    for (const ev of RETICULATE_EVENTS) {
      if (appState.timeMya > 0 && ev.mya < appState.timeMya) continue;
      const donor = byName.get(ev.donorName.toLowerCase());
      const recip = byName.get(ev.recipientName.toLowerCase());
      if (!donor || !recip) continue;

      const p0 = this.nodePositions.get(donor.pathKey);
      const p1 = this.nodePositions.get(recip.pathKey);
      if (!p0 || !p1) continue;

      const st = RETICULATE_STYLE[ev.mechanism];
      const mid = new THREE.Vector3().lerpVectors(p0, p1, 0.5);
      const dist = p0.distanceTo(p1);
      // Arch outward away from Z-axis so arc floats clearly outside branch foliage
      const radialOut = new THREE.Vector3(mid.x, mid.y, 0);
      if (radialOut.lengthSq() < 1) radialOut.set(1, 0.5, 0);
      radialOut.normalize();
      mid.addScaledVector(radialOut, Math.min(120, Math.max(24, dist * 0.28)));

      const curve = new THREE.QuadraticBezierCurve3(p0, mid, p1);
      const pts = curve.getPoints(28);
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({
        color: new THREE.Color(st.color),
        transparent: true,
        opacity: 0.92,
      });
      this.reticulateGroup.add(new THREE.Line(geo, mat));

      const apex = curve.getPoint(0.5);
      const mGeo = new THREE.SphereGeometry(5.5, 14, 14);
      const mMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(st.color),
      });
      const marker = new THREE.Mesh(mGeo, mMat);
      marker.position.copy(apex);
      this.reticulateGroup.add(marker);
      this.reticulateMarkers.push({ mesh: marker, ev, pos: apex });
    }
  }

  private handleResize = (): void => {
    const w = Math.max(1, this.container.clientWidth || window.innerWidth);
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.labelCanvas.width = Math.floor(w * dpr);
    this.labelCanvas.height = Math.floor(h * dpr);
    this.labelCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  private handlePointerDown = (e: PointerEvent): void => {
    this.downPos = { x: e.clientX, y: e.clientY };
    this.flyTargetCam = null;
    this.flyTargetLook = null;
  };

  private updatePointer(e: PointerEvent): void {
    const rect = this.glCanvas.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  }

  private handlePointerMove = (e: PointerEvent): void => {
    if (!this.visible) return;
    this.updatePointer(e);
    this.raycaster.setFromCamera(this.pointer, this.camera);

    if (this.reticulateMarkers.length > 0) {
      const retHits = this.raycaster.intersectObjects(
        this.reticulateMarkers.map((m) => m.mesh),
        false
      );
      if (retHits.length > 0) {
        this.glCanvas.style.cursor = "pointer";
        return;
      }
    }

    const hits = this.raycaster.intersectObject(this.nodeMesh, false);
    if (hits.length > 0 && hits[0].instanceId !== undefined) {
      const node = this.visibleNodes[hits[0].instanceId] ?? null;
      this.hoveredNode = node;
      this.glCanvas.style.cursor = node ? "pointer" : "grab";
    } else {
      this.hoveredNode = null;
      this.glCanvas.style.cursor = "grab";
    }
  };

  private handlePointerUp = (e: PointerEvent): void => {
    if (!this.visible) return;
    if (Math.hypot(e.clientX - this.downPos.x, e.clientY - this.downPos.y) > 5) {
      return;
    }
    this.updatePointer(e);
    this.raycaster.setFromCamera(this.pointer, this.camera);

    if (this.reticulateMarkers.length > 0) {
      const retHits = this.raycaster.intersectObjects(
        this.reticulateMarkers.map((m) => m.mesh),
        false
      );
      if (retHits.length > 0) {
        const hitObj = retHits[0].object;
        const entry = this.reticulateMarkers.find((m) => m.mesh === hitObj);
        if (entry) {
          this.onSelectReticulate?.(entry.ev);
          return;
        }
      }
    }

    const hits = this.raycaster.intersectObject(this.nodeMesh, false);
    if (hits.length > 0 && hits[0].instanceId !== undefined) {
      const node = this.visibleNodes[hits[0].instanceId];
      if (node) {
        this.flyToNode(node);
        this.onSelectNode(node);
      }
    }
  };

  private drawLabels(): void {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    const ctx = this.labelCtx;
    ctx.clearRect(0, 0, w, h);

    const project = (world: THREE.Vector3): { x: number; y: number; visible: boolean } => {
      const v = world.clone().project(this.camera);
      return {
        x: (v.x * 0.5 + 0.5) * w,
        y: (-v.y * 0.5 + 0.5) * h,
        visible: v.z >= -1 && v.z <= 1,
      };
    };

    ctx.save();

    // Label Big Five Shockwave rims
    for (const ev of BIG_FIVE_EXTINCTIONS) {
      const active = !appState.sandbox.cancelledExtinctionIds.has(ev.id);
      if (!active) continue;
      const z = myaToZ(ev.mya);
      const r = coneRadiusAtMya(ev.mya) * 1.16;
      const p = project(new THREE.Vector3(r, 0, z));
      if (!p.visible || p.x < 10 || p.x > w - 10 || p.y < 10 || p.y > h - 10) continue;
      ctx.font = "600 10px ui-monospace, monospace";
      ctx.fillStyle = ev.color;
      ctx.globalAlpha = 0.8;
      ctx.textAlign = "left";
      ctx.fillText(`⚡ ${ev.name} (${ev.mya}M)`, p.x + 6, p.y);
    }

    // Present Scrubber badge
    if (appState.timeMya > 0) {
      const zp = myaToZ(appState.timeMya);
      const rp = coneRadiusAtMya(appState.timeMya) * 1.12;
      const pp = project(new THREE.Vector3(-rp, 0, zp));
      if (pp.visible) {
        ctx.font = "700 11px ui-monospace, monospace";
        ctx.fillStyle = "#84cc16";
        ctx.textAlign = "right";
        ctx.fillText(`TIME SLICE: ${appState.timeMya.toFixed(0)} MYA`, pp.x - 8, pp.y);
      }
    }

    // Label key nodes (selected, hovered, and top clades)
    const labelNodes: TaxonNode[] = [];
    for (const n of this.visibleNodes) {
      if (
        n.pathKey === appState.selectedPathKey ||
        n.pathKey === this.hoveredNode?.pathKey ||
        n.rankIndex <= 2
      ) {
        labelNodes.push(n);
      }
      if (labelNodes.length >= 28) break;
    }

    const placed: { x0: number; y0: number; x1: number; y1: number }[] = [];
    for (const n of labelNodes) {
      const pos = this.nodePositions.get(n.pathKey);
      if (!pos) continue;
      const p = project(pos);
      if (!p.visible || p.x < 20 || p.x > w - 20 || p.y < 20 || p.y > h - 20) continue;

      const isPriority =
        n.pathKey === appState.selectedPathKey ||
        n.pathKey === this.hoveredNode?.pathKey;
      ctx.font = `${isPriority ? "700 12px" : "600 10.5px"} Inter, sans-serif`;
      const tw = ctx.measureText(n.name).width;
      const box = {
        x0: p.x - tw * 0.5 - 4,
        y0: p.y - 22,
        x1: p.x + tw * 0.5 + 4,
        y1: p.y - 6,
      };
      if (
        !isPriority &&
        placed.some(
          (r) =>
            box.x0 < r.x1 && box.x1 > r.x0 && box.y0 < r.y1 && box.y1 > r.y0
        )
      ) {
        continue;
      }
      placed.push(box);
      ctx.globalAlpha = isPriority ? 1 : 0.85;
      ctx.textAlign = "center";
      ctx.strokeStyle = "rgba(6, 8, 15, 0.92)";
      ctx.lineWidth = 3;
      ctx.strokeText(n.name, p.x, p.y - 10);
      ctx.fillStyle = isPriority ? "#fde047" : "#f1f5f9";
      ctx.fillText(n.name, p.x, p.y - 10);
    }

    // Label Reticulate markers
    if (appState.showReticulate) {
      for (const m of this.reticulateMarkers) {
        const p = project(m.pos);
        if (!p.visible || p.x < 20 || p.x > w - 20 || p.y < 20 || p.y > h - 20) continue;
        const st = RETICULATE_STYLE[m.ev.mechanism];
        ctx.font = "700 9.5px ui-monospace, monospace";
        ctx.textAlign = "center";
        ctx.fillStyle = st.color;
        ctx.fillText(`${m.ev.donorName} → ${m.ev.recipientName}`, p.x, p.y - 10);
      }
    }

    ctx.restore();
  }

  private animate = (): void => {
    if (this.disposed) return;

    if (this.visible) {
      if (this.flyTargetCam && this.flyTargetLook) {
        this.camera.position.lerp(this.flyTargetCam, 0.1);
        this.controls.target.lerp(this.flyTargetLook, 0.1);
        if (
          this.camera.position.distanceTo(this.flyTargetCam) < 0.8 &&
          this.controls.target.distanceTo(this.flyTargetLook) < 0.8
        ) {
          this.flyTargetCam = null;
          this.flyTargetLook = null;
        }
      }

      this.controls.update();

      if (
        this.onCameraMove &&
        this.camera.position.distanceTo(this.lastStreamCam) > 45
      ) {
        this.lastStreamCam.copy(this.camera.position);
        this.onCameraMove(this.camera.position, this.controls.target);
      }

      this.renderer.render(this.scene, this.camera);
      this.drawLabels();
    }

    this.rafId = requestAnimationFrame(this.animate);
  };

  public dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    window.removeEventListener("resize", this.handleResize);
    this.glCanvas.removeEventListener("pointerdown", this.handlePointerDown);
    this.glCanvas.removeEventListener("pointermove", this.handlePointerMove);
    this.glCanvas.removeEventListener("pointerup", this.handlePointerUp);
    this.controls.dispose();
    this.renderer.dispose();
  }
}
