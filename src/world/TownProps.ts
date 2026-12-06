import * as THREE from 'three';
import type { CollisionWorld } from './CollisionWorld';
import {
  createFramedCrateGeometry,
  createSteelDrumGeometry,
  mergeAndDisposeParts,
  pushTransformedPart,
} from './GeometryUtils';
import type { ProceduralTextureLibrary } from './ProceduralTextures';
import {
  PIER_BOUNDS,
  STREET_BOUNDS,
  TOWN_ELEVATION,
} from './Terrain';
import type { SeatAnchor } from '../gameplay/SeatSystem';
import type { RoofShelterBounds, WetSurfaceSpec } from './WeatherSystem';

export interface ExclusionBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

interface AcMountPlacement {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

interface DistanceCullEntry {
  object: THREE.Object3D;
  cx: number;
  cz: number;
  maxDistSq: number;
  visible: boolean;
}

interface ShophouseSpec {
  name: string;
  signIndex: number;
  cx: number;
  cz: number;
  yaw: number; // 0 faces +X, Math.PI faces -X, Math.PI/2 faces -Z, -Math.PI/2 faces +Z
  widthDepth: number; // local X dimension (front-to-back)
  frontSpan: number; // local Z dimension (street frontage)
  stories: 1 | 2;
  wallColor: number;
  trimColor: number;
  roofColor: number;
  shutterColor: number;
  signColor: number;
  hasBalcony: boolean;
  litGroundWindowIndex: number | null;
  litUpperWindowIndex: number | null;
  cullRegion: 'south' | 'north' | 'avenue';
}

const MICRO_CULL_DIST = 95;

const SHOPHOUSE_SPECS: readonly ShophouseSpec[] = [
  {
    name: 'HarborProvisionShophouse',
    signIndex: 0,
    cx: 10.6,
    cz: 48,
    yaw: Math.PI,
    widthDepth: 6.4,
    frontSpan: 8.8,
    stories: 2,
    wallColor: 0xd9c29c,
    trimColor: 0x73523b,
    roofColor: 0x914a37,
    shutterColor: 0x2f5e56,
    signColor: 0x2b4d59,
    hasBalcony: true,
    litGroundWindowIndex: 0,
    litUpperWindowIndex: 2,
    cullRegion: 'south',
  },
  {
    name: 'MarineSupplyShop',
    signIndex: 1,
    cx: -10.6,
    cz: 46,
    yaw: 0,
    widthDepth: 6.2,
    frontSpan: 8.2,
    stories: 1,
    wallColor: 0xb7cabd,
    trimColor: 0x5c4738,
    roofColor: 0x51686a,
    shutterColor: 0x8a4d3a,
    signColor: 0x7c4334,
    hasBalcony: false,
    litGroundWindowIndex: 1,
    litUpperWindowIndex: null,
    cullRegion: 'south',
  },
  {
    name: 'TerracottaMerchantHouse',
    signIndex: 2,
    cx: 10.6,
    cz: -38,
    yaw: Math.PI,
    widthDepth: 6.6,
    frontSpan: 9.0,
    stories: 2,
    wallColor: 0xc9886b,
    trimColor: 0xebe0cf,
    roofColor: 0x7c3e30,
    shutterColor: 0x3b4d3f,
    signColor: 0x475e48,
    hasBalcony: true,
    litGroundWindowIndex: null,
    litUpperWindowIndex: 0,
    cullRegion: 'north',
  },
  {
    name: 'CoastalPostStation',
    signIndex: 3,
    cx: -10.6,
    cz: -36,
    yaw: 0,
    widthDepth: 6.4,
    frontSpan: 8.6,
    stories: 2,
    wallColor: 0xdfd8c8,
    trimColor: 0x3b5f70,
    roofColor: 0x874534,
    shutterColor: 0x355c6e,
    signColor: 0x2f4d5e,
    hasBalcony: true,
    litGroundWindowIndex: 0,
    litUpperWindowIndex: 1,
    cullRegion: 'north',
  },
  {
    name: 'EastAvenueHardware',
    signIndex: 5,
    cx: 40,
    cz: -10.6,
    yaw: -Math.PI / 2,
    widthDepth: 6.4,
    frontSpan: 8.4,
    stories: 1,
    wallColor: 0xd4b68c,
    trimColor: 0x4b5748,
    roofColor: 0x596b64,
    shutterColor: 0x7d4635,
    signColor: 0x38524b,
    hasBalcony: false,
    litGroundWindowIndex: 0,
    litUpperWindowIndex: null,
    cullRegion: 'avenue',
  },
];

export interface MapBuildingFootprint {
  readonly id: string;
  readonly label?: string;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly kind: 'enterable' | 'plaza' | 'shelter' | 'shophouse';
}

export const MAP_BUILDING_FOOTPRINTS: readonly MapBuildingFootprint[] = [
  {
    id: 'void_deck',
    label: 'PLAZA',
    minX: 12,
    maxX: 30,
    minZ: 12,
    maxZ: 30,
    kind: 'plaza',
  },
  {
    id: 'tengah_mart',
    label: 'MART',
    minX: -24,
    maxX: -12,
    minZ: -21,
    maxZ: -11,
    kind: 'enterable',
  },
  {
    id: 'kopi_cafe',
    label: 'CAFE',
    minX: 12.2,
    maxX: 24.8,
    minZ: -21.7,
    maxZ: -11.3,
    kind: 'enterable',
  },
  {
    id: 'west_guesthouse',
    label: 'SAFEHOUSE',
    minX: -41.4,
    maxX: -31.0,
    minZ: 5.5,
    maxZ: 15.8,
    kind: 'enterable',
  },
  {
    id: 'tengah_clinic',
    label: 'CLINIC',
    minX: -27.2,
    maxX: -16.8,
    minZ: 5.8,
    maxZ: 15.6,
    kind: 'enterable',
  },
  {
    id: 'bus_shelter',
    minX: -11.4,
    maxX: -7.2,
    minZ: 12.6,
    maxZ: 20.4,
    kind: 'shelter',
  },
  ...SHOPHOUSE_SPECS.map((s): MapBuildingFootprint => {
    const isZRotated = Math.abs(Math.sin(s.yaw)) > 0.5;
    const halfX = (isZRotated ? s.frontSpan : s.widthDepth) * 0.5;
    const halfZ = (isZRotated ? s.widthDepth : s.frontSpan) * 0.5;
    return {
      id: s.name,
      minX: s.cx - halfX,
      maxX: s.cx + halfX,
      minZ: s.cz - halfZ,
      maxZ: s.cz + halfZ,
      kind: 'shophouse',
    };
  }),
];

export const TOWN_EXCLUSION_BOXES: readonly ExclusionBox[] = [
  // Void-Deck Plaza + connecting sidewalks
  { minX: 6.0, maxX: 31.0, minZ: 6.0, maxZ: 31.0 },
  // Abandoned Convenience Store + forecourt
  { minX: -24.8, maxX: -11.4, minZ: -21.8, maxZ: -6.0 },
  // Coastal Café + outdoor patio
  { minX: 11.6, maxX: 25.4, minZ: -22.4, maxZ: -6.0 },
  // Bus Interchange shelter & bay
  { minX: -12.4, maxX: -5.8, minZ: 11.8, maxZ: 21.4 },
  // Enterable 2-Storey West Guesthouse Safehouse + front porch
  { minX: -42.4, maxX: -30.0, minZ: 5.0, maxZ: 16.8 },
  // Enterable Tengah Island Clinic + front porch
  { minX: -28.0, maxX: -16.0, minZ: 5.2, maxZ: 16.4 },
  // Shophouse footprints
  ...SHOPHOUSE_SPECS.map((s) => {
    const isZRotated = Math.abs(Math.sin(s.yaw)) > 0.5;
    const halfX = (isZRotated ? s.frontSpan : s.widthDepth) * 0.5 + 1.2;
    const halfZ = (isZRotated ? s.widthDepth : s.frontSpan) * 0.5 + 1.2;
    return {
      minX: s.cx - halfX,
      maxX: s.cx + halfX,
      minZ: s.cz - halfZ,
      maxZ: s.cz + halfZ,
    };
  }),
];

export class TownProps {
  public readonly group = new THREE.Group();
  public readonly roofShelters: RoofShelterBounds[] = [];
  public readonly wetSurfaces: WetSurfaceSpec[] = [];
  public readonly seatAnchors: SeatAnchor[] = [];

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly instancedMeshes: THREE.InstancedMesh[] = [];

  private readonly haloSpriteMat: THREE.SpriteMaterial;
  private readonly roadPoolMat: THREE.MeshBasicMaterial;
  private readonly sidewalkPoolMat: THREE.MeshBasicMaterial;
  private readonly windowSpillMat: THREE.MeshBasicMaterial;
  private readonly interiorGlowMat: THREE.MeshBasicMaterial;

  private readonly harborBulbMat: THREE.MeshStandardMaterial;
  private readonly streetBulbMat: THREE.MeshStandardMaterial;
  private readonly amberSignalBulbMat: THREE.MeshStandardMaterial;
  private readonly amberSignalHaloMat: THREE.SpriteMaterial;
  private readonly litWindowMatWarm: THREE.MeshStandardMaterial;
  private readonly litWindowMatAmber: THREE.MeshStandardMaterial;
  private readonly indoorLampMat: THREE.MeshStandardMaterial;
  private readonly signboardMats: THREE.MeshStandardMaterial[] = [];
  private coolerGlowMat: THREE.MeshStandardMaterial | null = null;
  private martCeilingMat: THREE.MeshStandardMaterial | null = null;
  private cafeCeilingMat: THREE.MeshStandardMaterial | null = null;
  private powerRestoredTarget = 0;
  private powerRestoredLevel = 0;

  private readonly haloSprites: THREE.Sprite[] = [];
  private readonly amberHalos: THREE.Sprite[] = [];
  private readonly groundPools: THREE.Object3D[] = [];
  private readonly windowSpills: THREE.Object3D[] = [];
  private readonly acMounts: AcMountPlacement[] = [];

  private readonly roadPoolMatrices: THREE.Matrix4[] = [];
  private readonly sidewalkPoolMatrices: THREE.Matrix4[] = [];
  private readonly windowSpillMatrices: THREE.Matrix4[] = [];
  private readonly interiorGlowMatrices: THREE.Matrix4[] = [];
  private readonly litWarmParts: THREE.BufferGeometry[] = [];
  private readonly litAmberParts: THREE.BufferGeometry[] = [];

  private readonly cullEntries: DistanceCullEntry[] = [];
  private cullFrameCounter = 0;

  constructor(collisionWorld: CollisionWorld, textures: ProceduralTextureLibrary) {
    this.group.name = 'OvergrownCoastalTown';

    const poolGeo = this.trackGeo(new THREE.PlaneGeometry(1, 1));
    poolGeo.rotateX(-Math.PI / 2);

    this.haloSpriteMat = this.trackMat(
      new THREE.SpriteMaterial({
        map: textures.radialGlow,
        color: 0xffd082,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );

    this.amberSignalHaloMat = this.trackMat(
      new THREE.SpriteMaterial({
        map: textures.radialGlow,
        color: 0xff9f24,
        transparent: true,
        opacity: 0.75,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );

    this.roadPoolMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        map: textures.radialGlow,
        color: 0xffb85e,
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        side: THREE.FrontSide,
        depthTest: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }),
    );

    this.sidewalkPoolMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        map: textures.radialGlow,
        color: 0xffbe68,
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        side: THREE.FrontSide,
        depthTest: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }),
    );

    this.windowSpillMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        map: textures.radialGlow,
        color: 0xffab52,
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        side: THREE.FrontSide,
        depthTest: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -5,
        polygonOffsetUnits: -5,
      }),
    );

    this.interiorGlowMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        map: textures.radialGlow,
        color: 0xffe4b8,
        transparent: true,
        opacity: 0.24,
        blending: THREE.AdditiveBlending,
        side: THREE.FrontSide,
        depthTest: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }),
    );

    this.harborBulbMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffe4a0,
        emissive: 0xffaf4c,
        emissiveIntensity: 2.3,
        roughness: 0.25,
      }),
    );

    this.streetBulbMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffe5a8,
        emissive: 0xffb357,
        emissiveIntensity: 2.5,
        roughness: 0.2,
      }),
    );

    this.amberSignalBulbMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3d2206,
        emissive: 0xff9a1a,
        emissiveIntensity: 2.8,
        roughness: 0.22,
      }),
    );

    this.litWindowMatWarm = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x26252b,
        emissive: 0xffb454,
        emissiveIntensity: 0.45,
        roughness: 0.24,
        metalness: 0.12,
        envMapIntensity: 0.45,
      }),
    );

    this.litWindowMatAmber = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x26252b,
        emissive: 0xffc872,
        emissiveIntensity: 0.4,
        roughness: 0.24,
        metalness: 0.12,
        envMapIntensity: 0.45,
      }),
    );

    this.indoorLampMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffecd0,
        emissive: 0xffc87e,
        emissiveIntensity: 0.72,
        roughness: 0.35,
        envMapIntensity: 0.03,
      }),
    );

    this.buildHarborPier(collisionWorld, textures);
    this.buildCrossroadsAndSidewalks(textures);
    this.buildTrafficLights(collisionWorld);
    this.buildStreetlamps(collisionWorld);
    this.buildBusInterchangeShelter(collisionWorld, textures);
    this.buildVoidDeckPlaza(collisionWorld, textures);
    this.buildAbandonedConvenienceStore(collisionWorld, textures);
    this.buildCoastalCafe(collisionWorld, textures);
    this.buildShophouses(collisionWorld, textures);
    this.buildTownUrbanDetails(collisionWorld, textures);
    this.finalizeBatchedEffects(poolGeo);
  }

  public updateDetailCulling(focusPos?: THREE.Vector3): void {
    if (!focusPos) {
      return;
    }
    if (this.cullFrameCounter % 10 !== 0) {
      this.cullFrameCounter += 1;
      return;
    }
    this.cullFrameCounter += 1;

    const fx = focusPos.x;
    const fz = focusPos.z;
    for (let i = 0; i < this.cullEntries.length; i += 1) {
      const entry = this.cullEntries[i];
      const dx = fx - entry.cx;
      const dz = fz - entry.cz;
      const shouldShow = dx * dx + dz * dz <= entry.maxDistSq;
      if (shouldShow !== entry.visible) {
        entry.visible = shouldShow;
        entry.object.visible = shouldShow;
      }
    }
  }

  public setPowerRestored(restored: boolean, instant = false): void {
    this.powerRestoredTarget = restored ? 1 : 0;
    if (instant) {
      this.powerRestoredLevel = this.powerRestoredTarget;
    }
  }

  public updateNightLighting(
    lampFactor: number,
    windowFactor: number,
    elapsedSeconds: number,
    wetness = 0,
    deltaSeconds = 0.016,
  ): void {
    const dt = Math.min(Math.max(deltaSeconds, 0), 0.1);
    if (dt > 0) {
      this.powerRestoredLevel = THREE.MathUtils.damp(
        this.powerRestoredLevel,
        this.powerRestoredTarget,
        1.8,
        dt,
      );
    }

    const pwr = this.powerRestoredLevel;
    const lf = THREE.MathUtils.clamp(lampFactor, 0, 1);
    const wf = THREE.MathUtils.clamp(windowFactor, 0, 1);
    const effectiveLf = Math.min(1, lf + pwr * 0.42);
    const effectiveWf = Math.min(1, wf + pwr * 0.62);
    const lampPowerScale = 1 + pwr * 0.55;
    const windowPowerScale = 1 + pwr * 0.36;
    const wet = THREE.MathUtils.clamp(wetness, 0, 1);
    const flicker = 0.96 + 0.04 * Math.sin(elapsedSeconds * 3.7);

    this.harborBulbMat.emissiveIntensity =
      THREE.MathUtils.lerp(0.08, 3.3, effectiveLf) * flicker * lampPowerScale;
    this.streetBulbMat.emissiveIntensity =
      THREE.MathUtils.lerp(0.08, 3.45, effectiveLf) * flicker * lampPowerScale;

    // Caution amber signal blink (~0.9 Hz calm flash)
    const blinkWave = 0.5 + 0.5 * Math.sin(elapsedSeconds * 5.6);
    const amberPulse = THREE.MathUtils.smoothstep(blinkWave, 0.25, 0.72);
    this.amberSignalBulbMat.emissiveIntensity = 0.14 + amberPulse * (2.6 + 1.4 * effectiveLf);
    const amberHaloOpacity = amberPulse * THREE.MathUtils.lerp(0.45, 0.9, effectiveLf);
    this.amberSignalHaloMat.opacity = amberHaloOpacity;
    const showAmberHalo = amberHaloOpacity > 0.02;
    for (let i = 0; i < this.amberHalos.length; i += 1) {
      this.amberHalos[i].visible = showAmberHalo;
    }

    const haloOpacity = THREE.MathUtils.lerp(0.0, 0.85, effectiveLf) * (1 + pwr * 0.18);
    const poolStart = THREE.MathUtils.lerp(0.56, 0.34, wet);
    const poolFactor = THREE.MathUtils.smoothstep(effectiveLf, poolStart, 0.94);
    const wetBoost = 1 + wet * 0.55;
    const roadPoolOpacity =
      THREE.MathUtils.lerp(0.0, 0.46 * wetBoost, poolFactor) * (1 + pwr * 0.28);
    const sidewalkPoolOpacity =
      THREE.MathUtils.lerp(0.0, 0.34 * wetBoost, poolFactor) * (1 + pwr * 0.28);

    this.haloSpriteMat.opacity = Math.min(1, haloOpacity);
    this.roadPoolMat.opacity = roadPoolOpacity;
    this.sidewalkPoolMat.opacity = sidewalkPoolOpacity;

    const showLamps = haloOpacity > 0.01;
    for (let i = 0; i < this.haloSprites.length; i += 1) {
      this.haloSprites[i].visible = showLamps;
    }
    const showPools = roadPoolOpacity > 0.01;
    for (let i = 0; i < this.groundPools.length; i += 1) {
      this.groundPools[i].visible = showPools;
    }

    const warmPulse = 0.97 + 0.03 * Math.sin(elapsedSeconds * 1.9 + 0.7);
    this.litWindowMatWarm.emissiveIntensity =
      THREE.MathUtils.lerp(0.0, 1.05, effectiveWf) * warmPulse * windowPowerScale;
    this.litWindowMatAmber.emissiveIntensity =
      THREE.MathUtils.lerp(0.0, 0.92, effectiveWf) * windowPowerScale;
    this.indoorLampMat.emissiveIntensity =
      THREE.MathUtils.lerp(0.42, 0.95, effectiveLf) * flicker * (1 + pwr * 0.35);
    this.interiorGlowMat.opacity =
      THREE.MathUtils.lerp(0.07, 0.17, effectiveLf) * (1 + pwr * 0.32);

    const signEmissive = pwr * THREE.MathUtils.lerp(0.24, 0.62, Math.max(effectiveLf, effectiveWf));
    for (let i = 0; i < this.signboardMats.length; i += 1) {
      this.signboardMats[i].emissiveIntensity = signEmissive;
    }
    if (this.coolerGlowMat) {
      this.coolerGlowMat.emissiveIntensity = 0.35 + pwr * 0.42;
    }
    if (this.martCeilingMat) {
      this.martCeilingMat.emissiveIntensity = 0.14 + pwr * 0.18;
    }
    if (this.cafeCeilingMat) {
      this.cafeCeilingMat.emissiveIntensity = 0.16 + pwr * 0.2;
    }

    const spillFactor = THREE.MathUtils.smoothstep(
      effectiveWf,
      THREE.MathUtils.lerp(0.48, 0.25, wet),
      0.92,
    );
    const spillOpacity = THREE.MathUtils.lerp(
      0.0,
      0.14 * (1 + wet * 0.35) * (1 + pwr * 0.45),
      spillFactor,
    );
    this.windowSpillMat.opacity = spillOpacity;
    const showSpills = spillOpacity > 0.01;
    for (let i = 0; i < this.windowSpills.length; i += 1) {
      this.windowSpills[i].visible = showSpills;
    }
  }

  public dispose(): void {
    this.group.removeFromParent();
    for (let i = 0; i < this.instancedMeshes.length; i += 1) {
      this.instancedMeshes[i].dispose();
    }
    for (let i = 0; i < this.geometries.length; i += 1) {
      this.geometries[i].dispose();
    }
    for (let i = 0; i < this.materials.length; i += 1) {
      this.materials[i].dispose();
    }
    for (let i = 0; i < this.litWarmParts.length; i += 1) {
      this.litWarmParts[i].dispose();
    }
    for (let i = 0; i < this.litAmberParts.length; i += 1) {
      this.litAmberParts[i].dispose();
    }

    this.instancedMeshes.length = 0;
    this.geometries.length = 0;
    this.materials.length = 0;
    this.signboardMats.length = 0;
    this.coolerGlowMat = null;
    this.martCeilingMat = null;
    this.cafeCeilingMat = null;
    this.haloSprites.length = 0;
    this.amberHalos.length = 0;
    this.groundPools.length = 0;
    this.windowSpills.length = 0;
    this.acMounts.length = 0;
    this.roadPoolMatrices.length = 0;
    this.sidewalkPoolMatrices.length = 0;
    this.windowSpillMatrices.length = 0;
    this.interiorGlowMatrices.length = 0;
    this.litWarmParts.length = 0;
    this.litAmberParts.length = 0;
    this.cullEntries.length = 0;
    this.roofShelters.length = 0;
    this.wetSurfaces.length = 0;
    this.seatAnchors.length = 0;
  }

  private registerDistanceCull(
    object: THREE.Object3D,
    cx: number,
    cz: number,
    maxDist: number,
  ): void {
    this.cullEntries.push({
      object,
      cx,
      cz,
      maxDistSq: maxDist * maxDist,
      visible: true,
    });
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.geometries.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.materials.push(mat);
    return mat;
  }

  private buildHarborPier(
    collisionWorld: CollisionWorld,
    textures: ProceduralTextureLibrary,
  ): void {
    const deckMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: textures.pierTimber.map,
        roughnessMap: textures.pierTimber.roughnessMap,
        roughness: 1.0,
        metalness: 0.04,
      }),
    );

    const timberMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x564333,
        map: textures.pierTimber.map,
        roughnessMap: textures.pierTimber.roughnessMap,
        roughness: 1.0,
      }),
    );

    this.wetSurfaces.push(
      {
        material: deckMat,
        dryRoughness: 0.94,
        wetRoughness: 0.4,
        dryMetalness: 0.0,
        wetMetalness: 0.05,
        dryEnvMapIntensity: 0.28,
        wetEnvMapIntensity: 0.68,
        dryColorHex: 0xffffff,
        wetColorHex: 0x9c9892,
      },
      {
        material: timberMat,
        dryRoughness: 0.96,
        wetRoughness: 0.42,
        dryEnvMapIntensity: 0.24,
        wetEnvMapIntensity: 0.58,
        dryColorHex: 0x564333,
        wetColorHex: 0x3b2d22,
      },
    );

    const ironMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x262930,
        roughness: 0.65,
        metalness: 0.45,
      }),
    );

    const pierWidth = PIER_BOUNDS.maxX - PIER_BOUNDS.minX;
    const flatStartZ = PIER_BOUNDS.startZ + 3.0;
    const flatLength = PIER_BOUNDS.endZ - flatStartZ;
    const flatCenterZ = (flatStartZ + PIER_BOUNDS.endZ) * 0.5;
    const dummy = new THREE.Object3D();

    // Merge flat pier deck + transition ramp into 1 mesh
    const deckParts: THREE.BufferGeometry[] = [];
    const flatDeckBase = new THREE.BoxGeometry(pierWidth, 0.18, flatLength);
    dummy.position.set(0, PIER_BOUNDS.deckY - 0.09, flatCenterZ);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    pushTransformedPart(deckParts, flatDeckBase, dummy.matrix);
    flatDeckBase.dispose();

    const rampLen = 3.25;
    const rampBase = new THREE.BoxGeometry(pierWidth, 0.18, rampLen);
    const dy = TOWN_ELEVATION - PIER_BOUNDS.deckY;
    dummy.position.set(
      0,
      (TOWN_ELEVATION + PIER_BOUNDS.deckY) * 0.5 - 0.09,
      PIER_BOUNDS.startZ + 1.5,
    );
    dummy.rotation.set(Math.atan2(dy, 3.0), 0, 0);
    dummy.updateMatrix();
    pushTransformedPart(deckParts, rampBase, dummy.matrix);
    rampBase.dispose();

    const pierDeckMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(deckParts, { keepUv: true })),
      deckMat,
    );
    pierDeckMesh.name = 'HarborPierDeckMerged';
    pierDeckMesh.receiveShadow = true;
    this.group.add(pierDeckMesh);

    collisionWorld.addWalkableSurface(
      PIER_BOUNDS.minX,
      PIER_BOUNDS.maxX,
      PIER_BOUNDS.startZ,
      PIER_BOUNDS.endZ,
      (_x, z) => {
        const rampT = THREE.MathUtils.smoothstep(
          z,
          PIER_BOUNDS.startZ,
          PIER_BOUNDS.startZ + 3.0,
        );
        return THREE.MathUtils.lerp(TOWN_ELEVATION, PIER_BOUNDS.deckY, rampT);
      },
      0.75,
      true,
    );

    // Merge pier curbs, pilings & bollards into 1 timber mesh
    const timberParts: THREE.BufferGeometry[] = [];
    const curbBase = new THREE.BoxGeometry(0.16, 0.14, flatLength);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(1);
    for (const side of [-1, 1] as const) {
      dummy.position.set(side * (pierWidth * 0.5 - 0.1), PIER_BOUNDS.deckY + 0.04, flatCenterZ);
      dummy.updateMatrix();
      pushTransformedPart(timberParts, curbBase, dummy.matrix);
    }
    curbBase.dispose();

    const pilingTopY = PIER_BOUNDS.deckY - 0.18;
    const pilingBottomY = -2.65;
    const pilingHeight = pilingTopY - pilingBottomY;
    const pilingCenterY = (pilingTopY + pilingBottomY) * 0.5;
    const pilingBase = new THREE.CylinderGeometry(0.14, 0.17, pilingHeight, 8);
    {
      const uvAttr = pilingBase.getAttribute('uv');
      const normAttr = pilingBase.getAttribute('normal');
      const vMin = (12 + 0.16) / (32 * 3.2);
      const vMax = (12 + 0.84) / (32 * 3.2);
      const vSpan = vMax - vMin;
      for (let k = 0; k < uvAttr.count; k += 1) {
        const u = uvAttr.getX(k);
        const v = uvAttr.getY(k);
        const ny = normAttr.getY(k);
        if (Math.abs(ny) < 0.5) {
          uvAttr.setXY(k, 0.14 + v * 0.72, vMin + u * vSpan);
        } else {
          uvAttr.setXY(k, 0.2 + u * 0.6, vMin + v * vSpan);
        }
      }
      uvAttr.needsUpdate = true;
    }
    for (let z = flatStartZ + 1.2; z <= PIER_BOUNDS.endZ - 0.6; z += 3.8) {
      for (const side of [-1, 1] as const) {
        dummy.position.set(side * (pierWidth * 0.5 - 0.25), pilingCenterY, z);
        dummy.updateMatrix();
        pushTransformedPart(timberParts, pilingBase, dummy.matrix);
      }
    }
    pilingBase.dispose();

    const bollardBase = new THREE.CylinderGeometry(0.15, 0.18, 0.62, 8);
    const bollardCoords: Array<[number, number]> = [
      [-2.2, 92],
      [2.2, 92],
      [-2.2, 110.2],
      [2.2, 110.2],
    ];
    for (let i = 0; i < bollardCoords.length; i += 1) {
      const [bx, bz] = bollardCoords[i];
      dummy.position.set(bx, PIER_BOUNDS.deckY + 0.24, bz);
      dummy.updateMatrix();
      pushTransformedPart(timberParts, bollardBase, dummy.matrix);
      collisionWorld.addCircle(bx, bz, 0.24);
    }
    bollardBase.dispose();

    const pierTimberMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(timberParts, { keepUv: true })),
      timberMat,
    );
    pierTimberMesh.name = 'HarborPierTimberMerged';
    pierTimberMesh.castShadow = true;
    pierTimberMesh.receiveShadow = true;
    this.group.add(pierTimberMesh);

    const lampX = 2.15;
    const lampZ = 107.8;
    const ironParts: THREE.BufferGeometry[] = [];
    const postBase = new THREE.CylinderGeometry(0.055, 0.08, 2.7, 7);
    dummy.position.set(lampX, PIER_BOUNDS.deckY + 1.35, lampZ);
    dummy.updateMatrix();
    pushTransformedPart(ironParts, postBase, dummy.matrix);
    postBase.dispose();

    const capBase = new THREE.ConeGeometry(0.24, 0.18, 6);
    dummy.position.set(lampX, PIER_BOUNDS.deckY + 3.04, lampZ);
    dummy.updateMatrix();
    pushTransformedPart(ironParts, capBase, dummy.matrix);
    capBase.dispose();

    const lampPostMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(ironParts, { keepUv: false })),
      ironMat,
    );
    lampPostMesh.castShadow = true;
    this.group.add(lampPostMesh);

    const bulbGeo = this.trackGeo(new THREE.CylinderGeometry(0.14, 0.11, 0.3, 6));
    const bulb = new THREE.Mesh(bulbGeo, this.harborBulbMat);
    bulb.position.set(lampX, PIER_BOUNDS.deckY + 2.82, lampZ);
    this.group.add(bulb);

    const halo = new THREE.Sprite(this.haloSpriteMat);
    halo.position.set(lampX, PIER_BOUNDS.deckY + 2.82, lampZ);
    halo.scale.set(1.9, 1.9, 1);
    halo.renderOrder = 10;
    halo.frustumCulled = false;
    this.group.add(halo);
    this.haloSprites.push(halo);

    dummy.position.set(0.7, PIER_BOUNDS.deckY + 0.042, lampZ);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(3.4, 1, 3.8);
    dummy.updateMatrix();
    this.sidewalkPoolMatrices.push(dummy.matrix.clone());

    collisionWorld.addCircle(lampX, lampZ, 0.24);
    collisionWorld.addFadeableCylinder(
      [lampPostMesh, bulb],
      lampX,
      lampZ,
      0.55,
      PIER_BOUNDS.deckY,
      PIER_BOUNDS.deckY + 3.25,
    );
  }

  private buildCrossroadsAndSidewalks(textures: ProceduralTextureLibrary): void {
    const roadMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: textures.road.map,
        roughnessMap: textures.road.roughnessMap,
        roughness: 0.92,
        metalness: 0.0,
        envMapIntensity: 0.25,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );

    const plainAsphaltMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: textures.asphaltPlain.map,
        roughnessMap: textures.asphaltPlain.roughnessMap,
        roughness: 0.92,
        metalness: 0.0,
        envMapIntensity: 0.25,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );

    const roadW = STREET_BOUNDS.roadHalfWidth * 2;
    const roadY = STREET_BOUNDS.roadY;
    const dummy = new THREE.Object3D();

    // Merge central 4-way intersection square + 3 asphalt end aprons into 1 mesh
    const plainParts: THREE.BufferGeometry[] = [];
    const centerBase = new THREE.PlaneGeometry(roadW, roadW, 2, 2);
    centerBase.rotateX(-Math.PI / 2);
    dummy.position.set(0, roadY, 0);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    pushTransformedPart(plainParts, centerBase, dummy.matrix);
    centerBase.dispose();

    const apronBase = new THREE.CircleGeometry(4.1, 16);
    apronBase.rotateX(-Math.PI / 2);
    const apronCoords: Array<[number, number]> = [
      [0, STREET_BOUNDS.nsMinZ],
      [STREET_BOUNDS.ewMinX, 0],
      [STREET_BOUNDS.ewMaxX, 0],
    ];
    for (let i = 0; i < apronCoords.length; i += 1) {
      const [ax, az] = apronCoords[i];
      dummy.position.set(ax, roadY - 0.018, az);
      dummy.updateMatrix();
      pushTransformedPart(plainParts, apronBase, dummy.matrix);
    }
    apronBase.dispose();

    const plainAsphaltMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(plainParts, { keepUv: true })),
      plainAsphaltMat,
    );
    plainAsphaltMesh.name = 'CrossroadsPlainAsphaltMerged';
    plainAsphaltMesh.receiveShadow = true;
    plainAsphaltMesh.renderOrder = 2;
    this.group.add(plainAsphaltMesh);

    // Merge all 4 striped road arms (preserving per-arm scaled UVs) into 1 mesh
    const roadArmParts: THREE.BufferGeometry[] = [];
    const appendRoadArm = (
      cx: number,
      cz: number,
      length: number,
      rotY: number,
    ): void => {
      const geo = new THREE.PlaneGeometry(roadW, length, 1, Math.max(8, Math.round(length / 4)));
      const uv = geo.attributes.uv as THREE.BufferAttribute;
      const vScale = length / 64;
      for (let i = 0; i < uv.count; i += 1) {
        uv.setY(i, uv.getY(i) * vScale);
      }
      geo.rotateX(-Math.PI / 2);
      if (rotY !== 0) {
        geo.rotateY(rotY);
      }
      geo.translate(cx, roadY, cz);
      roadArmParts.push(geo);
    };

    const rHalf = STREET_BOUNDS.roadHalfWidth;
    const northLen = -rHalf - STREET_BOUNDS.nsMinZ;
    appendRoadArm(0, (-rHalf + STREET_BOUNDS.nsMinZ) * 0.5, northLen, 0);

    const southLen = STREET_BOUNDS.nsMaxZ - rHalf;
    appendRoadArm(0, (rHalf + STREET_BOUNDS.nsMaxZ) * 0.5, southLen, 0);

    const westLen = -rHalf - STREET_BOUNDS.ewMinX;
    appendRoadArm((-rHalf + STREET_BOUNDS.ewMinX) * 0.5, 0, westLen, Math.PI / 2);

    const eastLen = STREET_BOUNDS.ewMaxX - rHalf;
    appendRoadArm((rHalf + STREET_BOUNDS.ewMaxX) * 0.5, 0, eastLen, Math.PI / 2);

    const roadsMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(roadArmParts, { keepUv: true })),
      roadMat,
    );
    roadsMesh.name = 'CrossroadsStripedRoadsMerged';
    roadsMesh.receiveShadow = true;
    roadsMesh.renderOrder = 2;
    this.group.add(roadsMesh);

    // Faded zebra crosswalk stripes & stop bars on all 4 intersection approaches
    const stripeGeo = this.trackGeo(new THREE.PlaneGeometry(0.55, 2.05));
    stripeGeo.rotateX(-Math.PI / 2);
    const stripeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xddd4bf,
        roughness: 0.84,
        metalness: 0.0,
        envMapIntensity: 0.2,
        transparent: true,
        opacity: 0.84,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }),
    );

    const stripeCount = 24 + 4;
    const crosswalkMesh = new THREE.InstancedMesh(stripeGeo, stripeMat, stripeCount);
    crosswalkMesh.name = 'CrossroadsCrosswalks';
    crosswalkMesh.castShadow = false;
    crosswalkMesh.receiveShadow = true;
    crosswalkMesh.renderOrder = 3;

    let idx = 0;
    const stripeY = roadY + 0.025;
    const offsets = [-2.75, -1.65, -0.55, 0.55, 1.65, 2.75];

    for (const zPos of [-5.25, 5.25]) {
      for (let s = 0; s < offsets.length; s += 1) {
        dummy.position.set(offsets[s], stripeY, zPos);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        crosswalkMesh.setMatrixAt(idx++, dummy.matrix);
      }
    }
    for (const xPos of [-5.25, 5.25]) {
      for (let s = 0; s < offsets.length; s += 1) {
        dummy.position.set(xPos, stripeY, offsets[s]);
        dummy.rotation.set(0, Math.PI / 2, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        crosswalkMesh.setMatrixAt(idx++, dummy.matrix);
      }
    }
    const stopBars: Array<[number, number, number]> = [
      [-1.8, -7.05, Math.PI / 2],
      [1.8, 7.05, Math.PI / 2],
      [-7.05, 1.8, 0],
      [7.05, -1.8, 0],
    ];
    for (let b = 0; b < stopBars.length; b += 1) {
      const [bx, bz, rotY] = stopBars[b];
      dummy.position.set(bx, stripeY, bz);
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.set(0.62, 1, 1.55);
      dummy.updateMatrix();
      crosswalkMesh.setMatrixAt(idx++, dummy.matrix);
    }

    crosswalkMesh.instanceMatrix.needsUpdate = true;
    crosswalkMesh.computeBoundingBox();
    crosswalkMesh.computeBoundingSphere();
    this.instancedMeshes.push(crosswalkMesh);
    this.group.add(crosswalkMesh);

    // Merge all 8 raised concrete sidewalks along N-S and E-W avenues into 1 mesh
    const sidewalkMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: textures.sidewalk.map,
        roughnessMap: textures.sidewalk.roughnessMap,
        roughness: 0.92,
        metalness: 0.0,
        envMapIntensity: 0.22,
      }),
    );

    const swWidth = STREET_BOUNDS.sidewalkOuterX - STREET_BOUNDS.roadHalfWidth;
    const swHeight = 0.32;
    const swCenterY = STREET_BOUNDS.sidewalkY - swHeight * 0.5;
    const swOffset = STREET_BOUNDS.roadHalfWidth + swWidth * 0.5;
    const sidewalkParts: THREE.BufferGeometry[] = [];

    const appendSidewalkSlab = (cx: number, cz: number, sizeX: number, sizeZ: number): void => {
      const geo = new THREE.BoxGeometry(sizeX, swHeight, sizeZ);
      geo.translate(cx, swCenterY, cz);
      sidewalkParts.push(geo);
    };

    const swNorthLen = -STREET_BOUNDS.sidewalkOuterX - STREET_BOUNDS.sidewalkNsMinZ;
    const swNorthCenterZ =
      (-STREET_BOUNDS.sidewalkOuterX + STREET_BOUNDS.sidewalkNsMinZ) * 0.5;
    const swSouthAStart = STREET_BOUNDS.sidewalkOuterX;
    const swSouthAEnd = 56.8;
    const swSouthALen = swSouthAEnd - swSouthAStart;
    const swSouthACenterZ = (swSouthAStart + swSouthAEnd) * 0.5;
    const swSouthBStart = 64.2;
    const swSouthBEnd = STREET_BOUNDS.sidewalkNsMaxZ;
    const swSouthBLen = swSouthBEnd - swSouthBStart;
    const swSouthBCenterZ = (swSouthBStart + swSouthBEnd) * 0.5;

    for (const side of [-1, 1] as const) {
      appendSidewalkSlab(side * swOffset, swNorthCenterZ, swWidth, swNorthLen);
      appendSidewalkSlab(side * swOffset, swSouthACenterZ, swWidth, swSouthALen);
      appendSidewalkSlab(side * swOffset, swSouthBCenterZ, swWidth, swSouthBLen);
    }

    const swWestLen = -STREET_BOUNDS.roadHalfWidth - STREET_BOUNDS.sidewalkEwMinX;
    const swWestCenterX =
      (-STREET_BOUNDS.roadHalfWidth + STREET_BOUNDS.sidewalkEwMinX) * 0.5;
    const swEastLen = STREET_BOUNDS.sidewalkEwMaxX - STREET_BOUNDS.roadHalfWidth;
    const swEastCenterX =
      (STREET_BOUNDS.roadHalfWidth + STREET_BOUNDS.sidewalkEwMaxX) * 0.5;

    for (const side of [-1, 1] as const) {
      appendSidewalkSlab(swWestCenterX, side * swOffset, swWestLen, swWidth);
      appendSidewalkSlab(swEastCenterX, side * swOffset, swEastLen, swWidth);
    }

    const sidewalksMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(sidewalkParts, { keepUv: true })),
      sidewalkMat,
    );
    sidewalksMesh.name = 'CrossroadsSidewalksMerged';
    sidewalksMesh.castShadow = false;
    sidewalksMesh.receiveShadow = true;
    this.group.add(sidewalksMesh);

    this.wetSurfaces.push(
      {
        material: roadMat,
        dryRoughness: 0.92,
        wetRoughness: 0.42,
        dryMetalness: 0.0,
        wetMetalness: 0.04,
        dryEnvMapIntensity: 0.25,
        wetEnvMapIntensity: 0.6,
        dryColorHex: 0xffffff,
        wetColorHex: 0x9aa4b0,
      },
      {
        material: plainAsphaltMat,
        dryRoughness: 0.92,
        wetRoughness: 0.42,
        dryMetalness: 0.0,
        wetMetalness: 0.04,
        dryEnvMapIntensity: 0.25,
        wetEnvMapIntensity: 0.6,
        dryColorHex: 0xffffff,
        wetColorHex: 0x9aa4b0,
      },
      {
        material: stripeMat,
        dryRoughness: 0.84,
        wetRoughness: 0.38,
        dryMetalness: 0.0,
        wetMetalness: 0.03,
        dryEnvMapIntensity: 0.2,
        wetEnvMapIntensity: 0.48,
        dryColorHex: 0xddd4bf,
        wetColorHex: 0xb0a999,
      },
      {
        material: sidewalkMat,
        dryRoughness: 0.92,
        wetRoughness: 0.43,
        dryMetalness: 0.0,
        wetMetalness: 0.03,
        dryEnvMapIntensity: 0.22,
        wetEnvMapIntensity: 0.52,
        dryColorHex: 0xffffff,
        wetColorHex: 0xa8afb6,
      },
    );
  }

  private buildTrafficLights(collisionWorld: CollisionWorld): void {
    const steelMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x262b30,
        roughness: 0.56,
        metalness: 0.48,
      }),
    );

    const housingMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x16181c,
        roughness: 0.68,
        metalness: 0.28,
      }),
    );

    const darkLensMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1f1d1d,
        roughness: 0.35,
        metalness: 0.1,
      }),
    );

    const poleParts: THREE.BufferGeometry[] = [];
    const basePart = new THREE.CylinderGeometry(0.16, 0.22, 0.42, 8);
    basePart.translate(0, 0.21, 0);
    poleParts.push(basePart);
    const polePart = new THREE.CylinderGeometry(0.068, 0.095, 4.55, 8);
    polePart.translate(0, 2.275, 0);
    poleParts.push(polePart);
    const armPart = new THREE.BoxGeometry(1.55, 0.085, 0.085);
    armPart.translate(0.72, 4.46, 0);
    poleParts.push(armPart);
    const steelPoleGeo = this.trackGeo(mergeAndDisposeParts(poleParts, { keepUv: false }));

    const headGeo = this.trackGeo(new THREE.BoxGeometry(0.34, 1.02, 0.3));

    const lensBase = new THREE.CylinderGeometry(0.095, 0.095, 0.06, 10);
    lensBase.rotateX(Math.PI / 2);
    const dummy = new THREE.Object3D();
    const darkLensParts: THREE.BufferGeometry[] = [];
    const amberLensParts: THREE.BufferGeometry[] = [];
    for (const faceDir of [-1, 1] as const) {
      const zOff = faceDir * 0.155;
      dummy.position.set(1.25, 4.48, zOff);
      dummy.updateMatrix();
      pushTransformedPart(darkLensParts, lensBase, dummy.matrix);

      dummy.position.set(1.25, 3.88, zOff);
      dummy.updateMatrix();
      pushTransformedPart(darkLensParts, lensBase, dummy.matrix);

      dummy.position.set(1.25, 4.18, zOff);
      dummy.updateMatrix();
      pushTransformedPart(amberLensParts, lensBase, dummy.matrix);
    }
    lensBase.dispose();

    const darkLensesGeo = this.trackGeo(mergeAndDisposeParts(darkLensParts, { keepUv: false }));
    const amberLensesGeo = this.trackGeo(mergeAndDisposeParts(amberLensParts, { keepUv: false }));

    const corners: Array<{ x: number; z: number; yaw: number }> = [
      { x: -4.85, z: -4.85, yaw: -Math.PI * 0.25 },
      { x: 4.85, z: -4.85, yaw: -Math.PI * 0.75 },
      { x: -4.85, z: 4.85, yaw: Math.PI * 0.25 },
      { x: 4.85, z: 4.85, yaw: Math.PI * 0.75 },
    ];

    const baseY = STREET_BOUNDS.sidewalkY;

    for (let i = 0; i < corners.length; i += 1) {
      const c = corners[i];
      const signal = new THREE.Group();
      signal.name = `CrossroadsTrafficLight_${i + 1}`;
      signal.position.set(c.x, baseY, c.z);
      signal.rotation.y = c.yaw;

      const poleMesh = new THREE.Mesh(steelPoleGeo, steelMat);
      poleMesh.castShadow = true;
      signal.add(poleMesh);

      const head = new THREE.Mesh(headGeo, housingMat);
      head.position.set(1.25, 4.18, 0);
      head.castShadow = true;
      signal.add(head);

      const darkLenses = new THREE.Mesh(darkLensesGeo, darkLensMat);
      signal.add(darkLenses);

      const amberLenses = new THREE.Mesh(amberLensesGeo, this.amberSignalBulbMat);
      signal.add(amberLenses);

      const halo = new THREE.Sprite(this.amberSignalHaloMat);
      halo.position.set(1.25, 4.18, 0);
      halo.scale.set(1.85, 1.85, 1);
      halo.renderOrder = 11;
      halo.frustumCulled = false;
      signal.add(halo);
      this.amberHalos.push(halo);

      this.group.add(signal);
      collisionWorld.addCircle(c.x, c.z, 0.24);
      collisionWorld.addFadeableCylinder(
        [poleMesh, head, darkLenses, amberLenses],
        c.x,
        c.z,
        0.55,
        baseY,
        baseY + 4.7,
      );
    }
  }

  private buildStreetlamps(collisionWorld: CollisionWorld): void {
    const ironMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x25282e,
        roughness: 0.58,
        metalness: 0.52,
      }),
    );

    const ironParts: THREE.BufferGeometry[] = [];
    const basePlinth = new THREE.CylinderGeometry(0.15, 0.22, 0.44, 8);
    basePlinth.translate(0, 0.22, 0);
    ironParts.push(basePlinth);

    const baseCollar = new THREE.CylinderGeometry(0.115, 0.145, 0.16, 8);
    baseCollar.translate(0, 0.52, 0);
    ironParts.push(baseCollar);

    const polePart = new THREE.CylinderGeometry(0.052, 0.088, 3.68, 8);
    polePart.translate(0, 2.38, 0);
    ironParts.push(polePart);

    const midRing = new THREE.TorusGeometry(0.082, 0.018, 6, 10);
    midRing.rotateX(Math.PI / 2);
    midRing.translate(0, 3.45, 0);
    ironParts.push(midRing);

    const finial = new THREE.SphereGeometry(0.072, 8, 6);
    finial.translate(0, 4.24, 0);
    ironParts.push(finial);

    const armPart = new THREE.BoxGeometry(1.06, 0.068, 0.068);
    armPart.rotateZ(0.14);
    armPart.translate(0.49, 4.06, 0);
    ironParts.push(armPart);

    const bracePart = new THREE.BoxGeometry(0.66, 0.044, 0.044);
    bracePart.rotateZ(0.68);
    bracePart.translate(0.24, 3.74, 0);
    ironParts.push(bracePart);

    const hoodCap = new THREE.ConeGeometry(0.3, 0.2, 8);
    hoodCap.translate(0.95, 4.13, 0);
    ironParts.push(hoodCap);

    const hoodRim = new THREE.CylinderGeometry(0.3, 0.28, 0.04, 8);
    hoodRim.translate(0.95, 4.03, 0);
    ironParts.push(hoodRim);

    const lampPostGeo = this.trackGeo(mergeAndDisposeParts(ironParts, { keepUv: false }));
    const bulbGeo = this.trackGeo(new THREE.SphereGeometry(0.14, 8, 6));

    const lampPlacements: Array<{ x: number; z: number; rotY: number }> = [
      // South Avenue
      { x: -4.25, z: 66, rotY: 0 },
      { x: 4.25, z: 56, rotY: Math.PI },
      { x: -4.25, z: 42, rotY: 0 },
      { x: 4.25, z: 44, rotY: Math.PI },
      { x: -4.25, z: 22, rotY: 0 },
      { x: 4.25, z: 16, rotY: Math.PI },
      // North Avenue
      { x: -4.25, z: -24, rotY: 0 },
      { x: 4.25, z: -24, rotY: Math.PI },
      { x: -4.25, z: -42, rotY: 0 },
      { x: 4.25, z: -48, rotY: Math.PI },
      // West Avenue
      { x: -16, z: -4.25, rotY: -Math.PI / 2 },
      { x: -28, z: 4.25, rotY: Math.PI / 2 },
      { x: -42, z: -4.25, rotY: -Math.PI / 2 },
      // East Avenue
      { x: 16, z: 4.25, rotY: Math.PI / 2 },
      { x: 30, z: -4.25, rotY: -Math.PI / 2 },
      { x: 44, z: 4.25, rotY: Math.PI / 2 },
    ];

    const poolDummy = new THREE.Object3D();

    for (let i = 0; i < lampPlacements.length; i += 1) {
      const { x, z, rotY } = lampPlacements[i];
      const baseY = STREET_BOUNDS.sidewalkY;

      const lamp = new THREE.Group();
      lamp.position.set(x, baseY, z);
      lamp.rotation.y = rotY;

      const postMesh = new THREE.Mesh(lampPostGeo, ironMat);
      postMesh.castShadow = true;
      postMesh.receiveShadow = true;
      lamp.add(postMesh);

      const tipX = 0.95;
      const tipY = 3.96;

      const bulb = new THREE.Mesh(bulbGeo, this.streetBulbMat);
      bulb.position.set(tipX, tipY, 0);
      lamp.add(bulb);

      const halo = new THREE.Sprite(this.haloSpriteMat);
      halo.position.set(tipX, tipY, 0);
      halo.scale.set(2.35, 2.35, 1);
      halo.renderOrder = 10;
      halo.frustumCulled = false;
      lamp.add(halo);
      this.haloSprites.push(halo);

      this.group.add(lamp);
      collisionWorld.addCircle(x, z, 0.24);

      const cosR = Math.cos(rotY);
      const sinR = Math.sin(rotY);
      const armWorldX = x + cosR * 2.2;
      const armWorldZ = z - sinR * 2.2;
      const swWorldX = x - cosR * 0.4;
      const swWorldZ = z + sinR * 0.4;

      collisionWorld.addFadeableCylinder(
        [postMesh, bulb],
        x + cosR * 0.25,
        z - sinR * 0.25,
        0.65,
        baseY,
        baseY + 4.35,
      );

      poolDummy.position.set(armWorldX, STREET_BOUNDS.roadY + 0.045, armWorldZ);
      poolDummy.rotation.set(0, 0, 0);
      poolDummy.scale.set(3.4, 1, 4.4);
      poolDummy.updateMatrix();
      this.roadPoolMatrices.push(poolDummy.matrix.clone());

      poolDummy.position.set(swWorldX, STREET_BOUNDS.sidewalkY + 0.042, swWorldZ);
      poolDummy.scale.set(2.2, 1, 2.8);
      poolDummy.updateMatrix();
      this.sidewalkPoolMatrices.push(poolDummy.matrix.clone());
    }
  }

  private buildBusInterchangeShelter(
    collisionWorld: CollisionWorld,
    textures: ProceduralTextureLibrary,
  ): void {
    const cx = -9.2;
    const cz = 16.5;
    const baseY = STREET_BOUNDS.sidewalkY;

    const shelter = new THREE.Group();
    shelter.name = 'TownBusInterchangeShelter';
    shelter.position.set(cx, baseY, cz);

    const concreteMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: textures.sidewalk.map,
        roughnessMap: textures.sidewalk.roughnessMap,
        roughness: 0.94,
        envMapIntensity: 0.03,
      }),
    );

    const frameMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2c363c,
        roughness: 0.72,
        metalness: 0.35,
        envMapIntensity: 0.03,
      }),
    );

    const tealCanopyMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x356968,
        roughness: 0.78,
        metalness: 0.12,
        envMapIntensity: 0.03,
      }),
    );

    const creamWallMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd6cab6,
        map: textures.plasterWeathered.map,
        roughnessMap: textures.plasterWeathered.roughnessMap,
        roughness: 0.95,
        envMapIntensity: 0.03,
      }),
    );

    const timberMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x6b4e38,
        map: textures.pierTimber.map,
        roughnessMap: textures.pierTimber.roughnessMap,
        roughness: 0.96,
        envMapIntensity: 0.03,
      }),
    );

    const rustTrimMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x874d3b,
        roughness: 0.85,
        envMapIntensity: 0.03,
      }),
    );

    // Concrete interchange apron connecting cleanly to West sidewalk (x = -6.2)
    const baySlabGeo = this.trackGeo(new THREE.BoxGeometry(5.6, 0.32, 8.6));
    const baySlab = new THREE.Mesh(baySlabGeo, concreteMat);
    baySlab.position.set(0.2, -0.16, 0);
    baySlab.receiveShadow = true;
    shelter.add(baySlab);
    collisionWorld.addWalkableSurface(cx - 2.6, cx + 3.0, cz - 4.3, cz + 4.3, baseY, 0.75);

    const dummy = new THREE.Object3D();
    const frameParts: THREE.BufferGeometry[] = [];
    const postBase = new THREE.CylinderGeometry(0.055, 0.055, 2.4, 6);
    for (const px of [-1.05, 0.85]) {
      for (const pz of [-3.3, 0, 3.3]) {
        dummy.position.set(px, 1.2, pz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        pushTransformedPart(frameParts, postBase, dummy.matrix);
      }
    }
    postBase.dispose();

    const legBase = new THREE.BoxGeometry(0.42, 0.45, 0.1);
    const seatParts: THREE.BufferGeometry[] = [];
    const seatBase = new THREE.BoxGeometry(0.52, 0.08, 2.4);
    for (const bz of [-1.65, 1.65]) {
      dummy.position.set(-0.62, 0.48, bz);
      dummy.updateMatrix();
      pushTransformedPart(seatParts, seatBase, dummy.matrix);

      for (const lz of [bz - 0.9, bz + 0.9]) {
        dummy.position.set(-0.62, 0.225, lz);
        dummy.updateMatrix();
        pushTransformedPart(frameParts, legBase, dummy.matrix);
      }

      this.seatAnchors.push({
        id: bz < 0 ? 'bus_bench_north' : 'bus_bench_south',
        label: 'Bus Stop Bench',
        x: cx - 0.56,
        y: baseY + 0.52,
        z: cz + bz,
        yaw: Math.PI / 2,
        standBackward: false,
      });
    }
    seatBase.dispose();
    legBase.dispose();

    const signPoleBase = new THREE.CylinderGeometry(0.04, 0.045, 2.75, 6);
    dummy.position.set(2.35, 1.38, 3.85);
    dummy.updateMatrix();
    pushTransformedPart(frameParts, signPoleBase, dummy.matrix);
    signPoleBase.dispose();

    const frameMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(frameParts, { keepUv: false })),
      frameMat,
    );
    frameMesh.castShadow = true;
    frameMesh.receiveShadow = true;
    shelter.add(frameMesh);

    const seatsMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(seatParts, { keepUv: true })),
      timberMat,
    );
    seatsMesh.castShadow = true;
    seatsMesh.receiveShadow = true;
    shelter.add(seatsMesh);

    const backWallGeo = this.trackGeo(new THREE.BoxGeometry(0.16, 2.05, 6.8));
    const backWall = new THREE.Mesh(backWallGeo, creamWallMat);
    backWall.position.set(-1.12, 1.02, 0);
    backWall.castShadow = true;
    backWall.receiveShadow = true;
    shelter.add(backWall);

    const placardGeo = this.trackGeo(new THREE.BoxGeometry(0.06, 0.82, 2.1));
    const placard = new THREE.Mesh(placardGeo, rustTrimMat);
    placard.position.set(-1.02, 1.42, -0.6);
    shelter.add(placard);

    const canopyParts: THREE.BufferGeometry[] = [];
    const roofBase = new THREE.BoxGeometry(2.65, 0.12, 7.6);
    dummy.position.set(-0.08, 2.48, 0);
    dummy.rotation.set(0, 0, 0.09);
    dummy.updateMatrix();
    pushTransformedPart(canopyParts, roofBase, dummy.matrix);
    roofBase.dispose();

    const signDiscBase = new THREE.CylinderGeometry(0.32, 0.32, 0.05, 12);
    signDiscBase.rotateZ(Math.PI / 2);
    dummy.position.set(2.35, 2.65, 3.85);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    pushTransformedPart(canopyParts, signDiscBase, dummy.matrix);
    signDiscBase.dispose();

    const canopyMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(canopyParts, { keepUv: false })),
      tealCanopyMat,
    );
    canopyMesh.castShadow = true;
    canopyMesh.receiveShadow = true;
    shelter.add(canopyMesh);

    this.group.add(shelter);

    collisionWorld.addBox(cx - 0.72, cz, 1.05, 7.0, 0);
    collisionWorld.addCircle(cx + 2.35, cz + 3.85, 0.24);
    collisionWorld.addFadeableBox(
      [frameMesh, seatsMesh, backWall, placard, canopyMesh],
      cx - 1.4,
      baseY,
      cz - 4.0,
      cx + 2.6,
      baseY + 2.9,
      cz + 4.2,
    );

    this.roofShelters.push({
      id: 'bus_interchange_shelter',
      minX: -10.65,
      maxX: -7.9,
      minZ: 12.65,
      maxZ: 20.35,
      minY: 2.0,
      roofY: 4.68,
    });

    this.wetSurfaces.push(
      {
        material: concreteMat,
        dryRoughness: 0.94,
        wetRoughness: 0.56,
        dryMetalness: 0.0,
        wetMetalness: 0.0,
        dryEnvMapIntensity: 0.03,
        wetEnvMapIntensity: 0.03,
        dryColorHex: 0xffffff,
        wetColorHex: 0xabb2b8,
      },
      {
        material: tealCanopyMat,
        dryRoughness: 0.78,
        wetRoughness: 0.42,
        dryMetalness: 0.12,
        wetMetalness: 0.15,
        dryEnvMapIntensity: 0.03,
        wetEnvMapIntensity: 0.08,
        dryColorHex: 0x356968,
        wetColorHex: 0x264e4d,
      },
    );
  }

  private buildVoidDeckPlaza(
    collisionWorld: CollisionWorld,
    textures: ProceduralTextureLibrary,
  ): void {
    // Tengah-inspired open-ground Void-Deck covered pillar plaza + 2nd-Floor Rooftop Garden Overlook
    const minX = 12;
    const maxX = 30;
    const minZ = 12;
    const maxZ = 30;
    const cx = 21;
    const cz = 21;
    const floorY = 2.24;
    const ceilingY = 6.0;
    const rooftopY = 6.42;
    const pillarH = ceilingY - floorY;

    const voidDeck = new THREE.Group();
    voidDeck.name = 'TengahVoidDeckPlaza';

    const concreteDeckMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: textures.sidewalk.map,
        roughnessMap: textures.sidewalk.roughnessMap,
        roughness: 0.95,
        envMapIntensity: 0.03,
      }),
    );

    const rooftopDeckMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf4efe6,
        map: textures.sidewalk.map,
        roughnessMap: textures.sidewalk.roughnessMap,
        roughness: 0.94,
        envMapIntensity: 0.03,
      }),
    );

    const timberDeckMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x9b7956,
        map: textures.pierTimber.map,
        roughnessMap: textures.pierTimber.roughnessMap,
        roughness: 0.88,
        envMapIntensity: 0.06,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      }),
    );

    const pillarMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe2dbce,
        map: textures.plasterWeathered.map,
        roughnessMap: textures.plasterWeathered.roughnessMap,
        roughness: 0.95,
        envMapIntensity: 0.03,
      }),
    );

    const planterWallMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd9cfc0,
        map: textures.plasterStucco.map,
        roughnessMap: textures.plasterStucco.roughnessMap,
        roughness: 0.92,
        envMapIntensity: 0.03,
      }),
    );

    const soilMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b2a1e,
        roughness: 0.96,
        envMapIntensity: 0.02,
      }),
    );

    const foliageMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x38703f,
        roughness: 0.82,
        envMapIntensity: 0.04,
      }),
    );

    const coralBandMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc26c53,
        roughness: 0.78,
        envMapIntensity: 0.03,
      }),
    );

    const tealAccentMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2f6b69,
        roughness: 0.76,
        envMapIntensity: 0.06,
      }),
    );

    const railMetalMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc6ced6,
        roughness: 0.28,
        metalness: 0.78,
        envMapIntensity: 0.65,
      }),
    );

    const dummy = new THREE.Object3D();

    // 1. Ground-floor Void-Deck concrete plaza slab + west/north walkway aprons + stair pad
    const slabParts: THREE.BufferGeometry[] = [];
    const mainSlab = new THREE.BoxGeometry(18.2, 0.34, 18.2);
    mainSlab.translate(cx, floorY - 0.17, cz);
    slabParts.push(mainSlab);
    const westApron = new THREE.BoxGeometry(6.2, 0.32, 10.0);
    westApron.translate(9.1, floorY - 0.17, 19.0);
    slabParts.push(westApron);
    const northApron = new THREE.BoxGeometry(10.0, 0.32, 6.2);
    northApron.translate(19.0, floorY - 0.17, 9.1);
    slabParts.push(northApron);
    const stairBasePad = new THREE.BoxGeometry(2.45, 0.36, 6.2);
    stairBasePad.translate(10.95, floorY - 0.18, 27.0);
    slabParts.push(stairBasePad);

    const slabsMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(slabParts, { keepUv: true })),
      concreteDeckMat,
    );
    slabsMesh.receiveShadow = true;
    voidDeck.add(slabsMesh);

    collisionWorld.addWalkableSurface(6.0, 30.2, 6.0, 30.2, floorY, 0.75);

    // 2. 8 Ground-Floor Structural Void-Deck Pillars + Under-Stair Support Wall (height-bounded!)
    const pillarParts: THREE.BufferGeometry[] = [];
    const tealMacroParts: THREE.BufferGeometry[] = [];
    const pillarBase = new THREE.BoxGeometry(0.72, pillarH, 0.72);
    const baseCollarBase = new THREE.BoxGeometry(0.84, 0.32, 0.84);
    const pillarCoords: Array<[number, number]> = [
      [12.6, 12.6],
      [21.0, 12.6],
      [29.4, 12.6],
      [12.6, 21.0],
      [29.4, 21.0],
      [12.6, 29.4],
      [21.0, 29.4],
      [29.4, 29.4],
    ];

    for (let i = 0; i < pillarCoords.length; i += 1) {
      const [px, pz] = pillarCoords[i];
      dummy.position.set(px, floorY + pillarH * 0.5, pz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      pushTransformedPart(pillarParts, pillarBase, dummy.matrix);

      dummy.position.set(px, floorY + 0.16, pz);
      dummy.updateMatrix();
      pushTransformedPart(tealMacroParts, baseCollarBase, dummy.matrix);

      collisionWorld.addBox3(
        px - 0.44,
        floorY,
        pz - 0.44,
        px + 0.44,
        ceilingY,
        pz + 0.44,
        true,
        true,
      );
    }
    pillarBase.dispose();
    baseCollarBase.dispose();

    // Under-stair solid support pier & mid-support post (stops cleanly below ramp surface)
    const underStairPier = new THREE.BoxGeometry(1.94, 2.38, 7.0);
    underStairPier.translate(10.82, floorY + 1.19, 26.28);
    pillarParts.push(underStairPier);
    collisionWorld.addBox3(9.82, floorY, 22.75, 11.82, 4.6, 29.8, true, true);

    const midStairPost = new THREE.BoxGeometry(1.88, 1.48, 0.55);
    midStairPost.translate(10.82, floorY + 0.74, 20.5);
    pillarParts.push(midStairPost);
    collisionWorld.addBox3(9.86, floorY, 20.2, 11.78, 3.65, 20.8, true, true);

    const pillarsMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(pillarParts, { keepUv: true })),
      pillarMat,
    );
    pillarsMesh.castShadow = true;
    pillarsMesh.receiveShadow = true;
    voidDeck.add(pillarsMesh);

    // 3. Walkable 2nd-Floor Rooftop Slab + Accessible West Exterior Staircase Ramp
    const stairStartZ = 16.0;
    const stairEndZ = 27.2;
    const stairSpan = stairEndZ - stairStartZ;
    const stairRise = rooftopY - floorY;
    const stairPitch = Math.atan2(stairRise, stairSpan);
    const stairHyp = Math.hypot(stairSpan, stairRise);

    const rooftopParts: THREE.BufferGeometry[] = [];
    const mainRoofSlab = new THREE.BoxGeometry(18.6, 0.42, 18.6);
    mainRoofSlab.translate(cx, ceilingY + 0.21, cz);
    rooftopParts.push(mainRoofSlab);

    const topLandingSlab = new THREE.BoxGeometry(2.35, 0.42, 2.68);
    topLandingSlab.translate(10.975, rooftopY - 0.21, 28.54);
    rooftopParts.push(topLandingSlab);

    // Inclined stair stringer spine underneath treads
    const stairStringer = new THREE.BoxGeometry(1.98, 0.28, stairHyp);
    dummy.position.set(10.82, (floorY + rooftopY) * 0.5 - 0.16, (stairStartZ + stairEndZ) * 0.5);
    dummy.rotation.set(-stairPitch, 0, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    pushTransformedPart(rooftopParts, stairStringer, dummy.matrix);
    stairStringer.dispose();

    // 22 Crisp Concrete Stair Treads
    const stepCount = 22;
    const stepRun = stairSpan / stepCount;
    const treadGeo = new THREE.BoxGeometry(1.96, 0.2, stepRun + 0.05);
    dummy.rotation.set(0, 0, 0);
    for (let s = 0; s < stepCount; s += 1) {
      const t = (s + 0.5) / stepCount;
      dummy.position.set(10.82, floorY + t * stairRise - 0.06, stairStartZ + t * stairSpan);
      dummy.updateMatrix();
      pushTransformedPart(rooftopParts, treadGeo, dummy.matrix);
    }
    treadGeo.dispose();

    // Solid rain-proof overhead roof slab for the 2nd-floor Rooftop Pavilion / Bench Shelter
    const pavilionCanopySlab = new THREE.BoxGeometry(5.8, 0.16, 7.2);
    pavilionCanopySlab.translate(26.3, rooftopY + 2.94, 20.8);
    rooftopParts.push(pavilionCanopySlab);

    const rooftopMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(rooftopParts, { keepUv: true })),
      rooftopDeckMat,
    );
    rooftopMesh.castShadow = true;
    rooftopMesh.receiveShadow = true;
    voidDeck.add(rooftopMesh);

    const voidDeckCeilingMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe6dfd0,
        roughness: 0.96,
        metalness: 0.0,
        envMapIntensity: 0.0,
        side: THREE.FrontSide,
      }),
    );
    const groundCeilingGeo = this.trackGeo(new THREE.PlaneGeometry(18.5, 18.5));
    groundCeilingGeo.rotateX(Math.PI / 2);
    const groundCeilingMesh = new THREE.Mesh(groundCeilingGeo, voidDeckCeilingMat);
    groundCeilingMesh.name = 'VoidDeckGroundCeiling';
    groundCeilingMesh.position.set(cx, ceilingY - 0.012, cz);
    groundCeilingMesh.castShadow = false;
    groundCeilingMesh.receiveShadow = false;

    const pavilionCeilingGeo = this.trackGeo(new THREE.PlaneGeometry(5.76, 7.16));
    pavilionCeilingGeo.rotateX(Math.PI / 2);
    const pavilionCeilingMesh = new THREE.Mesh(pavilionCeilingGeo, voidDeckCeilingMat);
    pavilionCeilingMesh.name = 'VoidDeckPavilionCeiling';
    pavilionCeilingMesh.position.set(26.3, rooftopY + 2.856, 20.8);
    pavilionCeilingMesh.castShadow = false;
    pavilionCeilingMesh.receiveShadow = false;
    voidDeck.add(groundCeilingMesh, pavilionCeilingMesh);

    // Register stair ramp, top landing, and 2nd-floor rooftop terrace in getSupportHeight()
    collisionWorld.addWalkableSurface(
      9.75,
      11.95,
      stairStartZ - 0.3,
      stairEndZ + 0.15,
      (_x, z) => {
        const t = THREE.MathUtils.clamp((z - stairStartZ) / stairSpan, 0, 1);
        return floorY + t * stairRise;
      },
      0.85,
    );
    collisionWorld.addWalkableSurface(9.75, 12.15, 27.1, 29.95, rooftopY, 0.85);
    collisionWorld.addWalkableSurface(11.75, 30.25, 11.75, 30.25, rooftopY, 0.85);

    // Camera box strictly encloses the 2nd-floor structural slab (y = 5.96..6.40)
    // so 1st-floor camera tucks cleanly under ceiling and 2nd-floor rooftop camera is completely unobstructed!
    collisionWorld.addCameraBox(
      minX - 0.35,
      ceilingY - 0.04,
      minZ - 0.35,
      maxX + 0.35,
      rooftopY - 0.02,
      maxZ + 0.35,
    );

    // Coral fascia band + pavilion canopy eaves fascia + timber deck inlays + pavilion ceiling rafters
    const coralParts: THREE.BufferGeometry[] = [];
    const fasciaBandGeo = new THREE.BoxGeometry(18.8, 0.36, 18.8);
    fasciaBandGeo.translate(cx, ceilingY + 0.18, cz);
    coralParts.push(fasciaBandGeo);

    const canopyFasciaNS = new THREE.BoxGeometry(5.94, 0.22, 0.08);
    for (const fz of [17.2, 24.4]) {
      const strip = canopyFasciaNS.clone();
      strip.translate(26.3, rooftopY + 2.94, fz);
      coralParts.push(strip);
    }
    canopyFasciaNS.dispose();

    const canopyFasciaWE = new THREE.BoxGeometry(0.08, 0.22, 7.34);
    for (const fx of [23.4, 29.2]) {
      const strip = canopyFasciaWE.clone();
      strip.translate(fx, rooftopY + 2.94, 20.8);
      coralParts.push(strip);
    }
    canopyFasciaWE.dispose();

    const fasciaBand = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(coralParts, { keepUv: false })),
      coralBandMat,
    );
    voidDeck.add(fasciaBand);

    const timberParts: THREE.BufferGeometry[] = [];
    const viewDeck = new THREE.BoxGeometry(6.0, 0.03, 10.6);
    viewDeck.translate(15.6, rooftopY + 0.008, 20.5);
    timberParts.push(viewDeck);

    const pavilionDeck = new THREE.BoxGeometry(5.2, 0.03, 6.6);
    pavilionDeck.translate(26.3, rooftopY + 0.008, 20.8);
    timberParts.push(pavilionDeck);

    // Overhead pergola timber rafters cleanly beneath the solid pavilion roof (x = 23.7..28.9, z = 17.9..23.8)
    const rafterBase = new THREE.BoxGeometry(5.2, 0.12, 0.16);
    dummy.rotation.set(0, 0, 0);
    for (let r = 0; r < 6; r += 1) {
      const rz = 17.9 + r * 1.18;
      dummy.position.set(26.3, rooftopY + 2.8, rz);
      dummy.updateMatrix();
      pushTransformedPart(timberParts, rafterBase, dummy.matrix);
    }
    rafterBase.dispose();

    const rooftopTimberMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(timberParts, { keepUv: true })),
      timberDeckMat,
    );
    rooftopTimberMesh.castShadow = true;
    rooftopTimberMesh.receiveShadow = true;
    voidDeck.add(rooftopTimberMesh);

    // 4. Perimeter Safety Railings, Stair Handrails & Shade Pergola Steel Frame
    const railMetalParts: THREE.BufferGeometry[] = [];
    const postGeo = new THREE.BoxGeometry(0.08, 1.08, 0.08);
    const addFenceRun = (
      x0: number,
      z0: number,
      x1: number,
      z1: number,
      yBase: number,
    ): void => {
      const dx = x1 - x0;
      const dz = z1 - z0;
      const len = Math.hypot(dx, dz);
      if (len < 0.1) return;
      const yaw = Math.atan2(dx, dz);
      const count = Math.max(2, Math.round(len / 2.2) + 1);
      for (let i = 0; i < count; i += 1) {
        const t = i / (count - 1);
        dummy.position.set(x0 + dx * t, yBase + 0.54, z0 + dz * t);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        pushTransformedPart(tealMacroParts, postGeo, dummy.matrix);
      }

      const midRail = new THREE.BoxGeometry(0.05, 0.05, len);
      dummy.position.set((x0 + x1) * 0.5, yBase + 0.54, (z0 + z1) * 0.5);
      dummy.rotation.set(0, yaw, 0);
      dummy.updateMatrix();
      pushTransformedPart(tealMacroParts, midRail, dummy.matrix);
      midRail.dispose();

      const topRail = new THREE.BoxGeometry(0.07, 0.06, len + 0.06);
      dummy.position.set((x0 + x1) * 0.5, yBase + 1.08, (z0 + z1) * 0.5);
      dummy.updateMatrix();
      pushTransformedPart(railMetalParts, topRail, dummy.matrix);
      topRail.dispose();
    };

    // Rooftop perimeter railings (leaving West entry open at z = 27.0..29.85!)
    addFenceRun(11.95, 11.95, 30.05, 11.95, rooftopY); // North edge
    addFenceRun(30.05, 11.95, 30.05, 30.05, rooftopY); // East edge
    addFenceRun(9.88, 29.85, 30.05, 29.85, rooftopY); // South edge (rooftop + landing)
    addFenceRun(11.95, 11.95, 11.95, 27.0, rooftopY); // West rooftop edge

    // Inclined stair handrails (west & east sides of stair ramp)
    for (const railX of [9.88, 11.76]) {
      for (let p = 0; p < 6; p += 1) {
        const t = p / 5;
        dummy.position.set(railX, floorY + t * stairRise + 0.5, stairStartZ + t * stairSpan);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        pushTransformedPart(tealMacroParts, postGeo, dummy.matrix);
      }

      const slopedMid = new THREE.BoxGeometry(0.05, 0.05, stairHyp);
      dummy.position.set(railX, (floorY + rooftopY) * 0.5 + 0.5, (stairStartZ + stairEndZ) * 0.5);
      dummy.rotation.set(-stairPitch, 0, 0);
      dummy.updateMatrix();
      pushTransformedPart(tealMacroParts, slopedMid, dummy.matrix);
      slopedMid.dispose();

      const slopedTop = new THREE.BoxGeometry(0.065, 0.055, stairHyp + 0.14);
      dummy.position.set(railX, (floorY + rooftopY) * 0.5 + 1.0, (stairStartZ + stairEndZ) * 0.5);
      dummy.updateMatrix();
      pushTransformedPart(railMetalParts, slopedTop, dummy.matrix);
      slopedTop.dispose();
    }
    // Outer west landing guard connecting stair top to south rail
    addFenceRun(9.88, 27.2, 9.88, 29.85, rooftopY);
    postGeo.dispose();

    // Rooftop height-bounded perimeter railing colliders (zero occlusion on 1st floor)
    collisionWorld.addBox3(11.85, rooftopY, 11.82, 30.15, rooftopY + 1.45, 12.12, false, true);
    collisionWorld.addBox3(29.88, rooftopY, 11.85, 30.18, rooftopY + 1.45, 30.15, false, true);
    collisionWorld.addBox3(9.75, rooftopY, 29.88, 30.15, rooftopY + 1.45, 30.18, false, true);
    collisionWorld.addBox3(11.82, rooftopY, 11.85, 12.12, rooftopY + 1.45, 27.0, false, true);
    // Stair & landing guard rails (full vertical span from ground to rooftop guard height)
    collisionWorld.addBox3(9.68, floorY, 16.0, 9.92, rooftopY + 1.45, 30.15, false, true);
    collisionWorld.addBox3(11.78, floorY, 16.0, 12.02, rooftopY + 1.45, 27.0, false, true);

    // East Covered Rooftop Pavilion posts + perimeter beams + standing-seam roof cap
    const pergolaColGeo = new THREE.BoxGeometry(0.24, 2.86, 0.24);
    const pergolaCols: Array<[number, number]> = [
      [23.8, 17.6],
      [28.8, 17.6],
      [23.8, 24.0],
      [28.8, 24.0],
    ];
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(1);
    for (let i = 0; i < pergolaCols.length; i += 1) {
      const [px, pz] = pergolaCols[i];
      dummy.position.set(px, rooftopY + 1.43, pz);
      dummy.updateMatrix();
      pushTransformedPart(tealMacroParts, pergolaColGeo, dummy.matrix);
      collisionWorld.addBox3(
        px - 0.16,
        rooftopY,
        pz - 0.16,
        px + 0.16,
        rooftopY + 2.9,
        pz + 0.16,
        false,
        true,
      );
    }
    pergolaColGeo.dispose();

    const pergolaBeamGeo = new THREE.BoxGeometry(0.2, 0.22, 6.6);
    for (const bx of [23.8, 28.8]) {
      dummy.position.set(bx, rooftopY + 2.75, 20.8);
      dummy.updateMatrix();
      pushTransformedPart(tealMacroParts, pergolaBeamGeo, dummy.matrix);
    }
    pergolaBeamGeo.dispose();

    const pergolaTieGeo = new THREE.BoxGeometry(5.2, 0.22, 0.2);
    for (const bz of [17.6, 24.0]) {
      dummy.position.set(26.3, rooftopY + 2.75, bz);
      dummy.updateMatrix();
      pushTransformedPart(tealMacroParts, pergolaTieGeo, dummy.matrix);
    }
    pergolaTieGeo.dispose();

    const roofCapGeo = new THREE.BoxGeometry(5.4, 0.12, 6.8);
    dummy.position.set(26.3, rooftopY + 3.08, 20.8);
    dummy.updateMatrix();
    pushTransformedPart(tealMacroParts, roofCapGeo, dummy.matrix);
    roofCapGeo.dispose();

    const roofRidgeGeo = new THREE.BoxGeometry(0.4, 0.1, 6.6);
    dummy.position.set(26.3, rooftopY + 3.16, 20.8);
    dummy.updateMatrix();
    pushTransformedPart(tealMacroParts, roofRidgeGeo, dummy.matrix);
    roofRidgeGeo.dispose();

    // 4 Corner Solar Bollard Posts on Rooftop (glowing caps merged into tubesMesh)
    const bollardPostGeo = new THREE.CylinderGeometry(0.08, 0.1, 0.72, 8);
    const bollardSpots: Array<[number, number]> = [
      [12.6, 12.6],
      [29.4, 12.6],
      [12.6, 26.4],
      [29.4, 29.4],
    ];
    for (let i = 0; i < bollardSpots.length; i += 1) {
      const [bx, bz] = bollardSpots[i];
      dummy.position.set(bx, rooftopY + 0.36, bz);
      dummy.updateMatrix();
      pushTransformedPart(tealMacroParts, bollardPostGeo, dummy.matrix);
    }
    bollardPostGeo.dispose();

    const ceilingHousingGeo = new THREE.BoxGeometry(1.56, 0.032, 0.3);
    for (const [hx, hz] of [
      [17, 17],
      [25, 17],
      [17, 25],
      [25, 25],
    ]) {
      dummy.position.set(hx, ceilingY - 0.022, hz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      pushTransformedPart(tealMacroParts, ceilingHousingGeo, dummy.matrix);
    }
    ceilingHousingGeo.dispose();

    const tealMacroMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(tealMacroParts, { keepUv: false })),
      tealAccentMat,
    );
    tealMacroMesh.castShadow = true;
    voidDeck.add(tealMacroMesh);

    const railMetalMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(railMetalParts, { keepUv: false })),
      railMetalMat,
    );
    railMetalMesh.castShadow = true;
    voidDeck.add(railMetalMesh);

    // 5. 4 Tropical Rooftop Planter Boxes with Lush Merged Foliage (height-bounded colliders)
    const planterSpecs: ReadonlyArray<{ x: number; z: number; w: number; d: number }> = [
      { x: 14.2, z: 13.4, w: 2.8, d: 1.1 },
      { x: 27.4, z: 13.8, w: 3.0, d: 1.2 },
      { x: 27.4, z: 27.6, w: 3.0, d: 1.2 },
      { x: 28.5, z: 20.8, w: 1.15, d: 4.4 },
    ];
    const planterBoxParts: THREE.BufferGeometry[] = [];
    const planterSoilParts: THREE.BufferGeometry[] = [];
    const planterFoliageParts: THREE.BufferGeometry[] = [];
    const leafClusterGeo = new THREE.DodecahedronGeometry(0.42, 0);

    for (let i = 0; i < planterSpecs.length; i += 1) {
      const p = planterSpecs[i];
      const box = new THREE.BoxGeometry(p.w, 0.56, p.d);
      dummy.position.set(p.x, rooftopY + 0.28, p.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      pushTransformedPart(planterBoxParts, box, dummy.matrix);
      box.dispose();

      const soil = new THREE.BoxGeometry(p.w - 0.18, 0.06, p.d - 0.18);
      dummy.position.set(p.x, rooftopY + 0.55, p.z);
      dummy.updateMatrix();
      pushTransformedPart(planterSoilParts, soil, dummy.matrix);
      soil.dispose();

      const bushCount = Math.max(3, Math.round(Math.max(p.w, p.d) * 1.4));
      for (let b = 0; b < bushCount; b += 1) {
        const t = bushCount === 1 ? 0.5 : b / (bushCount - 1);
        const alongX = p.w >= p.d;
        const bx = alongX ? p.x + (t - 0.5) * (p.w - 0.7) : p.x + Math.sin(b * 2.1) * 0.14;
        const bz = alongX ? p.z + Math.sin(b * 2.1) * 0.14 : p.z + (t - 0.5) * (p.d - 0.7);
        const s = 0.85 + ((b * 37) % 10) * 0.04;
        dummy.position.set(bx, rooftopY + 0.78, bz);
        dummy.rotation.set(0.2 * (b % 3), b * 1.1, 0.15);
        dummy.scale.set(s * 1.15, s * 0.9, s * 1.15);
        dummy.updateMatrix();
        pushTransformedPart(planterFoliageParts, leafClusterGeo, dummy.matrix);
      }

      collisionWorld.addBox3(
        p.x - p.w * 0.5,
        rooftopY,
        p.z - p.d * 0.5,
        p.x + p.w * 0.5,
        rooftopY + 1.1,
        p.z + p.d * 0.5,
        false,
        true,
      );
    }
    leafClusterGeo.dispose();

    const planterBoxesMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(planterBoxParts, { keepUv: true })),
      planterWallMat,
    );
    planterBoxesMesh.castShadow = true;
    planterBoxesMesh.receiveShadow = true;

    const planterSoilMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(planterSoilParts, { keepUv: false })),
      soilMat,
    );

    const planterFoliageMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(planterFoliageParts, { keepUv: false })),
      foliageMat,
    );
    planterFoliageMesh.castShadow = true;
    planterFoliageMesh.receiveShadow = true;
    voidDeck.add(planterBoxesMesh, planterSoilMesh, planterFoliageMesh);

    // 6. Distance-culled 1st-Floor Plaza Micro Props (Stone Table, Chessboard, 4 Stools, Noticeboard)
    const plazaMicroGroup = new THREE.Group();
    plazaMicroGroup.name = 'VoidDeckMicroProps';

    const tableStemGeo = this.trackGeo(new THREE.CylinderGeometry(0.32, 0.42, 0.7, 10));
    const tableStem = new THREE.Mesh(tableStemGeo, concreteDeckMat);
    tableStem.position.set(cx, floorY + 0.35, cz);
    tableStem.castShadow = true;
    plazaMicroGroup.add(tableStem);

    const tableTopGeo = this.trackGeo(new THREE.CylinderGeometry(0.95, 0.95, 0.12, 14));
    const tableTop = new THREE.Mesh(tableTopGeo, pillarMat);
    tableTop.position.set(cx, floorY + 0.74, cz);
    tableTop.castShadow = true;
    tableTop.receiveShadow = true;
    plazaMicroGroup.add(tableTop);

    const chessMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b4844,
        roughness: 0.85,
        envMapIntensity: 0.03,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }),
    );
    const chessBoardGeo = this.trackGeo(new THREE.BoxGeometry(0.56, 0.02, 0.56));
    const chessBoard = new THREE.Mesh(chessBoardGeo, chessMat);
    chessBoard.position.set(cx, floorY + 0.81, cz);
    plazaMicroGroup.add(chessBoard);
    collisionWorld.addCircle(cx, cz, 1.0, floorY, floorY + 1.1);

    const microTealParts: THREE.BufferGeometry[] = [];
    const stoolBase = new THREE.CylinderGeometry(0.28, 0.25, 0.46, 10);
    const stoolOffsets: Array<[number, number]> = [
      [-1.35, 0],
      [1.35, 0],
      [0, -1.35],
      [0, 1.35],
    ];
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(1);
    for (let s = 0; s < stoolOffsets.length; s += 1) {
      const [ox, oz] = stoolOffsets[s];
      dummy.position.set(cx + ox, floorY + 0.23, cz + oz);
      dummy.updateMatrix();
      pushTransformedPart(microTealParts, stoolBase, dummy.matrix);
      collisionWorld.addCircle(cx + ox, cz + oz, 0.32, floorY, floorY + 0.7);

      this.seatAnchors.push({
        id: `void_deck_stool_${s}`,
        label: 'Plaza Stool',
        x: cx + ox,
        y: floorY + 0.46,
        z: cz + oz,
        yaw: Math.atan2(-ox, -oz),
        standBackward: true,
      });
    }
    stoolBase.dispose();

    // Community noticeboard posts + panel near East bay (height-bounded collider)
    const boardPostBase = new THREE.BoxGeometry(0.12, 2.0, 0.12);
    for (const dz of [-1.0, 1.0]) {
      dummy.position.set(26.4, floorY + 1.0, 16.5 + dz);
      dummy.updateMatrix();
      pushTransformedPart(microTealParts, boardPostBase, dummy.matrix);
    }
    boardPostBase.dispose();

    const microTealMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(microTealParts, { keepUv: false })),
      tealAccentMat,
    );
    microTealMesh.castShadow = false;
    microTealMesh.receiveShadow = true;
    plazaMicroGroup.add(microTealMesh);

    const boardPanelGeo = this.trackGeo(new THREE.BoxGeometry(0.14, 1.25, 1.9));
    const boardPanel = new THREE.Mesh(boardPanelGeo, coralBandMat);
    boardPanel.position.set(26.4, floorY + 1.35, 16.5);
    boardPanel.castShadow = false;
    plazaMicroGroup.add(boardPanel);
    collisionWorld.addBox3(26.16, floorY, 15.38, 26.64, floorY + 2.05, 17.62, true, true);

    voidDeck.add(plazaMicroGroup);
    this.registerDistanceCull(plazaMicroGroup, cx, cz, MICRO_CULL_DIST + 10);

    // 7. 4 Ground Ceiling Light Lenses + 4 Rooftop Bollard Caps + 2 Flush Pavilion Strips merged into 1 mesh
    const tubeParts: THREE.BufferGeometry[] = [];
    const tubeBase = new THREE.BoxGeometry(1.48, 0.042, 0.22);
    const lightSpots: Array<[number, number]> = [
      [17, 17],
      [25, 17],
      [17, 25],
      [25, 25],
    ];
    for (let i = 0; i < lightSpots.length; i += 1) {
      const [lx, lz] = lightSpots[i];
      dummy.position.set(lx, ceilingY - 0.044, lz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      pushTransformedPart(tubeParts, tubeBase, dummy.matrix);

      dummy.position.set(lx, floorY + 0.025, lz);
      dummy.scale.set(5.4, 1, 5.4);
      dummy.updateMatrix();
      this.interiorGlowMatrices.push(dummy.matrix.clone());
    }
    tubeBase.dispose();

    const bollardCapGeo = new THREE.CylinderGeometry(0.085, 0.085, 0.14, 8);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(1);
    for (let i = 0; i < bollardSpots.length; i += 1) {
      const [bx, bz] = bollardSpots[i];
      dummy.position.set(bx, rooftopY + 0.78, bz);
      dummy.updateMatrix();
      pushTransformedPart(tubeParts, bollardCapGeo, dummy.matrix);
    }
    bollardCapGeo.dispose();

    const stripGeo = new THREE.BoxGeometry(3.4, 0.032, 0.14);
    for (const sz of [19.67, 22.03]) {
      dummy.position.set(26.3, rooftopY + 2.842, sz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      pushTransformedPart(tubeParts, stripGeo, dummy.matrix);
    }
    stripGeo.dispose();

    dummy.position.set(26.3, rooftopY + 0.025, 20.8);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(5.0, 1, 5.8);
    dummy.updateMatrix();
    this.interiorGlowMatrices.push(dummy.matrix.clone());
    dummy.scale.setScalar(1);

    const tubesMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(tubeParts, { keepUv: false })),
      this.indoorLampMat,
    );
    voidDeck.add(tubesMesh);

    this.roofShelters.push({
      id: 'void_deck_plaza',
      minX: 11.7,
      maxX: 30.3,
      minZ: 11.7,
      maxZ: 30.3,
      minY: 2.0,
      roofY: 6.0,
    });
    this.roofShelters.push({
      id: 'void_deck_rooftop_pavilion',
      minX: 23.4,
      maxX: 29.2,
      minZ: 17.2,
      maxZ: 24.4,
      minY: 6.05,
      roofY: rooftopY + 2.86,
    });

    this.wetSurfaces.push({
      material: rooftopDeckMat,
      dryRoughness: 0.94,
      wetRoughness: 0.42,
      dryMetalness: 0.0,
      wetMetalness: 0.0,
      dryEnvMapIntensity: 0.03,
      wetEnvMapIntensity: 0.35,
      dryColorHex: 0xffffff,
      wetColorHex: 0xaab2b8,
    });

    this.group.add(voidDeck);
  }

  private buildAbandonedConvenienceStore(
    collisionWorld: CollisionWorld,
    textures: ProceduralTextureLibrary,
  ): void {
    // Enterable Convenience Store: x = -24..-12, z = -21..-11; open 2.8m South doorway x = -19.4..-16.6, z = -11
    const minX = -24;
    const maxX = -12;
    const minZ = -21;
    const maxZ = -11;
    const floorY = 2.24;
    const ceilingY = 6.0;
    const doorMinX = -19.4;
    const doorMaxX = -16.6;
    const doorTopY = 4.94;
    const wallT = 0.34;

    const store = new THREE.Group();
    store.name = 'AbandonedConvenienceStore';

    const tileFloorMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd8d3c8,
        map: textures.sidewalk.map,
        roughnessMap: textures.sidewalk.roughnessMap,
        roughness: 0.9,
        envMapIntensity: 0.03,
      }),
    );

    const wallMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe6dfd0,
        map: textures.plasterWeathered.map,
        roughnessMap: textures.plasterWeathered.roughnessMap,
        roughness: 0.95,
        envMapIntensity: 0.03,
      }),
    );

    const stripeGreenMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2d6b57,
        roughness: 0.78,
        envMapIntensity: 0.03,
      }),
    );

    const accentOrangeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd6743b,
        roughness: 0.78,
        envMapIntensity: 0.03,
      }),
    );

    const metalMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x525a61,
        roughness: 0.58,
        metalness: 0.42,
        envMapIntensity: 0.03,
      }),
    );

    const glassMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x9ec4cc,
        transparent: true,
        opacity: 0.34,
        roughness: 0.18,
        metalness: 0.18,
        envMapIntensity: 0.55,
      }),
    );

    const coolerGlowMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xbff0f5,
        emissive: 0x62d4e8,
        emissiveIntensity: 0.35,
        roughness: 0.36,
        envMapIntensity: 0.03,
      }),
    );
    this.coolerGlowMat = coolerGlowMat;

    const dummy = new THREE.Object3D();

    // Floor Slab + Roof Slab merged into 1 tileFloorMat mesh
    const floorRoofParts: THREE.BufferGeometry[] = [];
    const floorPart = new THREE.BoxGeometry(12.4, 0.34, 15.2);
    floorPart.translate(-18, floorY - 0.17, -13.6);
    floorRoofParts.push(floorPart);
    const roofPart = new THREE.BoxGeometry(12.6, 0.32, 10.6);
    roofPart.translate(-18, ceilingY + 0.16, -16);
    floorRoofParts.push(roofPart);
    const floorRoofMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(floorRoofParts, { keepUv: true })),
      tileFloorMat,
    );
    floorRoofMesh.castShadow = true;
    floorRoofMesh.receiveShadow = true;
    store.add(floorRoofMesh);

    const martCeilingMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf0eadc,
        emissive: 0xfff0d8,
        emissiveIntensity: 0.14,
        roughness: 0.92,
        metalness: 0.0,
        envMapIntensity: 0.03,
        side: THREE.DoubleSide,
      }),
    );
    this.martCeilingMat = martCeilingMat;
    const martCeilingGeo = this.trackGeo(new THREE.PlaneGeometry(11.6, 9.6));
    martCeilingGeo.rotateX(Math.PI / 2);
    const martCeilingMesh = new THREE.Mesh(martCeilingGeo, martCeilingMat);
    martCeilingMesh.name = 'TengahMartInteriorCeiling';
    martCeilingMesh.position.set(-18, ceilingY - 0.008, -16);
    martCeilingMesh.castShadow = false;
    martCeilingMesh.receiveShadow = false;
    store.add(martCeilingMesh);

    collisionWorld.addWalkableSurface(-24.2, -11.8, -21.2, -6.0, floorY, 0.75);

    // 5 Wall Segments + Doorway Overhead Lintel merged into 1 wall mesh
    const wallParts: THREE.BufferGeometry[] = [];
    const addWallSegment = (
      cx: number,
      cz: number,
      w: number,
      d: number,
      minY = floorY,
      maxY = ceilingY,
    ): void => {
      const h = maxY - minY;
      const seg = new THREE.BoxGeometry(w, h, d);
      seg.translate(cx, minY + h * 0.5, cz);
      wallParts.push(seg);

      collisionWorld.addCameraBox(
        cx - w * 0.5,
        minY,
        cz - d * 0.5,
        cx + w * 0.5,
        maxY,
        cz + d * 0.5,
      );
      if (minY <= floorY + 0.5) {
        collisionWorld.addBox(cx, cz, w, d, 0);
      }
    };

    addWallSegment(-18, minZ + wallT * 0.5, 12.0, wallT);
    addWallSegment(minX + wallT * 0.5, -16, wallT, 10.0);
    addWallSegment(maxX - wallT * 0.5, -16, wallT, 10.0);
    addWallSegment((minX + doorMinX) * 0.5, maxZ - wallT * 0.5, doorMinX - minX, wallT);
    addWallSegment((doorMaxX + maxX) * 0.5, maxZ - wallT * 0.5, maxX - doorMaxX, wallT);
    addWallSegment(
      (doorMinX + doorMaxX) * 0.5,
      maxZ - wallT * 0.5,
      doorMaxX - doorMinX,
      wallT,
      doorTopY,
      ceilingY,
    );

    const wallsMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(wallParts, { keepUv: true })),
      wallMat,
    );
    wallsMesh.castShadow = true;
    wallsMesh.receiveShadow = true;
    store.add(wallsMesh);

    // Exterior metal trim (2 window frames + 2 side vents + 4 awning struts + rooftop AC) merged
    const extMetalParts: THREE.BufferGeometry[] = [];
    const extGlassParts: THREE.BufferGeometry[] = [];

    const frontWinBase = new THREE.BoxGeometry(2.6, 1.85, 0.08);
    const storeWinTrimParts: THREE.BufferGeometry[] = [];
    const topLintel = new THREE.BoxGeometry(2.86, 0.14, 0.16);
    topLintel.translate(0, 0.96, 0);
    storeWinTrimParts.push(topLintel);
    const botSill = new THREE.BoxGeometry(2.94, 0.16, 0.22);
    botSill.translate(0, -0.96, 0.03);
    storeWinTrimParts.push(botSill);
    for (const sx of [-1.34, 0, 1.34]) {
      const bar = new THREE.BoxGeometry(sx === 0 ? 0.08 : 0.14, 1.88, 0.14);
      bar.translate(sx, 0, 0);
      storeWinTrimParts.push(bar);
    }
    const storeWinTrimBase = mergeAndDisposeParts(storeWinTrimParts, { keepUv: false });

    for (const wx of [-21.7, -14.3]) {
      dummy.position.set(wx, floorY + 1.55, maxZ + 0.02);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      pushTransformedPart(extGlassParts, frontWinBase, dummy.matrix);

      dummy.position.set(wx, floorY + 1.55, maxZ + 0.05);
      dummy.updateMatrix();
      pushTransformedPart(extMetalParts, storeWinTrimBase, dummy.matrix);
    }
    frontWinBase.dispose();
    storeWinTrimBase.dispose();

    const ventParts: THREE.BufferGeometry[] = [];
    ventParts.push(new THREE.BoxGeometry(0.08, 0.48, 1.35));
    for (let l = -1; l <= 1; l += 1) {
      const slat = new THREE.BoxGeometry(0.11, 0.05, 1.24);
      slat.rotateZ(0.42);
      slat.translate(0.02, l * 0.12, 0);
      ventParts.push(slat);
    }
    const sideVentBase = mergeAndDisposeParts(ventParts, { keepUv: false });
    dummy.position.set(minX - 0.02, floorY + 2.95, -14.6);
    dummy.rotation.set(0, Math.PI, 0);
    dummy.updateMatrix();
    pushTransformedPart(extMetalParts, sideVentBase, dummy.matrix);

    dummy.position.set(maxX + 0.02, floorY + 2.95, -16.8);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    pushTransformedPart(extMetalParts, sideVentBase, dummy.matrix);
    sideVentBase.dispose();

    // Open aluminum-framed glass doors swung outward beside doorway (+ colliders!)
    const doorLeafBase = new THREE.BoxGeometry(0.08, 2.55, 0.95);
    dummy.position.set(doorMinX - 0.06, floorY + 1.3, maxZ + 0.5);
    dummy.rotation.set(0, -0.25, 0);
    dummy.updateMatrix();
    pushTransformedPart(extGlassParts, doorLeafBase, dummy.matrix);
    collisionWorld.addBox(doorMinX - 0.14, maxZ + 0.5, 0.16, 0.96, -0.25);

    dummy.position.set(doorMaxX + 0.06, floorY + 1.3, maxZ + 0.5);
    dummy.rotation.set(0, 0.25, 0);
    dummy.updateMatrix();
    pushTransformedPart(extGlassParts, doorLeafBase, dummy.matrix);
    collisionWorld.addBox(doorMaxX + 0.14, maxZ + 0.5, 0.16, 0.96, 0.25);
    doorLeafBase.dispose();

    const glassMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(extGlassParts, { keepUv: false })),
      glassMat,
    );
    store.add(glassMesh);

    const strutBase = new THREE.BoxGeometry(0.08, 0.07, 1.15);
    for (const bx of [-22.4, -19.8, -16.2, -13.6]) {
      dummy.position.set(bx, doorTopY - 0.24, maxZ + 0.55);
      dummy.rotation.set(-0.35, 0, 0);
      dummy.updateMatrix();
      pushTransformedPart(extMetalParts, strutBase, dummy.matrix);
    }
    strutBase.dispose();

    const acRoofPart = new THREE.BoxGeometry(1.1, 0.72, 0.75);
    acRoofPart.translate(-21.5, ceilingY + 0.68, -18.5);
    extMetalParts.push(acRoofPart);

    const extMetalMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(extMetalParts, { keepUv: false })),
      metalMat,
    );
    extMetalMesh.castShadow = true;
    store.add(extMetalMesh);

    // Exterior Green (parapetFront + storeAwning + sign) & Orange (stripeBand + valance) merged
    const extGreenParts: THREE.BufferGeometry[] = [];
    const parapetPart = new THREE.BoxGeometry(12.7, 0.58, 0.25);
    parapetPart.translate(-18, ceilingY + 0.52, maxZ + 0.18);
    extGreenParts.push(parapetPart);

    const awningPart = new THREE.BoxGeometry(11.6, 0.11, 1.45);
    awningPart.rotateX(0.16);
    awningPart.translate(-18, doorTopY + 0.04, maxZ + 0.72);
    extGreenParts.push(awningPart);

    const signPart = new THREE.BoxGeometry(5.6, 0.86, 0.16);
    signPart.translate(-18, doorTopY + 0.58, maxZ + 0.12);
    extGreenParts.push(signPart);

    const extGreenMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(extGreenParts, { keepUv: false })),
      stripeGreenMat,
    );
    extGreenMesh.castShadow = false;
    store.add(extGreenMesh);

    const extOrangeParts: THREE.BufferGeometry[] = [];
    const stripeBandPart = new THREE.BoxGeometry(12.72, 0.18, 0.27);
    stripeBandPart.translate(-18, ceilingY + 0.25, maxZ + 0.19);
    extOrangeParts.push(stripeBandPart);

    const valancePart = new THREE.BoxGeometry(11.62, 0.16, 0.07);
    valancePart.translate(-18, doorTopY - 0.12, maxZ + 1.44);
    extOrangeParts.push(valancePart);

    const extOrangeMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(extOrangeParts, { keepUv: false })),
      accentOrangeMat,
    );
    store.add(extOrangeMesh);

    const martFaceMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: textures.signTengahMart,
        emissive: 0xffdfa6,
        emissiveMap: textures.signTengahMart,
        emissiveIntensity: 0,
        roughness: 0.78,
        metalness: 0.08,
        envMapIntensity: 0.03,
      }),
    );
    this.signboardMats.push(martFaceMat);
    const martFaceGeo = this.trackGeo(new THREE.PlaneGeometry(5.44, 0.76));
    const martFace = new THREE.Mesh(martFaceGeo, martFaceMat);
    martFace.position.set(-18, doorTopY + 0.58, maxZ + 0.215);
    store.add(martFace);

    this.acMounts.push(
      { x: minX - 0.02, y: floorY + 2.45, z: -17.8, yaw: -Math.PI / 2 },
      { x: -14.4, y: floorY + 2.45, z: minZ - 0.02, yaw: Math.PI },
    );

    collisionWorld.addCameraBox(
      minX - 0.35,
      ceilingY - 0.04,
      minZ - 0.35,
      maxX + 0.35,
      ceilingY + 1.0,
      maxZ + 0.35,
    );
    collisionWorld.addCameraBox(
      minX + 0.2,
      doorTopY - 0.22,
      maxZ,
      maxX - 0.2,
      doorTopY + 0.3,
      maxZ + 1.5,
    );

    // Distance-Culled Interior Props & Complete Solid Colliders
    const martInteriorGroup = new THREE.Group();
    martInteriorGroup.name = 'TengahMartInterior';

    const intMetalParts: THREE.BufferGeometry[] = [];
    const intOrangeParts: THREE.BufferGeometry[] = [];
    const intGreenParts: THREE.BufferGeometry[] = [];
    const intWhiteParts: THREE.BufferGeometry[] = [];
    const coolerDoorParts: THREE.BufferGeometry[] = [];
    const intLampParts: THREE.BufferGeometry[] = [];

    // 2 Stocked Gondola Shelf Aisles (leaving wide central walkway!)
    const shelfBase = new THREE.BoxGeometry(0.88, 1.62, 4.3);
    const itemBoxBase = new THREE.BoxGeometry(0.28, 0.28, 0.36);
    const shelfXCoords = [-20.8, -15.4];
    for (let s = 0; s < shelfXCoords.length; s += 1) {
      const sx = shelfXCoords[s];
      const sz = -16.2;
      dummy.position.set(sx, floorY + 0.81, sz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      pushTransformedPart(intMetalParts, shelfBase, dummy.matrix);
      collisionWorld.addBox3(sx - 0.5, floorY, sz - 2.22, sx + 0.5, floorY + 1.88, sz + 2.22, true);

      for (let b = 0; b < 5; b += 1) {
        dummy.position.set(
          sx + (b % 2 === 0 ? -0.22 : 0.22),
          floorY + 1.76,
          sz - 1.5 + b * 0.75,
        );
        dummy.updateMatrix();
        const mod = (s + b) % 3;
        if (mod === 0) {
          pushTransformedPart(intOrangeParts, itemBoxBase, dummy.matrix);
        } else if (mod === 1) {
          pushTransformedPart(intGreenParts, itemBoxBase, dummy.matrix);
        } else {
          pushTransformedPart(intWhiteParts, itemBoxBase, dummy.matrix);
        }
      }
    }
    shelfBase.dispose();
    itemBoxBase.dispose();

    // Back-wall Refrigerated Beverage Coolers (full-depth box collider + camera occluder)
    const coolerPart = new THREE.BoxGeometry(6.2, 2.2, 0.76);
    coolerPart.translate(-18.5, floorY + 1.1, minZ + wallT + 0.42);
    intMetalParts.push(coolerPart);
    collisionWorld.addBox3(
      -21.66,
      floorY,
      minZ + wallT - 0.04,
      -15.34,
      floorY + 2.24,
      minZ + wallT + 0.9,
      true,
    );

    const coolerDoorBase = new THREE.BoxGeometry(1.3, 1.72, 0.06);
    for (let d = 0; d < 4; d += 1) {
      dummy.position.set(-20.8 + d * 1.52, floorY + 1.16, minZ + wallT + 0.82);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      pushTransformedPart(coolerDoorParts, coolerDoorBase, dummy.matrix);
    }
    coolerDoorBase.dispose();

    // Checkout Counter & Cash Register in SE interior corner
    const counterPart = new THREE.BoxGeometry(1.15, 1.02, 2.35);
    counterPart.translate(-13.45, floorY + 0.51, -13.1);
    intOrangeParts.push(counterPart);
    collisionWorld.addBox3(-14.09, floorY, -14.34, -12.81, floorY + 1.25, -11.86, false);

    const regPart = new THREE.BoxGeometry(0.42, 0.34, 0.45);
    regPart.translate(-13.45, floorY + 1.19, -13.5);
    intMetalParts.push(regPart);

    const intMetalMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(intMetalParts, { keepUv: false })),
      metalMat,
    );
    intMetalMesh.castShadow = false;
    intMetalMesh.receiveShadow = false;
    martInteriorGroup.add(intMetalMesh);

    const intOrangeMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(intOrangeParts, { keepUv: false })),
      accentOrangeMat,
    );
    intOrangeMesh.castShadow = false;
    intOrangeMesh.receiveShadow = false;
    martInteriorGroup.add(intOrangeMesh);

    const intGreenMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(intGreenParts, { keepUv: false })),
      stripeGreenMat,
    );
    martInteriorGroup.add(intGreenMesh);

    const intWhiteMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(intWhiteParts, { keepUv: true })),
      tileFloorMat,
    );
    martInteriorGroup.add(intWhiteMesh);

    const coolerGlowMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(coolerDoorParts, { keepUv: false })),
      coolerGlowMat,
    );
    martInteriorGroup.add(coolerGlowMesh);

    // 2 Interior Emissive Ceiling Fixtures + Soft Floor Glow Quads
    const tubeBase = new THREE.BoxGeometry(1.6, 0.08, 0.26);
    for (const lz of [-18.2, -13.8]) {
      dummy.position.set(-18.0, ceilingY - 0.05, lz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      pushTransformedPart(intLampParts, tubeBase, dummy.matrix);

      dummy.position.set(-18.0, floorY + 0.025, lz);
      dummy.scale.set(6.2, 1, 5.2);
      dummy.updateMatrix();
      this.interiorGlowMatrices.push(dummy.matrix.clone());
    }
    tubeBase.dispose();

    const intLampMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(intLampParts, { keepUv: false })),
      this.indoorLampMat,
    );
    martInteriorGroup.add(intLampMesh);

    store.add(martInteriorGroup);
    this.registerDistanceCull(martInteriorGroup, -18, -16, MICRO_CULL_DIST + 9);

    this.roofShelters.push(
      {
        id: 'tengah_mart_main',
        minX: -24.2,
        maxX: -11.8,
        minZ: -21.2,
        maxZ: -10.8,
        minY: 2.0,
        roofY: 6.0,
      },
      {
        id: 'tengah_mart_awning',
        minX: -23.7,
        maxX: -12.3,
        minZ: -10.8,
        maxZ: -9.55,
        minY: 2.0,
        roofY: 4.85,
      },
    );

    this.wetSurfaces.push({
      material: stripeGreenMat,
      dryRoughness: 0.78,
      wetRoughness: 0.42,
      dryEnvMapIntensity: 0.03,
      wetEnvMapIntensity: 0.06,
      dryColorHex: 0x2d6b57,
      wetColorHex: 0x204f40,
    });

    this.group.add(store);
  }

  private buildCoastalCafe(
    collisionWorld: CollisionWorld,
    textures: ProceduralTextureLibrary,
  ): void {
    // Enterable Coastal Café: x = 12.2..24.8, z = -21.7..-11.3; open 3.2m South entrance x = 16.9..20.1, z = -11.3
    const minX = 12.2;
    const maxX = 24.8;
    const minZ = -21.7;
    const maxZ = -11.3;
    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const floorY = 2.24;
    const ceilingY = 6.0;
    const doorMinX = 16.9;
    const doorMaxX = 20.1;
    const doorTopY = 4.94;
    const wallT = 0.34;

    const cafe = new THREE.Group();
    cafe.name = 'CoastalKopiCafe';

    const timberFloorMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x8e6b4a,
        map: textures.pierTimber.map,
        roughnessMap: textures.pierTimber.roughnessMap,
        roughness: 0.96,
        envMapIntensity: 0.03,
      }),
    );

    const wallCreamMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe8d9be,
        map: textures.plasterWeathered.map,
        roughnessMap: textures.plasterWeathered.roughnessMap,
        roughness: 0.95,
        envMapIntensity: 0.03,
      }),
    );

    const tealTrimMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2e6461,
        roughness: 0.78,
        envMapIntensity: 0.03,
      }),
    );

    const roofClayMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x994a36,
        roughness: 0.8,
        envMapIntensity: 0.03,
      }),
    );

    const darkWoodMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x523926,
        map: textures.pierTimber.map,
        roughnessMap: textures.pierTimber.roughnessMap,
        roughness: 0.9,
        envMapIntensity: 0.03,
      }),
    );

    const chalkboardMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x222927,
        roughness: 0.92,
        envMapIntensity: 0.03,
      }),
    );

    const steelMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xaab4bc,
        roughness: 0.42,
        metalness: 0.55,
        envMapIntensity: 0.03,
      }),
    );

    // Interior Timber Deck + Outdoor Patio connecting cleanly to sidewalk (z = -6.2)
    const deckGeo = this.trackGeo(new THREE.BoxGeometry(13.0, 0.34, 15.8));
    const deckMesh = new THREE.Mesh(deckGeo, timberFloorMat);
    deckMesh.position.set(cx, floorY - 0.17, -14.0);
    deckMesh.receiveShadow = true;
    cafe.add(deckMesh);
    collisionWorld.addWalkableSurface(minX - 0.2, maxX + 0.2, minZ - 0.2, -6.0, floorY, 0.75);

    const dummy = new THREE.Object3D();
    const creamParts: THREE.BufferGeometry[] = [];
    const addWallSegment = (
      segX: number,
      segZ: number,
      w: number,
      d: number,
      minY = floorY,
      maxY = ceilingY,
    ): void => {
      const h = maxY - minY;
      const seg = new THREE.BoxGeometry(w, h, d);
      seg.translate(segX, minY + h * 0.5, segZ);
      creamParts.push(seg);

      collisionWorld.addCameraBox(
        segX - w * 0.5,
        minY,
        segZ - d * 0.5,
        segX + w * 0.5,
        maxY,
        segZ + d * 0.5,
      );
      if (minY <= floorY + 0.5) {
        collisionWorld.addBox(segX, segZ, w, d, 0);
      }
    };

    addWallSegment(cx, minZ + wallT * 0.5, maxX - minX, wallT);
    addWallSegment(minX + wallT * 0.5, cz, wallT, maxZ - minZ);
    addWallSegment(maxX - wallT * 0.5, cz, wallT, maxZ - minZ);
    addWallSegment((minX + doorMinX) * 0.5, maxZ - wallT * 0.5, doorMinX - minX, wallT);
    addWallSegment((doorMaxX + maxX) * 0.5, maxZ - wallT * 0.5, maxX - doorMaxX, wallT);
    addWallSegment(
      (doorMinX + doorMaxX) * 0.5,
      maxZ - wallT * 0.5,
      doorMaxX - doorMinX,
      wallT,
      doorTopY,
      ceilingY,
    );

    const patioTableX = 22.8;
    const patioTableZ = -8.6;
    const umbCanopyPart = new THREE.ConeGeometry(1.45, 0.55, 8);
    umbCanopyPart.translate(patioTableX, floorY + 2.55, patioTableZ);
    creamParts.push(umbCanopyPart);

    const creamWallsMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(creamParts, { keepUv: true })),
      wallCreamMat,
    );
    creamWallsMesh.castShadow = true;
    creamWallsMesh.receiveShadow = true;
    cafe.add(creamWallsMesh);

    // Exterior dark wood & teal trim merged across facade
    const extDarkWoodParts: THREE.BufferGeometry[] = [];
    const extTealParts: THREE.BufferGeometry[] = [];

    const shutterBase = new THREE.BoxGeometry(0.1, 2.55, 0.85);
    for (const [sx, rot] of [
      [doorMinX - 0.1, -0.35],
      [doorMaxX + 0.1, 0.35],
    ] as const) {
      dummy.position.set(sx, floorY + 1.3, maxZ + 0.45);
      dummy.rotation.set(0, rot, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      pushTransformedPart(extTealParts, shutterBase, dummy.matrix);
      collisionWorld.addBox(sx, maxZ + 0.45, 0.16, 0.88, rot);
    }
    shutterBase.dispose();

    const cafeWinFrameParts: THREE.BufferGeometry[] = [];
    const cTop = new THREE.BoxGeometry(1.75, 0.11, 0.15);
    cTop.translate(0, 0.68, 0);
    cafeWinFrameParts.push(cTop);
    const cBot = new THREE.BoxGeometry(1.86, 0.13, 0.22);
    cBot.translate(0, -0.68, 0.035);
    cafeWinFrameParts.push(cBot);
    for (const sx of [-0.82, 0.82]) {
      const jamb = new THREE.BoxGeometry(0.11, 1.32, 0.14);
      jamb.translate(sx, 0, 0);
      cafeWinFrameParts.push(jamb);
    }
    const cafeWinFrameBase = mergeAndDisposeParts(cafeWinFrameParts, { keepUv: false });

    const cafeShutterParts: THREE.BufferGeometry[] = [];
    for (const leafX of [-0.38, 0.38]) {
      for (const stileOff of [-0.31, 0.31]) {
        const stile = new THREE.BoxGeometry(0.06, 1.2, 0.05);
        stile.translate(leafX + stileOff, 0, 0.04);
        cafeShutterParts.push(stile);
      }
      for (const railY of [-0.56, 0.56]) {
        const rail = new THREE.BoxGeometry(0.68, 0.07, 0.05);
        rail.translate(leafX, railY, 0.04);
        cafeShutterParts.push(rail);
      }
      for (let s = -2; s <= 2; s += 1) {
        const slat = new THREE.BoxGeometry(0.58, 0.045, 0.085);
        slat.rotateX(-0.5);
        slat.translate(leafX, s * 0.19, 0.05);
        cafeShutterParts.push(slat);
      }
    }
    const cafeShutterBase = mergeAndDisposeParts(cafeShutterParts, { keepUv: false });

    const cafeWinPlacements: Array<{ x: number; z: number; rotY: number }> = [
      { x: 14.3, z: maxZ + 0.03, rotY: 0 },
      { x: 22.7, z: maxZ + 0.03, rotY: 0 },
      { x: minX - 0.03, z: -15.6, rotY: -Math.PI / 2 },
      { x: maxX + 0.03, z: -15.6, rotY: Math.PI / 2 },
    ];
    for (let w = 0; w < cafeWinPlacements.length; w += 1) {
      const wp = cafeWinPlacements[w];
      dummy.position.set(wp.x, floorY + 1.65, wp.z);
      dummy.rotation.set(0, wp.rotY, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      pushTransformedPart(extDarkWoodParts, cafeWinFrameBase, dummy.matrix);
      pushTransformedPart(extTealParts, cafeShutterBase, dummy.matrix);
    }
    cafeWinFrameBase.dispose();
    cafeShutterBase.dispose();

    const ceilingSlabPart = new THREE.BoxGeometry(13.2, 0.24, 11.0);
    ceilingSlabPart.translate(cx, ceilingY + 0.12, cz);
    extDarkWoodParts.push(ceilingSlabPart);

    const braceBase = new THREE.BoxGeometry(0.1, 0.09, 1.4);
    for (const bx of [13.2, 16.2, 20.8, 23.8]) {
      dummy.position.set(bx, doorTopY - 0.28, maxZ + 0.65);
      dummy.rotation.set(-0.42, 0, 0);
      dummy.updateMatrix();
      pushTransformedPart(extDarkWoodParts, braceBase, dummy.matrix);
    }
    braceBase.dispose();

    const extDarkWoodMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(extDarkWoodParts, { keepUv: true })),
      darkWoodMat,
    );
    extDarkWoodMesh.castShadow = true;
    extDarkWoodMesh.receiveShadow = true;
    cafe.add(extDarkWoodMesh);

    const cafeValancePart = new THREE.BoxGeometry(12.24, 0.18, 0.08);
    cafeValancePart.translate(cx, doorTopY - 0.14, maxZ + 1.84);
    extTealParts.push(cafeValancePart);

    const signPart = new THREE.BoxGeometry(5.2, 0.76, 0.16);
    signPart.translate(cx, doorTopY + 0.56, maxZ + 0.14);
    extTealParts.push(signPart);

    const extTealMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(extTealParts, { keepUv: false })),
      tealTrimMat,
    );
    extTealMesh.castShadow = false;
    cafe.add(extTealMesh);

    // Pitched Roof + Front Awning merged into 1 roofClayMat mesh
    const roofAwningParts: THREE.BufferGeometry[] = [];
    const roofCone = new THREE.ConeGeometry(9.2, 2.15, 4);
    roofCone.rotateY(Math.PI / 4);
    roofCone.scale(1.06, 1, 0.88);
    roofCone.translate(cx, ceilingY + 1.25, cz);
    roofAwningParts.push(roofCone);

    const awningPart = new THREE.BoxGeometry(12.2, 0.12, 1.9);
    awningPart.rotateX(0.16);
    awningPart.translate(cx, doorTopY + 0.08, maxZ + 0.92);
    roofAwningParts.push(awningPart);

    const cafeRoofMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(roofAwningParts, { keepUv: false })),
      roofClayMat,
    );
    cafeRoofMesh.castShadow = true;
    cafeRoofMesh.receiveShadow = true;
    cafe.add(cafeRoofMesh);

    const cafeCeilingMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf1e5cf,
        emissive: 0xffe4bc,
        emissiveIntensity: 0.16,
        roughness: 0.92,
        metalness: 0.0,
        envMapIntensity: 0.03,
        side: THREE.DoubleSide,
      }),
    );
    this.cafeCeilingMat = cafeCeilingMat;
    const cafeCeilingGeo = this.trackGeo(new THREE.PlaneGeometry(12.12, 9.92));
    cafeCeilingGeo.rotateX(Math.PI / 2);
    const cafeCeilingMesh = new THREE.Mesh(cafeCeilingGeo, cafeCeilingMat);
    cafeCeilingMesh.name = 'KopiCafeInteriorCeiling';
    cafeCeilingMesh.position.set(cx, ceilingY - 0.015, cz);
    cafeCeilingMesh.castShadow = false;
    cafeCeilingMesh.receiveShadow = false;
    cafe.add(cafeCeilingMesh);

    const cafeFaceMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: textures.signKopiCafe,
        emissive: 0xffdfa6,
        emissiveMap: textures.signKopiCafe,
        emissiveIntensity: 0,
        roughness: 0.8,
        metalness: 0.06,
        envMapIntensity: 0.03,
      }),
    );
    this.signboardMats.push(cafeFaceMat);
    const cafeFaceGeo = this.trackGeo(new THREE.PlaneGeometry(5.04, 0.66));
    const cafeFace = new THREE.Mesh(cafeFaceGeo, cafeFaceMat);
    cafeFace.position.set(cx, doorTopY + 0.56, maxZ + 0.235);
    cafe.add(cafeFace);

    this.acMounts.push({
      x: minX - 0.02,
      y: floorY + 2.5,
      z: -19.0,
      yaw: -Math.PI / 2,
    });

    collisionWorld.addCameraBox(
      minX - 0.35,
      ceilingY - 0.04,
      minZ - 0.35,
      maxX + 0.35,
      ceilingY + 2.4,
      maxZ + 0.35,
    );
    collisionWorld.addCameraBox(
      minX + 0.2,
      doorTopY - 0.1,
      maxZ,
      maxX - 0.2,
      doorTopY + 0.45,
      maxZ + 1.95,
    );

    // Distance-Culled Interior & Patio Props (with full colliders on counter, tables & ALL stools!)
    const cafeInteriorGroup = new THREE.Group();
    cafeInteriorGroup.name = 'KopiCafeInterior';

    const intDarkWoodParts: THREE.BufferGeometry[] = [];
    const intTimberParts: THREE.BufferGeometry[] = [];
    const intTealParts: THREE.BufferGeometry[] = [];
    const intBulbParts: THREE.BufferGeometry[] = [];

    const counterPart = new THREE.BoxGeometry(5.4, 1.04, 1.05);
    counterPart.translate(20.6, floorY + 0.52, -19.6);
    intDarkWoodParts.push(counterPart);
    collisionWorld.addBox3(17.84, floorY, -20.18, 23.36, floorY + 1.45, -19.02, false);

    const espressoGeo = this.trackGeo(new THREE.BoxGeometry(0.95, 0.52, 0.58));
    const espresso = new THREE.Mesh(espressoGeo, steelMat);
    espresso.position.set(21.4, floorY + 1.3, -19.6);
    cafeInteriorGroup.add(espresso);

    const chalkboardGeo = this.trackGeo(new THREE.BoxGeometry(3.4, 1.45, 0.08));
    const chalkboard = new THREE.Mesh(chalkboardGeo, chalkboardMat);
    chalkboard.position.set(20.6, floorY + 2.15, minZ + wallT + 0.06);
    cafeInteriorGroup.add(chalkboard);

    const tableTopBase = new THREE.CylinderGeometry(0.62, 0.62, 0.08, 12);
    const tableLegBase = new THREE.CylinderGeometry(0.08, 0.12, 0.72, 8);
    const stoolBase = new THREE.CylinderGeometry(0.21, 0.18, 0.46, 8);

    const indoorTables: Array<[number, number]> = [
      [14.5, -14.6],
      [14.5, -18.5],
      [22.4, -14.8],
    ];
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(1);
    for (let t = 0; t < indoorTables.length; t += 1) {
      const [tx, tz] = indoorTables[t];
      dummy.position.set(tx, floorY + 0.36, tz);
      dummy.updateMatrix();
      pushTransformedPart(intDarkWoodParts, tableLegBase, dummy.matrix);

      dummy.position.set(tx, floorY + 0.74, tz);
      dummy.updateMatrix();
      pushTransformedPart(intTimberParts, tableTopBase, dummy.matrix);
      collisionWorld.addCircle(tx, tz, 0.68);

      for (const szOff of [-0.88, 0.88]) {
        dummy.position.set(tx, floorY + 0.23, tz + szOff);
        dummy.updateMatrix();
        pushTransformedPart(intTealParts, stoolBase, dummy.matrix);
        collisionWorld.addCircle(tx, tz + szOff, 0.25);

        this.seatAnchors.push({
          id: `cafe_indoor_stool_${t}_${szOff < 0 ? 'n' : 's'}`,
          label: 'Café Stool',
          x: tx,
          y: floorY + 0.46,
          z: tz + szOff,
          yaw: szOff < 0 ? 0 : Math.PI,
          standBackward: true,
        });
      }
    }

    // Two matching Kopi Café outdoor patio stools flanking the patio umbrella table
    for (const pxOff of [-0.92, 0.92]) {
      dummy.position.set(patioTableX + pxOff, floorY + 0.23, patioTableZ);
      dummy.updateMatrix();
      pushTransformedPart(intTealParts, stoolBase, dummy.matrix);
      collisionWorld.addCircle(patioTableX + pxOff, patioTableZ, 0.25);

      this.seatAnchors.push({
        id: `cafe_patio_stool_${pxOff < 0 ? 'w' : 'e'}`,
        label: 'Café Patio Stool',
        x: patioTableX + pxOff,
        y: floorY + 0.46,
        z: patioTableZ,
        yaw: pxOff < 0 ? Math.PI / 2 : -Math.PI / 2,
        standBackward: true,
      });
    }
    stoolBase.dispose();

    // Outdoor Patio Umbrella Table
    dummy.position.set(patioTableX, floorY + 0.36, patioTableZ);
    dummy.updateMatrix();
    pushTransformedPart(intDarkWoodParts, tableLegBase, dummy.matrix);
    tableLegBase.dispose();

    dummy.position.set(patioTableX, floorY + 0.74, patioTableZ);
    dummy.updateMatrix();
    pushTransformedPart(intTimberParts, tableTopBase, dummy.matrix);
    tableTopBase.dispose();
    collisionWorld.addCircle(patioTableX, patioTableZ, 0.72);

    const umbPolePart = new THREE.CylinderGeometry(0.035, 0.04, 2.35, 6);
    umbPolePart.translate(patioTableX, floorY + 1.4, patioTableZ);
    intDarkWoodParts.push(umbPolePart);

    // 3 Warm Hanging Pendant Lamps + Soft Floor Glow Quads
    const cordBase = new THREE.CylinderGeometry(0.015, 0.015, 0.85, 5);
    const shadeBase = new THREE.ConeGeometry(0.28, 0.22, 8);
    const bulbBase = new THREE.SphereGeometry(0.11, 8, 6);
    const pendantCoords: Array<[number, number]> = [
      [15.2, -16.2],
      [20.6, -19.2],
      [21.2, -14.6],
    ];
    for (let p = 0; p < pendantCoords.length; p += 1) {
      const [px, pz] = pendantCoords[p];
      dummy.position.set(px, ceilingY - 0.42, pz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      pushTransformedPart(intDarkWoodParts, cordBase, dummy.matrix);

      dummy.position.set(px, ceilingY - 0.86, pz);
      dummy.updateMatrix();
      pushTransformedPart(intTealParts, shadeBase, dummy.matrix);

      dummy.position.set(px, ceilingY - 0.96, pz);
      dummy.updateMatrix();
      pushTransformedPart(intBulbParts, bulbBase, dummy.matrix);

      dummy.position.set(px, floorY + 0.025, pz);
      dummy.scale.set(5.4, 1, 5.4);
      dummy.updateMatrix();
      this.interiorGlowMatrices.push(dummy.matrix.clone());
    }
    cordBase.dispose();
    shadeBase.dispose();
    bulbBase.dispose();

    const intDarkWoodMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(intDarkWoodParts, { keepUv: true })),
      darkWoodMat,
    );
    intDarkWoodMesh.castShadow = false;
    intDarkWoodMesh.receiveShadow = false;
    cafeInteriorGroup.add(intDarkWoodMesh);

    const intTimberMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(intTimberParts, { keepUv: true })),
      timberFloorMat,
    );
    intTimberMesh.castShadow = false;
    intTimberMesh.receiveShadow = false;
    cafeInteriorGroup.add(intTimberMesh);

    const intTealMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(intTealParts, { keepUv: false })),
      tealTrimMat,
    );
    cafeInteriorGroup.add(intTealMesh);

    const intBulbsMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(intBulbParts, { keepUv: false })),
      this.indoorLampMat,
    );
    cafeInteriorGroup.add(intBulbsMesh);

    cafe.add(cafeInteriorGroup);
    this.registerDistanceCull(cafeInteriorGroup, 18.5, -15.5, MICRO_CULL_DIST + 9);

    this.roofShelters.push(
      {
        id: 'kopi_cafe_main',
        minX: 12.0,
        maxX: 25.0,
        minZ: -21.9,
        maxZ: -11.1,
        minY: 2.0,
        roofY: 6.0,
      },
      {
        id: 'kopi_cafe_awning',
        minX: 12.4,
        maxX: 24.6,
        minZ: -11.1,
        maxZ: -9.45,
        minY: 2.0,
        roofY: 4.9,
      },
      {
        id: 'kopi_cafe_umbrella',
        minX: 21.6,
        maxX: 24.0,
        minZ: -9.8,
        maxZ: -7.4,
        minY: 2.0,
        roofY: 4.7,
      },
    );

    this.wetSurfaces.push({
      material: roofClayMat,
      dryRoughness: 0.8,
      wetRoughness: 0.42,
      dryMetalness: 0.0,
      wetMetalness: 0.04,
      dryEnvMapIntensity: 0.03,
      wetEnvMapIntensity: 0.1,
      dryColorHex: 0x994a36,
      wetColorHex: 0x703425,
    });

    this.group.add(cafe);
  }

  private buildShophouses(
    collisionWorld: CollisionWorld,
    textures: ProceduralTextureLibrary,
  ): void {
    const wallBatchMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: textures.plasterWeathered.map,
        roughnessMap: textures.plasterWeathered.roughnessMap,
        roughness: 0.95,
        envMapIntensity: 0.03,
        vertexColors: true,
      }),
    );

    const trimBatchMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughnessMap: textures.sidewalk.roughnessMap,
        roughness: 0.94,
        envMapIntensity: 0.03,
        vertexColors: true,
      }),
    );

    const roofBatchMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.82,
        envMapIntensity: 0.03,
        vertexColors: true,
      }),
    );

    const shutterBatchMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.85,
        envMapIntensity: 0.03,
        vertexColors: true,
      }),
    );

    const darkInteriorMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1b191d,
        roughness: 0.95,
        envMapIntensity: 0.03,
      }),
    );

    const vineMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3c5d30,
        roughness: 0.9,
        envMapIntensity: 0.03,
      }),
    );

    // Reusable base window frame & louvered shutter leaf geometries
    const winFrameParts: THREE.BufferGeometry[] = [];
    const lintelPart = new THREE.BoxGeometry(0.16, 0.11, 1.18);
    lintelPart.translate(0, 0.58, 0);
    winFrameParts.push(lintelPart);
    const sillPart = new THREE.BoxGeometry(0.22, 0.11, 1.26);
    sillPart.translate(0.03, -0.58, 0);
    winFrameParts.push(sillPart);
    for (const sz of [-0.54, 0.54]) {
      const jamb = new THREE.BoxGeometry(0.14, 1.12, 0.1);
      jamb.translate(0, 0, sz);
      winFrameParts.push(jamb);
    }
    const winFrameBase = mergeAndDisposeParts(winFrameParts, { keepUv: false });

    const shutterLeafParts: THREE.BufferGeometry[] = [];
    for (const stileZ of [-0.205, 0.205]) {
      const stile = new THREE.BoxGeometry(0.045, 1.04, 0.055);
      stile.translate(0, 0, stileZ);
      shutterLeafParts.push(stile);
    }
    for (const railY of [-0.48, 0.48]) {
      const rail = new THREE.BoxGeometry(0.045, 0.065, 0.45);
      rail.translate(0, railY, 0);
      shutterLeafParts.push(rail);
    }
    for (let s = -2; s <= 2; s += 1) {
      const slat = new THREE.BoxGeometry(0.078, 0.042, 0.36);
      slat.rotateZ(0.45);
      slat.translate(0.01, s * 0.17, 0);
      shutterLeafParts.push(slat);
    }
    const shutterLeafBase = mergeAndDisposeParts(shutterLeafParts, { keepUv: false });

    const corbelBase = new THREE.BoxGeometry(0.56, 0.08, 0.09);
    const litPaneBase = new THREE.BoxGeometry(0.08, 0.94, 0.88);
    const postBase = new THREE.BoxGeometry(0.18, 2.68, 0.18);
    const doorBase = new THREE.BoxGeometry(0.18, 2.15, 1.3);
    const signBackBase = new THREE.BoxGeometry(0.14, 0.58, 3.6);
    const signFaceGeo = this.trackGeo(new THREE.PlaneGeometry(3.44, 0.48));
    signFaceGeo.rotateY(Math.PI / 2);

    // Macro batches across all 6 shophouses (always visible -> 5 draw calls total!)
    const macroWallParts: THREE.BufferGeometry[] = [];
    const macroRoofParts: THREE.BufferGeometry[] = [];
    const macroTrimParts: THREE.BufferGeometry[] = [];
    const macroDarkParts: THREE.BufferGeometry[] = [];
    const macroVineParts: THREE.BufferGeometry[] = [];

    // Regional micro batches (culled beyond 95m)
    const microRegions: Record<
      ShophouseSpec['cullRegion'],
      {
        cx: number;
        cz: number;
        maxDist: number;
        frameParts: THREE.BufferGeometry[];
        shutterParts: THREE.BufferGeometry[];
      }
    > = {
      south: { cx: 0, cz: 47, maxDist: MICRO_CULL_DIST + 16, frameParts: [], shutterParts: [] },
      north: { cx: 0, cz: -37, maxDist: MICRO_CULL_DIST + 16, frameParts: [], shutterParts: [] },
      avenue: { cx: 2, cz: 0, maxDist: MICRO_CULL_DIST + 42, frameParts: [], shutterParts: [] },
    };

    const houseMatrix = new THREE.Matrix4();
    const localDummy = new THREE.Object3D();
    const combinedMat = new THREE.Matrix4();
    const spillDummy = new THREE.Object3D();

    for (let i = 0; i < SHOPHOUSE_SPECS.length; i += 1) {
      const s = SHOPHOUSE_SPECS[i];
      const baseY = TOWN_ELEVATION - 0.12;
      const storyH = 2.95;
      const totalH = s.stories * storyH;
      const region = microRegions[s.cullRegion];

      localDummy.position.set(s.cx, baseY, s.cz);
      localDummy.rotation.set(0, s.yaw, 0);
      localDummy.scale.setScalar(1);
      localDummy.updateMatrix();
      houseMatrix.copy(localDummy.matrix);

      const cosR = Math.cos(s.yaw);
      const sinR = Math.sin(s.yaw);
      const toWorldX = (lx: number, lz: number): number => s.cx + lx * cosR + lz * sinR;
      const toWorldZ = (lx: number, lz: number): number => s.cz - lx * sinR + lz * cosR;

      const pushLocal = (
        bucket: THREE.BufferGeometry[],
        base: THREE.BufferGeometry,
        lx: number,
        ly: number,
        lz: number,
        rx = 0,
        ry = 0,
        rz = 0,
        sx = 1,
        sy = 1,
        sz = 1,
        colorHex?: number,
      ): void => {
        localDummy.position.set(lx, ly, lz);
        localDummy.rotation.set(rx, ry, rz);
        localDummy.scale.set(sx, sy, sz);
        localDummy.updateMatrix();
        combinedMat.multiplyMatrices(houseMatrix, localDummy.matrix);
        pushTransformedPart(bucket, base, combinedMat, colorHex);
      };

      // Plinth & main walls
      const plinthGeo = new THREE.BoxGeometry(s.widthDepth + 0.35, 0.35, s.frontSpan + 0.35);
      pushLocal(macroTrimParts, plinthGeo, 0, 0.18, 0, 0, 0, 0, 1, 1, 1, s.trimColor);
      plinthGeo.dispose();

      const bodyGeo = new THREE.BoxGeometry(s.widthDepth, totalH, s.frontSpan);
      pushLocal(macroWallParts, bodyGeo, 0, 0.25 + totalH * 0.5, 0, 0, 0, 0, 1, 1, 1, s.wallColor);
      bodyGeo.dispose();

      // Pitched roof + veranda awning
      const roofGeo = new THREE.ConeGeometry(Math.max(s.widthDepth, s.frontSpan) * 0.74, 2.0, 4);
      roofGeo.rotateY(Math.PI / 4);
      pushLocal(
        macroRoofParts,
        roofGeo,
        0,
        0.25 + totalH + 0.92,
        0,
        0,
        0,
        0,
        (s.widthDepth + 0.9) / Math.max(s.widthDepth, s.frontSpan),
        1,
        (s.frontSpan + 0.9) / Math.max(s.widthDepth, s.frontSpan),
        s.roofColor,
      );
      roofGeo.dispose();

      const frontX = s.widthDepth * 0.5;
      const awningDepth = 1.65;
      const awningGeo = new THREE.BoxGeometry(awningDepth, 0.14, s.frontSpan + 0.2);
      pushLocal(
        macroRoofParts,
        awningGeo,
        frontX + awningDepth * 0.5,
        2.75,
        0,
        0,
        0,
        -0.14,
        1,
        1,
        1,
        s.roofColor,
      );
      awningGeo.dispose();

      const valanceGeo = new THREE.BoxGeometry(0.08, 0.17, s.frontSpan + 0.24);
      pushLocal(
        macroTrimParts,
        valanceGeo,
        frontX + awningDepth - 0.02,
        2.57,
        0,
        0,
        0,
        0,
        1,
        1,
        1,
        s.trimColor,
      );
      valanceGeo.dispose();

      const postLocalX = frontX + (awningDepth - 0.18);
      for (const pz of [-s.frontSpan * 0.42, 0, s.frontSpan * 0.42]) {
        pushLocal(macroTrimParts, postBase, postLocalX, 1.45, pz, 0, 0, 0, 1, 1, 1, s.trimColor);
        pushLocal(
          region.frameParts,
          corbelBase,
          postLocalX - 0.2,
          2.42,
          pz,
          0,
          0,
          0.65,
          1,
          1,
          1,
          s.trimColor,
        );
        collisionWorld.addCircle(toWorldX(postLocalX, pz), toWorldZ(postLocalX, pz), 0.18);
      }

      pushLocal(macroDarkParts, doorBase, frontX + 0.02, 1.32, 0);

      const addDetailedWindow = (wy: number, wz: number, isLit: boolean, paneSeed: number): void => {
        pushLocal(
          region.frameParts,
          winFrameBase,
          frontX + 0.055,
          wy,
          wz,
          0,
          0,
          0,
          1,
          1,
          1,
          s.trimColor,
        );

        if (isLit) {
          const targetLitParts = paneSeed % 2 === 0 ? this.litWarmParts : this.litAmberParts;
          pushLocal(targetLitParts, litPaneBase, frontX + 0.045, wy, wz);

          for (const dir of [-1, 1] as const) {
            pushLocal(
              region.shutterParts,
              shutterLeafBase,
              frontX + 0.1,
              wy,
              wz + dir * 0.76,
              0,
              dir * -0.25,
              0,
              1,
              1,
              1,
              s.shutterColor,
            );
          }
        } else {
          pushLocal(macroDarkParts, litPaneBase, frontX + 0.02, wy, wz);
          for (const dir of [-1, 1] as const) {
            pushLocal(
              region.shutterParts,
              shutterLeafBase,
              frontX + 0.065,
              wy,
              wz + dir * 0.235,
              0,
              0,
              0,
              1,
              1,
              1,
              s.shutterColor,
            );
          }
        }
      };

      const groundOffsets = [-s.frontSpan * 0.27, s.frontSpan * 0.27];
      for (let wIdx = 0; wIdx < groundOffsets.length; wIdx += 1) {
        const wz = groundOffsets[wIdx];
        const isLit = s.litGroundWindowIndex === wIdx;
        addDetailedWindow(1.65, wz, isLit, i);

        if (isLit) {
          spillDummy.position.set(
            toWorldX(frontX + 0.85, wz),
            STREET_BOUNDS.sidewalkY + 0.052,
            toWorldZ(frontX + 0.85, wz),
          );
          spillDummy.rotation.set(0, 0, 0);
          spillDummy.scale.set(2.2, 1, 2.4);
          spillDummy.updateMatrix();
          this.windowSpillMatrices.push(spillDummy.matrix.clone());
        }
      }

      // Signboard backing (batched) + distance-culled textured faceplate
      pushLocal(macroTrimParts, signBackBase, frontX + 0.1, 2.98, 0, 0, 0, 0, 1, 1, 1, s.signColor);

      const signTex = textures.shophouseSigns[s.signIndex % textures.shophouseSigns.length];
      const signFaceMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          map: signTex,
          emissive: 0xffdfa6,
          emissiveMap: signTex,
          emissiveIntensity: 0,
          roughness: 0.8,
          metalness: 0.05,
          envMapIntensity: 0.03,
        }),
      );
      this.signboardMats.push(signFaceMat);
      const signFace = new THREE.Mesh(signFaceGeo, signFaceMat);
      signFace.position.set(
        toWorldX(frontX + 0.185, 0),
        baseY + 2.98,
        toWorldZ(frontX + 0.185, 0),
      );
      signFace.rotation.y = s.yaw;
      this.group.add(signFace);
      this.registerDistanceCull(signFace, s.cx, s.cz, MICRO_CULL_DIST);

      if (s.stories === 2) {
        const upperOffsets = [-s.frontSpan * 0.28, 0, s.frontSpan * 0.28];
        for (let wIdx = 0; wIdx < upperOffsets.length; wIdx += 1) {
          const wz = upperOffsets[wIdx];
          const isLit = s.litUpperWindowIndex === wIdx;
          addDetailedWindow(4.45, wz, isLit, i + wIdx);
        }

        if (s.hasBalcony) {
          const railSpan = s.frontSpan * 0.85;
          const railParts: THREE.BufferGeometry[] = [];
          const topBar = new THREE.BoxGeometry(0.12, 0.08, railSpan);
          topBar.translate(0, 0.34, 0);
          railParts.push(topBar);
          const botBar = new THREE.BoxGeometry(0.12, 0.08, railSpan);
          botBar.translate(0, -0.32, 0);
          railParts.push(botBar);
          const balusterCount = 9;
          for (let b = 0; b < balusterCount; b += 1) {
            const bz = THREE.MathUtils.lerp(-railSpan * 0.48, railSpan * 0.48, b / (balusterCount - 1));
            const post = new THREE.BoxGeometry(0.07, 0.62, 0.07);
            post.translate(0, 0.01, bz);
            railParts.push(post);
          }
          const railGeo = mergeAndDisposeParts(railParts, { keepUv: false });
          pushLocal(
            macroTrimParts,
            railGeo,
            frontX + (awningDepth - 0.16),
            3.35,
            0,
            0,
            0,
            0,
            1,
            1,
            1,
            s.trimColor,
          );
          railGeo.dispose();
        }
      }

      const vineGeo = new THREE.BoxGeometry(0.18, 1.6 + (i % 2) * 0.9, 1.8);
      pushLocal(macroVineParts, vineGeo, frontX + 0.04, 1.0, s.frontSpan * 0.34);
      vineGeo.dispose();

      // Exterior wall-mounted AC condenser locations
      this.acMounts.push({
        x: toWorldX(0.6, s.frontSpan * 0.5 + 0.02),
        y: baseY + 2.35,
        z: toWorldZ(0.6, s.frontSpan * 0.5 + 0.02),
        yaw: s.yaw,
      });
      if (s.stories === 2) {
        this.acMounts.push({
          x: toWorldX(-0.8, -s.frontSpan * 0.5 - 0.02),
          y: baseY + 4.15,
          z: toWorldZ(-0.8, -s.frontSpan * 0.5 - 0.02),
          yaw: s.yaw + Math.PI,
        });
      }

      collisionWorld.addBox(s.cx, s.cz, s.widthDepth, s.frontSpan, s.yaw);

      const isZRotated = Math.abs(sinR) > 0.5;
      const halfWorldX = (isZRotated ? s.frontSpan : s.widthDepth) * 0.5;
      const halfWorldZ = (isZRotated ? s.widthDepth : s.frontSpan) * 0.5;
      collisionWorld.addCameraBox(
        s.cx - halfWorldX,
        baseY,
        s.cz - halfWorldZ,
        s.cx + halfWorldX,
        baseY + 0.25 + totalH + 2.0,
        s.cz + halfWorldZ,
      );

      const awningCenterWorldX = toWorldX(frontX + awningDepth * 0.5, 0);
      const awningCenterWorldZ = toWorldZ(frontX + awningDepth * 0.5, 0);
      const awningHalfX = (isZRotated ? s.frontSpan + 0.2 : awningDepth) * 0.5;
      const awningHalfZ = (isZRotated ? awningDepth : s.frontSpan + 0.2) * 0.5;
      const awningTopY = s.stories === 2 && s.hasBalcony ? baseY + 3.8 : baseY + 3.0;
      collisionWorld.addCameraBox(
        awningCenterWorldX - awningHalfX,
        baseY + 2.45,
        awningCenterWorldZ - awningHalfZ,
        awningCenterWorldX + awningHalfX,
        awningTopY,
        awningCenterWorldZ + awningHalfZ,
      );

      this.roofShelters.push(
        {
          id: `${s.name}_main`,
          minX: s.cx - halfWorldX - 0.15,
          maxX: s.cx + halfWorldX + 0.15,
          minZ: s.cz - halfWorldZ - 0.15,
          maxZ: s.cz + halfWorldZ + 0.15,
          minY: baseY,
          roofY: baseY + 0.25 + totalH + 1.2,
        },
        {
          id: `${s.name}_veranda`,
          minX: awningCenterWorldX - awningHalfX - 0.1,
          maxX: awningCenterWorldX + awningHalfX + 0.1,
          minZ: awningCenterWorldZ - awningHalfZ - 0.1,
          maxZ: awningCenterWorldZ + awningHalfZ + 0.1,
          minY: baseY,
          roofY: baseY + 2.65,
        },
      );
    }

    winFrameBase.dispose();
    shutterLeafBase.dispose();
    corbelBase.dispose();
    litPaneBase.dispose();
    postBase.dispose();
    doorBase.dispose();
    signBackBase.dispose();

    const wallsMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(macroWallParts, { keepUv: true, keepColor: true })),
      wallBatchMat,
    );
    wallsMesh.name = 'ShophouseWallsBatch';
    wallsMesh.castShadow = true;
    wallsMesh.receiveShadow = true;
    this.group.add(wallsMesh);

    const roofsMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(macroRoofParts, { keepUv: false, keepColor: true })),
      roofBatchMat,
    );
    roofsMesh.name = 'ShophouseRoofsAwningsBatch';
    roofsMesh.castShadow = true;
    roofsMesh.receiveShadow = true;
    this.group.add(roofsMesh);

    this.wetSurfaces.push({
      material: roofBatchMat,
      dryRoughness: 0.82,
      wetRoughness: 0.4,
      dryMetalness: 0.0,
      wetMetalness: 0.05,
      dryEnvMapIntensity: 0.03,
      wetEnvMapIntensity: 0.14,
      dryColorHex: 0xffffff,
      wetColorHex: 0xa6a29e,
    });

    const trimMacroMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(macroTrimParts, { keepUv: true, keepColor: true })),
      trimBatchMat,
    );
    trimMacroMesh.name = 'ShophouseTrimMacroBatch';
    trimMacroMesh.castShadow = true;
    trimMacroMesh.receiveShadow = true;
    this.group.add(trimMacroMesh);

    const darkDoorsMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(macroDarkParts, { keepUv: false })),
      darkInteriorMat,
    );
    darkDoorsMesh.name = 'ShophouseDarkDoorsBatch';
    this.group.add(darkDoorsMesh);

    const vinesMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(macroVineParts, { keepUv: false })),
      vineMat,
    );
    vinesMesh.name = 'ShophouseVinesBatch';
    vinesMesh.castShadow = false;
    vinesMesh.receiveShadow = false;
    this.group.add(vinesMesh);

    // Distance-culled regional micro batches (frames, corbels & louvered shutters)
    for (const key of ['south', 'north', 'avenue'] as const) {
      const reg = microRegions[key];
      const microGroup = new THREE.Group();
      microGroup.name = `ShophouseMicro_${key}`;

      if (reg.frameParts.length > 0) {
        const framesMesh = new THREE.Mesh(
          this.trackGeo(mergeAndDisposeParts(reg.frameParts, { keepUv: false, keepColor: true })),
          trimBatchMat,
        );
        microGroup.add(framesMesh);
      }

      if (reg.shutterParts.length > 0) {
        const shuttersMesh = new THREE.Mesh(
          this.trackGeo(mergeAndDisposeParts(reg.shutterParts, { keepUv: false, keepColor: true })),
          shutterBatchMat,
        );
        microGroup.add(shuttersMesh);
      }

      this.group.add(microGroup);
      this.registerDistanceCull(microGroup, reg.cx, reg.cz, reg.maxDist);
    }
  }

  private buildTownUrbanDetails(
    collisionWorld: CollisionWorld,
    textures: ProceduralTextureLibrary,
  ): void {
    const dummy = new THREE.Object3D();

    // 1. Instanced Exterior Wall-Mounted AC Condenser Boxes (culled > 95m from town edge)
    if (this.acMounts.length > 0) {
      const acMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xd0cec4,
          roughness: 0.68,
          metalness: 0.22,
          envMapIntensity: 0.12,
        }),
      );
      const acGrilleMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: 0x202428,
          roughness: 0.74,
          metalness: 0.3,
          envMapIntensity: 0.12,
        }),
      );

      const casingParts: THREE.BufferGeometry[] = [];
      const body = new THREE.BoxGeometry(0.78, 0.54, 0.34);
      body.translate(0, 0, 0.17);
      casingParts.push(body);
      for (const bx of [-0.26, 0.26]) {
        const arm = new THREE.BoxGeometry(0.055, 0.06, 0.3);
        arm.translate(bx, -0.3, 0.15);
        casingParts.push(arm);
        const wallPlate = new THREE.BoxGeometry(0.055, 0.24, 0.035);
        wallPlate.translate(bx, -0.39, 0.018);
        casingParts.push(wallPlate);
      }
      const pipe = new THREE.CylinderGeometry(0.024, 0.024, 0.62, 6);
      pipe.translate(0.41, -0.22, 0.05);
      casingParts.push(pipe);
      const acCasingGeo = this.trackGeo(mergeAndDisposeParts(casingParts, { keepUv: false }));

      const grilleParts: THREE.BufferGeometry[] = [];
      const fanDisc = new THREE.CylinderGeometry(0.185, 0.185, 0.025, 12);
      fanDisc.rotateX(Math.PI / 2);
      fanDisc.translate(-0.11, 0, 0.348);
      grilleParts.push(fanDisc);
      for (let s = -1; s <= 1; s += 1) {
        const louver = new THREE.BoxGeometry(0.22, 0.035, 0.022);
        louver.translate(0.22, s * 0.1, 0.348);
        grilleParts.push(louver);
      }
      const acGrilleGeo = this.trackGeo(mergeAndDisposeParts(grilleParts, { keepUv: false }));

      const acCasings = new THREE.InstancedMesh(acCasingGeo, acMat, this.acMounts.length);
      acCasings.name = 'InstancedAcCondensers';
      acCasings.castShadow = false;
      acCasings.receiveShadow = false;

      const acGrilles = new THREE.InstancedMesh(acGrilleGeo, acGrilleMat, this.acMounts.length);
      acGrilles.name = 'InstancedAcGrilles';

      for (let i = 0; i < this.acMounts.length; i += 1) {
        const m = this.acMounts[i];
        dummy.position.set(m.x, m.y, m.z);
        dummy.rotation.set(0, m.yaw, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        acCasings.setMatrixAt(i, dummy.matrix);
        acGrilles.setMatrixAt(i, dummy.matrix);
      }
      acCasings.instanceMatrix.needsUpdate = true;
      acGrilles.instanceMatrix.needsUpdate = true;
      acCasings.computeBoundingBox();
      acCasings.computeBoundingSphere();
      acGrilles.computeBoundingBox();
      acGrilles.computeBoundingSphere();
      this.instancedMeshes.push(acCasings, acGrilles);
      this.group.add(acCasings, acGrilles);

      this.registerDistanceCull(acCasings, 0, 4, MICRO_CULL_DIST + 46);
      this.registerDistanceCull(acGrilles, 0, 4, MICRO_CULL_DIST + 46);
    }

    // 2. Instanced Tropical Park Benches (split Town vs Pier for clean distance culling)
    const benchWoodMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x875f3d,
        map: textures.pierTimber.map,
        roughnessMap: textures.pierTimber.roughnessMap,
        roughness: 0.96,
        envMapIntensity: 0.05,
      }),
    );
    const benchIronMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x24292e,
        roughness: 0.6,
        metalness: 0.45,
        envMapIntensity: 0.05,
      }),
    );

    const benchWoodParts: THREE.BufferGeometry[] = [];
    for (const sz of [-0.14, 0.0, 0.14]) {
      const plank = new THREE.BoxGeometry(1.74, 0.045, 0.11);
      plank.translate(0, 0.44, sz);
      benchWoodParts.push(plank);
    }
    for (const [by, bz] of [
      [0.64, -0.25],
      [0.78, -0.29],
    ] as const) {
      const slat = new THREE.BoxGeometry(1.74, 0.11, 0.045);
      slat.rotateX(-0.22);
      slat.translate(0, by, bz);
      benchWoodParts.push(slat);
    }
    const benchWoodGeo = this.trackGeo(mergeAndDisposeParts(benchWoodParts, { keepUv: true }));

    const benchIronParts: THREE.BufferGeometry[] = [];
    for (const lx of [-0.74, 0.74]) {
      const frontLeg = new THREE.BoxGeometry(0.06, 0.44, 0.06);
      frontLeg.translate(lx, 0.22, 0.18);
      benchIronParts.push(frontLeg);
      const backLeg = new THREE.BoxGeometry(0.06, 0.82, 0.06);
      backLeg.rotateX(-0.14);
      backLeg.translate(lx, 0.4, -0.22);
      benchIronParts.push(backLeg);
      const seatBar = new THREE.BoxGeometry(0.06, 0.05, 0.44);
      seatBar.translate(lx, 0.405, -0.02);
      benchIronParts.push(seatBar);
      const armRest = new THREE.BoxGeometry(0.065, 0.045, 0.42);
      armRest.translate(lx, 0.61, 0.0);
      benchIronParts.push(armRest);
      const armPost = new THREE.BoxGeometry(0.045, 0.19, 0.045);
      armPost.translate(lx, 0.515, 0.16);
      benchIronParts.push(armPost);
    }
    const benchIronGeo = this.trackGeo(mergeAndDisposeParts(benchIronParts, { keepUv: false }));

    const buildBenchBatch = (
      name: string,
      items: Array<{ x: number; y: number; z: number; yaw: number; label?: string }>,
      cullCx: number,
      cullCz: number,
      cullDist: number,
    ): void => {
      if (items.length === 0) return;
      const woodInst = new THREE.InstancedMesh(benchWoodGeo, benchWoodMat, items.length);
      woodInst.name = `${name}Wood`;
      woodInst.castShadow = false;
      woodInst.receiveShadow = true;

      const ironInst = new THREE.InstancedMesh(benchIronGeo, benchIronMat, items.length);
      ironInst.name = `${name}Iron`;

      for (let i = 0; i < items.length; i += 1) {
        const b = items[i];
        dummy.position.set(b.x, b.y, b.z);
        dummy.rotation.set(0, b.yaw, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        woodInst.setMatrixAt(i, dummy.matrix);
        ironInst.setMatrixAt(i, dummy.matrix);

        // Shift collider center slightly backward along bench local -Z to cover seat + tilted backrest
        collisionWorld.addBox(
          b.x - Math.sin(b.yaw) * 0.05,
          b.z - Math.cos(b.yaw) * 0.05,
          1.84,
          0.76,
          b.yaw,
          b.y,
          b.y + 1.05,
        );

        this.seatAnchors.push({
          id: `${name}_${i}`,
          label:
            b.label ??
            (name === 'InstancedPierBench'
              ? 'Harbor Pier Bench'
              : b.z >= 12
                ? 'Plaza Bench'
                : 'Roadside Bench'),
          x: b.x + Math.sin(b.yaw) * 0.04,
          y: b.y + 0.46,
          z: b.z + Math.cos(b.yaw) * 0.04,
          yaw: b.yaw,
          standBackward: false,
        });
      }
      woodInst.instanceMatrix.needsUpdate = true;
      ironInst.instanceMatrix.needsUpdate = true;
      woodInst.computeBoundingBox();
      woodInst.computeBoundingSphere();
      ironInst.computeBoundingBox();
      ironInst.computeBoundingSphere();
      this.instancedMeshes.push(woodInst, ironInst);
      this.group.add(woodInst, ironInst);
      this.registerDistanceCull(woodInst, cullCx, cullCz, cullDist);
      this.registerDistanceCull(ironInst, cullCx, cullCz, cullDist);
    };

    buildBenchBatch(
      'InstancedTownBench',
      [
        { x: 16.5, y: 2.24, z: 13.8, yaw: 0 },
        { x: 25.5, y: 2.24, z: 13.8, yaw: 0 },
        { x: 16.5, y: 2.24, z: 28.2, yaw: Math.PI },
        { x: 25.5, y: 2.24, z: 28.2, yaw: Math.PI },
        { x: 15.0, y: 6.42, z: 20.8, yaw: -Math.PI / 2, label: 'Rooftop Bench' },
        { x: 26.4, y: 6.42, z: 20.8, yaw: -Math.PI / 2, label: 'Rooftop Shelter Bench' },
        { x: -7.6, y: TOWN_ELEVATION, z: -24.5, yaw: Math.PI / 2 },
        { x: 7.6, y: TOWN_ELEVATION, z: -24.5, yaw: -Math.PI / 2 },
        { x: -27.5, y: TOWN_ELEVATION, z: -7.6, yaw: 0 },
        { x: 28.5, y: TOWN_ELEVATION, z: 7.6, yaw: Math.PI },
      ],
      6,
      2,
      MICRO_CULL_DIST + 34,
    );

    buildBenchBatch(
      'InstancedPierBench',
      [
        { x: -7.2, y: TOWN_ELEVATION, z: 72.0, yaw: -0.35 },
        { x: 7.2, y: TOWN_ELEVATION, z: 72.0, yaw: 0.35 },
      ],
      0,
      72,
      MICRO_CULL_DIST + 10,
    );

    // 3. Instanced Framed Coastal Wooden Crates & Ribbed Steel Drums (split Town vs Pier)
    const crateGeo = this.trackGeo(createFramedCrateGeometry());
    const crateMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x8d6c49,
        map: textures.pierTimber.map,
        roughnessMap: textures.pierTimber.roughnessMap,
        roughness: 0.96,
        envMapIntensity: 0.05,
      }),
    );

    const drumGeo = this.trackGeo(createSteelDrumGeometry());
    const drumMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.62,
        metalness: 0.36,
        envMapIntensity: 0.08,
      }),
    );

    const buildCrateBatch = (
      name: string,
      items: Array<[number, number, number, number, number]>,
      cullCx: number,
      cullCz: number,
      cullDist: number,
    ): void => {
      if (items.length === 0) return;
      const crateInst = new THREE.InstancedMesh(crateGeo, crateMat, items.length);
      crateInst.name = name;
      crateInst.castShadow = false;
      crateInst.receiveShadow = true;
      for (let i = 0; i < items.length; i += 1) {
        const [cx, baseY, cz, rotY, sc] = items[i];
        dummy.position.set(cx, baseY + 0.4 * sc, cz);
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.setScalar(sc);
        dummy.updateMatrix();
        crateInst.setMatrixAt(i, dummy.matrix);
        collisionWorld.addBox(cx, cz, 0.9 * sc, 0.9 * sc, rotY);
      }
      crateInst.instanceMatrix.needsUpdate = true;
      crateInst.computeBoundingBox();
      crateInst.computeBoundingSphere();
      this.instancedMeshes.push(crateInst);
      this.group.add(crateInst);
      this.registerDistanceCull(crateInst, cullCx, cullCz, cullDist);
    };

    const buildDrumBatch = (
      name: string,
      items: Array<[number, number, number, number, number]>,
      cullCx: number,
      cullCz: number,
      cullDist: number,
    ): void => {
      if (items.length === 0) return;
      const drumInst = new THREE.InstancedMesh(drumGeo, drumMat, items.length);
      drumInst.name = name;
      drumInst.castShadow = false;
      drumInst.receiveShadow = true;
      const drumColor = new THREE.Color();
      for (let i = 0; i < items.length; i += 1) {
        const [dx, baseY, dz, rotY, hex] = items[i];
        dummy.position.set(dx, baseY + 0.44, dz);
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        drumInst.setMatrixAt(i, dummy.matrix);
        drumColor.setHex(hex);
        drumInst.setColorAt(i, drumColor);
        collisionWorld.addCircle(dx, dz, 0.36);
      }
      drumInst.instanceMatrix.needsUpdate = true;
      if (drumInst.instanceColor) {
        drumInst.instanceColor.needsUpdate = true;
      }
      drumInst.computeBoundingBox();
      drumInst.computeBoundingSphere();
      this.instancedMeshes.push(drumInst);
      this.group.add(drumInst);
      this.registerDistanceCull(drumInst, cullCx, cullCz, cullDist);
    };

    buildCrateBatch(
      'InstancedPierCrates',
      [
        [-1.92, PIER_BOUNDS.deckY, 82.8, 0.14, 0.88],
        [1.92, PIER_BOUNDS.deckY, 91.6, -0.25, 0.92],
        [-1.92, PIER_BOUNDS.deckY, 100.4, 0.32, 0.86],
        [1.88, PIER_BOUNDS.deckY, 109.2, -0.18, 0.9],
      ],
      0,
      96,
      MICRO_CULL_DIST + 18,
    );

    buildCrateBatch(
      'InstancedTownCrates',
      [
        [-11.3, TOWN_ELEVATION, -12.8, 0.18, 0.94],
        [-10.9, STREET_BOUNDS.sidewalkY, 12.6, 0.42, 0.88],
        ...SHOPHOUSE_SPECS.map((s, idx): [number, number, number, number, number] => {
          const cosR = Math.cos(s.yaw);
          const sinR = Math.sin(s.yaw);
          const lx = s.widthDepth * 0.5 + 0.65;
          const lz = -s.frontSpan * 0.31;
          return [
            s.cx + lx * cosR + lz * sinR,
            TOWN_ELEVATION,
            s.cz - lx * sinR + lz * cosR,
            s.yaw + 0.22 + idx * 0.28,
            0.9,
          ];
        }),
      ],
      0,
      5,
      MICRO_CULL_DIST + 48,
    );

    buildDrumBatch(
      'InstancedPierDrums',
      [
        [-1.95, PIER_BOUNDS.deckY, 83.75, 0.4, 0x3b6b6c],
        [1.96, PIER_BOUNDS.deckY, 92.55, 1.1, 0x994b34],
        [1.94, PIER_BOUNDS.deckY, 108.25, 2.0, 0x9c7634],
      ],
      0,
      96,
      MICRO_CULL_DIST + 18,
    );

    buildDrumBatch(
      'InstancedTownDrums',
      [
        [-11.35, TOWN_ELEVATION, -13.75, 0.8, 0x3b6b6c],
        [7.15, TOWN_ELEVATION, 51.4, 1.7, 0x8f4632],
        [-7.15, TOWN_ELEVATION, -32.8, 2.4, 0x456056],
        [-29.8, TOWN_ELEVATION, 7.6, 0.3, 0x9c7634],
        [36.5, TOWN_ELEVATION, -7.15, 1.9, 0x994b34],
      ],
      0,
      8,
      MICRO_CULL_DIST + 46,
    );
  }

  private finalizeBatchedEffects(poolGeo: THREE.PlaneGeometry): void {
    if (this.litWarmParts.length > 0) {
      const warmMesh = new THREE.Mesh(
        this.trackGeo(mergeAndDisposeParts(this.litWarmParts, { keepUv: false })),
        this.litWindowMatWarm,
      );
      warmMesh.name = 'AllLitWindowsWarm';
      this.group.add(warmMesh);
    }

    if (this.litAmberParts.length > 0) {
      const amberMesh = new THREE.Mesh(
        this.trackGeo(mergeAndDisposeParts(this.litAmberParts, { keepUv: false })),
        this.litWindowMatAmber,
      );
      amberMesh.name = 'AllLitWindowsAmber';
      this.group.add(amberMesh);
    }

    const createPoolBatch = (
      name: string,
      mat: THREE.Material,
      matrices: THREE.Matrix4[],
      renderOrder: number,
      targetBucket?: THREE.Object3D[],
    ): void => {
      if (matrices.length === 0) return;
      const inst = new THREE.InstancedMesh(poolGeo, mat, matrices.length);
      inst.name = name;
      inst.castShadow = false;
      inst.receiveShadow = false;
      inst.renderOrder = renderOrder;
      inst.frustumCulled = false;
      for (let i = 0; i < matrices.length; i += 1) {
        inst.setMatrixAt(i, matrices[i]);
      }
      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingBox();
      inst.computeBoundingSphere();
      this.instancedMeshes.push(inst);
      this.group.add(inst);
      if (targetBucket) {
        targetBucket.push(inst);
      }
    };

    createPoolBatch(
      'InstancedRoadLightPools',
      this.roadPoolMat,
      this.roadPoolMatrices,
      6,
      this.groundPools,
    );
    createPoolBatch(
      'InstancedSidewalkLightPools',
      this.sidewalkPoolMat,
      this.sidewalkPoolMatrices,
      7,
      this.groundPools,
    );
    createPoolBatch(
      'InstancedWindowSpills',
      this.windowSpillMat,
      this.windowSpillMatrices,
      8,
      this.windowSpills,
    );
    createPoolBatch(
      'InstancedInteriorGlows',
      this.interiorGlowMat,
      this.interiorGlowMatrices,
      6,
    );
  }
}
