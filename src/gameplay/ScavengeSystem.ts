import * as THREE from 'three';
import {
  createWorldPickups,
  type PickupPlacement,
} from './SurvivalTypes';

const INTERACT_DISTANCE = 2.4;
const HIGHLIGHT_DISTANCE = 7.5;
const CULL_DISTANCE_SQ = 48 * 48;
const ANIMATE_DISTANCE_SQ = 16 * 16;
const COLOR_HIGHLIGHT_SUPPLY = 0x7ef2d4;
const COLOR_HIGHLIGHT_LORE = 0xffcf6e;

interface PickupEntry {
  placement: PickupPlacement;
  group: THREE.Group;
  visualGroup: THREE.Group;
  baseY: number;
  baseYaw: number;
  phaseOffset: number;
  collected: boolean;
  culledOut: boolean;
}

export class ScavengeSystem {
  public readonly root = new THREE.Group();

  private readonly entries: PickupEntry[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  private readonly highlightRing: THREE.Mesh;
  private readonly highlightRingMat: THREE.MeshBasicMaterial;

  constructor() {
    this.root.name = 'TengahScavengePickups';

    const ringGeo = this.trackGeo(new THREE.RingGeometry(0.24, 0.32, 24));
    this.highlightRingMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: COLOR_HIGHLIGHT_SUPPLY,
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }),
    );

    this.highlightRing = new THREE.Mesh(ringGeo, this.highlightRingMat);
    this.highlightRing.name = 'NearbyPickupHighlightRing';
    this.highlightRing.visible = false;
    this.highlightRing.renderOrder = 12;
    this.highlightRing.frustumCulled = false;
    this.root.add(this.highlightRing);

    this.buildAllPickups();
  }

  public init(scene: THREE.Scene, collectedIds: ReadonlySet<string>): void {
    scene.add(this.root);
    this.syncCollectedIds(collectedIds);
  }

  public syncCollectedIds(collectedIds: ReadonlySet<string>): void {
    for (let i = 0; i < this.entries.length; i += 1) {
      const entry = this.entries[i];
      const isCollected = collectedIds.has(entry.placement.id);
      entry.collected = isCollected;
      entry.group.visible = !isCollected && !entry.culledOut;
    }
  }

  public markCollected(pickupId: string): void {
    for (let i = 0; i < this.entries.length; i += 1) {
      const entry = this.entries[i];
      if (entry.placement.id === pickupId) {
        entry.collected = true;
        entry.group.visible = false;
        break;
      }
    }
  }

  public update(elapsedSeconds: number, playerPos: THREE.Vector3): PickupPlacement | null {
    const px = playerPos.x;
    const py = playerPos.y;
    const pz = playerPos.z;
    const chestY = py + 0.9;

    let nearestInteract: PickupEntry | null = null;
    let nearestInteractDistSq = INTERACT_DISTANCE * INTERACT_DISTANCE;

    let nearestHighlight: PickupEntry | null = null;
    let nearestHighlightDist = HIGHLIGHT_DISTANCE;

    for (let i = 0; i < this.entries.length; i += 1) {
      const entry = this.entries[i];
      if (entry.collected) {
        continue;
      }

      const dx = entry.placement.x - px;
      const dz = entry.placement.z - pz;
      const horizDistSq = dx * dx + dz * dz;

      const shouldCull = horizDistSq > CULL_DISTANCE_SQ;
      if (shouldCull !== entry.culledOut) {
        entry.culledOut = shouldCull;
        entry.group.visible = !shouldCull;
      }
      if (shouldCull) {
        continue;
      }

      if (!entry.placement.upright && horizDistSq <= ANIMATE_DISTANCE_SQ) {
        const bob = Math.sin(elapsedSeconds * 2.4 + entry.phaseOffset) * 0.02;
        entry.visualGroup.position.y = Math.max(0, bob + 0.015);
        entry.visualGroup.rotation.y =
          entry.baseYaw + Math.sin(elapsedSeconds * 0.9 + entry.phaseOffset) * 0.14;
      }

      const dy = Math.abs(entry.baseY - chestY);
      if (dy > 2.2) {
        continue;
      }

      const horizDist = Math.sqrt(horizDistSq);
      if (horizDist < nearestHighlightDist) {
        nearestHighlightDist = horizDist;
        nearestHighlight = entry;
      }

      if (horizDistSq <= nearestInteractDistSq) {
        nearestInteractDistSq = horizDistSq;
        nearestInteract = entry;
      }
    }

    if (nearestHighlight) {
      this.highlightRing.visible = true;
      const prox = 1 - THREE.MathUtils.smoothstep(nearestHighlightDist, 1.8, HIGHLIGHT_DISTANCE);
      const pulse = 0.78 + 0.22 * Math.sin(elapsedSeconds * 4.2);
      this.highlightRingMat.opacity = THREE.MathUtils.clamp(prox * 0.85 * pulse, 0.04, 0.88);
      this.highlightRingMat.color.setHex(
        nearestHighlight.placement.kind === 'lore'
          ? COLOR_HIGHLIGHT_LORE
          : COLOR_HIGHLIGHT_SUPPLY,
      );

      if (nearestHighlight.placement.upright) {
        const yaw = nearestHighlight.placement.yaw ?? 0;
        this.highlightRing.position.set(
          nearestHighlight.placement.x + Math.sin(yaw) * 0.04,
          nearestHighlight.placement.y,
          nearestHighlight.placement.z + Math.cos(yaw) * 0.04,
        );
        this.highlightRing.rotation.set(0, yaw, 0);
      } else {
        this.highlightRing.position.set(
          nearestHighlight.placement.x,
          nearestHighlight.placement.y + 0.025,
          nearestHighlight.placement.z,
        );
        this.highlightRing.rotation.set(-Math.PI / 2, 0, 0);
      }
      const ringScale = 0.95 + 0.1 * Math.sin(elapsedSeconds * 3.4);
      this.highlightRing.scale.setScalar(ringScale);
    } else {
      this.highlightRing.visible = false;
    }

    return nearestInteract ? nearestInteract.placement : null;
  }

  public dispose(): void {
    this.root.removeFromParent();
    for (let i = 0; i < this.geometries.length; i += 1) {
      this.geometries[i].dispose();
    }
    for (let i = 0; i < this.materials.length; i += 1) {
      this.materials[i].dispose();
    }
    this.geometries.length = 0;
    this.materials.length = 0;
    this.entries.length = 0;
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.geometries.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.materials.push(mat);
    return mat;
  }

  private buildAllPickups(): void {
    // Shared materials (zero real-time lights, subtle emissive tint for dusk/night legibility)
    const waterBodyMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x5cc7de,
        emissive: 0x1d687d,
        emissiveIntensity: 0.45,
        roughness: 0.2,
        metalness: 0.1,
        transparent: true,
        opacity: 0.88,
      }),
    );
    const waterCapMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1c79a6,
        emissive: 0x0f3b52,
        emissiveIntensity: 0.28,
        roughness: 0.45,
      }),
    );

    const tinMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xb9c2c7,
        roughness: 0.36,
        metalness: 0.65,
      }),
    );
    const rationLabelMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2f7553,
        emissive: 0x1a472f,
        emissiveIntensity: 0.36,
        roughness: 0.65,
      }),
    );
    const kayaGoldMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe3b154,
        emissive: 0x6b4b12,
        emissiveIntensity: 0.32,
        roughness: 0.55,
      }),
    );

    const batteryDarkMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x232930,
        roughness: 0.46,
        metalness: 0.55,
      }),
    );
    const batteryCopperMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc97b36,
        emissive: 0x693910,
        emissiveIntensity: 0.35,
        roughness: 0.35,
        metalness: 0.68,
      }),
    );
    const batteryChargeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffd56e,
        emissive: 0xffb236,
        emissiveIntensity: 0.9,
        roughness: 0.3,
      }),
    );

    const medkitWhiteMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf4f1ea,
        emissive: 0x3b352c,
        emissiveIntensity: 0.25,
        roughness: 0.48,
      }),
    );
    const medkitCrossMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd1382e,
        emissive: 0x7a1711,
        emissiveIntensity: 0.52,
        roughness: 0.45,
      }),
    );

    const boardWoodMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x785538,
        roughness: 0.85,
      }),
    );
    const paperMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf6ebd4,
        emissive: 0xffe4a8,
        emissiveIntensity: 0.38,
        roughness: 0.82,
      }),
    );
    const inkLineMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b424c,
        roughness: 0.85,
      }),
    );

    // Shared geometries
    const bottleGeo = this.trackGeo(new THREE.CylinderGeometry(0.068, 0.072, 0.23, 10));
    const bottleShoulderGeo = this.trackGeo(new THREE.CylinderGeometry(0.028, 0.068, 0.055, 10));
    const bottleCapGeo = this.trackGeo(new THREE.CylinderGeometry(0.03, 0.03, 0.035, 8));
    const bottleBandGeo = this.trackGeo(new THREE.CylinderGeometry(0.073, 0.073, 0.075, 10));

    const tinGeo = this.trackGeo(new THREE.CylinderGeometry(0.088, 0.088, 0.16, 12));
    const tinLabelGeo = this.trackGeo(new THREE.CylinderGeometry(0.09, 0.09, 0.115, 12));
    const tinRimGeo = this.trackGeo(new THREE.TorusGeometry(0.088, 0.009, 6, 12));
    tinRimGeo.rotateX(Math.PI / 2);

    const batBodyGeo = this.trackGeo(new THREE.CylinderGeometry(0.058, 0.058, 0.18, 10));
    const batTopGeo = this.trackGeo(new THREE.CylinderGeometry(0.059, 0.059, 0.055, 10));
    const batStripGeo = this.trackGeo(new THREE.CylinderGeometry(0.061, 0.061, 0.032, 10));
    const batTipGeo = this.trackGeo(new THREE.CylinderGeometry(0.022, 0.022, 0.024, 8));

    const kitCaseGeo = this.trackGeo(new THREE.BoxGeometry(0.28, 0.11, 0.21));
    const kitHandleGeo = this.trackGeo(new THREE.BoxGeometry(0.11, 0.028, 0.03));
    const kitCrossHGeo = this.trackGeo(new THREE.BoxGeometry(0.11, 0.015, 0.034));
    const kitCrossVGeo = this.trackGeo(new THREE.BoxGeometry(0.034, 0.015, 0.11));

    const boardGeo = this.trackGeo(new THREE.BoxGeometry(0.26, 0.022, 0.34));
    const paperGeo = this.trackGeo(new THREE.BoxGeometry(0.22, 0.014, 0.29));
    const clipGeo = this.trackGeo(new THREE.BoxGeometry(0.09, 0.026, 0.038));
    const lineGeo = this.trackGeo(new THREE.BoxGeometry(0.15, 0.006, 0.016));

    const placements = createWorldPickups();

    for (let i = 0; i < placements.length; i += 1) {
      const p = placements[i];
      const outer = new THREE.Group();
      outer.name = `Pickup_${p.id}`;
      outer.position.set(p.x, p.y, p.z);

      const visual = new THREE.Group();
      const baseYaw = p.yaw ?? 0;
      visual.rotation.y = baseYaw;

      if (p.kind === 'water') {
        const body = new THREE.Mesh(bottleGeo, waterBodyMat);
        body.position.y = 0.115;
        const shoulder = new THREE.Mesh(bottleShoulderGeo, waterBodyMat);
        shoulder.position.y = 0.255;
        const cap = new THREE.Mesh(bottleCapGeo, waterCapMat);
        cap.position.y = 0.295;
        const band = new THREE.Mesh(bottleBandGeo, waterCapMat);
        band.position.y = 0.125;
        visual.add(body, shoulder, cap, band);
      } else if (p.kind === 'ration') {
        const tin = new THREE.Mesh(tinGeo, tinMat);
        tin.position.y = 0.08;
        const label = new THREE.Mesh(tinLabelGeo, rationLabelMat);
        label.position.y = 0.08;
        const topRim = new THREE.Mesh(tinRimGeo, kayaGoldMat);
        topRim.position.y = 0.16;
        const botRim = new THREE.Mesh(tinRimGeo, tinMat);
        botRim.position.y = 0.008;
        visual.add(tin, label, topRim, botRim);
      } else if (p.kind === 'battery') {
        const body = new THREE.Mesh(batBodyGeo, batteryDarkMat);
        body.position.y = 0.09;
        const top = new THREE.Mesh(batTopGeo, batteryCopperMat);
        top.position.y = 0.155;
        const strip = new THREE.Mesh(batStripGeo, batteryChargeMat);
        strip.position.y = 0.095;
        const tip = new THREE.Mesh(batTipGeo, tinMat);
        tip.position.y = 0.192;
        visual.add(body, top, strip, tip);
      } else if (p.kind === 'medkit') {
        const box = new THREE.Mesh(kitCaseGeo, medkitWhiteMat);
        box.position.y = 0.055;
        const handle = new THREE.Mesh(kitHandleGeo, medkitCrossMat);
        handle.position.set(0, 0.06, 0.115);
        const crossH = new THREE.Mesh(kitCrossHGeo, medkitCrossMat);
        crossH.position.y = 0.115;
        const crossV = new THREE.Mesh(kitCrossVGeo, medkitCrossMat);
        crossV.position.y = 0.115;
        visual.add(box, handle, crossH, crossV);
      } else {
        const noteGroup = new THREE.Group();
        const board = new THREE.Mesh(boardGeo, boardWoodMat);
        board.position.y = 0.011;
        const paper = new THREE.Mesh(paperGeo, paperMat);
        paper.position.y = 0.023;
        const clip = new THREE.Mesh(clipGeo, kayaGoldMat);
        clip.position.set(0, 0.032, -0.14);

        const line1 = new THREE.Mesh(lineGeo, inkLineMat);
        line1.position.set(0, 0.032, -0.05);
        const line2 = new THREE.Mesh(lineGeo, inkLineMat);
        line2.position.set(0, 0.032, 0.01);
        const line3 = new THREE.Mesh(lineGeo, inkLineMat);
        line3.position.set(-0.02, 0.032, 0.07);
        line3.scale.x = 0.72;

        noteGroup.add(board, paper, clip, line1, line2, line3);
        if (p.upright) {
          noteGroup.rotation.x = Math.PI / 2;
        }
        visual.add(noteGroup);
      }

      outer.add(visual);
      this.root.add(outer);

      this.entries.push({
        placement: p,
        group: outer,
        visualGroup: visual,
        baseY: p.y,
        baseYaw,
        phaseOffset: i * 0.71,
        collected: false,
        culledOut: false,
      });
    }
  }
}
