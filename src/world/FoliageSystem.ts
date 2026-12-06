import * as THREE from 'three';
import {
  BRIDGE_BOUNDS,
  LIGHTHOUSE_POS,
  RADIO_TOWER_POS,
  SHIPWRECK_POS,
  SIGNAL_BUNKER_POS,
  STREAM_SAMPLES,
  STREET_BOUNDS,
  getDirtPathFactor,
  getTerrainHeight,
  getWalkableHeight,
  isInStreamChannel,
  sampleStreamChannel,
} from './Terrain';
import { TOWN_EXCLUSION_BOXES } from './TownProps';
import type { FloraWindUniforms } from './WeatherSystem';

interface FoliageInstance {
  x: number;
  y: number;
  z: number;
  scale: number;
  rotY: number;
  tiltX: number;
  tiltZ: number;
  colorHex: number;
}

function createGrassTuftGeometry(): THREE.BufferGeometry {
  const blades = 9;
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];

  const cRoot = new THREE.Color(0x243d1d);
  const cMid = new THREE.Color(0x46682e);
  const cTip = new THREE.Color(0x657f3a);

  const pushTri = (
    ax: number, ay: number, az: number, ca: THREE.Color,
    bx: number, by: number, bz: number, cb: THREE.Color,
    cx: number, cy: number, cz: number, cc: THREE.Color,
    nx: number, ny: number, nz: number,
  ): void => {
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    colors.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cc.r, cc.g, cc.b);
    normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  };

  for (let b = 0; b < blades; b += 1) {
    const angle = (b / blades) * Math.PI * 2 + (b % 3) * 0.19;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const perpX = -sin;
    const perpZ = cos;

    const baseHalfW = 0.044;
    const midHalfW = 0.025;
    const height = 0.19 + (b % 4) * 0.045;
    const midH = height * 0.58;
    const r0 = 0.028 + (b % 2) * 0.014;
    const leanMid = 0.07 + (b % 3) * 0.028;
    const leanTip = 0.165 + (b % 3) * 0.045;

    const bx = cos * r0;
    const bz = sin * r0;
    const mx = cos * (r0 + leanMid);
    const mz = sin * (r0 + leanMid);
    const tx = cos * (r0 + leanTip);
    const tz = sin * (r0 + leanTip);

    const b0x = bx - perpX * baseHalfW;
    const b0z = bz - perpZ * baseHalfW;
    const b1x = bx + perpX * baseHalfW;
    const b1z = bz + perpZ * baseHalfW;

    const m0x = mx - perpX * midHalfW;
    const m0z = mz - perpZ * midHalfW;
    const m1x = mx + perpX * midHalfW;
    const m1z = mz + perpZ * midHalfW;

    const rawNx = cos * 0.28;
    const rawNy = 0.96;
    const rawNz = sin * 0.28;
    const nLen = Math.hypot(rawNx, rawNy, rawNz) || 1;
    const nx = rawNx / nLen;
    const ny = rawNy / nLen;
    const nz = rawNz / nLen;

    pushTri(b0x, 0, b0z, cRoot, b1x, 0, b1z, cRoot, m1x, midH, m1z, cMid, nx, ny, nz);
    pushTri(b0x, 0, b0z, cRoot, m1x, midH, m1z, cMid, m0x, midH, m0z, cMid, nx, ny, nz);
    pushTri(m0x, midH, m0z, cMid, m1x, midH, m1z, cMid, tx, height, tz, cTip, nx, ny, nz);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geometry;
}

function createTropicalFernGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];

  const cRoot = new THREE.Color(0x1b361b);
  const cMid = new THREE.Color(0x325b27);
  const cTip = new THREE.Color(0x4b7432);
  const colA = new THREE.Color();
  const colB = new THREE.Color();

  const pushTri = (
    ax: number, ay: number, az: number, ca: THREE.Color,
    bx: number, by: number, bz: number, cb: THREE.Color,
    cx: number, cy: number, cz: number, cc: THREE.Color,
  ): void => {
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    colors.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cc.r, cc.g, cc.b);
  };

  // 2-tier rosette: 6 outer long arching fronds + 3 inner upright fronds (no sharp flat triangles!)
  const fronds = 9;
  for (let f = 0; f < fronds; f += 1) {
    const isInner = f >= 6;
    const tierIdx = isInner ? f - 6 : f;
    const tierTotal = isInner ? 3 : 6;
    const angle = (tierIdx / tierTotal) * Math.PI * 2 + (isInner ? 0.52 : (f % 2) * 0.14);

    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const perpX = -sin;
    const perpZ = cos;

    const length = isInner ? 0.39 + (tierIdx % 2) * 0.06 : 0.6 + (f % 3) * 0.08;
    const archH = isInner ? 0.32 + (tierIdx % 2) * 0.04 : 0.25 + (f % 2) * 0.05;
    const droop = isInner ? 0.07 : 0.22 + (f % 2) * 0.05;
    const maxWidth = isInner ? 0.088 : 0.125;

    const steps = 4;
    const evalFrond = (t: number): [number, number, number, number] => {
      const r = 0.025 + t * length;
      const y = Math.sin(t * Math.PI * 0.72) * archH - Math.pow(t, 2.05) * droop;
      // Scalloped pinnate silhouette taper along frond length
      const scalloping = 0.88 + 0.12 * Math.sin(t * Math.PI * 5.0);
      const w = (Math.sin(Math.pow(t, 0.62) * Math.PI) * maxWidth + (1 - t) * 0.022) * scalloping;
      return [cos * r, Math.max(0, y), sin * r, w];
    };

    for (let s = 0; s < steps; s += 1) {
      const t0 = s / steps;
      const t1 = (s + 1) / steps;
      const [x0, y0, z0, w0] = evalFrond(t0);
      const [x1, y1, z1, w1] = evalFrond(t1);
      const drop0 = w0 * 0.26;
      const drop1 = w1 * 0.26;

      if (t0 < 0.5) {
        colA.copy(cRoot).lerp(cMid, t0 * 2);
      } else {
        colA.copy(cMid).lerp(cTip, (t0 - 0.5) * 2);
      }
      if (t1 < 0.5) {
        colB.copy(cRoot).lerp(cMid, t1 * 2);
      } else {
        colB.copy(cMid).lerp(cTip, (t1 - 0.5) * 2);
      }

      const l0x = x0 - perpX * w0;
      const l0z = z0 - perpZ * w0;
      const r0x = x0 + perpX * w0;
      const r0z = z0 + perpZ * w0;
      const l1x = x1 - perpX * w1;
      const l1z = z1 - perpZ * w1;
      const r1x = x1 + perpX * w1;
      const r1z = z1 + perpZ * w1;

      pushTri(x0, y0, z0, colA, l0x, y0 - drop0, l0z, colA, l1x, y1 - drop1, l1z, colB);
      pushTri(x0, y0, z0, colA, l1x, y1 - drop1, l1z, colB, x1, y1, z1, colB);
      pushTri(x0, y0, z0, colA, r1x, y1 - drop1, r1z, colB, r0x, y0 - drop0, r0z, colA);
      pushTri(x0, y0, z0, colA, x1, y1, z1, colB, r1x, y1 - drop1, r1z, colB);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function isInsideTownExclusion(x: number, z: number, margin = 0.35): boolean {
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

function isOnPavedTownCore(x: number, z: number): boolean {
  if (Math.abs(x) <= 6.3 && z >= STREET_BOUNDS.nsMinZ && z <= 114) {
    return true;
  }
  if (Math.abs(z) <= 6.3 && x >= STREET_BOUNDS.ewMinX && x <= STREET_BOUNDS.ewMaxX) {
    return true;
  }
  return false;
}

export class FoliageSystem {
  public readonly group = new THREE.Group();

  private readonly windUniforms: FloraWindUniforms;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly instancedMeshes: THREE.InstancedMesh[] = [];

  constructor(windUniforms: FloraWindUniforms) {
    this.group.name = 'OvergrownTropicalFoliage';
    this.windUniforms = windUniforms;

    const grassGeo = this.trackGeo(createGrassTuftGeometry());
    const fernGeo = this.trackGeo(createTropicalFernGeometry());

    const grassMat = this.trackMat(
      this.createWindSwayMaterial('tengah-foliage-grass-v2', 0.92, 0.36, 0.085, 0.032),
    );
    const fernMat = this.trackMat(
      this.createWindSwayMaterial('tengah-foliage-fern-v2', 0.9, 0.42, 0.095, 0.042),
    );

    const grassInstances: FoliageInstance[] = [];
    const fernInstances: FoliageInstance[] = [];

    const grassPalette = [0xdfe5d2, 0xd4dec6, 0xe8ebd8, 0xcbd6be, 0xe2e4cc];
    const fernPalette = [0xdfe8d6, 0xd4e2cb, 0xe6ecd8, 0xcadbc2];

    const rand = (seed: number): number => {
      const v = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
      return v - Math.floor(v);
    };
    let seed = 1;

    // 1. Overgrown grass tufts creeping along N-S and E-W avenue shoulders & sidewalk verges (~540)
    for (let i = 0; i < 540; i += 1) {
      const isNs = i < 310;
      const side = i % 2 === 0 ? -1 : 1;
      const lanePick = rand(seed++);
      const edgeOffset =
        lanePick > 0.38
          ? STREET_BOUNDS.roadHalfWidth - 0.34 + rand(seed++) * 0.6
          : STREET_BOUNDS.sidewalkOuterX - 0.16 + rand(seed++) * 1.3;

      let x: number;
      let z: number;
      if (isNs) {
        x = side * edgeOffset;
        z =
          STREET_BOUNDS.nsMinZ +
          1.2 +
          rand(seed++) * (STREET_BOUNDS.nsMaxZ - STREET_BOUNDS.nsMinZ - 2.4);
        if (Math.abs(z) < 6.8) continue;
      } else {
        z = side * edgeOffset;
        x =
          STREET_BOUNDS.ewMinX +
          1.2 +
          rand(seed++) * (STREET_BOUNDS.ewMaxX - STREET_BOUNDS.ewMinX - 2.4);
        if (Math.abs(x) < 6.8) continue;
      }

      if (isInsideTownExclusion(x, z, 0.25)) {
        continue;
      }

      const y = getWalkableHeight(x, z) - 0.025;
      grassInstances.push({
        x,
        y,
        z,
        scale: 0.72 + rand(seed++) * 0.76,
        rotY: rand(seed++) * Math.PI * 2,
        tiltX: (rand(seed++) - 0.5) * 0.14,
        tiltZ: (rand(seed++) - 0.5) * 0.14,
        colorHex: grassPalette[i % grassPalette.length],
      });
    }

    // 2. Lush ferns & grass hugging exterior town building edges (strictly outside interiors!)
    for (let bIdx = 0; bIdx < TOWN_EXCLUSION_BOXES.length; bIdx += 1) {
      const box = TOWN_EXCLUSION_BOXES[bIdx];
      const bw = box.maxX - box.minX;
      const bd = box.maxZ - box.minZ;
      for (let k = 0; k < 28; k += 1) {
        const edge = k % 4;
        let x: number;
        let z: number;
        const along = rand(seed++);
        const out = 0.25 + rand(seed++) * 0.95;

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

        if (isInsideTownExclusion(x, z, 0.15) || isOnPavedTownCore(x, z)) {
          continue;
        }
        const y = getWalkableHeight(x, z) - 0.02;
        if (y < 1.0) continue;

        if (k % 2 === 0) {
          fernInstances.push({
            x,
            y,
            z,
            scale: 0.8 + rand(seed++) * 0.65,
            rotY: rand(seed++) * Math.PI * 2,
            tiltX: (rand(seed++) - 0.5) * 0.12,
            tiltZ: (rand(seed++) - 0.5) * 0.12,
            colorHex: fernPalette[k % fernPalette.length],
          });
        } else {
          grassInstances.push({
            x,
            y,
            z,
            scale: 0.78 + rand(seed++) * 0.72,
            rotY: rand(seed++) * Math.PI * 2,
            tiltX: (rand(seed++) - 0.5) * 0.14,
            tiltZ: (rand(seed++) - 0.5) * 0.14,
            colorHex: grassPalette[k % grassPalette.length],
          });
        }
      }
    }

    // 3. Dense Rainforest Valley Stream Bank Ferns & Grass (~520 ferns, ~260 grass tufts)
    for (let i = 0; i < 950 && fernInstances.length < 760; i += 1) {
      const sIdx = Math.min(
        STREAM_SAMPLES.length - 1,
        Math.floor(rand(seed++) * STREAM_SAMPLES.length),
      );
      const sample = STREAM_SAMPLES[sIdx];
      const side = i % 2 === 0 ? -1 : 1;
      const bankDist = 4.4 + rand(seed++) * 10.5;
      const x = sample.x + sample.nx * side * bankDist + (rand(seed++) - 0.5) * 2.4;
      const z = sample.z + sample.nz * side * bankDist + (rand(seed++) - 0.5) * 2.4;

      if (x >= BRIDGE_BOUNDS.minX - 2 && x <= BRIDGE_BOUNDS.maxX + 2 && Math.abs(z - BRIDGE_BOUNDS.centerZ) < 4.5) {
        continue;
      }
      if (getDirtPathFactor(x, z) > 0.45) {
        continue;
      }
      const streamInfo = sampleStreamChannel(x, z);
      if (streamInfo !== null && streamInfo.dist < 4.3) {
        continue;
      }

      const y = getTerrainHeight(x, z) - 0.025;
      if (y < 0.75) continue;

      if (i % 3 !== 0) {
        fernInstances.push({
          x,
          y,
          z,
          scale: 0.95 + rand(seed++) * 0.92,
          rotY: rand(seed++) * Math.PI * 2,
          tiltX: (rand(seed++) - 0.5) * 0.16,
          tiltZ: (rand(seed++) - 0.5) * 0.16,
          colorHex: fernPalette[i % fernPalette.length],
        });
      } else {
        grassInstances.push({
          x,
          y,
          z,
          scale: 0.85 + rand(seed++) * 0.85,
          rotY: rand(seed++) * Math.PI * 2,
          tiltX: (rand(seed++) - 0.5) * 0.18,
          tiltZ: (rand(seed++) - 0.5) * 0.18,
          colorHex: grassPalette[i % grassPalette.length],
        });
      }
    }

    // 4. Open-World Island Scatter across hills, trail borders, Watchtower foothills & headlands
    for (
      let attempt = 0;
      attempt < 2400 && (grassInstances.length < 1800 || fernInstances.length < 1200);
      attempt += 1
    ) {
      const angle = rand(seed++) * Math.PI * 2;
      const dist = 26 + Math.sqrt(rand(seed++)) * 182;
      const x = Math.cos(angle) * dist;
      const z = Math.sin(angle) * dist;

      if (isOnPavedTownCore(x, z) || isInsideTownExclusion(x, z, 0.4)) {
        continue;
      }
      if (isInStreamChannel(x, z, 4.4)) {
        continue;
      }
      if (
        x >= BRIDGE_BOUNDS.minX - 2.5 &&
        x <= BRIDGE_BOUNDS.maxX + 2.5 &&
        Math.abs(z - BRIDGE_BOUNDS.centerZ) < 4.5
      ) {
        continue;
      }
      if (Math.hypot(x - LIGHTHOUSE_POS.x, z - LIGHTHOUSE_POS.z) < 5.5) {
        continue;
      }
      if (Math.hypot(x - RADIO_TOWER_POS.x, z - RADIO_TOWER_POS.z) < 13.0) {
        continue;
      }
      if (
        Math.abs(x - SIGNAL_BUNKER_POS.x) < 10.5 &&
        z >= SIGNAL_BUNKER_POS.z - 10.5 &&
        z <= SIGNAL_BUNKER_POS.z + 11.5
      ) {
        continue;
      }
      if (Math.hypot(x - SHIPWRECK_POS.x, z - SHIPWRECK_POS.z) < 11.5) {
        continue;
      }
      if (getDirtPathFactor(x, z) > 0.45) {
        continue;
      }

      const y = getTerrainHeight(x, z) - 0.025;
      if (y < 1.2) {
        continue;
      }

      const inRainforest = x > 68;
      const spawnFern =
        (inRainforest ? attempt % 3 !== 0 : attempt % 2 === 1) && fernInstances.length < 1200;

      if (spawnFern) {
        fernInstances.push({
          x,
          y,
          z,
          scale: (inRainforest ? 0.95 : 0.85) + rand(seed++) * 0.85,
          rotY: rand(seed++) * Math.PI * 2,
          tiltX: (rand(seed++) - 0.5) * 0.16,
          tiltZ: (rand(seed++) - 0.5) * 0.16,
          colorHex: fernPalette[attempt % fernPalette.length],
        });
      } else if (grassInstances.length < 1800) {
        grassInstances.push({
          x,
          y,
          z,
          scale: 0.78 + rand(seed++) * 0.86,
          rotY: rand(seed++) * Math.PI * 2,
          tiltX: (rand(seed++) - 0.5) * 0.18,
          tiltZ: (rand(seed++) - 0.5) * 0.18,
          colorHex: grassPalette[attempt % grassPalette.length],
        });
      }
    }

    this.buildInstancedBatch('InstancedGrassTufts', grassGeo, grassMat, grassInstances);
    this.buildInstancedBatch('InstancedTropicalFerns', fernGeo, fernMat, fernInstances);
  }

  public update(): void {
    // Shared uTime & uWindStrength uniforms are updated centrally in IslandWorld.update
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

  private createWindSwayMaterial(
    cacheKey: string,
    roughness: number,
    windMaxHeight: number,
    windAmplitude: number,
    flutterAmplitude: number,
  ): THREE.MeshStandardMaterial {
    const material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness,
      metalness: 0.0,
      envMapIntensity: 0.18,
      vertexColors: true,
      side: THREE.DoubleSide,
    });

    const maxHStr = windMaxHeight.toFixed(2);
    const ampStr = windAmplitude.toFixed(3);
    const flutStr = flutterAmplitude.toFixed(3);

    material.customProgramCacheKey = (): string => cacheKey;
    material.onBeforeCompile = (shader): void => {
      shader.uniforms.uTime = this.windUniforms.uTime;
      shader.uniforms.uWindStrength = this.windUniforms.uWindStrength;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          [
            '#include <common>',
            'uniform float uTime;',
            'uniform float uWindStrength;',
          ].join('\n'),
        )
        .replace(
          '#include <begin_vertex>',
          [
            '#include <begin_vertex>',
            '#ifdef USE_INSTANCING',
            `  float windH = clamp( max( position.y, 0.0 ) / ${maxHStr}, 0.0, 1.0 );`,
            '  float swayMask = pow( windH, 1.55 );',
            '  vec3 windWorldPos = ( modelMatrix * instanceMatrix * vec4( position, 1.0 ) ).xyz;',
            '  vec2 windDir = vec2( -0.866, -0.50 );',
            '  vec2 windPerp = vec2( 0.50, -0.866 );',
            '  float windWave = sin( uTime * 1.55 + windWorldPos.x * 0.14 + windWorldPos.z * 0.11 );',
            '  float windCross = cos( uTime * 1.15 + windWorldPos.x * 0.11 - windWorldPos.z * 0.14 );',
            '  float leafFlutter = sin( uTime * 3.9 + windWorldPos.x * 0.85 - windWorldPos.z * 0.72 + position.x * 4.0 );',
            '  float steadyLean = 0.28 * uWindStrength * uWindStrength;',
            `  vec2 dispXZ = ( windDir * ( steadyLean + windWave * uWindStrength ) + windPerp * ( windCross * 0.38 * uWindStrength ) ) * ( ${ampStr} * swayMask )`,
            `    + ( windDir * leafFlutter * 0.65 + windPerp * leafFlutter * 0.5 ) * ( ${flutStr} * uWindStrength * swayMask );`,
            '  float dispY = -length( dispXZ ) * 0.22 * swayMask;',
            '  vec3 worldSway = vec3( dispXZ.x, dispY, dispXZ.y );',
            '  vec3 instCol0 = instanceMatrix[0].xyz;',
            '  vec3 instCol1 = instanceMatrix[1].xyz;',
            '  vec3 instCol2 = instanceMatrix[2].xyz;',
            '  transformed.x += dot( worldSway, instCol0 ) / max( dot( instCol0, instCol0 ), 0.0001 );',
            '  transformed.y += dot( worldSway, instCol1 ) / max( dot( instCol1, instCol1 ), 0.0001 );',
            '  transformed.z += dot( worldSway, instCol2 ) / max( dot( instCol2, instCol2 ), 0.0001 );',
            '#endif',
          ].join('\n'),
        );
    };

    return material;
  }

  private buildInstancedBatch(
    baseName: string,
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    items: readonly FoliageInstance[],
  ): void {
    if (items.length === 0) {
      return;
    }

    const buckets: Record<'NW' | 'NE' | 'SW' | 'SE', FoliageInstance[]> = {
      NW: [],
      NE: [],
      SW: [],
      SE: [],
    };
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const quad =
        item.z < 0
          ? item.x < 0
            ? 'NW'
            : 'NE'
          : item.x < 0
            ? 'SW'
            : 'SE';
      buckets[quad].push(item);
    }

    const dummy = new THREE.Object3D();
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
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.frustumCulled = true;

      for (let i = 0; i < qItems.length; i += 1) {
        const item = qItems[i];
        dummy.position.set(item.x, item.y, item.z);
        dummy.rotation.set(item.tiltX, item.rotY, item.tiltZ);
        dummy.scale.setScalar(item.scale);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);

        color.setHex(item.colorHex);
        mesh.setColorAt(i, color);
      }

      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) {
        mesh.instanceColor.needsUpdate = true;
      }
      mesh.computeBoundingBox();
      mesh.computeBoundingSphere();
      if (mesh.boundingSphere) {
        mesh.boundingSphere.radius += 0.55;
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
