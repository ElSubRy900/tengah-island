import * as THREE from 'three';
import { mergeAndDisposeParts, pushTransformedPart } from '../world/GeometryUtils';
import { getOceanWaveHeight } from '../world/Ocean';
import {
  BRIDGE_BOUNDS,
  PIER_BOUNDS,
  WATER_LEVEL,
  getTerrainHeight,
  isOnPier,
  sampleStreamChannel,
} from '../world/Terrain';

export type FishWaterKind = 'ocean' | 'stream';
export type FishingSpotSource = 'pier' | 'bridge' | 'boat' | 'shore' | 'stream';
export type FishingAnimPhase = 'idle' | 'casting' | 'waiting' | 'biting' | 'reeling';
export type FishingSimEvent = 'none' | 'nibble' | 'bite' | 'escaped' | 'caught';

export interface FishingSpotCandidate {
  waterKind: FishWaterKind;
  source: FishingSpotSource;
  castYaw: number;
  targetX: number;
  targetZ: number;
  targetY: number;
}

export interface FishCatchResult {
  speciesName: string;
  waterKind: FishWaterKind;
  source: FishingSpotSource;
}

const LINE_POINT_COUNT = 18;
const CAST_DURATION_SEC = 0.55;
const BITE_WINDOW_SEC = 2.8;
const REEL_DURATION_SEC = 0.85;
const NIBBLE_DIP_DURATION_SEC = 0.44;
const SPLASH_RING_DURATION_SEC = 0.72;

const PIER_CAST_DISTS: readonly number[] = [7.0, 6.2, 7.8, 5.2];
const BRIDGE_CAST_DISTS: readonly number[] = [6.8, 5.8, 4.8, 7.6, 4.0];
const STREAM_CAST_DISTS: readonly number[] = [6.2, 5.2, 4.4, 7.0, 3.6];
const SHORE_CAST_DISTS: readonly number[] = [7.0, 7.8, 6.2, 5.4];
const SEATED_CAST_DISTS: readonly number[] = [6.6, 5.6, 7.6, 4.6, 8.6, 3.6, 9.6];
const SEATED_SCAN_ANGLES = 24;

interface WaterProbeScratch {
  valid: boolean;
  kind: FishWaterKind;
  waterY: number;
}

function createFishingRippleTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const c = size * 0.5;
    ctx.clearRect(0, 0, size, size);

    ctx.strokeStyle = 'rgba(240, 252, 255, 0.88)';
    ctx.lineWidth = 4.2;
    ctx.beginPath();
    ctx.arc(c, c, 49, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(214, 244, 255, 0.46)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(c, c, 34, 0, Math.PI * 2);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function isPointOnBridgeOrPier(x: number, z: number): boolean {
  if (
    x >= PIER_BOUNDS.minX - 0.35 &&
    x <= PIER_BOUNDS.maxX + 0.35 &&
    z >= PIER_BOUNDS.startZ - 0.3 &&
    z <= PIER_BOUNDS.endZ + 0.3
  ) {
    return true;
  }
  if (
    x >= BRIDGE_BOUNDS.minX - 0.3 &&
    x <= BRIDGE_BOUNDS.maxX + 0.3 &&
    Math.abs(z - BRIDGE_BOUNDS.centerZ) <= BRIDGE_BOUNDS.halfWidthZ + 0.3
  ) {
    return true;
  }
  return false;
}

export class FishingSystem {
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];

  private readonly handRodGroup = new THREE.Group();
  private readonly handTipFlexPivot = new THREE.Group();
  private readonly handTipAnchor = new THREE.Object3D();

  private readonly fpRodGroup = new THREE.Group();
  private readonly fpTipFlexPivot = new THREE.Group();
  private readonly fpTipAnchor = new THREE.Object3D();

  private readonly bobberGroup = new THREE.Group();
  private readonly caughtFishGroup = new THREE.Group();
  private readonly caughtFishTailPivot = new THREE.Group();
  private caughtFishBodyMat: THREE.MeshStandardMaterial | null = null;
  private readonly rippleGroup = new THREE.Group();
  private readonly rippleMeshes: THREE.Mesh[] = [];
  private readonly rippleMaterials: THREE.MeshBasicMaterial[] = [];

  private readonly linePositions = new Float32Array(LINE_POINT_COUNT * 3);
  private readonly linePosAttr = new THREE.BufferAttribute(this.linePositions, 3);
  private readonly lineGeometry = new THREE.BufferGeometry();
  private readonly lineMaterial = new THREE.LineBasicMaterial({
    color: 0xeef8fc,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
  });
  private readonly lineObject: THREE.Line;

  private readonly spotScratch: FishingSpotCandidate = {
    waterKind: 'ocean',
    source: 'shore',
    castYaw: 0,
    targetX: 0,
    targetZ: 0,
    targetY: 0,
  };

  private readonly waterProbeScratch: WaterProbeScratch = {
    valid: false,
    kind: 'ocean',
    waterY: 0,
  };

  private readonly pendingCatchScratch: FishCatchResult = {
    speciesName: 'Coral Snapper',
    waterKind: 'ocean',
    source: 'shore',
  };
  private hasPendingCatch = false;

  private readonly tipWorldScratch = new THREE.Vector3();
  private readonly bobberWorldScratch = new THREE.Vector3();
  private readonly castLaunchScratch = new THREE.Vector3();
  private readonly catchStartScratch = new THREE.Vector3();
  private readonly catchLandScratch = new THREE.Vector3();
  private readonly fpCamForward = new THREE.Vector3();
  private readonly fpCamRight = new THREE.Vector3();
  private readonly fpCamUp = new THREE.Vector3();
  private readonly fpLocalEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly fpLocalQuat = new THREE.Quaternion();

  private initialized = false;
  private phase: FishingAnimPhase = 'idle';
  private waterKind: FishWaterKind = 'ocean';
  private spotSource: FishingSpotSource = 'shore';
  private castYawValue = 0;
  private targetX = 0;
  private targetZ = 0;
  private streamBaseWaterY = 0;
  private hasCastLaunchPoint = false;

  private phaseTimer = 0;
  private waitDuration = 4.0;
  private nibbleCount = 0;
  private nibbleTime1 = -1;
  private nibbleTime2 = -1;
  private nibble1Triggered = false;
  private nibble2Triggered = false;
  private nibbleDipTimer = 0;
  private ripplePhase = 0;
  private splashTimer = 0;
  private oceanSpeciesIndex = 0;

  constructor() {
    this.handRodGroup.name = 'ThirdPersonBambooRod';
    this.handRodGroup.visible = false;

    this.fpRodGroup.name = 'FirstPersonBambooRod';
    this.fpRodGroup.visible = false;

    this.bobberGroup.name = 'FishingFloatingBobber';
    this.bobberGroup.visible = false;

    this.caughtFishGroup.name = 'FishingCaughtFish3D';
    this.caughtFishGroup.visible = false;

    this.rippleGroup.name = 'FishingBobberRipples';
    this.rippleGroup.visible = false;

    this.linePosAttr.setUsage(THREE.DynamicDrawUsage);
    this.lineGeometry.setAttribute('position', this.linePosAttr);
    this.lineObject = new THREE.Line(this.lineGeometry, this.lineMaterial);
    this.lineObject.name = 'FishingLineCurve';
    this.lineObject.frustumCulled = false;
    this.lineObject.visible = false;
    this.lineObject.renderOrder = 6;
  }

  public get isActive(): boolean {
    return this.phase !== 'idle';
  }

  public get isBiting(): boolean {
    return this.phase === 'biting';
  }

  public get isReeling(): boolean {
    return this.phase === 'reeling';
  }

  public get animPhase(): FishingAnimPhase {
    return this.phase;
  }

  public get phaseProgress(): number {
    if (this.phase === 'casting') {
      return THREE.MathUtils.clamp(this.phaseTimer / CAST_DURATION_SEC, 0, 1);
    }
    if (this.phase === 'waiting') {
      return this.waitDuration > 0
        ? THREE.MathUtils.clamp(this.phaseTimer / this.waitDuration, 0, 1)
        : 0;
    }
    if (this.phase === 'biting') {
      return THREE.MathUtils.clamp(this.phaseTimer / BITE_WINDOW_SEC, 0, 1);
    }
    if (this.phase === 'reeling') {
      return THREE.MathUtils.clamp(this.phaseTimer / REEL_DURATION_SEC, 0, 1);
    }
    return 0;
  }

  public get castYaw(): number {
    return this.castYawValue;
  }

  public get castPhase(): number {
    if (this.phase !== 'casting') {
      return 0;
    }
    return THREE.MathUtils.clamp(this.phaseTimer / CAST_DURATION_SEC, 0, 1);
  }

  public get bitePull(): number {
    if (this.phase === 'biting') {
      return 1;
    }
    if (this.phase === 'reeling') {
      return 0.72 * (1 - this.phaseProgress * 0.55);
    }
    if (this.nibbleDipTimer > 0) {
      return Math.sin((this.nibbleDipTimer / NIBBLE_DIP_DURATION_SEC) * Math.PI) * 0.45;
    }
    return 0;
  }

  public init(scene: THREE.Scene, handMount: THREE.Group): void {
    if (!this.initialized) {
      this.initialized = true;
      this.buildMeshes();
    }

    if (this.handRodGroup.parent !== handMount) {
      handMount.add(this.handRodGroup);
    }
    if (this.fpRodGroup.parent !== scene) {
      scene.add(this.fpRodGroup);
    }
    if (this.bobberGroup.parent !== scene) {
      scene.add(this.bobberGroup);
    }
    if (this.caughtFishGroup.parent !== scene) {
      scene.add(this.caughtFishGroup);
    }
    if (this.rippleGroup.parent !== scene) {
      scene.add(this.rippleGroup);
    }
    if (this.lineObject.parent !== scene) {
      scene.add(this.lineObject);
    }
  }

  public evaluateSpot(
    originPos: THREE.Vector3,
    camYaw: number,
    isPilotingBoat: boolean,
    boatSpeed: number,
    elapsedSeconds: number,
  ): FishingSpotCandidate | null {
    const dirX = -Math.sin(camYaw);
    const dirZ = -Math.cos(camYaw);
    const castYaw = Math.atan2(dirX, dirZ);
    const ox = originPos.x;
    const oy = originPos.y;
    const oz = originPos.z;

    if (isPilotingBoat) {
      if (Math.abs(boatSpeed) >= 0.8) {
        return null;
      }
      const midProbe = this.sampleFishableWater(ox + dirX * 3.5, oz + dirZ * 3.5, elapsedSeconds);
      if (!midProbe.valid || midProbe.kind !== 'ocean') {
        return null;
      }
      const farProbe = this.sampleFishableWater(ox + dirX * 7.0, oz + dirZ * 7.0, elapsedSeconds);
      if (!farProbe.valid || farProbe.kind !== 'ocean') {
        return null;
      }
      this.spotScratch.waterKind = 'ocean';
      this.spotScratch.source = 'boat';
      this.spotScratch.castYaw = castYaw;
      this.spotScratch.targetX = ox + dirX * 7.0;
      this.spotScratch.targetZ = oz + dirZ * 7.0;
      this.spotScratch.targetY = farProbe.waterY;
      return this.spotScratch;
    }

    // 1. Harbor Pier edges or seaward end
    if (
      isOnPier(ox, oz) &&
      oy >= PIER_BOUNDS.deckY - 0.5 &&
      oz >= PIER_BOUNDS.startZ + 3.5 &&
      (Math.abs(ox) >= 0.65 || oz >= PIER_BOUNDS.endZ - 3.0)
    ) {
      for (let i = 0; i < PIER_CAST_DISTS.length; i += 1) {
        const d = PIER_CAST_DISTS[i];
        const tx = ox + dirX * d;
        const tz = oz + dirZ * d;
        const probe = this.sampleFishableWater(tx, tz, elapsedSeconds);
        if (probe.valid && probe.kind === 'ocean') {
          this.spotScratch.waterKind = 'ocean';
          this.spotScratch.source = 'pier';
          this.spotScratch.castYaw = castYaw;
          this.spotScratch.targetX = tx;
          this.spotScratch.targetZ = tz;
          this.spotScratch.targetY = probe.waterY;
          return this.spotScratch;
        }
      }
      return null;
    }

    // 2. Rainforest Wooden Bridge
    if (
      ox >= BRIDGE_BOUNDS.minX + 1.5 &&
      ox <= BRIDGE_BOUNDS.maxX - 1.5 &&
      Math.abs(oz - BRIDGE_BOUNDS.centerZ) <= BRIDGE_BOUNDS.halfWidthZ + 0.3 &&
      oy >= 2.0
    ) {
      for (let i = 0; i < BRIDGE_CAST_DISTS.length; i += 1) {
        const d = BRIDGE_CAST_DISTS[i];
        const tx = ox + dirX * d;
        const tz = oz + dirZ * d;
        const probe = this.sampleFishableWater(tx, tz, elapsedSeconds);
        if (probe.valid && probe.kind === 'stream') {
          this.spotScratch.waterKind = 'stream';
          this.spotScratch.source = 'bridge';
          this.spotScratch.castYaw = castYaw;
          this.spotScratch.targetX = tx;
          this.spotScratch.targetZ = tz;
          this.spotScratch.targetY = probe.waterY;
          return this.spotScratch;
        }
      }
      return null;
    }

    // 3. Rainforest Brook Shorelines (copy stream properties immediately before any further Terrain queries)
    const bankStream = sampleStreamChannel(ox, oz);
    if (bankStream !== null && bankStream.dist <= 6.2 && oy <= bankStream.waterY + 2.4) {
      for (let i = 0; i < STREAM_CAST_DISTS.length; i += 1) {
        const d = STREAM_CAST_DISTS[i];
        const tx = ox + dirX * d;
        const tz = oz + dirZ * d;
        const probe = this.sampleFishableWater(tx, tz, elapsedSeconds);
        if (probe.valid && probe.kind === 'stream') {
          this.spotScratch.waterKind = 'stream';
          this.spotScratch.source = 'stream';
          this.spotScratch.castYaw = castYaw;
          this.spotScratch.targetX = tx;
          this.spotScratch.targetZ = tz;
          this.spotScratch.targetY = probe.waterY;
          return this.spotScratch;
        }
      }
    }

    // 4. Shallow Ocean Shorelines facing open water
    if (oy <= WATER_LEVEL + 2.4) {
      const nearWaterTerrain = Math.min(
        getTerrainHeight(ox + dirX * 3.0, oz + dirZ * 3.0),
        getTerrainHeight(ox + dirX * 4.5, oz + dirZ * 4.5),
      );
      const midGroundHeight = getTerrainHeight(ox + dirX * 3.5, oz + dirZ * 3.5);
      if (nearWaterTerrain <= WATER_LEVEL + 0.45 && midGroundHeight <= oy + 0.8) {
        for (let i = 0; i < SHORE_CAST_DISTS.length; i += 1) {
          const d = SHORE_CAST_DISTS[i];
          const tx = ox + dirX * d;
          const tz = oz + dirZ * d;
          const probe = this.sampleFishableWater(tx, tz, elapsedSeconds);
          if (probe.valid && probe.kind === 'ocean') {
            this.spotScratch.waterKind = 'ocean';
            this.spotScratch.source = 'shore';
            this.spotScratch.castYaw = castYaw;
            this.spotScratch.targetX = tx;
            this.spotScratch.targetZ = tz;
            this.spotScratch.targetY = probe.waterY;
            return this.spotScratch;
          }
        }
      }
    }

    return null;
  }

  public evaluateSeatedSpot(
    originPos: THREE.Vector3,
    seatYaw: number,
    camYaw: number,
    elapsedSeconds: number,
  ): FishingSpotCandidate | null {
    const ox = originPos.x;
    const oy = originPos.y;
    const oz = originPos.z;
    const camDirX = -Math.sin(camYaw);
    const camDirZ = -Math.cos(camYaw);
    const seatDirX = Math.sin(seatYaw);
    const seatDirZ = Math.cos(seatYaw);
    const onPierSeat = isOnPier(ox, oz) && oy >= PIER_BOUNDS.deckY - 0.65;

    let bestScore = -Infinity;
    let found = false;
    let bestWaterKind: FishWaterKind = 'ocean';
    let bestSource: FishingSpotSource = 'shore';
    let bestCastYaw = camYaw;
    let bestTargetX = 0;
    let bestTargetZ = 0;
    let bestTargetY = 0;

    for (let a = 0; a < SEATED_SCAN_ANGLES; a += 1) {
      const angle = (a / SEATED_SCAN_ANGLES) * Math.PI * 2;
      const dx = Math.sin(angle);
      const dz = Math.cos(angle);
      const dotCam = dx * camDirX + dz * camDirZ;
      const dotSeat = dx * seatDirX + dz * seatDirZ;

      for (let i = 0; i < SEATED_CAST_DISTS.length; i += 1) {
        const d = SEATED_CAST_DISTS[i];
        const tx = ox + dx * d;
        const tz = oz + dz * d;
        const probe = this.sampleFishableWater(tx, tz, elapsedSeconds);
        if (!probe.valid) {
          continue;
        }

        const waterKind = probe.kind;
        const waterY = probe.waterY;
        if (!onPierSeat && oy > waterY + 3.8) {
          continue;
        }

        if (!onPierSeat) {
          const maxRidge = Math.max(oy + 0.65, waterY + 1.25);
          const h1 = getTerrainHeight(ox + dx * d * 0.35, oz + dz * d * 0.35);
          const h2 = getTerrainHeight(ox + dx * d * 0.68, oz + dz * d * 0.68);
          if (h1 > maxRidge || h2 > maxRidge) {
            continue;
          }
        }

        const score =
          dotCam * 1.8 +
          dotSeat * 0.28 -
          Math.abs(d - 6.6) * 0.14 +
          (waterKind === 'stream' ? 0.12 : 0);
        if (!found || score > bestScore) {
          found = true;
          bestScore = score;
          bestWaterKind = waterKind;
          bestSource = onPierSeat ? 'pier' : waterKind === 'stream' ? 'stream' : 'shore';
          bestCastYaw = angle;
          bestTargetX = tx;
          bestTargetZ = tz;
          bestTargetY = waterY;
        }
      }
    }

    if (!found) {
      return null;
    }

    this.spotScratch.waterKind = bestWaterKind;
    this.spotScratch.source = bestSource;
    this.spotScratch.castYaw = bestCastYaw;
    this.spotScratch.targetX = bestTargetX;
    this.spotScratch.targetZ = bestTargetZ;
    this.spotScratch.targetY = bestTargetY;
    return this.spotScratch;
  }

  public startCast(spot: FishingSpotCandidate): void {
    this.phase = 'casting';
    this.waterKind = spot.waterKind;
    this.spotSource = spot.source;
    this.castYawValue = spot.castYaw;
    this.targetX = spot.targetX;
    this.targetZ = spot.targetZ;
    this.streamBaseWaterY = spot.targetY;
    this.hasCastLaunchPoint = false;
    this.hasPendingCatch = false;
    this.caughtFishGroup.visible = false;

    this.phaseTimer = 0;
    this.waitDuration = 3.0 + Math.random() * 2.5;
    this.nibbleCount = this.waitDuration > 3.9 ? 2 : 1;
    if (this.nibbleCount === 2) {
      this.nibbleTime1 = this.waitDuration * 0.36;
      this.nibbleTime2 = this.waitDuration * 0.72;
    } else {
      this.nibbleTime1 = this.waitDuration * 0.52;
      this.nibbleTime2 = -1;
    }
    this.nibble1Triggered = false;
    this.nibble2Triggered = false;
    this.nibbleDipTimer = 0;
    this.ripplePhase = 0;
    this.splashTimer = 0;
  }

  public stepSimulation(deltaSeconds: number): FishingSimEvent {
    const dt = Math.min(Math.max(deltaSeconds, 0), 0.1);
    if (this.phase === 'idle') {
      return 'none';
    }

    if (this.nibbleDipTimer > 0) {
      this.nibbleDipTimer = Math.max(0, this.nibbleDipTimer - dt);
    }
    if (this.splashTimer > 0) {
      this.splashTimer = Math.max(0, this.splashTimer - dt);
    }

    this.phaseTimer += dt;

    if (this.phase === 'casting') {
      if (this.phaseTimer >= CAST_DURATION_SEC) {
        this.phase = 'waiting';
        this.phaseTimer = 0;
        this.splashTimer = SPLASH_RING_DURATION_SEC;
      }
      return 'none';
    }

    if (this.phase === 'waiting') {
      if (!this.nibble1Triggered && this.phaseTimer >= this.nibbleTime1) {
        this.nibble1Triggered = true;
        this.nibbleDipTimer = NIBBLE_DIP_DURATION_SEC;
        this.splashTimer = SPLASH_RING_DURATION_SEC;
        return 'nibble';
      }
      if (
        this.nibbleCount >= 2 &&
        !this.nibble2Triggered &&
        this.nibbleTime2 > 0 &&
        this.phaseTimer >= this.nibbleTime2
      ) {
        this.nibble2Triggered = true;
        this.nibbleDipTimer = NIBBLE_DIP_DURATION_SEC;
        this.splashTimer = SPLASH_RING_DURATION_SEC;
        return 'nibble';
      }
      if (this.phaseTimer >= this.waitDuration) {
        this.phase = 'biting';
        this.phaseTimer = 0;
        this.nibbleDipTimer = 0;
        this.splashTimer = SPLASH_RING_DURATION_SEC;
        return 'bite';
      }
      return 'none';
    }

    if (this.phase === 'biting') {
      if (this.phaseTimer >= BITE_WINDOW_SEC) {
        this.cancel();
        return 'escaped';
      }
      return 'none';
    }

    if (this.phase === 'reeling') {
      if (this.phaseTimer >= REEL_DURATION_SEC) {
        this.cancel();
        this.populatePendingCatch();
        this.hasPendingCatch = true;
        return 'caught';
      }
    }

    return 'none';
  }

  public beginReelIn(): boolean {
    if (this.phase !== 'biting') {
      return false;
    }

    this.phase = 'reeling';
    this.phaseTimer = 0;
    this.nibbleDipTimer = 0;
    this.splashTimer = SPLASH_RING_DURATION_SEC;
    this.catchStartScratch.copy(this.bobberWorldScratch);

    if (this.caughtFishBodyMat) {
      if (this.waterKind === 'stream') {
        this.caughtFishBodyMat.color.setHex(0x6c967d);
      } else if (this.oceanSpeciesIndex % 2 === 0) {
        this.caughtFishBodyMat.color.setHex(0xd9614a);
      } else {
        this.caughtFishBodyMat.color.setHex(0xa2c0d1);
      }
    }
    this.caughtFishGroup.scale.setScalar(1);
    return true;
  }

  public consumeCompletedCatch(): FishCatchResult | null {
    if (!this.hasPendingCatch) {
      return null;
    }
    this.hasPendingCatch = false;
    return this.pendingCatchScratch;
  }

  public forceCompleteReelIfReeling(): FishCatchResult | null {
    if (this.phase !== 'reeling') {
      return null;
    }
    this.cancel();
    this.populatePendingCatch();
    return this.pendingCatchScratch;
  }

  public cancel(): void {
    this.phase = 'idle';
    this.phaseTimer = 0;
    this.nibbleDipTimer = 0;
    this.splashTimer = 0;
    this.hasCastLaunchPoint = false;
    this.hasPendingCatch = false;
    this.handRodGroup.visible = false;
    this.fpRodGroup.visible = false;
    this.bobberGroup.visible = false;
    this.caughtFishGroup.visible = false;
    this.rippleGroup.visible = false;
    this.lineObject.visible = false;
  }

  private populatePendingCatch(): void {
    let speciesName: string;
    if (this.waterKind === 'stream') {
      speciesName = 'Stream Tilapia';
    } else {
      speciesName = this.oceanSpeciesIndex % 2 === 0 ? 'Coral Snapper' : 'Silver Trevally';
      this.oceanSpeciesIndex += 1;
    }
    this.pendingCatchScratch.speciesName = speciesName;
    this.pendingCatchScratch.waterKind = this.waterKind;
    this.pendingCatchScratch.source = this.spotSource;
  }

  public updateVisuals(
    deltaSeconds: number,
    elapsedSeconds: number,
    camera: THREE.PerspectiveCamera | null,
    isFirstPersonView: boolean,
    relativeYaw: number,
    playerPos: THREE.Vector3,
    isSeated: boolean,
  ): void {
    if (this.phase === 'idle') {
      if (
        this.handRodGroup.visible ||
        this.fpRodGroup.visible ||
        this.bobberGroup.visible ||
        this.caughtFishGroup.visible ||
        this.rippleGroup.visible ||
        this.lineObject.visible
      ) {
        this.cancel();
      }
      return;
    }

    const dt = Math.min(Math.max(deltaSeconds, 0), 0.1);
    const castProg = this.castPhase;
    const reelProg = this.phase === 'reeling' ? this.phaseProgress : 0;
    const nibbleStrength =
      this.nibbleDipTimer > 0
        ? Math.sin((this.nibbleDipTimer / NIBBLE_DIP_DURATION_SEC) * Math.PI)
        : 0;

    let flexAngle = 0.06;
    if (this.phase === 'casting') {
      if (castProg < 0.42) {
        const windT = castProg / 0.42;
        flexAngle = -0.28 * Math.sin(windT * Math.PI * 0.5);
      } else {
        const whipT = (castProg - 0.42) / 0.58;
        flexAngle =
          -0.28 * (1 - whipT) + Math.sin(whipT * Math.PI) * 0.36 + 0.06 * whipT;
      }
    } else if (this.phase === 'biting') {
      flexAngle = 0.4 + Math.sin(elapsedSeconds * 26.0) * 0.15;
    } else if (this.phase === 'reeling') {
      flexAngle =
        0.38 * (1 - reelProg * 0.58) + 0.08 + Math.sin(elapsedSeconds * 15.0) * 0.045;
    } else {
      flexAngle =
        0.06 +
        nibbleStrength * 0.28 +
        Math.sin(elapsedSeconds * 2.5) * 0.026 +
        Math.cos(elapsedSeconds * 1.4) * 0.014;
    }

    this.handTipFlexPivot.rotation.x = flexAngle;
    this.fpTipFlexPivot.rotation.x = flexAngle;

    const showFirstPerson = isFirstPersonView && camera !== null;
    this.handRodGroup.visible = !showFirstPerson;
    this.fpRodGroup.visible = showFirstPerson;

    if (showFirstPerson && camera) {
      this.fpCamForward.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
      this.fpCamRight.set(1, 0, 0).applyQuaternion(camera.quaternion).normalize();
      this.fpCamUp.set(0, 1, 0).applyQuaternion(camera.quaternion).normalize();

      const depth = 0.44;
      const halfH = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)) * depth;
      const halfW = halfH * camera.aspect;
      const baseX = THREE.MathUtils.clamp(halfW * 0.5, 0.072, 0.235);
      const baseY = -THREE.MathUtils.clamp(halfH * 0.62, 0.11, 0.19) - (isSeated ? 0.01 : 0);

      const idleSwayX = Math.sin(elapsedSeconds * 1.45) * 0.003;
      const idleSwayY = Math.sin(elapsedSeconds * 2.1) * 0.0035;
      const biteShakeX =
        this.phase === 'biting' ? Math.sin(elapsedSeconds * 23.0) * 0.009 : 0;
      const biteShakeY =
        this.phase === 'biting' ? Math.cos(elapsedSeconds * 27.0) * 0.007 : 0;
      const reelSwayX =
        this.phase === 'reeling' ? Math.sin(reelProg * Math.PI * 10.0) * 0.008 : 0;
      const reelSwayY =
        this.phase === 'reeling' ? Math.cos(reelProg * Math.PI * 10.0) * 0.006 : 0;

      let castPitchOffset = 0;
      let castRollOffset = 0;
      if (this.phase === 'casting') {
        if (castProg < 0.42) {
          const windT = castProg / 0.42;
          const easeWind = Math.sin(windT * Math.PI * 0.5);
          castPitchOffset = -0.34 * easeWind;
          castRollOffset = -0.14 * easeWind;
        } else {
          const whipT = (castProg - 0.42) / 0.58;
          castPitchOffset = -0.34 * (1 - whipT) + Math.sin(whipT * Math.PI) * 0.28;
          castRollOffset = -0.14 * (1 - whipT);
        }
      }

      const reelPitchOffset =
        this.phase === 'reeling' ? -0.25 * Math.sin(reelProg * Math.PI * 0.85) : 0;
      const bitePitchOffset =
        this.phase === 'biting'
          ? 0.09 + Math.sin(elapsedSeconds * 22.0) * 0.045
          : nibbleStrength * 0.04;

      this.fpRodGroup.position
        .copy(camera.position)
        .addScaledVector(this.fpCamRight, baseX + idleSwayX + biteShakeX + reelSwayX)
        .addScaledVector(this.fpCamUp, baseY + idleSwayY + biteShakeY + reelSwayY)
        .addScaledVector(this.fpCamForward, depth);

      this.fpLocalEuler.set(
        0.12 + castPitchOffset + bitePitchOffset + reelPitchOffset,
        Math.PI + 0.11 + THREE.MathUtils.clamp(relativeYaw * 0.22, -0.22, 0.22),
        -0.08 + castRollOffset,
        'YXZ',
      );
      this.fpLocalQuat.setFromEuler(this.fpLocalEuler);
      this.fpRodGroup.quaternion.copy(camera.quaternion).multiply(this.fpLocalQuat);
      this.fpRodGroup.scale.setScalar(0.68);
      this.fpRodGroup.updateMatrixWorld(true);
      this.fpTipAnchor.getWorldPosition(this.tipWorldScratch);
    } else {
      this.handRodGroup.updateWorldMatrix(true, true);
      this.handTipAnchor.getWorldPosition(this.tipWorldScratch);
    }

    const liveWaterY =
      this.waterKind === 'ocean'
        ? getOceanWaveHeight(this.targetX, this.targetZ, elapsedSeconds)
        : this.streamBaseWaterY + Math.sin(elapsedSeconds * 3.4) * 0.012;

    let rippleAnchorX = this.targetX;
    let rippleAnchorZ = this.targetZ;

    if (this.phase === 'casting') {
      this.caughtFishGroup.visible = false;
      if (castProg < 0.42) {
        this.castLaunchScratch.set(
          this.tipWorldScratch.x,
          this.tipWorldScratch.y - 0.22,
          this.tipWorldScratch.z,
        );
        this.hasCastLaunchPoint = true;
        this.bobberWorldScratch.copy(this.castLaunchScratch);
      } else {
        if (!this.hasCastLaunchPoint) {
          this.castLaunchScratch.set(
            this.tipWorldScratch.x,
            this.tipWorldScratch.y - 0.22,
            this.tipWorldScratch.z,
          );
          this.hasCastLaunchPoint = true;
        }
        const flightT = THREE.MathUtils.clamp((castProg - 0.42) / 0.58, 0, 1);
        const bx = THREE.MathUtils.lerp(this.castLaunchScratch.x, this.targetX, flightT);
        const bz = THREE.MathUtils.lerp(this.castLaunchScratch.z, this.targetZ, flightT);
        const by =
          THREE.MathUtils.lerp(this.castLaunchScratch.y, liveWaterY, flightT) +
          Math.sin(flightT * Math.PI) * 1.24;
        this.bobberWorldScratch.set(bx, by, bz);
      }
      this.bobberGroup.rotation.set(0, 0, 0);
    } else if (this.phase === 'reeling') {
      const arcT = THREE.MathUtils.smoothstep(reelProg, 0.04, 0.96);
      this.catchLandScratch.set(
        playerPos.x + Math.sin(this.castYawValue) * 0.48,
        playerPos.y + (isSeated ? 1.12 : 1.38),
        playerPos.z + Math.cos(this.castYawValue) * 0.48,
      );

      const fx = THREE.MathUtils.lerp(this.catchStartScratch.x, this.catchLandScratch.x, arcT);
      const fz = THREE.MathUtils.lerp(this.catchStartScratch.z, this.catchLandScratch.z, arcT);
      const fy =
        THREE.MathUtils.lerp(this.catchStartScratch.y, this.catchLandScratch.y, arcT) +
        Math.sin(arcT * Math.PI) * 1.16;

      this.caughtFishGroup.position.set(fx, fy, fz);
      this.caughtFishGroup.rotation.set(
        -0.38 + Math.cos(arcT * Math.PI) * 0.42,
        this.castYawValue + Math.PI,
        Math.sin(elapsedSeconds * 24.0) * 0.16,
        'YXZ',
      );
      this.caughtFishTailPivot.rotation.y = Math.sin(elapsedSeconds * 32.0) * 0.44;

      const stowScale =
        reelProg > 0.88 ? THREE.MathUtils.clamp((1 - reelProg) / 0.12, 0.02, 1) : 1;
      this.caughtFishGroup.scale.setScalar(stowScale);
      this.caughtFishGroup.visible = true;

      this.bobberWorldScratch.lerpVectors(
        this.caughtFishGroup.position,
        this.tipWorldScratch,
        0.22,
      );
      this.bobberGroup.rotation.set(0.28, 0, Math.sin(elapsedSeconds * 18.0) * 0.25);

      rippleAnchorX = this.catchStartScratch.x;
      rippleAnchorZ = this.catchStartScratch.z;
    } else {
      this.caughtFishGroup.visible = false;
      const dipOffset =
        this.phase === 'biting'
          ? 0.145 + Math.sin(elapsedSeconds * 22.0) * 0.045
          : nibbleStrength * 0.085;
      const jitterX = this.phase === 'biting' ? Math.sin(elapsedSeconds * 19.0) * 0.05 : 0;
      const jitterZ = this.phase === 'biting' ? Math.cos(elapsedSeconds * 21.0) * 0.045 : 0;
      const by = liveWaterY - dipOffset + Math.sin(elapsedSeconds * 2.8) * 0.012;
      this.bobberWorldScratch.set(this.targetX + jitterX, by, this.targetZ + jitterZ);
      this.bobberGroup.rotation.set(
        Math.sin(elapsedSeconds * 2.3) * 0.08 + (this.phase === 'biting' ? 0.24 : 0),
        0,
        Math.cos(elapsedSeconds * 1.9) * 0.07,
      );
      rippleAnchorX = this.bobberWorldScratch.x;
      rippleAnchorZ = this.bobberWorldScratch.z;
    }

    this.bobberGroup.position.copy(this.bobberWorldScratch);
    this.bobberGroup.visible = true;

    // Update curved THREE.Line connecting active rod tip anchor to bobber/fish
    const bobberTopY = this.bobberWorldScratch.y + (this.phase === 'reeling' ? 0.05 : 0.125);
    const sagAmount =
      this.phase === 'reeling'
        ? 0.03
        : this.phase === 'biting'
          ? 0.05
          : this.phase === 'casting'
            ? 0.12
            : 0.28;
    for (let i = 0; i < LINE_POINT_COUNT; i += 1) {
      const t = i / (LINE_POINT_COUNT - 1);
      const px = THREE.MathUtils.lerp(this.tipWorldScratch.x, this.bobberWorldScratch.x, t);
      const pz = THREE.MathUtils.lerp(this.tipWorldScratch.z, this.bobberWorldScratch.z, t);
      const py =
        THREE.MathUtils.lerp(this.tipWorldScratch.y, bobberTopY, t) -
        4.0 * t * (1.0 - t) * sagAmount;
      const idx = i * 3;
      this.linePositions[idx] = px;
      this.linePositions[idx + 1] = py;
      this.linePositions[idx + 2] = pz;
    }
    this.linePosAttr.needsUpdate = true;
    this.lineObject.visible = true;

    // Expanding zero-light-cost water ripple rings around the bobber
    const showRipples =
      (this.phase !== 'casting' || castProg >= 0.94) &&
      (this.phase !== 'reeling' || reelProg < 0.42);
    this.rippleGroup.visible = showRipples;
    if (showRipples) {
      this.rippleGroup.position.set(rippleAnchorX, liveWaterY + 0.045, rippleAnchorZ);
      const rate = this.phase === 'biting' || this.phase === 'reeling' ? 1.55 : 0.62;
      this.ripplePhase = (this.ripplePhase + dt * rate) % 1;
      const baseOpacity = this.phase === 'biting' || this.phase === 'reeling' ? 0.62 : 0.38;
      for (let i = 0; i < 2; i += 1) {
        const p = (this.ripplePhase + i * 0.5) % 1;
        const scale = 0.24 + p * (this.phase === 'biting' ? 1.15 : 0.72);
        this.rippleMeshes[i].scale.set(scale, 1, scale);
        this.rippleMaterials[i].opacity = Math.sin(p * Math.PI) * baseOpacity;
      }

      if (this.splashTimer > 0) {
        const sp = 1 - this.splashTimer / SPLASH_RING_DURATION_SEC;
        const splashScale = 0.32 + sp * 1.45;
        this.rippleMeshes[2].visible = true;
        this.rippleMeshes[2].scale.set(splashScale, 1, splashScale);
        this.rippleMaterials[2].opacity = Math.sin(sp * Math.PI) * 0.72;
      } else {
        this.rippleMeshes[2].visible = false;
      }
    }
  }

  public dispose(): void {
    this.cancel();
    this.handRodGroup.removeFromParent();
    this.fpRodGroup.removeFromParent();
    this.bobberGroup.removeFromParent();
    this.caughtFishGroup.removeFromParent();
    this.rippleGroup.removeFromParent();
    this.lineObject.removeFromParent();
    this.caughtFishBodyMat = null;

    this.lineGeometry.dispose();
    this.lineMaterial.dispose();

    for (let i = 0; i < this.geometries.length; i += 1) {
      this.geometries[i].dispose();
    }
    this.geometries.length = 0;

    for (let i = 0; i < this.materials.length; i += 1) {
      this.materials[i].dispose();
    }
    this.materials.length = 0;

    for (let i = 0; i < this.textures.length; i += 1) {
      this.textures[i].dispose();
    }
    this.textures.length = 0;
  }

  private sampleFishableWater(
    tx: number,
    tz: number,
    elapsedSeconds: number,
  ): WaterProbeScratch {
    this.waterProbeScratch.valid = false;
    if (!Number.isFinite(tx) || !Number.isFinite(tz)) {
      return this.waterProbeScratch;
    }

    if (isPointOnBridgeOrPier(tx, tz)) {
      return this.waterProbeScratch;
    }

    const stream = sampleStreamChannel(tx, tz);
    if (stream !== null && stream.dist <= 3.35) {
      const streamWaterY = stream.waterY;
      const bedY = getTerrainHeight(tx, tz);
      if (streamWaterY > WATER_LEVEL + 0.08 && bedY <= streamWaterY - 0.05) {
        this.waterProbeScratch.valid = true;
        this.waterProbeScratch.kind = 'stream';
        this.waterProbeScratch.waterY = streamWaterY + 0.02;
        return this.waterProbeScratch;
      }
    }

    const terrainY = getTerrainHeight(tx, tz);
    if (terrainY <= WATER_LEVEL - 0.25) {
      this.waterProbeScratch.valid = true;
      this.waterProbeScratch.kind = 'ocean';
      this.waterProbeScratch.waterY = getOceanWaveHeight(tx, tz, elapsedSeconds);
      return this.waterProbeScratch;
    }

    return this.waterProbeScratch;
  }

  private buildMeshes(): void {
    const gripMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x523925,
        roughness: 0.86,
      }),
    );
    const bambooMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc9a35e,
        roughness: 0.6,
        metalness: 0.05,
      }),
    );
    const nodeRingMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x5e4122,
        roughness: 0.72,
      }),
    );
    const metalMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc2ccd4,
        roughness: 0.34,
        metalness: 0.78,
      }),
    );

    const dummy = new THREE.Object3D();
    const upVec = new THREE.Vector3(0, 1, 0);
    const segStart = new THREE.Vector3();
    const segEnd = new THREE.Vector3();
    const segDir = new THREE.Vector3();

    const pushSegment = (
      bucket: THREE.BufferGeometry[],
      rTop: number,
      rBot: number,
      z0: number,
      y0: number,
      z1: number,
      y1: number,
    ): void => {
      segStart.set(0, y0, z0);
      segEnd.set(0, y1, z1);
      segDir.subVectors(segEnd, segStart);
      const len = segDir.length();
      const geo = new THREE.CylinderGeometry(rTop, rBot, len, 10);
      dummy.position.lerpVectors(segStart, segEnd, 0.5);
      dummy.quaternion.setFromUnitVectors(upVec, segDir.normalize());
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      pushTransformedPart(bucket, geo, dummy.matrix);
      geo.dispose();
    };

    // Shared Cork Grip + Reel Seat
    const gripParts: THREE.BufferGeometry[] = [];
    pushSegment(gripParts, 0.017, 0.018, -0.14, 0, 0.16, 0);
    const reelSpool = new THREE.CylinderGeometry(0.024, 0.024, 0.036, 12);
    reelSpool.rotateZ(Math.PI / 2);
    dummy.position.set(0, -0.032, 0.13);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    pushTransformedPart(gripParts, reelSpool, dummy.matrix);
    reelSpool.dispose();
    const gripGeo = this.trackGeo(mergeAndDisposeParts(gripParts, { keepUv: false }));

    // Shared Lower Arched Bamboo Shaft (z: 0.16 -> 1.32, y: 0 -> 0.24)
    const lowerBambooParts: THREE.BufferGeometry[] = [];
    const lowerNodeParts: THREE.BufferGeometry[] = [];
    const lowerGuideParts: THREE.BufferGeometry[] = [];

    const lowerPts: ReadonlyArray<readonly [number, number, number]> = [
      [0.16, 0.0, 0.0145],
      [0.45, 0.035, 0.0128],
      [0.74, 0.085, 0.0112],
      [1.03, 0.155, 0.0096],
      [1.32, 0.24, 0.008],
    ];
    for (let i = 0; i < lowerPts.length - 1; i += 1) {
      const [z0, y0, r0] = lowerPts[i];
      const [z1, y1, r1] = lowerPts[i + 1];
      pushSegment(lowerBambooParts, r1, r0, z0, y0, z1, y1);

      // Dark bamboo node ring + tiny metallic line guide ring
      const nodeGeo = new THREE.TorusGeometry(r1 * 1.12, 0.0022, 6, 10);
      dummy.position.set(0, y1, z1);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      pushTransformedPart(lowerNodeParts, nodeGeo, dummy.matrix);
      nodeGeo.dispose();

      if (i > 0) {
        const guideGeo = new THREE.TorusGeometry(0.011, 0.0018, 5, 10);
        dummy.position.set(0, y1 - 0.014, z1);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        pushTransformedPart(lowerGuideParts, guideGeo, dummy.matrix);
        guideGeo.dispose();
      }
    }

    const reelBracket = new THREE.BoxGeometry(0.016, 0.026, 0.044);
    dummy.position.set(0, -0.016, 0.13);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    pushTransformedPart(lowerGuideParts, reelBracket, dummy.matrix);
    reelBracket.dispose();

    const lowerBambooGeo = this.trackGeo(mergeAndDisposeParts(lowerBambooParts, { keepUv: false }));
    const lowerNodeGeo = this.trackGeo(mergeAndDisposeParts(lowerNodeParts, { keepUv: false }));
    const lowerGuideGeo = this.trackGeo(mergeAndDisposeParts(lowerGuideParts, { keepUv: false }));

    // Shared Upper Flexible Bamboo Tip (local to tipFlexPivot at (0, 0.24, 1.32))
    const tipBambooParts: THREE.BufferGeometry[] = [];
    const tipGuideParts: THREE.BufferGeometry[] = [];
    const tipPts: ReadonlyArray<readonly [number, number, number]> = [
      [0.0, 0.0, 0.008],
      [0.34, 0.06, 0.0062],
      [0.68, 0.135, 0.0046],
      [1.0, 0.22, 0.0032],
    ];
    for (let i = 0; i < tipPts.length - 1; i += 1) {
      const [z0, y0, r0] = tipPts[i];
      const [z1, y1, r1] = tipPts[i + 1];
      pushSegment(tipBambooParts, r1, r0, z0, y0, z1, y1);

      const guideGeo = new THREE.TorusGeometry(0.0075, 0.0015, 5, 8);
      dummy.position.set(0, y1 - 0.009, z1);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      pushTransformedPart(tipGuideParts, guideGeo, dummy.matrix);
      guideGeo.dispose();
    }
    const tipBambooGeo = this.trackGeo(mergeAndDisposeParts(tipBambooParts, { keepUv: false }));
    const tipGuideGeo = this.trackGeo(mergeAndDisposeParts(tipGuideParts, { keepUv: false }));

    const populateRodGroup = (
      rodRoot: THREE.Group,
      tipPivot: THREE.Group,
      tipAnchor: THREE.Object3D,
      castShadow: boolean,
    ): void => {
      const gripMesh = new THREE.Mesh(gripGeo, gripMat);
      const shaftMesh = new THREE.Mesh(lowerBambooGeo, bambooMat);
      const nodeMesh = new THREE.Mesh(lowerNodeGeo, nodeRingMat);
      const guideMesh = new THREE.Mesh(lowerGuideGeo, metalMat);
      if (castShadow) {
        gripMesh.castShadow = true;
        shaftMesh.castShadow = true;
      }
      rodRoot.add(gripMesh, shaftMesh, nodeMesh, guideMesh);

      tipPivot.position.set(0, 0.24, 1.32);
      rodRoot.add(tipPivot);

      const tipShaftMesh = new THREE.Mesh(tipBambooGeo, bambooMat);
      const tipGuideMesh = new THREE.Mesh(tipGuideGeo, metalMat);
      if (castShadow) {
        tipShaftMesh.castShadow = true;
      }
      tipPivot.add(tipShaftMesh, tipGuideMesh);

      tipAnchor.position.set(0, 0.21, 1.0);
      tipPivot.add(tipAnchor);
    };

    populateRodGroup(this.handRodGroup, this.handTipFlexPivot, this.handTipAnchor, true);
    this.handRodGroup.rotation.set(-0.22, 0.04, 0);

    populateRodGroup(this.fpRodGroup, this.fpTipFlexPivot, this.fpTipAnchor, false);

    // 3D Red-and-White Floating Bobber
    const bobberTopMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe63b2e,
        emissive: 0x70160c,
        emissiveIntensity: 0.28,
        roughness: 0.34,
      }),
    );
    const bobberBottomMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf6f3ea,
        roughness: 0.38,
      }),
    );
    const bobberTipMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffd24a,
        emissive: 0xd98a16,
        emissiveIntensity: 0.35,
        roughness: 0.3,
      }),
    );

    const upperHemiGeo = this.trackGeo(
      new THREE.SphereGeometry(0.068, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5),
    );
    const upperHemi = new THREE.Mesh(upperHemiGeo, bobberTopMat);
    upperHemi.castShadow = true;

    const lowerHemiGeo = this.trackGeo(
      new THREE.SphereGeometry(0.068, 12, 8, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5),
    );
    const lowerHemi = new THREE.Mesh(lowerHemiGeo, bobberBottomMat);

    const stemGeo = this.trackGeo(new THREE.CylinderGeometry(0.008, 0.011, 0.085, 8));
    const stemMesh = new THREE.Mesh(stemGeo, bobberTipMat);
    stemMesh.position.y = 0.09;

    const sinkerGeo = this.trackGeo(new THREE.CylinderGeometry(0.01, 0.008, 0.055, 8));
    const sinkerMesh = new THREE.Mesh(sinkerGeo, metalMat);
    sinkerMesh.position.y = -0.075;

    this.bobberGroup.add(upperHemi, lowerHemi, stemMesh, sinkerMesh);

    // 3D Caught Fish Mesh (visible leaping out of water during reel-in)
    const fishBodyMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd9614a,
        roughness: 0.34,
        metalness: 0.18,
      }),
    );
    this.caughtFishBodyMat = fishBodyMat;
    const fishBellyMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf1ece2,
        roughness: 0.44,
        metalness: 0.08,
      }),
    );
    const fishFinMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd99e5b,
        roughness: 0.48,
        side: THREE.DoubleSide,
      }),
    );
    const fishEyeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x161a1d,
        roughness: 0.2,
      }),
    );

    const bodyGeo = this.trackGeo(new THREE.SphereGeometry(0.115, 14, 10));
    bodyGeo.scale(0.58, 0.92, 1.85);
    const bodyMesh = new THREE.Mesh(bodyGeo, fishBodyMat);
    bodyMesh.castShadow = true;

    const bellyGeo = this.trackGeo(new THREE.SphereGeometry(0.088, 10, 8));
    bellyGeo.scale(0.52, 0.65, 1.5);
    const bellyMesh = new THREE.Mesh(bellyGeo, fishBellyMat);
    bellyMesh.position.set(0, -0.028, 0.02);

    const dorsalGeo = this.trackGeo(new THREE.ConeGeometry(0.068, 0.13, 4));
    dorsalGeo.scale(0.22, 1.0, 1.6);
    const dorsalMesh = new THREE.Mesh(dorsalGeo, fishFinMat);
    dorsalMesh.position.set(0, 0.115, -0.01);
    dorsalMesh.rotation.x = -0.35;

    const eyeGeo = this.trackGeo(new THREE.SphereGeometry(0.018, 8, 6));
    const eyeLeft = new THREE.Mesh(eyeGeo, fishEyeMat);
    eyeLeft.position.set(0.048, 0.028, 0.125);
    const eyeRight = new THREE.Mesh(eyeGeo, fishEyeMat);
    eyeRight.position.set(-0.048, 0.028, 0.125);

    this.caughtFishTailPivot.position.set(0, 0, -0.185);
    const tailGeo = this.trackGeo(new THREE.ConeGeometry(0.085, 0.16, 4));
    tailGeo.rotateX(Math.PI / 2);
    tailGeo.scale(0.22, 1.0, 1.0);
    const tailMesh = new THREE.Mesh(tailGeo, fishFinMat);
    tailMesh.position.set(0, 0, -0.075);
    tailMesh.castShadow = true;
    this.caughtFishTailPivot.add(tailMesh);

    this.caughtFishGroup.add(bodyMesh, bellyMesh, dorsalMesh, eyeLeft, eyeRight, this.caughtFishTailPivot);

    // Expanding Water-Ripple Rings (polygonOffset: true, depthWrite: false, zero new lights)
    const rippleTex = this.trackTex(createFishingRippleTexture());
    const rippleGeo = this.trackGeo(new THREE.PlaneGeometry(1.5, 1.5));
    rippleGeo.rotateX(-Math.PI / 2);

    for (let i = 0; i < 3; i += 1) {
      const mat = this.trackMat(
        new THREE.MeshBasicMaterial({
          map: rippleTex,
          color: i === 2 ? 0xf2fcff : 0xddf4ff,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -4,
          polygonOffsetUnits: -4,
        }),
      );
      const mesh = new THREE.Mesh(rippleGeo, mat);
      mesh.renderOrder = 5;
      if (i === 2) {
        mesh.visible = false;
      }
      this.rippleMaterials.push(mat);
      this.rippleMeshes.push(mesh);
      this.rippleGroup.add(mesh);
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

  private trackTex<T extends THREE.Texture>(tex: T): T {
    this.textures.push(tex);
    return tex;
  }
}
