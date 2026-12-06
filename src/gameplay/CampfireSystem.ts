import * as THREE from 'three';
import type { CollisionWorld } from '../world/CollisionWorld';
import { mergeAndDisposeParts, pushTransformedPart } from '../world/GeometryUtils';
import type { ProceduralTextureLibrary } from '../world/ProceduralTextures';
import {
  LIGHTHOUSE_POS,
  SIGNAL_BUNKER_POS,
  WATER_LEVEL,
  getTerrainHeight,
  isInStreamChannel,
} from '../world/Terrain';
import { TOWN_EXCLUSION_BOXES } from '../world/TownProps';
import {
  MAX_PLACED_CAMPFIRES,
  MAX_PLACED_TORCHES,
  type SavedCampfireCoords,
  type SavedTorchCoords,
} from './SaveSystem';
import type { SeatAnchor } from './SeatSystem';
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
  slotIndex?: number;
  materialId?: string;
  materialKind?: CraftingMaterialType;
  distSq: number;
}

export type CampfireCookKind = 'fish' | 'ration' | 'water' | 'warm';
export type CampfireCookingStatus = 'none' | 'sizzle' | 'done';

export const CAMPFIRE_COOK_DURATION_SEC = 5.0;

export type CraftPlacementKind = 'campfire' | 'torch';

export interface MapResourceDot {
  x: number;
  z: number;
  kind: CraftingMaterialType;
}

export interface CampfirePlacementCheck {
  canPlace: boolean;
  reason: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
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
  ringMesh: THREE.Mesh;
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
  yaw: number;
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

interface TrailTorchVisualSlot {
  visible: boolean;
  x: number;
  y: number;
  z: number;
  phaseOffset: number;
  root: THREE.Group;
  flameGroup: THREE.Group;
  outerFlame: THREE.Mesh;
  innerFlame: THREE.Mesh;
  outerFlameMat: THREE.MeshBasicMaterial;
  innerFlameMat: THREE.MeshBasicMaterial;
  haloSprite: THREE.Sprite;
  haloMat: THREE.SpriteMaterial;
  glowDecal: THREE.Mesh;
  glowMat: THREE.MeshBasicMaterial;
}

const TOTAL_CAMPFIRE_SLOTS = 1 + MAX_PLACED_CAMPFIRES; // Slot 0 = Shipwreck Firepit, Slots 1..10 = Craftable
const EMBER_COUNT_PER_FIRE = 18;
const MATERIAL_INTERACT_DIST_SQ = 2.6 * 2.6;
const MATERIAL_HIGHLIGHT_DIST_SQ = 18 * 18;
const MATERIAL_CULL_DIST_SQ = 58 * 58;
const MATERIAL_ANIMATE_DIST_SQ = 20 * 20;
const FIRE_INTERACT_DIST_SQ = 2.65 * 2.65;
const COT_INTERACT_DIST_SQ = 2.55 * 2.55;
const FIRE_ANIMATE_DIST_SQ = 54 * 54;
const FIRE_MIN_SPACING = 3.1;
const TORCH_MIN_SPACING = 1.25;
const CAMPFIRE_LOG_DISTANCE = 1.28;
const PLACEMENT_PREVIEW_DIST = 2.2;

const MATERIAL_PLACEMENTS: readonly MaterialPlacement[] = [
  // Harbor Pier Shore & South Beach (10 Driftwood, 7 Flint)
  { id: 'dw_harbor_w1', kind: 'driftwood', x: -12.0, z: 83.0, yaw: 0.35 },
  { id: 'dw_harbor_e1', kind: 'driftwood', x: 13.0, z: 83.5, yaw: -0.45 },
  { id: 'dw_beach_harbor_w', kind: 'driftwood', x: -18.0, z: 95.5, yaw: 0.42 },
  { id: 'dw_harbor_e2', kind: 'driftwood', x: 18.0, z: 94.0, yaw: 1.15 },
  { id: 'dw_harbor_w2', kind: 'driftwood', x: -26.5, z: 101.0, yaw: -0.82 },
  { id: 'dw_beach_harbor_e', kind: 'driftwood', x: 24.5, z: 104.0, yaw: -0.55 },
  { id: 'dw_harbor_w3', kind: 'driftwood', x: -40.0, z: 108.0, yaw: 1.48 },
  { id: 'dw_harbor_e3', kind: 'driftwood', x: 38.0, z: 105.0, yaw: 0.28 },
  { id: 'dw_harbor_w4', kind: 'driftwood', x: -56.0, z: 118.0, yaw: -1.12 },
  { id: 'dw_harbor_e4', kind: 'driftwood', x: 56.0, z: 114.0, yaw: 0.85 },

  { id: 'fl_harbor_w1', kind: 'flint', x: -10.0, z: 79.0, yaw: 0.65 },
  { id: 'fl_harbor_e1', kind: 'flint', x: 10.5, z: 80.0, yaw: -0.92 },
  { id: 'fl_harbor_w2', kind: 'flint', x: -23.0, z: 90.0, yaw: 1.54 },
  { id: 'fl_harbor_e2', kind: 'flint', x: 28.0, z: 92.0, yaw: 0.18 },
  { id: 'fl_beach_harbor_w', kind: 'flint', x: -34.0, z: 111.0, yaw: 1.1 },
  { id: 'fl_beach_harbor_e', kind: 'flint', x: 44.0, z: 115.0, yaw: 0.72 },
  { id: 'fl_harbor_w3', kind: 'flint', x: -50.0, z: 122.0, yaw: 2.05 },

  // Town Crossroads Trees, Planters & Verges (8 Driftwood, 6 Flint)
  { id: 'dw_town_sw1', kind: 'driftwood', x: -8.5, z: 62.0, yaw: 0.15 },
  { id: 'dw_town_se1', kind: 'driftwood', x: 8.5, z: 58.0, yaw: -0.62 },
  { id: 'dw_town_sw2', kind: 'driftwood', x: -8.5, z: 38.0, yaw: 1.32 },
  { id: 'dw_town_se2', kind: 'driftwood', x: 9.0, z: 42.0, yaw: -1.4 },
  { id: 'dw_town_w1', kind: 'driftwood', x: -31.0, z: 5.0, yaw: 0.74 },
  { id: 'dw_town_e1', kind: 'driftwood', x: 33.0, z: -8.5, yaw: 2.1 },
  { id: 'dw_town_nw1', kind: 'driftwood', x: -5.2, z: -32.0, yaw: -0.32 },
  { id: 'dw_town_ne1', kind: 'driftwood', x: 9.2, z: -30.0, yaw: 0.88 },

  { id: 'fl_town_sw1', kind: 'flint', x: -9.0, z: 68.0, yaw: 1.2 },
  { id: 'fl_town_se1', kind: 'flint', x: 9.2, z: 65.0, yaw: -0.45 },
  { id: 'fl_town_w1', kind: 'flint', x: -31.5, z: -8.5, yaw: 0.55 },
  { id: 'fl_town_e1', kind: 'flint', x: 34.0, z: 9.5, yaw: 1.85 },
  { id: 'fl_town_nw1', kind: 'flint', x: -9.5, z: -26.0, yaw: -1.1 },
  { id: 'fl_town_ne1', kind: 'flint', x: 5.2, z: -38.0, yaw: 0.3 },

  // Void-Deck Park Edges (5 Driftwood, 4 Flint)
  { id: 'dw_vd_w1', kind: 'driftwood', x: 7.4, z: 15.6, yaw: 0.25 },
  { id: 'dw_vd_w2', kind: 'driftwood', x: 7.4, z: 26.5, yaw: 1.5 },
  { id: 'dw_vd_s1', kind: 'driftwood', x: 16.0, z: 32.5, yaw: -0.8 },
  { id: 'dw_vd_s2', kind: 'driftwood', x: 26.0, z: 32.5, yaw: 0.4 },
  { id: 'dw_vd_e1', kind: 'driftwood', x: 32.5, z: 21.0, yaw: 1.95 },

  { id: 'fl_vd_n1', kind: 'flint', x: 13.0, z: 10.5, yaw: 0.9 },
  { id: 'fl_vd_n2', kind: 'flint', x: 28.0, z: 10.5, yaw: -0.35 },
  { id: 'fl_vd_e1', kind: 'flint', x: 32.5, z: 14.0, yaw: 1.45 },
  { id: 'fl_vd_e2', kind: 'flint', x: 32.5, z: 28.0, yaw: -1.2 },

  // Rainforest Valley & Stream Banks (7 Driftwood, 5 Flint)
  { id: 'dw_valley_entry', kind: 'driftwood', x: 84.0, z: -4.0, yaw: 0.55 },
  { id: 'dw_valley_bridge_s', kind: 'driftwood', x: 96.0, z: 11.5, yaw: -0.95 },
  { id: 'dw_valley_nw', kind: 'driftwood', x: 105.0, z: -24.0, yaw: 0.25 },
  { id: 'dw_valley_sw', kind: 'driftwood', x: 106.0, z: 11.5, yaw: 1.4 },
  { id: 'dw_valley_mid', kind: 'driftwood', x: 116.0, z: 44.0, yaw: -0.35 },
  { id: 'dw_valley_lower', kind: 'driftwood', x: 126.0, z: 68.0, yaw: 1.1 },
  { id: 'dw_beach_estuary', kind: 'driftwood', x: 138.0, z: 96.0, yaw: -1.1 },

  { id: 'fl_valley_entry', kind: 'flint', x: 88.0, z: 10.0, yaw: 0.42 },
  { id: 'fl_valley_ne', kind: 'flint', x: 119.5, z: -22.0, yaw: -0.85 },
  { id: 'fl_valley_se', kind: 'flint', x: 120.2, z: 14.0, yaw: 0.65 },
  { id: 'fl_valley_upper', kind: 'flint', x: 114.5, z: -56.0, yaw: 1.95 },
  { id: 'fl_valley_lower', kind: 'flint', x: 117.5, z: 52.0, yaw: -0.5 },

  // Lighthouse Headland & Trail (5 Driftwood, 4 Flint)
  { id: 'dw_lh_trail_1', kind: 'driftwood', x: -48.0, z: 8.0, yaw: 0.6 },
  { id: 'dw_lh_trail_2', kind: 'driftwood', x: -64.0, z: -10.0, yaw: -0.4 },
  { id: 'dw_lh_trail_3', kind: 'driftwood', x: -82.0, z: -24.0, yaw: 1.15 },
  { id: 'dw_lh_trail_4', kind: 'driftwood', x: -100.0, z: -34.0, yaw: -0.85 },
  { id: 'dw_lh_head_1', kind: 'driftwood', x: -114.0, z: -44.0, yaw: 0.25 },

  { id: 'fl_lh_trail_1', kind: 'flint', x: -56.0, z: -4.0, yaw: 1.7 },
  { id: 'fl_lh_trail_2', kind: 'flint', x: -74.0, z: -18.0, yaw: 0.15 },
  { id: 'fl_lh_trail_3', kind: 'flint', x: -92.0, z: -30.0, yaw: -1.05 },
  { id: 'fl_lh_head_1', kind: 'flint', x: -108.0, z: -38.0, yaw: 0.8 },

  // Shipwreck Cove & Watchtower Ridge Trail (5 Driftwood, 4 Flint)
  { id: 'dw_beach_sw', kind: 'driftwood', x: -76.0, z: 136.0, yaw: 1.85 },
  { id: 'dw_cove_1', kind: 'driftwood', x: -122.0, z: 94.0, yaw: 0.9 },
  { id: 'dw_cove_2', kind: 'driftwood', x: -107.2, z: 93.4, yaw: -0.68 },
  { id: 'dw_wt_trail_1', kind: 'driftwood', x: -12.0, z: -86.0, yaw: 0.5 },
  { id: 'dw_wt_trail_2', kind: 'driftwood', x: 9.0, z: -114.0, yaw: -0.9 },

  { id: 'fl_cove_1', kind: 'flint', x: -104.5, z: 83.2, yaw: 0.32 },
  { id: 'fl_cove_2', kind: 'flint', x: -132.0, z: 88.5, yaw: 2.15 },
  { id: 'fl_wt_trail_1', kind: 'flint', x: -13.0, z: -102.0, yaw: 1.4 },
  { id: 'fl_wt_trail_2', kind: 'flint', x: 7.0, z: -130.0, yaw: -0.25 },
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
    grad.addColorStop(0.0, 'rgba(255, 250, 224, 1.0)');
    grad.addColorStop(0.22, 'rgba(255, 196, 86, 0.92)');
    grad.addColorStop(0.55, 'rgba(255, 112, 30, 0.35)');
    grad.addColorStop(1.0, 'rgba(255, 72, 16, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createSteamTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const c = size * 0.5;
    const grad = ctx.createRadialGradient(c, c, 0, c, c, c);
    grad.addColorStop(0.0, 'rgba(246, 249, 252, 0.86)');
    grad.addColorStop(0.42, 'rgba(232, 238, 245, 0.48)');
    grad.addColorStop(1.0, 'rgba(220, 228, 236, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function isInsideIndoorRoom(x: number, z: number): boolean {
  // 1. Closed shophouses (index 4.. of TOWN_EXCLUSION_BOXES)
  for (let i = 4; i < TOWN_EXCLUSION_BOXES.length; i += 1) {
    const b = TOWN_EXCLUSION_BOXES[i];
    if (
      x >= b.minX - 0.35 &&
      x <= b.maxX + 0.35 &&
      z >= b.minZ - 0.35 &&
      z <= b.maxZ + 0.35
    ) {
      return true;
    }
  }
  // 2. Convenience Store enclosed interior room
  if (x >= -24.5 && x <= -11.7 && z >= -21.5 && z <= -10.8) {
    return true;
  }
  // 3. Coastal Café enclosed interior room
  if (x >= 11.9 && x <= 25.1 && z >= -22.0 && z <= -11.1) {
    return true;
  }
  // 4. Watchtower bunker concrete room interior
  if (x >= -8.6 && x <= -2.2 && z >= -151.4 && z <= -146.5) {
    return true;
  }
  // 4b. Secret Hillside Signal Bunker interior & blast-door portal
  if (
    x >= SIGNAL_BUNKER_POS.x - 5.6 &&
    x <= SIGNAL_BUNKER_POS.x + 5.6 &&
    z >= SIGNAL_BUNKER_POS.z - 5.6 &&
    z <= SIGNAL_BUNKER_POS.z + 5.8
  ) {
    return true;
  }
  // 5. Lighthouse stone base tower
  if (Math.hypot(x - LIGHTHOUSE_POS.x, z - LIGHTHOUSE_POS.z) <= 4.1) {
    return true;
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
  private readonly torchSlots: TrailTorchVisualSlot[] = [];

  private collisionWorldRef: CollisionWorld | null = null;
  private pickupRingGeo: THREE.BufferGeometry | null = null;
  private driftwoodRingMat: THREE.MeshBasicMaterial | null = null;
  private flintRingMat: THREE.MeshBasicMaterial | null = null;
  private cotPosY = 26.2;

  private activePreviewKind: CraftPlacementKind | null = null;
  private ghostSolidMat: THREE.MeshBasicMaterial | null = null;
  private ghostRingMat: THREE.MeshBasicMaterial | null = null;
  private campfireGhostGroup: THREE.Group | null = null;
  private torchGhostGroup: THREE.Group | null = null;

  private initialized = false;
  private emberTexture: THREE.CanvasTexture | null = null;

  // Shared pre-allocated geometry templates for campfires & trail torches
  private stoneRingGeo: THREE.BufferGeometry | null = null;
  private logsGeo: THREE.BufferGeometry | null = null;
  private rusticLogGeo: THREE.BufferGeometry | null = null;
  private coalGeo: THREE.BufferGeometry | null = null;
  private outerFlameGeo: THREE.BufferGeometry | null = null;
  private midFlameGeo: THREE.BufferGeometry | null = null;
  private innerFlameGeo: THREE.BufferGeometry | null = null;
  private glowDecalGeo: THREE.BufferGeometry | null = null;
  private torchStandGeo: THREE.BufferGeometry | null = null;
  private torchSmallOuterGeo: THREE.BufferGeometry | null = null;
  private torchSmallInnerGeo: THREE.BufferGeometry | null = null;
  private torchGlowDecalGeo: THREE.BufferGeometry | null = null;

  private stoneRingMat: THREE.MeshStandardMaterial | null = null;
  private logsMat: THREE.MeshStandardMaterial | null = null;
  private rusticLogMat: THREE.MeshStandardMaterial | null = null;
  private torchStandMat: THREE.MeshStandardMaterial | null = null;

  // Live 5s seated campfire roasting visual rig
  private readonly cookRootGroup = new THREE.Group();
  private readonly cookFoodSpinPivot = new THREE.Group();
  private readonly cookFishGroup = new THREE.Group();
  private readonly cookTinGroup = new THREE.Group();
  private readonly cookFoodAnchor = new THREE.Object3D();
  private readonly cookSteamGroup = new THREE.Group();
  private readonly cookSteamSprites: THREE.Sprite[] = [];
  private readonly cookSteamMats: THREE.SpriteMaterial[] = [];
  private cookFishMat: THREE.MeshStandardMaterial | null = null;
  private cookFishBellyMat: THREE.MeshStandardMaterial | null = null;
  private cookTinMat: THREE.MeshStandardMaterial | null = null;

  private readonly cookHandPosScratch = new THREE.Vector3();
  private readonly cookFirePosScratch = new THREE.Vector3();
  private readonly cookFoodWorldScratch = new THREE.Vector3();
  private readonly cookCamForward = new THREE.Vector3();
  private readonly cookCamRight = new THREE.Vector3();
  private readonly cookCamUp = new THREE.Vector3();

  private readonly cookFishRawColor = new THREE.Color(0x7ca9c6);
  private readonly cookFishMidColor = new THREE.Color(0xc98a4a);
  private readonly cookFishSearedColor = new THREE.Color(0xa8521b);
  private readonly cookBellyRawColor = new THREE.Color(0xeef1f5);
  private readonly cookBellySearedColor = new THREE.Color(0xc7894c);
  private readonly cookTinRawColor = new THREE.Color(0x8c978d);
  private readonly cookTinWarmColor = new THREE.Color(0xa68964);

  private cookActive = false;
  private cookKind: CampfireCookKind = 'fish';
  private cookSlotIndex = -1;
  private cookTimer = 0;
  private cookLabelText = '🍳 Grilling Fresh Fish...';
  private nextSizzleTickTime = 0.9;
  private cookSteamPhase = 0;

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
    y: 0,
    z: 0,
    yaw: 0,
    placedCount: 0,
    maxPlaced: MAX_PLACED_CAMPFIRES,
  };

  private readonly torchPlacementScratch: CampfirePlacementCheck = {
    canPlace: false,
    reason: '',
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    placedCount: 0,
    maxPlaced: MAX_PLACED_TORCHES,
  };

  constructor() {
    this.root.name = 'TengahCampfireSystem';
    this.cookRootGroup.name = 'CampfireCookingSkewer';
    this.cookRootGroup.visible = false;
    this.cookSteamGroup.name = 'CampfireCookingSteam';
    this.cookSteamGroup.visible = false;
  }

  public init(
    scene: THREE.Scene,
    collisionWorld: CollisionWorld,
    textures: ProceduralTextureLibrary,
    gatheredIds: ReadonlySet<string>,
    placedCampfires: readonly SavedCampfireCoords[],
    shipwreckPitLit: boolean,
    placedTorches: readonly SavedTorchCoords[] = [],
  ): void {
    this.collisionWorldRef = collisionWorld;
    if (!this.initialized) {
      this.initialized = true;
      this.buildResources(textures);
      this.buildMaterialPickups();
      this.buildCampfireSlots(textures);
      this.buildTorchSlots(textures);
      this.buildCookingMeshes();
      this.buildShipwreckFirepitCollider(collisionWorld);
      this.buildWatchtowerCot(collisionWorld, textures);
    }

    if (this.root.parent !== scene) {
      scene.add(this.root);
    }
    if (this.cookRootGroup.parent !== this.root) {
      this.root.add(this.cookRootGroup);
    }
    if (this.cookSteamGroup.parent !== this.root) {
      this.root.add(this.cookSteamGroup);
    }

    this.syncFromState(gatheredIds, placedCampfires, shipwreckPitLit, placedTorches);
  }

  public syncFromState(
    gatheredIds: ReadonlySet<string>,
    placedCampfires: readonly SavedCampfireCoords[],
    shipwreckPitLit: boolean,
    placedTorches: readonly SavedTorchCoords[] = [],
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
      pitSlot.y = this.getSurfaceY(pitSlot.x, pitSlot.z);
      pitSlot.yaw = -0.55;
      pitSlot.root.position.set(pitSlot.x, pitSlot.y, pitSlot.z);
      pitSlot.root.rotation.y = pitSlot.yaw;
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
        slot.y =
          typeof saved.y === 'number' && Number.isFinite(saved.y)
            ? saved.y
            : this.getSurfaceY(saved.x, saved.z);
        slot.yaw = typeof saved.yaw === 'number' ? saved.yaw : 0;
        slot.root.position.set(slot.x, slot.y, slot.z);
        slot.root.rotation.y = slot.yaw;
        slot.visible = true;
        slot.root.visible = true;
        this.setSlotFireActive(slot, true);
      } else {
        slot.visible = false;
        slot.root.visible = false;
        this.setSlotFireActive(slot, false);
      }
    }

    for (let i = 0; i < this.torchSlots.length; i += 1) {
      const slot = this.torchSlots[i];
      const saved = placedTorches[i];
      if (saved) {
        slot.x = saved.x;
        slot.z = saved.z;
        slot.y =
          typeof saved.y === 'number' && Number.isFinite(saved.y)
            ? saved.y
            : this.getSurfaceY(saved.x, saved.z);
        slot.root.position.set(slot.x, slot.y, slot.z);
        slot.visible = true;
        slot.root.visible = true;
      } else {
        slot.visible = false;
        slot.root.visible = false;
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
    aimYaw: number,
    isSwimming: boolean,
    isPilotingBoat: boolean,
    _isSheltered: boolean,
    _isPointShelteredFn: (x: number, y: number, z: number) => boolean,
    placedCount: number,
    driftwoodCount: number,
    flintCount: number,
  ): CampfirePlacementCheck {
    const out = this.placementScratch;
    const tx = playerPos.x + Math.sin(aimYaw) * PLACEMENT_PREVIEW_DIST;
    const tz = playerPos.z + Math.cos(aimYaw) * PLACEMENT_PREVIEW_DIST;
    const ty = this.getSurfaceY(tx, tz, playerPos.y);
    const onBridgeOrPier =
      this.collisionWorldRef?.isOnWaterBridgeSurface(tx, tz, ty) ?? false;
    const logYaw = aimYaw + Math.PI;

    out.x = tx;
    out.y = ty;
    out.z = tz;
    out.yaw = logYaw;
    out.placedCount = placedCount;
    out.maxPlaced = MAX_PLACED_CAMPFIRES;
    out.canPlace = false;

    if (placedCount >= MAX_PLACED_CAMPFIRES) {
      out.reason = `Maximum ${MAX_PLACED_CAMPFIRES} placed campfires reached.`;
      return out;
    }

    if (driftwoodCount < 1 || flintCount < 1) {
      out.reason = 'Requires 1 Driftwood + 1 Flint Stone.';
      return out;
    }

    if (isPilotingBoat || isSwimming) {
      out.reason = 'Step onto dry land, beach, road, or pier first.';
      return out;
    }

    if (Math.hypot(tx, tz) > 235) {
      out.reason = 'Too close to open ocean — move onto island terrain.';
      return out;
    }

    if (isInsideIndoorRoom(tx, tz)) {
      out.reason = 'Cannot build indoors inside building rooms.';
      return out;
    }

    const logX = tx + Math.sin(logYaw) * CAMPFIRE_LOG_DISTANCE;
    const logZ = tz + Math.cos(logYaw) * CAMPFIRE_LOG_DISTANCE;
    const logY = this.getSurfaceY(logX, logZ, ty);
    const logOnBridgeOrPier =
      this.collisionWorldRef?.isOnWaterBridgeSurface(logX, logZ, logY) ?? false;
    if (
      isInsideIndoorRoom(logX, logZ) ||
      (!logOnBridgeOrPier && (logY < WATER_LEVEL + 0.12 || isInStreamChannel(logX, logZ, 4.1)))
    ) {
      out.reason = 'Not enough clear ground for the sitting log.';
      return out;
    }

    if (Math.hypot(tx - WATCHTOWER_COT_POS.x, tz - WATCHTOWER_COT_POS.z) < 1.65) {
      out.reason = 'Too close to the Watchtower sleeping cot.';
      return out;
    }

    if (!onBridgeOrPier && (ty < WATER_LEVEL + 0.16 || isInStreamChannel(tx, tz, 4.2))) {
      out.reason = 'Spot is underwater — aim onto dry ground or decking.';
      return out;
    }

    const terrainHere = getTerrainHeight(tx, tz);
    if (!onBridgeOrPier && ty <= terrainHere + 0.15) {
      const slopeDelta = Math.max(
        Math.abs(getTerrainHeight(tx + 0.7, tz) - terrainHere),
        Math.abs(getTerrainHeight(tx - 0.7, tz) - terrainHere),
        Math.abs(getTerrainHeight(tx, tz + 0.7) - terrainHere),
        Math.abs(getTerrainHeight(tx, tz - 0.7) - terrainHere),
      );
      if (slopeDelta > 0.78) {
        out.reason = 'Slope is too steep — find flatter ground.';
        return out;
      }
    }

    for (let i = 0; i < this.campfireSlots.length; i += 1) {
      const slot = this.campfireSlots[i];
      if (!slot.visible) {
        continue;
      }
      if (Math.abs(ty - slot.y) < 2.2 && Math.hypot(tx - slot.x, tz - slot.z) < FIRE_MIN_SPACING) {
        out.reason = 'Too close to another campfire.';
        return out;
      }
    }

    if (this.collisionWorldRef?.hasHorizontalObstacle(tx, tz, 1.6, ty)) {
      out.reason = 'Too close to walls, furniture, or trees (< 1.6m).';
      return out;
    }

    out.canPlace = true;
    out.reason = 'Clear outdoor spot — tap ✓ PLACE HERE';
    return out;
  }

  public evaluateTrailTorchPlacement(
    playerPos: THREE.Vector3,
    aimYaw: number,
    isSwimming: boolean,
    isPilotingBoat: boolean,
    placedCount: number,
    driftwoodCount: number,
    _flintCount: number,
  ): CampfirePlacementCheck {
    const out = this.torchPlacementScratch;
    const tx = playerPos.x + Math.sin(aimYaw) * PLACEMENT_PREVIEW_DIST;
    const tz = playerPos.z + Math.cos(aimYaw) * PLACEMENT_PREVIEW_DIST;
    const ty = this.getSurfaceY(tx, tz, playerPos.y);
    const onBridgeOrPier =
      this.collisionWorldRef?.isOnWaterBridgeSurface(tx, tz, ty) ?? false;

    out.x = tx;
    out.y = ty;
    out.z = tz;
    out.yaw = 0;
    out.placedCount = placedCount;
    out.maxPlaced = MAX_PLACED_TORCHES;
    out.canPlace = false;

    if (placedCount >= MAX_PLACED_TORCHES) {
      out.reason = `Maximum ${MAX_PLACED_TORCHES} placed trail torches reached.`;
      return out;
    }

    if (driftwoodCount < 1) {
      out.reason = 'Requires 1 Driftwood.';
      return out;
    }

    if (isPilotingBoat || isSwimming) {
      out.reason = 'Step onto dry land, beach, road, or pier first.';
      return out;
    }

    if (Math.hypot(tx, tz) > 236) {
      out.reason = 'Too close to open ocean — aim toward shore.';
      return out;
    }

    if (isInsideIndoorRoom(tx, tz)) {
      out.reason = 'Cannot plant trail torches indoors.';
      return out;
    }

    if (Math.hypot(tx - WATCHTOWER_COT_POS.x, tz - WATCHTOWER_COT_POS.z) < 1.25) {
      out.reason = 'Too close to the Watchtower sleeping cot.';
      return out;
    }

    if (!onBridgeOrPier && (ty < WATER_LEVEL + 0.14 || isInStreamChannel(tx, tz, 4.1))) {
      out.reason = 'Spot is underwater — aim onto dry ground or decking.';
      return out;
    }

    for (let i = 0; i < this.campfireSlots.length; i += 1) {
      const slot = this.campfireSlots[i];
      if (!slot.visible) {
        continue;
      }
      if (Math.abs(ty - slot.y) < 2.2 && Math.hypot(tx - slot.x, tz - slot.z) < 1.6) {
        out.reason = 'Too close to a campfire ring.';
        return out;
      }
    }

    for (let i = 0; i < this.torchSlots.length; i += 1) {
      const slot = this.torchSlots[i];
      if (!slot.visible) {
        continue;
      }
      if (Math.abs(ty - slot.y) < 2.2 && Math.hypot(tx - slot.x, tz - slot.z) < TORCH_MIN_SPACING) {
        out.reason = 'Too close to another trail torch.';
        return out;
      }
    }

    if (this.collisionWorldRef?.hasHorizontalObstacle(tx, tz, 0.95, ty)) {
      out.reason = 'Too close to walls, furniture, or trees.';
      return out;
    }

    out.canPlace = true;
    out.reason = 'Clear outdoor spot — tap ✓ PLACE HERE';
    return out;
  }

  public setPlacementPreview(kind: CraftPlacementKind | null): void {
    this.activePreviewKind = kind;
    if (this.campfireGhostGroup) {
      this.campfireGhostGroup.visible = false;
    }
    if (this.torchGhostGroup) {
      this.torchGhostGroup.visible = false;
    }
  }

  public getPlacementPreviewKind(): CraftPlacementKind | null {
    return this.activePreviewKind;
  }

  public updatePlacementPreview(
    elapsedSeconds: number,
    playerPos: THREE.Vector3,
    cameraYaw: number,
    isSwimming: boolean,
    isPilotingBoat: boolean,
    placedCampfiresCount: number,
    placedTorchesCount: number,
    driftwoodCount: number,
    flintCount: number,
  ): CampfirePlacementCheck | null {
    if (this.activePreviewKind === null) {
      if (this.campfireGhostGroup) this.campfireGhostGroup.visible = false;
      if (this.torchGhostGroup) this.torchGhostGroup.visible = false;
      return null;
    }

    const aimYaw = Math.atan2(-Math.sin(cameraYaw), -Math.cos(cameraYaw));
    const check =
      this.activePreviewKind === 'campfire'
        ? this.evaluateCampfirePlacement(
            playerPos,
            aimYaw,
            isSwimming,
            isPilotingBoat,
            false,
            () => false,
            placedCampfiresCount,
            driftwoodCount,
            flintCount,
          )
        : this.evaluateTrailTorchPlacement(
            playerPos,
            aimYaw,
            isSwimming,
            isPilotingBoat,
            placedTorchesCount,
            driftwoodCount,
            flintCount,
          );

    const surfaceY = check.y;
    const pulse = Math.sin(elapsedSeconds * 5.2);

    if (this.ghostSolidMat) {
      this.ghostSolidMat.color.setHex(check.canPlace ? 0x2ee69c : 0xff5a5f);
      this.ghostSolidMat.opacity = 0.48 + 0.08 * pulse;
    }
    if (this.ghostRingMat) {
      this.ghostRingMat.color.setHex(check.canPlace ? 0x3cffb4 : 0xff6b70);
      this.ghostRingMat.opacity = 0.72 + 0.14 * pulse;
    }

    if (this.activePreviewKind === 'campfire') {
      if (this.campfireGhostGroup) {
        this.campfireGhostGroup.visible = true;
        this.campfireGhostGroup.position.set(check.x, surfaceY + 0.02, check.z);
        this.campfireGhostGroup.rotation.y = check.yaw;
      }
      if (this.torchGhostGroup) {
        this.torchGhostGroup.visible = false;
      }
    } else {
      if (this.torchGhostGroup) {
        this.torchGhostGroup.visible = true;
        this.torchGhostGroup.position.set(check.x, surfaceY + 0.02, check.z);
        this.torchGhostGroup.rotation.y = 0;
      }
      if (this.campfireGhostGroup) {
        this.campfireGhostGroup.visible = false;
      }
    }

    return check;
  }

  public updateVisualsOnly(
    deltaSeconds: number,
    elapsedSeconds: number,
    focusPos: THREE.Vector3,
    nightFactor: number,
  ): void {
    this.updateFireSlots(deltaSeconds, elapsedSeconds, focusPos, nightFactor);
    this.updateTorchSlots(elapsedSeconds, focusPos, nightFactor);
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
    this.updateTorchSlots(elapsedSeconds, playerPos, nightFactor);

    const ringPulseOpacity = 0.52 + 0.2 * Math.sin(elapsedSeconds * 3.4);
    if (this.driftwoodRingMat) {
      this.driftwoodRingMat.opacity = ringPulseOpacity;
    }
    if (this.flintRingMat) {
      this.flintRingMat.opacity = ringPulseOpacity;
    }

    const px = playerPos.x;
    const py = playerPos.y;
    const pz = playerPos.z;
    const chestY = py + 0.9;

    // 1. Update craft material pickups + find closest interactable (with 18m ground rings)
    let nearestMaterial: MaterialEntry | null = null;
    let nearestMaterialDistSq = MATERIAL_INTERACT_DIST_SQ;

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

      const showRing = distXZSq <= MATERIAL_HIGHLIGHT_DIST_SQ;
      entry.ringMesh.visible = showRing;

      if (distXZSq <= MATERIAL_ANIMATE_DIST_SQ) {
        const bob = Math.sin(elapsedSeconds * 2.1 + entry.phaseOffset) * 0.03;
        entry.visualGroup.position.y = bob;
      }

      const dy = entry.y + 0.25 - chestY;
      const distSq = distXZSq + dy * dy;

      if (distSq < nearestMaterialDistSq) {
        nearestMaterialDistSq = distSq;
        nearestMaterial = entry;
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
      cand.slotIndex = i;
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
        cand.slotIndex = undefined;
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
      cand.slotIndex = undefined;
      cand.materialId = nearestMaterial.spec.id;
      cand.materialKind = nearestMaterial.spec.kind;
      cand.distSq = nearestMaterialDistSq;
      return cand;
    }

    return bestSpecial;
  }

  public getCampfireSeatAnchor(slotIndex: number, out: SeatAnchor): boolean {
    const slot = this.campfireSlots[slotIndex];
    if (!slot || !slot.visible || !slot.active) {
      return false;
    }
    const logX = slot.x + Math.sin(slot.yaw) * CAMPFIRE_LOG_DISTANCE;
    const logZ = slot.z + Math.cos(slot.yaw) * CAMPFIRE_LOG_DISTANCE;
    const logGroundY = this.getSurfaceY(logX, logZ, slot.y);
    out.id = `campfire_log_${slotIndex}`;
    out.label = 'Campfire Log';
    out.x = logX;
    out.y = logGroundY + 0.44;
    out.z = logZ;
    out.yaw = Math.atan2(slot.x - logX, slot.z - logZ);
    out.standBackward = true;
    out.warmHands = true;
    return true;
  }

  public getWatchtowerCotSeat(out: SeatAnchor): void {
    out.id = 'watchtower_cot_seat';
    out.label = 'Watchtower Cot';
    out.x = WATCHTOWER_COT_POS.x;
    out.y = this.cotPosY + 0.48;
    out.z = WATCHTOWER_COT_POS.z + 0.1;
    out.yaw = 0;
    out.standBackward = false;
    out.warmHands = false;
  }

  private getSurfaceY(x: number, z: number, hintY = 40): number {
    if (this.collisionWorldRef) {
      return this.collisionWorldRef.getSupportHeight(x, z, hintY);
    }
    return getTerrainHeight(x, z);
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
        out[writeIdx].y = slot.y;
        out[writeIdx].z = slot.z;
      } else {
        out.push({ x: slot.x, y: slot.y, z: slot.z });
      }
      writeIdx += 1;
    }
    out.length = writeIdx;
    return out;
  }

  public fillUngatheredMaterialCoords(out: MapResourceDot[]): readonly MapResourceDot[] {
    let writeIdx = 0;
    for (let i = 0; i < this.materialEntries.length; i += 1) {
      const entry = this.materialEntries[i];
      if (entry.gathered) {
        continue;
      }
      if (writeIdx < out.length) {
        out[writeIdx].x = entry.spec.x;
        out[writeIdx].z = entry.spec.z;
        out[writeIdx].kind = entry.spec.kind;
      } else {
        out.push({
          x: entry.spec.x,
          z: entry.spec.z,
          kind: entry.spec.kind,
        });
      }
      writeIdx += 1;
    }
    out.length = writeIdx;
    return out;
  }

  public get isCooking(): boolean {
    return this.cookActive;
  }

  public get cookingProgress(): number {
    if (!this.cookActive) {
      return 0;
    }
    return THREE.MathUtils.clamp(this.cookTimer / CAMPFIRE_COOK_DURATION_SEC, 0, 1);
  }

  public get cookingKind(): CampfireCookKind {
    return this.cookKind;
  }

  public get cookingSlotIndex(): number {
    return this.cookSlotIndex;
  }

  public get cookingLabel(): string {
    return this.cookLabelText;
  }

  public startCooking(slotIndex: number, kind: CampfireCookKind, label: string): boolean {
    if (slotIndex < 0 || slotIndex >= this.campfireSlots.length) {
      return false;
    }
    const slot = this.campfireSlots[slotIndex];
    if (!slot.visible || !slot.active) {
      return false;
    }

    this.cookActive = true;
    this.cookKind = kind;
    this.cookSlotIndex = slotIndex;
    this.cookTimer = 0;
    this.cookLabelText = label;
    this.nextSizzleTickTime = 0.9;
    this.cookSteamPhase = 0;

    this.cookFishGroup.visible = kind === 'fish';
    this.cookTinGroup.visible = kind !== 'fish';
    if (this.cookFishMat) {
      this.cookFishMat.color.copy(this.cookFishRawColor);
      this.cookFishMat.roughness = 0.32;
      this.cookFishMat.metalness = 0.22;
    }
    if (this.cookFishBellyMat) {
      this.cookFishBellyMat.color.copy(this.cookBellyRawColor);
    }
    if (this.cookTinMat) {
      this.cookTinMat.color.copy(this.cookTinRawColor);
    }
    return true;
  }

  public cancelCooking(): void {
    this.cookActive = false;
    this.cookSlotIndex = -1;
    this.cookTimer = 0;
    this.cookRootGroup.visible = false;
    this.cookSteamGroup.visible = false;
  }

  public stepCooking(deltaSeconds: number): CampfireCookingStatus {
    if (!this.cookActive) {
      return 'none';
    }
    if (this.cookSlotIndex < 0 || this.cookSlotIndex >= this.campfireSlots.length) {
      this.cancelCooking();
      return 'none';
    }
    const slot = this.campfireSlots[this.cookSlotIndex];
    if (!slot.visible || !slot.active) {
      this.cancelCooking();
      return 'none';
    }

    const dt = Math.min(Math.max(deltaSeconds, 0), 0.1);
    this.cookTimer += dt;
    if (this.cookTimer >= CAMPFIRE_COOK_DURATION_SEC) {
      this.cancelCooking();
      return 'done';
    }

    if (this.cookTimer >= this.nextSizzleTickTime) {
      this.nextSizzleTickTime += 1.15;
      return 'sizzle';
    }
    return 'none';
  }

  public updateCookingVisuals(
    deltaSeconds: number,
    elapsedSeconds: number,
    handMount: THREE.Group,
    camera: THREE.PerspectiveCamera | null,
    isFirstPersonView: boolean,
  ): void {
    if (
      !this.cookActive ||
      this.cookSlotIndex < 0 ||
      this.cookSlotIndex >= this.campfireSlots.length
    ) {
      this.cookRootGroup.visible = false;
      this.cookSteamGroup.visible = false;
      return;
    }

    const slot = this.campfireSlots[this.cookSlotIndex];
    if (!slot.visible || !slot.active) {
      this.cookRootGroup.visible = false;
      this.cookSteamGroup.visible = false;
      return;
    }

    const dt = Math.min(Math.max(deltaSeconds, 0), 0.1);
    const prog = this.cookingProgress;

    this.cookFirePosScratch.set(
      slot.x,
      slot.y + 0.42 + Math.sin(elapsedSeconds * 4.4) * 0.022,
      slot.z,
    );

    if (isFirstPersonView && camera !== null) {
      this.cookCamForward.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
      this.cookCamRight.set(1, 0, 0).applyQuaternion(camera.quaternion).normalize();
      this.cookCamUp.set(0, 1, 0).applyQuaternion(camera.quaternion).normalize();
      this.cookRootGroup.position
        .copy(camera.position)
        .addScaledVector(this.cookCamRight, 0.15)
        .addScaledVector(this.cookCamUp, -0.22)
        .addScaledVector(this.cookCamForward, 0.24);
    } else {
      handMount.updateWorldMatrix(true, true);
      handMount.getWorldPosition(this.cookHandPosScratch);
      this.cookRootGroup.position.copy(this.cookHandPosScratch);
    }

    this.cookRootGroup.lookAt(this.cookFirePosScratch);
    const distToFire = this.cookRootGroup.position.distanceTo(this.cookFirePosScratch);
    const foodZ = THREE.MathUtils.clamp(distToFire - 0.12, 0.48, 0.8);
    this.cookFoodSpinPivot.position.set(0, 0, foodZ);
    this.cookFoodSpinPivot.rotation.z =
      this.cookKind === 'fish'
        ? elapsedSeconds * 1.45
        : Math.sin(elapsedSeconds * 1.65) * 0.16;

    if (this.cookKind === 'fish') {
      if (this.cookFishMat) {
        if (prog < 0.5) {
          this.cookFishMat.color.lerpColors(
            this.cookFishRawColor,
            this.cookFishMidColor,
            prog * 2.0,
          );
        } else {
          this.cookFishMat.color.lerpColors(
            this.cookFishMidColor,
            this.cookFishSearedColor,
            (prog - 0.5) * 2.0,
          );
        }
        this.cookFishMat.roughness = THREE.MathUtils.lerp(0.32, 0.58, prog);
        this.cookFishMat.metalness = THREE.MathUtils.lerp(0.22, 0.04, prog);
      }
      if (this.cookFishBellyMat) {
        this.cookFishBellyMat.color.lerpColors(
          this.cookBellyRawColor,
          this.cookBellySearedColor,
          prog,
        );
      }
    } else if (this.cookTinMat) {
      this.cookTinMat.color.lerpColors(this.cookTinRawColor, this.cookTinWarmColor, prog);
    }

    this.cookRootGroup.visible = true;
    this.cookRootGroup.updateMatrixWorld(true);
    this.cookFoodAnchor.getWorldPosition(this.cookFoodWorldScratch);

    this.cookSteamPhase = (this.cookSteamPhase + dt * 0.72) % 1;
    const steamCount = this.cookSteamSprites.length;
    for (let i = 0; i < steamCount; i += 1) {
      const sp = (this.cookSteamPhase + i / steamCount) % 1;
      const sprite = this.cookSteamSprites[i];
      const mat = this.cookSteamMats[i];
      const riseY = 0.04 + sp * 0.48;
      const driftX = Math.sin(elapsedSeconds * 2.3 + i * 1.45) * (0.02 + sp * 0.065);
      const driftZ = Math.cos(elapsedSeconds * 1.95 + i * 1.8) * (0.02 + sp * 0.065);
      sprite.position.set(
        this.cookFoodWorldScratch.x + driftX,
        this.cookFoodWorldScratch.y + riseY,
        this.cookFoodWorldScratch.z + driftZ,
      );
      const scale = 0.09 + sp * 0.24;
      sprite.scale.set(scale, scale, 1);
      mat.opacity = Math.sin(sp * Math.PI) * THREE.MathUtils.lerp(0.18, 0.48, prog);
    }
    this.cookSteamGroup.visible = steamCount > 0;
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
    this.cancelCooking();
    this.cookRootGroup.removeFromParent();
    this.cookSteamGroup.removeFromParent();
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
    this.torchSlots.length = 0;
    this.cookSteamSprites.length = 0;
    this.cookSteamMats.length = 0;
    this.cookFishMat = null;
    this.cookFishBellyMat = null;
    this.cookTinMat = null;
    this.collisionWorldRef = null;

    this.pickupRingGeo = null;
    this.driftwoodRingMat = null;
    this.flintRingMat = null;
    this.activePreviewKind = null;
    this.ghostSolidMat = null;
    this.ghostRingMat = null;
    this.campfireGhostGroup = null;
    this.torchGhostGroup = null;
    this.emberTexture = null;
    this.stoneRingGeo = null;
    this.logsGeo = null;
    this.rusticLogGeo = null;
    this.coalGeo = null;
    this.outerFlameGeo = null;
    this.midFlameGeo = null;
    this.innerFlameGeo = null;
    this.glowDecalGeo = null;
    this.torchStandGeo = null;
    this.torchSmallOuterGeo = null;
    this.torchSmallInnerGeo = null;
    this.torchGlowDecalGeo = null;
    this.stoneRingMat = null;
    this.logsMat = null;
    this.rusticLogMat = null;
    this.torchStandMat = null;
    this.initialized = false;
  }

  private buildCookingMeshes(): void {
    const stickMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x735235,
        roughness: 0.88,
      }),
    );
    const tipCharMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b291a,
        roughness: 0.92,
      }),
    );

    const stickGeo = this.trackGeo(new THREE.CylinderGeometry(0.011, 0.015, 0.96, 8));
    stickGeo.rotateX(Math.PI / 2);
    const stickMesh = new THREE.Mesh(stickGeo, stickMat);
    stickMesh.position.set(0, 0, 0.38);
    stickMesh.castShadow = true;

    const tipGeo = this.trackGeo(new THREE.ConeGeometry(0.011, 0.09, 7));
    tipGeo.rotateX(Math.PI / 2);
    const tipMesh = new THREE.Mesh(tipGeo, tipCharMat);
    tipMesh.position.set(0, 0, 0.9);
    this.cookRootGroup.add(stickMesh, tipMesh);

    this.cookFoodSpinPivot.position.set(0, 0, 0.68);
    this.cookRootGroup.add(this.cookFoodSpinPivot);

    this.cookFoodAnchor.position.set(0, 0.05, 0);
    this.cookFoodSpinPivot.add(this.cookFoodAnchor);

    // 3D Fish Mesh impaled on skewer (lerps raw silver-blue -> golden-brown crust)
    this.cookFishMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x7ca9c6,
        roughness: 0.32,
        metalness: 0.22,
      }),
    );
    this.cookFishBellyMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xeef1f5,
        roughness: 0.42,
      }),
    );
    const fishFinMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc29b6b,
        roughness: 0.54,
        side: THREE.DoubleSide,
      }),
    );
    const fishEyeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x16181c,
        roughness: 0.25,
      }),
    );

    const bodyGeo = this.trackGeo(new THREE.SphereGeometry(0.088, 12, 10));
    bodyGeo.scale(0.55, 0.88, 1.85);
    const bodyMesh = new THREE.Mesh(bodyGeo, this.cookFishMat);
    bodyMesh.castShadow = true;

    const bellyGeo = this.trackGeo(new THREE.SphereGeometry(0.068, 10, 8));
    bellyGeo.scale(0.48, 0.62, 1.48);
    const bellyMesh = new THREE.Mesh(bellyGeo, this.cookFishBellyMat);
    bellyMesh.position.set(0, -0.022, 0.01);

    const tailGeo = this.trackGeo(new THREE.ConeGeometry(0.068, 0.125, 4));
    tailGeo.rotateX(Math.PI / 2);
    tailGeo.scale(0.22, 1.0, 1.0);
    const tailMesh = new THREE.Mesh(tailGeo, fishFinMat);
    tailMesh.position.set(0, 0, -0.18);

    const dorsalGeo = this.trackGeo(new THREE.ConeGeometry(0.048, 0.095, 4));
    dorsalGeo.scale(0.22, 1.0, 1.55);
    const dorsalMesh = new THREE.Mesh(dorsalGeo, fishFinMat);
    dorsalMesh.position.set(0, 0.088, -0.01);
    dorsalMesh.rotation.x = -0.3;

    const eyeGeo = this.trackGeo(new THREE.SphereGeometry(0.014, 6, 6));
    const eyeL = new THREE.Mesh(eyeGeo, fishEyeMat);
    eyeL.position.set(0.036, 0.022, 0.095);
    const eyeR = new THREE.Mesh(eyeGeo, fishEyeMat);
    eyeR.position.set(-0.036, 0.022, 0.095);

    this.cookFishGroup.add(bodyMesh, bellyMesh, tailMesh, dorsalMesh, eyeL, eyeR);
    this.cookFoodSpinPivot.add(this.cookFishGroup);

    // Compact metal campfire ration tin
    this.cookTinMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x8c978d,
        roughness: 0.42,
        metalness: 0.58,
      }),
    );
    const brothMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xa45e2b,
        emissive: 0x3b1a06,
        emissiveIntensity: 0.25,
        roughness: 0.28,
      }),
    );
    const tinGeo = this.trackGeo(new THREE.CylinderGeometry(0.068, 0.062, 0.095, 12));
    const tinMesh = new THREE.Mesh(tinGeo, this.cookTinMat);
    tinMesh.castShadow = true;
    const brothGeo = this.trackGeo(new THREE.CircleGeometry(0.062, 12));
    brothGeo.rotateX(-Math.PI / 2);
    const brothMesh = new THREE.Mesh(brothGeo, brothMat);
    brothMesh.position.y = 0.044;
    this.cookTinGroup.add(tinMesh, brothMesh);
    this.cookTinGroup.visible = false;
    this.cookFoodSpinPivot.add(this.cookTinGroup);

    // Rising translucent steam puffs (zero new WebGL lights)
    const steamTex = createSteamTexture();
    this.texturesToDispose.push(steamTex);
    const steamCount = 8;
    for (let i = 0; i < steamCount; i += 1) {
      const mat = this.trackMat(
        new THREE.SpriteMaterial({
          map: steamTex,
          color: 0xf4f7fb,
          transparent: true,
          opacity: 0,
          depthWrite: false,
        }),
      );
      const sprite = new THREE.Sprite(mat);
      sprite.renderOrder = 6;
      this.cookSteamMats.push(mat);
      this.cookSteamSprites.push(sprite);
      this.cookSteamGroup.add(sprite);
    }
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
      slot.glowDecal.scale.set(glowScale, 1, glowScale);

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

  private updateTorchSlots(
    elapsedSeconds: number,
    focusPos: THREE.Vector3,
    nightFactor: number,
  ): void {
    const fx = focusPos.x;
    const fz = focusPos.z;

    for (let i = 0; i < this.torchSlots.length; i += 1) {
      const slot = this.torchSlots[i];
      if (!slot.visible) {
        continue;
      }
      const dx = slot.x - fx;
      const dz = slot.z - fz;
      const distSq = dx * dx + dz * dz;
      const near = distSq <= FIRE_ANIMATE_DIST_SQ;
      slot.flameGroup.visible = near;
      if (!near) {
        slot.glowMat.opacity = THREE.MathUtils.lerp(0.16, 0.45, nightFactor);
        slot.haloMat.opacity = THREE.MathUtils.lerp(0.2, 0.46, nightFactor);
        slot.haloSprite.scale.set(0.95, 0.95, 1);
        continue;
      }

      const t = elapsedSeconds + slot.phaseOffset;
      const flickerA = 0.88 + 0.12 * Math.sin(t * 12.1) + 0.05 * Math.cos(t * 18.4);
      const flickerB = 0.9 + 0.1 * Math.sin(t * 14.3 + 0.9);
      const swayX = Math.sin(t * 5.6) * 0.09;
      const swayZ = Math.cos(t * 5.1 + 0.5) * 0.08;

      slot.outerFlame.scale.set(
        0.95 + 0.07 * flickerB,
        flickerA * 1.08,
        0.95 + 0.07 * flickerA,
      );
      slot.outerFlame.rotation.set(swayX, t * 0.65, swayZ);

      slot.innerFlame.scale.set(
        0.92 + 0.08 * flickerB,
        0.94 + 0.12 * flickerA,
        0.92 + 0.08 * flickerB,
      );
      slot.innerFlame.rotation.set(-swayZ * 0.6, -t * 0.85, swayX * 0.6);

      slot.outerFlameMat.opacity = THREE.MathUtils.clamp(
        0.62 + 0.14 * flickerA,
        0.46,
        0.84,
      );
      slot.innerFlameMat.opacity = THREE.MathUtils.clamp(
        0.84 + 0.12 * flickerB,
        0.7,
        0.98,
      );

      slot.haloMat.opacity =
        THREE.MathUtils.lerp(0.28, 0.72, nightFactor) * (0.9 + 0.1 * flickerA);
      const haloScale = 0.92 + 0.1 * flickerB;
      slot.haloSprite.scale.set(haloScale, haloScale, 1);

      const glowBoost = THREE.MathUtils.lerp(0.24, 0.68, nightFactor);
      slot.glowMat.opacity = glowBoost * (0.88 + 0.12 * flickerA);
      const glowScale = 0.96 + 0.08 * flickerB;
      slot.glowDecal.scale.set(glowScale, 1, glowScale);
    }
  }

  private buildResources(textures: ProceduralTextureLibrary): void {
    const emberTex = createEmberTexture();
    this.emberTexture = emberTex;
    this.texturesToDispose.push(emberTex);

    const pickupRingGeo = this.trackGeo(new THREE.RingGeometry(0.36, 0.5, 22));
    pickupRingGeo.rotateX(-Math.PI / 2);
    this.pickupRingGeo = pickupRingGeo;

    this.driftwoodRingMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffb44c,
        transparent: true,
        opacity: 0.42,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }),
    );

    this.flintRingMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x7ce8ff,
        transparent: true,
        opacity: 0.45,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }),
    );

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

    // Rustic sitting log resting beside every lit/placed campfire at local +Z (CAMPFIRE_LOG_DISTANCE)
    const rusticParts: THREE.BufferGeometry[] = [];
    const mainLog = new THREE.CylinderGeometry(0.145, 0.155, 1.12, 8);
    const mat4Log = new THREE.Matrix4();
    const posLog = new THREE.Vector3(0, 0.295, CAMPFIRE_LOG_DISTANCE);
    const quatLog = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI * 0.5));
    const sclLog = new THREE.Vector3(1, 1, 1);
    mat4Log.compose(posLog, quatLog, sclLog);
    pushTransformedPart(rusticParts, mainLog, mat4Log, 0x7c5838);
    mainLog.dispose();

    const chockGeo = new THREE.CylinderGeometry(0.085, 0.095, 0.34, 6);
    quatLog.setFromEuler(new THREE.Euler(Math.PI * 0.5, 0, 0));
    for (const cxOff of [-0.38, 0.38]) {
      posLog.set(cxOff, 0.11, CAMPFIRE_LOG_DISTANCE);
      mat4Log.compose(posLog, quatLog, sclLog);
      pushTransformedPart(rusticParts, chockGeo, mat4Log, 0x5c3e26);
    }
    chockGeo.dispose();

    this.rusticLogGeo = this.trackGeo(
      mergeAndDisposeParts(rusticParts, { keepColor: true, keepUv: true }),
    );
    this.rusticLogMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        map: textures.pierTimber.map,
        roughness: 0.93,
        flatShading: true,
      }),
    );

    // Coastal Trail Torch shared timber post + woven bamboo head basket (1 draw call + flame)
    const torchParts: THREE.BufferGeometry[] = [];
    const stakeGeo = new THREE.CylinderGeometry(0.032, 0.044, 1.12, 7);
    quatLog.identity();
    posLog.set(0, 0.56, 0);
    mat4Log.compose(posLog, quatLog, sclLog);
    pushTransformedPart(torchParts, stakeGeo, mat4Log, 0x6b4b2c);
    stakeGeo.dispose();

    const basketGeo = new THREE.CylinderGeometry(0.078, 0.045, 0.22, 7);
    posLog.set(0, 1.15, 0);
    mat4Log.compose(posLog, quatLog, sclLog);
    pushTransformedPart(torchParts, basketGeo, mat4Log, 0x9b7444);
    basketGeo.dispose();

    const cupGeo = new THREE.CylinderGeometry(0.056, 0.056, 0.04, 7);
    posLog.set(0, 1.255, 0);
    mat4Log.compose(posLog, quatLog, sclLog);
    pushTransformedPart(torchParts, cupGeo, mat4Log, 0x3b2416);
    cupGeo.dispose();

    this.torchStandGeo = this.trackGeo(
      mergeAndDisposeParts(torchParts, { keepColor: true, keepUv: true }),
    );
    this.torchStandMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        map: textures.pierTimber.map,
        roughness: 0.92,
        flatShading: true,
      }),
    );

    this.torchSmallOuterGeo = this.trackGeo(new THREE.ConeGeometry(0.095, 0.32, 6, 1));
    this.torchSmallOuterGeo.translate(0, 0.15, 0);

    this.torchSmallInnerGeo = this.trackGeo(new THREE.ConeGeometry(0.052, 0.21, 5, 1));
    this.torchSmallInnerGeo.translate(0, 0.10, 0);

    this.torchGlowDecalGeo = this.trackGeo(new THREE.PlaneGeometry(3.4, 3.4));
    this.torchGlowDecalGeo.rotateX(-Math.PI / 2);

    // 3D Ghost Placement Preview meshes (zero new WebGL PointLights)
    this.ghostSolidMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x2ee69c,
        transparent: true,
        opacity: 0.44,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    );
    this.ghostRingMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x2ee69c,
        transparent: true,
        opacity: 0.68,
        blending: THREE.AdditiveBlending,
        side: THREE.FrontSide,
        depthTest: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
        toneMapped: false,
      }),
    );

    const campfireGhostGroup = new THREE.Group();
    campfireGhostGroup.name = 'CampfirePlacementGhost';
    campfireGhostGroup.visible = false;
    campfireGhostGroup.renderOrder = 14;
    const cfGhostStones = new THREE.Mesh(this.stoneRingGeo, this.ghostSolidMat);
    const cfGhostLogs = new THREE.Mesh(this.logsGeo, this.ghostSolidMat);
    const cfGhostBench = new THREE.Mesh(this.rusticLogGeo, this.ghostSolidMat);
    const cfGhostFlame = new THREE.Mesh(this.outerFlameGeo, this.ghostSolidMat);
    cfGhostFlame.position.set(0, 0.14, 0);
    const cfGhostFootprintGeo = this.trackGeo(new THREE.RingGeometry(0.86, 0.98, 28));
    cfGhostFootprintGeo.rotateX(-Math.PI / 2);
    const cfGhostRing = new THREE.Mesh(cfGhostFootprintGeo, this.ghostRingMat);
    cfGhostRing.position.set(0, 0.04, 0);
    campfireGhostGroup.add(cfGhostStones, cfGhostLogs, cfGhostBench, cfGhostFlame, cfGhostRing);
    this.root.add(campfireGhostGroup);
    this.campfireGhostGroup = campfireGhostGroup;

    const torchGhostGroup = new THREE.Group();
    torchGhostGroup.name = 'TrailTorchPlacementGhost';
    torchGhostGroup.visible = false;
    torchGhostGroup.renderOrder = 14;
    const trGhostStand = new THREE.Mesh(this.torchStandGeo, this.ghostSolidMat);
    const trGhostFlame = new THREE.Mesh(this.torchSmallOuterGeo, this.ghostSolidMat);
    trGhostFlame.position.set(0, 1.24, 0);
    const trGhostFootprintGeo = this.trackGeo(new THREE.RingGeometry(0.42, 0.52, 24));
    trGhostFootprintGeo.rotateX(-Math.PI / 2);
    const trGhostRing = new THREE.Mesh(trGhostFootprintGeo, this.ghostRingMat);
    trGhostRing.position.set(0, 0.04, 0);
    torchGhostGroup.add(trGhostStand, trGhostFlame, trGhostRing);
    this.root.add(torchGhostGroup);
    this.torchGhostGroup = torchGhostGroup;
  }

  private buildMaterialPickups(): void {
    // 1. Driftwood Bundle Geometry (3 weathered driftwood branches tied together, ~1.35x scale for clear readability)
    const dwParts: THREE.BufferGeometry[] = [];
    const branchGeo = new THREE.CylinderGeometry(0.062, 0.076, 0.9, 6);
    const mat4 = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const euler = new THREE.Euler();
    const scl = new THREE.Vector3(1, 1, 1);

    const branchTransforms: ReadonlyArray<[number, number, number, number, number, number, number]> = [
      [0, 0.074, 0, 0.08, 0.12, Math.PI * 0.48, 0xd6b892],
      [0.03, 0.08, 0.12, -0.06, -0.22, Math.PI * 0.51, 0xc29e74],
      [-0.02, 0.16, 0.04, 0.14, 0.28, Math.PI * 0.45, 0xe3c7a2],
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
        roughness: 0.9,
        flatShading: true,
      }),
    );

    // 2. Flint Stone Cluster Geometry (3 crisp mineral nodules, ~1.45x scale for clear visibility)
    const flParts: THREE.BufferGeometry[] = [];
    const flintChip = new THREE.DodecahedronGeometry(0.19, 0);
    pos.set(0, 0.11, 0);
    euler.set(0.3, 0.2, 0.15);
    quat.setFromEuler(euler);
    scl.set(1.28, 0.78, 0.98);
    mat4.compose(pos, quat, scl);
    pushTransformedPart(flParts, flintChip, mat4, 0x5e7084);

    pos.set(0.19, 0.08, 0.11);
    euler.set(-0.2, 1.1, 0.4);
    quat.setFromEuler(euler);
    scl.set(0.84, 0.68, 0.9);
    mat4.compose(pos, quat, scl);
    pushTransformedPart(flParts, flintChip, mat4, 0x8198b0);

    pos.set(-0.14, 0.07, 0.14);
    euler.set(0.42, -0.65, -0.25);
    quat.setFromEuler(euler);
    scl.set(0.72, 0.62, 0.78);
    mat4.compose(pos, quat, scl);
    pushTransformedPart(flParts, flintChip, mat4, 0xa6bdd4);
    flintChip.dispose();

    const flintGeo = this.trackGeo(mergeAndDisposeParts(flParts, { keepColor: true }));
    const flintMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.46,
        metalness: 0.26,
        flatShading: true,
      }),
    );

    for (let i = 0; i < MATERIAL_PLACEMENTS.length; i += 1) {
      const spec = MATERIAL_PLACEMENTS[i];
      const y = this.getSurfaceY(spec.x, spec.z);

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

      const ringMat =
        spec.kind === 'driftwood' ? this.driftwoodRingMat : this.flintRingMat;
      const ringMesh = new THREE.Mesh(
        this.pickupRingGeo ?? undefined,
        ringMat ?? undefined,
      );
      ringMesh.position.set(0, 0.045, 0);
      ringMesh.visible = false;
      ringMesh.renderOrder = 12;
      group.add(ringMesh);

      this.root.add(group);

      this.materialEntries.push({
        spec,
        y,
        group,
        visualGroup,
        ringMesh,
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
      !this.rusticLogGeo ||
      !this.coalGeo ||
      !this.outerFlameGeo ||
      !this.midFlameGeo ||
      !this.innerFlameGeo ||
      !this.glowDecalGeo ||
      !this.stoneRingMat ||
      !this.logsMat ||
      !this.rusticLogMat ||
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

      const rusticLogMesh = new THREE.Mesh(this.rusticLogGeo, this.rusticLogMat);
      rusticLogMesh.castShadow = false;
      rusticLogMesh.receiveShadow = true;
      root.add(rusticLogMesh);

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
          side: THREE.FrontSide,
          depthTest: true,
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
          size: 0.052,
          transparent: true,
          opacity: 0.88,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          sizeAttenuation: true,
          toneMapped: false,
        }),
      );
      emberMat.customProgramCacheKey = () => 'campfire-ember-clamped-v1';
      emberMat.onBeforeCompile = (shader) => {
        shader.vertexShader = shader.vertexShader.replace(
          'if ( isPerspective ) gl_PointSize *= ( scale / - mvPosition.z );',
          'if ( isPerspective ) gl_PointSize = clamp(gl_PointSize * ( scale / max(1.15, - mvPosition.z) ), 1.5, scale * 0.022);',
        );
      };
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
        yaw: isShipwreckPit ? -0.55 : 0,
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

  private buildTorchSlots(textures: ProceduralTextureLibrary): void {
    if (
      !this.torchStandGeo ||
      !this.torchStandMat ||
      !this.torchSmallOuterGeo ||
      !this.torchSmallInnerGeo ||
      !this.torchGlowDecalGeo
    ) {
      return;
    }

    for (let i = 0; i < MAX_PLACED_TORCHES; i += 1) {
      const root = new THREE.Group();
      root.name = `CraftedTrailTorch_${i}`;
      root.visible = false;

      const standMesh = new THREE.Mesh(this.torchStandGeo, this.torchStandMat);
      standMesh.castShadow = false;
      standMesh.receiveShadow = true;
      root.add(standMesh);

      const flameGroup = new THREE.Group();
      flameGroup.position.set(0, 1.24, 0);

      const outerFlameMat = this.trackMat(
        new THREE.MeshBasicMaterial({
          color: 0xff6218,
          transparent: true,
          opacity: 0.72,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
          toneMapped: false,
        }),
      );
      const outerFlame = new THREE.Mesh(this.torchSmallOuterGeo, outerFlameMat);
      outerFlame.renderOrder = 10;

      const innerFlameMat = this.trackMat(
        new THREE.MeshBasicMaterial({
          color: 0xfff1ae,
          transparent: true,
          opacity: 0.9,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
          toneMapped: false,
        }),
      );
      const innerFlame = new THREE.Mesh(this.torchSmallInnerGeo, innerFlameMat);
      innerFlame.position.set(0, 0.02, 0);
      innerFlame.renderOrder = 11;

      flameGroup.add(outerFlame, innerFlame);
      root.add(flameGroup);

      const haloMat = this.trackMat(
        new THREE.SpriteMaterial({
          map: textures.radialGlow,
          color: 0xffa642,
          transparent: true,
          opacity: 0.45,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        }),
      );
      const haloSprite = new THREE.Sprite(haloMat);
      haloSprite.position.set(0, 1.38, 0);
      haloSprite.scale.set(0.95, 0.95, 1);
      haloSprite.renderOrder = 12;
      root.add(haloSprite);

      const glowMat = this.trackMat(
        new THREE.MeshBasicMaterial({
          map: textures.radialGlow,
          color: 0xff9238,
          transparent: true,
          opacity: 0.36,
          blending: THREE.AdditiveBlending,
          side: THREE.FrontSide,
          depthTest: true,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -4,
          polygonOffsetUnits: -4,
        }),
      );
      const glowDecal = new THREE.Mesh(this.torchGlowDecalGeo, glowMat);
      glowDecal.position.y = 0.03;
      glowDecal.renderOrder = 6;
      root.add(glowDecal);

      this.root.add(root);
      this.torchSlots.push({
        visible: false,
        x: 0,
        y: 0,
        z: 0,
        phaseOffset: i * 1.37,
        root,
        flameGroup,
        outerFlame,
        innerFlame,
        outerFlameMat,
        innerFlameMat,
        haloSprite,
        haloMat,
        glowDecal,
        glowMat,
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
