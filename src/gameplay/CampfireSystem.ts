import * as THREE from 'three';
import type { CollisionWorld } from '../world/CollisionWorld';
import { mergeAndDisposeParts, pushTransformedPart } from '../world/GeometryUtils';
import type { ProceduralTextureLibrary } from '../world/ProceduralTextures';
import {
  BRIDGE_BOUNDS,
  getTerrainHeight,
  isInStreamChannel,
  isOnPier,
} from '../world/Terrain';
import { TOWN_EXCLUSION_BOXES } from '../world/TownProps';
import { MAX_PLACED_CAMPFIRES, type SavedCampfireCoords } from './SaveSystem';
import {
  CRAFTING_MATERIAL_META,
  type CraftingMaterialType,
} from './SurvivalTypes';

export const SHIPWRECK_FIREPIT_POS = {
  x: -109.5,
  z: 85.8,
} as const;

export const WATCHTOWER_COT_POS = {
  x: -4.55,
  z: -145.55,
} as const;

export type CampfireInteractAction =
  | 'gather_material'
  | 'light_firepit'
  | 'inspect_unlit_firepit'
  | 'open_campfire'
  | 'open_cot';

export interface CampfireInteractCandidate {
  id: string;
  action: CampfireInteractAction;
  promptText: string;
  isCampfire: boolean;
  materialId?: string;
  materialKind?: CraftingMaterialType;
  distSq: number;
}

export interface CampfirePlacementCheck {
  canPlace: boolean;
  reason: string;
  x: number;
  z: number;
  placedCount: number;
  maxPlaced: number;
}

interface MaterialPlacement {
  id: string;
  kind: CraftingMaterialType;
  x: number;
  z: number;
  yaw: number;
}

interface MaterialEntry {
  spec: MaterialPlacement;
  y: number;
  group: THREE.Group;
  visualGroup: THREE.Group;
  gathered: boolean;
  culledOut: boolean;
  phaseOffset: number;
}

interface CampfireVisualSlot {
  isShipwreckPit: boolean;
  visible: boolean;
  active: boolean;
  x: number;
  y: number;
  z: number;
  phaseOffset: number;
  root: THREE.Group;
  coalMesh: THREE.Mesh;
  coalMat: THREE.MeshBasicMaterial;
  flameGroup: THREE.Group;
  outerFlame: THREE.Mesh;
  midFlame: THREE.Mesh;
  innerFlame: THREE.Mesh;
  outerFlameMat: THREE.MeshBasicMaterial;
  midFlameMat: THREE.MeshBasicMaterial;
  innerFlameMat: THREE.MeshBasicMaterial;
  glowDecal: THREE.Mesh;
  glowMat: THREE.MeshBasicMaterial;
  emberPoints: THREE.Points;
  emberMat: THREE.PointsMaterial;
  emberPosAttr: THREE.BufferAttribute;
  emberPositions: Float32Array;
  emberSeeds: Float32Array;
}

const TOTAL_CAMPFIRE_SLOTS = 1 + MAX_PLACED_CAMPFIRES; // Slot 0 = Shipwreck Firepit, Slots 1..3 = Craftable
const EMBER_COUNT_PER_FIRE = 18;
const MATERIAL_INTERACT_DIST_SQ = 2.45 * 2.45;
const MATERIAL_HIGHLIGHT_DIST_SQ = 7.5 * 7.5;
const MATERIAL_CULL_DIST_SQ = 52 * 52;
const MATERIAL_ANIMATE_DIST_SQ = 18 * 18;
const FIRE_INTERACT_DIST_SQ = 2.65 * 2.65;
const COT_INTERACT_DIST_SQ = 2.55 * 2.55;
const FIRE_ANIMATE_DIST_SQ = 54 * 54;
const FIRE_MIN_SPACING = 3.5;

const MATERIAL_PLACEMENTS: readonly MaterialPlacement[] = [
  // 1–6. Coastal Beaches (Harbor West/East, South-West Headland, Estuary Shore)
  { id: 'dw_beach_harbor_w', kind: 'driftwood', x: -18.0, z: 95.5, yaw: 0.42 },
  { id: 'fl_beach_harbor_w', kind: 'flint', x: -34.0, z: 115.0, yaw: 1.1 },
  { id: 'dw_beach_harbor_e', kind: 'driftwood', x: 22.0, z: 110.0, yaw: -0.55 },
  { id: 'fl_beach_harbor_e', kind: 'flint', x: 44.0, z: 120.0, yaw: 0.72 },
  { id: 'dw_beach_sw', kind: 'driftwood', x: -76.0, z: 142.0, yaw: 1.85 },
  { id: 'dw_beach_estuary', kind: 'driftwood', x: 138.0, z: 96.0, yaw: -1.1 },

  // 7–10. Shipwreck Cove Beaches & Sandbars
  { id: 'dw_cove_1', kind: 'driftwood', x: -122.0, z: 94.0, yaw: 0.9 },
  { id: 'dw_cove_2', kind: 'driftwood', x: -107.2, z: 93.4, yaw: -0.68 },
  { id: 'fl_cove_1', kind: 'flint', x: -104.5, z: 83.2, yaw: 0.32 },
  { id: 'fl_cove_2', kind: 'flint', x: -132.0, z: 88.5, yaw: 2.15 },

  // 11–16. Rainforest Valley Stream Banks
  { id: 'dw_valley_nw', kind: 'driftwood', x: 105.0, z: -24.0, yaw: 0.25 },
  { id: 'fl_valley_ne', kind: 'flint', x: 119.5, z: -22.0, yaw: -0.85 },
  { id: 'dw_valley_sw', kind: 'driftwood', x: 106.0, z: 11.5, yaw: 1.4 },
  { id: 'fl_valley_se', kind: 'flint', x: 120.2, z: 14.0, yaw: 0.65 },
  { id: 'dw_valley_mid', kind: 'driftwood', x: 116.0, z: 44.0, yaw: -0.35 },
  { id: 'fl_valley_upper', kind: 'flint', x: 114.5, z: -56.0, yaw: 1.95 },
];

function createEmberTexture(): THREE.CanvasTexture {
  const size = 32;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const c = size * 0.5;
    const grad = ctx.createRadialGradient(c, c, 0, c, c, c);
    grad.addColorStop(0.0, 'rgba(255, 248, 210, 1.0)');
    grad.addColorStop(0.35, 'rgba(255, 165, 58, 0.85)');
    grad.addColorStop(1.0, 'rgba(255, 92, 24, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function isInsideTownExclusion(x: number, z: number, margin = 0.8): boolean {
  for (let i = 0; i < TOWN_EXCLUSION_BOXES.length; i += 1) {
    const b = TOWN_EXCLUSION_BOXES[i];
    if (
      x >= b.minX - margin &&
      x <= b.maxX + margin &&
      z >= b.minZ - margin &&
      z <= b.maxZ + margin
    ) {
      return true;
    }
  }
  return false;
}

export class CampfireSystem {
  public readonly root = new THREE.Group();

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly texturesToDispose: THREE.Texture[] = [];

  private readonly materialEntries: MaterialEntry[] = [];
  private readonly campfireSlots: CampfireVisualSlot[] = [];

  private highlightRing: THREE.Mesh | null = null;
  private highlightRingMat: THREE.MeshBasicMaterial | null = null;
  private cotPosY = 26.2;

  private initialized = false;
  private emberTexture: THREE.CanvasTexture | null = null;

  // Shared pre-allocated geometry templates for campfires
  private stoneRingGeo: THREE.BufferGeometry | null = null;
  private logsGeo: THREE.BufferGeometry | null = null;
  private coalGeo: THREE.BufferGeometry | null = null;
  private outerFlameGeo: THREE.BufferGeometry | null = null;
  private midFlameGeo: THREE.BufferGeometry | null = null;
  private innerFlameGeo: THREE.BufferGeometry | null = null;
  private glowDecalGeo: THREE.BufferGeometry | null = null;

  private stoneRingMat: THREE.MeshStandardMaterial | null = null;
  private logsMat: THREE.MeshStandardMaterial | null = null;

  private readonly interactCandidateScratch: CampfireInteractCandidate = {
    id: '',
    action: 'gather_material',
    promptText: '',
    isCampfire: false,
    distSq: Infinity,
  };

  private readonly placementScratch: CampfirePlacementCheck = {
    canPlace: false,
    reason: '',
    x: 0,
    z: 0,
    placedCount: 0,
    maxPlaced: MAX_PLACED_CAMPFIRES,
  };

  constructor() {
    this.root.name = 'TengahCampfireSystem';
  }

  public init(
    scene: THREE.Scene,
    collisionWorld: CollisionWorld,
    textures: ProceduralTextureLibrary,
    gatheredIds: ReadonlySet<string>,
    placedCampfires: readonly SavedCampfireCoords[],
    shipwreckPitLit: boolean,
  ): void {
    if (!this.initialized) {
      this.initialized = true;
      this.buildResources(textures);
      this.buildMaterialPickups();
      this.buildCampfireSlots(textures);
      this.buildShipwreckFirepitCollider(collisionWorld);
      this.buildWatchtowerCot(collisionWorld, textures);
    }

    if (this.root.parent !== scene) {
      scene.add(this.root);
    }

    this.syncFromState(gatheredIds, placedCampfires, shipwreckPitLit);
  }

  public syncFromState(
    gatheredIds: ReadonlySet<string>,
    placedCampfires: readonly SavedCampfireCoords[],
    shipwreckPitLit: boolean,
  ): void {
    for (let i = 0; i < this.materialEntries.length; i += 1) {
      const entry = this.materialEntries[i];
      entry.gathered = gatheredIds.has(entry.spec.id);
      entry.group.visible = !entry.gathered && !entry.culledOut;
    }

    if (this.campfireSlots.length > 0) {
      const pitSlot = this.campfireSlots[0];
      pitSlot.x = SHIPWRECK_FIREPIT_POS.x;
      pitSlot.z = SHIPWRECK_FIREPIT_POS.z;
      pitSlot.y = getTerrainHeight(pitSlot.x, pitSlot.z);
      pitSlot.root.position.set(pitSlot.x, pitSlot.y, pitSlot.z);
      pitSlot.visible = true;
      pitSlot.root.visible = true;
      this.setSlotFireActive(pitSlot, shipwreckPitLit);
    }

    for (let i = 1; i < this.campfireSlots.length; i += 1) {
      const slot = this.campfireSlots[i];
      const saved = placedCampfires[i - 1];
      if (saved) {
        slot.x = saved.x;
        slot.z = saved.z;
        slot.y = getTerrainHeight(saved.x, saved.z);
        slot.root.position.set(slot.x, slot.y, slot.z);
        slot.visible = true;
        slot.root.visible = true;
        this.setSlotFireActive(slot, true);
      } else {
        slot.visible = false;
        slot.root.visible = false;
        this.setSlotFireActive(slot, false);
      }
    }
  }

  public markMaterialGathered(id: string): void {
    for (let i = 0; i < this.materialEntries.length; i += 1) {
      const entry = this.materialEntries[i];
      if (entry.spec.id === id) {
        entry.gathered = true;
        entry.group.visible = false;
        break;
      }
    }
  }

  public setShipwreckPitLit(lit: boolean): void {
    if (this.campfireSlots.length > 0) {
      this.setSlotFireActive(this.campfireSlots[0], lit);
    }
  }

  public evaluateCampfirePlacement(
    playerPos: THREE.Vector3,
    playerYaw: number,
    isSwimming: boolean,
    isPilotingBoat: boolean,
    isSheltered: boolean,
    isPointShelteredFn: (x: number, y: number, z: number) => boolean,
    placedCount: number,
    driftwoodCount: number,
    flintCount: number,
  ): CampfirePlacementCheck {
    const out = this.placementScratch;
    const tx = playerPos.x + Math.sin(playerYaw) * 1.85;
    const tz = playerPos.z + Math.cos(playerYaw) * 1.85;
    const ty = getTerrainHeight(tx, tz);
    const playerGroundY = getTerrainHeight(playerPos.x, playerPos.z);

    out.x = tx;
    out.z = tz;
    out.placedCount = placedCount;
    out.maxPlaced = MAX_PLACED_CAMPFIRES;
    out.canPlace = false;

    if (placedCount >= MAX_PLACED_CAMPFIRES) {
      out.reason = `Maximum ${MAX_PLACED_CAMPFIRES} placed campfires reached.`;
      return out;
    }

    if (driftwoodCount < 2 || flintCount < 1) {
      out.reason = 'Requires 2 Driftwood + 1 Flint Stone.';
      return out;
    }

    if (isPilotingBoat) {
      out.reason = 'Disembark onto dry land to build a campfire.';
      return out;
    }

    if (isSwimming || playerGroundY < 0.15) {
      out.reason = 'Move onto dry beach or land first.';
      return out;
    }

    if (
      isSheltered ||
      isPointShelteredFn(tx, ty + 1.0, tz) ||
      isInsideTownExclusion(tx, tz)
    ) {
      out.reason = 'Step outdoors away from buildings & roofs.';
      return out;
    }

    if (
      isOnPier(playerPos.x, playerPos.z) ||
      isOnPier(tx, tz) ||
      (tx >= BRIDGE_BOUNDS.minX - 0.8 &&
        tx <= BRIDGE_BOUNDS.maxX + 0.8 &&
        Math.abs(tz - BRIDGE_BOUNDS.centerZ) <= BRIDGE_BOUNDS.halfWidthZ + 0.8)
    ) {
      out.reason = 'Cannot build fires on wooden piers or bridges.';
      return out;
    }

    if (ty < 0.28 || isInStreamChannel(tx, tz, 4.4)) {
      out.reason = 'Spot ahead is too wet — aim toward dry ground.';
      return out;
    }

    const slopeDelta = Math.max(
      Math.abs(getTerrainHeight(tx + 0.7, tz) - ty),
      Math.abs(getTerrainHeight(tx - 0.7, tz) - ty),
      Math.abs(getTerrainHeight(tx, tz + 0.7) - ty),
      Math.abs(getTerrainHeight(tx, tz - 0.7) - ty),
    );
    if (slopeDelta > 0.65) {
      out.reason = 'Ground ahead is too steep — find flatter soil or sand.';
      return out;
    }

    for (let i = 0; i < this.campfireSlots.length; i += 1) {
      const slot = this.campfireSlots[i];
      if (!slot.visible) {
        continue;
      }
      if (Math.hypot(tx - slot.x, tz - slot.z) < FIRE_MIN_SPACING) {
        out.reason = 'Too close to an existing campfire.';
        return out;
      }
    }

    out.canPlace = true;
    out.reason = 'Clear dry spot ready — ignites directly ahead.';
    return out;
  }

  public updateVisualsOnly(
    deltaSeconds: number,
    elapsedSeconds: number,
    focusPos: THREE.Vector3,
    nightFactor: number,
  ): void {
    this.updateFireSlots(deltaSeconds, elapsedSeconds, focusPos, nightFactor);
  }

  public update(
    deltaSeconds: number,
    elapsedSeconds: number,
    playerPos: THREE.Vector3,
    nightFactor: number,
    driftwoodCount: number,
    flintCount: number,
  ): CampfireInteractCandidate | null {
    this.updateFireSlots(deltaSeconds, elapsedSeconds, playerPos, nightFactor);

    const px = playerPos.x;
    const py = playerPos.y;
    const pz = playerPos.z;
    const chestY = py + 0.9;

    // 1. Update craft material pickups + find closest highlight/interactable
    let nearestMaterial: MaterialEntry | null = null;
    let nearestMaterialDistSq = MATERIAL_INTERACT_DIST_SQ;
    let nearestHighlight: MaterialEntry | null = null;
    let nearestHighlightDistSq = MATERIAL_HIGHLIGHT_DIST_SQ;

    for (let i = 0; i < this.materialEntries.length; i += 1) {
      const entry = this.materialEntries[i];
      if (entry.gathered) {
        continue;
      }

      const dx = entry.spec.x - px;
      const dz = entry.spec.z - pz;
      const distXZSq = dx * dx + dz * dz;
      const shouldCull = distXZSq > MATERIAL_CULL_DIST_SQ;

      if (shouldCull !== entry.culledOut) {
        entry.culledOut = shouldCull;
        entry.group.visible = !shouldCull;
      }
      if (shouldCull) {
        continue;
      }

      if (distXZSq <= MATERIAL_ANIMATE_DIST_SQ) {
        const bob = Math.sin(elapsedSeconds * 2.1 + entry.phaseOffset) * 0.025;
        entry.visualGroup.position.y = bob;
      }

      const dy = entry.y + 0.25 - chestY;
      const distSq = distXZSq + dy * dy;

      if (distSq < nearestHighlightDistSq) {
        nearestHighlightDistSq = distSq;
        nearestHighlight = entry;
      }
      if (distSq < nearestMaterialDistSq) {
        nearestMaterialDistSq = distSq;
        nearestMaterial = entry;
      }
    }

    if (this.highlightRing && this.highlightRingMat) {
      if (nearestHighlight) {
        this.highlightRing.visible = true;
        this.highlightRing.position.set(
          nearestHighlight.spec.x,
          nearestHighlight.y + 0.05,
          nearestHighlight.spec.z,
        );
        this.highlightRing.rotation.x = -Math.PI / 2;
        const pulse = 0.86 + 0.14 * Math.sin(elapsedSeconds * 3.6);
        const s = 1.0 + 0.08 * Math.sin(elapsedSeconds * 3.6);
        this.highlightRing.scale.set(s, s, 1);
        this.highlightRingMat.opacity = 0.56 * pulse;
      } else {
        this.highlightRing.visible = false;
      }
    }

    // 2. Check active / unlit campfires & Watchtower Sleeping Cot
    let bestSpecial: CampfireInteractCandidate | null = null;
    let bestSpecialDistSq = Infinity;

    for (let i = 0; i < this.campfireSlots.length; i += 1) {
      const slot = this.campfireSlots[i];
      if (!slot.visible) {
        continue;
      }
      const dx = slot.x - px;
      const dz = slot.z - pz;
      const dy = slot.y + 0.5 - chestY;
      const distSq = dx * dx + dy * dy + dz * dz;
      if (distSq > FIRE_INTERACT_DIST_SQ || distSq >= bestSpecialDistSq) {
        continue;
      }

      bestSpecialDistSq = distSq;
      const cand = this.interactCandidateScratch;
      cand.distSq = distSq;
      cand.isCampfire = true;
      cand.materialId = undefined;
      cand.materialKind = undefined;

      if (slot.isShipwreckPit && !slot.active) {
        if (driftwoodCount >= 1 && flintCount >= 1) {
          cand.id = 'shipwreck_firepit_light';
          cand.action = 'light_firepit';
          cand.promptText = 'Light Firepit (1🪵 + 1🪨)';
        } else {
          cand.id = 'shipwreck_firepit_locked';
          cand.action = 'inspect_unlit_firepit';
          cand.promptText = 'Need 1🪵 + 1🪨 to Light';
        }
      } else {
        cand.id = slot.isShipwreckPit ? 'campfire_shipwreck' : `campfire_slot_${i}`;
        cand.action = 'open_campfire';
        cand.promptText = '🔥 Campfire & Rest';
      }
      bestSpecial = cand;
    }

    // Check Watchtower Cot
    {
      const dx = WATCHTOWER_COT_POS.x - px;
      const dz = WATCHTOWER_COT_POS.z - pz;
      const dy = this.cotPosY + 0.45 - chestY;
      const distSq = dx * dx + dy * dy + dz * dz;
      if (distSq <= COT_INTERACT_DIST_SQ && distSq < bestSpecialDistSq) {
        bestSpecialDistSq = distSq;
        const cand = this.interactCandidateScratch;
        cand.id = 'watchtower_cot';
        cand.action = 'open_cot';
        cand.promptText = '🛏️ Watchtower Cot';
        cand.isCampfire = true;
        cand.materialId = undefined;
        cand.materialKind = undefined;
        cand.distSq = distSq;
        bestSpecial = cand;
      }
    }

    // Pick closest between material pickup and campfire/cot interactable
    if (nearestMaterial && (!bestSpecial || nearestMaterialDistSq <= bestSpecialDistSq)) {
      const meta = CRAFTING_MATERIAL_META[nearestMaterial.spec.kind];
      const cand = this.interactCandidateScratch;
      cand.id = `mat_${nearestMaterial.spec.id}`;
      cand.action = 'gather_material';
      cand.promptText = `${meta.icon} ${meta.name}`;
      cand.isCampfire = false;
      cand.materialId = nearestMaterial.spec.id;
      cand.materialKind = nearestMaterial.spec.kind;
      cand.distSq = nearestMaterialDistSq;
      return cand;
    }

    return bestSpecial;
  }

  public fillActiveCampfireCoords(out: SavedCampfireCoords[]): readonly SavedCampfireCoords[] {
    let writeIdx = 0;
    for (let i = 0; i < this.campfireSlots.length; i += 1) {
      const slot = this.campfireSlots[i];
      if (!slot.visible || !slot.active) {
        continue;
      }
      if (writeIdx < out.length) {
        out[writeIdx].x = slot.x;
        out[writeIdx].z = slot.z;
      } else {
        out.push({ x: slot.x, z: slot.z });
      }
      writeIdx += 1;
    }
    out.length = writeIdx;
    return out;
  }

  public getNearestActiveCampfireDistance(pos: THREE.Vector3): number {
    let minSq = Infinity;
    for (let i = 0; i < this.campfireSlots.length; i += 1) {
      const slot = this.campfireSlots[i];
      if (!slot.visible || !slot.active) {
        continue;
      }
      const dx = slot.x - pos.x;
      const dy = slot.y - pos.y;
      const dz = slot.z - pos.z;
      const dSq = dx * dx + dy * dy + dz * dz;
      if (dSq < minSq) {
        minSq = dSq;
      }
    }
    return minSq === Infinity ? Infinity : Math.sqrt(minSq);
  }

  public dispose(): void {
    this.root.removeFromParent();
    for (let i = 0; i < this.geometries.length; i += 1) {
      this.geometries[i].dispose();
    }
    for (let i = 0; i < this.materials.length; i += 1) {
      this.materials[i].dispose();
    }
    for (let i = 0; i < this.texturesToDispose.length; i += 1) {
      this.texturesToDispose[i].dispose();
    }

    this.geometries.length = 0;
    this.materials.length = 0;
    this.texturesToDispose.length = 0;
    this.materialEntries.length = 0;
    this.campfireSlots.length = 0;

    this.highlightRing = null;
    this.highlightRingMat = null;
    this.emberTexture = null;
    this.stoneRingGeo = null;
    this.logsGeo = null;
    this.coalGeo = null;
    this.outerFlameGeo = null;
    this.midFlameGeo = null;
    this.innerFlameGeo = null;
    this.glowDecalGeo = null;
    this.stoneRingMat = null;
    this.logsMat = null;
    this.initialized = false;
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.geometries.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.materials.push(mat);
    return mat;
  }

  private setSlotFireActive(slot: CampfireVisualSlot, active: boolean): void {
    slot.active = active;
    slot.coalMesh.visible = active;
    slot.flameGroup.visible = active;
    slot.glowDecal.visible = active;
    slot.emberPoints.visible = active;
  }

  private updateFireSlots(
    deltaSeconds: number,
    elapsedSeconds: number,
    focusPos: THREE.Vector3,
    nightFactor: number,
  ): void {
    const dt = Math.min(Math.max(deltaSeconds, 0), 0.1);
    const fx = focusPos.x;
    const fz = focusPos.z;

    for (let i = 0; i < this.campfireSlots.length; i += 1) {
      const slot = this.campfireSlots[i];
      if (!slot.visible || !slot.active) {
        continue;
      }

      const dx = slot.x - fx;
      const dz = slot.z - fz;
      const distSq = dx * dx + dz * dz;
      if (distSq > FIRE_ANIMATE_DIST_SQ) {
        slot.emberPoints.visible = false;
        continue;
      }
      slot.emberPoints.visible = true;

      const t = elapsedSeconds + slot.phaseOffset;
      const flickerA = 0.88 + 0.12 * Math.sin(t * 11.3) + 0.06 * Math.cos(t * 17.7);
      const flickerB = 0.90 + 0.10 * Math.sin(t * 13.9 + 1.1);
      const swayX = Math.sin(t * 5.2) * 0.08 + Math.cos(t * 8.4) * 0.04;
      const swayZ = Math.cos(t * 4.7 + 0.6) * 0.07;

      slot.outerFlame.scale.set(0.96 + 0.08 * flickerB, flickerA * 1.06, 0.96 + 0.08 * flickerA);
      slot.outerFlame.rotation.set(swayX, t * 0.55, swayZ);

      slot.midFlame.scale.set(0.95 + 0.07 * flickerA, flickerB * 1.05, 0.95 + 0.07 * flickerB);
      slot.midFlame.rotation.set(-swayZ * 0.8, -t * 0.72, swayX * 0.9);

      slot.innerFlame.scale.set(0.92 + 0.08 * flickerB, 0.94 + 0.14 * flickerA, 0.92 + 0.08 * flickerB);
      slot.innerFlame.rotation.set(swayX * 0.5, t * 0.9, -swayZ * 0.5);

      slot.outerFlameMat.opacity = THREE.MathUtils.clamp(0.56 + 0.14 * flickerA, 0.42, 0.78);
      slot.midFlameMat.opacity = THREE.MathUtils.clamp(0.72 + 0.16 * flickerB, 0.55, 0.92);
      slot.innerFlameMat.opacity = THREE.MathUtils.clamp(0.84 + 0.12 * flickerA, 0.7, 0.98);

      const glowNightBoost = THREE.MathUtils.lerp(0.28, 0.76, nightFactor);
      slot.glowMat.opacity = glowNightBoost * (0.88 + 0.12 * flickerA);
      const glowScale = 0.96 + 0.08 * flickerB;
      slot.glowDecal.scale.set(glowScale, glowScale, 1);

      const coalBright = 0.78 + 0.22 * flickerA;
      slot.coalMat.color.setRGB(1.0 * coalBright, 0.34 * coalBright, 0.08 * coalBright);

      // Update rising ember particles cleanly without allocations
      const pos = slot.emberPositions;
      const seeds = slot.emberSeeds;
      for (let e = 0; e < EMBER_COUNT_PER_FIRE; e += 1) {
        const idx3 = e * 3;
        const speed = 0.65 + seeds[e] * 0.65;
        let ey = pos[idx3 + 1] + speed * dt;
        const lifeT = ey / 1.55;
        let ex = pos[idx3] + Math.sin(t * 2.8 + seeds[e] * 14.0) * 0.16 * dt;
        let ez = pos[idx3 + 2] + Math.cos(t * 2.4 + seeds[e] * 11.0) * 0.16 * dt;

        if (ey > 1.55 || lifeT > 1.0) {
          const angle = seeds[e] * Math.PI * 2 + t * 1.7;
          const rad = 0.06 + (seeds[e] * 0.22);
          ex = Math.cos(angle) * rad;
          ey = 0.12 + ((e % 5) * 0.03);
          ez = Math.sin(angle) * rad;
        }
        pos[idx3] = ex;
        pos[idx3 + 1] = ey;
        pos[idx3 + 2] = ez;
      }
      slot.emberPosAttr.needsUpdate = true;
    }
  }

  private buildResources(textures: ProceduralTextureLibrary): void {
    const emberTex = createEmberTexture();
    this.emberTexture = emberTex;
    this.texturesToDispose.push(emberTex);

    const ringGeo = this.trackGeo(new THREE.RingGeometry(0.24, 0.34, 24));
    this.highlightRingMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffb85c,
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
    this.highlightRing.name = 'NearbyMaterialHighlightRing';
    this.highlightRing.visible = false;
    this.highlightRing.renderOrder = 12;
    this.highlightRing.frustumCulled = false;
    this.root.add(this.highlightRing);

    // Campfire shared stone ring geometry (9 coastal cobbles)
    const stoneParts: THREE.BufferGeometry[] = [];
    const baseStone = new THREE.DodecahedronGeometry(0.145, 0);
    const mat4 = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const euler = new THREE.Euler();
    const scl = new THREE.Vector3();

    const stoneColors = [0x6e6962, 0x7c756c, 0x5d5852, 0x847c72];
    for (let i = 0; i < 9; i += 1) {
      const a = (i / 9) * Math.PI * 2;
      const rad = 0.49 + ((i % 2) * 0.03 - 0.015);
      pos.set(Math.cos(a) * rad, 0.085, Math.sin(a) * rad);
      euler.set((i % 3) * 0.25, a + 0.4, ((i + 1) % 3) * 0.22);
      quat.setFromEuler(euler);
      scl.set(1.18, 0.78 + (i % 2) * 0.14, 0.96);
      mat4.compose(pos, quat, scl);
      pushTransformedPart(stoneParts, baseStone, mat4, stoneColors[i % stoneColors.length]);
    }
    baseStone.dispose();
    this.stoneRingGeo = this.trackGeo(mergeAndDisposeParts(stoneParts, { keepColor: true }));
    this.stoneRingMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.94,
        flatShading: true,
      }),
    );

    // Campfire shared crossed charred logs + ash base
    const logParts: THREE.BufferGeometry[] = [];
    const baseLog = new THREE.CylinderGeometry(0.056, 0.068, 0.84, 7);
    for (let i = 0; i < 5; i += 1) {
      const a = (i / 5) * Math.PI * 2 + 0.25;
      pos.set(Math.cos(a) * 0.11, 0.12 + (i % 2) * 0.03, Math.sin(a) * 0.11);
      euler.set(0.38, a, Math.PI * 0.34);
      quat.setFromEuler(euler);
      scl.set(1, 0.92 + (i % 3) * 0.08, 1);
      mat4.compose(pos, quat, scl);
      pushTransformedPart(logParts, baseLog, mat4, i % 2 === 0 ? 0x5c3c24 : 0x452d1c);
    }
    baseLog.dispose();

    const ashMound = new THREE.CylinderGeometry(0.28, 0.38, 0.07, 10);
    pos.set(0, 0.035, 0);
    quat.identity();
    scl.set(1, 1, 1);
    mat4.compose(pos, quat, scl);
    pushTransformedPart(logParts, ashMound, mat4, 0x3b3532);
    ashMound.dispose();

    this.logsGeo = this.trackGeo(mergeAndDisposeParts(logParts, { keepColor: true, keepUv: true }));
    this.logsMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        map: textures.pierTimber.map,
        roughness: 0.95,
        flatShading: true,
      }),
    );

    // Glowing coal bed disc
    this.coalGeo = this.trackGeo(new THREE.CircleGeometry(0.36, 12));
    this.coalGeo.rotateX(-Math.PI / 2);

    // 3 Layered 3D Flame Cones
    this.outerFlameGeo = this.trackGeo(new THREE.ConeGeometry(0.26, 0.72, 7, 1));
    this.outerFlameGeo.translate(0, 0.32, 0);

    this.midFlameGeo = this.trackGeo(new THREE.ConeGeometry(0.17, 0.56, 6, 1));
    this.midFlameGeo.translate(0, 0.25, 0);

    this.innerFlameGeo = this.trackGeo(new THREE.ConeGeometry(0.095, 0.38, 6, 1));
    this.innerFlameGeo.translate(0, 0.17, 0);

    // Ground glow decal (zero-light warm flickering bounce)
    this.glowDecalGeo = this.trackGeo(new THREE.PlaneGeometry(5.6, 5.6));
    this.glowDecalGeo.rotateX(-Math.PI / 2);
  }

  private buildMaterialPickups(): void {
    // 1. Driftwood Bundle Geometry (3 weathered driftwood branches tied together)
    const dwParts: THREE.BufferGeometry[] = [];
    const branchGeo = new THREE.CylinderGeometry(0.045, 0.056, 0.68, 6);
    const mat4 = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const euler = new THREE.Euler();
    const scl = new THREE.Vector3(1, 1, 1);

    const branchTransforms: ReadonlyArray<[number, number, number, number, number, number, number]> = [
      [0, 0.055, 0, 0.08, 0.12, Math.PI * 0.48, 0xb89c78],
      [0.02, 0.06, 0.09, -0.06, -0.22, Math.PI * 0.51, 0xa28662],
      [-0.01, 0.12, 0.03, 0.14, 0.28, Math.PI * 0.45, 0xc7ae8b],
    ];
    for (let i = 0; i < branchTransforms.length; i += 1) {
      const [px, py, pz, rx, ry, rz, col] = branchTransforms[i];
      pos.set(px, py, pz);
      euler.set(rx, ry, rz);
      quat.setFromEuler(euler);
      mat4.compose(pos, quat, scl);
      pushTransformedPart(dwParts, branchGeo, mat4, col);
    }
    branchGeo.dispose();

    const driftwoodGeo = this.trackGeo(mergeAndDisposeParts(dwParts, { keepColor: true }));
    const driftwoodMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.92,
        flatShading: true,
      }),
    );

    // 2. Flint Stone Cluster Geometry (2 sharp dark mineral nodules)
    const flParts: THREE.BufferGeometry[] = [];
    const flintChip = new THREE.DodecahedronGeometry(0.14, 0);
    pos.set(0, 0.08, 0);
    euler.set(0.3, 0.2, 0.15);
    quat.setFromEuler(euler);
    scl.set(1.25, 0.72, 0.95);
    mat4.compose(pos, quat, scl);
    pushTransformedPart(flParts, flintChip, mat4, 0x4b5563);

    pos.set(0.14, 0.055, 0.08);
    euler.set(-0.2, 1.1, 0.4);
    quat.setFromEuler(euler);
    scl.set(0.75, 0.58, 0.85);
    mat4.compose(pos, quat, scl);
    pushTransformedPart(flParts, flintChip, mat4, 0x6b7280);
    flintChip.dispose();

    const flintGeo = this.trackGeo(mergeAndDisposeParts(flParts, { keepColor: true }));
    const flintMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.56,
        metalness: 0.18,
        flatShading: true,
      }),
    );

    for (let i = 0; i < MATERIAL_PLACEMENTS.length; i += 1) {
      const spec = MATERIAL_PLACEMENTS[i];
      const y = getTerrainHeight(spec.x, spec.z);

      const group = new THREE.Group();
      group.name = `CraftingMat_${spec.id}`;
      group.position.set(spec.x, y, spec.z);
      group.rotation.y = spec.yaw;

      const visualGroup = new THREE.Group();
      const mesh = new THREE.Mesh(
        spec.kind === 'driftwood' ? driftwoodGeo : flintGeo,
        spec.kind === 'driftwood' ? driftwoodMat : flintMat,
      );
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      visualGroup.add(mesh);
      group.add(visualGroup);
      this.root.add(group);

      this.materialEntries.push({
        spec,
        y,
        group,
        visualGroup,
        gathered: false,
        culledOut: false,
        phaseOffset: i * 0.73,
      });
    }
  }

  private buildCampfireSlots(textures: ProceduralTextureLibrary): void {
    if (
      !this.stoneRingGeo ||
      !this.logsGeo ||
      !this.coalGeo ||
      !this.outerFlameGeo ||
      !this.midFlameGeo ||
      !this.innerFlameGeo ||
      !this.glowDecalGeo ||
      !this.stoneRingMat ||
      !this.logsMat ||
      !this.emberTexture
    ) {
      return;
    }

    for (let i = 0; i < TOTAL_CAMPFIRE_SLOTS; i += 1) {
      const isShipwreckPit = i === 0;
      const root = new THREE.Group();
      root.name = isShipwreckPit ? 'ShipwreckStoneFirepit' : `CraftedCampfire_${i}`;
      root.visible = isShipwreckPit;

      const stoneMesh = new THREE.Mesh(this.stoneRingGeo, this.stoneRingMat);
      stoneMesh.castShadow = false;
      stoneMesh.receiveShadow = true;
      root.add(stoneMesh);

      const logsMesh = new THREE.Mesh(this.logsGeo, this.logsMat);
      logsMesh.castShadow = false;
      logsMesh.receiveShadow = true;
      root.add(logsMesh);

      const coalMat = this.trackMat(
        new THREE.MeshBasicMaterial({
          color: 0xff5a18,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        }),
      );
      const coalMesh = new THREE.Mesh(this.coalGeo, coalMat);
      coalMesh.position.y = 0.075;
      coalMesh.visible = false;
      root.add(coalMesh);

      const flameGroup = new THREE.Group();
      flameGroup.position.y = 0.08;
      flameGroup.visible = false;

      const outerFlameMat = this.trackMat(
        new THREE.MeshBasicMaterial({
          color: 0xff5512,
          transparent: true,
          opacity: 0.65,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
          toneMapped: false,
        }),
      );
      const outerFlame = new THREE.Mesh(this.outerFlameGeo, outerFlameMat);
      outerFlame.renderOrder = 10;

      const midFlameMat = this.trackMat(
        new THREE.MeshBasicMaterial({
          color: 0xffa424,
          transparent: true,
          opacity: 0.78,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
          toneMapped: false,
        }),
      );
      const midFlame = new THREE.Mesh(this.midFlameGeo, midFlameMat);
      midFlame.position.set(0.02, 0.02, -0.015);
      midFlame.renderOrder = 11;

      const innerFlameMat = this.trackMat(
        new THREE.MeshBasicMaterial({
          color: 0xfff3b8,
          transparent: true,
          opacity: 0.9,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
          toneMapped: false,
        }),
      );
      const innerFlame = new THREE.Mesh(this.innerFlameGeo, innerFlameMat);
      innerFlame.position.set(-0.015, 0.03, 0.015);
      innerFlame.renderOrder = 12;

      flameGroup.add(outerFlame, midFlame, innerFlame);
      root.add(flameGroup);

      const glowMat = this.trackMat(
        new THREE.MeshBasicMaterial({
          map: textures.radialGlow,
          color: 0xff8428,
          transparent: true,
          opacity: 0.45,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -4,
          polygonOffsetUnits: -4,
        }),
      );
      const glowDecal = new THREE.Mesh(this.glowDecalGeo, glowMat);
      glowDecal.position.y = 0.035;
      glowDecal.renderOrder = 6;
      glowDecal.visible = false;
      root.add(glowDecal);

      // Rising Ember Particles
      const emberPositions = new Float32Array(EMBER_COUNT_PER_FIRE * 3);
      const emberSeeds = new Float32Array(EMBER_COUNT_PER_FIRE);
      for (let e = 0; e < EMBER_COUNT_PER_FIRE; e += 1) {
        const seed = ((e * 0.6180339887 + i * 0.23) % 1);
        emberSeeds[e] = seed;
        const angle = seed * Math.PI * 2;
        const rad = 0.08 + seed * 0.2;
        emberPositions[e * 3] = Math.cos(angle) * rad;
        emberPositions[e * 3 + 1] = 0.14 + (e / EMBER_COUNT_PER_FIRE) * 1.35;
        emberPositions[e * 3 + 2] = Math.sin(angle) * rad;
      }

      const emberGeo = this.trackGeo(new THREE.BufferGeometry());
      const emberPosAttr = new THREE.BufferAttribute(emberPositions, 3);
      emberPosAttr.setUsage(THREE.DynamicDrawUsage);
      emberGeo.setAttribute('position', emberPosAttr);

      const emberMat = this.trackMat(
        new THREE.PointsMaterial({
          map: this.emberTexture,
          color: 0xffbe5c,
          size: 0.14,
          transparent: true,
          opacity: 0.88,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          sizeAttenuation: true,
          toneMapped: false,
        }),
      );
      const emberPoints = new THREE.Points(emberGeo, emberMat);
      emberPoints.frustumCulled = false;
      emberPoints.renderOrder = 13;
      emberPoints.visible = false;
      root.add(emberPoints);

      this.root.add(root);
      this.campfireSlots.push({
        isShipwreckPit,
        visible: isShipwreckPit,
        active: false,
        x: isShipwreckPit ? SHIPWRECK_FIREPIT_POS.x : 0,
        y: isShipwreckPit
          ? getTerrainHeight(SHIPWRECK_FIREPIT_POS.x, SHIPWRECK_FIREPIT_POS.z)
          : 0,
        z: isShipwreckPit ? SHIPWRECK_FIREPIT_POS.z : 0,
        phaseOffset: i * 1.67,
        root,
        coalMesh,
        coalMat,
        flameGroup,
        outerFlame,
        midFlame,
        innerFlame,
        outerFlameMat,
        midFlameMat,
        innerFlameMat,
        glowDecal,
        glowMat,
        emberPoints,
        emberMat,
        emberPosAttr,
        emberPositions,
        emberSeeds,
      });
    }
  }

  private buildShipwreckFirepitCollider(collisionWorld: CollisionWorld): void {
    collisionWorld.addCircle(SHIPWRECK_FIREPIT_POS.x, SHIPWRECK_FIREPIT_POS.z, 0.72);
  }

  private buildWatchtowerCot(
    collisionWorld: CollisionWorld,
    textures: ProceduralTextureLibrary,
  ): void {
    const cx = WATCHTOWER_COT_POS.x;
    const cz = WATCHTOWER_COT_POS.z;
    const cy = getTerrainHeight(cx, cz);
    this.cotPosY = cy;

    const cotGroup = new THREE.Group();
    cotGroup.name = 'WatchtowerSleepingCot';
    cotGroup.position.set(cx, cy, cz);

    const frameParts: THREE.BufferGeometry[] = [];
    const mat4 = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const euler = new THREE.Euler();
    const scl = new THREE.Vector3(1, 1, 1);

    // Folding aluminum rails + X-legs (1.84m long along X, 0.74m wide along Z, 0.42m high)
    const railGeo = new THREE.BoxGeometry(1.84, 0.045, 0.045);
    for (const sz of [-0.34, 0.34]) {
      pos.set(0, 0.36, sz);
      quat.identity();
      mat4.compose(pos, quat, scl);
      pushTransformedPart(frameParts, railGeo, mat4);
    }
    railGeo.dispose();

    const legGeo = new THREE.BoxGeometry(0.042, 0.44, 0.042);
    for (const lx of [-0.74, 0, 0.74]) {
      for (const tilt of [-0.42, 0.42]) {
        pos.set(lx, 0.19, 0);
        euler.set(tilt, 0, 0);
        quat.setFromEuler(euler);
        mat4.compose(pos, quat, scl);
        pushTransformedPart(frameParts, legGeo, mat4);
      }
    }
    legGeo.dispose();

    const frameGeo = this.trackGeo(mergeAndDisposeParts(frameParts, { keepUv: false }));
    const frameMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b4248,
        roughness: 0.45,
        metalness: 0.55,
      }),
    );
    const frameMesh = new THREE.Mesh(frameGeo, frameMat);
    frameMesh.castShadow = false;
    frameMesh.receiveShadow = true;
    cotGroup.add(frameMesh);

    // Olive canvas bed pad
    const bedGeo = this.trackGeo(new THREE.BoxGeometry(1.8, 0.08, 0.72));
    const bedMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x4d5d44,
        map: textures.plasterStucco.map,
        roughness: 0.92,
      }),
    );
    const bedMesh = new THREE.Mesh(bedGeo, bedMat);
    bedMesh.position.y = 0.4;
    bedMesh.castShadow = false;
    bedMesh.receiveShadow = true;
    cotGroup.add(bedMesh);

    // Folded warm ochre blanket + pillow
    const blanketGeo = this.trackGeo(new THREE.BoxGeometry(1.12, 0.06, 0.68));
    const blanketMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xb97b46,
        roughness: 0.94,
      }),
    );
    const blanketMesh = new THREE.Mesh(blanketGeo, blanketMat);
    blanketMesh.position.set(-0.24, 0.455, 0);
    blanketMesh.receiveShadow = true;
    cotGroup.add(blanketMesh);

    const pillowGeo = this.trackGeo(new THREE.BoxGeometry(0.32, 0.09, 0.48));
    const pillowMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe6dcc8,
        roughness: 0.9,
      }),
    );
    const pillowMesh = new THREE.Mesh(pillowGeo, pillowMat);
    pillowMesh.position.set(0.66, 0.48, 0);
    pillowMesh.rotation.z = 0.14;
    pillowMesh.receiveShadow = true;
    cotGroup.add(pillowMesh);

    this.root.add(cotGroup);

    collisionWorld.addBox(cx, cz, 1.9, 0.82, 0);
  }
}
