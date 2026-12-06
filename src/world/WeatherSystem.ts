import * as THREE from 'three';
import type { AtmosphereState } from './AtmosphereSystem';

export type WeatherMode = 'clear' | 'overcast' | 'rain' | 'storm' | 'auto';
export type ActiveWeatherPhase = 'clear' | 'overcast' | 'rain' | 'storm';

export interface RoofShelterBounds {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minY: number;
  roofY: number;
}

export interface WetSurfaceSpec {
  material: THREE.MeshStandardMaterial;
  dryRoughness: number;
  wetRoughness: number;
  dryMetalness?: number;
  wetMetalness?: number;
  dryEnvMapIntensity?: number;
  wetEnvMapIntensity?: number;
  dryColorHex: number;
  wetColorHex: number;
}

export interface WeatherAtmosphereInput {
  cloudCover: number;
  rainIntensity: number;
  stormIntensity: number;
  lightningFlash: number;
  wetness?: number;
}

export interface FloraWindUniforms {
  uTime: { value: number };
  uWindStrength: { value: number };
}

export interface WeatherState extends WeatherAtmosphereInput {
  mode: WeatherMode;
  activePhase: ActiveWeatherPhase;
  wetness: number;
  windStrength: number;
  isRaining: boolean;
  isSheltered: boolean;
}

interface WetSurfaceEntry {
  material: THREE.MeshStandardMaterial;
  dryRoughness: number;
  wetRoughness: number;
  hasMetalness: boolean;
  dryMetalness: number;
  wetMetalness: number;
  hasEnvIntensity: boolean;
  dryEnvMapIntensity: number;
  wetEnvMapIntensity: number;
  dryColor: THREE.Color;
  wetColor: THREE.Color;
}

interface PhaseTargets {
  cloudCover: number;
  rainIntensity: number;
  stormIntensity: number;
  wetnessTarget: number;
  windStrength: number;
}

const WEATHER_CYCLE_ORDER: readonly WeatherMode[] = [
  'clear',
  'overcast',
  'rain',
  'storm',
  'auto',
];

const AUTO_CYCLE_DURATION_SECONDS = 150;

const PHASE_TARGETS: Record<ActiveWeatherPhase, PhaseTargets> = {
  clear: {
    cloudCover: 0.0,
    rainIntensity: 0.0,
    stormIntensity: 0.0,
    wetnessTarget: 0.0,
    windStrength: 0.35,
  },
  overcast: {
    cloudCover: 0.68,
    rainIntensity: 0.0,
    stormIntensity: 0.0,
    wetnessTarget: 0.06,
    windStrength: 0.6,
  },
  rain: {
    cloudCover: 0.86,
    rainIntensity: 0.68,
    stormIntensity: 0.0,
    wetnessTarget: 0.92,
    windStrength: 1.1,
  },
  storm: {
    cloudCover: 1.0,
    rainIntensity: 1.0,
    stormIntensity: 1.0,
    wetnessTarget: 1.0,
    windStrength: 1.75,
  },
};

const RAIN_DROP_COUNT = 450;
const RAIN_SPAN_XZ = 28;
const RAIN_HALF_XZ = RAIN_SPAN_XZ * 0.5;
const RAIN_BELOW_FOCUS = 2.0;
const RAIN_ABOVE_FOCUS = 16.0;
const RAIN_HEIGHT = RAIN_BELOW_FOCUS + RAIN_ABOVE_FOCUS;
const SHELTER_CLIP_MARGIN = 0.16;

const RAIN_DAY_TINT = new THREE.Color(0xd2e4f6);
const RAIN_SUNSET_TINT = new THREE.Color(0xe6ccb8);
const RAIN_NIGHT_TINT = new THREE.Color(0x6c88ab);
const RAIN_FLASH_TINT = new THREE.Color(0xeef6ff);

function modPositive(value: number, span: number): number {
  const m = value % span;
  return m < 0 ? m + span : m;
}

function deterministicRand(seed: number): number {
  const v = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return v - Math.floor(v);
}

export class WeatherSystem {
  public readonly group = new THREE.Group();
  public readonly state: WeatherState;

  private readonly rainGeometry: THREE.BufferGeometry;
  private readonly rainMaterial: THREE.LineBasicMaterial;
  private readonly rainMesh: THREE.LineSegments;
  private readonly rainPosAttr: THREE.BufferAttribute;
  private readonly rainPositions: Float32Array;

  private readonly dropX = new Float32Array(RAIN_DROP_COUNT);
  private readonly dropY = new Float32Array(RAIN_DROP_COUNT);
  private readonly dropZ = new Float32Array(RAIN_DROP_COUNT);
  private readonly dropSpeed = new Float32Array(RAIN_DROP_COUNT);
  private readonly dropLen = new Float32Array(RAIN_DROP_COUNT);

  private readonly shelters: RoofShelterBounds[] = [];
  private readonly wetSurfaces: WetSurfaceEntry[] = [];

  private modeValue: WeatherMode = 'clear';
  private autoCycleSeconds = 0;
  private lastAppliedWetness = -1;
  private lastRainDrawCount = 0;
  private rainInitialized = false;

  // Distant storm lightning + ~1.2s delayed thunder scheduling
  private lightningCooldown = 3.2;
  private lightningTimer = -1;
  private lightningDuration = 0.42;
  private lightningPeak = 1.0;
  private thunderCountdown = -1;
  private scheduledThunderIntensity = 0.8;
  private pendingThunderIntensity: number | null = null;

  private readonly rainTintScratch = new THREE.Color();

  constructor() {
    this.group.name = 'TropicalWeatherSystem';
    this.group.userData.ignoreCameraOcclusion = true;

    this.state = {
      mode: 'clear',
      activePhase: 'clear',
      cloudCover: 0,
      rainIntensity: 0,
      stormIntensity: 0,
      wetness: 0,
      windStrength: 0.35,
      lightningFlash: 0,
      isRaining: false,
      isSheltered: false,
    };

    this.rainPositions = new Float32Array(RAIN_DROP_COUNT * 2 * 3);
    const rainColors = new Float32Array(RAIN_DROP_COUNT * 2 * 3);

    for (let i = 0; i < RAIN_DROP_COUNT; i += 1) {
      this.dropX[i] = (deterministicRand(i * 5 + 1) - 0.5) * RAIN_SPAN_XZ;
      this.dropY[i] = deterministicRand(i * 5 + 2) * RAIN_HEIGHT - RAIN_BELOW_FOCUS;
      this.dropZ[i] = (deterministicRand(i * 5 + 3) - 0.5) * RAIN_SPAN_XZ;
      this.dropSpeed[i] = 17.5 + deterministicRand(i * 5 + 4) * 5.5;
      this.dropLen[i] = 0.56 + deterministicRand(i * 5 + 5) * 0.34;

      // Top vertex slightly softer, bottom tip brighter for crisp readable rain streaks
      const cIdx = i * 6;
      rainColors[cIdx] = 0.42;
      rainColors[cIdx + 1] = 0.48;
      rainColors[cIdx + 2] = 0.55;
      rainColors[cIdx + 3] = 0.96;
      rainColors[cIdx + 4] = 0.99;
      rainColors[cIdx + 5] = 1.0;
    }

    this.rainPosAttr = new THREE.BufferAttribute(this.rainPositions, 3);
    this.rainPosAttr.setUsage(THREE.DynamicDrawUsage);

    this.rainGeometry = new THREE.BufferGeometry();
    this.rainGeometry.setAttribute('position', this.rainPosAttr);
    this.rainGeometry.setAttribute('color', new THREE.BufferAttribute(rainColors, 3));
    this.rainGeometry.setDrawRange(0, 0);

    this.rainMaterial = new THREE.LineBasicMaterial({
      color: 0xcfe2f5,
      vertexColors: true,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
    });

    this.rainMesh = new THREE.LineSegments(this.rainGeometry, this.rainMaterial);
    this.rainMesh.name = 'TropicalRainStreaks';
    this.rainMesh.frustumCulled = false;
    this.rainMesh.renderOrder = 14;
    this.rainMesh.visible = false;
    this.rainMesh.userData.ignoreCameraOcclusion = true;
    this.group.add(this.rainMesh);
  }

  public registerShelters(shelters: readonly RoofShelterBounds[]): void {
    for (let i = 0; i < shelters.length; i += 1) {
      this.shelters.push(shelters[i]);
    }
  }

  public registerWetSurfaces(surfaces: readonly WetSurfaceSpec[]): void {
    for (let i = 0; i < surfaces.length; i += 1) {
      const spec = surfaces[i];
      const hasMetalness =
        spec.dryMetalness !== undefined && spec.wetMetalness !== undefined;
      const hasEnvIntensity =
        spec.dryEnvMapIntensity !== undefined || spec.wetEnvMapIntensity !== undefined;
      const baseEnv = spec.material.envMapIntensity ?? 1.0;
      this.wetSurfaces.push({
        material: spec.material,
        dryRoughness: spec.dryRoughness,
        wetRoughness: spec.wetRoughness,
        hasMetalness,
        dryMetalness: spec.dryMetalness ?? spec.material.metalness,
        wetMetalness: spec.wetMetalness ?? spec.material.metalness,
        hasEnvIntensity,
        dryEnvMapIntensity: spec.dryEnvMapIntensity ?? baseEnv,
        wetEnvMapIntensity: spec.wetEnvMapIntensity ?? baseEnv,
        dryColor: new THREE.Color(spec.dryColorHex),
        wetColor: new THREE.Color(spec.wetColorHex),
      });
    }
    this.applyWetnessToSurfaces(true);
  }

  public getMode(): WeatherMode {
    return this.modeValue;
  }

  public setMode(mode: WeatherMode, instant = false): void {
    this.modeValue = mode;
    this.state.mode = mode;

    if (mode !== 'storm' && mode !== 'auto') {
      this.thunderCountdown = -1;
      this.pendingThunderIntensity = null;
      this.lightningTimer = -1;
      this.state.lightningFlash = 0;
    }

    if (instant) {
      if (mode === 'auto') {
        this.autoCycleSeconds = 0;
      }
      const phase = this.resolveActivePhase();
      const target = PHASE_TARGETS[phase];
      this.state.activePhase = phase;
      this.state.cloudCover = target.cloudCover;
      this.state.rainIntensity = target.rainIntensity;
      this.state.stormIntensity = target.stormIntensity;
      this.state.wetness = target.wetnessTarget;
      this.state.windStrength = target.windStrength;
      this.state.isRaining = target.rainIntensity > 0.05;
      this.state.lightningFlash = 0;
      this.applyWetnessToSurfaces(true);
    }
  }

  public cycleMode(): WeatherMode {
    const idx = WEATHER_CYCLE_ORDER.indexOf(this.modeValue);
    const next = WEATHER_CYCLE_ORDER[(idx + 1) % WEATHER_CYCLE_ORDER.length];
    this.setMode(next, false);
    return next;
  }

  public isPointSheltered(x: number, y: number, z: number): boolean {
    for (let i = 0; i < this.shelters.length; i += 1) {
      const s = this.shelters[i];
      if (
        x >= s.minX &&
        x <= s.maxX &&
        z >= s.minZ &&
        z <= s.maxZ &&
        y >= s.minY &&
        y <= s.roofY + 0.15
      ) {
        return true;
      }
    }
    return false;
  }

  public consumeThunderEvent(): number | null {
    const event = this.pendingThunderIntensity;
    this.pendingThunderIntensity = null;
    return event;
  }

  public syncRainTint(atm: AtmosphereState | null): void {
    if (!this.rainMesh.visible || !atm) {
      return;
    }
    const dayAmount = THREE.MathUtils.clamp(1.0 - atm.nightFactor, 0, 1);
    const sunsetWeight =
      atm.phaseName === 'Golden Sunset'
        ? 0.55
        : atm.phaseName === 'Misty Dusk'
          ? 0.25
          : 0.0;

    this.rainTintScratch
      .copy(RAIN_NIGHT_TINT)
      .lerp(RAIN_DAY_TINT, dayAmount)
      .lerp(RAIN_SUNSET_TINT, sunsetWeight * (1.0 - this.state.stormIntensity * 0.65));

    if (this.state.lightningFlash > 0.01) {
      this.rainTintScratch.lerp(
        RAIN_FLASH_TINT,
        THREE.MathUtils.clamp(this.state.lightningFlash * 0.85, 0, 1),
      );
    }

    this.rainMaterial.color.copy(this.rainTintScratch);
  }

  public update(
    deltaSeconds: number,
    elapsedSeconds: number,
    focusPos?: THREE.Vector3,
  ): void {
    const dt = Math.min(Math.max(deltaSeconds, 0), 0.1);

    if (this.modeValue === 'auto') {
      this.autoCycleSeconds = (this.autoCycleSeconds + dt) % AUTO_CYCLE_DURATION_SECONDS;
    }

    const activePhase = this.resolveActivePhase();
    this.state.activePhase = activePhase;
    const targets = PHASE_TARGETS[activePhase];

    this.state.cloudCover = THREE.MathUtils.damp(
      this.state.cloudCover,
      targets.cloudCover,
      1.25,
      dt,
    );
    this.state.rainIntensity = THREE.MathUtils.damp(
      this.state.rainIntensity,
      targets.rainIntensity,
      1.85,
      dt,
    );
    this.state.stormIntensity = THREE.MathUtils.damp(
      this.state.stormIntensity,
      targets.stormIntensity,
      1.35,
      dt,
    );
    this.state.windStrength = THREE.MathUtils.damp(
      this.state.windStrength,
      targets.windStrength,
      1.3,
      dt,
    );

    // Road/roof wetness rises cleanly during rain and dries gradually in clear sun
    const wetRate = targets.wetnessTarget > this.state.wetness ? 0.16 : 0.055;
    if (this.state.wetness < targets.wetnessTarget) {
      this.state.wetness = Math.min(
        targets.wetnessTarget,
        this.state.wetness + wetRate * dt,
      );
    } else if (this.state.wetness > targets.wetnessTarget) {
      this.state.wetness = Math.max(
        targets.wetnessTarget,
        this.state.wetness - wetRate * dt,
      );
    }

    this.state.isRaining = this.state.rainIntensity > 0.05;
    if (focusPos) {
      this.state.isSheltered = this.isPointSheltered(
        focusPos.x,
        focusPos.y + 1.2,
        focusPos.z,
      );
    } else {
      this.state.isSheltered = false;
    }

    this.applyWetnessToSurfaces(false);
    this.updateStormLightning(dt, elapsedSeconds);
    this.updateRainDrops(dt, elapsedSeconds, focusPos);
  }

  public dispose(): void {
    this.rainMesh.removeFromParent();
    this.rainGeometry.dispose();
    this.rainMaterial.dispose();
    this.shelters.length = 0;
    this.wetSurfaces.length = 0;
    this.pendingThunderIntensity = null;
  }

  private resolveActivePhase(): ActiveWeatherPhase {
    if (this.modeValue !== 'auto') {
      return this.modeValue;
    }
    const t = this.autoCycleSeconds;
    if (t < 42) {
      return 'clear';
    }
    if (t < 68) {
      return 'overcast';
    }
    if (t < 102) {
      return 'rain';
    }
    if (t < 126) {
      return 'storm';
    }
    return 'overcast';
  }

  private applyWetnessToSurfaces(force: boolean): void {
    const w = this.state.wetness;
    const delta = Math.abs(w - this.lastAppliedWetness);
    const reachedEndpoint =
      (w === 0 && this.lastAppliedWetness !== 0) ||
      (w === 1 && this.lastAppliedWetness !== 1);
    if (!force && delta <= 0.004 && !reachedEndpoint) {
      return;
    }
    this.lastAppliedWetness = w;

    for (let i = 0; i < this.wetSurfaces.length; i += 1) {
      const entry = this.wetSurfaces[i];
      entry.material.roughness = THREE.MathUtils.lerp(
        entry.dryRoughness,
        entry.wetRoughness,
        w,
      );
      if (entry.hasMetalness) {
        entry.material.metalness = THREE.MathUtils.lerp(
          entry.dryMetalness,
          entry.wetMetalness,
          w,
        );
      }
      if (entry.hasEnvIntensity) {
        entry.material.envMapIntensity = THREE.MathUtils.lerp(
          entry.dryEnvMapIntensity,
          entry.wetEnvMapIntensity,
          w,
        );
      }
      entry.material.color.copy(entry.dryColor).lerp(entry.wetColor, w);
    }
  }

  private updateStormLightning(dt: number, elapsedSeconds: number): void {
    if (this.thunderCountdown >= 0) {
      this.thunderCountdown -= dt;
      if (this.thunderCountdown <= 0) {
        this.thunderCountdown = -1;
        if (this.state.stormIntensity > 0.35) {
          this.pendingThunderIntensity = this.scheduledThunderIntensity;
        }
      }
    }

    if (this.lightningTimer >= 0) {
      this.lightningTimer += dt;
      const p = this.lightningTimer / this.lightningDuration;
      if (p >= 1) {
        this.lightningTimer = -1;
        this.state.lightningFlash = 0;
      } else {
        // Double-pulse sheet lightning envelope across distant storm clouds
        const pulseA = Math.exp(-Math.pow((p - 0.14) / 0.085, 2));
        const pulseB = Math.exp(-Math.pow((p - 0.50) / 0.14, 2)) * 0.72;
        this.state.lightningFlash = Math.min(
          1,
          (pulseA + pulseB) * this.lightningPeak * this.state.stormIntensity,
        );
      }
    } else {
      this.state.lightningFlash = 0;
    }

    if (this.state.stormIntensity > 0.55) {
      this.lightningCooldown -= dt;
      if (this.lightningCooldown <= 0) {
        this.lightningTimer = 0;
        this.lightningDuration = 0.36 + deterministicRand(elapsedSeconds * 1.7 + 3) * 0.14;
        this.lightningPeak = 0.72 + deterministicRand(elapsedSeconds * 2.9 + 9) * 0.28;
        this.scheduledThunderIntensity =
          0.65 + deterministicRand(elapsedSeconds * 4.1 + 17) * 0.35;
        this.thunderCountdown =
          1.08 + deterministicRand(elapsedSeconds * 3.3 + 11) * 0.28;
        this.lightningCooldown =
          6.8 + deterministicRand(elapsedSeconds * 5.7 + 23) * 7.5;
      }
    } else {
      this.lightningCooldown = Math.min(this.lightningCooldown, 3.0);
    }
  }

  private updateRainDrops(
    dt: number,
    elapsedSeconds: number,
    focusPos?: THREE.Vector3,
  ): void {
    const rain = this.state.rainIntensity;
    if (rain <= 0.01) {
      if (this.rainMesh.visible) {
        this.rainMesh.visible = false;
      }
      if (this.lastRainDrawCount !== 0) {
        this.lastRainDrawCount = 0;
        this.rainGeometry.setDrawRange(0, 0);
      }
      return;
    }

    const fx = focusPos ? focusPos.x : 0;
    const fy = focusPos ? focusPos.y : 2;
    const fz = focusPos ? focusPos.z : 85;

    if (!this.rainInitialized) {
      for (let i = 0; i < RAIN_DROP_COUNT; i += 1) {
        this.dropX[i] += fx;
        this.dropY[i] += fy;
        this.dropZ[i] += fz;
      }
      this.rainInitialized = true;
    }

    this.rainMesh.visible = true;
    this.rainMaterial.opacity = THREE.MathUtils.clamp(
      rain * (0.42 + 0.14 * this.state.stormIntensity),
      0.0,
      0.58,
    );

    const activeCount = Math.max(
      48,
      Math.min(RAIN_DROP_COUNT, Math.round(RAIN_DROP_COUNT * (0.25 + 0.75 * rain))),
    );
    const drawCount = activeCount * 2;
    if (drawCount !== this.lastRainDrawCount) {
      this.lastRainDrawCount = drawCount;
      this.rainGeometry.setDrawRange(0, drawCount);
    }

    const minX = fx - RAIN_HALF_XZ;
    const minZ = fz - RAIN_HALF_XZ;
    const minY = fy - RAIN_BELOW_FOCUS;
    const maxY = fy + RAIN_ABOVE_FOCUS;

    const gust =
      0.85 + 0.28 * Math.sin(elapsedSeconds * 0.72) + 0.14 * Math.cos(elapsedSeconds * 1.37);
    const windScale = (0.75 + 2.35 * this.state.stormIntensity) * gust;
    const windVX = -1.65 * windScale;
    const windVZ = -0.95 * windScale;
    const fallScale = 0.85 + 0.38 * this.state.stormIntensity;
    const lengthScale = 0.82 + 0.44 * this.state.stormIntensity;

    const shelters = this.shelters;
    const shelterCount = shelters.length;
    const pos = this.rainPositions;

    for (let i = 0; i < activeCount; i += 1) {
      const speedY = this.dropSpeed[i] * fallScale;
      let x = this.dropX[i] + windVX * dt;
      let y = this.dropY[i] - speedY * dt;
      let z = this.dropZ[i] + windVZ * dt;

      if (x < minX || x >= minX + RAIN_SPAN_XZ) {
        x = minX + modPositive(x - minX, RAIN_SPAN_XZ);
      }
      if (z < minZ || z >= minZ + RAIN_SPAN_XZ) {
        z = minZ + modPositive(z - minZ, RAIN_SPAN_XZ);
      }
      if (y < minY || y > maxY) {
        y = minY + modPositive(y - minY, RAIN_HEIGHT);
      }

      this.dropX[i] = x;
      this.dropY[i] = y;
      this.dropZ[i] = z;

      const dropLen = this.dropLen[i] * lengthScale;
      const streakTime = dropLen / speedY;
      const topX = x - windVX * streakTime;
      const topY = y + dropLen;
      const topZ = z - windVZ * streakTime;

      let botX = x;
      let botY = y;
      let botZ = z;
      let hidden = false;

      // Clip drops strictly against all roof shelters so interiors remain 100% dry
      for (let sIdx = 0; sIdx < shelterCount; sIdx += 1) {
        const s = shelters[sIdx];
        const minSx = s.minX - SHELTER_CLIP_MARGIN;
        const maxSx = s.maxX + SHELTER_CLIP_MARGIN;
        const minSz = s.minZ - SHELTER_CLIP_MARGIN;
        const maxSz = s.maxZ + SHELTER_CLIP_MARGIN;

        const botInsideXZ =
          botX >= minSx && botX <= maxSx && botZ >= minSz && botZ <= maxSz;
        const topInsideXZ =
          topX >= minSx && topX <= maxSx && topZ >= minSz && topZ <= maxSz;

        if (!botInsideXZ && !topInsideXZ) {
          continue;
        }

        if (topY <= s.roofY + 0.06 && botY >= s.minY - 1.5) {
          hidden = true;
          break;
        }
        if (botY < s.roofY + 0.04 && topY > s.roofY + 0.04) {
          botY = s.roofY + 0.04;
        }
      }

      const vIdx = i * 6;
      if (hidden) {
        pos[vIdx] = 0;
        pos[vIdx + 1] = -999;
        pos[vIdx + 2] = 0;
        pos[vIdx + 3] = 0;
        pos[vIdx + 4] = -999;
        pos[vIdx + 5] = 0;
      } else {
        pos[vIdx] = topX;
        pos[vIdx + 1] = topY;
        pos[vIdx + 2] = topZ;
        pos[vIdx + 3] = botX;
        pos[vIdx + 4] = botY;
        pos[vIdx + 5] = botZ;
      }
    }

    this.rainPosAttr.needsUpdate = true;
  }
}
