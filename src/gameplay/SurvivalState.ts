import type { TimePreset } from '../world/AtmosphereSystem';
import {
  BOAT_HOME_POSE,
  PLAYER_SPAWN,
  ROVER_HOME_POSE,
  type ZoneName,
  getZoneName,
} from '../world/Terrain';
import type { WeatherMode } from '../world/WeatherSystem';
import {
  clearSavedGame,
  loadSavedGame,
  MAX_PLACED_CAMPFIRES,
  MAX_PLACED_TORCHES,
  type MissionStage,
  type SavedCampfireCoords,
  type SavedGameData,
  type SavedTorchCoords,
  type WaypointCoords,
  writeSavedGame,
} from './SaveSystem';
import {
  CONSUMABLE_META,
  type ConsumableType,
  type CraftingMaterialType,
  getLoreNoteById,
  isLorePickupId,
  type LoreNoteDef,
  type PickupPlacement,
} from './SurvivalTypes';

const DEFAULT_STAMINA = 100;
const DEFAULT_HYDRATION = 92;
const DEFAULT_ENERGY = 90;
const DEFAULT_TORCH_BATTERY = 95;

const SPRINT_EXHAUST_RECOVERY_THRESHOLD = 20;
const AUTO_SAVE_INTERVAL_SECONDS = 12;
const POSITION_SAVE_INTERVAL_SECONDS = 4.0;
const POSITION_SAVE_MIN_DIST_SQ = 4.0;

const VALID_ZONES: ReadonlySet<string> = new Set<ZoneName>([
  'Harbor Pier',
  'Town Crossroads & Plaza',
  'Rainforest Valley & Bridge',
  'Radio Watchtower Ridge',
  'Lighthouse Headland',
  'Shipwreck Cove',
  'Coastal Shoreline',
]);

export interface SurvivalUpdateOptions {
  isSprinting: boolean;
  isMoving: boolean;
  isSwimming?: boolean;
  isSeated?: boolean;
  torchOn: boolean;
  playerX: number;
  playerZ: number;
  playerYaw: number;
  boatX?: number;
  boatZ?: number;
  boatYaw?: number;
  roverX?: number;
  roverZ?: number;
  roverYaw?: number;
  timePreset: TimePreset;
  timeOfDay: number;
}

export interface PickupCollectResult {
  isNew: boolean;
  loreNote?: LoreNoteDef;
}

export interface ConsumeResult {
  used: boolean;
  feedback: string;
}

export class SurvivalState {
  public stamina = DEFAULT_STAMINA;
  public hydration = DEFAULT_HYDRATION;
  public energy = DEFAULT_ENERGY;
  public torchBattery = DEFAULT_TORCH_BATTERY;

  public isSprintExhausted = false;
  public audioMuted = false;
  public hasLoadedSave = false;

  public playerX: number = PLAYER_SPAWN.x;
  public playerZ: number = PLAYER_SPAWN.z;
  public playerYaw: number = PLAYER_SPAWN.yaw;
  public hasSavedPosition = false;
  public boatX: number = BOAT_HOME_POSE.x;
  public boatZ: number = BOAT_HOME_POSE.z;
  public boatYaw: number = BOAT_HOME_POSE.yaw;
  public hasSavedBoatPose = false;
  public roverX: number = ROVER_HOME_POSE.x;
  public roverZ: number = ROVER_HOME_POSE.z;
  public roverYaw: number = ROVER_HOME_POSE.yaw;
  public hasSavedRoverPose = false;
  public torchOn = false;
  public timePreset: TimePreset = 'sunset';
  public timeOfDay = 0.5;
  public weatherMode: WeatherMode = 'clear';
  public waypoint: WaypointCoords | null = null;

  public readonly inventory: Record<ConsumableType, number> = {
    water: 0,
    ration: 0,
    battery: 0,
    medkit: 0,
    grilled_fish: 0,
  };

  public readonly materials: Record<CraftingMaterialType, number> = {
    driftwood: 0,
    flint: 0,
  };

  public readonly collectedIds = new Set<string>();
  public readonly gatheredMaterialIds = new Set<string>();
  public readonly placedCampfires: SavedCampfireCoords[] = [];
  public readonly placedTorches: SavedTorchCoords[] = [];
  public shipwreckPitLit = false;
  public readonly readNoteIds = new Set<string>();
  public readonly discoveredZones = new Set<ZoneName>(['Harbor Pier']);
  public missionStage: MissionStage = 1;
  public readonly collectedFuseIds = new Set<string>();
  public rescueCompleted = false;
  public safehouseLightsOn = true;
  public hasBunkerKeycard = false;
  public bunkerUnlocked = false;
  public bunkerDiscovered = false;
  public bunkerArchiveRead = false;
  public clinicLogRead = false;
  public hasFishingRod = false;
  public rawFishCount = 0;

  private dirty = false;
  private autoSaveTimer = 0;
  private lastSavedX: number = PLAYER_SPAWN.x;
  private lastSavedZ: number = PLAYER_SPAWN.z;
  private positionSaveTimer = 0;

  public loadFromStorage(): void {
    const saved = loadSavedGame();
    if (!saved) {
      this.hasLoadedSave = false;
      this.hasSavedBoatPose = false;
      this.boatX = BOAT_HOME_POSE.x;
      this.boatZ = BOAT_HOME_POSE.z;
      this.boatYaw = BOAT_HOME_POSE.yaw;
      this.hasSavedRoverPose = false;
      this.roverX = ROVER_HOME_POSE.x;
      this.roverZ = ROVER_HOME_POSE.z;
      this.roverYaw = ROVER_HOME_POSE.yaw;
      this.waypoint = null;
      this.missionStage = 1;
      this.collectedFuseIds.clear();
      this.rescueCompleted = false;
      this.inventory.grilled_fish = 0;
      this.materials.driftwood = 0;
      this.materials.flint = 0;
      this.gatheredMaterialIds.clear();
      this.placedCampfires.length = 0;
      this.placedTorches.length = 0;
      this.shipwreckPitLit = false;
      this.safehouseLightsOn = true;
      this.hasBunkerKeycard = false;
      this.bunkerUnlocked = false;
      this.bunkerDiscovered = false;
      this.bunkerArchiveRead = false;
      this.clinicLogRead = false;
      this.hasFishingRod = false;
      this.rawFishCount = 0;
      return;
    }

    this.hasLoadedSave = true;
    this.stamina = saved.stamina;
    this.hydration = saved.hydration;
    this.energy = saved.energy;
    this.torchBattery = saved.torchBattery;
    this.isSprintExhausted = this.stamina < SPRINT_EXHAUST_RECOVERY_THRESHOLD && this.stamina <= 0.5;
    this.audioMuted = saved.audioMuted;

    if (saved.playerX !== undefined && saved.playerZ !== undefined) {
      this.playerX = saved.playerX;
      this.playerZ = saved.playerZ;
      this.hasSavedPosition = true;
      this.lastSavedX = saved.playerX;
      this.lastSavedZ = saved.playerZ;
    } else {
      this.playerX = PLAYER_SPAWN.x;
      this.playerZ = PLAYER_SPAWN.z;
      this.hasSavedPosition = false;
      this.lastSavedX = PLAYER_SPAWN.x;
      this.lastSavedZ = PLAYER_SPAWN.z;
    }

    this.playerYaw = saved.playerYaw ?? PLAYER_SPAWN.yaw;

    if (saved.boatX !== undefined && saved.boatZ !== undefined) {
      this.boatX = saved.boatX;
      this.boatZ = saved.boatZ;
      this.boatYaw = saved.boatYaw ?? BOAT_HOME_POSE.yaw;
      this.hasSavedBoatPose = true;
    } else {
      this.boatX = BOAT_HOME_POSE.x;
      this.boatZ = BOAT_HOME_POSE.z;
      this.boatYaw = BOAT_HOME_POSE.yaw;
      this.hasSavedBoatPose = false;
    }

    if (saved.roverX !== undefined && saved.roverZ !== undefined) {
      this.roverX = saved.roverX;
      this.roverZ = saved.roverZ;
      this.roverYaw = saved.roverYaw ?? ROVER_HOME_POSE.yaw;
      this.hasSavedRoverPose = true;
    } else {
      this.roverX = ROVER_HOME_POSE.x;
      this.roverZ = ROVER_HOME_POSE.z;
      this.roverYaw = ROVER_HOME_POSE.yaw;
      this.hasSavedRoverPose = false;
    }

    this.torchOn = saved.torchOn ?? false;
    this.timePreset = saved.timePreset ?? 'sunset';
    this.timeOfDay = saved.timeOfDay ?? 0.5;
    this.weatherMode = saved.weatherMode ?? 'clear';
    this.waypoint = saved.waypoint ? { x: saved.waypoint.x, z: saved.waypoint.z } : null;

    this.inventory.water = saved.inventory.water;
    this.inventory.ration = saved.inventory.ration;
    this.inventory.battery = saved.inventory.battery;
    this.inventory.medkit = saved.inventory.medkit;
    this.inventory.grilled_fish = saved.inventory.grilled_fish;

    this.collectedIds.clear();
    for (let i = 0; i < saved.collectedIds.length; i += 1) {
      this.collectedIds.add(saved.collectedIds[i]);
    }

    this.readNoteIds.clear();
    for (let i = 0; i < saved.readNoteIds.length; i += 1) {
      this.readNoteIds.add(saved.readNoteIds[i]);
    }

    this.discoveredZones.clear();
    this.discoveredZones.add('Harbor Pier');
    for (let i = 0; i < saved.discoveredZones.length; i += 1) {
      const zone = saved.discoveredZones[i];
      if (VALID_ZONES.has(zone)) {
        this.discoveredZones.add(zone as ZoneName);
      }
    }

    this.collectedFuseIds.clear();
    if (saved.mission) {
      this.missionStage = saved.mission.stage;
      this.rescueCompleted = saved.mission.rescueCompleted;
      for (let i = 0; i < saved.mission.collectedFuseIds.length; i += 1) {
        this.collectedFuseIds.add(saved.mission.collectedFuseIds[i]);
      }
    } else {
      this.missionStage = 1;
      this.rescueCompleted = false;
    }

    this.materials.driftwood = saved.materials?.driftwood ?? 0;
    this.materials.flint = saved.materials?.flint ?? 0;
    this.gatheredMaterialIds.clear();
    if (saved.gatheredMaterialIds) {
      for (let i = 0; i < saved.gatheredMaterialIds.length; i += 1) {
        this.gatheredMaterialIds.add(saved.gatheredMaterialIds[i]);
      }
    }
    this.placedCampfires.length = 0;
    if (saved.campfires) {
      for (let i = 0; i < saved.campfires.length && i < MAX_PLACED_CAMPFIRES; i += 1) {
        const cf = saved.campfires[i];
        const entry: SavedCampfireCoords = { x: cf.x, z: cf.z };
        if (typeof cf.y === 'number' && Number.isFinite(cf.y)) {
          entry.y = cf.y;
        }
        if (typeof cf.yaw === 'number' && Number.isFinite(cf.yaw)) {
          entry.yaw = cf.yaw;
        }
        this.placedCampfires.push(entry);
      }
    }
    this.placedTorches.length = 0;
    if (saved.torches) {
      for (let i = 0; i < saved.torches.length && i < MAX_PLACED_TORCHES; i += 1) {
        const tr = saved.torches[i];
        const entry: SavedTorchCoords = { x: tr.x, z: tr.z };
        if (typeof tr.y === 'number' && Number.isFinite(tr.y)) {
          entry.y = tr.y;
        }
        this.placedTorches.push(entry);
      }
    }
    this.shipwreckPitLit = saved.shipwreckPitLit === true;
    this.safehouseLightsOn = saved.safehouseLightsOn ?? true;
    this.hasBunkerKeycard = saved.hasBunkerKeycard === true;
    this.bunkerUnlocked = saved.bunkerUnlocked === true;
    this.bunkerDiscovered = saved.bunkerDiscovered === true || this.bunkerUnlocked;
    this.bunkerArchiveRead = saved.bunkerArchiveRead === true;
    this.clinicLogRead = saved.clinicLogRead === true;
    this.hasFishingRod = saved.hasFishingRod === true;
    this.rawFishCount = saved.rawFishCount ?? 0;

    this.dirty = false;
    this.autoSaveTimer = 0;
    this.positionSaveTimer = 0;
  }

  public saveNow(): void {
    const payload: SavedGameData = {
      version: 1,
      stamina: Math.round(this.stamina * 10) / 10,
      hydration: Math.round(this.hydration * 10) / 10,
      energy: Math.round(this.energy * 10) / 10,
      torchBattery: Math.round(this.torchBattery * 10) / 10,
      inventory: {
        water: this.inventory.water,
        ration: this.inventory.ration,
        battery: this.inventory.battery,
        medkit: this.inventory.medkit,
        grilled_fish: this.inventory.grilled_fish,
      },
      collectedIds: Array.from(this.collectedIds),
      readNoteIds: Array.from(this.readNoteIds),
      discoveredZones: Array.from(this.discoveredZones),
      audioMuted: this.audioMuted,
      playerX: Math.round(this.playerX * 100) / 100,
      playerZ: Math.round(this.playerZ * 100) / 100,
      playerYaw: Math.round(this.playerYaw * 1000) / 1000,
      boatX: Math.round(this.boatX * 100) / 100,
      boatZ: Math.round(this.boatZ * 100) / 100,
      boatYaw: Math.round(this.boatYaw * 1000) / 1000,
      roverX: Math.round(this.roverX * 100) / 100,
      roverZ: Math.round(this.roverZ * 100) / 100,
      roverYaw: Math.round(this.roverYaw * 1000) / 1000,
      torchOn: this.torchOn,
      timePreset: this.timePreset,
      timeOfDay: Math.round(this.timeOfDay * 10000) / 10000,
      weatherMode: this.weatherMode,
      waypoint: this.waypoint
        ? {
            x: Math.round(this.waypoint.x * 10) / 10,
            z: Math.round(this.waypoint.z * 10) / 10,
          }
        : null,
      mission: {
        stage: this.missionStage,
        collectedFuseIds: Array.from(this.collectedFuseIds),
        rescueCompleted: this.rescueCompleted,
      },
      materials: {
        driftwood: this.materials.driftwood,
        flint: this.materials.flint,
      },
      gatheredMaterialIds: Array.from(this.gatheredMaterialIds),
      campfires: this.placedCampfires.map((cf) => {
        const out: SavedCampfireCoords = {
          x: Math.round(cf.x * 100) / 100,
          z: Math.round(cf.z * 100) / 100,
        };
        if (typeof cf.y === 'number' && Number.isFinite(cf.y)) {
          out.y = Math.round(cf.y * 100) / 100;
        }
        if (typeof cf.yaw === 'number' && Number.isFinite(cf.yaw)) {
          out.yaw = Math.round(cf.yaw * 1000) / 1000;
        }
        return out;
      }),
      shipwreckPitLit: this.shipwreckPitLit,
      torches: this.placedTorches.map((tr) => {
        const out: SavedTorchCoords = {
          x: Math.round(tr.x * 100) / 100,
          z: Math.round(tr.z * 100) / 100,
        };
        if (typeof tr.y === 'number' && Number.isFinite(tr.y)) {
          out.y = Math.round(tr.y * 100) / 100;
        }
        return out;
      }),
      safehouseLightsOn: this.safehouseLightsOn,
      hasBunkerKeycard: this.hasBunkerKeycard,
      bunkerUnlocked: this.bunkerUnlocked,
      bunkerDiscovered: this.bunkerDiscovered,
      bunkerArchiveRead: this.bunkerArchiveRead,
      clinicLogRead: this.clinicLogRead,
      hasFishingRod: this.hasFishingRod,
      rawFishCount: this.rawFishCount,
    };

    writeSavedGame(payload);
    this.hasLoadedSave = true;
    this.lastSavedX = this.playerX;
    this.lastSavedZ = this.playerZ;
    this.positionSaveTimer = 0;
    this.autoSaveTimer = 0;
    this.dirty = false;
  }

  public canSprint(): boolean {
    return !this.isSprintExhausted && this.stamina > 0.5;
  }

  public update(deltaSeconds: number, opts: SurvivalUpdateOptions): void {
    const dt = Math.min(Math.max(deltaSeconds, 0), 0.1);
    if (dt <= 0) {
      return;
    }

    this.playerX = opts.playerX;
    this.playerZ = opts.playerZ;
    this.playerYaw = opts.playerYaw;
    if (opts.boatX !== undefined && opts.boatZ !== undefined) {
      this.boatX = opts.boatX;
      this.boatZ = opts.boatZ;
    }
    if (opts.boatYaw !== undefined) {
      this.boatYaw = opts.boatYaw;
    }
    if (opts.roverX !== undefined && opts.roverZ !== undefined) {
      this.roverX = opts.roverX;
      this.roverZ = opts.roverZ;
    }
    if (opts.roverYaw !== undefined) {
      this.roverYaw = opts.roverYaw;
    }
    this.torchOn = opts.torchOn;
    this.timePreset = opts.timePreset;
    this.timeOfDay = opts.timeOfDay;

    const prevStamina = this.stamina;
    const prevHydration = this.hydration;
    const prevEnergy = this.energy;
    const prevBattery = this.torchBattery;

    // Stamina: calm swimming uses 0 stamina; Sprint (land or freestyle swim) drains gently
    if (opts.isSprinting && opts.isMoving) {
      const drainRate = opts.isSwimming ? 9.5 : 12.5;
      this.stamina = Math.max(0, this.stamina - drainRate * dt);
      if (this.stamina <= 0.01) {
        this.stamina = 0;
        this.isSprintExhausted = true;
      }
    } else {
      let regenScale = 1.0;
      if (this.hydration < 15) {
        regenScale *= 0.85;
      }
      if (this.energy < 15) {
        regenScale *= 0.85;
      }
      regenScale = Math.max(0.65, regenScale);

      const baseRegen = opts.isSeated ? 28.0 : opts.isMoving ? 14.0 : 22.0;
      this.stamina = Math.min(100, this.stamina + baseRegen * regenScale * dt);
      if (this.isSprintExhausted && this.stamina >= SPRINT_EXHAUST_RECOVERY_THRESHOLD) {
        this.isSprintExhausted = false;
      }
    }

    // Hydration & Energy: very relaxed, non-punishing open-world drain
    const restScale = opts.isSeated ? 0.5 : 1.0;
    const hydrationDrain = (opts.isSprinting && opts.isMoving ? 0.22 : 0.14) * restScale;
    const energyDrain = (opts.isSprinting && opts.isMoving ? 0.16 : 0.1) * restScale;
    this.hydration = Math.max(0, this.hydration - hydrationDrain * dt);
    this.energy = Math.max(0, this.energy - energyDrain * dt);

    // Torch battery: drains slowly while active (dims to emergency beam at 0%)
    if (opts.torchOn) {
      this.torchBattery = Math.max(0, this.torchBattery - 0.45 * dt);
    }

    if (
      Math.abs(this.stamina - prevStamina) > 1e-4 ||
      Math.abs(this.hydration - prevHydration) > 1e-4 ||
      Math.abs(this.energy - prevEnergy) > 1e-4 ||
      Math.abs(this.torchBattery - prevBattery) > 1e-4
    ) {
      this.dirty = true;
    }

    this.positionSaveTimer = Math.min(
      POSITION_SAVE_INTERVAL_SECONDS,
      this.positionSaveTimer + dt,
    );
    if (this.positionSaveTimer >= POSITION_SAVE_INTERVAL_SECONDS) {
      const dx = this.playerX - this.lastSavedX;
      const dz = this.playerZ - this.lastSavedZ;
      if (dx * dx + dz * dz > POSITION_SAVE_MIN_DIST_SQ) {
        this.saveNow();
        return;
      }
    }

    if (this.dirty) {
      this.autoSaveTimer += dt;
      if (this.autoSaveTimer >= AUTO_SAVE_INTERVAL_SECONDS) {
        this.saveNow();
      }
    }
  }

  public collectPickup(pickup: PickupPlacement): PickupCollectResult {
    if (this.collectedIds.has(pickup.id)) {
      return {
        isNew: false,
        loreNote: pickup.kind === 'lore' ? getLoreNoteById(pickup.loreId) : undefined,
      };
    }

    this.collectedIds.add(pickup.id);

    if (pickup.kind === 'lore') {
      const loreNote = getLoreNoteById(pickup.loreId);
      if (loreNote) {
        this.readNoteIds.add(loreNote.id);
      }
      this.saveNow();
      return { isNew: true, loreNote };
    }

    this.inventory[pickup.kind] += 1;
    this.saveNow();
    return { isNew: true };
  }

  public useConsumable(type: ConsumableType): ConsumeResult {
    if (this.inventory[type] <= 0) {
      return { used: false, feedback: 'None remaining in pack.' };
    }

    const meta = CONSUMABLE_META[type];
    const needsHydration = meta.hydrationDelta > 0 && this.hydration < 99.5;
    const needsEnergy = meta.energyDelta > 0 && this.energy < 99.5;
    const needsStamina =
      meta.staminaDelta > 0 && (this.stamina < 99.5 || this.isSprintExhausted);
    const needsBattery = meta.batteryDelta > 0 && this.torchBattery < 99.5;

    if (!needsHydration && !needsEnergy && !needsStamina && !needsBattery) {
      if (type === 'battery') {
        return { used: false, feedback: 'Torch battery is already full.' };
      }
      return { used: false, feedback: 'Already topped up!' };
    }

    this.inventory[type] -= 1;
    this.hydration = Math.min(100, this.hydration + meta.hydrationDelta);
    this.energy = Math.min(100, this.energy + meta.energyDelta);
    this.stamina = Math.min(100, this.stamina + meta.staminaDelta);
    this.torchBattery = Math.min(100, this.torchBattery + meta.batteryDelta);

    if (this.isSprintExhausted && this.stamina >= SPRINT_EXHAUST_RECOVERY_THRESHOLD) {
      this.isSprintExhausted = false;
    }

    this.saveNow();
    return {
      used: true,
      feedback: `${meta.icon} Used ${meta.name} (${meta.shortEffect})`,
    };
  }

  public getTotalSupplyCount(): number {
    return (
      this.inventory.water +
      this.inventory.ration +
      this.inventory.battery +
      this.inventory.medkit +
      this.inventory.grilled_fish
    );
  }

  public getTotalBagItemCount(): number {
    return (
      this.getTotalSupplyCount() +
      this.materials.driftwood +
      this.materials.flint +
      this.rawFishCount
    );
  }

  public canCraftFishingRod(): boolean {
    return !this.hasFishingRod && this.materials.driftwood >= 1;
  }

  public craftFishingRod(): boolean {
    if (!this.canCraftFishingRod()) {
      return false;
    }
    this.materials.driftwood -= 1;
    this.hasFishingRod = true;
    this.saveNow();
    return true;
  }

  public addRawFish(count = 1): void {
    if (count <= 0 || !Number.isFinite(count)) {
      return;
    }
    this.rawFishCount += Math.floor(count);
    this.saveNow();
  }

  public grillRawFish(): { ok: boolean; feedback: string } {
    if (this.rawFishCount <= 0) {
      return {
        ok: false,
        feedback: 'No Raw Island Fish in pack — catch fish near water first!',
      };
    }
    this.rawFishCount -= 1;
    this.inventory.grilled_fish += 1;
    this.saveNow();
    return {
      ok: true,
      feedback: '🍖 Grilled Fresh Island Fish! (+1 Grilled Island Fish in Supplies)',
    };
  }

  public collectCraftingMaterial(id: string, kind: CraftingMaterialType): boolean {
    if (this.gatheredMaterialIds.has(id)) {
      return false;
    }
    this.gatheredMaterialIds.add(id);
    this.materials[kind] += 1;
    this.saveNow();
    return true;
  }

  public canCraftCampfire(): boolean {
    return (
      this.materials.driftwood >= 1 &&
      this.materials.flint >= 1 &&
      this.placedCampfires.length < MAX_PLACED_CAMPFIRES
    );
  }

  public placeCampfire(x: number, y: number, z: number, yaw = 0): boolean {
    if (
      !this.canCraftCampfire() ||
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(z)
    ) {
      return false;
    }
    this.materials.driftwood -= 1;
    this.materials.flint -= 1;
    this.placedCampfires.push({ x, y, z, yaw: Number.isFinite(yaw) ? yaw : 0 });
    this.saveNow();
    return true;
  }

  public removePlacedCampfire(placedIndex: number): boolean {
    if (placedIndex < 0 || placedIndex >= this.placedCampfires.length) {
      return false;
    }
    this.placedCampfires.splice(placedIndex, 1);
    this.materials.driftwood += 1;
    this.saveNow();
    return true;
  }

  public canCraftTrailTorch(): boolean {
    return (
      this.materials.driftwood >= 1 &&
      this.placedTorches.length < MAX_PLACED_TORCHES
    );
  }

  public placeTrailTorch(x: number, y: number, z: number): boolean {
    if (
      !this.canCraftTrailTorch() ||
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(z)
    ) {
      return false;
    }
    this.materials.driftwood -= 1;
    this.placedTorches.push({ x, y, z });
    this.saveNow();
    return true;
  }

  public respawnWildMaterials(): number {
    const prevCount = this.gatheredMaterialIds.size;
    if (prevCount === 0) {
      return 0;
    }
    this.gatheredMaterialIds.clear();
    this.dirty = true;
    return prevCount;
  }

  public canLightShipwreckPit(): boolean {
    return (
      !this.shipwreckPitLit &&
      this.materials.driftwood >= 1 &&
      this.materials.flint >= 1
    );
  }

  public lightShipwreckPit(): boolean {
    if (!this.canLightShipwreckPit()) {
      return false;
    }
    this.materials.driftwood -= 1;
    this.materials.flint -= 1;
    this.shipwreckPitLit = true;
    this.saveNow();
    return true;
  }

  public cookOrWarmAtCampfire(): {
    ok: boolean;
    consumed: 'ration' | 'water' | null;
    feedback: string;
  } {
    if (
      this.energy >= 99.5 &&
      this.hydration >= 99.5 &&
      this.stamina >= 99.5 &&
      !this.isSprintExhausted
    ) {
      return { ok: false, consumed: null, feedback: 'Already warm and rested!' };
    }

    if (this.inventory.ration > 0) {
      this.inventory.ration -= 1;
      this.energy = Math.min(100, this.energy + 65);
      this.hydration = Math.min(100, this.hydration + 50);
      this.stamina = 100;
      this.isSprintExhausted = false;
      this.saveNow();
      return {
        ok: true,
        consumed: 'ration',
        feedback: '🍲 Cooked Hot Ration (+65% Energy, +50% Hydration, Full Stamina)',
      };
    }

    if (this.inventory.water > 0) {
      this.inventory.water -= 1;
      this.energy = Math.min(100, this.energy + 65);
      this.hydration = Math.min(100, this.hydration + 50);
      this.stamina = 100;
      this.isSprintExhausted = false;
      this.saveNow();
      return {
        ok: true,
        consumed: 'water',
        feedback: '🍲 Boiled Warm Brew (+65% Energy, +50% Hydration, Full Stamina)',
      };
    }

    this.energy = Math.min(100, this.energy + 35);
    this.hydration = Math.min(100, this.hydration + 20);
    this.stamina = 100;
    this.isSprintExhausted = false;
    this.saveNow();
    return {
      ok: true,
      consumed: null,
      feedback: '🔥 Warmed by the Campfire (+35% Energy, +20% Hydration, Full Stamina)',
    };
  }

  public applySleepUntilMorning(): void {
    this.stamina = 100;
    this.isSprintExhausted = false;
    this.energy = Math.min(100, this.energy + 40);
  }

  public getReadNoteCount(): number {
    return this.readNoteIds.size;
  }

  public getScavengedSupplyCount(): number {
    let count = 0;
    for (const id of this.collectedIds) {
      if (!isLorePickupId(id)) {
        count += 1;
      }
    }
    return count;
  }

  public getDiscoveredNamedZoneCount(): number {
    let count = 0;
    for (const zone of this.discoveredZones) {
      if (zone !== 'Coastal Shoreline') {
        count += 1;
      }
    }
    return count;
  }

  public collectRelayFuse(fuseId: string): {
    isNew: boolean;
    totalCollected: number;
    stageAdvanced: boolean;
  } {
    if (this.collectedFuseIds.has(fuseId)) {
      return {
        isNew: false,
        totalCollected: this.collectedFuseIds.size,
        stageAdvanced: false,
      };
    }

    this.collectedFuseIds.add(fuseId);
    const totalCollected = this.collectedFuseIds.size;
    let stageAdvanced = false;
    if (totalCollected >= 3 && this.missionStage < 2) {
      this.missionStage = 2;
      stageAdvanced = true;
    }
    this.saveNow();
    return {
      isNew: true,
      totalCollected,
      stageAdvanced,
    };
  }

  public advanceMissionStage(targetStage: MissionStage): boolean {
    if (targetStage <= this.missionStage) {
      return false;
    }
    this.missionStage = targetStage;
    this.saveNow();
    return true;
  }

  public markRescueCompleted(): void {
    const changed = !this.rescueCompleted || this.missionStage < 5;
    if (this.missionStage < 5) {
      this.missionStage = 5;
    }
    this.rescueCompleted = true;
    if (changed) {
      this.saveNow();
    }
  }

  public markZoneDiscovered(zone: ZoneName): void {
    if (zone === 'Coastal Shoreline' || this.discoveredZones.has(zone)) {
      return;
    }
    this.discoveredZones.add(zone);
    this.saveNow();
  }

  public setAudioMuted(muted: boolean): void {
    if (this.audioMuted === muted) {
      return;
    }
    this.audioMuted = muted;
    this.saveNow();
  }

  public setTimePreset(preset: TimePreset, timeOfDay?: number): void {
    this.timePreset = preset;
    if (timeOfDay !== undefined && Number.isFinite(timeOfDay)) {
      this.timeOfDay = ((timeOfDay % 1) + 1) % 1;
    }
    this.saveNow();
  }

  public setTorchOn(enabled: boolean): void {
    if (this.torchOn === enabled) {
      return;
    }
    this.torchOn = enabled;
    this.saveNow();
  }

  public setWeatherMode(mode: WeatherMode): void {
    if (this.weatherMode === mode) {
      return;
    }
    this.weatherMode = mode;
    this.saveNow();
  }

  public setWaypoint(x: number, z: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(z)) {
      return;
    }
    this.waypoint = {
      x: Math.max(-240, Math.min(240, x)),
      z: Math.max(-240, Math.min(240, z)),
    };
    this.saveNow();
  }

  public clearWaypoint(): void {
    if (this.waypoint === null) {
      return;
    }
    this.waypoint = null;
    this.saveNow();
  }

  public toggleSafehouseLights(): boolean {
    this.safehouseLightsOn = !this.safehouseLightsOn;
    this.saveNow();
    return this.safehouseLightsOn;
  }

  public collectBunkerKeycard(): boolean {
    if (this.hasBunkerKeycard) {
      return false;
    }
    this.hasBunkerKeycard = true;
    this.saveNow();
    return true;
  }

  public markBunkerDiscovered(): boolean {
    if (this.bunkerDiscovered) {
      return false;
    }
    this.bunkerDiscovered = true;
    this.saveNow();
    return true;
  }

  public unlockSignalBunker(): boolean {
    if (this.bunkerUnlocked) {
      return false;
    }
    this.bunkerUnlocked = true;
    this.bunkerDiscovered = true;
    this.saveNow();
    return true;
  }

  public markBunkerArchiveRead(): boolean {
    if (this.bunkerArchiveRead) {
      return false;
    }
    this.bunkerArchiveRead = true;
    this.saveNow();
    return true;
  }

  public markClinicLogRead(): boolean {
    if (this.clinicLogRead) {
      return false;
    }
    this.clinicLogRead = true;
    this.saveNow();
    return true;
  }

  public restAndRecoverAtClinic(): boolean {
    const didRecover =
      this.energy < 99.5 || this.stamina < 99.5 || this.isSprintExhausted;
    this.energy = 100;
    this.stamina = 100;
    this.isSprintExhausted = false;
    this.saveNow();
    return didRecover;
  }

  public isSignalBunkerVisibleOnMap(): boolean {
    return (
      this.bunkerDiscovered ||
      this.hasBunkerKeycard ||
      this.bunkerUnlocked ||
      this.readNoteIds.has('note_watchtower')
    );
  }

  public getSavedZoneName(): ZoneName {
    return getZoneName(this.playerX, this.playerZ);
  }

  public resetProgress(): void {
    clearSavedGame();
    this.stamina = DEFAULT_STAMINA;
    this.hydration = DEFAULT_HYDRATION;
    this.energy = DEFAULT_ENERGY;
    this.torchBattery = DEFAULT_TORCH_BATTERY;
    this.isSprintExhausted = false;

    this.playerX = PLAYER_SPAWN.x;
    this.playerZ = PLAYER_SPAWN.z;
    this.playerYaw = PLAYER_SPAWN.yaw;
    this.lastSavedX = PLAYER_SPAWN.x;
    this.lastSavedZ = PLAYER_SPAWN.z;
    this.hasSavedPosition = false;
    this.boatX = BOAT_HOME_POSE.x;
    this.boatZ = BOAT_HOME_POSE.z;
    this.boatYaw = BOAT_HOME_POSE.yaw;
    this.hasSavedBoatPose = false;
    this.roverX = ROVER_HOME_POSE.x;
    this.roverZ = ROVER_HOME_POSE.z;
    this.roverYaw = ROVER_HOME_POSE.yaw;
    this.hasSavedRoverPose = false;
    this.torchOn = false;
    this.timePreset = 'sunset';
    this.timeOfDay = 0.5;
    this.weatherMode = 'clear';
    this.waypoint = null;

    this.inventory.water = 0;
    this.inventory.ration = 0;
    this.inventory.battery = 0;
    this.inventory.medkit = 0;
    this.inventory.grilled_fish = 0;

    this.materials.driftwood = 0;
    this.materials.flint = 0;
    this.gatheredMaterialIds.clear();
    this.placedCampfires.length = 0;
    this.placedTorches.length = 0;
    this.shipwreckPitLit = false;

    this.collectedIds.clear();
    this.readNoteIds.clear();
    this.discoveredZones.clear();
    this.discoveredZones.add('Harbor Pier');
    this.missionStage = 1;
    this.collectedFuseIds.clear();
    this.rescueCompleted = false;
    this.safehouseLightsOn = true;
    this.hasBunkerKeycard = false;
    this.bunkerUnlocked = false;
    this.bunkerDiscovered = false;
    this.bunkerArchiveRead = false;
    this.clinicLogRead = false;
    this.hasFishingRod = false;
    this.rawFishCount = 0;

    this.dirty = false;
    this.autoSaveTimer = 0;
    this.positionSaveTimer = 0;
    this.saveNow();
  }
}
