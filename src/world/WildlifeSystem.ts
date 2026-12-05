import * as THREE from 'three';
import {
  applyConstantVertexColor,
  mergeAndDisposeParts,
} from './GeometryUtils';
import {
  SHIPWRECK_POS,
  STREAM_SAMPLES,
  WATER_LEVEL,
  getTerrainHeight,
  isOnPier,
  sampleStreamChannel,
} from './Terrain';

interface CrabAgent {
  homeX: number;
  homeZ: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  moveDirX: number;
  moveDirZ: number;
  state: 'idle' | 'scuttle' | 'flee';
  stateTimer: number;
  scale: number;
  phase: number;
}

interface ButterflyAgent {
  anchorX: number;
  anchorY: number;
  anchorZ: number;
  radiusX: number;
  radiusZ: number;
  speed: number;
  flapSpeed: number;
  phase: number;
  scale: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

interface FishAgent {
  kind: 'harbor' | 'stream';
  centerX: number;
  centerZ: number;
  radiusX: number;
  radiusZ: number;
  streamBaseIdx: number;
  streamSpan: number;
  streamLaneOffset: number;
  baseDepthY: number;
  speed: number;
  phase: number;
  scale: number;
  burstOffset: number;
  fleeBoost: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

const CRAB_FLEE_DIST_SQ = 3.5 * 3.5;
const CRAB_UPDATE_RADIUS_SQ = 75 * 75;
const BUTTERFLY_UPDATE_RADIUS_SQ = 70 * 70;
const FISH_UPDATE_RADIUS_SQ = 80 * 80;

function seededRand(seed: number): number {
  const v = Math.sin(seed * 91.731 + 47.19) * 43758.5453123;
  return v - Math.floor(v);
}

function createCrabGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const push = (geo: THREE.BufferGeometry, colorHex: number): void => {
    applyConstantVertexColor(geo, colorHex);
    parts.push(geo);
  };

  // Flattened wide carapace
  const shell = new THREE.SphereGeometry(0.11, 7, 5);
  shell.scale(1.28, 0.44, 0.94);
  shell.translate(0, 0.052, 0);
  push(shell, 0xe85834);

  // Dorsal highlight crest
  const crest = new THREE.BoxGeometry(0.14, 0.025, 0.09);
  crest.translate(0, 0.088, -0.01);
  push(crest, 0xf27149);

  // Two small eye stalks + dark eye beads
  for (const side of [-1, 1] as const) {
    const stalk = new THREE.CylinderGeometry(0.01, 0.012, 0.042, 5);
    stalk.translate(side * 0.04, 0.095, 0.075);
    push(stalk, 0xd84c2c);

    const eye = new THREE.SphereGeometry(0.015, 5, 4);
    eye.translate(side * 0.04, 0.118, 0.078);
    push(eye, 0x1a191f);

    // Front pincers
    const clawArm = new THREE.BoxGeometry(0.055, 0.024, 0.068);
    clawArm.rotateY(side * -0.45);
    clawArm.translate(side * 0.135, 0.048, 0.095);
    push(clawArm, 0xf06e46);

    // Three splayed legs per side
    for (let l = 0; l < 3; l += 1) {
      const zOff = (l - 1) * 0.055;
      const leg = new THREE.BoxGeometry(0.115, 0.017, 0.02);
      leg.rotateZ(side * -0.32);
      leg.rotateY(side * (l - 1) * -0.22);
      leg.translate(side * 0.15, 0.028, zOff);
      push(leg, 0xc74024);
    }
  }

  const merged = mergeAndDisposeParts(parts, { keepUv: false, keepColor: true });
  merged.computeBoundingSphere();
  return merged;
}

function createButterflyWingGeometry(side: -1 | 1): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // Forewing (upper large triangle/fan hinged at x=0)
  const foreShape = new THREE.BufferGeometry();
  const s = side;
  const foreVerts = new Float32Array([
    0, 0, 0.04,
    s * 0.17, 0, 0.11,
    s * 0.15, 0, -0.02,

    0, 0, 0.04,
    s * 0.15, 0, -0.02,
    0, 0, -0.02,
  ]);
  foreShape.setAttribute('position', new THREE.BufferAttribute(foreVerts, 3));
  foreShape.computeVertexNormals();
  applyConstantVertexColor(foreShape, 0xffffff);
  parts.push(foreShape);

  // Hindwing (slightly smaller trailing lobe)
  const hindShape = new THREE.BufferGeometry();
  const hindVerts = new Float32Array([
    0, 0, -0.01,
    s * 0.125, 0, -0.015,
    s * 0.085, 0, -0.115,

    0, 0, -0.01,
    s * 0.085, 0, -0.115,
    0, 0, -0.075,
  ]);
  hindShape.setAttribute('position', new THREE.BufferAttribute(hindVerts, 3));
  hindShape.computeVertexNormals();
  applyConstantVertexColor(hindShape, 0xe8e8f0);
  parts.push(hindShape);

  const merged = mergeAndDisposeParts(parts, { keepUv: false, keepColor: true });
  merged.computeBoundingSphere();
  return merged;
}

function createFishGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const push = (geo: THREE.BufferGeometry, colorHex: number): void => {
    applyConstantVertexColor(geo, colorHex);
    parts.push(geo);
  };

  // Streamlined fish body aligned along +Z
  const body = new THREE.SphereGeometry(0.052, 8, 6);
  body.scale(0.68, 0.96, 2.45);
  push(body, 0xf2f6fa);

  // Dorsal fin
  const dorsal = new THREE.BoxGeometry(0.012, 0.044, 0.085);
  dorsal.rotateX(-0.28);
  dorsal.translate(0, 0.052, -0.015);
  push(dorsal, 0xd9e4ec);

  // Forked tail fin
  const tailUpper = new THREE.BoxGeometry(0.012, 0.052, 0.068);
  tailUpper.rotateX(0.42);
  tailUpper.translate(0, 0.02, -0.155);
  push(tailUpper, 0xd4e1ea);

  const tailLower = new THREE.BoxGeometry(0.012, 0.052, 0.068);
  tailLower.rotateX(-0.42);
  tailLower.translate(0, -0.02, -0.155);
  push(tailLower, 0xd4e1ea);

  const merged = mergeAndDisposeParts(parts, { keepUv: false, keepColor: true });
  merged.computeBoundingSphere();
  return merged;
}

export class WildlifeSystem {
  public readonly group = new THREE.Group();

  private readonly crabsMesh: THREE.InstancedMesh;
  private readonly leftWingsMesh: THREE.InstancedMesh;
  private readonly rightWingsMesh: THREE.InstancedMesh;
  private readonly fishMesh: THREE.InstancedMesh;

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  private readonly crabs: CrabAgent[] = [];
  private readonly butterflies: ButterflyAgent[] = [];
  private readonly fishes: FishAgent[] = [];

  private butterflyVisibility = 1.0;

  private readonly dummy = new THREE.Object3D();
  private readonly streamPosScratch = new THREE.Vector3();

  constructor() {
    this.group.name = 'TengahAmbientWildlife';
    this.group.userData.ignoreCameraOcclusion = true;

    // 1. Coastal Crabs (~14)
    this.spawnCrabs();
    const crabGeo = this.trackGeo(createCrabGeometry());
    const crabMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.65,
        flatShading: true,
      }),
    );
    this.crabsMesh = new THREE.InstancedMesh(crabGeo, crabMat, this.crabs.length);
    this.crabsMesh.name = 'InstancedCoastalCrabs';
    this.crabsMesh.castShadow = false;
    this.crabsMesh.receiveShadow = true;
    this.crabsMesh.frustumCulled = false;
    this.crabsMesh.userData.ignoreCameraOcclusion = true;

    const tint = new THREE.Color();
    for (let i = 0; i < this.crabs.length; i += 1) {
      const c = this.crabs[i];
      this.dummy.position.set(c.x, c.y, c.z);
      this.dummy.rotation.set(0, c.yaw, 0);
      this.dummy.scale.setScalar(c.scale);
      this.dummy.updateMatrix();
      this.crabsMesh.setMatrixAt(i, this.dummy.matrix);

      const warmShift = 0.88 + seededRand(i * 11 + 3) * 0.12;
      tint.setRGB(1.0, warmShift, warmShift * 0.92);
      this.crabsMesh.setColorAt(i, tint);
    }
    this.crabsMesh.instanceMatrix.needsUpdate = true;
    if (this.crabsMesh.instanceColor) {
      this.crabsMesh.instanceColor.needsUpdate = true;
    }
    this.group.add(this.crabsMesh);

    // 2. Tropical Butterflies (~16, left + right wings)
    this.spawnButterflies();
    const leftWingGeo = this.trackGeo(createButterflyWingGeometry(-1));
    const rightWingGeo = this.trackGeo(createButterflyWingGeometry(1));
    const wingMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.42,
        metalness: 0.05,
        side: THREE.DoubleSide,
      }),
    );

    this.leftWingsMesh = new THREE.InstancedMesh(
      leftWingGeo,
      wingMat,
      this.butterflies.length,
    );
    this.leftWingsMesh.name = 'InstancedButterflyLeftWings';
    this.leftWingsMesh.castShadow = false;
    this.leftWingsMesh.receiveShadow = false;
    this.leftWingsMesh.frustumCulled = false;
    this.leftWingsMesh.userData.ignoreCameraOcclusion = true;

    this.rightWingsMesh = new THREE.InstancedMesh(
      rightWingGeo,
      wingMat,
      this.butterflies.length,
    );
    this.rightWingsMesh.name = 'InstancedButterflyRightWings';
    this.rightWingsMesh.castShadow = false;
    this.rightWingsMesh.receiveShadow = false;
    this.rightWingsMesh.frustumCulled = false;
    this.rightWingsMesh.userData.ignoreCameraOcclusion = true;

    const wingPalette = [
      0xffb732, // Monarch amber gold
      0x42d9f5, // Morpho turquoise
      0x6ee88a, // Emerald leafwing
      0xff7a6e, // Hibiscus coral
      0xd48cff, // Tropical orchid
      0xffe66d, // Sunlit lemon
    ];
    for (let i = 0; i < this.butterflies.length; i += 1) {
      const b = this.butterflies[i];
      this.dummy.position.set(b.x, b.y, b.z);
      this.dummy.rotation.set(0, b.yaw, 0);
      this.dummy.scale.setScalar(b.scale);
      this.dummy.updateMatrix();
      this.leftWingsMesh.setMatrixAt(i, this.dummy.matrix);
      this.rightWingsMesh.setMatrixAt(i, this.dummy.matrix);

      tint.setHex(wingPalette[i % wingPalette.length]);
      this.leftWingsMesh.setColorAt(i, tint);
      this.rightWingsMesh.setColorAt(i, tint);
    }
    this.leftWingsMesh.instanceMatrix.needsUpdate = true;
    this.rightWingsMesh.instanceMatrix.needsUpdate = true;
    if (this.leftWingsMesh.instanceColor) {
      this.leftWingsMesh.instanceColor.needsUpdate = true;
    }
    if (this.rightWingsMesh.instanceColor) {
      this.rightWingsMesh.instanceColor.needsUpdate = true;
    }
    this.group.add(this.leftWingsMesh, this.rightWingsMesh);

    // 3. Shallow-Water Fish (~16)
    this.spawnFish();
    const fishGeo = this.trackGeo(createFishGeometry());
    const fishMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.25,
        metalness: 0.35,
      }),
    );
    this.fishMesh = new THREE.InstancedMesh(fishGeo, fishMat, this.fishes.length);
    this.fishMesh.name = 'InstancedShallowWaterFish';
    this.fishMesh.castShadow = false;
    this.fishMesh.receiveShadow = false;
    this.fishMesh.frustumCulled = false;
    this.fishMesh.renderOrder = 0;
    this.fishMesh.userData.ignoreCameraOcclusion = true;

    const fishPalette = [0xeaf4fa, 0xff9f68, 0x8ae6ea, 0xffd16e];
    for (let i = 0; i < this.fishes.length; i += 1) {
      const f = this.fishes[i];
      this.dummy.position.set(f.x, f.y, f.z);
      this.dummy.rotation.set(0, f.yaw, 0);
      this.dummy.scale.setScalar(f.scale);
      this.dummy.updateMatrix();
      this.fishMesh.setMatrixAt(i, this.dummy.matrix);

      tint.setHex(fishPalette[i % fishPalette.length]);
      this.fishMesh.setColorAt(i, tint);
    }
    this.fishMesh.instanceMatrix.needsUpdate = true;
    if (this.fishMesh.instanceColor) {
      this.fishMesh.instanceColor.needsUpdate = true;
    }
    this.group.add(this.fishMesh);
  }

  public update(
    deltaSeconds: number,
    elapsedSeconds: number,
    focusPos: THREE.Vector3 | undefined,
    rainIntensity: number,
  ): void {
    const dt = Math.min(Math.max(deltaSeconds, 0), 0.08);
    const px = focusPos ? focusPos.x : 0;
    const pz = focusPos ? focusPos.z : 85;

    this.updateCrabs(dt, elapsedSeconds, px, pz);
    this.updateButterflies(dt, elapsedSeconds, px, pz, rainIntensity);
    this.updateFish(dt, elapsedSeconds, px, pz);
  }

  public dispose(): void {
    this.group.removeFromParent();
    this.crabsMesh.dispose();
    this.leftWingsMesh.dispose();
    this.rightWingsMesh.dispose();
    this.fishMesh.dispose();

    for (let i = 0; i < this.geometries.length; i += 1) {
      this.geometries[i].dispose();
    }
    for (let i = 0; i < this.materials.length; i += 1) {
      this.materials[i].dispose();
    }
    this.geometries.length = 0;
    this.materials.length = 0;
    this.crabs.length = 0;
    this.butterflies.length = 0;
    this.fishes.length = 0;
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.geometries.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.materials.push(mat);
    return mat;
  }

  private findBeachSpot(seedX: number, seedZ: number): { x: number; y: number; z: number } | null {
    for (let r = 0; r <= 12; r += 2) {
      const steps = r === 0 ? 1 : 8;
      for (let s = 0; s < steps; s += 1) {
        const a = (s / steps) * Math.PI * 2;
        const x = seedX + Math.cos(a) * r;
        const z = seedZ + Math.sin(a) * r;
        if (isOnPier(x, z)) {
          continue;
        }
        if (Math.hypot(x - SHIPWRECK_POS.x, z - SHIPWRECK_POS.z) < 11.5) {
          continue;
        }
        const y = getTerrainHeight(x, z);
        if (y >= 0.16 && y <= 1.18) {
          return { x, y, z };
        }
      }
    }
    return null;
  }

  private spawnCrabs(): void {
    const candidateSeeds: Array<[number, number]> = [
      // Harbor Pier beach (East & West flanks)
      [-16, 93],
      [-12, 87],
      [-8, 84],
      [8, 87],
      [12, 93],
      // Shipwreck Cove sandy shore
      [-140, 86],
      [-136, 89],
      [-148, 83],
      [-116, 101],
      [-120, 107],
      // Coastal Shoreline (SE estuary beach)
      [134, 118],
      [134, 127],
      [138, 88],
      [130, 133],
    ];

    for (let i = 0; i < candidateSeeds.length; i += 1) {
      const [sx, sz] = candidateSeeds[i];
      const spot = this.findBeachSpot(sx, sz);
      if (!spot) {
        continue;
      }
      const yaw = seededRand(i * 7 + 1) * Math.PI * 2;
      this.crabs.push({
        homeX: spot.x,
        homeZ: spot.z,
        x: spot.x,
        y: spot.y,
        z: spot.z,
        yaw,
        moveDirX: Math.cos(yaw),
        moveDirZ: -Math.sin(yaw),
        state: 'idle',
        stateTimer: 0.6 + seededRand(i * 7 + 2) * 2.2,
        scale: 0.85 + seededRand(i * 7 + 3) * 0.4,
        phase: seededRand(i * 7 + 4) * Math.PI * 2,
      });
    }
  }

  private spawnButterflies(): void {
    const anchors: Array<[number, number]> = [
      // Overgrown Town greenery & edges
      [-28, 30],
      [34, 24],
      [-32, -26],
      [34, -22],
      [-16, 60],
      [18, 56],
      // Rainforest Valley, stream banks & footbridge approaches
      [92, -6],
      [98, -14],
      [102, 4],
      [110, -24],
      [118, 8],
      [126, -12],
      [130, 18],
      [136, -34],
      [124, -48],
      [134, 34],
    ];

    for (let i = 0; i < anchors.length; i += 1) {
      const [ax, az] = anchors[i];
      const groundY = Math.max(0.4, getTerrainHeight(ax, az));
      const hoverLift = 0.85 + seededRand(i * 9 + 1) * 1.45;
      const phase = seededRand(i * 9 + 2) * Math.PI * 2;
      this.butterflies.push({
        anchorX: ax,
        anchorY: groundY + hoverLift,
        anchorZ: az,
        radiusX: 1.5 + seededRand(i * 9 + 3) * 1.8,
        radiusZ: 1.4 + seededRand(i * 9 + 4) * 1.8,
        speed: 0.55 + seededRand(i * 9 + 5) * 0.45,
        flapSpeed: 12.0 + seededRand(i * 9 + 6) * 4.5,
        phase,
        scale: 0.88 + seededRand(i * 9 + 7) * 0.38,
        x: ax,
        y: groundY + hoverLift,
        z: az,
        yaw: 0,
      });
    }
  }

  private spawnFish(): void {
    // 1. Harbor Pier shallow water fish (9 instances)
    const harborAnchors: Array<[number, number, number, number]> = [
      [-6.5, 93, 1.8, 2.6],
      [-10.0, 96, 2.2, 2.8],
      [-14.0, 100, 2.4, 2.6],
      [-6.5, 106, 2.4, 3.2],
      [6.5, 93, 1.8, 2.6],
      [10.0, 96, 2.2, 2.8],
      [14.0, 100, 2.4, 2.6],
      [6.5, 106, 2.4, 3.2],
      [0.0, 114.5, 3.4, 1.6],
    ];

    for (let i = 0; i < harborAnchors.length; i += 1) {
      const [cx, cz, rx, rz] = harborAnchors[i];
      const bedY = getTerrainHeight(cx, cz);
      if (bedY > -0.35) {
        continue;
      }
      const phase = seededRand(i * 13 + 1) * Math.PI * 2;
      const depthY = Math.max(bedY + 0.18, WATER_LEVEL - 0.18 - seededRand(i * 13 + 2) * 0.16);
      this.fishes.push({
        kind: 'harbor',
        centerX: cx,
        centerZ: cz,
        radiusX: rx,
        radiusZ: rz,
        streamBaseIdx: 0,
        streamSpan: 0,
        streamLaneOffset: 0,
        baseDepthY: depthY,
        speed: 0.58 + seededRand(i * 13 + 3) * 0.34,
        phase,
        scale: 0.85 + seededRand(i * 13 + 4) * 0.45,
        burstOffset: seededRand(i * 13 + 5) * 10,
        fleeBoost: 0,
        x: cx + Math.cos(phase) * rx,
        y: depthY,
        z: cz + Math.sin(phase) * rz,
        yaw: 0,
      });
    }

    // 2. Rainforest Valley brook fish (7 instances around STREAM_SAMPLES)
    const sampleCount = STREAM_SAMPLES.length;
    const streamTTargets = [0.30, 0.37, 0.42, 0.46, 0.54, 0.64, 0.74];
    for (let i = 0; i < streamTTargets.length; i += 1) {
      const targetT = streamTTargets[i];
      const idx = Math.min(
        sampleCount - 3,
        Math.max(2, Math.round(targetT * (sampleCount - 1))),
      );
      const s = STREAM_SAMPLES[idx];
      const lane = (seededRand(i * 17 + 1) - 0.5) * 2.2;
      this.fishes.push({
        kind: 'stream',
        centerX: s.x,
        centerZ: s.z,
        radiusX: 0,
        radiusZ: 0,
        streamBaseIdx: idx,
        streamSpan: 2.2 + seededRand(i * 17 + 2) * 1.4,
        streamLaneOffset: lane,
        baseDepthY: s.waterY - 0.13,
        speed: 0.48 + seededRand(i * 17 + 3) * 0.3,
        phase: seededRand(i * 17 + 4) * Math.PI * 2,
        scale: 0.72 + seededRand(i * 17 + 5) * 0.32,
        burstOffset: seededRand(i * 17 + 6) * 8,
        fleeBoost: 0,
        x: s.x + s.nx * lane,
        y: s.waterY - 0.13,
        z: s.z + s.nz * lane,
        yaw: 0,
      });
    }
  }

  private sampleStreamPosition(
    floatIdx: number,
    laneOffset: number,
    out: THREE.Vector3,
  ): void {
    const maxIdx = STREAM_SAMPLES.length - 1;
    const clamped = THREE.MathUtils.clamp(floatIdx, 0, maxIdx);
    const i0 = Math.floor(clamped);
    const i1 = Math.min(maxIdx, i0 + 1);
    const f = clamped - i0;
    const a = STREAM_SAMPLES[i0];
    const b = STREAM_SAMPLES[i1];

    const cx = a.x + (b.x - a.x) * f;
    const cz = a.z + (b.z - a.z) * f;
    const nx = a.nx + (b.nx - a.nx) * f;
    const nz = a.nz + (b.nz - a.nz) * f;
    const wy = a.waterY + (b.waterY - a.waterY) * f;

    out.set(cx + nx * laneOffset, wy - 0.14, cz + nz * laneOffset);
  }

  private updateCrabs(
    dt: number,
    elapsedSeconds: number,
    px: number,
    pz: number,
  ): void {
    if (this.crabs.length === 0) {
      return;
    }

    let anyUpdated = false;
    for (let i = 0; i < this.crabs.length; i += 1) {
      const c = this.crabs[i];
      const dxToPlayer = c.x - px;
      const dzToPlayer = c.z - pz;
      const distSq = dxToPlayer * dxToPlayer + dzToPlayer * dzToPlayer;

      if (distSq > CRAB_UPDATE_RADIUS_SQ) {
        continue;
      }
      anyUpdated = true;

      if (distSq < CRAB_FLEE_DIST_SQ) {
        const dist = Math.sqrt(distSq) || 0.001;
        c.moveDirX = dxToPlayer / dist;
        c.moveDirZ = dzToPlayer / dist;
        c.state = 'flee';
        c.stateTimer = 0.55;
      } else {
        c.stateTimer -= dt;
        if (c.stateTimer <= 0) {
          if (c.state === 'idle') {
            c.state = 'scuttle';
            c.stateTimer = 0.75 + seededRand(elapsedSeconds * 1.9 + i) * 0.9;
            // Bias slightly toward home anchor if far out
            const toHomeX = c.homeX - c.x;
            const toHomeZ = c.homeZ - c.z;
            const homeDist = Math.hypot(toHomeX, toHomeZ);
            if (homeDist > 5.0) {
              c.moveDirX = toHomeX / homeDist;
              c.moveDirZ = toHomeZ / homeDist;
            } else {
              const randAngle = seededRand(elapsedSeconds * 3.1 + i * 5) * Math.PI * 2;
              c.moveDirX = Math.cos(randAngle);
              c.moveDirZ = Math.sin(randAngle);
            }
          } else {
            c.state = 'idle';
            c.stateTimer = 1.2 + seededRand(elapsedSeconds * 2.3 + i * 3) * 1.9;
          }
        }
      }

      let rockRoll = 0;
      if (c.state !== 'idle') {
        const speed = c.state === 'flee' ? 2.65 : 0.95;
        const nextX = c.x + c.moveDirX * speed * dt;
        const nextZ = c.z + c.moveDirZ * speed * dt;

        const nextY = getTerrainHeight(nextX, nextZ);
        const homeDistSq =
          (nextX - c.homeX) * (nextX - c.homeX) +
          (nextZ - c.homeZ) * (nextZ - c.homeZ);

        if (nextY >= 0.06 && nextY <= 1.45 && homeDistSq <= 81 && !isOnPier(nextX, nextZ)) {
          c.x = nextX;
          c.z = nextZ;
          c.y = nextY;
        } else {
          c.moveDirX = -c.moveDirX;
          c.moveDirZ = -c.moveDirZ;
        }

        // Crab body faces perpendicular to its sideways scuttle vector
        const targetYaw = Math.atan2(c.moveDirX, c.moveDirZ) + Math.PI * 0.5;
        let diff = targetYaw - c.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        c.yaw += diff * Math.min(1, dt * 12);

        const wiggleFreq = c.state === 'flee' ? 26 : 16;
        rockRoll = Math.sin(elapsedSeconds * wiggleFreq + c.phase) * 0.16;
      }

      this.dummy.position.set(c.x, c.y, c.z);
      this.dummy.rotation.set(0, c.yaw, rockRoll);
      this.dummy.scale.setScalar(c.scale);
      this.dummy.updateMatrix();
      this.crabsMesh.setMatrixAt(i, this.dummy.matrix);
    }

    if (anyUpdated) {
      this.crabsMesh.instanceMatrix.needsUpdate = true;
    }
  }

  private updateButterflies(
    dt: number,
    elapsedSeconds: number,
    px: number,
    pz: number,
    rainIntensity: number,
  ): void {
    if (this.butterflies.length === 0) {
      return;
    }

    const targetVis = rainIntensity > 0.04 ? 0.0 : 1.0;
    this.butterflyVisibility = THREE.MathUtils.damp(
      this.butterflyVisibility,
      targetVis,
      3.2,
      dt,
    );

    if (this.butterflyVisibility < 0.02) {
      if (this.leftWingsMesh.visible) {
        this.leftWingsMesh.visible = false;
        this.rightWingsMesh.visible = false;
      }
      return;
    }

    if (!this.leftWingsMesh.visible) {
      this.leftWingsMesh.visible = true;
      this.rightWingsMesh.visible = true;
    }

    let anyUpdated = false;
    for (let i = 0; i < this.butterflies.length; i += 1) {
      const b = this.butterflies[i];
      const dx = b.anchorX - px;
      const dz = b.anchorZ - pz;
      if (dx * dx + dz * dz > BUTTERFLY_UPDATE_RADIUS_SQ) {
        continue;
      }
      anyUpdated = true;

      const t = elapsedSeconds * b.speed + b.phase;
      const nextX = b.anchorX + Math.sin(t) * b.radiusX;
      const nextZ = b.anchorZ + Math.sin(t * 2.0 + 0.6) * b.radiusZ * 0.72;
      const nextY = b.anchorY + Math.sin(t * 1.7 + b.phase) * 0.42;

      const vx = nextX - b.x;
      const vz = nextZ - b.z;
      if (vx * vx + vz * vz > 1e-6) {
        const targetYaw = Math.atan2(vx, vz);
        let diff = targetYaw - b.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        b.yaw += diff * Math.min(1, dt * 8);
      }

      b.x = nextX;
      b.y = nextY;
      b.z = nextZ;

      const glideFactor = 0.48 + 0.52 * Math.sin(elapsedSeconds * 1.4 + b.phase);
      const flapAngle =
        Math.sin(elapsedSeconds * b.flapSpeed + b.phase) * (0.45 + 0.75 * glideFactor);
      const effectiveScale = b.scale * this.butterflyVisibility;

      this.dummy.position.set(b.x, b.y, b.z);
      this.dummy.scale.setScalar(effectiveScale);

      this.dummy.rotation.order = 'YXZ';
      this.dummy.rotation.set(0.12, b.yaw, flapAngle);
      this.dummy.updateMatrix();
      this.leftWingsMesh.setMatrixAt(i, this.dummy.matrix);

      this.dummy.rotation.set(0.12, b.yaw, -flapAngle);
      this.dummy.updateMatrix();
      this.rightWingsMesh.setMatrixAt(i, this.dummy.matrix);
    }

    if (anyUpdated) {
      this.leftWingsMesh.instanceMatrix.needsUpdate = true;
      this.rightWingsMesh.instanceMatrix.needsUpdate = true;
    }
  }

  private updateFish(
    dt: number,
    elapsedSeconds: number,
    px: number,
    pz: number,
  ): void {
    if (this.fishes.length === 0) {
      return;
    }

    let anyUpdated = false;
    for (let i = 0; i < this.fishes.length; i += 1) {
      const f = this.fishes[i];
      const dx = f.x - px;
      const dz = f.z - pz;
      const distSq = dx * dx + dz * dz;
      if (distSq > FISH_UPDATE_RADIUS_SQ) {
        continue;
      }
      anyUpdated = true;

      if (distSq < 9.0) {
        f.fleeBoost = 1.65;
      } else {
        f.fleeBoost = Math.max(0, f.fleeBoost - dt * 1.1);
      }

      const dartPulse =
        0.5 + 0.5 * Math.sin(elapsedSeconds * 0.9 + f.burstOffset) > 0.88 ? 0.55 : 0.0;
      const speedMult = 1 + dartPulse + f.fleeBoost;
      f.phase += f.speed * speedMult * dt;

      let nextX = f.x;
      let nextY = f.y;
      let nextZ = f.z;

      if (f.kind === 'harbor') {
        nextX = f.centerX + Math.cos(f.phase) * f.radiusX;
        nextZ = f.centerZ + Math.sin(f.phase * 1.15) * f.radiusZ;
        const bedY = getTerrainHeight(nextX, nextZ);
        if (bedY > -0.24) {
          // Gently steer around very shallow sandbars
          f.phase += 0.35;
          nextX = f.x;
          nextZ = f.z;
        }
        nextY = Math.max(bedY + 0.14, f.baseDepthY + Math.sin(elapsedSeconds * 1.3 + i) * 0.04);
      } else {
        const floatIdx = f.streamBaseIdx + Math.sin(f.phase) * f.streamSpan;
        const swayLane = f.streamLaneOffset + Math.cos(f.phase * 1.7) * 0.45;
        this.sampleStreamPosition(floatIdx, swayLane, this.streamPosScratch);
        nextX = this.streamPosScratch.x;
        nextY = this.streamPosScratch.y;
        nextZ = this.streamPosScratch.z;

        const streamCheck = sampleStreamChannel(nextX, nextZ);
        if (streamCheck) {
          nextY = streamCheck.waterY - 0.14;
        }
      }

      const vx = nextX - f.x;
      const vz = nextZ - f.z;
      if (vx * vx + vz * vz > 1e-6) {
        const targetYaw = Math.atan2(vx, vz);
        let diff = targetYaw - f.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        f.yaw += diff * Math.min(1, dt * 10);
      }

      f.x = nextX;
      f.y = nextY;
      f.z = nextZ;

      const tailWiggle = Math.sin(elapsedSeconds * (9.5 + f.fleeBoost * 7.0) + i * 2.1) * 0.14;
      this.dummy.position.set(f.x, f.y, f.z);
      this.dummy.rotation.set(0, f.yaw + tailWiggle, 0);
      this.dummy.scale.setScalar(f.scale);
      this.dummy.updateMatrix();
      this.fishMesh.setMatrixAt(i, this.dummy.matrix);
    }

    if (anyUpdated) {
      this.fishMesh.instanceMatrix.needsUpdate = true;
    }
  }
}
