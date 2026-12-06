import type * as THREE from 'three';
import type { FootstepEvent } from '../player/PlayerController';
import type { ConsumableType } from '../gameplay/SurvivalTypes';
import {
  BRIDGE_BOUNDS,
  PIER_BOUNDS,
  STREET_BOUNDS,
  getDirtPathFactor,
  getTerrainHeight,
  isOnPier,
  sampleStreamChannel,
} from '../world/Terrain';

export type FootstepSurface = 'wood' | 'water' | 'asphalt' | 'sand' | 'grass';

const AMBIENT_UPDATE_INTERVAL = 0.125;
const VEHICLE_AUDIO_UPDATE_INTERVAL = 0.125;
const PARAM_CHANGE_EPSILON = 0.004;
const PARAM_FREQ_EPSILON = 1.0;
const PARAM_SMOOTH_TAU = 0.08;
const NOISE_DURATION_SEC = 5.0;
const OCEAN_PROBE_DISTANCES: readonly [number, number] = [22, 44];

function isInsideBuilding(x: number, y: number, z: number): boolean {
  // TENGAH MART interior
  if (x >= -24 && x <= -12 && z >= -21 && z <= -11 && y <= 6.0) {
    return true;
  }
  // KOPI CAFE interior
  if (x >= 12.2 && x <= 24.8 && z >= -21.7 && z <= -11.3 && y <= 6.0) {
    return true;
  }
  // Void-Deck Plaza ground floor under cover
  if (x >= 12 && x <= 30 && z >= 12 && z <= 30 && y <= 6.0) {
    return true;
  }
  // 2nd-Floor Void-Deck Rooftop Pavilion Bench Shelter
  if (x >= 23.4 && x <= 29.2 && z >= 17.2 && z <= 24.4 && y >= 6.0 && y <= 9.45) {
    return true;
  }
  return false;
}

export function detectFootstepSurface(x: number, y: number, z: number): FootstepSurface {
  // 1. Wood (Harbor Pier, Rainforest Footbridge, KOPI CAFE deck & patio)
  if (isOnPier(x, z) && y >= PIER_BOUNDS.deckY - 0.5) {
    return 'wood';
  }
  if (
    x >= BRIDGE_BOUNDS.minX - 0.4 &&
    x <= BRIDGE_BOUNDS.maxX + 0.4 &&
    Math.abs(z - BRIDGE_BOUNDS.centerZ) <= BRIDGE_BOUNDS.halfWidthZ + 0.05 &&
    y >= 2.0
  ) {
    return 'wood';
  }
  if (x >= 12.0 && x <= 25.0 && z >= -21.9 && z <= -6.0 && y >= 2.05) {
    return 'wood';
  }

  // 2. Water wading (coastal surf or shallow rainforest brook)
  const terrainY = getTerrainHeight(x, z);
  const stream = sampleStreamChannel(x, z);
  if (
    terrainY < 0.08 ||
    (stream !== null && stream.dist <= 3.6 && y <= stream.waterY + 0.12)
  ) {
    return 'water';
  }

  // 3. Asphalt / Concrete (roads, sidewalks, Void-Deck Plaza, TENGAH MART, Bus Shelter bay)
  const absX = Math.abs(x);
  const absZ = Math.abs(z);
  const onRoad =
    (absX <= STREET_BOUNDS.roadHalfWidth &&
      z >= STREET_BOUNDS.nsMinZ &&
      z <= STREET_BOUNDS.nsMaxZ) ||
    (absZ <= STREET_BOUNDS.roadHalfWidth &&
      x >= STREET_BOUNDS.ewMinX &&
      x <= STREET_BOUNDS.ewMaxX);
  const onSidewalk =
    (absX <= STREET_BOUNDS.sidewalkOuterX &&
      z >= STREET_BOUNDS.sidewalkNsMinZ &&
      z <= STREET_BOUNDS.sidewalkNsMaxZ) ||
    (absZ <= STREET_BOUNDS.sidewalkOuterX &&
      x >= STREET_BOUNDS.sidewalkEwMinX &&
      x <= STREET_BOUNDS.sidewalkEwMaxX);
  const onPlaza = x >= 6.0 && x <= 30.2 && z >= 6.0 && z <= 30.2;
  const inMart = x >= -24.2 && x <= -11.8 && z >= -21.2 && z <= -6.0;
  const inBusBay = x >= -11.8 && x <= -6.2 && z >= 12.2 && z <= 20.8;

  if (onRoad || onSidewalk || onPlaza || inMart || inBusBay) {
    return 'asphalt';
  }

  // 4. Sand / Packed Dirt trail
  if (terrainY < 1.35 || getDirtPathFactor(x, z) > 0.32) {
    return 'sand';
  }

  // 5. Equatorial Grass / Moss
  return 'grass';
}

export interface WeatherAudioState {
  rainIntensity: number;
  stormIntensity: number;
  isSheltered: boolean;
}

export class SoundSystem {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private masterCompressor: DynamicsCompressorNode | null = null;
  private sfxMasterGain: GainNode | null = null;
  private ambientBus: GainNode | null = null;
  private sfxBus: GainNode | null = null;

  private oceanGain: GainNode | null = null;
  private oceanFilter: BiquadFilterNode | null = null;
  private streamGain: GainNode | null = null;
  private breezeGain: GainNode | null = null;
  private rainBodyGain: GainNode | null = null;
  private rainSheetGain: GainNode | null = null;
  private rainMasterGain: GainNode | null = null;
  private rainShelterFilter: BiquadFilterNode | null = null;

  private boatOsc: OscillatorNode | null = null;
  private boatSubOsc: OscillatorNode | null = null;
  private boatFilter: BiquadFilterNode | null = null;
  private boatEngineGain: GainNode | null = null;
  private boatWakeFilter: BiquadFilterNode | null = null;
  private boatWakeGain: GainNode | null = null;
  private roverOsc: OscillatorNode | null = null;
  private roverWhineOsc: OscillatorNode | null = null;
  private roverFilter: BiquadFilterNode | null = null;
  private roverMotorGain: GainNode | null = null;
  private roverMotorActive = false;

  private whiteNoiseBuffer: AudioBuffer | null = null;
  private pinkNoiseBuffer: AudioBuffer | null = null;
  private readonly loopingNodes: AudioScheduledSourceNode[] = [];

  private lastOceanGain = -1;
  private lastStreamGain = -1;
  private lastBreezeGain = -1;
  private lastRainCutoff = -1;
  private lastRainBodyGain = -1;
  private lastRainSheetGain = -1;
  private lastRainMasterGain = -1;

  private boatAudioLastUpdateAt = -1;
  private lastBoatEngineGain = 0;
  private lastBoatWakeGain = 0;
  private lastBoatBaseFreq = -1;
  private lastBoatFilterFreq = -1;
  private lastBoatWakeCutoff = -1;

  private roverAudioLastUpdateAt = -1;
  private lastRoverGain = 0;
  private lastRoverBaseFreq = -1;
  private lastRoverFilterFreq = -1;

  private mutedValue = false;
  private sfxVolumeValue = 0.85;
  private onContextReadyCb: ((ctx: AudioContext, masterGain: GainNode) => void) | null = null;
  private isDisposed = false;
  private ambientTimer = 0;
  private cricketCooldown = 2.0;

  private applyTargetIfChanged(
    param: AudioParam,
    target: number,
    lastVal: number,
    now: number,
    epsilon = PARAM_CHANGE_EPSILON,
  ): number {
    if (lastVal < 0 || Math.abs(target - lastVal) > epsilon || (target === 0 && lastVal > 0)) {
      param.setTargetAtTime(target, now, PARAM_SMOOTH_TAU);
      return target;
    }
    return lastVal;
  }

  private readonly boundUnlock = (): void => {
    this.unlock();
  };

  constructor() {
    window.addEventListener('pointerdown', this.boundUnlock, { passive: true });
    window.addEventListener('keydown', this.boundUnlock, { passive: true });
  }

  public isMuted(): boolean {
    return this.mutedValue;
  }

  public setMuted(muted: boolean): void {
    this.mutedValue = muted;
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 1.0, now, 0.04);
    }
  }

  public toggleMuted(): boolean {
    this.setMuted(!this.mutedValue);
    return this.mutedValue;
  }

  public setSfxVolume(volume: number): void {
    if (!Number.isFinite(volume)) {
      return;
    }
    this.sfxVolumeValue = Math.max(0, Math.min(1, volume));
    if (this.ctx && this.sfxMasterGain) {
      this.sfxMasterGain.gain.setTargetAtTime(
        0.72 * this.sfxVolumeValue,
        this.ctx.currentTime,
        0.04,
      );
    }
  }

  public getSfxVolume(): number {
    return this.sfxVolumeValue;
  }

  public getAudioContext(): AudioContext | null {
    return this.ctx;
  }

  public getMasterGain(): GainNode | null {
    return this.masterGain;
  }

  public setOnContextReady(
    cb: ((ctx: AudioContext, masterGain: GainNode) => void) | null,
  ): void {
    this.onContextReadyCb = cb;
    if (cb && this.ctx && this.masterGain && !this.isDisposed) {
      cb(this.ctx, this.masterGain);
    }
  }

  private canPlaySfx(): boolean {
    return (
      !this.isDisposed &&
      this.ctx !== null &&
      this.ctx.state === 'running' &&
      !this.mutedValue &&
      this.sfxVolumeValue > 0.001
    );
  }

  public update(
    deltaSeconds: number,
    elapsedSeconds: number,
    playerPos: THREE.Vector3,
    nightFactor: number,
    footstep: FootstepEvent | null,
    weather?: WeatherAudioState,
    _nearestCampfireDist = Infinity,
  ): void {
    if (this.isDisposed || !this.ctx || this.ctx.state !== 'running') {
      return;
    }

    if (footstep) {
      if (footstep.isWaterEntry) {
        this.playWaterEntrySplash();
      } else if (footstep.isSwimStroke) {
        this.playSwimStrokeSplash(footstep.isSprint);
      } else {
        this.playFootstep(
          playerPos.x,
          playerPos.y,
          playerPos.z,
          footstep.isSprint,
          footstep.isLanding,
        );
      }
    }

    const dt = Math.min(Math.max(deltaSeconds, 0), 0.1);
    const rainIntensity = weather ? Math.max(0, Math.min(1, weather.rainIntensity)) : 0;
    const isSheltered = weather
      ? weather.isSheltered
      : isInsideBuilding(playerPos.x, playerPos.y, playerPos.z);

    this.ambientTimer += dt;
    if (this.ambientTimer >= AMBIENT_UPDATE_INTERVAL) {
      this.ambientTimer = 0;
      this.updateAmbientBeds(playerPos.x, playerPos.y, playerPos.z, elapsedSeconds, weather);
    }

    // Occasional soft tropical night crickets when Dusk/Night approaches (quieted by rain)
    if (
      nightFactor > 0.25 &&
      rainIntensity < 0.2 &&
      !this.mutedValue &&
      this.sfxVolumeValue > 0.001
    ) {
      this.cricketCooldown -= dt;
      if (this.cricketCooldown <= 0) {
        const onPier = isOnPier(playerPos.x, playerPos.z) && playerPos.y >= PIER_BOUNDS.deckY - 0.5;
        const envScale = isSheltered ? 0.25 : onPier ? 0.3 : 1.0;
        if (envScale > 0.2) {
          this.playCricketChirp(nightFactor * envScale);
        }
        this.cricketCooldown = 1.6 + Math.random() * 2.8;
      }
    }
  }

  public updateBoatEngine(active: boolean, speedNorm: number, boosting: boolean): void {
    if (
      this.isDisposed ||
      !this.ctx ||
      this.ctx.state !== 'running' ||
      !this.boatEngineGain ||
      !this.boatWakeGain ||
      !this.boatOsc ||
      !this.boatSubOsc ||
      !this.boatFilter ||
      !this.boatWakeFilter
    ) {
      return;
    }

    const now = this.ctx.currentTime;
    if (!active || this.mutedValue) {
      if (this.lastBoatEngineGain > 0 || this.lastBoatWakeGain > 0) {
        this.boatEngineGain.gain.setTargetAtTime(0, now, PARAM_SMOOTH_TAU);
        this.boatWakeGain.gain.setTargetAtTime(0, now, PARAM_SMOOTH_TAU);
        this.lastBoatEngineGain = 0;
        this.lastBoatWakeGain = 0;
        this.boatAudioLastUpdateAt = now;
      }
      return;
    }

    if (
      this.lastBoatEngineGain > 0 &&
      now - this.boatAudioLastUpdateAt < VEHICLE_AUDIO_UPDATE_INTERVAL
    ) {
      return;
    }
    this.boatAudioLastUpdateAt = now;

    const s = Math.max(0, Math.min(1, speedNorm));
    const boostAdd = boosting ? 1 : 0;
    const baseFreq = 42 + s * 68 + boostAdd * 22;
    const subFreq = baseFreq * 0.5;
    const filterFreq = 145 + s * 420 + boostAdd * 180;
    const engineGain = 0.042 + s * 0.055 + boostAdd * 0.024;
    const wakeGain = s > 0.04 ? (0.015 + s * 0.095 + boostAdd * 0.035) : 0;
    const wakeCutoff = 520 + s * 980 + boostAdd * 320;

    const prevBaseFreq = this.lastBoatBaseFreq;
    this.lastBoatBaseFreq = this.applyTargetIfChanged(
      this.boatOsc.frequency,
      baseFreq,
      prevBaseFreq,
      now,
      PARAM_FREQ_EPSILON,
    );
    if (this.lastBoatBaseFreq !== prevBaseFreq) {
      this.boatSubOsc.frequency.setTargetAtTime(subFreq, now, PARAM_SMOOTH_TAU);
    }
    this.lastBoatFilterFreq = this.applyTargetIfChanged(
      this.boatFilter.frequency,
      filterFreq,
      this.lastBoatFilterFreq,
      now,
      PARAM_FREQ_EPSILON,
    );
    this.lastBoatEngineGain = this.applyTargetIfChanged(
      this.boatEngineGain.gain,
      engineGain,
      this.lastBoatEngineGain,
      now,
    );
    this.lastBoatWakeCutoff = this.applyTargetIfChanged(
      this.boatWakeFilter.frequency,
      wakeCutoff,
      this.lastBoatWakeCutoff,
      now,
      PARAM_FREQ_EPSILON,
    );
    this.lastBoatWakeGain = this.applyTargetIfChanged(
      this.boatWakeGain.gain,
      wakeGain,
      this.lastBoatWakeGain,
      now,
    );
  }

  public playBoatBoard(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) {
      return;
    }
    const now = this.ctx.currentTime;
    // Hollow fiberglass thump + subtle outboard starter click
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(128, now);
    osc.frequency.exponentialRampToValueAtTime(54, now + 0.11);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);
    osc.connect(gain);
    gain.connect(this.sfxBus);
    osc.onended = () => {
      osc.onended = null;
      try {
        osc.disconnect();
        gain.disconnect();
      } catch {
        // Ignore already disconnected audio nodes
      }
    };
    osc.start(now);
    osc.stop(now + 0.14);

    if (this.pinkNoiseBuffer) {
      this.playNoiseBurst(this.pinkNoiseBuffer, 'bandpass', 520, 1.1, 0.045, 0.07);
    }
    this.playTone(320, now + 0.05, 0.08, 0.05, 'sine');
  }

  public playBoatHullBump(intensity = 0.6): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) {
      return;
    }
    const clamped = Math.max(0.25, Math.min(1.0, intensity));
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(98, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.16);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.12 * clamped, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    osc.connect(gain);
    gain.connect(this.sfxBus);
    osc.onended = () => {
      osc.onended = null;
      try {
        osc.disconnect();
        gain.disconnect();
      } catch {
        // Ignore already disconnected audio nodes
      }
    };
    osc.start(now);
    osc.stop(now + 0.19);

    if (this.pinkNoiseBuffer) {
      this.playNoiseBurst(this.pinkNoiseBuffer, 'lowpass', 380, 0.9, 0.07 * clamped, 0.14);
    }
  }

  public updateRoverMotor(active: boolean, speedNorm: number, boosting: boolean): void {
    if (
      this.isDisposed ||
      !this.ctx ||
      this.ctx.state !== 'running' ||
      !this.roverMotorGain ||
      !this.roverOsc ||
      !this.roverWhineOsc ||
      !this.roverFilter
    ) {
      return;
    }

    const now = this.ctx.currentTime;
    if (!active || this.mutedValue) {
      if (this.roverMotorActive || this.lastRoverGain > 0) {
        this.roverMotorActive = false;
        this.lastRoverGain = 0;
        this.roverAudioLastUpdateAt = now;
        this.roverMotorGain.gain.setTargetAtTime(0, now, 0.06);
      }
      return;
    }

    if (
      this.roverMotorActive &&
      now - this.roverAudioLastUpdateAt < VEHICLE_AUDIO_UPDATE_INTERVAL
    ) {
      return;
    }
    this.roverMotorActive = true;
    this.roverAudioLastUpdateAt = now;

    const s = Math.max(0, Math.min(1, speedNorm));
    const boostAdd = boosting ? 1 : 0;
    const baseFreq = 64 + s * 86 + boostAdd * 28;
    const whineFreq = baseFreq * 3.0;
    const filterFreq = 220 + s * 560 + boostAdd * 200;
    const gain = 0.016 + s * 0.034 + boostAdd * 0.014;

    const prevBaseFreq = this.lastRoverBaseFreq;
    this.lastRoverBaseFreq = this.applyTargetIfChanged(
      this.roverOsc.frequency,
      baseFreq,
      prevBaseFreq,
      now,
      PARAM_FREQ_EPSILON,
    );
    if (this.lastRoverBaseFreq !== prevBaseFreq) {
      this.roverWhineOsc.frequency.setTargetAtTime(whineFreq, now, PARAM_SMOOTH_TAU);
    }
    this.lastRoverFilterFreq = this.applyTargetIfChanged(
      this.roverFilter.frequency,
      filterFreq,
      this.lastRoverFilterFreq,
      now,
      PARAM_FREQ_EPSILON,
    );
    this.lastRoverGain = this.applyTargetIfChanged(
      this.roverMotorGain.gain,
      gain,
      this.lastRoverGain,
      now,
    );
  }

  public playRoverBoard(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) {
      return;
    }
    const now = this.ctx.currentTime;
    // Crisp door latch + gentle EV ready tone
    if (this.pinkNoiseBuffer) {
      this.playNoiseBurst(this.pinkNoiseBuffer, 'bandpass', 680, 1.4, 0.055, 0.055);
    }
    this.playTone(185, now, 0.06, 0.07, 'triangle');
    this.playTone(440, now + 0.055, 0.12, 0.045, 'sine');
    this.playTone(659.25, now + 0.11, 0.16, 0.04, 'sine');
  }

  public playRoverBump(intensity = 0.5): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) {
      return;
    }
    const clamped = Math.max(0.25, Math.min(1.0, intensity));
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(110, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.12);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.11 * clamped, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
    osc.connect(gain);
    gain.connect(this.sfxBus);
    osc.onended = () => {
      osc.onended = null;
      try {
        osc.disconnect();
        gain.disconnect();
      } catch {
        // Ignore already disconnected audio nodes
      }
    };
    osc.start(now);
    osc.stop(now + 0.15);

    if (this.pinkNoiseBuffer) {
      this.playNoiseBurst(this.pinkNoiseBuffer, 'lowpass', 420, 0.9, 0.065 * clamped, 0.11);
    }
  }

  public playSwimStrokeSplash(isSprint: boolean): void {
    if (
      !this.canPlaySfx() ||
      !this.ctx ||
      !this.whiteNoiseBuffer ||
      !this.pinkNoiseBuffer
    ) {
      return;
    }
    const pitch = 0.9 + Math.random() * 0.2;
    const gainScale = isSprint ? 1.2 : 0.86;
    // Layered underwater pull + crisp surface froth
    this.playNoiseBurst(
      this.pinkNoiseBuffer,
      'bandpass',
      460 * pitch,
      0.85,
      0.068 * gainScale,
      isSprint ? 0.18 : 0.22,
    );
    this.playNoiseBurst(
      this.whiteNoiseBuffer,
      'bandpass',
      1520 * pitch,
      1.05,
      0.046 * gainScale,
      isSprint ? 0.13 : 0.16,
    );
  }

  public playWaterEntrySplash(): void {
    if (
      !this.canPlaySfx() ||
      !this.ctx ||
      !this.whiteNoiseBuffer ||
      !this.pinkNoiseBuffer
    ) {
      return;
    }
    this.playNoiseBurst(this.pinkNoiseBuffer, 'lowpass', 420, 0.8, 0.12, 0.26);
    this.playNoiseBurst(this.whiteNoiseBuffer, 'bandpass', 1420, 0.75, 0.085, 0.24);
  }

  public playThunderRumble(intensity = 0.85, isSheltered = false): void {
    if (
      !this.canPlaySfx() ||
      !this.ctx ||
      !this.ambientBus ||
      !this.pinkNoiseBuffer
    ) {
      return;
    }

    const clamped = Math.max(0.35, Math.min(1.0, intensity));
    const now = this.ctx.currentTime;
    const shelterGain = isSheltered ? 0.72 : 1.0;

    // Deep low-passed (< 160 Hz) rolling sub-bass thunder wave (zero crack/click transients)
    const subSrc = this.ctx.createBufferSource();
    subSrc.buffer = this.pinkNoiseBuffer;
    subSrc.loop = true;

    const subFilter = this.ctx.createBiquadFilter();
    subFilter.type = 'lowpass';
    subFilter.Q.value = 0.55;
    subFilter.frequency.setValueAtTime(isSheltered ? 115 : 145, now);
    subFilter.frequency.exponentialRampToValueAtTime(52, now + 3.8);

    const subGain = this.ctx.createGain();
    const peak = 0.26 * clamped * shelterGain;
    subGain.gain.setValueAtTime(0.0001, now);
    subGain.gain.linearRampToValueAtTime(peak, now + 0.42);
    subGain.gain.linearRampToValueAtTime(peak * 0.62, now + 1.25);
    subGain.gain.linearRampToValueAtTime(peak * 0.78, now + 1.85);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 4.35);

    subSrc.connect(subFilter);
    subFilter.connect(subGain);
    subGain.connect(this.ambientBus);
    subSrc.onended = () => {
      subSrc.onended = null;
      try {
        subSrc.disconnect();
        subFilter.disconnect();
        subGain.disconnect();
      } catch {
        // Ignore already disconnected audio nodes
      }
    };
    subSrc.start(now, Math.random() * 1.2);
    subSrc.stop(now + 4.45);
  }

  public playTorchClick(enabled: boolean): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) {
      return;
    }
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    const startFreq = enabled ? 1150 : 760;
    const endFreq = enabled ? 1780 : 480;
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(endFreq, now + 0.038);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);

    osc.connect(gain);
    gain.connect(this.sfxBus);
    osc.onended = () => {
      osc.onended = null;
      try {
        osc.disconnect();
        gain.disconnect();
      } catch {
        // Ignore already disconnected audio nodes
      }
    };
    osc.start(now);
    osc.stop(now + 0.055);
  }

  public playPickupChime(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) {
      return;
    }
    const now = this.ctx.currentTime;
    this.playTone(587.33, now, 0.14, 0.09, 'sine');
    this.playTone(880.0, now + 0.065, 0.19, 0.1, 'triangle');
  }

  public playNoteChime(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) {
      return;
    }
    const now = this.ctx.currentTime;
    this.playTone(523.25, now, 0.22, 0.085, 'sine');
    this.playTone(659.25, now + 0.08, 0.24, 0.085, 'sine');
    this.playTone(783.99, now + 0.16, 0.34, 0.09, 'triangle');
  }

  public playConsumeChime(type: ConsumableType): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) {
      return;
    }
    const now = this.ctx.currentTime;
    if (type === 'water') {
      this.playTone(440, now, 0.12, 0.08, 'sine');
      this.playTone(620, now + 0.06, 0.18, 0.085, 'sine');
    } else if (type === 'battery') {
      this.playTone(493.88, now, 0.1, 0.075, 'triangle');
      this.playTone(739.99, now + 0.05, 0.18, 0.08, 'sine');
    } else if (type === 'grilled_fish') {
      this.playTone(392.0, now, 0.13, 0.075, 'sine');
      this.playTone(523.25, now + 0.06, 0.16, 0.08, 'sine');
      this.playTone(659.25, now + 0.12, 0.24, 0.085, 'triangle');
    } else {
      this.playTone(392, now, 0.14, 0.08, 'sine');
      this.playTone(523.25, now + 0.07, 0.22, 0.085, 'sine');
    }
  }

  public playWaypointPinChime(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) {
      return;
    }
    const now = this.ctx.currentTime;
    this.playTone(783.99, now, 0.11, 0.06, 'sine');
  }

  public playWaypointArrivedChime(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) {
      return;
    }
    const now = this.ctx.currentTime;
    this.playTone(659.25, now, 0.14, 0.075, 'sine');
    this.playTone(987.77, now + 0.07, 0.24, 0.075, 'triangle');
  }

  public playFusePickupChime(collectedCount: number): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) {
      return;
    }
    const now = this.ctx.currentTime;
    const base = 523.25 + Math.min(2, Math.max(0, collectedCount - 1)) * 65;
    this.playTone(base, now, 0.14, 0.08, 'triangle');
    this.playTone(base * 1.5, now + 0.06, 0.22, 0.09, 'sine');
    if (collectedCount >= 3) {
      this.playTone(base * 2.0, now + 0.13, 0.34, 0.09, 'sine');
      this.playTone(base * 2.5, now + 0.2, 0.42, 0.075, 'triangle');
    }
  }

  public playSubstationPowerUp(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) {
      return;
    }
    const now = this.ctx.currentTime;

    // 1. Heavy mechanical breaker clunk
    if (this.pinkNoiseBuffer) {
      this.playNoiseBurst(this.pinkNoiseBuffer, 'bandpass', 360, 1.4, 0.14, 0.09);
    }
    const clunkOsc = this.ctx.createOscillator();
    const clunkGain = this.ctx.createGain();
    clunkOsc.type = 'triangle';
    clunkOsc.frequency.setValueAtTime(175, now);
    clunkOsc.frequency.exponentialRampToValueAtTime(52, now + 0.11);
    clunkGain.gain.setValueAtTime(0.001, now);
    clunkGain.gain.linearRampToValueAtTime(0.16, now + 0.008);
    clunkGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);
    clunkOsc.connect(clunkGain);
    clunkGain.connect(this.sfxBus);
    clunkOsc.onended = () => {
      clunkOsc.onended = null;
      try {
        clunkOsc.disconnect();
        clunkGain.disconnect();
      } catch {
        // Ignore already disconnected audio nodes
      }
    };
    clunkOsc.start(now);
    clunkOsc.stop(now + 0.14);

    // 2. Deep synthesized electrical transformer power-up hum (55->110Hz + 120/180Hz harmonics)
    const humStart = now + 0.07;
    const humDur = 2.15;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 1.6;
    filter.frequency.setValueAtTime(140, humStart);
    filter.frequency.exponentialRampToValueAtTime(950, humStart + 0.72);
    filter.frequency.exponentialRampToValueAtTime(340, humStart + humDur);

    const humBus = this.ctx.createGain();
    humBus.gain.setValueAtTime(0.0001, humStart);
    humBus.gain.linearRampToValueAtTime(0.16, humStart + 0.28);
    humBus.gain.linearRampToValueAtTime(0.12, humStart + 1.25);
    humBus.gain.exponentialRampToValueAtTime(0.0001, humStart + humDur);

    filter.connect(humBus);
    humBus.connect(this.sfxBus);

    const oscFund = this.ctx.createOscillator();
    oscFund.type = 'sawtooth';
    oscFund.frequency.setValueAtTime(55, humStart);
    oscFund.frequency.exponentialRampToValueAtTime(110, humStart + 0.85);

    const osc120 = this.ctx.createOscillator();
    osc120.type = 'triangle';
    osc120.frequency.setValueAtTime(60, humStart);
    osc120.frequency.exponentialRampToValueAtTime(120, humStart + 0.85);

    const osc180 = this.ctx.createOscillator();
    osc180.type = 'sine';
    osc180.frequency.setValueAtTime(180, humStart);

    const g120 = this.ctx.createGain();
    g120.gain.value = 0.65;
    const g180 = this.ctx.createGain();
    g180.gain.value = 0.36;

    oscFund.connect(filter);
    osc120.connect(g120);
    g120.connect(filter);
    osc180.connect(g180);
    g180.connect(filter);

    oscFund.onended = () => {
      oscFund.onended = null;
      try {
        oscFund.disconnect();
        osc120.disconnect();
        osc180.disconnect();
        g120.disconnect();
        g180.disconnect();
        filter.disconnect();
        humBus.disconnect();
      } catch {
        // Ignore already disconnected audio nodes
      }
    };
    osc120.onended = () => {
      osc120.onended = null;
      try {
        osc120.disconnect();
      } catch {
        // Ignore already disconnected audio nodes
      }
    };
    osc180.onended = () => {
      osc180.onended = null;
      try {
        osc180.disconnect();
      } catch {
        // Ignore already disconnected audio nodes
      }
    };

    oscFund.start(humStart);
    osc120.start(humStart);
    osc180.start(humStart);
    oscFund.stop(humStart + humDur + 0.04);
    osc120.stop(humStart + humDur + 0.04);
    osc180.stop(humStart + humDur + 0.04);

    // 3. Relay lock tone
    this.playTone(440, humStart + 0.72, 0.25, 0.075, 'sine');
    this.playTone(659.25, humStart + 0.88, 0.45, 0.085, 'triangle');
  }

  public playLighthouseCalibrate(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) {
      return;
    }
    const now = this.ctx.currentTime;

    // Optical alignment sweep (330 -> 660 Hz)
    const sweepOsc = this.ctx.createOscillator();
    const sweepGain = this.ctx.createGain();
    sweepOsc.type = 'sine';
    sweepOsc.frequency.setValueAtTime(330, now);
    sweepOsc.frequency.exponentialRampToValueAtTime(660, now + 0.45);
    sweepGain.gain.setValueAtTime(0.0001, now);
    sweepGain.gain.linearRampToValueAtTime(0.085, now + 0.08);
    sweepGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.52);

    sweepOsc.connect(sweepGain);
    sweepGain.connect(this.sfxBus);
    sweepOsc.onended = () => {
      sweepOsc.onended = null;
      try {
        sweepOsc.disconnect();
        sweepGain.disconnect();
      } catch {
        // Ignore already disconnected audio nodes
      }
    };
    sweepOsc.start(now);
    sweepOsc.stop(now + 0.54);

    // Resonant crystal major lock chord
    const lockTime = now + 0.42;
    this.playTone(523.25, lockTime, 0.95, 0.075, 'sine');
    this.playTone(659.25, lockTime + 0.06, 0.9, 0.07, 'sine');
    this.playTone(783.99, lockTime + 0.12, 0.85, 0.065, 'triangle');
    this.playTone(1046.5, lockTime + 0.18, 0.82, 0.06, 'sine');
  }

  public playWatchtowerRescueTransmit(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) {
      return;
    }
    const now = this.ctx.currentTime;

    // 1. Radio telemetry burst & carrier sequence (0.0s .. 1.35s)
    if (this.whiteNoiseBuffer) {
      const staticSrc = this.ctx.createBufferSource();
      staticSrc.buffer = this.whiteNoiseBuffer;
      staticSrc.loop = true;

      const staticFilter = this.ctx.createBiquadFilter();
      staticFilter.type = 'bandpass';
      staticFilter.frequency.value = 1850;
      staticFilter.Q.value = 1.4;

      const staticGain = this.ctx.createGain();
      staticGain.gain.setValueAtTime(0.0001, now);
      staticGain.gain.linearRampToValueAtTime(0.045, now + 0.06);
      staticGain.gain.linearRampToValueAtTime(0.032, now + 1.1);
      staticGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.35);

      staticSrc.connect(staticFilter);
      staticFilter.connect(staticGain);
      staticGain.connect(this.sfxBus);
      staticSrc.onended = () => {
        staticSrc.onended = null;
        try {
          staticSrc.disconnect();
          staticFilter.disconnect();
          staticGain.disconnect();
        } catch {
          // Ignore already disconnected audio nodes
        }
      };
      staticSrc.start(now, Math.random() * 1.2);
      staticSrc.stop(now + 1.38);
    }

    const telemetryNotes: ReadonlyArray<[number, number, number]> = [
      [1320, 0.04, 0.11],
      [1760, 0.2, 0.11],
      [1568, 0.38, 0.13],
      [2093, 0.56, 0.18],
      [1760, 0.82, 0.14],
      [2093, 1.02, 0.24],
    ];
    for (let i = 0; i < telemetryNotes.length; i += 1) {
      const [freq, offset, dur] = telemetryNotes[i];
      this.playTone(freq, now + offset, dur, 0.065, 'sine');
    }

    // 2. Distant echoing deep ship horn from offshore (+1.35s) + softer strait echo (+2.9s)
    this.playShipHornBlast(1.35, 1.0, 2.6, 360);
    this.playShipHornBlast(2.9, 0.42, 2.1, 240);
  }

  public playDistantShipHorn(): void {
    if (!this.canPlaySfx()) {
      return;
    }
    this.playShipHornBlast(0, 0.65, 1.8, 320);
    this.playShipHornBlast(1.55, 0.28, 1.5, 220);
  }

  public playLockedBuzz(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) {
      return;
    }
    const now = this.ctx.currentTime;
    this.playTone(210, now, 0.075, 0.075, 'sawtooth');
    this.playTone(175, now + 0.085, 0.09, 0.07, 'sawtooth');
  }

  public playRescueCompleteFanfare(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) {
      return;
    }
    const now = this.ctx.currentTime;
    const notes: ReadonlyArray<[number, number, number, OscillatorType]> = [
      [392.0, 0.0, 0.34, 'sine'],
      [493.88, 0.12, 0.36, 'sine'],
      [587.33, 0.24, 0.4, 'triangle'],
      [739.99, 0.36, 0.48, 'sine'],
      [880.0, 0.5, 0.72, 'triangle'],
    ];
    for (let i = 0; i < notes.length; i += 1) {
      const [freq, offset, dur, type] = notes[i];
      this.playTone(freq, now + offset, dur, 0.08, type);
    }
  }

  public playCampfireIgnite(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) {
      return;
    }
    const now = this.ctx.currentTime;
    // Crisp flint spark strike
    if (this.whiteNoiseBuffer) {
      this.playNoiseBurst(this.whiteNoiseBuffer, 'highpass', 2600, 1.4, 0.12, 0.045);
    }
    this.playTone(1860, now, 0.04, 0.06, 'triangle');
    // Warm flame catch whoosh
    if (this.pinkNoiseBuffer) {
      this.playNoiseBurst(this.pinkNoiseBuffer, 'bandpass', 480, 0.8, 0.13, 0.32);
    }
    this.playTone(329.63, now + 0.08, 0.28, 0.075, 'sine');
    this.playTone(493.88, now + 0.15, 0.34, 0.08, 'triangle');
  }

  public playCookSizzleChime(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) {
      return;
    }
    const now = this.ctx.currentTime;
    // Warm skillet sizzle burst + savory amber chime
    if (this.whiteNoiseBuffer) {
      this.playNoiseBurst(this.whiteNoiseBuffer, 'bandpass', 3600, 0.9, 0.085, 0.28);
      this.playNoiseBurst(this.whiteNoiseBuffer, 'highpass', 4800, 0.8, 0.05, 0.36);
    }
    this.playTone(523.25, now + 0.06, 0.22, 0.07, 'sine');
    this.playTone(659.25, now + 0.15, 0.26, 0.08, 'sine');
    this.playTone(783.99, now + 0.24, 0.38, 0.085, 'triangle');
  }

  public playFishingCast(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) {
      return;
    }
    const now = this.ctx.currentTime;
    const whooshStart = now + 0.16;

    // 1. Soft rod whip whoosh synced with forward swing
    if (this.whiteNoiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.whiteNoiseBuffer;
      const offset = Math.random() * Math.max(0.1, NOISE_DURATION_SEC - 0.3);

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = 1.25;
      filter.frequency.setValueAtTime(1450, whooshStart);
      filter.frequency.exponentialRampToValueAtTime(520, whooshStart + 0.18);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, whooshStart);
      gain.gain.linearRampToValueAtTime(0.07, whooshStart + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, whooshStart + 0.19);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.sfxBus);
      src.onended = () => {
        src.onended = null;
        try {
          src.disconnect();
          filter.disconnect();
          gain.disconnect();
        } catch {
          // Ignore already disconnected audio nodes
        }
      };
      src.start(whooshStart, offset, 0.2);
    }

    const whooshOsc = this.ctx.createOscillator();
    const whooshGain = this.ctx.createGain();
    whooshOsc.type = 'sine';
    whooshOsc.frequency.setValueAtTime(480, whooshStart);
    whooshOsc.frequency.exponentialRampToValueAtTime(240, whooshStart + 0.16);
    whooshGain.gain.setValueAtTime(0.0001, whooshStart);
    whooshGain.gain.linearRampToValueAtTime(0.045, whooshStart + 0.025);
    whooshGain.gain.exponentialRampToValueAtTime(0.0001, whooshStart + 0.17);
    whooshOsc.connect(whooshGain);
    whooshGain.connect(this.sfxBus);
    whooshOsc.onended = () => {
      whooshOsc.onended = null;
      try {
        whooshOsc.disconnect();
        whooshGain.disconnect();
      } catch {
        // Ignore already disconnected audio nodes
      }
    };
    whooshOsc.start(whooshStart);
    whooshOsc.stop(whooshStart + 0.18);

    // 2. Delayed bobber water plop at +0.54s matching parabolic splashdown
    const plopStart = now + 0.54;
    const plopOsc = this.ctx.createOscillator();
    const plopGain = this.ctx.createGain();
    plopOsc.type = 'sine';
    plopOsc.frequency.setValueAtTime(660, plopStart);
    plopOsc.frequency.exponentialRampToValueAtTime(260, plopStart + 0.055);
    plopGain.gain.setValueAtTime(0.0001, plopStart);
    plopGain.gain.linearRampToValueAtTime(0.065, plopStart + 0.008);
    plopGain.gain.exponentialRampToValueAtTime(0.0001, plopStart + 0.075);
    plopOsc.connect(plopGain);
    plopGain.connect(this.sfxBus);
    plopOsc.onended = () => {
      plopOsc.onended = null;
      try {
        plopOsc.disconnect();
        plopGain.disconnect();
      } catch {
        // Ignore already disconnected audio nodes
      }
    };
    plopOsc.start(plopStart);
    plopOsc.stop(plopStart + 0.085);

    this.playTone(480, plopStart + 0.03, 0.06, 0.04, 'sine');

    if (this.pinkNoiseBuffer) {
      const splashSrc = this.ctx.createBufferSource();
      splashSrc.buffer = this.pinkNoiseBuffer;
      const offset = Math.random() * Math.max(0.1, NOISE_DURATION_SEC - 0.2);

      const splashFilter = this.ctx.createBiquadFilter();
      splashFilter.type = 'bandpass';
      splashFilter.frequency.value = 740;
      splashFilter.Q.value = 1.0;

      const splashGain = this.ctx.createGain();
      splashGain.gain.setValueAtTime(0.0001, plopStart);
      splashGain.gain.linearRampToValueAtTime(0.04, plopStart + 0.01);
      splashGain.gain.exponentialRampToValueAtTime(0.0001, plopStart + 0.075);

      splashSrc.connect(splashFilter);
      splashFilter.connect(splashGain);
      splashGain.connect(this.sfxBus);
      splashSrc.onended = () => {
        splashSrc.onended = null;
        try {
          splashSrc.disconnect();
          splashFilter.disconnect();
          splashGain.disconnect();
        } catch {
          // Ignore already disconnected audio nodes
        }
      };
      splashSrc.start(plopStart, offset, 0.085);
    }
  }

  public playFishingNibble(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) {
      return;
    }
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(430, now);
    osc.frequency.exponentialRampToValueAtTime(300, now + 0.065);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.032, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);
    osc.connect(gain);
    gain.connect(this.sfxBus);
    osc.onended = () => {
      osc.onended = null;
      try {
        osc.disconnect();
        gain.disconnect();
      } catch {
        // Ignore already disconnected audio nodes
      }
    };
    osc.start(now);
    osc.stop(now + 0.08);

    if (this.pinkNoiseBuffer) {
      this.playNoiseBurst(this.pinkNoiseBuffer, 'bandpass', 900, 1.1, 0.022, 0.04);
    }
  }

  public playFishingBiteAlert(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) {
      return;
    }
    const now = this.ctx.currentTime;
    if (this.whiteNoiseBuffer) {
      this.playNoiseBurst(this.whiteNoiseBuffer, 'bandpass', 1650, 0.95, 0.088, 0.16);
    }
    if (this.pinkNoiseBuffer) {
      this.playNoiseBurst(this.pinkNoiseBuffer, 'lowpass', 520, 0.85, 0.078, 0.18);
    }
    this.playTone(880.0, now, 0.11, 0.095, 'sine');
    this.playTone(1318.51, now + 0.065, 0.2, 0.095, 'triangle');
  }

  public playFishingReelStart(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) {
      return;
    }
    const now = this.ctx.currentTime;
    if (this.whiteNoiseBuffer) {
      this.playNoiseBurst(this.whiteNoiseBuffer, 'bandpass', 1480, 0.95, 0.072, 0.14);
    }
    if (this.pinkNoiseBuffer) {
      this.playNoiseBurst(this.pinkNoiseBuffer, 'lowpass', 480, 0.85, 0.055, 0.15);
    }

    for (let i = 0; i < 5; i += 1) {
      const clickAt = now + 0.06 + i * 0.11;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      const startFreq = 860 + (i % 2) * 140;
      osc.frequency.setValueAtTime(startFreq, clickAt);
      osc.frequency.exponentialRampToValueAtTime(520, clickAt + 0.024);

      gain.gain.setValueAtTime(0.0001, clickAt);
      gain.gain.linearRampToValueAtTime(0.045, clickAt + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, clickAt + 0.028);

      osc.connect(gain);
      gain.connect(this.sfxBus);
      osc.onended = () => {
        osc.onended = null;
        try {
          osc.disconnect();
          gain.disconnect();
        } catch {
          // Ignore already disconnected audio nodes
        }
      };
      osc.start(clickAt);
      osc.stop(clickAt + 0.032);
    }
  }

  public playFishingCatchFanfare(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) {
      return;
    }
    const now = this.ctx.currentTime;
    if (this.whiteNoiseBuffer) {
      this.playNoiseBurst(this.whiteNoiseBuffer, 'bandpass', 1400, 1.0, 0.06, 0.13);
    }
    this.playTone(523.25, now, 0.14, 0.08, 'sine');
    this.playTone(659.25, now + 0.065, 0.16, 0.08, 'sine');
    this.playTone(783.99, now + 0.13, 0.18, 0.08, 'triangle');
    this.playTone(1046.5, now + 0.195, 0.3, 0.085, 'triangle');
  }

  public playFishingReelCancel(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) {
      return;
    }
    const now = this.ctx.currentTime;
    if (this.whiteNoiseBuffer) {
      this.playNoiseBurst(this.whiteNoiseBuffer, 'bandpass', 1250, 1.3, 0.035, 0.085);
    }
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(380, now);
    osc.frequency.exponentialRampToValueAtTime(540, now + 0.07);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.03, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);
    osc.connect(gain);
    gain.connect(this.sfxBus);
    osc.onended = () => {
      osc.onended = null;
      try {
        osc.disconnect();
        gain.disconnect();
      } catch {
        // Ignore already disconnected audio nodes
      }
    };
    osc.start(now);
    osc.stop(now + 0.085);
  }

  public playCookSizzleTick(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus || !this.whiteNoiseBuffer) {
      return;
    }
    this.playNoiseBurst(this.whiteNoiseBuffer, 'bandpass', 3800, 1.0, 0.032, 0.26);
    if (this.pinkNoiseBuffer) {
      this.playNoiseBurst(this.pinkNoiseBuffer, 'bandpass', 2400, 1.2, 0.015, 0.14);
    }
  }

  public playMorningWakeChime(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) {
      return;
    }
    const now = this.ctx.currentTime;
    this.playTone(440.0, now, 0.36, 0.065, 'sine');
    this.playTone(554.37, now + 0.12, 0.38, 0.07, 'sine');
    this.playTone(659.25, now + 0.24, 0.45, 0.075, 'triangle');
    this.playTone(880.0, now + 0.38, 0.62, 0.07, 'sine');
  }

  public playLightSwitchClick(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) {
      return;
    }
    const now = this.ctx.currentTime;
    this.playTone(1480, now, 0.028, 0.08, 'triangle');
    this.playTone(640, now + 0.018, 0.036, 0.055, 'square');
  }

  public playKeycardPickup(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) {
      return;
    }
    const now = this.ctx.currentTime;
    this.playTone(783.99, now, 0.09, 0.075, 'sine');
    this.playTone(1046.5, now + 0.07, 0.11, 0.08, 'sine');
    this.playTone(1318.51, now + 0.14, 0.24, 0.085, 'triangle');
  }

  public playBlastDoorHydraulicOpen(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) {
      return;
    }
    const now = this.ctx.currentTime;

    // 1. Electronic RFID badge acceptance double-beep
    this.playTone(987.77, now, 0.08, 0.07, 'sine');
    this.playTone(1318.51, now + 0.11, 0.14, 0.085, 'sine');

    // 2. Pneumatic seal release hiss
    if (this.whiteNoiseBuffer) {
      const hissSrc = this.ctx.createBufferSource();
      hissSrc.buffer = this.whiteNoiseBuffer;
      hissSrc.loop = true;

      const hissFilter = this.ctx.createBiquadFilter();
      hissFilter.type = 'bandpass';
      hissFilter.Q.value = 1.1;
      hissFilter.frequency.setValueAtTime(2400, now + 0.2);
      hissFilter.frequency.exponentialRampToValueAtTime(520, now + 0.78);

      const hissGain = this.ctx.createGain();
      hissGain.gain.setValueAtTime(0.0001, now + 0.2);
      hissGain.gain.linearRampToValueAtTime(0.085, now + 0.26);
      hissGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.8);

      hissSrc.connect(hissFilter);
      hissFilter.connect(hissGain);
      hissGain.connect(this.sfxBus);
      hissSrc.onended = () => {
        hissSrc.onended = null;
        try {
          hissSrc.disconnect();
          hissFilter.disconnect();
          hissGain.disconnect();
        } catch {
          // Ignore already disconnected audio nodes
        }
      };
      hissSrc.start(now + 0.2, Math.random() * 0.5);
      hissSrc.stop(now + 0.84);
    }

    // 3. Deep hydraulic piston & heavy sliding steel door rumble
    const slideStart = now + 0.28;
    const slideDur = 1.85;
    const slideFilter = this.ctx.createBiquadFilter();
    slideFilter.type = 'lowpass';
    slideFilter.Q.value = 1.4;
    slideFilter.frequency.setValueAtTime(220, slideStart);
    slideFilter.frequency.linearRampToValueAtTime(380, slideStart + 0.45);
    slideFilter.frequency.exponentialRampToValueAtTime(140, slideStart + slideDur);

    const slideBus = this.ctx.createGain();
    slideBus.gain.setValueAtTime(0.0001, slideStart);
    slideBus.gain.linearRampToValueAtTime(0.16, slideStart + 0.2);
    slideBus.gain.linearRampToValueAtTime(0.13, slideStart + slideDur * 0.75);
    slideBus.gain.exponentialRampToValueAtTime(0.0001, slideStart + slideDur);

    slideFilter.connect(slideBus);
    slideBus.connect(this.sfxBus);

    const oscLow = this.ctx.createOscillator();
    oscLow.type = 'sawtooth';
    oscLow.frequency.setValueAtTime(58, slideStart);
    oscLow.frequency.linearRampToValueAtTime(44, slideStart + slideDur);

    const oscSub = this.ctx.createOscillator();
    oscSub.type = 'triangle';
    oscSub.frequency.setValueAtTime(86, slideStart);
    oscSub.frequency.linearRampToValueAtTime(66, slideStart + slideDur);

    const subGain = this.ctx.createGain();
    subGain.gain.value = 0.7;

    oscLow.connect(slideFilter);
    oscSub.connect(subGain);
    subGain.connect(slideFilter);

    oscLow.onended = () => {
      oscLow.onended = null;
      try {
        oscLow.disconnect();
        oscSub.disconnect();
        subGain.disconnect();
        slideFilter.disconnect();
        slideBus.disconnect();
      } catch {
        // Ignore already disconnected audio nodes
      }
    };
    oscSub.onended = () => {
      oscSub.onended = null;
      try {
        oscSub.disconnect();
      } catch {
        // Ignore already disconnected audio nodes
      }
    };

    oscLow.start(slideStart);
    oscSub.start(slideStart);
    oscLow.stop(slideStart + slideDur + 0.04);
    oscSub.stop(slideStart + slideDur + 0.04);

    // 4. Heavy steel latch end-stop thud
    this.playTone(88, now + 2.06, 0.2, 0.11, 'triangle');
    this.playTone(132, now + 2.07, 0.14, 0.06, 'sine');
  }

  private playShipHornBlast(
    startOffsetSec: number,
    gainScale: number,
    durationSec: number,
    cutoffHz: number,
  ): void {
    if (!this.ctx || !this.sfxBus) {
      return;
    }
    const start = this.ctx.currentTime + startOffsetSec;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoffHz, start);
    filter.Q.value = 1.1;

    const hornGain = this.ctx.createGain();
    const peak = 0.22 * gainScale;
    hornGain.gain.setValueAtTime(0.0001, start);
    hornGain.gain.linearRampToValueAtTime(peak, start + 0.26);
    hornGain.gain.linearRampToValueAtTime(peak * 0.86, start + durationSec * 0.65);
    hornGain.gain.exponentialRampToValueAtTime(0.0001, start + durationSec);

    filter.connect(hornGain);
    hornGain.connect(this.sfxBus);

    const osc92 = this.ctx.createOscillator();
    osc92.type = 'sawtooth';
    osc92.frequency.setValueAtTime(92, start);
    osc92.frequency.linearRampToValueAtTime(90.5, start + durationSec);

    const osc138 = this.ctx.createOscillator();
    osc138.type = 'triangle';
    osc138.frequency.setValueAtTime(138.5, start);
    osc138.frequency.linearRampToValueAtTime(136.5, start + durationSec);

    const osc184 = this.ctx.createOscillator();
    osc184.type = 'sine';
    osc184.frequency.setValueAtTime(184.2, start);

    const g138 = this.ctx.createGain();
    g138.gain.value = 0.68;
    const g184 = this.ctx.createGain();
    g184.gain.value = 0.44;

    osc92.connect(filter);
    osc138.connect(g138);
    g138.connect(filter);
    osc184.connect(g184);
    g184.connect(filter);

    osc92.onended = () => {
      osc92.onended = null;
      try {
        osc92.disconnect();
        osc138.disconnect();
        osc184.disconnect();
        g138.disconnect();
        g184.disconnect();
        filter.disconnect();
        hornGain.disconnect();
      } catch {
        // Ignore already disconnected audio nodes
      }
    };
    osc138.onended = () => {
      osc138.onended = null;
      try {
        osc138.disconnect();
      } catch {
        // Ignore already disconnected audio nodes
      }
    };
    osc184.onended = () => {
      osc184.onended = null;
      try {
        osc184.disconnect();
      } catch {
        // Ignore already disconnected audio nodes
      }
    };

    osc92.start(start);
    osc138.start(start);
    osc184.start(start);
    osc92.stop(start + durationSec + 0.04);
    osc138.stop(start + durationSec + 0.04);
    osc184.stop(start + durationSec + 0.04);
  }

  public dispose(): void {
    if (this.isDisposed) {
      return;
    }
    this.isDisposed = true;

    window.removeEventListener('pointerdown', this.boundUnlock);
    window.removeEventListener('keydown', this.boundUnlock);

    for (let i = 0; i < this.loopingNodes.length; i += 1) {
      try {
        this.loopingNodes[i].stop();
        this.loopingNodes[i].disconnect();
      } catch {
        // Ignore already stopped audio nodes
      }
    }
    this.loopingNodes.length = 0;

    try {
      this.oceanFilter?.disconnect();
      this.oceanGain?.disconnect();
      this.streamGain?.disconnect();
      this.breezeGain?.disconnect();
      this.rainBodyGain?.disconnect();
      this.rainSheetGain?.disconnect();
      this.rainShelterFilter?.disconnect();
      this.rainMasterGain?.disconnect();
      this.boatFilter?.disconnect();
      this.boatEngineGain?.disconnect();
      this.boatWakeFilter?.disconnect();
      this.boatWakeGain?.disconnect();
      this.roverFilter?.disconnect();
      this.roverMotorGain?.disconnect();
      this.ambientBus?.disconnect();
      this.sfxBus?.disconnect();
      this.sfxMasterGain?.disconnect();
      this.masterGain?.disconnect();
      this.masterCompressor?.disconnect();
    } catch {
      // Ignore already disconnected audio nodes
    }

    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.masterGain = null;
    this.masterCompressor = null;
    this.sfxMasterGain = null;
    this.ambientBus = null;
    this.sfxBus = null;
    this.oceanGain = null;
    this.oceanFilter = null;
    this.streamGain = null;
    this.breezeGain = null;
    this.rainBodyGain = null;
    this.rainSheetGain = null;
    this.rainMasterGain = null;
    this.rainShelterFilter = null;
    this.boatOsc = null;
    this.boatSubOsc = null;
    this.boatFilter = null;
    this.boatEngineGain = null;
    this.boatWakeFilter = null;
    this.boatWakeGain = null;
    this.roverOsc = null;
    this.roverWhineOsc = null;
    this.roverFilter = null;
    this.roverMotorGain = null;
    this.roverMotorActive = false;

    this.lastOceanGain = -1;
    this.lastStreamGain = -1;
    this.lastBreezeGain = -1;
    this.lastRainCutoff = -1;
    this.lastRainBodyGain = -1;
    this.lastRainSheetGain = -1;
    this.lastRainMasterGain = -1;
    this.boatAudioLastUpdateAt = -1;
    this.lastBoatEngineGain = 0;
    this.lastBoatWakeGain = 0;
    this.lastBoatBaseFreq = -1;
    this.lastBoatFilterFreq = -1;
    this.lastBoatWakeCutoff = -1;
    this.roverAudioLastUpdateAt = -1;
    this.lastRoverGain = 0;
    this.lastRoverBaseFreq = -1;
    this.lastRoverFilterFreq = -1;

    this.whiteNoiseBuffer = null;
    this.pinkNoiseBuffer = null;
    this.onContextReadyCb = null;
  }

  public unlock(): void {
    if (this.isDisposed || (this.ctx && this.ctx.state === 'running')) {
      return;
    }

    if (!this.ctx) {
      const AudioCtx = window.AudioContext;
      if (!AudioCtx) {
        return;
      }
      try {
        this.ctx = new AudioCtx({ latencyHint: 'playback' });
      } catch {
        this.ctx = new AudioCtx();
      }
      this.buildAudioGraph(this.ctx);
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  private buildAudioGraph(ctx: AudioContext): void {
    this.whiteNoiseBuffer = this.createNoiseBuffer(ctx, false);
    this.pinkNoiseBuffer = this.createNoiseBuffer(ctx, true);

    this.masterCompressor = ctx.createDynamicsCompressor();
    this.masterCompressor.threshold.value = -2;
    this.masterCompressor.knee.value = 8;
    this.masterCompressor.ratio.value = 3;
    this.masterCompressor.attack.value = 0.005;
    this.masterCompressor.release.value = 0.2;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.mutedValue ? 0 : 1.0;
    this.masterGain.connect(this.masterCompressor);
    this.masterCompressor.connect(ctx.destination);

    this.sfxMasterGain = ctx.createGain();
    this.sfxMasterGain.gain.value = 0.72 * this.sfxVolumeValue;
    this.sfxMasterGain.connect(this.masterGain);

    this.ambientBus = ctx.createGain();
    this.ambientBus.gain.value = 0.85;
    this.ambientBus.connect(this.sfxMasterGain);

    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = 0.9;
    this.sfxBus.connect(this.sfxMasterGain);

    this.onContextReadyCb?.(ctx, this.masterGain);

    // 1. Ocean surf wash (high-passed > 250 Hz -> gentle wave-modulated lowpass)
    const oceanSrc = ctx.createBufferSource();
    oceanSrc.buffer = this.pinkNoiseBuffer;
    oceanSrc.loop = true;

    const oceanHp = ctx.createBiquadFilter();
    oceanHp.type = 'highpass';
    oceanHp.frequency.value = 280;
    oceanHp.Q.value = 0.7;

    this.oceanFilter = ctx.createBiquadFilter();
    this.oceanFilter.type = 'lowpass';
    this.oceanFilter.frequency.value = 960;
    this.oceanFilter.Q.value = 0.65;

    const oceanLfo = ctx.createOscillator();
    oceanLfo.type = 'sine';
    oceanLfo.frequency.value = 0.13;
    const oceanLfoGain = ctx.createGain();
    oceanLfoGain.gain.value = 220;
    oceanLfo.connect(oceanLfoGain);
    oceanLfoGain.connect(this.oceanFilter.frequency);

    this.oceanGain = ctx.createGain();
    this.oceanGain.gain.value = 0.0;

    oceanSrc.connect(oceanHp);
    oceanHp.connect(this.oceanFilter);
    this.oceanFilter.connect(this.oceanGain);
    this.oceanGain.connect(this.ambientBus);

    oceanSrc.start(0, 0);
    oceanLfo.start();
    this.loopingNodes.push(oceanSrc, oceanLfo);

    // 2. Rainforest stream babble bed (high-passed > 250 Hz -> dual bandpass filters)
    const streamSrc = ctx.createBufferSource();
    streamSrc.buffer = this.pinkNoiseBuffer;
    streamSrc.loop = true;

    const streamHp = ctx.createBiquadFilter();
    streamHp.type = 'highpass';
    streamHp.frequency.value = 320;
    streamHp.Q.value = 0.7;

    const streamBandLow = ctx.createBiquadFilter();
    streamBandLow.type = 'bandpass';
    streamBandLow.frequency.value = 950;
    streamBandLow.Q.value = 1.25;

    const streamBandHigh = ctx.createBiquadFilter();
    streamBandHigh.type = 'bandpass';
    streamBandHigh.frequency.value = 2200;
    streamBandHigh.Q.value = 1.8;

    const streamLfo = ctx.createOscillator();
    streamLfo.type = 'sine';
    streamLfo.frequency.value = 0.42;
    const streamLfoGain = ctx.createGain();
    streamLfoGain.gain.value = 220;
    streamLfo.connect(streamLfoGain);
    streamLfoGain.connect(streamBandHigh.frequency);

    this.streamGain = ctx.createGain();
    this.streamGain.gain.value = 0.0;

    streamSrc.connect(streamHp);
    streamHp.connect(streamBandLow);
    streamHp.connect(streamBandHigh);
    streamBandLow.connect(this.streamGain);
    streamBandHigh.connect(this.streamGain);
    this.streamGain.connect(this.ambientBus);

    streamSrc.start(0, 1.1);
    streamLfo.start();
    this.loopingNodes.push(streamSrc, streamLfo);

    // 3. Soft tropical palm breeze bed
    const breezeSrc = ctx.createBufferSource();
    breezeSrc.buffer = this.pinkNoiseBuffer;
    breezeSrc.loop = true;

    const breezeFilter = ctx.createBiquadFilter();
    breezeFilter.type = 'bandpass';
    breezeFilter.frequency.value = 680;
    breezeFilter.Q.value = 0.9;

    const breezeLfo = ctx.createOscillator();
    breezeLfo.type = 'sine';
    breezeLfo.frequency.value = 0.09;
    const breezeLfoGain = ctx.createGain();
    breezeLfoGain.gain.value = 160;
    breezeLfo.connect(breezeLfoGain);
    breezeLfoGain.connect(breezeFilter.frequency);

    this.breezeGain = ctx.createGain();
    this.breezeGain.gain.value = 0.012;

    breezeSrc.connect(breezeFilter);
    breezeFilter.connect(this.breezeGain);
    this.breezeGain.connect(this.ambientBus);

    breezeSrc.start(0, 2.3);
    breezeLfo.start();
    this.loopingNodes.push(breezeSrc, breezeLfo);

    // 4. Tropical rain & storm sub-chain routed through crisp shelter lowpass filter
    this.rainShelterFilter = ctx.createBiquadFilter();
    this.rainShelterFilter.type = 'lowpass';
    this.rainShelterFilter.frequency.value = 1900;
    this.rainShelterFilter.Q.value = 0.5;

    this.rainMasterGain = ctx.createGain();
    this.rainMasterGain.gain.value = 0.0;
    this.rainShelterFilter.connect(this.rainMasterGain);
    this.rainMasterGain.connect(this.ambientBus);

    // 4a. Crisp rainfall body (650 Hz high-passed white noise — zero cabin rumble)
    const rainBodySrc = ctx.createBufferSource();
    rainBodySrc.buffer = this.whiteNoiseBuffer;
    rainBodySrc.loop = true;

    const rainBodyHp = ctx.createBiquadFilter();
    rainBodyHp.type = 'highpass';
    rainBodyHp.frequency.value = 650;
    rainBodyHp.Q.value = 0.7;

    this.rainBodyGain = ctx.createGain();
    this.rainBodyGain.gain.value = 0.0;

    rainBodySrc.connect(rainBodyHp);
    rainBodyHp.connect(this.rainBodyGain);
    this.rainBodyGain.connect(this.rainShelterFilter);
    rainBodySrc.start(0, 0.7);
    this.loopingNodes.push(rainBodySrc);

    // 4b. Rain sheet & storm wind wash (650 Hz high-passed modulated pink noise)
    const rainSheetSrc = ctx.createBufferSource();
    rainSheetSrc.buffer = this.pinkNoiseBuffer;
    rainSheetSrc.loop = true;

    const rainSheetHp = ctx.createBiquadFilter();
    rainSheetHp.type = 'highpass';
    rainSheetHp.frequency.value = 650;
    rainSheetHp.Q.value = 0.7;

    const rainSheetBand = ctx.createBiquadFilter();
    rainSheetBand.type = 'bandpass';
    rainSheetBand.frequency.value = 1550;
    rainSheetBand.Q.value = 0.75;

    const rainLfo = ctx.createOscillator();
    rainLfo.type = 'sine';
    rainLfo.frequency.value = 0.17;
    const rainLfoGain = ctx.createGain();
    rainLfoGain.gain.value = 180;
    rainLfo.connect(rainLfoGain);
    rainLfoGain.connect(rainSheetBand.frequency);

    this.rainSheetGain = ctx.createGain();
    this.rainSheetGain.gain.value = 0.0;

    rainSheetSrc.connect(rainSheetHp);
    rainSheetHp.connect(rainSheetBand);
    rainSheetBand.connect(this.rainSheetGain);
    this.rainSheetGain.connect(this.rainShelterFilter);
    rainSheetSrc.start(0, 3.1);
    rainLfo.start();
    this.loopingNodes.push(rainSheetSrc, rainLfo);

    // 5. Coastal outboard motor hum + hull wake wash (ramped smoothly while piloting)
    this.boatOsc = ctx.createOscillator();
    this.boatOsc.type = 'sawtooth';
    this.boatOsc.frequency.value = 42;

    this.boatSubOsc = ctx.createOscillator();
    this.boatSubOsc.type = 'triangle';
    this.boatSubOsc.frequency.value = 21;

    const boatSubGain = ctx.createGain();
    boatSubGain.gain.value = 0.72;

    this.boatFilter = ctx.createBiquadFilter();
    this.boatFilter.type = 'lowpass';
    this.boatFilter.frequency.value = 145;
    this.boatFilter.Q.value = 1.4;

    this.boatEngineGain = ctx.createGain();
    this.boatEngineGain.gain.value = 0.0;

    this.boatOsc.connect(this.boatFilter);
    this.boatSubOsc.connect(boatSubGain);
    boatSubGain.connect(this.boatFilter);
    this.boatFilter.connect(this.boatEngineGain);
    this.boatEngineGain.connect(this.sfxBus);

    this.boatOsc.start();
    this.boatSubOsc.start();
    this.loopingNodes.push(this.boatOsc, this.boatSubOsc);

    const boatWakeSrc = ctx.createBufferSource();
    boatWakeSrc.buffer = this.pinkNoiseBuffer;
    boatWakeSrc.loop = true;

    this.boatWakeFilter = ctx.createBiquadFilter();
    this.boatWakeFilter.type = 'bandpass';
    this.boatWakeFilter.frequency.value = 540;
    this.boatWakeFilter.Q.value = 0.65;

    this.boatWakeGain = ctx.createGain();
    this.boatWakeGain.gain.value = 0.0;

    boatWakeSrc.connect(this.boatWakeFilter);
    this.boatWakeFilter.connect(this.boatWakeGain);
    this.boatWakeGain.connect(this.ambientBus);
    boatWakeSrc.start(0, 1.8);
    this.loopingNodes.push(boatWakeSrc);

    // 5b. Soft electric/utility Rover motor hum (ramped smoothly while driving)
    this.roverOsc = ctx.createOscillator();
    this.roverOsc.type = 'triangle';
    this.roverOsc.frequency.value = 64;

    this.roverWhineOsc = ctx.createOscillator();
    this.roverWhineOsc.type = 'sine';
    this.roverWhineOsc.frequency.value = 192;

    const roverWhineGain = ctx.createGain();
    roverWhineGain.gain.value = 0.24;

    this.roverFilter = ctx.createBiquadFilter();
    this.roverFilter.type = 'lowpass';
    this.roverFilter.frequency.value = 220;
    this.roverFilter.Q.value = 1.1;

    this.roverMotorGain = ctx.createGain();
    this.roverMotorGain.gain.value = 0.0;

    this.roverOsc.connect(this.roverFilter);
    this.roverWhineOsc.connect(roverWhineGain);
    roverWhineGain.connect(this.roverFilter);
    this.roverFilter.connect(this.roverMotorGain);
    this.roverMotorGain.connect(this.sfxBus);

    this.roverOsc.start();
    this.roverWhineOsc.start();
    this.loopingNodes.push(this.roverOsc, this.roverWhineOsc);
  }

  private createNoiseBuffer(ctx: AudioContext, pink: boolean): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const length = Math.floor(sampleRate * NOISE_DURATION_SEC);
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);

    if (!pink) {
      for (let i = 0; i < length; i += 1) {
        data[i] = Math.random() * 2 - 1;
      }
    } else {
      // Paul Kellet pink noise filter
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let b3 = 0;
      let b4 = 0;
      let b5 = 0;
      let b6 = 0;
      for (let i = 0; i < length; i += 1) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.969 * b2 + white * 0.153852;
        b3 = 0.8665 * b3 + white * 0.3104856;
        b4 = 0.55 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.016898;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
        b6 = white * 0.115926;
      }
    }

    // Smooth crossfade loop seam on all noise buffers so looping ambient beds never click
    const seamSamples = Math.min(512, Math.floor(length * 0.05));
    for (let i = 0; i < seamSamples; i += 1) {
      const alpha = i / seamSamples;
      data[i] = data[i] * alpha + data[length - seamSamples + i] * (1 - alpha);
    }

    return buffer;
  }

  private updateAmbientBeds(
    px: number,
    py: number,
    pz: number,
    elapsedSeconds: number,
    weather?: WeatherAudioState,
  ): void {
    if (!this.ctx || !this.oceanGain || !this.streamGain || !this.breezeGain) {
      return;
    }

    const now = this.ctx.currentTime;
    const indoors = weather ? weather.isSheltered : isInsideBuilding(px, py, pz);
    const indoorDamp = indoors ? 0.42 : 1.0;
    const rain = weather ? Math.max(0, Math.min(1, weather.rainIntensity)) : 0;
    const storm = weather ? Math.max(0, Math.min(1, weather.stormIntensity)) : 0;

    // 1. Ocean surf proximity via terrain elevation & pier check
    let oceanWeight = 0;
    if (isOnPier(px, pz)) {
      oceanWeight = 0.92;
    } else {
      const centerH = getTerrainHeight(px, pz);
      if (centerH < 1.2) {
        oceanWeight = Math.max(0.45, Math.min(1.0, (1.8 - centerH) / 2.2));
      } else {
        let minProbeH = centerH;
        for (let r = 0; r < OCEAN_PROBE_DISTANCES.length; r += 1) {
          const dist = OCEAN_PROBE_DISTANCES[r];
          minProbeH = Math.min(
            minProbeH,
            getTerrainHeight(px + dist, pz),
            getTerrainHeight(px - dist, pz),
            getTerrainHeight(px, pz + dist),
            getTerrainHeight(px, pz - dist),
          );
        }
        if (minProbeH < 0.85) {
          oceanWeight = Math.max(0, Math.min(0.75, (1.2 - minProbeH) * 0.38));
        }
      }
    }

    const waveSwell = 0.72 + 0.28 * Math.sin(elapsedSeconds * 0.46);
    const targetOcean = oceanWeight * 0.042 * waveSwell * indoorDamp;
    this.lastOceanGain = this.applyTargetIfChanged(
      this.oceanGain.gain,
      targetOcean,
      this.lastOceanGain,
      now,
    );

    // 2. Rainforest stream proximity
    const streamQuery = sampleStreamChannel(px, pz);
    let streamWeight = 0;
    if (streamQuery !== null && streamQuery.dist < 38) {
      streamWeight = Math.max(0, 1 - streamQuery.dist / 38);
      streamWeight = streamWeight * streamWeight;
    }
    const targetStream = streamWeight * 0.044 * (indoors ? 0.25 : 1.0);
    this.lastStreamGain = this.applyTargetIfChanged(
      this.streamGain.gain,
      targetStream,
      this.lastStreamGain,
      now,
    );

    // 3. Tropical breeze (boosted softly on ridges & during storms)
    const ridgeBoost = py > 8 ? Math.min(1.85, 1 + (py - 8) * 0.048) : 1.0;
    const breezeSwell = 0.78 + 0.22 * Math.sin(elapsedSeconds * 0.28 + 1.3);
    const weatherWindBoost = 1 + rain * 0.35 + storm * 0.85;
    const targetBreeze =
      0.014 * ridgeBoost * breezeSwell * weatherWindBoost * (indoors ? 0.35 : 1.0);
    this.lastBreezeGain = this.applyTargetIfChanged(
      this.breezeGain.gain,
      targetBreeze,
      this.lastBreezeGain,
      now,
    );

    // 4. Warm low-pass rain filtering (~1150 Hz sheltered <-> ~1900 Hz outdoor, gentle gain <= 0.030)
    if (
      this.rainShelterFilter &&
      this.rainMasterGain &&
      this.rainBodyGain &&
      this.rainSheetGain
    ) {
      const targetCutoff = indoors ? 1150 : 1900;
      this.lastRainCutoff = this.applyTargetIfChanged(
        this.rainShelterFilter.frequency,
        targetCutoff,
        this.lastRainCutoff,
        now,
        PARAM_FREQ_EPSILON,
      );

      const rainBodyTarget = rain * (0.014 + 0.008 * storm);
      const rainSheetTarget = rain * (0.018 + 0.012 * storm);
      const rainMasterTarget = rain > 0.01 ? (indoors ? 0.42 : 1.0) : 0.0;

      this.lastRainBodyGain = this.applyTargetIfChanged(
        this.rainBodyGain.gain,
        rainBodyTarget,
        this.lastRainBodyGain,
        now,
      );
      this.lastRainSheetGain = this.applyTargetIfChanged(
        this.rainSheetGain.gain,
        rainSheetTarget,
        this.lastRainSheetGain,
        now,
      );
      this.lastRainMasterGain = this.applyTargetIfChanged(
        this.rainMasterGain.gain,
        rainMasterTarget,
        this.lastRainMasterGain,
        now,
      );
    }
  }

  private playFootstep(
    px: number,
    py: number,
    pz: number,
    isSprint: boolean,
    isLanding: boolean,
  ): void {
    if (
      !this.canPlaySfx() ||
      !this.ctx ||
      !this.sfxBus ||
      !this.whiteNoiseBuffer ||
      !this.pinkNoiseBuffer
    ) {
      return;
    }

    const surface = detectFootstepSurface(px, py, pz);
    const now = this.ctx.currentTime;
    const varPitch = 0.92 + Math.random() * 0.16;
    const intensity = isLanding ? 1.25 : isSprint ? 1.08 : 0.85;

    if (surface === 'wood') {
      // Hollow timber thud + warm plank resonance
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(145 * varPitch, now);
      osc.frequency.exponentialRampToValueAtTime(62 * varPitch, now + 0.075);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.085 * intensity, now + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);

      osc.connect(gain);
      gain.connect(this.sfxBus);
      osc.onended = () => {
        osc.onended = null;
        try {
          osc.disconnect();
          gain.disconnect();
        } catch {
          // Ignore already disconnected audio nodes
        }
      };
      osc.start(now);
      osc.stop(now + 0.095);

      this.playNoiseBurst(
        this.pinkNoiseBuffer,
        'bandpass',
        680 * varPitch,
        1.8,
        0.045 * intensity,
        0.055,
      );
    } else if (surface === 'water') {
      // Soft shallow splash
      this.playNoiseBurst(
        this.whiteNoiseBuffer,
        'bandpass',
        1450 * varPitch,
        0.95,
        0.09 * intensity,
        0.14,
      );
      this.playNoiseBurst(
        this.pinkNoiseBuffer,
        'lowpass',
        520 * varPitch,
        0.8,
        0.065 * intensity,
        0.11,
      );
    } else if (surface === 'asphalt') {
      // Crisp muted shoe tap
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(185 * varPitch, now);
      osc.frequency.exponentialRampToValueAtTime(75 * varPitch, now + 0.04);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.055 * intensity, now + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.048);

      osc.connect(gain);
      gain.connect(this.sfxBus);
      osc.onended = () => {
        osc.onended = null;
        try {
          osc.disconnect();
          gain.disconnect();
        } catch {
          // Ignore already disconnected audio nodes
        }
      };
      osc.start(now);
      osc.stop(now + 0.052);

      this.playNoiseBurst(
        this.whiteNoiseBuffer,
        'bandpass',
        1600 * varPitch,
        1.4,
        0.032 * intensity,
        0.036,
      );
    } else if (surface === 'sand') {
      // Soft grainy brush
      this.playNoiseBurst(
        this.whiteNoiseBuffer,
        'bandpass',
        1950 * varPitch,
        0.75,
        0.048 * intensity,
        0.085,
      );
    } else {
      // Grass / moss rustle
      this.playNoiseBurst(
        this.pinkNoiseBuffer,
        'bandpass',
        1150 * varPitch,
        0.9,
        0.046 * intensity,
        0.08,
      );
    }
  }

  private playNoiseBurst(
    buffer: AudioBuffer,
    filterType: BiquadFilterType,
    freq: number,
    q: number,
    peakGain: number,
    durationSec: number,
  ): void {
    if (!this.ctx || !this.sfxBus) {
      return;
    }
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const offset = Math.random() * Math.max(0.1, NOISE_DURATION_SEC - durationSec - 0.1);

    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = freq;
    filter.Q.value = q;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peakGain, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxBus);

    src.onended = () => {
      src.onended = null;
      try {
        src.disconnect();
        filter.disconnect();
        gain.disconnect();
      } catch {
        // Ignore already disconnected audio nodes
      }
    };
    src.start(now, offset, durationSec + 0.01);
  }

  private playCricketChirp(intensity: number): void {
    if (!this.ctx || !this.ambientBus) {
      return;
    }
    const now = this.ctx.currentTime;
    const pulses = 3 + Math.floor(Math.random() * 2);
    const baseFreq = 4150 + Math.random() * 350;
    const vol = Math.min(0.032, 0.022 * intensity);

    for (let i = 0; i < pulses; i += 1) {
      const t0 = now + i * 0.068;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(baseFreq, t0);
      osc.frequency.linearRampToValueAtTime(baseFreq + 140, t0 + 0.025);

      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(vol, t0 + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.044);

      osc.connect(gain);
      gain.connect(this.ambientBus);
      osc.onended = () => {
        osc.onended = null;
        try {
          osc.disconnect();
          gain.disconnect();
        } catch {
          // Ignore already disconnected audio nodes
        }
      };
      osc.start(t0);
      osc.stop(t0 + 0.05);
    }
  }

  private playTone(
    freq: number,
    startTime: number,
    durationSec: number,
    peakGain: number,
    type: OscillatorType,
  ): void {
    if (!this.ctx || !this.sfxBus) {
      return;
    }
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    osc.connect(gain);
    gain.connect(this.sfxBus);
    osc.onended = () => {
      osc.onended = null;
      try {
        osc.disconnect();
        gain.disconnect();
      } catch {
        // Ignore already disconnected audio nodes
      }
    };
    osc.start(startTime);
    osc.stop(startTime + durationSec + 0.01);
  }
}
