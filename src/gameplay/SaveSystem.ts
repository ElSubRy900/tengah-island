import type { FxMode } from '../core/Engine';
import type { CharacterModelMode } from '../player/SurvivorMesh';
import type { CameraViewMode } from '../player/ThirdPersonCamera';
import type { TimePreset } from '../world/AtmosphereSystem';
import type { WeatherMode } from '../world/WeatherSystem';
import type { ConsumableType, CraftingMaterialType } from './SurvivalTypes';

export const SAVE_KEY = 'tengah_save_v06';
export const SETTINGS_KEY = 'tengah_settings_v08';
export const MAX_PLACED_CAMPFIRES = 10;
export const MAX_PLACED_TORCHES = 24;

export interface WaypointCoords {
  x: number;
  z: number;
}

export interface SavedCampfireCoords {
  x: number;
  y?: number;
  z: number;
  yaw?: number;
}

export interface SavedTorchCoords {
  x: number;
  y?: number;
  z: number;
}

export type MissionStage = 1 | 2 | 3 | 4 | 5;

export interface SavedMissionData {
  stage: MissionStage;
  collectedFuseIds: string[];
  rescueCompleted: boolean;
}

export interface GameSettingsData {
  lookSensitivity: number;
  audioMuted: boolean;
  musicVolume: number;
  sfxVolume: number;
  fxMode: FxMode;
  showFps: boolean;
  cameraMode: CameraViewMode;
  characterModel: CharacterModelMode;
}

export interface SavedGameData {
  version: 1;
  stamina: number;
  hydration: number;
  energy: number;
  torchBattery: number;
  inventory: Record<ConsumableType, number>;
  collectedIds: string[];
  readNoteIds: string[];
  discoveredZones: string[];
  audioMuted: boolean;
  playerX?: number;
  playerZ?: number;
  playerYaw?: number;
  boatX?: number;
  boatZ?: number;
  boatYaw?: number;
  roverX?: number;
  roverZ?: number;
  roverYaw?: number;
  torchOn?: boolean;
  timePreset?: TimePreset;
  timeOfDay?: number;
  weatherMode?: WeatherMode;
  waypoint?: WaypointCoords | null;
  mission?: SavedMissionData;
  materials?: Record<CraftingMaterialType, number>;
  gatheredMaterialIds?: string[];
  campfires?: SavedCampfireCoords[];
  shipwreckPitLit?: boolean;
  torches?: SavedTorchCoords[];
  safehouseLightsOn?: boolean;
  hasBunkerKeycard?: boolean;
  bunkerUnlocked?: boolean;
  bunkerDiscovered?: boolean;
  bunkerArchiveRead?: boolean;
  clinicLogRead?: boolean;
  hasFishingRod?: boolean;
  rawFishCount?: number;
}

const VALID_TIME_PRESETS: ReadonlySet<string> = new Set<TimePreset>([
  'sunset',
  'dusk',
  'night',
  'day',
  'auto',
]);

const VALID_WEATHER_MODES: ReadonlySet<string> = new Set<WeatherMode>([
  'clear',
  'overcast',
  'rain',
  'storm',
  'auto',
]);

const VALID_FX_MODES: ReadonlySet<string> = new Set<FxMode>([
  '120hz',
  'ultra',
  'bloom',
]);

const VALID_FUSE_IDS: ReadonlySet<string> = new Set<string>([
  'fuse_shipwreck',
  'fuse_valley',
  'fuse_town',
]);

function clampPercent(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.min(100, value));
}

function clampCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.floor(value));
}

function sanitizeStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const out: string[] = [];
  for (let i = 0; i < value.length; i += 1) {
    const item = value[i];
    if (typeof item === 'string' && item.length > 0) {
      out.push(item);
    }
  }
  return out;
}

export function loadSavedGame(): SavedGameData | null {
  try {
    const raw = window.localStorage.getItem(SAVE_KEY);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return null;
    }
    const record = parsed as Record<string, unknown>;
    if (record.version !== 1) {
      return null;
    }

    const rawInv =
      typeof record.inventory === 'object' && record.inventory !== null
        ? (record.inventory as Record<string, unknown>)
        : {};

    const data: SavedGameData = {
      version: 1,
      stamina: clampPercent(record.stamina, 100),
      hydration: clampPercent(record.hydration, 92),
      energy: clampPercent(record.energy, 90),
      torchBattery: clampPercent(record.torchBattery, 95),
      inventory: {
        water: clampCount(rawInv.water),
        ration: clampCount(rawInv.ration),
        battery: clampCount(rawInv.battery),
        medkit: clampCount(rawInv.medkit),
        grilled_fish: clampCount(rawInv.grilled_fish),
      },
      collectedIds: sanitizeStringArray(record.collectedIds),
      readNoteIds: sanitizeStringArray(record.readNoteIds),
      discoveredZones: sanitizeStringArray(record.discoveredZones),
      audioMuted: record.audioMuted === true,
    };

    if (
      typeof record.playerX === 'number' &&
      Number.isFinite(record.playerX) &&
      typeof record.playerZ === 'number' &&
      Number.isFinite(record.playerZ) &&
      Math.hypot(record.playerX, record.playerZ) <= 350
    ) {
      data.playerX = record.playerX;
      data.playerZ = record.playerZ;
    }

    if (typeof record.playerYaw === 'number' && Number.isFinite(record.playerYaw)) {
      data.playerYaw = record.playerYaw;
    }

    if (
      typeof record.boatX === 'number' &&
      Number.isFinite(record.boatX) &&
      typeof record.boatZ === 'number' &&
      Number.isFinite(record.boatZ) &&
      Math.hypot(record.boatX, record.boatZ) <= 350
    ) {
      data.boatX = record.boatX;
      data.boatZ = record.boatZ;
    }

    if (typeof record.boatYaw === 'number' && Number.isFinite(record.boatYaw)) {
      data.boatYaw = record.boatYaw;
    }

    if (
      typeof record.roverX === 'number' &&
      Number.isFinite(record.roverX) &&
      typeof record.roverZ === 'number' &&
      Number.isFinite(record.roverZ) &&
      Math.hypot(record.roverX, record.roverZ) <= 280
    ) {
      data.roverX = record.roverX;
      data.roverZ = record.roverZ;
    }

    if (typeof record.roverYaw === 'number' && Number.isFinite(record.roverYaw)) {
      data.roverYaw = record.roverYaw;
    }

    if (typeof record.torchOn === 'boolean') {
      data.torchOn = record.torchOn;
    }

    if (typeof record.timePreset === 'string' && VALID_TIME_PRESETS.has(record.timePreset)) {
      data.timePreset = record.timePreset as TimePreset;
    }

    if (typeof record.timeOfDay === 'number' && Number.isFinite(record.timeOfDay)) {
      data.timeOfDay = ((record.timeOfDay % 1) + 1) % 1;
    }

    if (typeof record.weatherMode === 'string' && VALID_WEATHER_MODES.has(record.weatherMode)) {
      data.weatherMode = record.weatherMode as WeatherMode;
    }

    if (typeof record.waypoint === 'object' && record.waypoint !== null) {
      const wp = record.waypoint as Record<string, unknown>;
      if (
        typeof wp.x === 'number' &&
        Number.isFinite(wp.x) &&
        typeof wp.z === 'number' &&
        Number.isFinite(wp.z) &&
        Math.abs(wp.x) <= 245 &&
        Math.abs(wp.z) <= 245
      ) {
        data.waypoint = { x: wp.x, z: wp.z };
      } else {
        data.waypoint = null;
      }
    } else {
      data.waypoint = null;
    }

    if (typeof record.mission === 'object' && record.mission !== null) {
      const rawMission = record.mission as Record<string, unknown>;
      const rawFuses = sanitizeStringArray(rawMission.collectedFuseIds);
      const uniqueFuses: string[] = [];
      for (let i = 0; i < rawFuses.length; i += 1) {
        const fuseId = rawFuses[i];
        if (VALID_FUSE_IDS.has(fuseId) && !uniqueFuses.includes(fuseId)) {
          uniqueFuses.push(fuseId);
        }
      }

      let stageNum =
        typeof rawMission.stage === 'number' && Number.isFinite(rawMission.stage)
          ? Math.max(1, Math.min(5, Math.floor(rawMission.stage)))
          : 1;

      if (uniqueFuses.length >= 3 && stageNum < 2) {
        stageNum = 2;
      } else if (stageNum === 2 && uniqueFuses.length < 3) {
        stageNum = 1;
      }

      const stage = stageNum as MissionStage;
      const rescueCompleted = rawMission.rescueCompleted === true && stage >= 5;

      data.mission = {
        stage,
        collectedFuseIds: uniqueFuses,
        rescueCompleted,
      };
    }

    if (typeof record.materials === 'object' && record.materials !== null) {
      const rawMat = record.materials as Record<string, unknown>;
      data.materials = {
        driftwood: clampCount(rawMat.driftwood),
        flint: clampCount(rawMat.flint),
      };
    }

    if (Array.isArray(record.gatheredMaterialIds)) {
      data.gatheredMaterialIds = sanitizeStringArray(record.gatheredMaterialIds);
    }

    if (Array.isArray(record.campfires)) {
      const campfires: SavedCampfireCoords[] = [];
      for (let i = 0; i < record.campfires.length; i += 1) {
        if (campfires.length >= MAX_PLACED_CAMPFIRES) {
          break;
        }
        const entry = record.campfires[i];
        if (typeof entry !== 'object' || entry === null) {
          continue;
        }
        const cf = entry as Record<string, unknown>;
        if (
          typeof cf.x === 'number' &&
          Number.isFinite(cf.x) &&
          typeof cf.z === 'number' &&
          Number.isFinite(cf.z) &&
          Math.abs(cf.x) <= 245 &&
          Math.abs(cf.z) <= 245
        ) {
          const item: SavedCampfireCoords = { x: cf.x, z: cf.z };
          if (
            typeof cf.y === 'number' &&
            Number.isFinite(cf.y) &&
            cf.y >= -5 &&
            cf.y <= 120
          ) {
            item.y = cf.y;
          }
          if (typeof cf.yaw === 'number' && Number.isFinite(cf.yaw)) {
            item.yaw = cf.yaw;
          }
          campfires.push(item);
        }
      }
      data.campfires = campfires;
    }

    data.shipwreckPitLit = record.shipwreckPitLit === true;

    if (Array.isArray(record.torches)) {
      const torches: SavedTorchCoords[] = [];
      for (let i = 0; i < record.torches.length; i += 1) {
        if (torches.length >= MAX_PLACED_TORCHES) {
          break;
        }
        const entry = record.torches[i];
        if (typeof entry !== 'object' || entry === null) {
          continue;
        }
        const tr = entry as Record<string, unknown>;
        if (
          typeof tr.x === 'number' &&
          Number.isFinite(tr.x) &&
          typeof tr.z === 'number' &&
          Number.isFinite(tr.z) &&
          Math.abs(tr.x) <= 245 &&
          Math.abs(tr.z) <= 245
        ) {
          const item: SavedTorchCoords = { x: tr.x, z: tr.z };
          if (
            typeof tr.y === 'number' &&
            Number.isFinite(tr.y) &&
            tr.y >= -5 &&
            tr.y <= 120
          ) {
            item.y = tr.y;
          }
          torches.push(item);
        }
      }
      data.torches = torches;
    }

    data.safehouseLightsOn =
      typeof record.safehouseLightsOn === 'boolean' ? record.safehouseLightsOn : true;
    data.hasBunkerKeycard = record.hasBunkerKeycard === true;
    data.bunkerUnlocked = record.bunkerUnlocked === true;
    data.bunkerDiscovered = record.bunkerDiscovered === true || data.bunkerUnlocked;
    data.bunkerArchiveRead = record.bunkerArchiveRead === true;
    data.clinicLogRead = record.clinicLogRead === true;
    data.hasFishingRod = record.hasFishingRod === true;
    data.rawFishCount = clampCount(record.rawFishCount);

    return data;
  } catch {
    return null;
  }
}

export function hasSavedGame(): boolean {
  return loadSavedGame() !== null;
}

export function writeSavedGame(data: SavedGameData): void {
  try {
    window.localStorage.setItem(SAVE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota or private-mode security failures
  }
}

export function clearSavedGame(): void {
  try {
    window.localStorage.removeItem(SAVE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function loadGameSettings(fallbackAudioMuted = false): GameSettingsData {
  const defaults: GameSettingsData = {
    lookSensitivity: 1.0,
    audioMuted: fallbackAudioMuted,
    musicVolume: 0.7,
    sfxVolume: 0.85,
    fxMode: '120hz',
    showFps: false,
    cameraMode: 'third',
    characterModel: 'glb',
  };

  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) {
      return defaults;
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return defaults;
    }
    const record = parsed as Record<string, unknown>;

    const lookSensitivity =
      typeof record.lookSensitivity === 'number' && Number.isFinite(record.lookSensitivity)
        ? Math.max(0.5, Math.min(2.0, Math.round(record.lookSensitivity * 20) / 20))
        : defaults.lookSensitivity;

    const audioMuted =
      typeof record.audioMuted === 'boolean' ? record.audioMuted : defaults.audioMuted;

    const musicVolume =
      typeof record.musicVolume === 'number' && Number.isFinite(record.musicVolume)
        ? Math.max(0, Math.min(1, Math.round(record.musicVolume * 100) / 100))
        : defaults.musicVolume;

    const sfxVolume =
      typeof record.sfxVolume === 'number' && Number.isFinite(record.sfxVolume)
        ? Math.max(0, Math.min(1, Math.round(record.sfxVolume * 100) / 100))
        : defaults.sfxVolume;

    const fxMode =
      typeof record.fxMode === 'string' && VALID_FX_MODES.has(record.fxMode)
        ? (record.fxMode as FxMode)
        : defaults.fxMode;

    const showFps =
      typeof record.showFps === 'boolean' ? record.showFps : defaults.showFps;

    const cameraMode: CameraViewMode =
      record.cameraMode === 'first' ? 'first' : defaults.cameraMode;

    const characterModel: CharacterModelMode =
      record.characterModel === 'stylized' || record.characterModel === 'classic'
        ? 'stylized'
        : 'glb';

    const resolved: GameSettingsData = {
      lookSensitivity,
      audioMuted,
      musicVolume,
      sfxVolume,
      fxMode,
      showFps,
      cameraMode,
      characterModel,
    };

    if (
      typeof record.characterModel === 'string' &&
      record.characterModel !== characterModel
    ) {
      writeGameSettings(resolved);
    }

    return resolved;
  } catch {
    return defaults;
  }
}

export function writeGameSettings(settings: GameSettingsData): void {
  try {
    const payload: GameSettingsData = {
      lookSensitivity: Math.max(
        0.5,
        Math.min(2.0, Math.round(settings.lookSensitivity * 20) / 20),
      ),
      audioMuted: settings.audioMuted === true,
      musicVolume: Math.max(0, Math.min(1, Math.round(settings.musicVolume * 100) / 100)),
      sfxVolume: Math.max(0, Math.min(1, Math.round(settings.sfxVolume * 100) / 100)),
      fxMode: VALID_FX_MODES.has(settings.fxMode) ? settings.fxMode : '120hz',
      showFps: settings.showFps === true,
      cameraMode: settings.cameraMode === 'first' ? 'first' : 'third',
      characterModel: settings.characterModel === 'stylized' ? 'stylized' : 'glb',
    };
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private-mode security failures
  }
}
