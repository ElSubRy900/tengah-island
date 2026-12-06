import * as THREE from 'three';
import {
  applyConstantVertexColor,
  mergeAndDisposeParts,
} from './GeometryUtils';
import {
  LIGHTHOUSE_POS,
  RADIO_TOWER_POS,
  SHIPWRECK_POS,
  STREAM_SAMPLES,
  WATER_LEVEL,
  getTerrainHeight,
  isInStreamChannel,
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

interface TurtleAgent {
  centerX: number;
  centerZ: number;
  radiusX: number;
  radiusZ: number;
  baseDepthY: number;
  speed: number;
  phase: number;
  scale: number;
  fleeBoost: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
}

interface DeerAgent {
  homeX: number;
  homeZ: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  moveDirX: number;
  moveDirZ: number;
  state: 'idle' | 'graze' | 'wander' | 'trot';
  stateTimer: number;
  gaitPhase: number;
  neckPitch: number;
  neckYaw: number;
  scale: number;
  phase: number;
  hasAntlers: boolean;
}

const CRAB_FLEE_DIST_SQ = 3.5 * 3.5;
const CRAB_UPDATE_RADIUS_SQ = 75 * 75;
const BUTTERFLY_UPDATE_RADIUS_SQ = 70 * 70;
const FISH_UPDATE_RADIUS_SQ = 80 * 80;
const TURTLE_FLEE_DIST_SQ = 5.0 * 5.0;
const TURTLE_UPDATE_RADIUS_SQ = 155 * 155;
const DEER_FLEE_DIST_SQ = 7.0 * 7.0;
const DEER_UPDATE_RADIUS_SQ = 175 * 175;

const DEER_LEG_OFFSETS: ReadonlyArray<readonly [number, number, number]> = [
  [0.135, 0.82, 0.305], // Front-left
  [-0.135, 0.82, 0.305], // Front-right
  [0.125, 0.82, -0.315], // Rear-left
  [-0.125, 0.82, -0.315], // Rear-right
];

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

function createTurtleBodyGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const push = (geo: THREE.BufferGeometry, colorHex: number): void => {
    applyConstantVertexColor(geo, colorHex);
    parts.push(geo);
  };

  // Sculpted domed olive-emerald carapace aligned along +Z
  const carapace = new THREE.SphereGeometry(0.24, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.56);
  carapace.scale(1.08, 0.56, 1.38);
  carapace.translate(0, 0.015, 0);
  push(carapace, 0x3b6e44);

  // Warm carapace rim & dorsal scute ridge
  const rim = new THREE.CylinderGeometry(0.265, 0.275, 0.04, 10);
  rim.scale(1.06, 1.0, 1.34);
  rim.translate(0, 0.015, 0);
  push(rim, 0x627c44);

  const crest = new THREE.BoxGeometry(0.11, 0.045, 0.34);
  crest.translate(0, 0.132, -0.01);
  push(crest, 0x2c5634);

  // Sand-cream plastron underside
  const plastron = new THREE.SphereGeometry(0.22, 8, 5);
  plastron.scale(1.0, 0.24, 1.24);
  plastron.translate(0, -0.015, 0);
  push(plastron, 0xd4c295);

  // Neck + rounded sea-turtle head + dark eye beads (+Z forward)
  const neck = new THREE.CylinderGeometry(0.05, 0.062, 0.14, 7);
  neck.rotateX(Math.PI / 2 - 0.12);
  neck.translate(0, 0.02, 0.32);
  push(neck, 0x527a4d);

  const head = new THREE.SphereGeometry(0.068, 7, 6);
  head.scale(0.88, 0.78, 1.18);
  head.translate(0, 0.032, 0.41);
  push(head, 0x4d7649);

  for (const side of [-1, 1] as const) {
    const eye = new THREE.SphereGeometry(0.014, 5, 4);
    eye.translate(side * 0.046, 0.046, 0.435);
    push(eye, 0x181b1f);

    // Trailing hind flippers
    const hind = new THREE.BoxGeometry(0.1, 0.02, 0.15);
    hind.rotateY(side * -0.45);
    hind.translate(side * 0.15, -0.012, -0.32);
    push(hind, 0x436b43);
  }

  const tail = new THREE.ConeGeometry(0.026, 0.09, 5);
  tail.rotateX(-Math.PI / 2);
  tail.translate(0, 0.0, -0.34);
  push(tail, 0x436b43);

  const merged = mergeAndDisposeParts(parts, { keepUv: false, keepColor: true });
  merged.computeBoundingSphere();
  return merged;
}

function createTurtleFlipperGeometry(side: -1 | 1): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const push = (geo: THREE.BufferGeometry, colorHex: number): void => {
    applyConstantVertexColor(geo, colorHex);
    parts.push(geo);
  };

  // Hinged cleanly at (0, 0, 0) shoulder joint
  const blade = new THREE.BoxGeometry(0.28, 0.022, 0.105);
  blade.translate(side * 0.14, 0, -0.02);
  blade.rotateY(side * -0.34);
  push(blade, 0x446d44);

  const tip = new THREE.ConeGeometry(0.042, 0.13, 5);
  tip.rotateZ(side * -Math.PI * 0.5);
  tip.scale(1.0, 0.35, 1.0);
  tip.translate(side * 0.28, 0, -0.095);
  push(tip, 0x5c8557);

  const merged = mergeAndDisposeParts(parts, { keepUv: false, keepColor: true });
  merged.computeBoundingSphere();
  return merged;
}

function createDeerBodyGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const push = (geo: THREE.BufferGeometry, colorHex: number): void => {
    applyConstantVertexColor(geo, colorHex);
    parts.push(geo);
  };

  // Sculpted tawny-russet torso centered around y = 0.88 (legs from y = 0.82 down to 0)
  const barrel = new THREE.CapsuleGeometry(0.18, 0.58, 6, 10);
  barrel.rotateX(Math.PI / 2);
  barrel.scale(0.92, 1.04, 1.0);
  barrel.translate(0, 0.89, 0.0);
  push(barrel, 0xa26a40);

  // Warm darker dorsal stripe
  const backRidge = new THREE.CapsuleGeometry(0.11, 0.52, 5, 8);
  backRidge.rotateX(Math.PI / 2);
  backRidge.scale(0.9, 0.65, 1.0);
  backRidge.translate(0, 1.01, -0.02);
  push(backRidge, 0x875431);

  // Cream chest & soft underbelly
  const belly = new THREE.CapsuleGeometry(0.13, 0.48, 5, 8);
  belly.rotateX(Math.PI / 2);
  belly.scale(0.84, 0.72, 1.0);
  belly.translate(0, 0.78, 0.04);
  push(belly, 0xe8dac3);

  // Sculpted haunches & shoulders
  const chest = new THREE.SphereGeometry(0.175, 8, 6);
  chest.scale(0.88, 1.06, 1.0);
  chest.translate(0, 0.9, 0.28);
  push(chest, 0xa87045);

  const rump = new THREE.SphereGeometry(0.18, 8, 6);
  rump.scale(0.9, 1.02, 1.04);
  rump.translate(0, 0.9, -0.29);
  push(rump, 0x9b633b);

  // White-trimmed short tail
  const tail = new THREE.ConeGeometry(0.046, 0.16, 6);
  tail.rotateX(-Math.PI * 0.74);
  tail.translate(0, 0.95, -0.49);
  push(tail, 0xf2ece1);

  const merged = mergeAndDisposeParts(parts, { keepUv: false, keepColor: true });
  merged.computeBoundingSphere();
  return merged;
}

function createDeerHeadNeckGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const push = (geo: THREE.BufferGeometry, colorHex: number): void => {
    applyConstantVertexColor(geo, colorHex);
    parts.push(geo);
  };

  // Hinged at chest/neck base (0, 0, 0) so pitching positive dips head smoothly to graze!
  const neck = new THREE.CylinderGeometry(0.078, 0.115, 0.42, 8);
  neck.rotateX(0.32);
  neck.translate(0, 0.2, 0.08);
  push(neck, 0xa46c42);

  const throat = new THREE.CylinderGeometry(0.056, 0.082, 0.36, 7);
  throat.rotateX(0.32);
  throat.translate(0, 0.18, 0.125);
  push(throat, 0xe8dac3);

  // Head & tapered muzzle
  const skull = new THREE.SphereGeometry(0.094, 8, 6);
  skull.scale(0.84, 0.88, 1.15);
  skull.translate(0, 0.41, 0.19);
  push(skull, 0xa66e43);

  const muzzle = new THREE.CylinderGeometry(0.042, 0.066, 0.16, 7);
  muzzle.rotateX(Math.PI / 2 + 0.18);
  muzzle.translate(0, 0.38, 0.31);
  push(muzzle, 0xb0784d);

  const nose = new THREE.SphereGeometry(0.028, 6, 5);
  nose.translate(0, 0.368, 0.39);
  push(nose, 0x1d1816);

  for (const side of [-1, 1] as const) {
    const eye = new THREE.SphereGeometry(0.017, 5, 4);
    eye.translate(side * 0.066, 0.432, 0.23);
    push(eye, 0x181412);

    // Tall alert ears
    const ear = new THREE.ConeGeometry(0.036, 0.145, 5);
    ear.rotateZ(side * -0.48);
    ear.rotateX(-0.22);
    ear.translate(side * 0.095, 0.505, 0.13);
    push(ear, 0xa66f45);

    // Graceful forked tropical antlers
    const beam = new THREE.CylinderGeometry(0.011, 0.016, 0.24, 5);
    beam.rotateZ(side * -0.24);
    beam.rotateX(-0.18);
    beam.translate(side * 0.072, 0.58, 0.145);
    push(beam, 0x5c4430);

    const tine = new THREE.CylinderGeometry(0.008, 0.012, 0.11, 5);
    tine.rotateZ(side * -0.1);
    tine.rotateX(0.45);
    tine.translate(side * 0.095, 0.62, 0.195);
    push(tine, 0x6b513b);
  }

  const merged = mergeAndDisposeParts(parts, { keepUv: false, keepColor: true });
  merged.computeBoundingSphere();
  return merged;
}

function createDeerLegGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const push = (geo: THREE.BufferGeometry, colorHex: number): void => {
    applyConstantVertexColor(geo, colorHex);
    parts.push(geo);
  };

  // Hinged at hip/shoulder (0, 0, 0), extending down -0.82m to touch ground cleanly
  const upperLeg = new THREE.CylinderGeometry(0.056, 0.042, 0.34, 7);
  upperLeg.translate(0, -0.17, 0);
  push(upperLeg, 0x9b653c);

  const lowerLeg = new THREE.CylinderGeometry(0.034, 0.025, 0.42, 7);
  lowerLeg.translate(0, -0.55, 0);
  push(lowerLeg, 0x855331);

  const hoof = new THREE.CylinderGeometry(0.028, 0.032, 0.06, 6);
  hoof.translate(0, -0.79, 0.01);
  push(hoof, 0x25201d);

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
  private readonly turtleBodiesMesh: THREE.InstancedMesh;
  private readonly turtleLeftFlippersMesh: THREE.InstancedMesh;
  private readonly turtleRightFlippersMesh: THREE.InstancedMesh;
  private readonly deerBodiesMesh: THREE.InstancedMesh;
  private readonly deerHeadNecksMesh: THREE.InstancedMesh;
  private readonly deerLegsMesh: THREE.InstancedMesh;

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  private readonly crabs: CrabAgent[] = [];
  private readonly butterflies: ButterflyAgent[] = [];
  private readonly fishes: FishAgent[] = [];
  private readonly turtles: TurtleAgent[] = [];
  private readonly deer: DeerAgent[] = [];

  private butterflyVisibility = 1.0;

  private readonly dummy = new THREE.Object3D();
  private readonly streamPosScratch = new THREE.Vector3();
  private readonly attachOffsetScratch = new THREE.Vector3();
  private readonly bodyEulerScratch = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly bodyQuatScratch = new THREE.Quaternion();
  private readonly localEulerScratch = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly localQuatScratch = new THREE.Quaternion();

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

    // 4. Coastal Sea Turtles (~7, carapace + animated left/right paddling flippers)
    this.spawnTurtles();
    const turtleBodyGeo = this.trackGeo(createTurtleBodyGeometry());
    const turtleLeftFlipperGeo = this.trackGeo(createTurtleFlipperGeometry(1));
    const turtleRightFlipperGeo = this.trackGeo(createTurtleFlipperGeometry(-1));
    const turtleMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.42,
        flatShading: true,
      }),
    );

    const turtleCount = Math.max(1, this.turtles.length);
    this.turtleBodiesMesh = new THREE.InstancedMesh(turtleBodyGeo, turtleMat, turtleCount);
    this.turtleBodiesMesh.name = 'InstancedCoastalSeaTurtles';
    this.turtleBodiesMesh.castShadow = false;
    this.turtleBodiesMesh.receiveShadow = false;
    this.turtleBodiesMesh.frustumCulled = false;
    this.turtleBodiesMesh.renderOrder = 0;
    this.turtleBodiesMesh.userData.ignoreCameraOcclusion = true;

    this.turtleLeftFlippersMesh = new THREE.InstancedMesh(
      turtleLeftFlipperGeo,
      turtleMat,
      turtleCount,
    );
    this.turtleLeftFlippersMesh.name = 'InstancedTurtleLeftFlippers';
    this.turtleLeftFlippersMesh.castShadow = false;
    this.turtleLeftFlippersMesh.receiveShadow = false;
    this.turtleLeftFlippersMesh.frustumCulled = false;
    this.turtleLeftFlippersMesh.renderOrder = 0;
    this.turtleLeftFlippersMesh.userData.ignoreCameraOcclusion = true;

    this.turtleRightFlippersMesh = new THREE.InstancedMesh(
      turtleRightFlipperGeo,
      turtleMat,
      turtleCount,
    );
    this.turtleRightFlippersMesh.name = 'InstancedTurtleRightFlippers';
    this.turtleRightFlippersMesh.castShadow = false;
    this.turtleRightFlippersMesh.receiveShadow = false;
    this.turtleRightFlippersMesh.frustumCulled = false;
    this.turtleRightFlippersMesh.renderOrder = 0;
    this.turtleRightFlippersMesh.userData.ignoreCameraOcclusion = true;

    for (let i = 0; i < this.turtles.length; i += 1) {
      const shade = 0.9 + seededRand(i * 19 + 5) * 0.14;
      tint.setRGB(shade, Math.min(1, shade * 1.03), shade * 0.94);
      this.turtleBodiesMesh.setColorAt(i, tint);
      this.turtleLeftFlippersMesh.setColorAt(i, tint);
      this.turtleRightFlippersMesh.setColorAt(i, tint);
    }
    this.applyInitialTurtleMatrices();
    if (this.turtleBodiesMesh.instanceColor) this.turtleBodiesMesh.instanceColor.needsUpdate = true;
    if (this.turtleLeftFlippersMesh.instanceColor) {
      this.turtleLeftFlippersMesh.instanceColor.needsUpdate = true;
    }
    if (this.turtleRightFlippersMesh.instanceColor) {
      this.turtleRightFlippersMesh.instanceColor.needsUpdate = true;
    }
    this.group.add(
      this.turtleBodiesMesh,
      this.turtleLeftFlippersMesh,
      this.turtleRightFlippersMesh,
    );

    // 5. Shy Forest Deer (~7, body + articulated grazing head/neck + 4 trotting legs)
    this.spawnDeer();
    const deerBodyGeo = this.trackGeo(createDeerBodyGeometry());
    const deerHeadNeckGeo = this.trackGeo(createDeerHeadNeckGeometry());
    const deerLegGeo = this.trackGeo(createDeerLegGeometry());
    const deerMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.72,
        flatShading: true,
      }),
    );

    const deerCount = Math.max(1, this.deer.length);
    this.deerBodiesMesh = new THREE.InstancedMesh(deerBodyGeo, deerMat, deerCount);
    this.deerBodiesMesh.name = 'InstancedForestDeerBodies';
    this.deerBodiesMesh.castShadow = false;
    this.deerBodiesMesh.receiveShadow = true;
    this.deerBodiesMesh.frustumCulled = false;
    this.deerBodiesMesh.userData.ignoreCameraOcclusion = true;

    this.deerHeadNecksMesh = new THREE.InstancedMesh(deerHeadNeckGeo, deerMat, deerCount);
    this.deerHeadNecksMesh.name = 'InstancedForestDeerHeads';
    this.deerHeadNecksMesh.castShadow = false;
    this.deerHeadNecksMesh.receiveShadow = true;
    this.deerHeadNecksMesh.frustumCulled = false;
    this.deerHeadNecksMesh.userData.ignoreCameraOcclusion = true;

    this.deerLegsMesh = new THREE.InstancedMesh(deerLegGeo, deerMat, deerCount * 4);
    this.deerLegsMesh.name = 'InstancedForestDeerLegs';
    this.deerLegsMesh.castShadow = false;
    this.deerLegsMesh.receiveShadow = true;
    this.deerLegsMesh.frustumCulled = false;
    this.deerLegsMesh.userData.ignoreCameraOcclusion = true;

    for (let i = 0; i < this.deer.length; i += 1) {
      const coatShift = 0.88 + seededRand(i * 23 + 7) * 0.16;
      tint.setRGB(Math.min(1, coatShift * 1.04), coatShift, coatShift * 0.93);
      this.deerBodiesMesh.setColorAt(i, tint);
      this.deerHeadNecksMesh.setColorAt(i, tint);
      for (let l = 0; l < 4; l += 1) {
        this.deerLegsMesh.setColorAt(i * 4 + l, tint);
      }
    }
    this.applyInitialDeerMatrices();
    if (this.deerBodiesMesh.instanceColor) this.deerBodiesMesh.instanceColor.needsUpdate = true;
    if (this.deerHeadNecksMesh.instanceColor) {
      this.deerHeadNecksMesh.instanceColor.needsUpdate = true;
    }
    if (this.deerLegsMesh.instanceColor) this.deerLegsMesh.instanceColor.needsUpdate = true;
    this.group.add(this.deerBodiesMesh, this.deerHeadNecksMesh, this.deerLegsMesh);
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
    this.updateTurtles(dt, elapsedSeconds, px, pz);
    this.updateDeer(dt, elapsedSeconds, px, pz);
  }

  public dispose(): void {
    this.group.removeFromParent();
    this.crabsMesh.dispose();
    this.leftWingsMesh.dispose();
    this.rightWingsMesh.dispose();
    this.fishMesh.dispose();
    this.turtleBodiesMesh.dispose();
    this.turtleLeftFlippersMesh.dispose();
    this.turtleRightFlippersMesh.dispose();
    this.deerBodiesMesh.dispose();
    this.deerHeadNecksMesh.dispose();
    this.deerLegsMesh.dispose();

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
    this.turtles.length = 0;
    this.deer.length = 0;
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

  private findShallowWaterSpot(
    seedX: number,
    seedZ: number,
  ): { x: number; bedY: number; z: number } | null {
    for (let r = 0; r <= 18; r += 3) {
      const steps = r === 0 ? 1 : 8;
      for (let s = 0; s < steps; s += 1) {
        const a = (s / steps) * Math.PI * 2;
        const x = seedX + Math.cos(a) * r;
        const z = seedZ + Math.sin(a) * r;
        if (isOnPier(x, z)) {
          continue;
        }
        if (Math.hypot(x - SHIPWRECK_POS.x, z - SHIPWRECK_POS.z) < 13.0) {
          continue;
        }
        const bedY = getTerrainHeight(x, z);
        if (bedY <= -0.58 && bedY >= -3.4) {
          return { x, bedY, z };
        }
      }
    }
    return null;
  }

  private findDeerClearingSpot(
    seedX: number,
    seedZ: number,
  ): { x: number; y: number; z: number } | null {
    for (let r = 0; r <= 18; r += 3) {
      const steps = r === 0 ? 1 : 8;
      for (let s = 0; s < steps; s += 1) {
        const a = (s / steps) * Math.PI * 2;
        const x = seedX + Math.cos(a) * r;
        const z = seedZ + Math.sin(a) * r;
        if (Math.abs(x) < 58 && Math.abs(z) < 62) {
          continue;
        }
        if (isInStreamChannel(x, z, 7.5)) {
          continue;
        }
        if (Math.hypot(x - LIGHTHOUSE_POS.x, z - LIGHTHOUSE_POS.z) < 18) {
          continue;
        }
        if (Math.hypot(x - RADIO_TOWER_POS.x, z - RADIO_TOWER_POS.z) < 18) {
          continue;
        }
        const y = getTerrainHeight(x, z);
        if (y < 2.1 || y > 22.0) {
          continue;
        }
        const slopeX = Math.abs(getTerrainHeight(x + 2, z) - y) * 0.5;
        const slopeZ = Math.abs(getTerrainHeight(x, z + 2) - y) * 0.5;
        if (Math.max(slopeX, slopeZ) <= 0.36) {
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

  private spawnTurtles(): void {
    const seeds: Array<[number, number, number, number]> = [
      // Harbor Pier shallow bay
      [-18, 102, 4.4, 3.8],
      [20, 104, 4.8, 3.8],
      [-22, 108, 4.2, 3.6],
      // Shipwreck Cove clear shallows
      [-136, 114, 5.2, 4.0],
      [-106, 118, 4.6, 3.8],
      // Coastal Shoreline coves
      [142, 142, 4.8, 4.0],
      [152, 112, 4.8, 4.0],
    ];

    for (let i = 0; i < seeds.length; i += 1) {
      const [sx, sz, rx, rz] = seeds[i];
      const spot = this.findShallowWaterSpot(sx, sz);
      if (!spot) {
        continue;
      }
      const phase = seededRand(i * 29 + 1) * Math.PI * 2;
      const depthY = Math.max(spot.bedY + 0.24, WATER_LEVEL - 0.26 - seededRand(i * 29 + 2) * 0.22);
      const startX = spot.x + Math.cos(phase) * rx * 0.5;
      const startZ = spot.z + Math.sin(phase) * rz * 0.5;
      this.turtles.push({
        centerX: spot.x,
        centerZ: spot.z,
        radiusX: rx,
        radiusZ: rz,
        baseDepthY: depthY,
        speed: 0.32 + seededRand(i * 29 + 3) * 0.16,
        phase,
        scale: 0.92 + seededRand(i * 29 + 4) * 0.28,
        fleeBoost: 0,
        x: startX,
        y: depthY,
        z: startZ,
        yaw: phase + Math.PI * 0.5,
        pitch: 0,
        roll: 0,
      });
    }
  }

  private spawnDeer(): void {
    const seeds: Array<[number, number]> = [
      // Rainforest Valley & adjacent glades
      [84, -44],
      [136, -18],
      [92, 28],
      [108, -72],
      // Inland hillside clearings
      [46, -98],
      [-68, -86],
      [-96, -16],
    ];

    for (let i = 0; i < seeds.length; i += 1) {
      const [sx, sz] = seeds[i];
      const spot = this.findDeerClearingSpot(sx, sz);
      if (!spot) {
        continue;
      }
      const yaw = seededRand(i * 31 + 1) * Math.PI * 2;
      this.deer.push({
        homeX: spot.x,
        homeZ: spot.z,
        x: spot.x,
        y: spot.y,
        z: spot.z,
        yaw,
        moveDirX: Math.sin(yaw),
        moveDirZ: Math.cos(yaw),
        state: i % 2 === 0 ? 'graze' : 'idle',
        stateTimer: 1.5 + seededRand(i * 31 + 2) * 3.0,
        gaitPhase: seededRand(i * 31 + 3) * Math.PI * 2,
        neckPitch: i % 2 === 0 ? 1.05 : 0,
        neckYaw: 0,
        scale: 0.9 + seededRand(i * 31 + 4) * 0.22,
        phase: seededRand(i * 31 + 5) * Math.PI * 2,
        hasAntlers: i % 2 === 0,
      });
    }
  }

  private applyInitialTurtleMatrices(): void {
    for (let i = 0; i < this.turtles.length; i += 1) {
      this.writeTurtleInstanceMatrices(i, this.turtles[i], 0);
    }
    this.turtleBodiesMesh.instanceMatrix.needsUpdate = true;
    this.turtleLeftFlippersMesh.instanceMatrix.needsUpdate = true;
    this.turtleRightFlippersMesh.instanceMatrix.needsUpdate = true;
  }

  private writeTurtleInstanceMatrices(
    index: number,
    t: TurtleAgent,
    elapsedSeconds: number,
  ): void {
    this.bodyEulerScratch.set(t.pitch, t.yaw, t.roll);
    this.bodyQuatScratch.setFromEuler(this.bodyEulerScratch);

    this.dummy.position.set(t.x, t.y, t.z);
    this.dummy.quaternion.copy(this.bodyQuatScratch);
    this.dummy.scale.setScalar(t.scale);
    this.dummy.updateMatrix();
    this.turtleBodiesMesh.setMatrixAt(index, this.dummy.matrix);

    const strokePhase = elapsedSeconds * (3.1 + t.fleeBoost * 3.8) + t.phase;
    const flapPitch = Math.sin(strokePhase) * 0.42;
    const sweepYaw = Math.cos(strokePhase) * 0.36;

    // Left front flipper (+X shoulder)
    this.attachOffsetScratch
      .set(0.21 * t.scale, 0.015 * t.scale, 0.14 * t.scale)
      .applyQuaternion(this.bodyQuatScratch);
    this.localEulerScratch.set(-0.08 + flapPitch * 0.4, sweepYaw, flapPitch);
    this.localQuatScratch.setFromEuler(this.localEulerScratch);
    this.dummy.position.set(
      t.x + this.attachOffsetScratch.x,
      t.y + this.attachOffsetScratch.y,
      t.z + this.attachOffsetScratch.z,
    );
    this.dummy.quaternion.copy(this.bodyQuatScratch).multiply(this.localQuatScratch);
    this.dummy.scale.setScalar(t.scale);
    this.dummy.updateMatrix();
    this.turtleLeftFlippersMesh.setMatrixAt(index, this.dummy.matrix);

    // Right front flipper (-X shoulder)
    this.attachOffsetScratch
      .set(-0.21 * t.scale, 0.015 * t.scale, 0.14 * t.scale)
      .applyQuaternion(this.bodyQuatScratch);
    this.localEulerScratch.set(-0.08 + flapPitch * 0.4, -sweepYaw, -flapPitch);
    this.localQuatScratch.setFromEuler(this.localEulerScratch);
    this.dummy.position.set(
      t.x + this.attachOffsetScratch.x,
      t.y + this.attachOffsetScratch.y,
      t.z + this.attachOffsetScratch.z,
    );
    this.dummy.quaternion.copy(this.bodyQuatScratch).multiply(this.localQuatScratch);
    this.dummy.scale.setScalar(t.scale);
    this.dummy.updateMatrix();
    this.turtleRightFlippersMesh.setMatrixAt(index, this.dummy.matrix);
  }

  private applyInitialDeerMatrices(): void {
    for (let i = 0; i < this.deer.length; i += 1) {
      this.writeDeerInstanceMatrices(i, this.deer[i], 0);
    }
    this.deerBodiesMesh.instanceMatrix.needsUpdate = true;
    this.deerHeadNecksMesh.instanceMatrix.needsUpdate = true;
    this.deerLegsMesh.instanceMatrix.needsUpdate = true;
  }

  private writeDeerInstanceMatrices(index: number, d: DeerAgent, strideBounce: number): void {
    const s = d.scale;
    const bodyY = d.y + strideBounce;

    this.bodyEulerScratch.set(0, d.yaw, 0);
    this.bodyQuatScratch.setFromEuler(this.bodyEulerScratch);

    // 1. Torso
    this.dummy.position.set(d.x, bodyY, d.z);
    this.dummy.quaternion.copy(this.bodyQuatScratch);
    this.dummy.scale.setScalar(s);
    this.dummy.updateMatrix();
    this.deerBodiesMesh.setMatrixAt(index, this.dummy.matrix);

    // 2. Articulated Neck & Head (chest hinge at (0, 1.0, 0.35))
    this.attachOffsetScratch.set(0, 1.0 * s, 0.35 * s).applyQuaternion(this.bodyQuatScratch);
    this.localEulerScratch.set(d.neckPitch, d.neckYaw, 0);
    this.localQuatScratch.setFromEuler(this.localEulerScratch);
    this.dummy.position.set(
      d.x + this.attachOffsetScratch.x,
      bodyY + this.attachOffsetScratch.y,
      d.z + this.attachOffsetScratch.z,
    );
    this.dummy.quaternion.copy(this.bodyQuatScratch).multiply(this.localQuatScratch);
    this.dummy.scale.set(
      d.hasAntlers ? s : s * 0.94,
      s,
      s,
    );
    this.dummy.updateMatrix();
    this.deerHeadNecksMesh.setMatrixAt(index, this.dummy.matrix);

    // 3. Four Animated Legs (diagonal trotting phase pairs: FL+RR and FR+RL)
    const swingAmp = d.state === 'trot' ? 0.56 : d.state === 'wander' ? 0.28 : 0;
    const phaseA = Math.sin(d.gaitPhase) * swingAmp;
    const phaseB = -phaseA;

    for (let l = 0; l < 4; l += 1) {
      const [ox, oy, oz] = DEER_LEG_OFFSETS[l];
      const legSwing = l === 0 || l === 3 ? phaseA : phaseB;

      this.attachOffsetScratch
        .set(ox * s, oy * s, oz * s)
        .applyQuaternion(this.bodyQuatScratch);
      this.localEulerScratch.set(legSwing, 0, 0);
      this.localQuatScratch.setFromEuler(this.localEulerScratch);

      this.dummy.position.set(
        d.x + this.attachOffsetScratch.x,
        bodyY + this.attachOffsetScratch.y,
        d.z + this.attachOffsetScratch.z,
      );
      this.dummy.quaternion.copy(this.bodyQuatScratch).multiply(this.localQuatScratch);
      this.dummy.scale.setScalar(s);
      this.dummy.updateMatrix();
      this.deerLegsMesh.setMatrixAt(index * 4 + l, this.dummy.matrix);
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

  private updateTurtles(
    dt: number,
    elapsedSeconds: number,
    px: number,
    pz: number,
  ): void {
    if (this.turtles.length === 0) {
      return;
    }

    let anyUpdated = false;
    for (let i = 0; i < this.turtles.length; i += 1) {
      const t = this.turtles[i];
      const dx = t.x - px;
      const dz = t.z - pz;
      const distSq = dx * dx + dz * dz;
      if (distSq > TURTLE_UPDATE_RADIUS_SQ) {
        continue;
      }
      anyUpdated = true;

      if (distSq < TURTLE_FLEE_DIST_SQ) {
        t.fleeBoost = 1.05;
      } else {
        t.fleeBoost = Math.max(0, t.fleeBoost - dt * 0.7);
      }

      t.phase += t.speed * (1 + t.fleeBoost) * dt;
      const nextX = t.centerX + Math.cos(t.phase) * t.radiusX;
      const nextZ = t.centerZ + Math.sin(t.phase * 1.18 + 0.4) * t.radiusZ;

      const bedY = getTerrainHeight(nextX, nextZ);
      let targetX = nextX;
      let targetZ = nextZ;
      if (bedY > -0.45 || isOnPier(nextX, nextZ)) {
        t.phase += 0.3;
        targetX = t.x;
        targetZ = t.z;
      }

      const surfaceRise = Math.sin(elapsedSeconds * 0.42 + t.phase) * 0.16;
      const targetY = Math.max(
        bedY + 0.22,
        Math.min(WATER_LEVEL - 0.12, t.baseDepthY + surfaceRise),
      );

      const vx = targetX - t.x;
      const vz = targetZ - t.z;
      if (vx * vx + vz * vz > 1e-6) {
        const targetYaw = Math.atan2(vx, vz);
        let diff = targetYaw - t.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        t.yaw += diff * Math.min(1, dt * 4.5);
        t.roll = THREE.MathUtils.damp(t.roll, THREE.MathUtils.clamp(-diff * 0.28, -0.22, 0.22), 5, dt);
      } else {
        t.roll = THREE.MathUtils.damp(t.roll, 0, 5, dt);
      }

      const targetPitch = -Math.sin(elapsedSeconds * 0.8 + t.phase) * 0.08;
      t.pitch = THREE.MathUtils.damp(t.pitch, targetPitch, 5, dt);

      t.x = targetX;
      t.y = THREE.MathUtils.damp(t.y, targetY, 5, dt);
      t.z = targetZ;

      this.writeTurtleInstanceMatrices(i, t, elapsedSeconds);
    }

    if (anyUpdated) {
      this.turtleBodiesMesh.instanceMatrix.needsUpdate = true;
      this.turtleLeftFlippersMesh.instanceMatrix.needsUpdate = true;
      this.turtleRightFlippersMesh.instanceMatrix.needsUpdate = true;
    }
  }

  private updateDeer(
    dt: number,
    elapsedSeconds: number,
    px: number,
    pz: number,
  ): void {
    if (this.deer.length === 0) {
      return;
    }

    let anyUpdated = false;
    for (let i = 0; i < this.deer.length; i += 1) {
      const d = this.deer[i];
      const dxToPlayer = d.x - px;
      const dzToPlayer = d.z - pz;
      const distSq = dxToPlayer * dxToPlayer + dzToPlayer * dzToPlayer;

      if (distSq > DEER_UPDATE_RADIUS_SQ) {
        continue;
      }
      anyUpdated = true;

      if (distSq < DEER_FLEE_DIST_SQ) {
        const dist = Math.sqrt(distSq) || 0.001;
        d.moveDirX = dxToPlayer / dist;
        d.moveDirZ = dzToPlayer / dist;
        d.state = 'trot';
        d.stateTimer = 2.6;
      } else {
        d.stateTimer -= dt;
        if (d.stateTimer <= 0) {
          if (d.state === 'trot') {
            d.state = 'idle';
            d.stateTimer = 2.4 + seededRand(elapsedSeconds * 1.3 + i) * 2.2;
          } else if (d.state === 'idle') {
            const roll = seededRand(elapsedSeconds * 2.1 + i * 7);
            if (roll < 0.55) {
              d.state = 'graze';
              d.stateTimer = 3.2 + seededRand(elapsedSeconds * 1.7 + i) * 2.6;
            } else {
              d.state = 'wander';
              d.stateTimer = 2.8 + seededRand(elapsedSeconds * 2.7 + i) * 2.0;
              const toHomeX = d.homeX - d.x;
              const toHomeZ = d.homeZ - d.z;
              const homeDist = Math.hypot(toHomeX, toHomeZ);
              if (homeDist > 11.0) {
                d.moveDirX = toHomeX / homeDist;
                d.moveDirZ = toHomeZ / homeDist;
              } else {
                const randAngle = seededRand(elapsedSeconds * 3.7 + i * 5) * Math.PI * 2;
                d.moveDirX = Math.sin(randAngle);
                d.moveDirZ = Math.cos(randAngle);
              }
            }
          } else {
            d.state = 'idle';
            d.stateTimer = 2.2 + seededRand(elapsedSeconds * 1.9 + i * 3) * 2.4;
          }
        }
      }

      let strideBounce = 0;
      if (d.state === 'wander' || d.state === 'trot') {
        const speed = d.state === 'trot' ? 3.75 : 1.15;
        const stepX = d.x + d.moveDirX * speed * dt;
        const stepZ = d.z + d.moveDirZ * speed * dt;
        const stepY = getTerrainHeight(stepX, stepZ);
        const insideTown = Math.abs(stepX) < 56 && Math.abs(stepZ) < 58;
        const slope = Math.abs(stepY - d.y) / Math.max(0.05, speed * dt);

        if (
          stepY >= 1.35 &&
          stepY <= 25.5 &&
          !insideTown &&
          !isInStreamChannel(stepX, stepZ, 5.5) &&
          slope < 0.85
        ) {
          d.x = stepX;
          d.z = stepZ;
          d.y = stepY;
        } else {
          // Turn gently inward toward clearing center or reflect away from obstacle
          const toHomeX = d.homeX - d.x;
          const toHomeZ = d.homeZ - d.z;
          const homeLen = Math.hypot(toHomeX, toHomeZ);
          if (homeLen > 2.0) {
            d.moveDirX = toHomeX / homeLen;
            d.moveDirZ = toHomeZ / homeLen;
          } else {
            const rotX = -d.moveDirZ;
            const rotZ = d.moveDirX;
            d.moveDirX = rotX;
            d.moveDirZ = rotZ;
          }
        }

        const targetYaw = Math.atan2(d.moveDirX, d.moveDirZ);
        let diff = targetYaw - d.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        d.yaw += diff * Math.min(1, dt * (d.state === 'trot' ? 9.5 : 5.0));

        const gaitRate = d.state === 'trot' ? 11.2 : 5.4;
        d.gaitPhase = (d.gaitPhase + dt * gaitRate) % (Math.PI * 2);
        strideBounce = Math.abs(Math.sin(d.gaitPhase)) * (d.state === 'trot' ? 0.065 : 0.024);
      } else {
        d.gaitPhase = THREE.MathUtils.damp(d.gaitPhase, 0, 8, dt);
      }

      const targetNeckPitch =
        d.state === 'graze'
          ? 1.08 + Math.sin(elapsedSeconds * 3.4 + d.phase) * 0.09
          : d.state === 'trot'
            ? -0.08
            : Math.sin(elapsedSeconds * 0.9 + d.phase) * 0.05;
      const targetNeckYaw =
        d.state === 'idle' ? Math.sin(elapsedSeconds * 0.85 + d.phase) * 0.34 : 0;

      d.neckPitch = THREE.MathUtils.damp(d.neckPitch, targetNeckPitch, 6.5, dt);
      d.neckYaw = THREE.MathUtils.damp(d.neckYaw, targetNeckYaw, 5.5, dt);

      this.writeDeerInstanceMatrices(i, d, strideBounce);
    }

    if (anyUpdated) {
      this.deerBodiesMesh.instanceMatrix.needsUpdate = true;
      this.deerHeadNecksMesh.instanceMatrix.needsUpdate = true;
      this.deerLegsMesh.instanceMatrix.needsUpdate = true;
    }
  }
}
