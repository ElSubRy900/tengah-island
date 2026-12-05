import type { ZoneName } from '../world/Terrain';
import {
  clearSavedGame,
  loadSavedGame,
  type SavedGameData,
  writeSavedGame,
} from './SaveSystem';
import {
  CONSUMABLE_META,
  type ConsumableType,
  getLoreNoteById,
  type LoreNoteDef,
  type PickupPlacement,
} from './SurvivalTypes';

const DEFAULT_STAMINA = 100;
const DEFAULT_HYDRATION = 92;
const DEFAULT_ENERGY = 90;
const DEFAULT_TORCH_BATTERY = 95;

const SPRINT_EXHAUST_RECOVERY_THRESHOLD = 20;
const AUTO_SAVE_INTERVAL_SECONDS = 12;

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
  torchOn: boolean;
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

  public readonly inventory: Record<ConsumableType, number> = {
    water: 0,
    ration: 0,
    battery: 0,
    medkit: 0,
  };

  public readonly collectedIds = new Set<string>();
  public readonly readNoteIds = new Set<string>();
  public readonly discoveredZones = new Set<ZoneName>(['Harbor Pier']);

  private dirty = false;
  private autoSaveTimer = 0;

  public loadFromStorage(): void {
    const saved = loadSavedGame();
    if (!saved) {
      return;
    }

    this.stamina = saved.stamina;
    this.hydration = saved.hydration;
    this.energy = saved.energy;
    this.torchBattery = saved.torchBattery;
    this.isSprintExhausted = this.stamina < SPRINT_EXHAUST_RECOVERY_THRESHOLD && this.stamina <= 0.5;
    this.audioMuted = saved.audioMuted;

    this.inventory.water = saved.inventory.water;
    this.inventory.ration = saved.inventory.ration;
    this.inventory.battery = saved.inventory.battery;
    this.inventory.medkit = saved.inventory.medkit;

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

    this.dirty = false;
    this.autoSaveTimer = 0;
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
      },
      collectedIds: Array.from(this.collectedIds),
      readNoteIds: Array.from(this.readNoteIds),
      discoveredZones: Array.from(this.discoveredZones),
      audioMuted: this.audioMuted,
    };

    writeSavedGame(payload);
    this.dirty = false;
    this.autoSaveTimer = 0;
  }

  public canSprint(): boolean {
    return !this.isSprintExhausted && this.stamina > 0.5;
  }

  public update(deltaSeconds: number, opts: SurvivalUpdateOptions): void {
    const dt = Math.min(Math.max(deltaSeconds, 0), 0.1);
    if (dt <= 0) {
      return;
    }

    const prevStamina = this.stamina;
    const prevHydration = this.hydration;
    const prevEnergy = this.energy;
    const prevBattery = this.torchBattery;

    // Stamina: gentle sprint drain + smooth walk/idle recovery
    if (opts.isSprinting && opts.isMoving) {
      this.stamina = Math.max(0, this.stamina - 12.5 * dt);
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

      const baseRegen = opts.isMoving ? 14.0 : 22.0;
      this.stamina = Math.min(100, this.stamina + baseRegen * regenScale * dt);
      if (this.isSprintExhausted && this.stamina >= SPRINT_EXHAUST_RECOVERY_THRESHOLD) {
        this.isSprintExhausted = false;
      }
    }

    // Hydration & Energy: very relaxed, non-punishing open-world drain
    const hydrationDrain = opts.isSprinting && opts.isMoving ? 0.22 : 0.14;
    const energyDrain = opts.isSprinting && opts.isMoving ? 0.16 : 0.1;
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
      this.inventory.medkit
    );
  }

  public getReadNoteCount(): number {
    return this.readNoteIds.size;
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

  public resetProgress(): void {
    clearSavedGame();
    this.stamina = DEFAULT_STAMINA;
    this.hydration = DEFAULT_HYDRATION;
    this.energy = DEFAULT_ENERGY;
    this.torchBattery = DEFAULT_TORCH_BATTERY;
    this.isSprintExhausted = false;

    this.inventory.water = 0;
    this.inventory.ration = 0;
    this.inventory.battery = 0;
    this.inventory.medkit = 0;

    this.collectedIds.clear();
    this.readNoteIds.clear();
    this.discoveredZones.clear();
    this.discoveredZones.add('Harbor Pier');

    this.dirty = false;
    this.autoSaveTimer = 0;
    this.saveNow();
  }
}
