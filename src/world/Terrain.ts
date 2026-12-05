import * as THREE from 'three';
import type { ProceduralTextureLibrary } from './ProceduralTextures';

export type ZoneName =
  | 'Harbor Pier'
  | 'Quiet Town Street'
  | 'Lighthouse Hill'
  | 'Coastal Beach';

export const ISLAND_WORLD_SIZE = 240;
export const WATER_LEVEL = 0;
export const MAX_WADING_DEPTH = -0.45;
export const TOWN_ELEVATION = 1.65;

export const PIER_BOUNDS = {
  minX: -2.3,
  maxX: 2.3,
  startZ: 40,
  endZ: 64,
  deckY: 1.48,
} as const;

export const STREET_BOUNDS = {
  roadHalfWidth: 3.5,
  sidewalkOuterX: 5.7,
  minZ: -24,
  maxZ: 40,
  roadY: 1.70,
  sidewalkY: 1.84,
} as const;

export const LIGHTHOUSE_POS = {
  x: -36,
  z: -34,
} as const;

export const PLAYER_SPAWN = {
  x: 0,
  z: 42.5,
  yaw: Math.PI,
} as const;

interface PathPoint {
  x: number;
  z: number;
}

const PATH_SEGMENTS = 18;
const DIRT_PATH_POINTS: PathPoint[] = (() => {
  const p0x = 0;
  const p0z = -24;
  const p1x = -13;
  const p1z = -22.5;
  const p2x = -24;
  const p2z = -29.5;
  const p3x = -33.2;
  const p3z = -33.0;

  const pts: PathPoint[] = [];
  for (let i = 0; i <= PATH_SEGMENTS; i += 1) {
    const t = i / PATH_SEGMENTS;
    const u = 1 - t;
    const x =
      u * u * u * p0x +
      3 * u * u * t * p1x +
      3 * u * t * t * p2x +
      t * t * t * p3x;
    const z =
      u * u * u * p0z +
      3 * u * u * t * p1z +
      3 * u * t * t * p2z +
      t * t * t * p3z;
    pts.push({ x, z });
  }
  return pts;
})();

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

export function getDirtPathFactor(x: number, z: number): number {
  if (x > 6 || x < -42 || z > -18 || z < -42) {
    return 0;
  }

  let minDistSq = Infinity;
  for (let i = 0; i < DIRT_PATH_POINTS.length - 1; i += 1) {
    const a = DIRT_PATH_POINTS[i];
    const b = DIRT_PATH_POINTS[i + 1];
    const dSq = distSqPointToSegment(x, z, a.x, a.z, b.x, b.z);
    if (dSq < minDistSq) {
      minDistSq = dSq;
    }
  }

  const dist = Math.sqrt(minDistSq);
  // Subtle organic edge wander so the packed dirt path looks naturally worn
  const edgeNoise = 0.24 * Math.sin(x * 0.65 + z * 0.55) + 0.14 * Math.cos(x * 1.15 - z * 0.9);
  const effectiveDist = Math.max(0, dist + edgeNoise);
  return 1 - smoothstep(1.35, 3.05, effectiveDist);
}

function getTownCorridorMask(x: number, z: number): number {
  const halfW = 14.5;
  const edgeW = 9.0;
  const maskX = 1 - smoothstep(halfW, halfW + edgeW, Math.abs(x));

  let maskZ = 1;
  if (z < -25.5) {
    maskZ = 1 - smoothstep(-25.5, -35.5, z);
  } else if (z > 39.5) {
    maskZ = 1 - smoothstep(39.5, 44.0, z);
  }
  return maskX * maskZ;
}

export function getTerrainHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const angle = Math.atan2(z, x);

  const coastMod =
    1.0 +
    0.09 * Math.sin(angle * 2.0 + 0.5) +
    0.06 * Math.cos(angle * 3.0 - 1.1) +
    0.03 * Math.sin(angle * 5.0 + 1.8);

  // Sheltered southern harbor cove centered around +Z (angle = PI / 2)
  const coveAngleDiff = Math.atan2(Math.sin(angle - Math.PI * 0.5), Math.cos(angle - Math.PI * 0.5));
  const coveIndent = Math.exp(-(coveAngleDiff * coveAngleDiff) / 0.14) * 28.0;

  // Northwest lighthouse headland bulge (angle ~ -2.38 rad)
  const headlandAngleDiff = Math.atan2(Math.sin(angle + 2.38), Math.cos(angle + 2.38));
  const headlandBulge = Math.exp(-(headlandAngleDiff * headlandAngleDiff) / 0.22) * 7.5;

  const effectiveRadius = Math.max(44, 84.0 * coastMod - coveIndent + headlandBulge);
  const normR = r / effectiveRadius;

  if (normR >= 1.24) {
    return -4.2;
  }

  // Broad coastal shelf + beach slope (crosses y = 0 around normR ~ 0.97)
  const shelfFactor = 1 - smoothstep(0.55, 0.99, normR);
  const beachRamp = (1 - smoothstep(0.84, 1.03, normR)) * 1.35;
  let height = shelfFactor * 1.45 + beachRamp;

  // Below waterline smooth seabed slope
  if (normR > 0.95) {
    const seaT = smoothstep(0.95, 1.24, normR);
    height -= seaT * 4.2;
  }

  // Subtle organic equatorial terrain undulation inland
  const inlandMask = Math.max(0, 1 - smoothstep(0.75, 0.96, normR));
  const rollingUndulation =
    (0.45 * Math.sin(x * 0.055 + 0.4) * Math.cos(z * 0.048 - 0.3) +
      0.24 * Math.sin(x * 0.11 - z * 0.09 + 1.2)) *
    inlandMask;
  height += rollingUndulation;

  // Lighthouse Headland Hill centered at LIGHTHOUSE_POS (-36, -34)
  const lhDist = Math.hypot(x - LIGHTHOUSE_POS.x, z - LIGHTHOUSE_POS.z);
  const lhHill = 11.45 * Math.exp(-(lhDist * lhDist) / (2 * 21.5 * 21.5));
  // Smooth summit plateau so the lighthouse sits flush on top
  const lhSummitPlateau = lhDist < 6.8 ? smoothstep(6.8, 2.2, lhDist) : 0;
  height += lhHill;
  if (lhSummitPlateau > 0) {
    const summitTarget = 13.35;
    height = THREE.MathUtils.lerp(height, summitTarget, lhSummitPlateau * 0.92);
  }

  // East wooded ridge
  const eastDist = Math.hypot(x - 42, z + 20);
  height += 6.1 * Math.exp(-(eastDist * eastDist) / (2 * 20.0 * 20.0));

  // West coastal bluff
  const westDist = Math.hypot(x + 48, z - 14);
  height += 4.3 * Math.exp(-(westDist * westDist) / (2 * 18.0 * 18.0));

  // Smoothly flatten the coastal town street corridor
  const townMask = getTownCorridorMask(x, z);
  if (townMask > 0) {
    height = THREE.MathUtils.lerp(height, TOWN_ELEVATION, townMask);
  }

  // Slightly smooth local bumps along the winding dirt path
  const pathFactor = getDirtPathFactor(x, z);
  if (pathFactor > 0) {
    const smoothedLocal = height - rollingUndulation * 0.55;
    height = THREE.MathUtils.lerp(height, smoothedLocal, pathFactor * 0.7);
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

  // Raised sidewalks along the quiet town street
  if (z >= STREET_BOUNDS.minZ + 2 && z <= STREET_BOUNDS.maxZ - 2) {
    const absX = Math.abs(x);
    if (absX >= STREET_BOUNDS.roadHalfWidth - 0.05 && absX <= STREET_BOUNDS.sidewalkOuterX + 0.05) {
      const innerBlend = smoothstep(
        STREET_BOUNDS.roadHalfWidth - 0.05,
        STREET_BOUNDS.roadHalfWidth + 0.16,
        absX,
      );
      const outerBlend =
        1 -
        smoothstep(
          STREET_BOUNDS.sidewalkOuterX - 0.16,
          STREET_BOUNDS.sidewalkOuterX + 0.05,
          absX,
        );
      const curbBlend = innerBlend * outerBlend;
      const sidewalkHeight = THREE.MathUtils.lerp(
        STREET_BOUNDS.roadY,
        STREET_BOUNDS.sidewalkY,
        curbBlend,
      );
      return Math.max(groundY, sidewalkHeight);
    }
  }

  // Paved asphalt road
  if (
    z >= STREET_BOUNDS.minZ &&
    z <= STREET_BOUNDS.maxZ &&
    Math.abs(x) <= STREET_BOUNDS.roadHalfWidth
  ) {
    return Math.max(groundY, STREET_BOUNDS.roadY);
  }

  return groundY;
}

export function getZoneName(x: number, z: number): ZoneName {
  if (Math.abs(x) <= 13 && z >= 38 && z <= 70) {
    return 'Harbor Pier';
  }
  if (Math.hypot(x - LIGHTHOUSE_POS.x, z - LIGHTHOUSE_POS.z) <= 34) {
    return 'Lighthouse Hill';
  }
  if (x >= -20 && x <= 20 && z >= -30 && z < 38) {
    return 'Quiet Town Street';
  }
  return 'Coastal Beach';
}

export interface IslandTerrainBuild {
  mesh: THREE.Mesh;
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
}

export function createIslandTerrainMesh(
  textures: ProceduralTextureLibrary,
): IslandTerrainBuild {
  const segments = 160;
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
  const lushHillGrass = new THREE.Color(0x4c6e3c);
  const cliffRock = new THREE.Color(0x82796e);
  const packedDirt = new THREE.Color(0xa3825c);
  const townVergeGrass = new THREE.Color(0x728a4c);
  const tempColor = new THREE.Color();

  for (let i = 0; i < posAttr.count; i += 1) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    const ny = normAttr.getY(i);

    let sandWeight = 1 - smoothstep(0.75, 1.45, y);

    if (y < -0.15) {
      const t = smoothstep(-2.4, -0.15, y);
      tempColor.copy(submergedSand).lerp(wetSand, t);
    } else if (y < 0.32) {
      const t = smoothstep(-0.15, 0.32, y);
      tempColor.copy(wetSand).lerp(dryBeachSand, t);
    } else if (y < 1.45) {
      const t = smoothstep(0.92, 1.45, y);
      tempColor.copy(dryBeachSand).lerp(coastalGrass, t);
    } else {
      const t = smoothstep(2.2, 8.8, y);
      tempColor.copy(coastalGrass).lerp(lushHillGrass, t);
    }

    // Subtle warmer verge beside the coastal town corridor
    const townVerge = getTownCorridorMask(x, z);
    if (townVerge > 0.05 && y > 1.2) {
      tempColor.lerp(townVergeGrass, townVerge * 0.45);
    }

    // Steep rocky slopes
    if (ny < 0.87 && y > 0.8) {
      const rockT = smoothstep(0.87, 0.65, ny);
      tempColor.lerp(cliffRock, rockT * 0.88);
      sandWeight *= 1 - rockT * 0.88;
    }

    // Winding packed dirt trail to Lighthouse Hill
    const pathT = getDirtPathFactor(x, z);
    if (pathT > 0) {
      tempColor.lerp(packedDirt, pathT * 0.86);
      sandWeight *= 1 - pathT * 0.86;
    }

    // Gentle deterministic organic variation
    const microTint =
      1.0 +
      0.035 * Math.sin(x * 0.37 + z * 0.29) +
      0.02 * Math.cos(x * 0.81 - z * 0.73);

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

export function createTerrainHeightTexture(size = 128): THREE.DataTexture {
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
