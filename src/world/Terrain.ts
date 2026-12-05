import * as THREE from 'three';
import type { ProceduralTextureLibrary } from './ProceduralTextures';

export type ZoneName =
  | 'Harbor Pier'
  | 'Town Crossroads & Plaza'
  | 'Rainforest Valley & Bridge'
  | 'Radio Watchtower Ridge'
  | 'Lighthouse Headland'
  | 'Shipwreck Cove'
  | 'Coastal Shoreline';

export type PoiIconType =
  | 'pier'
  | 'town'
  | 'bridge'
  | 'tower'
  | 'lighthouse'
  | 'shipwreck';

export interface IslandPoi {
  id: string;
  name: Exclude<ZoneName, 'Coastal Shoreline'>;
  shortLabel: string;
  icon: PoiIconType;
  x: number;
  z: number;
}

export const ISLAND_WORLD_SIZE = 600;
export const WATER_LEVEL = 0;
export const MAX_WADING_DEPTH = -0.45;
export const TOWN_ELEVATION = 2.0;

export const PIER_BOUNDS = {
  minX: -2.6,
  maxX: 2.6,
  startZ: 78,
  endZ: 112,
  deckY: 1.65,
} as const;

export const STREET_BOUNDS = {
  roadHalfWidth: 3.8,
  sidewalkOuterX: 6.2,
  nsMinZ: -72,
  nsMaxZ: 78,
  ewMinX: -76,
  ewMaxX: 76,
  sidewalkNsMinZ: -54,
  sidewalkNsMaxZ: 74,
  sidewalkEwMinX: -50,
  sidewalkEwMaxX: 50,
  roadY: 2.08,
  sidewalkY: 2.22,
} as const;

export const BRIDGE_BOUNDS = {
  minX: 104,
  maxX: 120,
  centerZ: -8,
  halfWidthZ: 1.7,
  endY: 2.35,
  archLift: 0.5,
} as const;

export const LIGHTHOUSE_POS = {
  x: -146,
  z: -42,
  summitY: 18.0,
} as const;

export const RADIO_TOWER_POS = {
  x: -14,
  z: -152,
  summitY: 26.2,
} as const;

export const SHIPWRECK_POS = {
  x: -128,
  z: 100,
} as const;

export const PLAYER_SPAWN = {
  x: 0,
  z: 85,
  yaw: Math.PI,
} as const;

export const ISLAND_POIS: readonly IslandPoi[] = [
  {
    id: 'pier',
    name: 'Harbor Pier',
    shortLabel: 'Pier',
    icon: 'pier',
    x: 0,
    z: 96,
  },
  {
    id: 'town',
    name: 'Town Crossroads & Plaza',
    shortLabel: 'Town',
    icon: 'town',
    x: 0,
    z: 0,
  },
  {
    id: 'bridge',
    name: 'Rainforest Valley & Bridge',
    shortLabel: 'Bridge',
    icon: 'bridge',
    x: 112,
    z: BRIDGE_BOUNDS.centerZ,
  },
  {
    id: 'tower',
    name: 'Radio Watchtower Ridge',
    shortLabel: 'Tower',
    icon: 'tower',
    x: RADIO_TOWER_POS.x,
    z: RADIO_TOWER_POS.z,
  },
  {
    id: 'lighthouse',
    name: 'Lighthouse Headland',
    shortLabel: 'Lighthouse',
    icon: 'lighthouse',
    x: LIGHTHOUSE_POS.x,
    z: LIGHTHOUSE_POS.z,
  },
  {
    id: 'shipwreck',
    name: 'Shipwreck Cove',
    shortLabel: 'Wreck',
    icon: 'shipwreck',
    x: SHIPWRECK_POS.x,
    z: SHIPWRECK_POS.z,
  },
];

export interface StreamSample {
  x: number;
  z: number;
  nx: number;
  nz: number;
  t: number;
  waterY: number;
}

export interface StreamQueryResult {
  dist: number;
  t: number;
  waterY: number;
}

interface PathPoint {
  x: number;
  z: number;
}

interface DirtTrail {
  points: PathPoint[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  halfWidth: number;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function distSqPointToSegment(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  if (lenSq <= 1e-6) {
    const dx = px - ax;
    const dz = pz - az;
    return dx * dx + dz * dz;
  }
  const t = THREE.MathUtils.clamp(((px - ax) * abx + (pz - az) * abz) / lenSq, 0, 1);
  const cx = ax + abx * t;
  const cz = az + abz * t;
  const dx = px - cx;
  const dz = pz - cz;
  return dx * dx + dz * dz;
}

function buildPolylineTrail(
  waypoints: readonly PathPoint[],
  samplesPerSeg: number,
  halfWidth: number,
): DirtTrail {
  const curve = new THREE.CatmullRomCurve3(
    waypoints.map((p) => new THREE.Vector3(p.x, 0, p.z)),
    false,
    'catmullrom',
    0.45,
  );
  const totalSteps = Math.max(8, (waypoints.length - 1) * samplesPerSeg);
  const points: PathPoint[] = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i <= totalSteps; i += 1) {
    const p = curve.getPoint(i / totalSteps);
    points.push({ x: p.x, z: p.z });
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }

  const pad = halfWidth + 4.5;
  return {
    points,
    minX: minX - pad,
    maxX: maxX + pad,
    minZ: minZ - pad,
    maxZ: maxZ + pad,
    halfWidth,
  };
}

const DIRT_TRAILS: readonly DirtTrail[] = [
  // 1. North winding ridge trail: Town North -> Radio Watchtower Ridge
  buildPolylineTrail(
    [
      { x: 0, z: -72 },
      { x: 10, z: -92 },
      { x: -16, z: -112 },
      { x: -24, z: -132 },
      { x: -14, z: -144 },
    ],
    7,
    2.4,
  ),
  // 2. West cliff trail: Town West -> Lighthouse Headland
  buildPolylineTrail(
    [
      { x: -76, z: 0 },
      { x: -98, z: -10 },
      { x: -120, z: -26 },
      { x: -138, z: -38 },
    ],
    7,
    2.3,
  ),
  // 3a. East rainforest approach: Town East -> Bridge West Abutment
  buildPolylineTrail(
    [
      { x: 76, z: 0 },
      { x: 89, z: -5.5 },
      { x: 104, z: -8 },
    ],
    6,
    2.2,
  ),
  // 3b. East rainforest trail: Bridge East Abutment -> Tropical Valley Clearing
  buildPolylineTrail(
    [
      { x: 120, z: -8 },
      { x: 133, z: -12 },
      { x: 140, z: 16 },
      { x: 134, z: 48 },
    ],
    6,
    2.1,
  ),
  // 4. Southwest beach trail: Town South -> Shipwreck Cove
  buildPolylineTrail(
    [
      { x: -5, z: 54 },
      { x: -34, z: 58 },
      { x: -74, z: 70 },
      { x: -104, z: 85 },
      { x: -118, z: 92 },
    ],
    7,
    2.3,
  ),
];

export const STREAM_SAMPLES: readonly StreamSample[] = (() => {
  const curve = new THREE.CatmullRomCurve3(
    [
      new THREE.Vector3(134, 0, -110),
      new THREE.Vector3(122, 0, -64),
      new THREE.Vector3(112, 0, -24),
      new THREE.Vector3(112, 0, -8),
      new THREE.Vector3(113, 0, 12),
      new THREE.Vector3(124, 0, 48),
      new THREE.Vector3(148, 0, 94),
      new THREE.Vector3(166, 0, 128),
    ],
    false,
    'catmullrom',
    0.45,
  );

  const count = 42;
  const samples: StreamSample[] = [];
  for (let i = 0; i <= count; i += 1) {
    const t = i / count;
    const p = curve.getPoint(t);
    const tangent = curve.getTangent(t).normalize();
    // Perpendicular horizontal normal to the stream flow
    const nx = -tangent.z;
    const nz = tangent.x;

    // Smooth hydraulic profile: 5.2m highland spring -> 1.92m under bridge (2.85m deck) -> 0.02m estuary
    let waterY: number;
    if (t <= 0.43) {
      const k = smoothstep(0.0, 0.43, t);
      waterY = THREE.MathUtils.lerp(5.2, 1.92, k);
    } else if (t <= 0.86) {
      const k = smoothstep(0.43, 0.86, t);
      waterY = THREE.MathUtils.lerp(1.92, 0.28, k);
    } else {
      const k = smoothstep(0.86, 1.0, t);
      waterY = THREE.MathUtils.lerp(0.28, 0.02, k);
    }

    samples.push({ x: p.x, z: p.z, nx, nz, t, waterY });
  }
  return samples;
})();

const STREAM_BOUNDS = {
  minX: 76,
  maxX: 194,
  minZ: -138,
  maxZ: 154,
} as const;

export function sampleStreamChannel(x: number, z: number): StreamQueryResult | null {
  if (
    x < STREAM_BOUNDS.minX ||
    x > STREAM_BOUNDS.maxX ||
    z < STREAM_BOUNDS.minZ ||
    z > STREAM_BOUNDS.maxZ
  ) {
    return null;
  }

  let bestDistSq = Infinity;
  let bestT = 0;
  let bestWaterY = 0;

  for (let i = 0; i < STREAM_SAMPLES.length - 1; i += 1) {
    const a = STREAM_SAMPLES[i];
    const b = STREAM_SAMPLES[i + 1];
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const lenSq = abx * abx + abz * abz;
    const frac =
      lenSq > 1e-6
        ? THREE.MathUtils.clamp(((x - a.x) * abx + (z - a.z) * abz) / lenSq, 0, 1)
        : 0;
    const cx = a.x + abx * frac;
    const cz = a.z + abz * frac;
    const dx = x - cx;
    const dz = z - cz;
    const dSq = dx * dx + dz * dz;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestT = a.t + (b.t - a.t) * frac;
      bestWaterY = a.waterY + (b.waterY - a.waterY) * frac;
    }
  }

  return {
    dist: Math.sqrt(bestDistSq),
    t: bestT,
    waterY: bestWaterY,
  };
}

export function isInStreamChannel(x: number, z: number, margin = 4.6): boolean {
  const sample = sampleStreamChannel(x, z);
  return sample !== null && sample.dist <= margin;
}

export function getBridgeDeckY(x: number): number {
  const t = THREE.MathUtils.clamp(
    (x - BRIDGE_BOUNDS.minX) / (BRIDGE_BOUNDS.maxX - BRIDGE_BOUNDS.minX),
    0,
    1,
  );
  return BRIDGE_BOUNDS.endY + BRIDGE_BOUNDS.archLift * Math.sin(t * Math.PI);
}

export function getDirtPathFactor(x: number, z: number): number {
  let maxFactor = 0;

  for (let tIdx = 0; tIdx < DIRT_TRAILS.length; tIdx += 1) {
    const trail = DIRT_TRAILS[tIdx];
    if (x < trail.minX || x > trail.maxX || z < trail.minZ || z > trail.maxZ) {
      continue;
    }

    let minDistSq = Infinity;
    const pts = trail.points;
    for (let i = 0; i < pts.length - 1; i += 1) {
      const a = pts[i];
      const b = pts[i + 1];
      const dSq = distSqPointToSegment(x, z, a.x, a.z, b.x, b.z);
      if (dSq < minDistSq) {
        minDistSq = dSq;
      }
    }

    const dist = Math.sqrt(minDistSq);
    const edgeNoise =
      0.28 * Math.sin(x * 0.48 + z * 0.42) + 0.16 * Math.cos(x * 0.95 - z * 0.78);
    const effectiveDist = Math.max(0, dist + edgeNoise);
    const factor = 1 - smoothstep(trail.halfWidth * 0.56, trail.halfWidth + 1.15, effectiveDist);
    if (factor > maxFactor) {
      maxFactor = factor;
    }
  }

  return maxFactor;
}

export function getTownFlatMask(x: number, z: number): number {
  const edge = 13.0;

  // Central Crossroads Plaza & enterable building district
  const plazaDx = Math.max(0, Math.abs(x - 2) - 42);
  const plazaDz = Math.max(0, Math.abs(z - 2) - 40);
  const plazaDist = Math.hypot(plazaDx, plazaDz);
  const plazaMask = 1 - smoothstep(0, edge, plazaDist);

  // North-South main avenue corridor (tapers smoothly toward pier entry for an organic curved shoreline)
  const southTaper = smoothstep(55.0, 74.0, z);
  const nsHalfW = THREE.MathUtils.lerp(14.5, 4.2, southTaper);
  const nsDx = Math.max(0, Math.abs(x) - nsHalfW);
  const curvedSouthZ = 78.2 - 0.018 * x * x + 0.85 * Math.sin(x * 0.16 + 0.4);
  let nsDz = 0;
  if (z < -72) {
    nsDz = -72 - z;
  } else if (z > curvedSouthZ) {
    nsDz = (z - curvedSouthZ) * 1.15;
  }
  const nsMask = 1 - smoothstep(0, edge, Math.hypot(nsDx, nsDz));

  // East-West crossroad corridor
  const ewDx = Math.max(0, Math.abs(x) - 76);
  const ewDz = Math.max(0, Math.abs(z) - 14.5);
  const ewMask = 1 - smoothstep(0, edge, Math.hypot(ewDx, ewDz));

  return Math.max(plazaMask, nsMask, ewMask);
}

export function getTerrainHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const angle = Math.atan2(z, x);

  const coastMod =
    1.0 +
    0.07 * Math.sin(angle * 2.0 + 0.45) +
    0.05 * Math.cos(angle * 3.0 - 1.05) +
    0.03 * Math.sin(angle * 5.0 + 1.6);

  // Sheltered Southern Harbor Cove centered around +Z (angle = PI / 2)
  const harborAngleDiff = Math.atan2(
    Math.sin(angle - Math.PI * 0.5),
    Math.cos(angle - Math.PI * 0.5),
  );
  const harborCoveIndent = Math.exp(-(harborAngleDiff * harborAngleDiff) / 0.14) * 114.0;

  // Secluded Southwest Shipwreck Cove around (-128, 100) (angle ~ 2.478 rad)
  const wreckAngleDiff = Math.atan2(Math.sin(angle - 2.478), Math.cos(angle - 2.478));
  const wreckCoveIndent = Math.exp(-(wreckAngleDiff * wreckAngleDiff) / 0.08) * 52.0;

  // Southeast Rainforest Stream Estuary bay around (152, 102) (angle ~ 0.59 rad)
  const estuaryAngleDiff = Math.atan2(Math.sin(angle - 0.59), Math.cos(angle - 0.59));
  const estuaryIndent = Math.exp(-(estuaryAngleDiff * estuaryAngleDiff) / 0.09) * 44.0;

  // Western Lighthouse Headland coastal promontory around (-146, -42) (angle ~ -2.861 rad)
  const headlandAngleDiff = Math.atan2(Math.sin(angle + 2.861), Math.cos(angle + 2.861));
  const headlandBulge = Math.exp(-(headlandAngleDiff * headlandAngleDiff) / 0.16) * 8.0;

  const effectiveRadius = Math.max(
    72,
    214.0 * coastMod - harborCoveIndent - wreckCoveIndent - estuaryIndent + headlandBulge,
  );
  const normR = r / effectiveRadius;

  if (normR >= 1.24) {
    return -4.6;
  }

  const shelfFactor = 1 - smoothstep(0.54, 0.99, normR);
  const beachRamp = (1 - smoothstep(0.84, 1.03, normR)) * 1.45;
  let height = shelfFactor * 1.55 + beachRamp;

  if (normR > 0.94) {
    const seaT = smoothstep(0.94, 1.24, normR);
    height -= seaT * 4.6;
  }

  // Rolling equatorial inland hills
  const inlandMask = Math.max(0, 1 - smoothstep(0.76, 0.95, normR));
  const rollingUndulation =
    (0.95 * Math.sin(x * 0.032 + 0.4) * Math.cos(z * 0.029 - 0.3) +
      0.48 * Math.sin(x * 0.068 - z * 0.056 + 1.2)) *
    inlandMask;
  height += rollingUndulation;

  // 1. Radio Watchtower Ridge centered at RADIO_TOWER_POS (-14, -152)
  const towerDist = Math.hypot(x - RADIO_TOWER_POS.x, z - RADIO_TOWER_POS.z);
  height += 23.8 * Math.exp(-(towerDist * towerDist) / (2 * 40.0 * 40.0));
  const towerShoulderDist = Math.hypot(x + 32, z + 136);
  height += 5.4 * Math.exp(-(towerShoulderDist * towerShoulderDist) / (2 * 26.0 * 26.0));
  if (towerDist < 23.0) {
    const plateauT = smoothstep(23.0, 14.5, towerDist);
    height = THREE.MathUtils.lerp(height, RADIO_TOWER_POS.summitY, plateauT);
  }

  // 2. Lighthouse Headland centered at LIGHTHOUSE_POS (-146, -42)
  const lhDist = Math.hypot(x - LIGHTHOUSE_POS.x, z - LIGHTHOUSE_POS.z);
  height += 16.0 * Math.exp(-(lhDist * lhDist) / (2 * 34.0 * 34.0));
  if (lhDist < 16.5) {
    const lhPlateauT = smoothstep(16.5, 8.5, lhDist);
    height = THREE.MathUtils.lerp(height, LIGHTHOUSE_POS.summitY, lhPlateauT);
  }

  // 3. Rainforest Highland & Coastal flanking ridges
  const neHillDist = Math.hypot(x - 156, z + 94);
  height += 14.2 * Math.exp(-(neHillDist * neHillDist) / (2 * 38.0 * 38.0));

  const eastCoastalDist = Math.hypot(x - 166, z - 44);
  height += 7.8 * Math.exp(-(eastCoastalDist * eastCoastalDist) / (2 * 28.0 * 28.0));

  const centralEastRidge = Math.hypot(x - 74, z + 82);
  height += 7.2 * Math.exp(-(centralEastRidge * centralEastRidge) / (2 * 28.0 * 28.0));

  const swBluffDist = Math.hypot(x + 82, z - 36);
  height += 5.2 * Math.exp(-(swBluffDist * swBluffDist) / (2 * 24.0 * 24.0));

  // 4. Deterministic flat Town Crossroads, Plaza & Building Foundations
  const townMask = getTownFlatMask(x, z);
  if (townMask > 0) {
    height = THREE.MathUtils.lerp(height, TOWN_ELEVATION, townMask);
  }

  // 5. Gentle Rainforest Valley Meadow & Wide Shallow Brook (~0.32m wading depth)
  const streamSample = sampleStreamChannel(x, z);
  if (streamSample !== null && streamSample.dist < 26.0) {
    const estuaryFade = 1 - smoothstep(0.80, 0.96, streamSample.t);
    const valleyMask = (1 - smoothstep(5.2, 26.0, streamSample.dist)) * estuaryFade;
    if (valleyMask > 0) {
      const meadowY =
        streamSample.waterY +
        0.45 +
        smoothstep(5.2, 22.0, streamSample.dist) * 1.15;
      height = THREE.MathUtils.lerp(height, meadowY, valleyMask * 0.88);
    }

    const bedMask = 1 - smoothstep(4.2, 9.6, streamSample.dist);
    if (bedMask > 0) {
      let relY: number;
      if (streamSample.dist <= 2.4) {
        relY = -0.32;
      } else if (streamSample.dist <= 5.6) {
        relY = THREE.MathUtils.lerp(-0.32, 0.24, smoothstep(2.4, 5.6, streamSample.dist));
      } else {
        relY = THREE.MathUtils.lerp(0.24, 0.48, smoothstep(5.6, 9.2, streamSample.dist));
      }
      const targetBedY = Math.max(streamSample.waterY + relY, -0.34);
      height = THREE.MathUtils.lerp(height, targetBedY, bedMask);
    }
  }

  // Smooth local noise bumps along all 4 dirt trails
  const pathFactor = getDirtPathFactor(x, z);
  if (pathFactor > 0) {
    const smoothedLocal = height - rollingUndulation * 0.6;
    height = THREE.MathUtils.lerp(height, smoothedLocal, pathFactor * 0.72);
  }

  // Smooth bridge abutment grading at West (104, -8) & East (120, -8) so deck meets trail cleanly
  const westAbutDist = Math.hypot(x - BRIDGE_BOUNDS.minX, z - BRIDGE_BOUNDS.centerZ);
  if (westAbutDist < 6.2) {
    height = THREE.MathUtils.lerp(height, 2.32, smoothstep(6.2, 1.8, westAbutDist));
  }
  const eastAbutDist = Math.hypot(x - BRIDGE_BOUNDS.maxX, z - BRIDGE_BOUNDS.centerZ);
  if (eastAbutDist < 6.2) {
    height = THREE.MathUtils.lerp(height, 2.32, smoothstep(6.2, 1.8, eastAbutDist));
  }

  return height;
}

export function isOnPier(x: number, z: number): boolean {
  return (
    x >= PIER_BOUNDS.minX &&
    x <= PIER_BOUNDS.maxX &&
    z >= PIER_BOUNDS.startZ &&
    z <= PIER_BOUNDS.endZ
  );
}

export function getWalkableHeight(x: number, z: number): number {
  const groundY = getTerrainHeight(x, z);

  if (isOnPier(x, z)) {
    const rampT = smoothstep(PIER_BOUNDS.startZ, PIER_BOUNDS.startZ + 3.0, z);
    const pierY = THREE.MathUtils.lerp(TOWN_ELEVATION, PIER_BOUNDS.deckY, rampT);
    return Math.max(groundY, pierY);
  }

  const absX = Math.abs(x);
  const absZ = Math.abs(z);

  // Paved 4-way asphalt road surfaces (N-S & E-W)
  const onNsRoad =
    absX <= STREET_BOUNDS.roadHalfWidth &&
    z >= STREET_BOUNDS.nsMinZ &&
    z <= STREET_BOUNDS.nsMaxZ;
  const onEwRoad =
    absZ <= STREET_BOUNDS.roadHalfWidth &&
    x >= STREET_BOUNDS.ewMinX &&
    x <= STREET_BOUNDS.ewMaxX;
  if (onNsRoad || onEwRoad) {
    return Math.max(groundY, STREET_BOUNDS.roadY);
  }

  // Raised sidewalks flanking N-S and E-W town avenues
  const onNsSidewalkStrip =
    absX >= STREET_BOUNDS.roadHalfWidth - 0.05 &&
    absX <= STREET_BOUNDS.sidewalkOuterX + 0.05 &&
    ((z >= STREET_BOUNDS.sidewalkNsMinZ && z <= -STREET_BOUNDS.sidewalkOuterX) ||
      (z >= STREET_BOUNDS.sidewalkOuterX && z <= STREET_BOUNDS.sidewalkNsMaxZ));

  const onEwSidewalkStrip =
    absZ >= STREET_BOUNDS.roadHalfWidth - 0.05 &&
    absZ <= STREET_BOUNDS.sidewalkOuterX + 0.05 &&
    ((x >= STREET_BOUNDS.sidewalkEwMinX && x <= -STREET_BOUNDS.roadHalfWidth) ||
      (x >= STREET_BOUNDS.roadHalfWidth && x <= STREET_BOUNDS.sidewalkEwMaxX));

  if (onNsSidewalkStrip || onEwSidewalkStrip) {
    const edgeDist = onNsSidewalkStrip ? absX : absZ;
    const innerBlend = smoothstep(
      STREET_BOUNDS.roadHalfWidth - 0.05,
      STREET_BOUNDS.roadHalfWidth + 0.16,
      edgeDist,
    );
    const outerBlend =
      1 -
      smoothstep(
        STREET_BOUNDS.sidewalkOuterX - 0.16,
        STREET_BOUNDS.sidewalkOuterX + 0.05,
        edgeDist,
      );
    const curbBlend = innerBlend * outerBlend;
    const sidewalkHeight = THREE.MathUtils.lerp(
      STREET_BOUNDS.roadY,
      STREET_BOUNDS.sidewalkY,
      curbBlend,
    );
    return Math.max(groundY, sidewalkHeight);
  }

  return groundY;
}

export function getZoneName(x: number, z: number): ZoneName {
  if (Math.abs(x) <= 16 && z >= 76 && z <= 122) {
    return 'Harbor Pier';
  }
  if (
    Math.hypot(x - BRIDGE_BOUNDS.minX - 8, z - BRIDGE_BOUNDS.centerZ) <= 44 ||
    (x >= 84 && x <= 176 && z >= -118 && z <= 114)
  ) {
    return 'Rainforest Valley & Bridge';
  }
  if (Math.hypot(x - RADIO_TOWER_POS.x, z - RADIO_TOWER_POS.z) <= 48) {
    return 'Radio Watchtower Ridge';
  }
  if (Math.hypot(x - LIGHTHOUSE_POS.x, z - LIGHTHOUSE_POS.z) <= 48) {
    return 'Lighthouse Headland';
  }
  if (Math.hypot(x - SHIPWRECK_POS.x, z - SHIPWRECK_POS.z) <= 52) {
    return 'Shipwreck Cove';
  }
  if (
    (x >= -46 && x <= 50 && z >= -44 && z <= 46) ||
    (Math.abs(x) <= 18 && z >= -74 && z < 76) ||
    (Math.abs(z) <= 18 && x >= -78 && x <= 78)
  ) {
    return 'Town Crossroads & Plaza';
  }
  return 'Coastal Shoreline';
}

export interface IslandTerrainBuild {
  mesh: THREE.Mesh;
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
}

export function createIslandTerrainMesh(
  textures: ProceduralTextureLibrary,
): IslandTerrainBuild {
  const segments = 240;
  const geometry = new THREE.PlaneGeometry(
    ISLAND_WORLD_SIZE,
    ISLAND_WORLD_SIZE,
    segments,
    segments,
  );
  geometry.rotateX(-Math.PI / 2);

  const posAttr = geometry.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < posAttr.count; i += 1) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    posAttr.setY(i, getTerrainHeight(x, z));
  }
  geometry.computeVertexNormals();

  const normAttr = geometry.attributes.normal as THREE.BufferAttribute;
  const colors = new Float32Array(posAttr.count * 3);
  const sandWeights = new Float32Array(posAttr.count);

  const submergedSand = new THREE.Color(0x7c6c52);
  const wetSand = new THREE.Color(0xc4a878);
  const dryBeachSand = new THREE.Color(0xe4ce9e);
  const coastalGrass = new THREE.Color(0x688649);
  const lushHillGrass = new THREE.Color(0x4b6e3b);
  const rainforestEmerald = new THREE.Color(0x3a6434);
  const cliffRock = new THREE.Color(0x7d746a);
  const riverBedStone = new THREE.Color(0x7c7d6d);
  const packedDirt = new THREE.Color(0xa3825c);
  const townVergeGrass = new THREE.Color(0x728a4c);
  const tempColor = new THREE.Color();

  for (let i = 0; i < posAttr.count; i += 1) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    const ny = normAttr.getY(i);

    let sandWeight = 1 - smoothstep(0.82, 1.55, y);

    if (y < -0.15) {
      const t = smoothstep(-2.4, -0.15, y);
      tempColor.copy(submergedSand).lerp(wetSand, t);
    } else if (y < 0.38) {
      const t = smoothstep(-0.15, 0.38, y);
      tempColor.copy(wetSand).lerp(dryBeachSand, t);
    } else if (y < 1.55) {
      const t = smoothstep(0.95, 1.55, y);
      tempColor.copy(dryBeachSand).lerp(coastalGrass, t);
    } else {
      const t = smoothstep(2.4, 14.0, y);
      tempColor.copy(coastalGrass).lerp(lushHillGrass, t);
    }

    // Lush emerald ground tint in eastern Rainforest Valley
    if (x > 78 && y > 1.2) {
      const rfBlend = smoothstep(78, 114, x) * 0.55;
      tempColor.lerp(rainforestEmerald, rfBlend);
    }

    // Warm verge grass beside Town Crossroads & Plaza
    const townVerge = getTownFlatMask(x, z);
    if (townVerge > 0.05 && y > 1.4) {
      tempColor.lerp(townVergeGrass, townVerge * 0.42);
    }

    // Steep rocky cliffs
    if (ny < 0.87 && y > 0.9) {
      const rockT = smoothstep(0.87, 0.64, ny);
      tempColor.lerp(cliffRock, rockT * 0.88);
      sandWeight *= 1 - rockT * 0.88;
    }

    // Sunlit shallow pebble riverbed along brook channel
    const streamSample = sampleStreamChannel(x, z);
    if (streamSample !== null && streamSample.dist < 7.0) {
      const bedColorT = 1 - smoothstep(3.2, 6.8, streamSample.dist);
      tempColor.lerp(riverBedStone, bedColorT * 0.85);
      sandWeight *= 1 - bedColorT * 0.7;
    }

    // Winding packed dirt trails connecting all zones
    const pathT = getDirtPathFactor(x, z);
    if (pathT > 0) {
      tempColor.lerp(packedDirt, pathT * 0.86);
      sandWeight *= 1 - pathT * 0.86;
    }

    const microTint =
      1.0 +
      0.035 * Math.sin(x * 0.31 + z * 0.27) +
      0.02 * Math.cos(x * 0.73 - z * 0.67);

    colors[i * 3] = THREE.MathUtils.clamp(tempColor.r * microTint, 0, 1);
    colors[i * 3 + 1] = THREE.MathUtils.clamp(tempColor.g * microTint, 0, 1);
    colors[i * 3 + 2] = THREE.MathUtils.clamp(tempColor.b * microTint, 0, 1);
    sandWeights[i] = THREE.MathUtils.clamp(sandWeight, 0, 1);
  }

  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aSandWeight', new THREE.Float32BufferAttribute(sandWeights, 1));

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: false,
    map: textures.terrainGrass.map,
    bumpMap: textures.terrainGrass.bumpMap,
    bumpScale: 0.14,
    roughnessMap: textures.terrainGrass.roughnessMap,
    roughness: 1.0,
    metalness: 0.02,
  });

  material.customProgramCacheKey = (): string => 'tengah-terrain-pbr-v1';
  material.onBeforeCompile = (shader): void => {
    shader.uniforms.uSandMap = { value: textures.terrainSand.map };
    shader.uniforms.uSandBumpMap = { value: textures.terrainSand.bumpMap };
    shader.uniforms.uSandRoughnessMap = { value: textures.terrainSand.roughnessMap };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute float aSandWeight;\nvarying float vSandWeight;',
      )
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSandWeight = aSandWeight;');

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <map_pars_fragment>',
        [
          '#include <map_pars_fragment>',
          'uniform sampler2D uSandMap;',
          'uniform sampler2D uSandBumpMap;',
          'uniform sampler2D uSandRoughnessMap;',
          'varying float vSandWeight;',
        ].join('\n'),
      )
      .replace(
        '#include <map_fragment>',
        [
          '#ifdef USE_MAP',
          '  vec4 grassDiffuse = texture2D( map, vMapUv );',
          '  vec4 sandDiffuse = texture2D( uSandMap, vMapUv );',
          '  diffuseColor *= mix( grassDiffuse, sandDiffuse, clamp( vSandWeight, 0.0, 1.0 ) );',
          '#endif',
        ].join('\n'),
      )
      .replace(
        '#include <roughnessmap_fragment>',
        [
          'float roughnessFactor = roughness;',
          '#ifdef USE_ROUGHNESSMAP',
          '  vec4 texelGrassRoughness = texture2D( roughnessMap, vRoughnessMapUv );',
          '  vec4 texelSandRoughness = texture2D( uSandRoughnessMap, vRoughnessMapUv );',
          '  roughnessFactor *= mix( texelGrassRoughness.g, texelSandRoughness.g, clamp( vSandWeight, 0.0, 1.0 ) );',
          '#endif',
        ].join('\n'),
      )
      .replace(
        '#include <bumpmap_pars_fragment>',
        [
          '#ifdef USE_BUMPMAP',
          '  uniform sampler2D bumpMap;',
          '  uniform float bumpScale;',
          '  vec2 dHdxy_fwd() {',
          '    vec2 dSTdx = dFdx( vBumpMapUv );',
          '    vec2 dSTdy = dFdy( vBumpMapUv );',
          '    float sandMix = clamp( vSandWeight, 0.0, 1.0 );',
          '    float Hll = bumpScale * mix( texture2D( bumpMap, vBumpMapUv ).x, texture2D( uSandBumpMap, vBumpMapUv ).x, sandMix );',
          '    float dBx = bumpScale * mix( texture2D( bumpMap, vBumpMapUv + dSTdx ).x, texture2D( uSandBumpMap, vBumpMapUv + dSTdx ).x, sandMix ) - Hll;',
          '    float dBy = bumpScale * mix( texture2D( bumpMap, vBumpMapUv + dSTdy ).x, texture2D( uSandBumpMap, vBumpMapUv + dSTdy ).x, sandMix ) - Hll;',
          '    return vec2( dBx, dBy );',
          '  }',
          '  vec3 perturbNormalArb( vec3 surf_pos, vec3 surf_norm, vec2 dHdxy, float faceDirection ) {',
          '    vec3 vSigmaX = normalize( dFdx( surf_pos.xyz ) );',
          '    vec3 vSigmaY = normalize( dFdy( surf_pos.xyz ) );',
          '    vec3 vN = surf_norm;',
          '    vec3 R1 = cross( vSigmaY, vN );',
          '    vec3 R2 = cross( vN, vSigmaX );',
          '    float fDet = dot( vSigmaX, R1 ) * faceDirection;',
          '    vec3 vGrad = sign( fDet ) * ( dHdxy.x * R1 + dHdxy.y * R2 );',
          '    return normalize( abs( fDet ) * surf_norm - vGrad );',
          '  }',
          '#endif',
        ].join('\n'),
      );
  };

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'CoastalIslandTerrain';
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  return { mesh, geometry, material };
}

export function createTerrainHeightTexture(size = 256): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const halfWorld = ISLAND_WORLD_SIZE * 0.5;

  for (let row = 0; row < size; row += 1) {
    const v = row / (size - 1);
    const z = -halfWorld + v * ISLAND_WORLD_SIZE;
    for (let col = 0; col < size; col += 1) {
      const u = col / (size - 1);
      const x = -halfWorld + u * ISLAND_WORLD_SIZE;
      const h = getTerrainHeight(x, z);
      const encoded = Math.round(THREE.MathUtils.clamp((h + 5.0) / 10.0, 0, 1) * 255);
      const idx = (row * size + col) * 4;
      data[idx] = encoded;
      data[idx + 1] = encoded;
      data[idx + 2] = encoded;
      data[idx + 3] = 255;
    }
  }

  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}
