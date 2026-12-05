import * as THREE from 'three';
import type { CollisionWorld } from './CollisionWorld';
import type { ProceduralTextureLibrary } from './ProceduralTextures';
import {
  PIER_BOUNDS,
  STREET_BOUNDS,
  TOWN_ELEVATION,
} from './Terrain';

export interface ShophouseFootprint {
  cx: number;
  cz: number;
  widthX: number;
  depthZ: number;
}

interface ShophouseSpec extends ShophouseFootprint {
  name: string;
  facingDir: 1 | -1; // +1 faces +X (west side), -1 faces -X (east side)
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
    cx: 10.4,
    cz: 26,
    facingDir: -1,
    widthX: 6.4,
    depthZ: 8.8,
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
    cx: -10.5,
    cz: 25,
    facingDir: 1,
    widthX: 6.2,
    depthZ: 8.2,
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
    cz: 6,
    facingDir: -1,
    widthX: 6.6,
    depthZ: 9.2,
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
    cz: -3,
    facingDir: 1,
    widthX: 6.4,
    depthZ: 8.6,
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
    name: 'CornerGuesthouse',
    cx: 10.4,
    cz: -14,
    facingDir: -1,
    widthX: 6.4,
    depthZ: 8.4,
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
];

export const SHOPHOUSE_FOOTPRINTS: readonly ShophouseFootprint[] = SHOPHOUSE_SPECS;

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

  private readonly haloSpriteMat: THREE.SpriteMaterial;
  private readonly roadPoolMat: THREE.MeshBasicMaterial;
  private readonly sidewalkPoolMat: THREE.MeshBasicMaterial;
  private readonly windowSpillMat: THREE.MeshBasicMaterial;

  private readonly harborBulbMat: THREE.MeshStandardMaterial;
  private readonly streetBulbMat: THREE.MeshStandardMaterial;
  private readonly litWindowMatWarm: THREE.MeshStandardMaterial;
  private readonly litWindowMatAmber: THREE.MeshStandardMaterial;

  private readonly haloSprites: THREE.Sprite[] = [];
  private readonly groundPools: THREE.Mesh[] = [];
  private readonly windowSpills: THREE.Mesh[] = [];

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

    const glowResources: SharedLampGlowResources = {
      haloSpriteMat: this.haloSpriteMat,
      roadPoolMat: this.roadPoolMat,
      sidewalkPoolMat: this.sidewalkPoolMat,
      poolGeo,
    };

    this.buildHarborPier(collisionWorld, textures, glowResources);
    this.buildRoadAndSidewalks(textures);
    this.buildStreetlamps(collisionWorld, glowResources);
    this.buildBusStopShelter(collisionWorld, textures);
    this.buildShophouses(collisionWorld, textures, poolGeo);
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

    const haloOpacity = THREE.MathUtils.lerp(0.0, 0.85, lf);
    // Keep ground pools hidden during bright Day and Sunset; illuminate richly at Dusk & Night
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

    const spillFactor = THREE.MathUtils.smoothstep(wf, 0.48, 0.92);
    const spillOpacity = THREE.MathUtils.lerp(0.0, 0.20, spillFactor);
    this.windowSpillMat.opacity = spillOpacity;
    const showSpills = spillOpacity > 0.01;
    for (let i = 0; i < this.windowSpills.length; i += 1) {
      this.windowSpills[i].visible = showSpills;
    }
  }

  public dispose(): void {
    this.group.removeFromParent();
    for (let i = 0; i < this.geometries.length; i += 1) {
      this.geometries[i].dispose();
    }
    for (let i = 0; i < this.materials.length; i += 1) {
      this.materials[i].dispose();
    }
    this.geometries.length = 0;
    this.materials.length = 0;
    this.haloSprites.length = 0;
    this.groundPools.length = 0;
    this.windowSpills.length = 0;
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

    // Main horizontal wooden deck
    const flatDeckGeo = this.trackGeo(new THREE.BoxGeometry(pierWidth, 0.18, flatLength));
    const flatDeck = new THREE.Mesh(flatDeckGeo, deckMat);
    flatDeck.position.set(0, PIER_BOUNDS.deckY - 0.09, flatCenterZ);
    flatDeck.castShadow = true;
    flatDeck.receiveShadow = true;
    this.group.add(flatDeck);

    // Transition ramp connecting street threshold (z=40, y=1.65) to pier deck (z=43, y=1.48)
    const rampLen = 3.25;
    const rampGeo = this.trackGeo(new THREE.BoxGeometry(pierWidth, 0.18, rampLen));
    const ramp = new THREE.Mesh(rampGeo, deckMat);
    const dy = TOWN_ELEVATION - PIER_BOUNDS.deckY;
    ramp.position.set(0, (TOWN_ELEVATION + PIER_BOUNDS.deckY) * 0.5 - 0.09, PIER_BOUNDS.startZ + 1.5);
    ramp.rotation.x = Math.atan2(dy, 3.0);
    ramp.castShadow = true;
    ramp.receiveShadow = true;
    this.group.add(ramp);

    // Side timber curb rails
    const curbGeo = this.trackGeo(new THREE.BoxGeometry(0.16, 0.14, flatLength));
    for (const side of [-1, 1] as const) {
      const curb = new THREE.Mesh(curbGeo, timberMat);
      curb.position.set(side * (pierWidth * 0.5 - 0.1), PIER_BOUNDS.deckY + 0.04, flatCenterZ);
      curb.castShadow = true;
      curb.receiveShadow = true;
      this.group.add(curb);
    }

    // Pilings driven into the harbor seabed
    const pilingGeo = this.trackGeo(new THREE.CylinderGeometry(0.14, 0.17, 4.2, 7));
    for (let z = 44; z <= 63.5; z += 3.8) {
      for (const side of [-1, 1] as const) {
        const piling = new THREE.Mesh(pilingGeo, timberMat);
        piling.position.set(side * (pierWidth * 0.5 - 0.25), -0.45, z);
        piling.castShadow = true;
        piling.receiveShadow = true;
        this.group.add(piling);
      }
    }

    // Mooring bollards
    const bollardGeo = this.trackGeo(new THREE.CylinderGeometry(0.15, 0.18, 0.62, 8));
    const bollardCoords: Array<[number, number]> = [
      [-1.95, 50],
      [1.95, 50],
      [-1.95, 62.6],
      [1.95, 62.6],
    ];
    for (let i = 0; i < bollardCoords.length; i += 1) {
      const [bx, bz] = bollardCoords[i];
      const bollard = new THREE.Mesh(bollardGeo, timberMat);
      bollard.position.set(bx, PIER_BOUNDS.deckY + 0.24, bz);
      bollard.castShadow = true;
      this.group.add(bollard);
      collisionWorld.addCircle(bx, bz, 0.22);
    }

    // Harbor lantern post near pier tip
    const lampX = 1.9;
    const lampZ = 60.5;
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
    pierPool.position.set(0.6, PIER_BOUNDS.deckY + 0.042, lampZ);
    pierPool.scale.set(3.2, 1, 3.6);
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

  private buildRoadAndSidewalks(textures: ProceduralTextureLibrary): void {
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

    const roadLen = STREET_BOUNDS.maxZ - STREET_BOUNDS.minZ;
    const roadWidth = STREET_BOUNDS.roadHalfWidth * 2;
    const roadCenterZ = (STREET_BOUNDS.minZ + STREET_BOUNDS.maxZ) * 0.5;

    // Segmented along length for rock-solid perspective depth interpolation on mobile GPUs
    const roadGeo = this.trackGeo(new THREE.PlaneGeometry(roadWidth, roadLen, 1, 16));
    roadGeo.rotateX(-Math.PI / 2);
    const roadMesh = new THREE.Mesh(roadGeo, roadMat);
    roadMesh.name = 'TownAsphaltRoad';
    roadMesh.position.set(0, STREET_BOUNDS.roadY, roadCenterZ);
    roadMesh.receiveShadow = true;
    roadMesh.renderOrder = 2;
    this.group.add(roadMesh);

    // North apron leading onto the packed dirt trail
    const apronMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x5b5a5c,
        bumpMap: textures.road.bumpMap,
        bumpScale: 0.035,
        roughness: 0.94,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
    );
    const apronGeo = this.trackGeo(new THREE.CircleGeometry(3.8, 16));
    apronGeo.rotateX(-Math.PI / 2);
    const apronMesh = new THREE.Mesh(apronGeo, apronMat);
    apronMesh.position.set(0, STREET_BOUNDS.roadY - 0.015, STREET_BOUNDS.minZ);
    apronMesh.receiveShadow = true;
    apronMesh.renderOrder = 1;
    this.group.add(apronMesh);

    // Raised concrete sidewalks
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
    const swLen = roadLen - 4.0;
    const swHeight = 0.30;
    const swGeo = this.trackGeo(new THREE.BoxGeometry(swWidth, swHeight, swLen));
    const swCenterX = STREET_BOUNDS.roadHalfWidth + swWidth * 0.5;

    for (const side of [-1, 1] as const) {
      const sidewalk = new THREE.Mesh(swGeo, sidewalkMat);
      sidewalk.position.set(
        side * swCenterX,
        STREET_BOUNDS.sidewalkY - swHeight * 0.5,
        roadCenterZ,
      );
      sidewalk.castShadow = true;
      sidewalk.receiveShadow = true;
      this.group.add(sidewalk);
    }
  }

  private buildStreetlamps(
    collisionWorld: CollisionWorld,
    glowResources: SharedLampGlowResources,
  ): void {
    const ironMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x25282e,
        roughness: 0.62,
        metalness: 0.45,
      }),
    );

    const baseGeo = this.trackGeo(new THREE.CylinderGeometry(0.14, 0.2, 0.45, 7));
    const poleGeo = this.trackGeo(new THREE.CylinderGeometry(0.055, 0.085, 4.1, 7));
    const armGeo = this.trackGeo(new THREE.BoxGeometry(1.05, 0.07, 0.07));
    const hoodGeo = this.trackGeo(new THREE.ConeGeometry(0.28, 0.18, 6));
    const bulbGeo = this.trackGeo(new THREE.SphereGeometry(0.14, 8, 6));

    const lampPlacements: Array<{ x: number; z: number; armDir: 1 | -1 }> = [
      { x: -4.15, z: 32, armDir: 1 },
      { x: 4.15, z: 24, armDir: -1 },
      { x: -4.15, z: 19.5, armDir: 1 },
      { x: 4.15, z: 8, armDir: -1 },
      { x: -4.15, z: 4, armDir: 1 },
      { x: 4.15, z: -8, armDir: -1 },
      { x: -4.15, z: -14, armDir: 1 },
      { x: 4.15, z: -21, armDir: -1 },
    ];

    for (let i = 0; i < lampPlacements.length; i += 1) {
      const { x, z, armDir } = lampPlacements[i];
      const baseY = STREET_BOUNDS.sidewalkY;

      const lamp = new THREE.Group();
      lamp.position.set(x, baseY, z);

      const base = new THREE.Mesh(baseGeo, ironMat);
      base.position.y = 0.22;
      base.castShadow = true;
      lamp.add(base);

      const pole = new THREE.Mesh(poleGeo, ironMat);
      pole.position.y = 2.05;
      pole.castShadow = true;
      lamp.add(pole);

      const arm = new THREE.Mesh(armGeo, ironMat);
      arm.position.set(armDir * 0.48, 4.05, 0);
      arm.rotation.z = armDir * 0.12;
      arm.castShadow = true;
      lamp.add(arm);

      const tipX = armDir * 0.94;
      const tipY = 4.04;

      const hood = new THREE.Mesh(hoodGeo, ironMat);
      hood.position.set(tipX, tipY + 0.08, 0);
      lamp.add(hood);

      const bulb = new THREE.Mesh(bulbGeo, this.streetBulbMat);
      bulb.position.set(tipX, tipY - 0.06, 0);
      lamp.add(bulb);

      const halo = new THREE.Sprite(glowResources.haloSpriteMat);
      halo.position.set(tipX, tipY - 0.06, 0);
      halo.scale.set(2.35, 2.35, 1);
      halo.renderOrder = 10;
      halo.frustumCulled = false;
      lamp.add(halo);
      this.haloSprites.push(halo);

      this.group.add(lamp);
      collisionWorld.addCircle(x, z, 0.22);
      collisionWorld.addFadeableCylinder(
        [base, pole, arm, hood, bulb],
        x + armDir * 0.25,
        z,
        0.65,
        baseY,
        baseY + 4.35,
      );

      // Warm additive ground light pools on road and adjacent sidewalk
      const roadPool = new THREE.Mesh(glowResources.poolGeo, glowResources.roadPoolMat);
      roadPool.position.set(x < 0 ? -1.85 : 1.85, STREET_BOUNDS.roadY + 0.045, z);
      roadPool.scale.set(3.4, 1, 4.6);
      roadPool.renderOrder = 6;
      roadPool.frustumCulled = false;
      this.group.add(roadPool);
      this.groundPools.push(roadPool);

      const sidewalkPool = new THREE.Mesh(
        glowResources.poolGeo,
        glowResources.sidewalkPoolMat,
      );
      sidewalkPool.position.set(
        x < 0 ? -4.6 : 4.6,
        STREET_BOUNDS.sidewalkY + 0.042,
        z,
      );
      sidewalkPool.scale.set(2.2, 1, 3.1);
      sidewalkPool.renderOrder = 7;
      sidewalkPool.frustumCulled = false;
      this.group.add(sidewalkPool);
      this.groundPools.push(sidewalkPool);
    }
  }

  private buildBusStopShelter(
    collisionWorld: CollisionWorld,
    textures: ProceduralTextureLibrary,
  ): void {
    const cx = -5.1;
    const cz = 12.0;
    const baseY = STREET_BOUNDS.sidewalkY;

    const shelter = new THREE.Group();
    shelter.name = 'TropicalBusStopShelter';
    shelter.position.set(cx, baseY, cz);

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

    const shelterMeshes: THREE.Mesh[] = [];

    // 4 upright shelter posts
    const postGeo = this.trackGeo(new THREE.CylinderGeometry(0.05, 0.05, 2.35, 6));
    const postCoords: Array<[number, number, number]> = [
      [-0.72, -1.75, 2.25],
      [-0.72, 1.75, 2.25],
      [0.62, -1.75, 2.42],
      [0.62, 1.75, 2.42],
    ];
    for (let i = 0; i < postCoords.length; i += 1) {
      const [px, pz, h] = postCoords[i];
      const post = new THREE.Mesh(postGeo, frameMat);
      post.position.set(px, h * 0.5, pz);
      post.scale.y = h / 2.35;
      post.castShadow = true;
      post.receiveShadow = true;
      shelter.add(post);
      shelterMeshes.push(post);
    }

    // Back wall panel
    const backWallGeo = this.trackGeo(new THREE.BoxGeometry(0.14, 1.95, 3.65));
    const backWall = new THREE.Mesh(backWallGeo, creamWallMat);
    backWall.position.set(-0.74, 0.98, 0);
    backWall.castShadow = true;
    backWall.receiveShadow = true;
    shelter.add(backWall);
    shelterMeshes.push(backWall);

    // Faded coastal transit board mounted on the back wall
    const placardGeo = this.trackGeo(new THREE.BoxGeometry(0.06, 0.72, 1.35));
    const placard = new THREE.Mesh(placardGeo, rustTrimMat);
    placard.position.set(-0.65, 1.38, -0.45);
    shelter.add(placard);
    shelterMeshes.push(placard);

    // Sloped corrugated teal roof canopy
    const roofGeo = this.trackGeo(new THREE.BoxGeometry(2.05, 0.1, 4.15));
    const roof = new THREE.Mesh(roofGeo, tealCanopyMat);
    roof.position.set(-0.02, 2.38, 0);
    roof.rotation.z = 0.11;
    roof.castShadow = true;
    roof.receiveShadow = true;
    shelter.add(roof);
    shelterMeshes.push(roof);

    // Empty slatted wooden bench
    const seatGeo = this.trackGeo(new THREE.BoxGeometry(0.52, 0.08, 2.5));
    const seat = new THREE.Mesh(seatGeo, timberMat);
    seat.position.set(-0.34, 0.48, 0.15);
    seat.castShadow = true;
    seat.receiveShadow = true;
    shelter.add(seat);
    shelterMeshes.push(seat);

    const legGeo = this.trackGeo(new THREE.BoxGeometry(0.42, 0.45, 0.1));
    for (const lz of [-0.9, 0.15, 1.2]) {
      const leg = new THREE.Mesh(legGeo, frameMat);
      leg.position.set(-0.34, 0.225, lz);
      shelter.add(leg);
      shelterMeshes.push(leg);
    }

    // Standalone bus-stop sign beside the shelter
    const signPoleGeo = this.trackGeo(new THREE.CylinderGeometry(0.038, 0.045, 2.6, 6));
    const signPole = new THREE.Mesh(signPoleGeo, frameMat);
    signPole.position.set(0.95, 1.3, 2.5);
    signPole.castShadow = true;
    shelter.add(signPole);
    shelterMeshes.push(signPole);

    const signDiscGeo = this.trackGeo(new THREE.CylinderGeometry(0.28, 0.28, 0.05, 12));
    signDiscGeo.rotateZ(Math.PI / 2);
    const signDisc = new THREE.Mesh(signDiscGeo, tealCanopyMat);
    signDisc.position.set(0.95, 2.48, 2.5);
    signDisc.castShadow = true;
    shelter.add(signDisc);
    shelterMeshes.push(signDisc);

    this.group.add(shelter);

    // Colliders for shelter back wall/bench and sign pole + fadeable shelter bounds
    collisionWorld.addBox(cx - 0.46, cz, 0.88, 3.7, 0);
    collisionWorld.addCircle(cx + 0.95, cz + 2.5, 0.2);
    collisionWorld.addFadeableBox(
      shelterMeshes,
      cx - 1.05,
      baseY,
      cz - 2.15,
      cx + 1.25,
      baseY + 2.75,
      cz + 2.85,
    );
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

    const crateMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x7a5b3e,
        bumpMap: textures.pierTimber.bumpMap,
        bumpScale: 0.025,
        roughnessMap: textures.pierTimber.roughnessMap,
        roughness: 1.0,
      }),
    );

    for (let i = 0; i < SHOPHOUSE_SPECS.length; i += 1) {
      const s = SHOPHOUSE_SPECS[i];
      const baseY = TOWN_ELEVATION - 0.12;
      const storyH = 2.95;
      const totalH = s.stories * storyH;

      const house = new THREE.Group();
      house.name = s.name;
      house.position.set(s.cx, baseY, s.cz);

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

      // Stone foundation plinth
      const plinthGeo = this.trackGeo(new THREE.BoxGeometry(s.widthX + 0.35, 0.35, s.depthZ + 0.35));
      const plinth = new THREE.Mesh(plinthGeo, trimMat);
      plinth.position.y = 0.18;
      plinth.receiveShadow = true;
      house.add(plinth);

      // Main building mass with aged tropical plaster & subtle lower moss
      const bodyGeo = this.trackGeo(new THREE.BoxGeometry(s.widthX, totalH, s.depthZ));
      const body = new THREE.Mesh(bodyGeo, wallMat);
      body.position.y = 0.25 + totalH * 0.5;
      body.castShadow = true;
      body.receiveShadow = true;
      house.add(body);

      // Pitched coastal roof
      const roofGeo = this.trackGeo(new THREE.ConeGeometry(Math.max(s.widthX, s.depthZ) * 0.74, 2.0, 4));
      roofGeo.rotateY(Math.PI / 4);
      const roof = new THREE.Mesh(roofGeo, roofMat);
      roof.position.y = 0.25 + totalH + 0.92;
      roof.scale.set((s.widthX + 0.9) / Math.max(s.widthX, s.depthZ), 1, (s.depthZ + 0.9) / Math.max(s.widthX, s.depthZ));
      roof.castShadow = true;
      roof.receiveShadow = true;
      house.add(roof);

      // Front facade details facing the street
      const frontX = s.facingDir * (s.widthX * 0.5);

      // Five-foot-way veranda overhang & posts
      const awningDepth = 1.65;
      const awningGeo = this.trackGeo(new THREE.BoxGeometry(awningDepth, 0.14, s.depthZ + 0.2));
      const awning = new THREE.Mesh(awningGeo, roofMat);
      awning.position.set(frontX + s.facingDir * (awningDepth * 0.5), 2.75, 0);
      awning.rotation.z = s.facingDir * -0.14;
      awning.castShadow = true;
      awning.receiveShadow = true;
      house.add(awning);

      const postGeo = this.trackGeo(new THREE.BoxGeometry(0.18, 2.68, 0.18));
      const postX = frontX + s.facingDir * (awningDepth - 0.18);
      for (const pz of [-s.depthZ * 0.42, 0, s.depthZ * 0.42]) {
        const post = new THREE.Mesh(postGeo, trimMat);
        post.position.set(postX, 1.45, pz);
        post.castShadow = true;
        house.add(post);
        collisionWorld.addCircle(s.cx + postX, s.cz + pz, 0.16);
      }

      // Recessed dark doorway
      const doorGeo = this.trackGeo(new THREE.BoxGeometry(0.18, 2.15, 1.3));
      const door = new THREE.Mesh(doorGeo, darkInteriorMat);
      door.position.set(frontX + s.facingDir * 0.02, 1.32, 0);
      house.add(door);

      // Ground-floor shuttered / warm lit windows
      const winGeo = this.trackGeo(new THREE.BoxGeometry(0.16, 1.15, 1.05));
      const litPaneGeo = this.trackGeo(new THREE.BoxGeometry(0.08, 0.94, 0.84));
      const groundOffsets = [-s.depthZ * 0.27, s.depthZ * 0.27];
      for (let wIdx = 0; wIdx < groundOffsets.length; wIdx += 1) {
        const wz = groundOffsets[wIdx];
        const isLit = s.litGroundWindowIndex === wIdx;
        const winFrame = new THREE.Mesh(winGeo, isLit ? trimMat : shutterMat);
        winFrame.position.set(frontX + s.facingDir * 0.03, 1.65, wz);
        house.add(winFrame);

        if (isLit) {
          const paneMat = i % 2 === 0 ? this.litWindowMatWarm : this.litWindowMatAmber;
          const pane = new THREE.Mesh(litPaneGeo, paneMat);
          pane.position.set(frontX + s.facingDir * 0.095, 1.65, wz);
          house.add(pane);

          // Soft warm veranda light spill beneath lit storefront window
          const spill = new THREE.Mesh(poolGeo, this.windowSpillMat);
          spill.position.set(
            s.cx + frontX + s.facingDir * 0.85,
            STREET_BOUNDS.sidewalkY + 0.052,
            s.cz + wz,
          );
          spill.scale.set(2.2, 1, 2.4);
          spill.renderOrder = 8;
          spill.frustumCulled = false;
          this.group.add(spill);
          this.windowSpills.push(spill);
        }
      }

      // Storefront fascia signboard
      const signGeo = this.trackGeo(new THREE.BoxGeometry(0.14, 0.58, 3.6));
      const sign = new THREE.Mesh(signGeo, signMat);
      sign.position.set(frontX + s.facingDir * 0.1, 2.98, 0);
      house.add(sign);

      // Upper story windows & optional balcony
      if (s.stories === 2) {
        const upperOffsets = [-s.depthZ * 0.28, 0, s.depthZ * 0.28];
        for (let wIdx = 0; wIdx < upperOffsets.length; wIdx += 1) {
          const wz = upperOffsets[wIdx];
          const isLit = s.litUpperWindowIndex === wIdx;
          const upperWin = new THREE.Mesh(winGeo, isLit ? trimMat : shutterMat);
          upperWin.position.set(frontX + s.facingDir * 0.03, 4.45, wz);
          house.add(upperWin);

          if (isLit) {
            const paneMat = (i + wIdx) % 2 === 0 ? this.litWindowMatWarm : this.litWindowMatAmber;
            const pane = new THREE.Mesh(litPaneGeo, paneMat);
            pane.position.set(frontX + s.facingDir * 0.095, 4.45, wz);
            house.add(pane);
          }
        }

        if (s.hasBalcony) {
          const railGeo = this.trackGeo(new THREE.BoxGeometry(0.12, 0.72, s.depthZ * 0.85));
          const rail = new THREE.Mesh(railGeo, trimMat);
          rail.position.set(frontX + s.facingDir * (awningDepth - 0.16), 3.35, 0);
          rail.castShadow = true;
          house.add(rail);
        }
      }

      // Creeping tropical vines along side & base
      const vineGeo = this.trackGeo(new THREE.BoxGeometry(0.18, 1.6 + (i % 2) * 0.9, 1.8));
      const vine = new THREE.Mesh(vineGeo, vineMat);
      vine.position.set(frontX + s.facingDir * 0.04, 1.0, s.depthZ * 0.34);
      vine.castShadow = true;
      house.add(vine);

      // Weathered wooden crate beside storefront
      const crateGeo = this.trackGeo(new THREE.BoxGeometry(0.75, 0.68, 0.75));
      const crate = new THREE.Mesh(crateGeo, crateMat);
      crate.position.set(frontX + s.facingDir * 0.65, 0.58, -s.depthZ * 0.24);
      crate.rotation.y = 0.25 + i * 0.3;
      crate.castShadow = true;
      crate.receiveShadow = true;
      house.add(crate);

      this.group.add(house);

      // Register main building box collider, veranda crate collider & 3D camera wall boxes
      collisionWorld.addBox(s.cx, s.cz, s.widthX, s.depthZ, 0);
      collisionWorld.addBox(
        s.cx + frontX + s.facingDir * 0.65,
        s.cz - s.depthZ * 0.24,
        0.82,
        0.82,
        0.25 + i * 0.3,
      );

      collisionWorld.addCameraBox(
        s.cx - s.widthX * 0.5,
        baseY,
        s.cz - s.depthZ * 0.5,
        s.cx + s.widthX * 0.5,
        baseY + 0.25 + totalH + 2.0,
        s.cz + s.depthZ * 0.5,
      );

      const awningMinX = s.facingDir > 0 ? s.cx + frontX : s.cx + frontX - awningDepth;
      const awningMaxX = s.facingDir > 0 ? s.cx + frontX + awningDepth : s.cx + frontX;
      const awningTopY = s.stories === 2 && s.hasBalcony ? baseY + 3.8 : baseY + 3.0;
      collisionWorld.addCameraBox(
        awningMinX,
        baseY + 2.45,
        s.cz - s.depthZ * 0.5 - 0.1,
        awningMaxX,
        awningTopY,
        s.cz + s.depthZ * 0.5 + 0.1,
      );
    }
  }
}
