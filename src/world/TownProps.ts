import * as THREE from 'three';
import type { CollisionWorld } from './CollisionWorld';
import {
  createFramedCrateGeometry,
  createSteelDrumGeometry,
  safeMergeGeometries,
} from './GeometryUtils';
import type { ProceduralTextureLibrary } from './ProceduralTextures';
import {
  PIER_BOUNDS,
  STREET_BOUNDS,
  TOWN_ELEVATION,
} from './Terrain';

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

interface ShophouseSpec {
  name: string;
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
}

const SHOPHOUSE_SPECS: readonly ShophouseSpec[] = [
  {
    name: 'HarborProvisionShophouse',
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
  },
  {
    name: 'MarineSupplyShop',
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
  },
  {
    name: 'TerracottaMerchantHouse',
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
  },
  {
    name: 'CoastalPostStation',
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
  },
  {
    name: 'WestAvenueGuesthouse',
    cx: -36,
    cz: 10.6,
    yaw: Math.PI / 2,
    widthDepth: 6.4,
    frontSpan: 8.4,
    stories: 2,
    wallColor: 0x9cb3ab,
    trimColor: 0xe6dac4,
    roofColor: 0x6f4335,
    shutterColor: 0x5f4232,
    signColor: 0x664935,
    hasBalcony: false,
    litGroundWindowIndex: null,
    litUpperWindowIndex: 2,
  },
  {
    name: 'EastAvenueHardware',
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
  },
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

interface SharedLampGlowResources {
  haloSpriteMat: THREE.SpriteMaterial;
  roadPoolMat: THREE.MeshBasicMaterial;
  sidewalkPoolMat: THREE.MeshBasicMaterial;
  poolGeo: THREE.PlaneGeometry;
}

export class TownProps {
  public readonly group = new THREE.Group();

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

  private readonly haloSprites: THREE.Sprite[] = [];
  private readonly amberHalos: THREE.Sprite[] = [];
  private readonly groundPools: THREE.Mesh[] = [];
  private readonly windowSpills: THREE.Mesh[] = [];
  private readonly acMounts: AcMountPlacement[] = [];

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
        emissive: 0xffae4a,
        emissiveIntensity: 0.85,
        roughness: 0.28,
        metalness: 0.15,
      }),
    );

    this.litWindowMatAmber = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x26252b,
        emissive: 0xffc66e,
        emissiveIntensity: 0.75,
        roughness: 0.28,
        metalness: 0.15,
      }),
    );

    this.indoorLampMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xfff5e0,
        emissive: 0xffd79b,
        emissiveIntensity: 1.9,
        roughness: 0.2,
      }),
    );

    const glowResources: SharedLampGlowResources = {
      haloSpriteMat: this.haloSpriteMat,
      roadPoolMat: this.roadPoolMat,
      sidewalkPoolMat: this.sidewalkPoolMat,
      poolGeo,
    };

    this.buildHarborPier(collisionWorld, textures, glowResources);
    this.buildCrossroadsAndSidewalks(textures);
    this.buildTrafficLights(collisionWorld);
    this.buildStreetlamps(collisionWorld, glowResources);
    this.buildBusInterchangeShelter(collisionWorld, textures);
    this.buildVoidDeckPlaza(collisionWorld, textures, poolGeo);
    this.buildAbandonedConvenienceStore(collisionWorld, textures, poolGeo);
    this.buildCoastalCafe(collisionWorld, textures, poolGeo);
    this.buildShophouses(collisionWorld, textures, poolGeo);
    this.buildTownUrbanDetails(collisionWorld, textures);
  }

  public updateNightLighting(
    lampFactor: number,
    windowFactor: number,
    elapsedSeconds: number,
  ): void {
    const lf = THREE.MathUtils.clamp(lampFactor, 0, 1);
    const wf = THREE.MathUtils.clamp(windowFactor, 0, 1);
    const flicker = 0.96 + 0.04 * Math.sin(elapsedSeconds * 3.7);

    this.harborBulbMat.emissiveIntensity = THREE.MathUtils.lerp(0.08, 3.3, lf) * flicker;
    this.streetBulbMat.emissiveIntensity = THREE.MathUtils.lerp(0.08, 3.45, lf) * flicker;

    // Caution amber signal blink (~0.9 Hz calm flash)
    const blinkWave = 0.5 + 0.5 * Math.sin(elapsedSeconds * 5.6);
    const amberPulse = THREE.MathUtils.smoothstep(blinkWave, 0.25, 0.72);
    this.amberSignalBulbMat.emissiveIntensity = 0.14 + amberPulse * (2.6 + 1.4 * lf);
    const amberHaloOpacity = amberPulse * THREE.MathUtils.lerp(0.45, 0.9, lf);
    this.amberSignalHaloMat.opacity = amberHaloOpacity;
    const showAmberHalo = amberHaloOpacity > 0.02;
    for (let i = 0; i < this.amberHalos.length; i += 1) {
      this.amberHalos[i].visible = showAmberHalo;
    }

    const haloOpacity = THREE.MathUtils.lerp(0.0, 0.85, lf);
    const poolFactor = THREE.MathUtils.smoothstep(lf, 0.56, 0.94);
    const roadPoolOpacity = THREE.MathUtils.lerp(0.0, 0.46, poolFactor);
    const sidewalkPoolOpacity = THREE.MathUtils.lerp(0.0, 0.34, poolFactor);

    this.haloSpriteMat.opacity = haloOpacity;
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
    this.litWindowMatWarm.emissiveIntensity = THREE.MathUtils.lerp(0.0, 2.35, wf) * warmPulse;
    this.litWindowMatAmber.emissiveIntensity = THREE.MathUtils.lerp(0.0, 2.05, wf);
    this.indoorLampMat.emissiveIntensity = THREE.MathUtils.lerp(1.4, 2.8, lf) * flicker;
    this.interiorGlowMat.opacity = THREE.MathUtils.lerp(0.14, 0.34, lf);

    const spillFactor = THREE.MathUtils.smoothstep(wf, 0.48, 0.92);
    const spillOpacity = THREE.MathUtils.lerp(0.0, 0.2, spillFactor);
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
    this.instancedMeshes.length = 0;
    this.geometries.length = 0;
    this.materials.length = 0;
    this.haloSprites.length = 0;
    this.amberHalos.length = 0;
    this.groundPools.length = 0;
    this.windowSpills.length = 0;
    this.acMounts.length = 0;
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
    glowResources: SharedLampGlowResources,
  ): void {
    const deckMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: textures.pierTimber.map,
        bumpMap: textures.pierTimber.bumpMap,
        bumpScale: 0.045,
        roughnessMap: textures.pierTimber.roughnessMap,
        roughness: 1.0,
        metalness: 0.04,
      }),
    );

    const timberMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x564333,
        bumpMap: textures.pierTimber.bumpMap,
        bumpScale: 0.03,
        roughnessMap: textures.pierTimber.roughnessMap,
        roughness: 1.0,
      }),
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

    const flatDeckGeo = this.trackGeo(new THREE.BoxGeometry(pierWidth, 0.18, flatLength));
    const flatDeck = new THREE.Mesh(flatDeckGeo, deckMat);
    flatDeck.position.set(0, PIER_BOUNDS.deckY - 0.09, flatCenterZ);
    flatDeck.castShadow = true;
    flatDeck.receiveShadow = true;
    this.group.add(flatDeck);

    // Transition ramp connecting South Road threshold (z=78, y=2.00) to pier deck (z=81, y=1.65)
    const rampLen = 3.25;
    const rampGeo = this.trackGeo(new THREE.BoxGeometry(pierWidth, 0.18, rampLen));
    const ramp = new THREE.Mesh(rampGeo, deckMat);
    const dy = TOWN_ELEVATION - PIER_BOUNDS.deckY;
    ramp.position.set(
      0,
      (TOWN_ELEVATION + PIER_BOUNDS.deckY) * 0.5 - 0.09,
      PIER_BOUNDS.startZ + 1.5,
    );
    ramp.rotation.x = Math.atan2(dy, 3.0);
    ramp.castShadow = true;
    ramp.receiveShadow = true;
    this.group.add(ramp);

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

    const curbGeo = this.trackGeo(new THREE.BoxGeometry(0.16, 0.14, flatLength));
    for (const side of [-1, 1] as const) {
      const curb = new THREE.Mesh(curbGeo, timberMat);
      curb.position.set(side * (pierWidth * 0.5 - 0.1), PIER_BOUNDS.deckY + 0.04, flatCenterZ);
      curb.castShadow = true;
      curb.receiveShadow = true;
      this.group.add(curb);
    }

    const pilingGeo = this.trackGeo(new THREE.CylinderGeometry(0.14, 0.17, 4.4, 7));
    for (let z = flatStartZ + 1.2; z <= PIER_BOUNDS.endZ - 0.6; z += 3.8) {
      for (const side of [-1, 1] as const) {
        const piling = new THREE.Mesh(pilingGeo, timberMat);
        piling.position.set(side * (pierWidth * 0.5 - 0.25), -0.45, z);
        piling.castShadow = true;
        piling.receiveShadow = true;
        this.group.add(piling);
      }
    }

    const bollardGeo = this.trackGeo(new THREE.CylinderGeometry(0.15, 0.18, 0.62, 8));
    const bollardCoords: Array<[number, number]> = [
      [-2.2, 92],
      [2.2, 92],
      [-2.2, 110.2],
      [2.2, 110.2],
    ];
    for (let i = 0; i < bollardCoords.length; i += 1) {
      const [bx, bz] = bollardCoords[i];
      const bollard = new THREE.Mesh(bollardGeo, timberMat);
      bollard.position.set(bx, PIER_BOUNDS.deckY + 0.24, bz);
      bollard.castShadow = true;
      this.group.add(bollard);
      collisionWorld.addCircle(bx, bz, 0.22);
    }

    const lampX = 2.15;
    const lampZ = 107.8;
    const postGeo = this.trackGeo(new THREE.CylinderGeometry(0.055, 0.08, 2.7, 7));
    const post = new THREE.Mesh(postGeo, ironMat);
    post.position.set(lampX, PIER_BOUNDS.deckY + 1.35, lampZ);
    post.castShadow = true;
    this.group.add(post);

    const bulbGeo = this.trackGeo(new THREE.CylinderGeometry(0.14, 0.11, 0.3, 6));
    const bulb = new THREE.Mesh(bulbGeo, this.harborBulbMat);
    bulb.position.set(lampX, PIER_BOUNDS.deckY + 2.82, lampZ);
    this.group.add(bulb);

    const capGeo = this.trackGeo(new THREE.ConeGeometry(0.24, 0.18, 6));
    const cap = new THREE.Mesh(capGeo, ironMat);
    cap.position.set(lampX, PIER_BOUNDS.deckY + 3.04, lampZ);
    this.group.add(cap);

    const halo = new THREE.Sprite(glowResources.haloSpriteMat);
    halo.position.set(lampX, PIER_BOUNDS.deckY + 2.82, lampZ);
    halo.scale.set(1.9, 1.9, 1);
    halo.renderOrder = 10;
    halo.frustumCulled = false;
    this.group.add(halo);
    this.haloSprites.push(halo);

    const pierPool = new THREE.Mesh(glowResources.poolGeo, glowResources.sidewalkPoolMat);
    pierPool.position.set(0.7, PIER_BOUNDS.deckY + 0.042, lampZ);
    pierPool.scale.set(3.4, 1, 3.8);
    pierPool.renderOrder = 7;
    pierPool.frustumCulled = false;
    this.group.add(pierPool);
    this.groundPools.push(pierPool);

    collisionWorld.addCircle(lampX, lampZ, 0.22);
    collisionWorld.addFadeableCylinder(
      [post, bulb, cap],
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
        bumpMap: textures.road.bumpMap,
        bumpScale: 0.04,
        roughnessMap: textures.road.roughnessMap,
        roughness: 1.0,
        metalness: 0.02,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );

    const plainAsphaltMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: textures.asphaltPlain.map,
        bumpMap: textures.asphaltPlain.bumpMap,
        bumpScale: 0.04,
        roughnessMap: textures.asphaltPlain.roughnessMap,
        roughness: 1.0,
        metalness: 0.02,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );

    const roadW = STREET_BOUNDS.roadHalfWidth * 2;
    const roadY = STREET_BOUNDS.roadY;

    // Central 4-way intersection square (plain asphalt, zero centerline bleed)
    const centerGeo = this.trackGeo(new THREE.PlaneGeometry(roadW, roadW, 2, 2));
    centerGeo.rotateX(-Math.PI / 2);
    const centerSquare = new THREE.Mesh(centerGeo, plainAsphaltMat);
    centerSquare.name = 'CrossroadsCenterSquare';
    centerSquare.position.set(0, roadY, 0);
    centerSquare.receiveShadow = true;
    centerSquare.renderOrder = 2;
    this.group.add(centerSquare);

    const buildRoadArm = (
      name: string,
      cx: number,
      cz: number,
      length: number,
      rotY: number,
    ): void => {
      const geo = this.trackGeo(
        new THREE.PlaneGeometry(roadW, length, 1, Math.max(8, Math.round(length / 4))),
      );
      const uv = geo.attributes.uv as THREE.BufferAttribute;
      const vScale = length / 64;
      for (let i = 0; i < uv.count; i += 1) {
        uv.setY(i, uv.getY(i) * vScale);
      }
      geo.rotateX(-Math.PI / 2);
      if (rotY !== 0) {
        geo.rotateY(rotY);
      }
      const mesh = new THREE.Mesh(geo, roadMat);
      mesh.name = name;
      mesh.position.set(cx, roadY, cz);
      mesh.receiveShadow = true;
      mesh.renderOrder = 2;
      this.group.add(mesh);
    };

    const rHalf = STREET_BOUNDS.roadHalfWidth;
    const northLen = -rHalf - STREET_BOUNDS.nsMinZ;
    buildRoadArm('NorthRoadArm', 0, (-rHalf + STREET_BOUNDS.nsMinZ) * 0.5, northLen, 0);

    const southLen = STREET_BOUNDS.nsMaxZ - rHalf;
    buildRoadArm('SouthRoadArm', 0, (rHalf + STREET_BOUNDS.nsMaxZ) * 0.5, southLen, 0);

    const westLen = -rHalf - STREET_BOUNDS.ewMinX;
    buildRoadArm(
      'WestRoadArm',
      (-rHalf + STREET_BOUNDS.ewMinX) * 0.5,
      0,
      westLen,
      Math.PI / 2,
    );

    const eastLen = STREET_BOUNDS.ewMaxX - rHalf;
    buildRoadArm(
      'EastRoadArm',
      (rHalf + STREET_BOUNDS.ewMaxX) * 0.5,
      0,
      eastLen,
      Math.PI / 2,
    );

    // Asphalt end aprons merging into dirt trails at N, W, E termini
    const apronGeo = this.trackGeo(new THREE.CircleGeometry(4.1, 16));
    apronGeo.rotateX(-Math.PI / 2);
    const apronCoords: Array<[number, number]> = [
      [0, STREET_BOUNDS.nsMinZ],
      [STREET_BOUNDS.ewMinX, 0],
      [STREET_BOUNDS.ewMaxX, 0],
    ];
    for (let i = 0; i < apronCoords.length; i += 1) {
      const [ax, az] = apronCoords[i];
      const apron = new THREE.Mesh(apronGeo, plainAsphaltMat);
      apron.position.set(ax, roadY - 0.018, az);
      apron.receiveShadow = true;
      apron.renderOrder = 1;
      this.group.add(apron);
    }

    // Faded zebra crosswalk stripes & stop bars on all 4 intersection approaches
    const stripeGeo = this.trackGeo(new THREE.PlaneGeometry(0.55, 2.05));
    stripeGeo.rotateX(-Math.PI / 2);
    const stripeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xddd4bf,
        roughness: 0.92,
        transparent: true,
        opacity: 0.84,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }),
    );

    const stripeCount = 24 + 4; // 6 stripes * 4 crosswalks + 4 stop bars
    const crosswalkMesh = new THREE.InstancedMesh(stripeGeo, stripeMat, stripeCount);
    crosswalkMesh.name = 'CrossroadsCrosswalks';
    crosswalkMesh.receiveShadow = true;
    crosswalkMesh.renderOrder = 3;

    const dummy = new THREE.Object3D();
    let idx = 0;
    const stripeY = roadY + 0.025;
    const offsets = [-2.75, -1.65, -0.55, 0.55, 1.65, 2.75];

    // North & South zebra crossings
    for (const zPos of [-5.25, 5.25]) {
      for (let s = 0; s < offsets.length; s += 1) {
        dummy.position.set(offsets[s], stripeY, zPos);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        crosswalkMesh.setMatrixAt(idx++, dummy.matrix);
      }
    }
    // West & East zebra crossings
    for (const xPos of [-5.25, 5.25]) {
      for (let s = 0; s < offsets.length; s += 1) {
        dummy.position.set(xPos, stripeY, offsets[s]);
        dummy.rotation.set(0, Math.PI / 2, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        crosswalkMesh.setMatrixAt(idx++, dummy.matrix);
      }
    }
    // 4 Stop bars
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
    this.instancedMeshes.push(crosswalkMesh);
    this.group.add(crosswalkMesh);

    // Non-overlapping raised concrete sidewalks along N-S and E-W avenues
    const sidewalkMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: textures.sidewalk.map,
        bumpMap: textures.sidewalk.bumpMap,
        bumpScale: 0.035,
        roughnessMap: textures.sidewalk.roughnessMap,
        roughness: 1.0,
        metalness: 0.02,
      }),
    );

    const swWidth = STREET_BOUNDS.sidewalkOuterX - STREET_BOUNDS.roadHalfWidth;
    const swHeight = 0.32;
    const swCenterY = STREET_BOUNDS.sidewalkY - swHeight * 0.5;
    const swOffset = STREET_BOUNDS.roadHalfWidth + swWidth * 0.5;

    const addSidewalkSlab = (cx: number, cz: number, sizeX: number, sizeZ: number): void => {
      const geo = this.trackGeo(new THREE.BoxGeometry(sizeX, swHeight, sizeZ));
      const mesh = new THREE.Mesh(geo, sidewalkMat);
      mesh.position.set(cx, swCenterY, cz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
    };

    const swNorthLen = -STREET_BOUNDS.sidewalkOuterX - STREET_BOUNDS.sidewalkNsMinZ;
    const swNorthCenterZ =
      (-STREET_BOUNDS.sidewalkOuterX + STREET_BOUNDS.sidewalkNsMinZ) * 0.5;
    const swSouthLen = STREET_BOUNDS.sidewalkNsMaxZ - STREET_BOUNDS.sidewalkOuterX;
    const swSouthCenterZ =
      (STREET_BOUNDS.sidewalkOuterX + STREET_BOUNDS.sidewalkNsMaxZ) * 0.5;

    for (const side of [-1, 1] as const) {
      addSidewalkSlab(side * swOffset, swNorthCenterZ, swWidth, swNorthLen);
      addSidewalkSlab(side * swOffset, swSouthCenterZ, swWidth, swSouthLen);
    }

    const swWestLen = -STREET_BOUNDS.roadHalfWidth - STREET_BOUNDS.sidewalkEwMinX;
    const swWestCenterX =
      (-STREET_BOUNDS.roadHalfWidth + STREET_BOUNDS.sidewalkEwMinX) * 0.5;
    const swEastLen = STREET_BOUNDS.sidewalkEwMaxX - STREET_BOUNDS.roadHalfWidth;
    const swEastCenterX =
      (STREET_BOUNDS.roadHalfWidth + STREET_BOUNDS.sidewalkEwMaxX) * 0.5;

    for (const side of [-1, 1] as const) {
      addSidewalkSlab(swWestCenterX, side * swOffset, swWestLen, swWidth);
      addSidewalkSlab(swEastCenterX, side * swOffset, swEastLen, swWidth);
    }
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

    const baseGeo = this.trackGeo(new THREE.CylinderGeometry(0.16, 0.22, 0.42, 8));
    const poleGeo = this.trackGeo(new THREE.CylinderGeometry(0.068, 0.095, 4.55, 8));
    const armGeo = this.trackGeo(new THREE.BoxGeometry(1.55, 0.085, 0.085));
    const boxGeo = this.trackGeo(new THREE.BoxGeometry(0.34, 1.02, 0.3));
    const lensGeo = this.trackGeo(new THREE.CylinderGeometry(0.095, 0.095, 0.06, 10));
    lensGeo.rotateX(Math.PI / 2);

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

      const base = new THREE.Mesh(baseGeo, steelMat);
      base.position.y = 0.21;
      base.castShadow = true;
      signal.add(base);

      const pole = new THREE.Mesh(poleGeo, steelMat);
      pole.position.y = 2.275;
      pole.castShadow = true;
      signal.add(pole);

      const arm = new THREE.Mesh(armGeo, steelMat);
      arm.position.set(0.72, 4.46, 0);
      arm.castShadow = true;
      signal.add(arm);

      const head = new THREE.Mesh(boxGeo, housingMat);
      head.position.set(1.25, 4.18, 0);
      head.castShadow = true;
      signal.add(head);

      // Front & rear aspect bulbs (top dark red, center blinking amber, bottom dark green)
      const bulbs: THREE.Mesh[] = [];
      for (const faceDir of [-1, 1] as const) {
        const zOff = faceDir * 0.155;
        const redLens = new THREE.Mesh(lensGeo, darkLensMat);
        redLens.position.set(1.25, 4.48, zOff);
        signal.add(redLens);

        const amberLens = new THREE.Mesh(lensGeo, this.amberSignalBulbMat);
        amberLens.position.set(1.25, 4.18, zOff);
        signal.add(amberLens);

        const greenLens = new THREE.Mesh(lensGeo, darkLensMat);
        greenLens.position.set(1.25, 3.88, zOff);
        signal.add(greenLens);

        bulbs.push(redLens, amberLens, greenLens);
      }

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
        [base, pole, arm, head, ...bulbs],
        c.x,
        c.z,
        0.55,
        baseY,
        baseY + 4.7,
      );
    }
  }

  private buildStreetlamps(
    collisionWorld: CollisionWorld,
    glowResources: SharedLampGlowResources,
  ): void {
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

    const lampPostGeo = this.trackGeo(safeMergeGeometries(ironParts, { keepUv: false }));
    for (let p = 0; p < ironParts.length; p += 1) {
      ironParts[p].dispose();
    }

    const bulbGeo = this.trackGeo(new THREE.SphereGeometry(0.14, 8, 6));

    const lampPlacements: Array<{ x: number; z: number; rotY: number }> = [
      // South Avenue
      { x: -4.25, z: 66, rotY: 0 },
      { x: 4.25, z: 56, rotY: Math.PI },
      { x: -4.25, z: 42, rotY: 0 },
      { x: 4.25, z: 32, rotY: Math.PI },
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

      const halo = new THREE.Sprite(glowResources.haloSpriteMat);
      halo.position.set(tipX, tipY, 0);
      halo.scale.set(2.35, 2.35, 1);
      halo.renderOrder = 10;
      halo.frustumCulled = false;
      lamp.add(halo);
      this.haloSprites.push(halo);

      this.group.add(lamp);
      collisionWorld.addCircle(x, z, 0.22);

      // Compute world offset of overhanging arm (+X in local lamp space)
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

      const roadPool = new THREE.Mesh(glowResources.poolGeo, glowResources.roadPoolMat);
      roadPool.position.set(armWorldX, STREET_BOUNDS.roadY + 0.045, armWorldZ);
      roadPool.scale.set(3.4, 1, 4.4);
      roadPool.renderOrder = 6;
      roadPool.frustumCulled = false;
      this.group.add(roadPool);
      this.groundPools.push(roadPool);

      const sidewalkPool = new THREE.Mesh(
        glowResources.poolGeo,
        glowResources.sidewalkPoolMat,
      );
      sidewalkPool.position.set(swWorldX, STREET_BOUNDS.sidewalkY + 0.042, swWorldZ);
      sidewalkPool.scale.set(2.2, 1, 2.8);
      sidewalkPool.renderOrder = 7;
      sidewalkPool.frustumCulled = false;
      this.group.add(sidewalkPool);
      this.groundPools.push(sidewalkPool);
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
        bumpMap: textures.sidewalk.bumpMap,
        bumpScale: 0.03,
        roughnessMap: textures.sidewalk.roughnessMap,
        roughness: 1.0,
      }),
    );

    const frameMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2c363c,
        roughness: 0.72,
        metalness: 0.35,
      }),
    );

    const tealCanopyMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x356968,
        roughness: 0.78,
        metalness: 0.15,
      }),
    );

    const creamWallMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd6cab6,
        map: textures.plasterWeathered.map,
        bumpMap: textures.plasterWeathered.bumpMap,
        bumpScale: 0.04,
        roughnessMap: textures.plasterWeathered.roughnessMap,
        roughness: 1.0,
      }),
    );

    const timberMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x6b4e38,
        bumpMap: textures.pierTimber.bumpMap,
        bumpScale: 0.025,
        roughnessMap: textures.pierTimber.roughnessMap,
        roughness: 1.0,
      }),
    );

    const rustTrimMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x874d3b,
        roughness: 0.85,
      }),
    );

    // Concrete interchange apron connecting cleanly to West sidewalk (x = -6.2)
    const baySlabGeo = this.trackGeo(new THREE.BoxGeometry(5.6, 0.32, 8.6));
    const baySlab = new THREE.Mesh(baySlabGeo, concreteMat);
    baySlab.position.set(0.2, -0.16, 0);
    baySlab.receiveShadow = true;
    shelter.add(baySlab);
    collisionWorld.addWalkableSurface(cx - 2.6, cx + 3.0, cz - 4.3, cz + 4.3, baseY, 0.75);

    const shelterMeshes: THREE.Mesh[] = [];

    const postGeo = this.trackGeo(new THREE.CylinderGeometry(0.055, 0.055, 2.4, 6));
    for (const px of [-1.05, 0.85]) {
      for (const pz of [-3.3, 0, 3.3]) {
        const post = new THREE.Mesh(postGeo, frameMat);
        post.position.set(px, 1.2, pz);
        post.castShadow = true;
        post.receiveShadow = true;
        shelter.add(post);
        shelterMeshes.push(post);
      }
    }

    const backWallGeo = this.trackGeo(new THREE.BoxGeometry(0.16, 2.05, 6.8));
    const backWall = new THREE.Mesh(backWallGeo, creamWallMat);
    backWall.position.set(-1.12, 1.02, 0);
    backWall.castShadow = true;
    backWall.receiveShadow = true;
    shelter.add(backWall);
    shelterMeshes.push(backWall);

    const placardGeo = this.trackGeo(new THREE.BoxGeometry(0.06, 0.82, 2.1));
    const placard = new THREE.Mesh(placardGeo, rustTrimMat);
    placard.position.set(-1.02, 1.42, -0.6);
    shelter.add(placard);
    shelterMeshes.push(placard);

    const roofGeo = this.trackGeo(new THREE.BoxGeometry(2.65, 0.12, 7.6));
    const roof = new THREE.Mesh(roofGeo, tealCanopyMat);
    roof.position.set(-0.08, 2.48, 0);
    roof.rotation.z = 0.09;
    roof.castShadow = true;
    roof.receiveShadow = true;
    shelter.add(roof);
    shelterMeshes.push(roof);

    // Two slatted wooden waiting benches
    const seatGeo = this.trackGeo(new THREE.BoxGeometry(0.52, 0.08, 2.4));
    const legGeo = this.trackGeo(new THREE.BoxGeometry(0.42, 0.45, 0.1));
    for (const bz of [-1.65, 1.65]) {
      const seat = new THREE.Mesh(seatGeo, timberMat);
      seat.position.set(-0.62, 0.48, bz);
      seat.castShadow = true;
      seat.receiveShadow = true;
      shelter.add(seat);
      shelterMeshes.push(seat);

      for (const lz of [bz - 0.9, bz + 0.9]) {
        const leg = new THREE.Mesh(legGeo, frameMat);
        leg.position.set(-0.62, 0.225, lz);
        shelter.add(leg);
        shelterMeshes.push(leg);
      }
    }

    // Bus stop sign beside bay edge
    const signPoleGeo = this.trackGeo(new THREE.CylinderGeometry(0.04, 0.045, 2.75, 6));
    const signPole = new THREE.Mesh(signPoleGeo, frameMat);
    signPole.position.set(2.35, 1.38, 3.85);
    signPole.castShadow = true;
    shelter.add(signPole);
    shelterMeshes.push(signPole);

    const signDiscGeo = this.trackGeo(new THREE.CylinderGeometry(0.32, 0.32, 0.05, 12));
    signDiscGeo.rotateZ(Math.PI / 2);
    const signDisc = new THREE.Mesh(signDiscGeo, tealCanopyMat);
    signDisc.position.set(2.35, 2.65, 3.85);
    signDisc.castShadow = true;
    shelter.add(signDisc);
    shelterMeshes.push(signDisc);

    this.group.add(shelter);

    collisionWorld.addBox(cx - 0.72, cz, 1.05, 7.0, 0);
    collisionWorld.addCircle(cx + 2.35, cz + 3.85, 0.22);
    collisionWorld.addFadeableBox(
      shelterMeshes,
      cx - 1.4,
      baseY,
      cz - 4.0,
      cx + 2.6,
      baseY + 2.9,
      cz + 4.2,
    );
  }

  private buildVoidDeckPlaza(
    collisionWorld: CollisionWorld,
    textures: ProceduralTextureLibrary,
    poolGeo: THREE.PlaneGeometry,
  ): void {
    // Tengah-inspired open-ground Void-Deck covered pillar plaza (SE quadrant: x=12..30, z=12..30)
    const minX = 12;
    const maxX = 30;
    const minZ = 12;
    const maxZ = 30;
    const cx = 21;
    const cz = 21;
    const floorY = 2.24;
    const ceilingY = 6.0;
    const pillarH = ceilingY - floorY;

    const voidDeck = new THREE.Group();
    voidDeck.name = 'TengahVoidDeckPlaza';

    const concreteDeckMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: textures.sidewalk.map,
        bumpMap: textures.sidewalk.bumpMap,
        bumpScale: 0.032,
        roughnessMap: textures.sidewalk.roughnessMap,
        roughness: 1.0,
      }),
    );

    const pillarMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe2dbce,
        map: textures.plasterWeathered.map,
        bumpMap: textures.plasterWeathered.bumpMap,
        bumpScale: 0.04,
        roughnessMap: textures.plasterWeathered.roughnessMap,
        roughness: 1.0,
      }),
    );

    const upperBlockMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xddd4c6,
        map: textures.plasterStucco.map,
        bumpMap: textures.plasterStucco.bumpMap,
        bumpScale: 0.03,
        roughnessMap: textures.plasterStucco.roughnessMap,
        roughness: 1.0,
      }),
    );

    const coralBandMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc26c53,
        roughness: 0.78,
      }),
    );

    const tealAccentMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2f6b69,
        roughness: 0.76,
      }),
    );

    // Main Void-Deck concrete plaza slab + walkway aprons connecting to sidewalks (x=6.2, z=6.2)
    const mainSlabGeo = this.trackGeo(new THREE.BoxGeometry(18.2, 0.34, 18.2));
    const mainSlab = new THREE.Mesh(mainSlabGeo, concreteDeckMat);
    mainSlab.position.set(cx, floorY - 0.17, cz);
    mainSlab.receiveShadow = true;
    voidDeck.add(mainSlab);

    const westApronGeo = this.trackGeo(new THREE.BoxGeometry(6.2, 0.32, 10.0));
    const westApron = new THREE.Mesh(westApronGeo, concreteDeckMat);
    westApron.position.set(9.1, floorY - 0.17, 19.0);
    westApron.receiveShadow = true;
    voidDeck.add(westApron);

    const northApronGeo = this.trackGeo(new THREE.BoxGeometry(10.0, 0.32, 6.2));
    const northApron = new THREE.Mesh(northApronGeo, concreteDeckMat);
    northApron.position.set(19.0, floorY - 0.17, 9.1);
    northApron.receiveShadow = true;
    voidDeck.add(northApron);

    collisionWorld.addWalkableSurface(6.0, 30.2, 6.0, 30.2, floorY, 0.75);

    // 8 Perimeter Structural Void-Deck Pillars (center open!)
    const pillarGeo = this.trackGeo(new THREE.BoxGeometry(0.72, pillarH, 0.72));
    const baseCollarGeo = this.trackGeo(new THREE.BoxGeometry(0.84, 0.32, 0.84));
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
      const col = new THREE.Mesh(pillarGeo, pillarMat);
      col.position.set(px, floorY + pillarH * 0.5, pz);
      col.castShadow = true;
      col.receiveShadow = true;
      voidDeck.add(col);

      const collar = new THREE.Mesh(baseCollarGeo, tealAccentMat);
      collar.position.set(px, floorY + 0.16, pz);
      voidDeck.add(collar);

      collisionWorld.addBox(px, pz, 0.78, 0.78, 0);
      collisionWorld.addCameraBox(
        px - 0.39,
        floorY,
        pz - 0.39,
        px + 0.39,
        ceilingY,
        pz + 0.39,
      );
    }

    // Upper Void-Deck Slab & Stylized Tengah HDB Crown (y = 6.00 .. 10.20)
    const upperBlockH = 4.2;
    const upperBlockGeo = this.trackGeo(new THREE.BoxGeometry(18.6, upperBlockH, 18.6));
    const upperBlock = new THREE.Mesh(upperBlockGeo, upperBlockMat);
    upperBlock.position.set(cx, ceilingY + upperBlockH * 0.5, cz);
    upperBlock.castShadow = true;
    upperBlock.receiveShadow = true;
    voidDeck.add(upperBlock);

    const fasciaBandGeo = this.trackGeo(new THREE.BoxGeometry(18.8, 0.48, 18.8));
    const fasciaBand = new THREE.Mesh(fasciaBandGeo, coralBandMat);
    fasciaBand.position.set(cx, ceilingY + 0.35, cz);
    voidDeck.add(fasciaBand);

    const parapetGeo = this.trackGeo(new THREE.BoxGeometry(18.8, 0.36, 18.8));
    const parapet = new THREE.Mesh(parapetGeo, tealAccentMat);
    parapet.position.set(cx, ceilingY + upperBlockH + 0.15, cz);
    voidDeck.add(parapet);

    // Upper floor shuttered / warm windows around exterior facades
    const upperWinGeo = this.trackGeo(new THREE.BoxGeometry(1.4, 1.1, 0.14));
    for (let k = -1; k <= 1; k += 2) {
      const zFace = cz + k * 9.32;
      for (const wx of [cx - 5.2, cx, cx + 5.2]) {
        const win = new THREE.Mesh(
          upperWinGeo,
          wx === cx ? this.litWindowMatWarm : tealAccentMat,
        );
        win.position.set(wx, ceilingY + 2.25, zFace);
        voidDeck.add(win);
      }
      const xFace = cx + k * 9.32;
      for (const wz of [cz - 5.2, cz, cz + 5.2]) {
        const win = new THREE.Mesh(
          upperWinGeo,
          wz === cz ? this.litWindowMatAmber : tealAccentMat,
        );
        win.rotation.y = Math.PI / 2;
        win.position.set(xFace, ceilingY + 2.25, wz);
        voidDeck.add(win);
      }
    }

    collisionWorld.addCameraBox(
      minX - 0.4,
      ceilingY - 0.04,
      minZ - 0.4,
      maxX + 0.4,
      ceilingY + upperBlockH + 0.4,
      maxZ + 0.4,
    );

    // Central Community Stone Table, Chessboard Top & 4 Stools
    const tableStemGeo = this.trackGeo(new THREE.CylinderGeometry(0.32, 0.42, 0.7, 10));
    const tableStem = new THREE.Mesh(tableStemGeo, concreteDeckMat);
    tableStem.position.set(cx, floorY + 0.35, cz);
    tableStem.castShadow = true;
    voidDeck.add(tableStem);

    const tableTopGeo = this.trackGeo(new THREE.CylinderGeometry(0.95, 0.95, 0.12, 14));
    const tableTop = new THREE.Mesh(tableTopGeo, pillarMat);
    tableTop.position.set(cx, floorY + 0.74, cz);
    tableTop.castShadow = true;
    tableTop.receiveShadow = true;
    voidDeck.add(tableTop);

    const chessMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b4844,
        roughness: 0.85,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }),
    );
    const chessBoardGeo = this.trackGeo(new THREE.BoxGeometry(0.56, 0.02, 0.56));
    const chessBoard = new THREE.Mesh(chessBoardGeo, chessMat);
    chessBoard.position.set(cx, floorY + 0.81, cz);
    voidDeck.add(chessBoard);
    collisionWorld.addCircle(cx, cz, 0.98);

    const stoolGeo = this.trackGeo(new THREE.CylinderGeometry(0.28, 0.25, 0.46, 10));
    const stoolOffsets: Array<[number, number]> = [
      [-1.35, 0],
      [1.35, 0],
      [0, -1.35],
      [0, 1.35],
    ];
    for (let s = 0; s < stoolOffsets.length; s += 1) {
      const [ox, oz] = stoolOffsets[s];
      const stool = new THREE.Mesh(stoolGeo, tealAccentMat);
      stool.position.set(cx + ox, floorY + 0.23, cz + oz);
      stool.castShadow = true;
      stool.receiveShadow = true;
      voidDeck.add(stool);
      collisionWorld.addCircle(cx + ox, cz + oz, 0.3);
    }

    // Community noticeboard panel near East bay
    const boardPostGeo = this.trackGeo(new THREE.BoxGeometry(0.12, 2.0, 0.12));
    for (const dz of [-1.0, 1.0]) {
      const bp = new THREE.Mesh(boardPostGeo, tealAccentMat);
      bp.position.set(26.4, floorY + 1.0, 16.5 + dz);
      bp.castShadow = true;
      voidDeck.add(bp);
    }
    const boardPanelGeo = this.trackGeo(new THREE.BoxGeometry(0.14, 1.25, 1.9));
    const boardPanel = new THREE.Mesh(boardPanelGeo, coralBandMat);
    boardPanel.position.set(26.4, floorY + 1.35, 16.5);
    boardPanel.castShadow = true;
    voidDeck.add(boardPanel);
    collisionWorld.addBox(26.4, 16.5, 0.4, 2.2, 0);

    // 4 Ceiling Light Troughs + Floor Glow Quads (zero PointLights!)
    const tubeGeo = this.trackGeo(new THREE.BoxGeometry(1.5, 0.08, 0.24));
    const lightSpots: Array<[number, number]> = [
      [17, 17],
      [25, 17],
      [17, 25],
      [25, 25],
    ];
    for (let i = 0; i < lightSpots.length; i += 1) {
      const [lx, lz] = lightSpots[i];
      const tube = new THREE.Mesh(tubeGeo, this.indoorLampMat);
      tube.position.set(lx, ceilingY - 0.05, lz);
      voidDeck.add(tube);

      const glow = new THREE.Mesh(poolGeo, this.interiorGlowMat);
      glow.position.set(lx, floorY + 0.025, lz);
      glow.scale.set(5.4, 1, 5.4);
      glow.renderOrder = 6;
      glow.frustumCulled = false;
      voidDeck.add(glow);
    }

    this.group.add(voidDeck);
  }

  private buildAbandonedConvenienceStore(
    collisionWorld: CollisionWorld,
    textures: ProceduralTextureLibrary,
    poolGeo: THREE.PlaneGeometry,
  ): void {
    // Enterable Convenience Store: x = -24..-12, z = -21..-11; open 2.8m South doorway x = -19.4..-16.6, z = -11
    const minX = -24;
    const maxX = -12;
    const minZ = -21;
    const maxZ = -11;
    const floorY = 2.24;
    const ceilingY = 6.0;
    const wallH = ceilingY - floorY;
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
        bumpMap: textures.sidewalk.bumpMap,
        bumpScale: 0.02,
        roughnessMap: textures.sidewalk.roughnessMap,
        roughness: 0.85,
      }),
    );

    const wallMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe6dfd0,
        map: textures.plasterWeathered.map,
        bumpMap: textures.plasterWeathered.bumpMap,
        bumpScale: 0.04,
        roughnessMap: textures.plasterWeathered.roughnessMap,
        roughness: 1.0,
      }),
    );

    const stripeGreenMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2d6b57,
        roughness: 0.72,
      }),
    );

    const accentOrangeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd6743b,
        roughness: 0.72,
      }),
    );

    const metalMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x525a61,
        roughness: 0.55,
        metalness: 0.45,
      }),
    );

    const glassMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x9ec4cc,
        transparent: true,
        opacity: 0.38,
        roughness: 0.18,
        metalness: 0.1,
      }),
    );

    const coolerGlowMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xbff0f5,
        emissive: 0x62d4e8,
        emissiveIntensity: 0.65,
        roughness: 0.3,
      }),
    );

    // Interior Floor Slab + South Forecourt connecting cleanly to sidewalk (z = -6.2)
    const floorGeo = this.trackGeo(new THREE.BoxGeometry(12.4, 0.34, 15.2));
    const floorMesh = new THREE.Mesh(floorGeo, tileFloorMat);
    floorMesh.position.set(-18, floorY - 0.17, -13.6);
    floorMesh.receiveShadow = true;
    store.add(floorMesh);
    collisionWorld.addWalkableSurface(-24.2, -11.8, -21.2, -6.0, floorY, 0.75);

    // Helper for individual wall segments (registered in both player + camera colliders)
    const addWallSegment = (
      cx: number,
      cz: number,
      w: number,
      d: number,
      minY = floorY,
      maxY = ceilingY,
    ): void => {
      const h = maxY - minY;
      const geo = this.trackGeo(new THREE.BoxGeometry(w, h, d));
      const mesh = new THREE.Mesh(geo, wallMat);
      mesh.position.set(cx, minY + h * 0.5, cz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      store.add(mesh);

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

    // 5 Wall Segments + Doorway Overhead Lintel
    addWallSegment(-18, minZ + wallT * 0.5, 12.0, wallT); // North back wall
    addWallSegment(minX + wallT * 0.5, -16, wallT, 10.0); // West left wall
    addWallSegment(maxX - wallT * 0.5, -16, wallT, 10.0); // East right wall
    addWallSegment(
      (minX + doorMinX) * 0.5,
      maxZ - wallT * 0.5,
      doorMinX - minX,
      wallT,
    ); // Front-left wall
    addWallSegment(
      (doorMaxX + maxX) * 0.5,
      maxZ - wallT * 0.5,
      maxX - doorMaxX,
      wallT,
    ); // Front-right wall
    addWallSegment(
      (doorMinX + doorMaxX) * 0.5,
      maxZ - wallT * 0.5,
      doorMaxX - doorMinX,
      wallT,
      doorTopY,
      ceilingY,
    ); // Doorway lintel (y = 4.94..6.00)

    // Storefront dusty glass windows with merged frames, mullions & sills flanking doorway
    const frontWinGeo = this.trackGeo(new THREE.BoxGeometry(2.6, 1.85, 0.08));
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
    const storeWinTrimGeo = this.trackGeo(safeMergeGeometries(storeWinTrimParts, { keepUv: false }));
    for (let p = 0; p < storeWinTrimParts.length; p += 1) {
      storeWinTrimParts[p].dispose();
    }

    for (const wx of [-21.7, -14.3]) {
      const win = new THREE.Mesh(frontWinGeo, glassMat);
      win.position.set(wx, floorY + 1.55, maxZ + 0.02);
      store.add(win);

      const frame = new THREE.Mesh(storeWinTrimGeo, metalMat);
      frame.position.set(wx, floorY + 1.55, maxZ + 0.05);
      frame.castShadow = true;
      store.add(frame);
    }

    // Side-wall louvered transom vents (zero Z-fighting)
    const ventParts: THREE.BufferGeometry[] = [];
    const ventFrame = new THREE.BoxGeometry(0.08, 0.48, 1.35);
    ventParts.push(ventFrame);
    for (let l = -1; l <= 1; l += 1) {
      const slat = new THREE.BoxGeometry(0.11, 0.05, 1.24);
      slat.rotateZ(0.42);
      slat.translate(0.02, l * 0.12, 0);
      ventParts.push(slat);
    }
    const sideVentGeo = this.trackGeo(safeMergeGeometries(ventParts, { keepUv: false }));
    for (let p = 0; p < ventParts.length; p += 1) {
      ventParts[p].dispose();
    }
    const westVent = new THREE.Mesh(sideVentGeo, metalMat);
    westVent.position.set(minX - 0.02, floorY + 2.95, -14.6);
    westVent.rotation.y = Math.PI;
    store.add(westVent);
    const eastVent = new THREE.Mesh(sideVentGeo, metalMat);
    eastVent.position.set(maxX + 0.02, floorY + 2.95, -16.8);
    store.add(eastVent);

    // Open aluminum-framed glass doors swung outward beside doorway
    const doorLeafGeo = this.trackGeo(new THREE.BoxGeometry(0.08, 2.55, 0.95));
    const leftDoor = new THREE.Mesh(doorLeafGeo, glassMat);
    leftDoor.position.set(doorMinX - 0.06, floorY + 1.3, maxZ + 0.5);
    leftDoor.rotation.y = -0.25;
    store.add(leftDoor);

    const rightDoor = new THREE.Mesh(doorLeafGeo, glassMat);
    rightDoor.position.set(doorMaxX + 0.06, floorY + 1.3, maxZ + 0.5);
    rightDoor.rotation.y = 0.25;
    store.add(rightDoor);

    // Roof Slab + Parapet Trim + Awning + Weathered TENGAH MART Signboard + AC Condenser
    const roofSlabGeo = this.trackGeo(new THREE.BoxGeometry(12.6, 0.32, 10.6));
    const roofSlab = new THREE.Mesh(roofSlabGeo, tileFloorMat);
    roofSlab.position.set(-18, ceilingY + 0.16, -16);
    roofSlab.castShadow = true;
    roofSlab.receiveShadow = true;
    store.add(roofSlab);

    const parapetFrontGeo = this.trackGeo(new THREE.BoxGeometry(12.7, 0.58, 0.25));
    const parapetFront = new THREE.Mesh(parapetFrontGeo, stripeGreenMat);
    parapetFront.position.set(-18, ceilingY + 0.52, maxZ + 0.18);
    store.add(parapetFront);

    const stripeBandGeo = this.trackGeo(new THREE.BoxGeometry(12.72, 0.18, 0.27));
    const stripeBand = new THREE.Mesh(stripeBandGeo, accentOrangeMat);
    stripeBand.position.set(-18, ceilingY + 0.25, maxZ + 0.19);
    store.add(stripeBand);

    // Storefront protective awning + orange valance trim + brackets (keeps doorway clear)
    const storeAwningGeo = this.trackGeo(new THREE.BoxGeometry(11.6, 0.11, 1.45));
    const storeAwning = new THREE.Mesh(storeAwningGeo, stripeGreenMat);
    storeAwning.position.set(-18, doorTopY + 0.04, maxZ + 0.72);
    storeAwning.rotation.x = 0.16;
    storeAwning.castShadow = true;
    store.add(storeAwning);

    const storeValanceGeo = this.trackGeo(new THREE.BoxGeometry(11.62, 0.16, 0.07));
    const storeValance = new THREE.Mesh(storeValanceGeo, accentOrangeMat);
    storeValance.position.set(-18, doorTopY - 0.12, maxZ + 1.44);
    store.add(storeValance);

    const strutGeo = this.trackGeo(new THREE.BoxGeometry(0.08, 0.07, 1.15));
    for (const bx of [-22.4, -19.8, -16.2, -13.6]) {
      const strut = new THREE.Mesh(strutGeo, metalMat);
      strut.position.set(bx, doorTopY - 0.24, maxZ + 0.55);
      strut.rotation.x = -0.35;
      store.add(strut);
    }

    const signGeo = this.trackGeo(new THREE.BoxGeometry(5.6, 0.86, 0.16));
    const sign = new THREE.Mesh(signGeo, stripeGreenMat);
    sign.position.set(-18, doorTopY + 0.58, maxZ + 0.12);
    store.add(sign);

    const martFaceMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: textures.signTengahMart,
        roughness: 0.78,
        metalness: 0.08,
      }),
    );
    const martFaceGeo = this.trackGeo(new THREE.PlaneGeometry(5.44, 0.76));
    const martFace = new THREE.Mesh(martFaceGeo, martFaceMat);
    martFace.position.set(-18, doorTopY + 0.58, maxZ + 0.215);
    store.add(martFace);

    const acGeo = this.trackGeo(new THREE.BoxGeometry(1.1, 0.72, 0.75));
    const acUnit = new THREE.Mesh(acGeo, metalMat);
    acUnit.position.set(-21.5, ceilingY + 0.68, -18.5);
    acUnit.castShadow = true;
    store.add(acUnit);

    // Wall-mounted exterior AC condensers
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

    // Interior Props: 2 Stocked Gondola Shelf Aisles (leaving wide central walkway!)
    const shelfFrameGeo = this.trackGeo(new THREE.BoxGeometry(0.88, 1.62, 4.3));
    const itemBoxGeo = this.trackGeo(new THREE.BoxGeometry(0.28, 0.28, 0.36));
    const shelfXCoords = [-20.8, -15.4];
    const itemColors = [accentOrangeMat, stripeGreenMat, tileFloorMat];

    for (let s = 0; s < shelfXCoords.length; s += 1) {
      const sx = shelfXCoords[s];
      const sz = -16.2;
      const shelf = new THREE.Mesh(shelfFrameGeo, metalMat);
      shelf.position.set(sx, floorY + 0.81, sz);
      shelf.castShadow = true;
      shelf.receiveShadow = true;
      store.add(shelf);
      collisionWorld.addBox(sx, sz, 0.94, 4.36, 0);

      for (let b = 0; b < 5; b += 1) {
        const boxMesh = new THREE.Mesh(
          itemBoxGeo,
          itemColors[(s + b) % itemColors.length],
        );
        boxMesh.position.set(sx + (b % 2 === 0 ? -0.22 : 0.22), floorY + 1.76, sz - 1.5 + b * 0.75);
        store.add(boxMesh);
      }
    }

    // Back-wall Refrigerated Beverage Coolers with soft cyan glow
    const coolerGeo = this.trackGeo(new THREE.BoxGeometry(6.2, 2.2, 0.76));
    const cooler = new THREE.Mesh(coolerGeo, metalMat);
    cooler.position.set(-18.5, floorY + 1.1, minZ + wallT + 0.42);
    cooler.castShadow = true;
    store.add(cooler);
    collisionWorld.addBox(-18.5, minZ + wallT + 0.42, 6.26, 0.82, 0);

    const coolerDoorGeo = this.trackGeo(new THREE.BoxGeometry(1.3, 1.72, 0.06));
    for (let d = 0; d < 4; d += 1) {
      const doorGlass = new THREE.Mesh(coolerDoorGeo, coolerGlowMat);
      doorGlass.position.set(-20.8 + d * 1.52, floorY + 1.16, minZ + wallT + 0.82);
      store.add(doorGlass);
    }

    // Checkout Counter & Cash Register in SE interior corner
    const counterGeo = this.trackGeo(new THREE.BoxGeometry(1.15, 1.02, 2.35));
    const counter = new THREE.Mesh(counterGeo, accentOrangeMat);
    counter.position.set(-13.45, floorY + 0.51, -13.1);
    counter.castShadow = true;
    counter.receiveShadow = true;
    store.add(counter);
    collisionWorld.addBox(-13.45, -13.1, 1.22, 2.4, 0);

    const regGeo = this.trackGeo(new THREE.BoxGeometry(0.42, 0.34, 0.45));
    const register = new THREE.Mesh(regGeo, metalMat);
    register.position.set(-13.45, floorY + 1.19, -13.5);
    store.add(register);

    // 2 Interior Emissive Ceiling Fixtures + Soft Floor Glow Quads (zero PointLights!)
    const tubeGeo = this.trackGeo(new THREE.BoxGeometry(1.6, 0.08, 0.26));
    for (const lz of [-18.2, -13.8]) {
      const fixture = new THREE.Mesh(tubeGeo, this.indoorLampMat);
      fixture.position.set(-18.0, ceilingY - 0.05, lz);
      store.add(fixture);

      const floorGlow = new THREE.Mesh(poolGeo, this.interiorGlowMat);
      floorGlow.position.set(-18.0, floorY + 0.025, lz);
      floorGlow.scale.set(6.2, 1, 5.2);
      floorGlow.renderOrder = 6;
      floorGlow.frustumCulled = false;
      store.add(floorGlow);
    }

    this.group.add(store);
    void wallH;
  }

  private buildCoastalCafe(
    collisionWorld: CollisionWorld,
    textures: ProceduralTextureLibrary,
    poolGeo: THREE.PlaneGeometry,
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
        bumpMap: textures.pierTimber.bumpMap,
        bumpScale: 0.03,
        roughnessMap: textures.pierTimber.roughnessMap,
        roughness: 1.0,
      }),
    );

    const wallCreamMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe8d9be,
        map: textures.plasterWeathered.map,
        bumpMap: textures.plasterWeathered.bumpMap,
        bumpScale: 0.04,
        roughnessMap: textures.plasterWeathered.roughnessMap,
        roughness: 1.0,
      }),
    );

    const tealTrimMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2e6461,
        roughness: 0.76,
      }),
    );

    const roofClayMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x994a36,
        roughness: 0.8,
      }),
    );

    const darkWoodMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x523926,
        bumpMap: textures.pierTimber.bumpMap,
        bumpScale: 0.02,
        roughness: 0.85,
      }),
    );

    const chalkboardMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x222927,
        roughness: 0.92,
      }),
    );

    const steelMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xaab4bc,
        roughness: 0.36,
        metalness: 0.65,
      }),
    );

    // Interior Timber Deck + Outdoor Patio connecting cleanly to sidewalk (z = -6.2)
    const deckGeo = this.trackGeo(new THREE.BoxGeometry(13.0, 0.34, 15.8));
    const deckMesh = new THREE.Mesh(deckGeo, timberFloorMat);
    deckMesh.position.set(cx, floorY - 0.17, -14.0);
    deckMesh.receiveShadow = true;
    cafe.add(deckMesh);
    collisionWorld.addWalkableSurface(minX - 0.2, maxX + 0.2, minZ - 0.2, -6.0, floorY, 0.75);

    const addWallSegment = (
      segX: number,
      segZ: number,
      w: number,
      d: number,
      minY = floorY,
      maxY = ceilingY,
    ): void => {
      const h = maxY - minY;
      const geo = this.trackGeo(new THREE.BoxGeometry(w, h, d));
      const mesh = new THREE.Mesh(geo, wallCreamMat);
      mesh.position.set(segX, minY + h * 0.5, segZ);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      cafe.add(mesh);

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

    // 5 Wall Segments + Doorway Overhead Lintel (wide 3.2m open entrance)
    addWallSegment(cx, minZ + wallT * 0.5, maxX - minX, wallT); // North back wall
    addWallSegment(minX + wallT * 0.5, cz, wallT, maxZ - minZ); // West left wall
    addWallSegment(maxX - wallT * 0.5, cz, wallT, maxZ - minZ); // East right wall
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

    // Folded-open teal wooden bifold shutters beside the open entrance
    const shutterGeo = this.trackGeo(new THREE.BoxGeometry(0.1, 2.55, 0.85));
    for (const [sx, rot] of [
      [doorMinX - 0.1, -0.35],
      [doorMaxX + 0.1, 0.35],
    ] as const) {
      const shutter = new THREE.Mesh(shutterGeo, tealTrimMat);
      shutter.position.set(sx, floorY + 1.3, maxZ + 0.45);
      shutter.rotation.y = rot;
      shutter.castShadow = true;
      cafe.add(shutter);
    }

    // Merged recessed louvered tropical shuttered windows (front flanking & side walls)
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
    const cafeWinFrameGeo = this.trackGeo(safeMergeGeometries(cafeWinFrameParts, { keepUv: false }));
    for (let p = 0; p < cafeWinFrameParts.length; p += 1) {
      cafeWinFrameParts[p].dispose();
    }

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
    const cafeShutterGeo = this.trackGeo(safeMergeGeometries(cafeShutterParts, { keepUv: false }));
    for (let p = 0; p < cafeShutterParts.length; p += 1) {
      cafeShutterParts[p].dispose();
    }

    const cafeWinPlacements: Array<{ x: number; z: number; rotY: number }> = [
      { x: 14.3, z: maxZ + 0.03, rotY: 0 },
      { x: 22.7, z: maxZ + 0.03, rotY: 0 },
      { x: minX - 0.03, z: -15.6, rotY: -Math.PI / 2 },
      { x: maxX + 0.03, z: -15.6, rotY: Math.PI / 2 },
    ];
    for (let w = 0; w < cafeWinPlacements.length; w += 1) {
      const wp = cafeWinPlacements[w];
      const frame = new THREE.Mesh(cafeWinFrameGeo, darkWoodMat);
      frame.position.set(wp.x, floorY + 1.65, wp.z);
      frame.rotation.y = wp.rotY;
      frame.castShadow = true;
      cafe.add(frame);

      const louvers = new THREE.Mesh(cafeShutterGeo, tealTrimMat);
      louvers.position.set(wp.x, floorY + 1.65, wp.z);
      louvers.rotation.y = wp.rotY;
      louvers.castShadow = true;
      cafe.add(louvers);
    }

    // Café Ceiling Slab, Pitched Roof, Enriched Front Awning & Weathered KOPI CAFE Signboard
    const ceilingSlabGeo = this.trackGeo(new THREE.BoxGeometry(13.2, 0.24, 11.0));
    const ceilingSlab = new THREE.Mesh(ceilingSlabGeo, darkWoodMat);
    ceilingSlab.position.set(cx, ceilingY + 0.12, cz);
    ceilingSlab.castShadow = true;
    ceilingSlab.receiveShadow = true;
    cafe.add(ceilingSlab);

    const roofConeGeo = this.trackGeo(new THREE.ConeGeometry(9.2, 2.15, 4));
    roofConeGeo.rotateY(Math.PI / 4);
    const pitchedRoof = new THREE.Mesh(roofConeGeo, roofClayMat);
    pitchedRoof.position.set(cx, ceilingY + 1.25, cz);
    pitchedRoof.scale.set(1.06, 1, 0.88);
    pitchedRoof.castShadow = true;
    pitchedRoof.receiveShadow = true;
    cafe.add(pitchedRoof);

    const awningGeo = this.trackGeo(new THREE.BoxGeometry(12.2, 0.12, 1.9));
    const awning = new THREE.Mesh(awningGeo, roofClayMat);
    awning.position.set(cx, doorTopY + 0.08, maxZ + 0.92);
    awning.rotation.x = 0.16;
    awning.castShadow = true;
    cafe.add(awning);

    const cafeValanceGeo = this.trackGeo(new THREE.BoxGeometry(12.24, 0.18, 0.08));
    const cafeValance = new THREE.Mesh(cafeValanceGeo, tealTrimMat);
    cafeValance.position.set(cx, doorTopY - 0.14, maxZ + 1.84);
    cafe.add(cafeValance);

    const braceGeo = this.trackGeo(new THREE.BoxGeometry(0.1, 0.09, 1.4));
    for (const bx of [13.2, 16.2, 20.8, 23.8]) {
      const brace = new THREE.Mesh(braceGeo, darkWoodMat);
      brace.position.set(bx, doorTopY - 0.28, maxZ + 0.65);
      brace.rotation.x = -0.42;
      cafe.add(brace);
    }

    const signGeo = this.trackGeo(new THREE.BoxGeometry(5.2, 0.76, 0.16));
    const sign = new THREE.Mesh(signGeo, tealTrimMat);
    sign.position.set(cx, doorTopY + 0.56, maxZ + 0.14);
    cafe.add(sign);

    const cafeFaceMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: textures.signKopiCafe,
        roughness: 0.8,
        metalness: 0.06,
      }),
    );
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

    // Interior Props: Espresso Counter + Chalkboard Menu + 3 Indoor Dining Tables
    const counterGeo = this.trackGeo(new THREE.BoxGeometry(5.4, 1.04, 1.05));
    const counter = new THREE.Mesh(counterGeo, darkWoodMat);
    counter.position.set(20.6, floorY + 0.52, -19.6);
    counter.castShadow = true;
    counter.receiveShadow = true;
    cafe.add(counter);
    collisionWorld.addBox(20.6, -19.6, 5.46, 1.12, 0);

    const espressoGeo = this.trackGeo(new THREE.BoxGeometry(0.95, 0.52, 0.58));
    const espresso = new THREE.Mesh(espressoGeo, steelMat);
    espresso.position.set(21.4, floorY + 1.3, -19.6);
    cafe.add(espresso);

    const chalkboardGeo = this.trackGeo(new THREE.BoxGeometry(3.4, 1.45, 0.08));
    const chalkboard = new THREE.Mesh(chalkboardGeo, chalkboardMat);
    chalkboard.position.set(20.6, floorY + 2.15, minZ + wallT + 0.06);
    cafe.add(chalkboard);

    const tableTopGeo = this.trackGeo(new THREE.CylinderGeometry(0.62, 0.62, 0.08, 12));
    const tableLegGeo = this.trackGeo(new THREE.CylinderGeometry(0.08, 0.12, 0.72, 8));
    const stoolGeo = this.trackGeo(new THREE.CylinderGeometry(0.21, 0.18, 0.46, 8));

    const indoorTables: Array<[number, number]> = [
      [14.5, -14.6],
      [14.5, -18.5],
      [22.4, -14.8],
    ];
    for (let t = 0; t < indoorTables.length; t += 1) {
      const [tx, tz] = indoorTables[t];
      const leg = new THREE.Mesh(tableLegGeo, darkWoodMat);
      leg.position.set(tx, floorY + 0.36, tz);
      leg.castShadow = true;
      cafe.add(leg);

      const top = new THREE.Mesh(tableTopGeo, timberFloorMat);
      top.position.set(tx, floorY + 0.74, tz);
      top.castShadow = true;
      top.receiveShadow = true;
      cafe.add(top);
      collisionWorld.addCircle(tx, tz, 0.68);

      for (const szOff of [-0.88, 0.88]) {
        const stool = new THREE.Mesh(stoolGeo, tealTrimMat);
        stool.position.set(tx, floorY + 0.23, tz + szOff);
        cafe.add(stool);
      }
    }

    // Outdoor Patio Café Umbrella Table on East edge (keeps South entrance path open)
    const patioTableX = 22.8;
    const patioTableZ = -8.6;
    const patioLeg = new THREE.Mesh(tableLegGeo, darkWoodMat);
    patioLeg.position.set(patioTableX, floorY + 0.36, patioTableZ);
    cafe.add(patioLeg);
    const patioTop = new THREE.Mesh(tableTopGeo, timberFloorMat);
    patioTop.position.set(patioTableX, floorY + 0.74, patioTableZ);
    patioTop.castShadow = true;
    cafe.add(patioTop);
    const poleGeo = this.trackGeo(new THREE.CylinderGeometry(0.035, 0.04, 2.35, 6));
    const umbPole = new THREE.Mesh(poleGeo, darkWoodMat);
    umbPole.position.set(patioTableX, floorY + 1.4, patioTableZ);
    cafe.add(umbPole);
    const umbCanopyGeo = this.trackGeo(new THREE.ConeGeometry(1.45, 0.55, 8));
    const umbCanopy = new THREE.Mesh(umbCanopyGeo, wallCreamMat);
    umbCanopy.position.set(patioTableX, floorY + 2.55, patioTableZ);
    umbCanopy.castShadow = true;
    cafe.add(umbCanopy);
    collisionWorld.addCircle(patioTableX, patioTableZ, 0.72);

    // 3 Warm Hanging Pendant Lamps + Soft Floor Glow Quads (zero PointLights!)
    const cordGeo = this.trackGeo(new THREE.CylinderGeometry(0.015, 0.015, 0.85, 5));
    const shadeGeo = this.trackGeo(new THREE.ConeGeometry(0.28, 0.22, 8));
    const bulbGeo = this.trackGeo(new THREE.SphereGeometry(0.11, 8, 6));
    const pendantCoords: Array<[number, number]> = [
      [15.2, -16.2],
      [20.6, -19.2],
      [21.2, -14.6],
    ];
    for (let p = 0; p < pendantCoords.length; p += 1) {
      const [px, pz] = pendantCoords[p];
      const cord = new THREE.Mesh(cordGeo, darkWoodMat);
      cord.position.set(px, ceilingY - 0.42, pz);
      cafe.add(cord);

      const shade = new THREE.Mesh(shadeGeo, tealTrimMat);
      shade.position.set(px, ceilingY - 0.86, pz);
      cafe.add(shade);

      const bulb = new THREE.Mesh(bulbGeo, this.indoorLampMat);
      bulb.position.set(px, ceilingY - 0.96, pz);
      cafe.add(bulb);

      const glow = new THREE.Mesh(poolGeo, this.interiorGlowMat);
      glow.position.set(px, floorY + 0.025, pz);
      glow.scale.set(5.4, 1, 5.4);
      glow.renderOrder = 6;
      glow.frustumCulled = false;
      cafe.add(glow);
    }

    this.group.add(cafe);
  }

  private buildShophouses(
    collisionWorld: CollisionWorld,
    textures: ProceduralTextureLibrary,
    poolGeo: THREE.PlaneGeometry,
  ): void {
    const darkInteriorMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1b191d,
        roughness: 0.95,
      }),
    );

    const vineMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3c5d30,
        roughness: 0.9,
      }),
    );

    // Reusable merged recessed window frame (+X facing)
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
    const shophouseWinFrameGeo = this.trackGeo(safeMergeGeometries(winFrameParts, { keepUv: false }));
    for (let p = 0; p < winFrameParts.length; p += 1) {
      winFrameParts[p].dispose();
    }

    // Reusable merged louvered tropical shutter leaf (+X facing, centered around local origin)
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
    const shutterLeafGeo = this.trackGeo(safeMergeGeometries(shutterLeafParts, { keepUv: false }));
    for (let p = 0; p < shutterLeafParts.length; p += 1) {
      shutterLeafParts[p].dispose();
    }

    const corbelGeo = this.trackGeo(new THREE.BoxGeometry(0.56, 0.08, 0.09));
    const litPaneGeo = this.trackGeo(new THREE.BoxGeometry(0.08, 0.94, 0.88));

    for (let i = 0; i < SHOPHOUSE_SPECS.length; i += 1) {
      const s = SHOPHOUSE_SPECS[i];
      const baseY = TOWN_ELEVATION - 0.12;
      const storyH = 2.95;
      const totalH = s.stories * storyH;

      const house = new THREE.Group();
      house.name = s.name;
      house.position.set(s.cx, baseY, s.cz);
      house.rotation.y = s.yaw;

      const wallMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: s.wallColor,
          map: textures.plasterWeathered.map,
          bumpMap: textures.plasterWeathered.bumpMap,
          bumpScale: 0.045,
          roughnessMap: textures.plasterWeathered.roughnessMap,
          roughness: 1.0,
        }),
      );
      const trimMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: s.trimColor,
          bumpMap: textures.sidewalk.bumpMap,
          bumpScale: 0.028,
          roughnessMap: textures.sidewalk.roughnessMap,
          roughness: 1.0,
        }),
      );
      const roofMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: s.roofColor,
          roughness: 0.82,
        }),
      );
      const shutterMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: s.shutterColor,
          roughness: 0.85,
        }),
      );
      const signMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: s.signColor,
          roughness: 0.8,
        }),
      );

      // Local space always faces +X; house.rotation.y rotates it to street frontage
      const cosR = Math.cos(s.yaw);
      const sinR = Math.sin(s.yaw);
      const toWorldX = (lx: number, lz: number): number => s.cx + lx * cosR + lz * sinR;
      const toWorldZ = (lx: number, lz: number): number => s.cz - lx * sinR + lz * cosR;

      const plinthGeo = this.trackGeo(
        new THREE.BoxGeometry(s.widthDepth + 0.35, 0.35, s.frontSpan + 0.35),
      );
      const plinth = new THREE.Mesh(plinthGeo, trimMat);
      plinth.position.y = 0.18;
      plinth.receiveShadow = true;
      house.add(plinth);

      const bodyGeo = this.trackGeo(new THREE.BoxGeometry(s.widthDepth, totalH, s.frontSpan));
      const body = new THREE.Mesh(bodyGeo, wallMat);
      body.position.y = 0.25 + totalH * 0.5;
      body.castShadow = true;
      body.receiveShadow = true;
      house.add(body);

      const roofGeo = this.trackGeo(
        new THREE.ConeGeometry(Math.max(s.widthDepth, s.frontSpan) * 0.74, 2.0, 4),
      );
      roofGeo.rotateY(Math.PI / 4);
      const roof = new THREE.Mesh(roofGeo, roofMat);
      roof.position.y = 0.25 + totalH + 0.92;
      roof.scale.set(
        (s.widthDepth + 0.9) / Math.max(s.widthDepth, s.frontSpan),
        1,
        (s.frontSpan + 0.9) / Math.max(s.widthDepth, s.frontSpan),
      );
      roof.castShadow = true;
      roof.receiveShadow = true;
      house.add(roof);

      const frontX = s.widthDepth * 0.5;
      const awningDepth = 1.65;
      const awningGeo = this.trackGeo(
        new THREE.BoxGeometry(awningDepth, 0.14, s.frontSpan + 0.2),
      );
      const awning = new THREE.Mesh(awningGeo, roofMat);
      awning.position.set(frontX + awningDepth * 0.5, 2.75, 0);
      awning.rotation.z = -0.14;
      awning.castShadow = true;
      awning.receiveShadow = true;
      house.add(awning);

      // Decorative front awning valance trim along drip edge
      const valanceGeo = this.trackGeo(
        new THREE.BoxGeometry(0.08, 0.17, s.frontSpan + 0.24),
      );
      const valance = new THREE.Mesh(valanceGeo, trimMat);
      valance.position.set(frontX + awningDepth - 0.02, 2.57, 0);
      house.add(valance);

      const postGeo = this.trackGeo(new THREE.BoxGeometry(0.18, 2.68, 0.18));
      const postLocalX = frontX + (awningDepth - 0.18);
      for (const pz of [-s.frontSpan * 0.42, 0, s.frontSpan * 0.42]) {
        const post = new THREE.Mesh(postGeo, trimMat);
        post.position.set(postLocalX, 1.45, pz);
        post.castShadow = true;
        house.add(post);

        const corbel = new THREE.Mesh(corbelGeo, trimMat);
        corbel.position.set(postLocalX - 0.2, 2.42, pz);
        corbel.rotation.z = 0.65;
        house.add(corbel);

        collisionWorld.addCircle(toWorldX(postLocalX, pz), toWorldZ(postLocalX, pz), 0.16);
      }

      const doorGeo = this.trackGeo(new THREE.BoxGeometry(0.18, 2.15, 1.3));
      const door = new THREE.Mesh(doorGeo, darkInteriorMat);
      door.position.set(frontX + 0.02, 1.32, 0);
      house.add(door);

      const addDetailedWindow = (wy: number, wz: number, isLit: boolean, paneSeed: number): void => {
        const frame = new THREE.Mesh(shophouseWinFrameGeo, trimMat);
        frame.position.set(frontX + 0.055, wy, wz);
        frame.castShadow = true;
        house.add(frame);

        if (isLit) {
          const paneMat = paneSeed % 2 === 0 ? this.litWindowMatWarm : this.litWindowMatAmber;
          const pane = new THREE.Mesh(litPaneGeo, paneMat);
          pane.position.set(frontX + 0.045, wy, wz);
          house.add(pane);

          for (const dir of [-1, 1] as const) {
            const openLeaf = new THREE.Mesh(shutterLeafGeo, shutterMat);
            openLeaf.position.set(frontX + 0.1, wy, wz + dir * 0.76);
            openLeaf.rotation.y = dir * -0.25;
            openLeaf.castShadow = true;
            house.add(openLeaf);
          }
        } else {
          const darkBacking = new THREE.Mesh(litPaneGeo, darkInteriorMat);
          darkBacking.position.set(frontX + 0.02, wy, wz);
          house.add(darkBacking);

          for (const dir of [-1, 1] as const) {
            const closedLeaf = new THREE.Mesh(shutterLeafGeo, shutterMat);
            closedLeaf.position.set(frontX + 0.065, wy, wz + dir * 0.235);
            closedLeaf.castShadow = true;
            house.add(closedLeaf);
          }
        }
      };

      const groundOffsets = [-s.frontSpan * 0.27, s.frontSpan * 0.27];
      for (let wIdx = 0; wIdx < groundOffsets.length; wIdx += 1) {
        const wz = groundOffsets[wIdx];
        const isLit = s.litGroundWindowIndex === wIdx;
        addDetailedWindow(1.65, wz, isLit, i);

        if (isLit) {
          const spill = new THREE.Mesh(poolGeo, this.windowSpillMat);
          spill.position.set(
            toWorldX(frontX + 0.85, wz),
            STREET_BOUNDS.sidewalkY + 0.052,
            toWorldZ(frontX + 0.85, wz),
          );
          spill.scale.set(2.2, 1, 2.4);
          spill.renderOrder = 8;
          spill.frustumCulled = false;
          this.group.add(spill);
          this.windowSpills.push(spill);
        }
      }

      // Signboard backing + weathered canvas faceplate
      const signGeo = this.trackGeo(new THREE.BoxGeometry(0.14, 0.58, 3.6));
      const sign = new THREE.Mesh(signGeo, signMat);
      sign.position.set(frontX + 0.1, 2.98, 0);
      house.add(sign);

      const signTex = textures.shophouseSigns[i % textures.shophouseSigns.length];
      const signFaceMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          map: signTex,
          roughness: 0.8,
          metalness: 0.05,
        }),
      );
      const signFaceGeo = this.trackGeo(new THREE.PlaneGeometry(3.44, 0.48));
      signFaceGeo.rotateY(Math.PI / 2);
      const signFace = new THREE.Mesh(signFaceGeo, signFaceMat);
      signFace.position.set(frontX + 0.185, 2.98, 0);
      house.add(signFace);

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
          const railGeo = this.trackGeo(safeMergeGeometries(railParts, { keepUv: false }));
          for (let p = 0; p < railParts.length; p += 1) {
            railParts[p].dispose();
          }

          const rail = new THREE.Mesh(railGeo, trimMat);
          rail.position.set(frontX + (awningDepth - 0.16), 3.35, 0);
          rail.castShadow = true;
          house.add(rail);
        }
      }

      const vineGeo = this.trackGeo(new THREE.BoxGeometry(0.18, 1.6 + (i % 2) * 0.9, 1.8));
      const vine = new THREE.Mesh(vineGeo, vineMat);
      vine.position.set(frontX + 0.04, 1.0, s.frontSpan * 0.34);
      vine.castShadow = true;
      house.add(vine);

      // Exterior wall-mounted AC condenser locations (side walls, clear of front windows)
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

      this.group.add(house);

      collisionWorld.addBox(s.cx, s.cz, s.widthDepth, s.frontSpan, s.yaw);

      // Axis-aligned world bounds for camera spring-arm occlusion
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
    }
  }

  private buildTownUrbanDetails(
    collisionWorld: CollisionWorld,
    textures: ProceduralTextureLibrary,
  ): void {
    const dummy = new THREE.Object3D();

    // 1. Instanced Exterior Wall-Mounted AC Condenser Boxes
    if (this.acMounts.length > 0) {
      const acMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xd0cec4,
          roughness: 0.62,
          metalness: 0.28,
        }),
      );
      const acGrilleMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: 0x202428,
          roughness: 0.72,
          metalness: 0.35,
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

      const acCasingGeo = this.trackGeo(safeMergeGeometries(casingParts, { keepUv: false }));
      for (let i = 0; i < casingParts.length; i += 1) {
        casingParts[i].dispose();
      }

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
      const acGrilleGeo = this.trackGeo(safeMergeGeometries(grilleParts, { keepUv: false }));
      for (let i = 0; i < grilleParts.length; i += 1) {
        grilleParts[i].dispose();
      }

      const acCasings = new THREE.InstancedMesh(acCasingGeo, acMat, this.acMounts.length);
      acCasings.name = 'InstancedAcCondensers';
      acCasings.castShadow = true;
      acCasings.receiveShadow = true;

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
      this.instancedMeshes.push(acCasings, acGrilles);
      this.group.add(acCasings, acGrilles);
    }

    // 2. Instanced Tropical Park Benches (slatted wood + cast iron legs/arms)
    const benchWoodMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x875f3d,
        map: textures.pierTimber.map,
        bumpMap: textures.pierTimber.bumpMap,
        bumpScale: 0.025,
        roughnessMap: textures.pierTimber.roughnessMap,
        roughness: 1.0,
      }),
    );
    const benchIronMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x24292e,
        roughness: 0.56,
        metalness: 0.52,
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
    const benchWoodGeo = this.trackGeo(safeMergeGeometries(benchWoodParts, { keepUv: true }));
    for (let i = 0; i < benchWoodParts.length; i += 1) {
      benchWoodParts[i].dispose();
    }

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
    const benchIronGeo = this.trackGeo(safeMergeGeometries(benchIronParts, { keepUv: false }));
    for (let i = 0; i < benchIronParts.length; i += 1) {
      benchIronParts[i].dispose();
    }

    const benchPlacements: Array<{ x: number; y: number; z: number; yaw: number }> = [
      // Void-Deck Plaza perimeter bays (floorY = 2.24)
      { x: 16.5, y: 2.24, z: 13.8, yaw: 0 },
      { x: 25.5, y: 2.24, z: 13.8, yaw: 0 },
      { x: 16.5, y: 2.24, z: 28.2, yaw: Math.PI },
      { x: 25.5, y: 2.24, z: 28.2, yaw: Math.PI },
      // Harbor Pier promenade overlook flanks
      { x: -7.2, y: TOWN_ELEVATION, z: 72.0, yaw: -0.35 },
      { x: 7.2, y: TOWN_ELEVATION, z: 72.0, yaw: 0.35 },
      // Town pocket verges (clear of sidewalks, roads, and doorways)
      { x: -7.6, y: TOWN_ELEVATION, z: -24.5, yaw: Math.PI / 2 },
      { x: 7.6, y: TOWN_ELEVATION, z: -24.5, yaw: -Math.PI / 2 },
      { x: -27.5, y: TOWN_ELEVATION, z: -7.6, yaw: 0 },
      { x: 28.5, y: TOWN_ELEVATION, z: 7.6, yaw: Math.PI },
    ];

    const benchWoodInst = new THREE.InstancedMesh(benchWoodGeo, benchWoodMat, benchPlacements.length);
    benchWoodInst.name = 'InstancedTownBenchWood';
    benchWoodInst.castShadow = true;
    benchWoodInst.receiveShadow = true;

    const benchIronInst = new THREE.InstancedMesh(benchIronGeo, benchIronMat, benchPlacements.length);
    benchIronInst.name = 'InstancedTownBenchIron';
    benchIronInst.castShadow = true;

    for (let i = 0; i < benchPlacements.length; i += 1) {
      const b = benchPlacements[i];
      dummy.position.set(b.x, b.y, b.z);
      dummy.rotation.set(0, b.yaw, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      benchWoodInst.setMatrixAt(i, dummy.matrix);
      benchIronInst.setMatrixAt(i, dummy.matrix);
      collisionWorld.addBox(b.x, b.z, 1.82, 0.72, b.yaw);
    }
    benchWoodInst.instanceMatrix.needsUpdate = true;
    benchIronInst.instanceMatrix.needsUpdate = true;
    this.instancedMeshes.push(benchWoodInst, benchIronInst);
    this.group.add(benchWoodInst, benchIronInst);

    // 3. Instanced Framed Coastal Wooden Crates & Ribbed Steel Drums
    const crateGeo = this.trackGeo(createFramedCrateGeometry());
    const crateMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x8d6c49,
        map: textures.pierTimber.map,
        bumpMap: textures.pierTimber.bumpMap,
        bumpScale: 0.03,
        roughnessMap: textures.pierTimber.roughnessMap,
        roughness: 1.0,
      }),
    );

    const drumGeo = this.trackGeo(createSteelDrumGeometry());
    const drumMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.58,
        metalness: 0.42,
      }),
    );

    const cratePlacements: Array<[number, number, number, number, number]> = [
      // Harbor Pier edges (leaving >3.2m center walkway & spawn (0, 85) clear)
      [-1.92, PIER_BOUNDS.deckY, 82.8, 0.14, 0.88],
      [1.92, PIER_BOUNDS.deckY, 91.6, -0.25, 0.92],
      [-1.92, PIER_BOUNDS.deckY, 100.4, 0.32, 0.86],
      [1.88, PIER_BOUNDS.deckY, 109.2, -0.18, 0.9],
      // Convenience Store East wall corner & Bus Shelter back corner
      [-11.3, TOWN_ELEVATION, -12.8, 0.18, 0.94],
      [-10.9, STREET_BOUNDS.sidewalkY, 12.6, 0.42, 0.88],
      // Shophouse veranda corners (away from central doors)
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
    ];

    const crateInst = new THREE.InstancedMesh(crateGeo, crateMat, cratePlacements.length);
    crateInst.name = 'InstancedTownCrates';
    crateInst.castShadow = true;
    crateInst.receiveShadow = true;

    for (let i = 0; i < cratePlacements.length; i += 1) {
      const [cx, baseY, cz, rotY, sc] = cratePlacements[i];
      dummy.position.set(cx, baseY + 0.4 * sc, cz);
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.setScalar(sc);
      dummy.updateMatrix();
      crateInst.setMatrixAt(i, dummy.matrix);
      collisionWorld.addBox(cx, cz, 0.88 * sc, 0.88 * sc, rotY);
    }
    crateInst.instanceMatrix.needsUpdate = true;
    this.instancedMeshes.push(crateInst);
    this.group.add(crateInst);

    const drumPlacements: Array<[number, number, number, number, number]> = [
      // Harbor Pier
      [-1.95, PIER_BOUNDS.deckY, 83.75, 0.4, 0x3b6b6c],
      [1.96, PIER_BOUNDS.deckY, 92.55, 1.1, 0x994b34],
      [1.94, PIER_BOUNDS.deckY, 108.25, 2.0, 0x9c7634],
      // Town corners beside shophouses & Convenience Store
      [-11.35, TOWN_ELEVATION, -13.75, 0.8, 0x3b6b6c],
      [7.15, TOWN_ELEVATION, 51.4, 1.7, 0x8f4632],
      [-7.15, TOWN_ELEVATION, -32.8, 2.4, 0x456056],
      [-32.5, TOWN_ELEVATION, 7.15, 0.3, 0x9c7634],
      [36.5, TOWN_ELEVATION, -7.15, 1.9, 0x994b34],
    ];

    const drumInst = new THREE.InstancedMesh(drumGeo, drumMat, drumPlacements.length);
    drumInst.name = 'InstancedTownDrums';
    drumInst.castShadow = true;
    drumInst.receiveShadow = true;

    const drumColor = new THREE.Color();
    for (let i = 0; i < drumPlacements.length; i += 1) {
      const [dx, baseY, dz, rotY, hex] = drumPlacements[i];
      dummy.position.set(dx, baseY + 0.44, dz);
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      drumInst.setMatrixAt(i, dummy.matrix);
      drumColor.setHex(hex);
      drumInst.setColorAt(i, drumColor);
      collisionWorld.addCircle(dx, dz, 0.34);
    }
    drumInst.instanceMatrix.needsUpdate = true;
    if (drumInst.instanceColor) {
      drumInst.instanceColor.needsUpdate = true;
    }
    this.instancedMeshes.push(drumInst);
    this.group.add(drumInst);
  }
}
