import * as THREE from 'three';
import type { CollisionWorld } from './CollisionWorld';
import {
  applyConstantVertexColor,
  applyVertexColorGradient,
  safeMergeGeometries,
} from './GeometryUtils';
import {
  BRIDGE_BOUNDS,
  LIGHTHOUSE_POS,
  RADIO_TOWER_POS,
  SE_CAUSEWAY_BOUNDS,
  SHIPWRECK_POS,
  SIGNAL_BUNKER_POS,
  STREAM_SAMPLES,
  STREET_BOUNDS,
  getDirtPathFactor,
  getTerrainHeight,
  getTownFlatMask,
  getWalkableHeight,
  isInStreamChannel,
  isOnRingRoad,
  sampleStreamChannel,
} from './Terrain';
import { TOWN_EXCLUSION_BOXES } from './TownProps';

interface TreePlacement {
  matrix: THREE.Matrix4;
  colorHex: number;
}

const FROND_LEAF_MAT_COLOR = 0xffffff;

function isInsideTownExclusion(x: number, z: number, margin = 1.4): boolean {
  for (let i = 0; i < TOWN_EXCLUSION_BOXES.length; i += 1) {
    const b = TOWN_EXCLUSION_BOXES[i];
    if (
      x >= b.minX - margin &&
      x <= b.maxX + margin &&
      z >= b.minZ - margin &&
      z <= b.maxZ + margin
    ) {
      return true;
    }
  }
  return false;
}

function isOnRoadOrSidewalk(x: number, z: number, margin = 2.0): boolean {
  const halfCorridor = STREET_BOUNDS.sidewalkOuterX + margin;
  if (Math.abs(x) <= halfCorridor && z >= STREET_BOUNDS.nsMinZ - 2 && z <= 114) {
    return true;
  }
  if (
    Math.abs(z) <= halfCorridor &&
    x >= STREET_BOUNDS.ewMinX - 2 &&
    x <= STREET_BOUNDS.ewMaxX + 2
  ) {
    return true;
  }
  return false;
}

function isNearBuildingDoorwayOrPatio(x: number, z: number): boolean {
  // Convenience store south doorway & forecourt (-19.4..-16.6, z = -11..-6)
  if (x >= -23.5 && x <= -12.5 && z >= -12.2 && z <= -5.8) {
    return true;
  }
  // Kopi Cafe south doorway & patio (12.2..24.8, z = -12.2..-5.8)
  if (x >= 12.2 && x <= 25.0 && z >= -12.2 && z <= -5.8) {
    return true;
  }
  // Bus shelter boarding bay (-10..-5.8, z = 12..21)
  if (x >= -10.5 && x <= -5.6 && z >= 11.5 && z <= 21.6) {
    return true;
  }
  // West Guesthouse Safehouse north doorway & veranda
  if (x >= -42.4 && x <= -30.0 && z >= 4.2 && z <= 16.5) {
    return true;
  }
  // Tengah Island Clinic north doorway & veranda
  if (x >= -28.0 && x <= -16.0 && z >= 4.4 && z <= 16.4) {
    return true;
  }
  return false;
}

function createOrientedSegmentGeometry(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  radiusBottom: number,
  radiusTop: number,
  radialSegments = 7,
): THREE.BufferGeometry {
  const start = new THREE.Vector3(ax, ay, az);
  const end = new THREE.Vector3(bx, by, bz);
  const dir = end.clone().sub(start);
  const length = Math.max(0.05, dir.length());
  const mid = start.clone().add(end).multiplyScalar(0.5);

  const geo = new THREE.CylinderGeometry(radiusTop, radiusBottom, length, radialSegments);
  const quat = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    dir.normalize(),
  );
  geo.applyQuaternion(quat);
  geo.translate(mid.x, mid.y, mid.z);
  return geo;
}

function buildSinglePalmFrondGeometry(
  yaw: number,
  length: number,
  archHeight: number,
  droopEnd: number,
  widthScale: number,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const rightX = -sinY;
  const rightZ = cosY;

  // 5-segment arched spine with V-folded leaflet blade strips
  const steps = 6;
  const cBase = new THREE.Color(0x3a6128);
  const cMid = new THREE.Color(0x528034);
  const cTip = new THREE.Color(0x74a046);
  const colA = new THREE.Color();
  const colB = new THREE.Color();

  const spinePoint = (t: number): [number, number, number, number] => {
    const r = t * length;
    const h = Math.sin(t * Math.PI * 0.78) * archHeight - Math.pow(t, 2.2) * droopEnd;
    // Half-width tapers smoothly near base, peaks at t~0.35, tapers to pointed tip
    const w = Math.sin(Math.pow(t, 0.72) * Math.PI) * 0.44 * widthScale + (1 - t) * 0.04;
    return [cosY * r, h, sinY * r, w];
  };

  for (let s = 0; s < steps; s += 1) {
    const t0 = s / steps;
    const t1 = (s + 1) / steps;
    const [x0, y0, z0, w0] = spinePoint(t0);
    const [x1, y1, z1, w1] = spinePoint(t1);

    // Subtle leaflet droop on outer blade edges (inverted-V roof profile)
    const drop0 = w0 * 0.34;
    const drop1 = w1 * 0.34;

    const l0x = x0 - rightX * w0;
    const l0y = y0 - drop0;
    const l0z = z0 - rightZ * w0;
    const r0x = x0 + rightX * w0;
    const r0y = y0 - drop0;
    const r0z = z0 + rightZ * w0;

    const l1x = x1 - rightX * w1;
    const l1y = y1 - drop1;
    const l1z = z1 - rightZ * w1;
    const r1x = x1 + rightX * w1;
    const r1y = y1 - drop1;
    const r1z = z1 + rightZ * w1;

    if (t0 < 0.5) {
      colA.copy(cBase).lerp(cMid, t0 * 2);
    } else {
      colA.copy(cMid).lerp(cTip, (t0 - 0.5) * 2);
    }
    if (t1 < 0.5) {
      colB.copy(cBase).lerp(cMid, t1 * 2);
    } else {
      colB.copy(cMid).lerp(cTip, (t1 - 0.5) * 2);
    }

    const pushTri = (
      ax: number, ay: number, az: number, ca: THREE.Color,
      bx: number, by: number, bz: number, cb: THREE.Color,
      cx: number, cy: number, cz: number, cc: THREE.Color,
    ): void => {
      positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
      colors.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cc.r, cc.g, cc.b);
    };

    // Left blade wing
    pushTri(x0, y0, z0, colA, l0x, l0y, l0z, colA, l1x, l1y, l1z, colB);
    pushTri(x0, y0, z0, colA, l1x, l1y, l1z, colB, x1, y1, z1, colB);

    // Right blade wing
    pushTri(x0, y0, z0, colA, r1x, r1y, r1z, colB, r0x, r0y, r0z, colA);
    pushTri(x0, y0, z0, colA, x1, y1, z1, colB, r1x, r1y, r1z, colB);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

function buildCoconutPalmArchetype(): {
  trunkGeo: THREE.BufferGeometry;
  coconutGeo: THREE.BufferGeometry;
  crownGeo: THREE.BufferGeometry;
  apexX: number;
  apexY: number;
} {
  // 1. Curved ringed coconut palm trunk
  const trunkParts: THREE.BufferGeometry[] = [];
  const segments = 9;
  const height = 6.35;
  const curveX = 1.05;

  let prevX = 0;
  let prevY = -0.25;
  for (let i = 0; i < segments; i += 1) {
    const t0 = i / segments;
    const t1 = (i + 1) / segments;
    const nextX = Math.pow(t1, 1.48) * curveX;
    const nextY = THREE.MathUtils.lerp(-0.25, height, t1);

    const rBot = THREE.MathUtils.lerp(0.28, 0.13, t0);
    const rTop = THREE.MathUtils.lerp(0.24, 0.11, t1);
    const segGeo = createOrientedSegmentGeometry(
      prevX,
      prevY,
      0,
      nextX,
      nextY,
      0,
      rBot,
      rTop,
      8,
    );
    applyVertexColorGradient(segGeo, 0x5c4635, 0x876f58, -0.25, height);
    trunkParts.push(segGeo);

    // Subtle bark ring flare collar at segment joint
    if (i > 0 && i < segments - 1) {
      const ringGeo = new THREE.CylinderGeometry(rBot * 1.12, rBot * 1.02, 0.09, 8);
      ringGeo.translate(prevX, prevY + 0.03, 0);
      applyConstantVertexColor(ringGeo, 0x564131);
      trunkParts.push(ringGeo);
    }

    prevX = nextX;
    prevY = nextY;
  }

  const trunkGeo = safeMergeGeometries(trunkParts, { keepColor: true });
  for (let i = 0; i < trunkParts.length; i += 1) {
    trunkParts[i].dispose();
  }

  // 2. Cluster of 5 coconuts nestled under the crown
  const cocoParts: THREE.BufferGeometry[] = [];
  for (let c = 0; c < 5; c += 1) {
    const angle = (c / 5) * Math.PI * 2 + 0.35;
    const dist = 0.21 + (c % 2) * 0.05;
    const coco = new THREE.SphereGeometry(0.145, 7, 5);
    coco.scale(0.92, 1.18, 0.92);
    coco.translate(
      prevX + Math.cos(angle) * dist,
      prevY - 0.18 - (c % 2) * 0.08,
      Math.sin(angle) * dist,
    );
    applyConstantVertexColor(coco, c % 2 === 0 ? 0x5b3f23 : 0x6b5827);
    cocoParts.push(coco);
  }
  const coconutGeo = safeMergeGeometries(cocoParts, { keepColor: true });
  for (let i = 0; i < cocoParts.length; i += 1) {
    cocoParts[i].dispose();
  }

  // 3. Crown of 12 arching multi-segment palm fronds in 2 tiers
  const frondParts: THREE.BufferGeometry[] = [];
  const lowerFronds = 7;
  for (let f = 0; f < lowerFronds; f += 1) {
    const yaw = (f / lowerFronds) * Math.PI * 2 + (f % 2) * 0.15;
    const frond = buildSinglePalmFrondGeometry(
      yaw,
      2.65 + (f % 2) * 0.28,
      0.72 + (f % 3) * 0.1,
      1.32 + (f % 2) * 0.16,
      1.05,
    );
    frond.translate(prevX, prevY - 0.02, 0);
    frondParts.push(frond);
  }

  const upperFronds = 5;
  for (let f = 0; f < upperFronds; f += 1) {
    const yaw = (f / upperFronds) * Math.PI * 2 + 0.42;
    const frond = buildSinglePalmFrondGeometry(
      yaw,
      2.05 + (f % 2) * 0.2,
      1.08 + (f % 2) * 0.12,
      0.78,
      0.92,
    );
    frond.translate(prevX, prevY + 0.06, 0);
    frondParts.push(frond);
  }

  const crownGeo = safeMergeGeometries(frondParts, { keepColor: true });
  for (let i = 0; i < frondParts.length; i += 1) {
    frondParts[i].dispose();
  }

  return { trunkGeo, coconutGeo, crownGeo, apexX: prevX, apexY: prevY };
}

function buildRainTreeArchetype(): {
  trunkGeo: THREE.BufferGeometry;
  canopyGeo: THREE.BufferGeometry;
} {
  // 1. Flared root buttresses + stout curved trunk + spreading primary & secondary boughs
  const woodParts: THREE.BufferGeometry[] = [];

  // Main trunk
  woodParts.push(createOrientedSegmentGeometry(0, -0.25, 0, 0.08, 1.45, 0.04, 0.42, 0.31, 8));
  woodParts.push(createOrientedSegmentGeometry(0.08, 1.42, 0.04, 0.02, 2.72, -0.04, 0.31, 0.24, 8));

  // 4 flared root buttresses
  for (let r = 0; r < 4; r += 1) {
    const a = (r / 4) * Math.PI * 2 + 0.4;
    woodParts.push(
      createOrientedSegmentGeometry(
        Math.cos(a) * 0.46,
        -0.25,
        Math.sin(a) * 0.46,
        Math.cos(a) * 0.14,
        0.95,
        Math.sin(a) * 0.14,
        0.18,
        0.09,
        6,
      ),
    );
  }

  // 4 wide-spreading structural boughs + fork twigs
  const boughSpecs: Array<{ yaw: number; reach: number; topY: number }> = [
    { yaw: 0.25, reach: 2.15, topY: 4.35 },
    { yaw: 1.85, reach: 1.85, topY: 4.65 },
    { yaw: 3.45, reach: 2.25, topY: 4.25 },
    { yaw: 5.0, reach: 1.75, topY: 4.55 },
  ];

  for (let b = 0; b < boughSpecs.length; b += 1) {
    const spec = boughSpecs[b];
    const midR = spec.reach * 0.56;
    const mx = 0.02 + Math.cos(spec.yaw) * midR;
    const mz = -0.04 + Math.sin(spec.yaw) * midR;
    const my = 3.55;
    woodParts.push(createOrientedSegmentGeometry(0.02, 2.6, -0.04, mx, my, mz, 0.18, 0.12, 7));

    const ex = 0.02 + Math.cos(spec.yaw + 0.14) * spec.reach;
    const ez = -0.04 + Math.sin(spec.yaw + 0.14) * spec.reach;
    woodParts.push(createOrientedSegmentGeometry(mx, my, mz, ex, spec.topY, ez, 0.12, 0.075, 6));

    // Fork twig
    const fx = mx + Math.cos(spec.yaw - 0.55) * 0.95;
    const fz = mz + Math.sin(spec.yaw - 0.55) * 0.95;
    woodParts.push(createOrientedSegmentGeometry(mx, my, mz, fx, spec.topY + 0.35, fz, 0.09, 0.055, 6));
  }

  // Center crown leader branch
  woodParts.push(createOrientedSegmentGeometry(0.02, 2.62, -0.04, -0.05, 4.75, 0.08, 0.15, 0.08, 6));

  for (let i = 0; i < woodParts.length; i += 1) {
    applyVertexColorGradient(woodParts[i], 0x453e2f, 0x624c3a, -0.25, 4.8);
  }
  const trunkGeo = safeMergeGeometries(woodParts, { keepColor: true });
  for (let i = 0; i < woodParts.length; i += 1) {
    woodParts[i].dispose();
  }

  // 2. Multi-cluster layered organic umbrella canopy (y = 3.7 .. 6.7)
  const canopyParts: THREE.BufferGeometry[] = [];
  const clusters: Array<[number, number, number, number, number, number]> = [
    // [x, y, z, rx, ry, rz]
    [0.0, 5.25, 0.0, 2.35, 1.15, 2.25],
    [1.85, 4.75, 0.55, 1.85, 0.92, 1.75],
    [-1.95, 4.65, -0.5, 1.9, 0.95, 1.8],
    [0.45, 4.85, -1.85, 1.85, 0.92, 1.85],
    [-0.55, 4.72, 1.85, 1.8, 0.9, 1.75],
    [1.25, 5.65, -1.1, 1.45, 0.85, 1.45],
    [-1.25, 5.55, 1.15, 1.5, 0.88, 1.45],
    [-0.25, 6.05, -0.15, 1.65, 0.92, 1.6],
    [2.55, 4.45, -0.75, 1.32, 0.72, 1.32],
    [-2.55, 4.42, 0.78, 1.3, 0.72, 1.28],
    [0.2, 4.45, 2.45, 1.3, 0.7, 1.25],
  ];

  for (let i = 0; i < clusters.length; i += 1) {
    const [cx, cy, cz, rx, ry, rz] = clusters[i];
    const lobe = new THREE.IcosahedronGeometry(1.0, 1);

    // Deterministic organic vertex perturbation so clusters aren't uniform spheres
    const pos = lobe.attributes.position as THREE.BufferAttribute;
    for (let v = 0; v < pos.count; v += 1) {
      const vx = pos.getX(v);
      const vy = pos.getY(v);
      const vz = pos.getZ(v);
      const jitter =
        1.0 +
        0.14 * Math.sin(vx * 3.7 + i * 1.9) * Math.cos(vz * 4.1 - vy * 2.3);
      pos.setXYZ(v, vx * rx * jitter, vy * ry * jitter, vz * rz * jitter);
    }
    lobe.computeVertexNormals();
    lobe.translate(cx, cy, cz);

    // Subtle shaded undersides -> sunlit emerald crowns
    applyVertexColorGradient(lobe, 0x2a4e26, 0x679241, cy - ry, cy + ry);
    canopyParts.push(lobe);
  }

  const canopyGeo = safeMergeGeometries(canopyParts, { keepColor: true });
  for (let i = 0; i < canopyParts.length; i += 1) {
    canopyParts[i].dispose();
  }

  return { trunkGeo, canopyGeo };
}

function buildBroadleafBushGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const leafCount = 10;

  for (let i = 0; i < leafCount; i += 1) {
    const yaw = (i / leafCount) * Math.PI * 2 + (i % 2) * 0.2;
    const len = 0.62 + (i % 3) * 0.14;
    const archH = 0.48 + (i % 3) * 0.14;
    const frond = buildSinglePalmFrondGeometry(
      yaw,
      len,
      archH,
      0.18 + (i % 2) * 0.08,
      0.72,
    );
    frond.translate(0, 0.04, 0);
    parts.push(frond);
  }

  // Low dense inner leaf cluster heart
  for (let m = 0; m < 3; m += 1) {
    const a = (m / 3) * Math.PI * 2;
    const core = new THREE.IcosahedronGeometry(0.28, 1);
    core.scale(1.15, 0.72, 1.15);
    core.translate(Math.cos(a) * 0.14, 0.24, Math.sin(a) * 0.14);
    applyVertexColorGradient(core, 0x264923, 0x4f7d33, 0.05, 0.45);
    parts.push(core);
  }

  const merged = safeMergeGeometries(parts, { keepColor: true });
  for (let i = 0; i < parts.length; i += 1) {
    parts[i].dispose();
  }
  return merged;
}

export class TropicalFlora {
  public readonly group = new THREE.Group();

  private readonly windTimeUniform = { value: 0 };
  private readonly playerFocusUniform = { value: new THREE.Vector3(0, -999, 0) };

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly instancedMeshes: THREE.InstancedMesh[] = [];

  constructor(collisionWorld: CollisionWorld) {
    this.group.name = 'InstancedTropicalFlora';

    const palmArchetype = buildCoconutPalmArchetype();
    this.trackGeo(palmArchetype.trunkGeo);
    this.trackGeo(palmArchetype.coconutGeo);
    this.trackGeo(palmArchetype.crownGeo);

    const rainTreeArchetype = buildRainTreeArchetype();
    this.trackGeo(rainTreeArchetype.trunkGeo);
    this.trackGeo(rainTreeArchetype.canopyGeo);

    const bushGeo = this.trackGeo(buildBroadleafBushGeometry());

    const woodMat = this.createFloraMaterial({
      cacheKey: 'tengah-flora-wood-v1',
      color: 0xffffff,
      roughness: 0.92,
      windMaxHeight: 7.0,
      windAmplitude: 0.16,
      side: THREE.FrontSide,
      flatShading: false,
    });

    const palmFrondMat = this.createFloraMaterial({
      cacheKey: 'tengah-flora-frond-v1',
      color: FROND_LEAF_MAT_COLOR,
      roughness: 0.82,
      windMaxHeight: 7.0,
      windAmplitude: 0.26,
      side: THREE.DoubleSide,
      flatShading: false,
    });

    const rainCanopyMat = this.createFloraMaterial({
      cacheKey: 'tengah-flora-canopy-v1',
      color: 0xffffff,
      roughness: 0.86,
      windMaxHeight: 7.0,
      windAmplitude: 0.18,
      side: THREE.FrontSide,
      flatShading: true,
    });

    const bushMat = this.createFloraMaterial({
      cacheKey: 'tengah-flora-bush-v1',
      color: 0xffffff,
      roughness: 0.84,
      windMaxHeight: 1.2,
      windAmplitude: 0.08,
      side: THREE.DoubleSide,
      flatShading: false,
    });

    const palmPalette = [0xe8f0da, 0xd9e8c8, 0xf2f4e2];
    const rainTreePalette = [0xd6e6c8, 0xe8f2d8, 0xc7dbb8, 0xf0f4de];
    const bushPalette = [0xd4e8c4, 0xe6f2d4, 0xc2d9b4];

    const rand = (seed: number): number => {
      const v = Math.sin(seed * 173.3 + 57.1) * 29481.7123;
      return v - Math.floor(v);
    };

    const placedTrees: Array<[number, number]> = [];
    const palmPlacements: TreePlacement[] = [];
    const rainTreePlacements: TreePlacement[] = [];
    const bushPlacements: TreePlacement[] = [];

    const dummy = new THREE.Object3D();
    let seed = 101;

    const tryAddTree = (
      x: number,
      z: number,
      type: 'palm' | 'raintree',
      scale: number,
      rotY: number,
      tiltX: number,
      tiltZ: number,
      minSpacing: number,
    ): boolean => {
      if (isOnRoadOrSidewalk(x, z, 1.8) || isInsideTownExclusion(x, z, 1.3)) {
        return false;
      }
      if (isNearBuildingDoorwayOrPatio(x, z)) {
        return false;
      }
      if (isOnRingRoad(x, z, 2.8)) {
        return false;
      }
      if (Math.abs(x) >= 5.5 && Math.abs(x) <= 9.6 && z >= 25.5 && z <= 41.2) {
        return false;
      }
      if (Math.hypot(x - LIGHTHOUSE_POS.x, z - LIGHTHOUSE_POS.z) < 9.8) {
        return false;
      }
      if (Math.hypot(x - RADIO_TOWER_POS.x, z - RADIO_TOWER_POS.z) < 15.5) {
        return false;
      }
      if (
        Math.abs(x - SIGNAL_BUNKER_POS.x) < 11.5 &&
        z >= SIGNAL_BUNKER_POS.z - 11.5 &&
        z <= SIGNAL_BUNKER_POS.z + 12.5
      ) {
        return false;
      }
      if (Math.hypot(x - SHIPWRECK_POS.x, z - SHIPWRECK_POS.z) < 14.2) {
        return false;
      }
      if (
        x >= BRIDGE_BOUNDS.minX - 4 &&
        x <= BRIDGE_BOUNDS.maxX + 4 &&
        Math.abs(z - BRIDGE_BOUNDS.centerZ) < 7.4
      ) {
        return false;
      }
      if (
        x >= SE_CAUSEWAY_BOUNDS.minX - 5 &&
        x <= SE_CAUSEWAY_BOUNDS.maxX + 5 &&
        Math.abs(z - SE_CAUSEWAY_BOUNDS.centerZ) < 7.5
      ) {
        return false;
      }
      if (isInStreamChannel(x, z, 5.2) || getDirtPathFactor(x, z) > 0.14) {
        return false;
      }

      const groundY = getTerrainHeight(x, z);
      if (groundY < 0.45) {
        return false;
      }

      for (let j = 0; j < placedTrees.length; j += 1) {
        const [ox, oz] = placedTrees[j];
        if (Math.hypot(x - ox, z - oz) < minSpacing) {
          return false;
        }
      }

      placedTrees.push([x, z]);
      const idx = placedTrees.length;

      dummy.position.set(x, groundY - 0.14, z);
      dummy.rotation.set(tiltX, rotY, tiltZ);
      dummy.scale.setScalar(scale);
      dummy.updateMatrix();

      if (type === 'palm') {
        palmPlacements.push({
          matrix: dummy.matrix.clone(),
          colorHex: palmPalette[idx % palmPalette.length],
        });
        collisionWorld.addCircle(x, z, 0.34 * scale);
      } else {
        rainTreePlacements.push({
          matrix: dummy.matrix.clone(),
          colorHex: rainTreePalette[idx % rainTreePalette.length],
        });
        collisionWorld.addCircle(x, z, 0.46 * scale);
      }
      return true;
    };

    // 1. Curated Coastal Coconut Palms framing Harbor Pier & Southern Cove
    const harborPalms: Array<[number, number, number, number]> = [
      [-12.5, 76.5, 1.05, 0.5],
      [12.5, 76.5, 1.1, 2.7],
      [-17.5, 73.0, 0.98, 0.8],
      [18.2, 72.5, 1.06, 2.4],
      [-24.0, 69.5, 1.12, 0.3],
      [25.5, 68.0, 0.96, 2.8],
      [-9.8, 82.0, 0.94, 0.2],
      [9.8, 82.0, 0.95, 2.9],
    ];
    for (let i = 0; i < harborPalms.length; i += 1) {
      const [px, pz, sc, rot] = harborPalms[i];
      tryAddTree(px, pz, 'palm', sc, rot, 0.04, -0.05, 4.5);
    }

    // 2. Curated Coconut Palm crescent around Shipwreck Cove
    for (let i = 0; i < 18; i += 1) {
      const a = -0.9 + (i / 17) * 3.1;
      const dist = 16.5 + rand(seed++) * 18.0;
      const px = SHIPWRECK_POS.x + Math.cos(a) * dist;
      const pz = SHIPWRECK_POS.z - Math.abs(Math.sin(a)) * dist * 0.85 - 6;
      const leanAngle = Math.atan2(SHIPWRECK_POS.z - pz, SHIPWRECK_POS.x - px);
      tryAddTree(px, pz, 'palm', 0.9 + rand(seed++) * 0.38, leanAngle, 0, 0, 5.4);
    }

    // 3. Curated Shade Rain Trees near Town Crossroads, Void-Deck Plaza & Streets
    const townRainTrees: Array<[number, number, number]> = [
      [34.2, 16.0, 1.06],
      [34.5, 28.0, 0.98],
      [18.5, 34.8, 1.04],
      [-17.8, 18.5, 1.02],
      [-17.5, 29.0, 0.96],
      [-28.5, -14.5, 1.05],
      [29.5, -14.8, 1.02],
      [18.5, -26.8, 0.94],
      [-18.0, -26.5, 0.98],
      [-20.5, 58.0, 1.05],
      [21.0, 57.0, 1.02],
      [22.0, -52.0, 1.04],
      [-21.5, -52.0, 1.0],
      [-56.0, 15.0, 0.96],
      [56.0, 15.0, 1.05],
    ];
    for (let i = 0; i < townRainTrees.length; i += 1) {
      const [tx, tz, sc] = townRainTrees[i];
      tryAddTree(tx, tz, 'raintree', sc, rand(seed++) * Math.PI * 2, 0.02, -0.02, 6.2);
    }

    // 4. Island-wide Biome Scatter: Palms on coastal beaches, Rain Trees inland & in Rainforest Valley
    for (let attempt = 0; attempt < 1150 && placedTrees.length < 275; attempt += 1) {
      let x: number;
      let z: number;

      if (attempt < 260) {
        // Dense eastern Rainforest Valley
        x = 68 + rand(seed++) * 110;
        z = -114 + rand(seed++) * 214;
      } else {
        const angle = rand(seed++) * Math.PI * 2;
        const radius = 28 + Math.sqrt(rand(seed++)) * 174;
        x = Math.cos(angle) * radius;
        z = Math.sin(angle) * radius;
      }

      const groundY = getTerrainHeight(x, z);
      if (groundY < 0.55) {
        continue;
      }

      // Coastal ring (low sand/coastal fringe) favors coconut palms leaning toward sea
      const isCoastalZone = groundY < 3.45 && x < 78;
      const isPalm = isCoastalZone ? attempt % 5 !== 0 : attempt % 5 === 0;
      const minSpacing = x > 68 ? 6.5 : 7.8;

      if (isPalm) {
        const seaYaw = Math.atan2(z, x) + (rand(seed++) - 0.5) * 0.9;
        tryAddTree(
          x,
          z,
          'palm',
          0.86 + rand(seed++) * 0.44,
          seaYaw,
          (rand(seed++) - 0.5) * 0.08,
          (rand(seed++) - 0.5) * 0.08,
          minSpacing,
        );
      } else {
        tryAddTree(
          x,
          z,
          'raintree',
          0.84 + rand(seed++) * 0.46,
          rand(seed++) * Math.PI * 2,
          (rand(seed++) - 0.5) * 0.06,
          (rand(seed++) - 0.5) * 0.06,
          minSpacing,
        );
      }
    }

    // 5. Lush Tropical Broadleaf Bushes along town building edges & Rainforest stream banks
    const tryAddBush = (x: number, z: number, scale: number): void => {
      if (isOnRoadOrSidewalk(x, z, 0.25) || isInsideTownExclusion(x, z, 0.15)) {
        return;
      }
      if (isNearBuildingDoorwayOrPatio(x, z)) {
        return;
      }
      if (isOnRingRoad(x, z, 1.8)) {
        return;
      }
      if (Math.abs(x) >= 5.8 && Math.abs(x) <= 9.2 && z >= 26.0 && z <= 40.8) {
        return;
      }
      if (
        Math.abs(x - SIGNAL_BUNKER_POS.x) < 11.5 &&
        z >= SIGNAL_BUNKER_POS.z - 11.5 &&
        z <= SIGNAL_BUNKER_POS.z + 12.5
      ) {
        return;
      }
      if (getDirtPathFactor(x, z) > 0.35) {
        return;
      }
      const streamInfo = sampleStreamChannel(x, z);
      if (streamInfo !== null && streamInfo.dist < 4.4) {
        return;
      }

      const y = getWalkableHeight(x, z) - 0.04;
      if (y < 0.75) {
        return;
      }

      dummy.position.set(x, y, z);
      dummy.rotation.set(
        (rand(seed++) - 0.5) * 0.14,
        rand(seed++) * Math.PI * 2,
        (rand(seed++) - 0.5) * 0.14,
      );
      dummy.scale.setScalar(scale);
      dummy.updateMatrix();
      bushPlacements.push({
        matrix: dummy.matrix.clone(),
        colorHex: bushPalette[bushPlacements.length % bushPalette.length],
      });
    };

    // Around town building perimeters (outside doorways/sidewalks)
    for (let bIdx = 0; bIdx < TOWN_EXCLUSION_BOXES.length; bIdx += 1) {
      const box = TOWN_EXCLUSION_BOXES[bIdx];
      const bw = box.maxX - box.minX;
      const bd = box.maxZ - box.minZ;
      for (let k = 0; k < 10; k += 1) {
        const edge = k % 4;
        const along = rand(seed++);
        const out = 0.45 + rand(seed++) * 0.85;
        let x: number;
        let z: number;
        if (edge === 0) {
          x = box.minX - out;
          z = box.minZ + along * bd;
        } else if (edge === 1) {
          x = box.maxX + out;
          z = box.minZ + along * bd;
        } else if (edge === 2) {
          x = box.minX + along * bw;
          z = box.maxZ + out;
        } else {
          x = box.minX + along * bw;
          z = box.minZ - out;
        }
        tryAddBush(x, z, 0.78 + rand(seed++) * 0.52);
      }
    }

    // Along Rainforest stream banks
    for (let i = 0; i < 160 && bushPlacements.length < 210; i += 1) {
      const sIdx = Math.min(
        STREAM_SAMPLES.length - 1,
        Math.floor(rand(seed++) * STREAM_SAMPLES.length),
      );
      const sample = STREAM_SAMPLES[sIdx];
      const side = i % 2 === 0 ? -1 : 1;
      const dist = 4.6 + rand(seed++) * 7.8;
      const bx = sample.x + sample.nx * side * dist + (rand(seed++) - 0.5) * 2.0;
      const bz = sample.z + sample.nz * side * dist + (rand(seed++) - 0.5) * 2.0;
      if (
        bx >= BRIDGE_BOUNDS.minX - 2 &&
        bx <= BRIDGE_BOUNDS.maxX + 2 &&
        Math.abs(bz - BRIDGE_BOUNDS.centerZ) < 5.8
      ) {
        continue;
      }
      if (
        bx >= SE_CAUSEWAY_BOUNDS.minX - 3 &&
        bx <= SE_CAUSEWAY_BOUNDS.maxX + 3 &&
        Math.abs(bz - SE_CAUSEWAY_BOUNDS.centerZ) < 6.2
      ) {
        continue;
      }
      if (getTownFlatMask(bx, bz) > 0.3) {
        continue;
      }
      tryAddBush(bx, bz, 0.88 + rand(seed++) * 0.65);
    }

    this.createInstancedBatch('InstancedCoconutPalmTrunks', palmArchetype.trunkGeo, woodMat, palmPlacements, true);
    this.createInstancedBatch('InstancedCoconutPalmCoconuts', palmArchetype.coconutGeo, woodMat, palmPlacements, false, false);
    this.createInstancedBatch('InstancedCoconutPalmFronds', palmArchetype.crownGeo, palmFrondMat, palmPlacements, true);
    this.createInstancedBatch('InstancedRainTreeTrunks', rainTreeArchetype.trunkGeo, woodMat, rainTreePlacements, true);
    this.createInstancedBatch('InstancedRainTreeCanopies', rainTreeArchetype.canopyGeo, rainCanopyMat, rainTreePlacements, true);
    this.createInstancedBatch('InstancedTropicalBroadleafBushes', bushGeo, bushMat, bushPlacements, false);
  }

  public update(elapsedSeconds: number, focusPos?: THREE.Vector3): void {
    this.windTimeUniform.value = elapsedSeconds;
    if (focusPos) {
      this.playerFocusUniform.value.set(focusPos.x, focusPos.y + 1.48, focusPos.z);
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
  }

  private createFloraMaterial(options: {
    cacheKey: string;
    color: number;
    roughness: number;
    windMaxHeight: number;
    windAmplitude: number;
    side: THREE.Side;
    flatShading: boolean;
  }): THREE.MeshStandardMaterial {
    const material = new THREE.MeshStandardMaterial({
      color: options.color,
      roughness: options.roughness,
      metalness: 0.02,
      vertexColors: true,
      side: options.side,
      flatShading: options.flatShading,
    });

    const maxHStr = options.windMaxHeight.toFixed(2);
    const ampXStr = options.windAmplitude.toFixed(3);
    const ampZStr = (options.windAmplitude * 0.78).toFixed(3);

    material.customProgramCacheKey = (): string => options.cacheKey;
    material.onBeforeCompile = (shader): void => {
      shader.uniforms.uWindTime = this.windTimeUniform;
      shader.uniforms.uPlayerFocusPos = this.playerFocusUniform;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          [
            '#include <common>',
            'uniform float uWindTime;',
            'varying vec3 vFloraWorldPos;',
          ].join('\n'),
        )
        .replace(
          '#include <begin_vertex>',
          [
            '#include <begin_vertex>',
            '#ifdef USE_INSTANCING',
            `  float swayH = pow( clamp( position.y / ${maxHStr}, 0.0, 1.0 ), 1.45 );`,
            '  float treeSeed = instanceMatrix[3].x * 0.19 + instanceMatrix[3].z * 0.23;',
            `  transformed.x += sin( uWindTime * 1.2 + treeSeed + position.y * 0.25 ) * ${ampXStr} * swayH;`,
            `  transformed.z += cos( uWindTime * 0.95 + treeSeed * 1.3 + position.x * 0.22 ) * ${ampZStr} * swayH;`,
            '  vec4 floraWp = modelMatrix * instanceMatrix * vec4( transformed, 1.0 );',
            '#else',
            '  vec4 floraWp = modelMatrix * vec4( transformed, 1.0 );',
            '#endif',
            'vFloraWorldPos = floraWp.xyz;',
          ].join('\n'),
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          [
            '#include <common>',
            'uniform vec3 uPlayerFocusPos;',
            'varying vec3 vFloraWorldPos;',
            'float floraBayer2(float a, float b) { return mod(a * 3.0 + b * 2.0, 4.0); }',
            'float floraBayer4x4(vec2 p) {',
            '  float x = floor(mod(p.x, 4.0));',
            '  float y = floor(mod(p.y, 4.0));',
            '  float b0 = floraBayer2(mod(x, 2.0), mod(y, 2.0));',
            '  float b1 = floraBayer2(floor(x * 0.5), floor(y * 0.5));',
            '  return (b0 * 4.0 + b1 + 0.5) / 16.0;',
            '}',
          ].join('\n'),
        )
        .replace(
          '#include <clipping_planes_fragment>',
          [
            '#include <clipping_planes_fragment>',
            'float floraCamDist = length(vFloraWorldPos - cameraPosition);',
            'float floraNearFade = smoothstep(0.95, 2.3, floraCamDist);',
            'vec3 floraSeg = cameraPosition - uPlayerFocusPos;',
            'float floraSegLenSq = dot(floraSeg, floraSeg);',
            'float floraRayFade = 1.0;',
            'if (floraSegLenSq > 0.01) {',
            '  float floraT = dot(vFloraWorldPos - uPlayerFocusPos, floraSeg) / floraSegLenSq;',
            '  if (floraT > 0.04 && floraT < 0.99) {',
            '    vec3 floraClosest = uPlayerFocusPos + floraSeg * floraT;',
            '    float floraRayDist = length(vFloraWorldPos - floraClosest);',
            '    floraRayFade = mix(0.16, 1.0, smoothstep(0.45, 1.35, floraRayDist));',
            '  }',
            '}',
            'float floraVis = min(floraNearFade, floraRayFade);',
            'if (floraVis < 0.99 && floraVis < floraBayer4x4(gl_FragCoord.xy)) {',
            '  discard;',
            '}',
          ].join('\n'),
        );
    };

    return this.trackMat(material);
  }

  private createInstancedBatch(
    baseName: string,
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    items: readonly TreePlacement[],
    castShadow: boolean,
    receiveShadow = true,
  ): void {
    if (items.length === 0) {
      return;
    }

    const buckets: Record<'NW' | 'NE' | 'SW' | 'SE', TreePlacement[]> = {
      NW: [],
      NE: [],
      SW: [],
      SE: [],
    };

    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const elems = item.matrix.elements;
      const x = elems[12];
      const z = elems[14];
      const quad =
        z < 0
          ? x < 0
            ? 'NW'
            : 'NE'
          : x < 0
            ? 'SW'
            : 'SE';
      buckets[quad].push(item);
    }

    const color = new THREE.Color();
    const quadrantOrder: ReadonlyArray<'NW' | 'NE' | 'SW' | 'SE'> = ['NW', 'NE', 'SW', 'SE'];

    for (let q = 0; q < quadrantOrder.length; q += 1) {
      const quadKey = quadrantOrder[q];
      const qItems = buckets[quadKey];
      if (qItems.length === 0) {
        continue;
      }

      const mesh = new THREE.InstancedMesh(geometry, material, qItems.length);
      mesh.name = `${baseName}_${quadKey}`;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = receiveShadow;
      mesh.frustumCulled = true;

      for (let i = 0; i < qItems.length; i += 1) {
        mesh.setMatrixAt(i, qItems[i].matrix);
        color.setHex(qItems[i].colorHex);
        mesh.setColorAt(i, color);
      }

      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) {
        mesh.instanceColor.needsUpdate = true;
      }
      mesh.computeBoundingBox();
      mesh.computeBoundingSphere();
      if (mesh.boundingSphere) {
        mesh.boundingSphere.radius += 0.85;
      }

      this.instancedMeshes.push(mesh);
      this.group.add(mesh);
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
}
