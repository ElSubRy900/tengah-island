import type { TimePreset } from '../world/AtmosphereSystem';
import type { WeatherMode } from '../world/WeatherSystem';
import type { ConsumableType } from './SurvivalTypes';

export const SAVE_KEY = 'tengah_save_v06';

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
  torchOn?: boolean;
  timePreset?: TimePreset;
  timeOfDay?: number;
  weatherMode?: WeatherMode;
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
      Math.abs(record.playerX) <= 275 &&
      Math.abs(record.playerZ) <= 275
    ) {
      data.playerX = record.playerX;
      data.playerZ = record.playerZ;
    }

    if (typeof record.playerYaw === 'number' && Number.isFinite(record.playerYaw)) {
      data.playerYaw = record.playerYaw;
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

    return data;
  } catch {
    return null;
  }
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
