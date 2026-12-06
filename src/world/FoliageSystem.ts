import * as THREE from 'three';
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
  getWalkableHeight,
  isInStreamChannel,
  isOnRingRoad,
  sampleStreamChannel,
} from './Terrain';
import { TOWN_EXCLUSION_BOXES } from './TownProps';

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
  const blades = 7;
  const positions: number[] = [];
  const normals: number[] = [];

  for (let b = 0; b < blades; b += 1) {
    const angle = (b / blades) * Math.PI * 2 + (b % 2) * 0.22;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const perpX = -sin;
    const perpZ = cos;

    const baseHalfW = 0.052;
    const midHalfW = 0.032;
    const height = 0.18 + (b % 3) * 0.065;
    const midH = height * 0.56;
    const leanMid = 0.075 + (b % 2) * 0.035;
    const leanTip = 0.175 + (b % 3) * 0.045;

    const bx = cos * 0.035;
    const bz = sin * 0.035;
    const mx = cos * (0.035 + leanMid);
    const mz = sin * (0.035 + leanMid);
    const tx = cos * (0.035 + leanTip);
    const tz = sin * (0.035 + leanTip);

    const b0x = bx - perpX * baseHalfW;
    const b0z = bz - perpZ * baseHalfW;
    const b1x = bx + perpX * baseHalfW;
    const b1z = bz + perpZ * baseHalfW;

    const m0x = mx - perpX * midHalfW;
    const m0z = mz - perpZ * midHalfW;
    const m1x = mx + perpX * midHalfW;
    const m1z = mz + perpZ * midHalfW;

    positions.push(
      b0x, 0, b0z,
      b1x, 0, b1z,
      m1x, midH, m1z,

      b0x, 0, b0z,
      m1x, midH, m1z,
      m0x, midH, m0z,
    );

    positions.push(
      m0x, midH, m0z,
      m1x, midH, m1z,
      tx, height, tz,
    );

    const rawNx = cos * 0.25;
    const rawNy = 0.96;
    const rawNz = sin * 0.25;
    const nLen = Math.hypot(rawNx, rawNy, rawNz) || 1;
    const nx = rawNx / nLen;
    const ny = rawNy / nLen;
    const nz = rawNz / nLen;
    for (let v = 0; v < 9; v += 1) {
      normals.push(nx, ny, nz);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return geometry;
}

function createTropicalFernGeometry(): THREE.BufferGeometry {
  const fronds = 7;
  const positions: number[] = [];
  const normals: number[] = [];

  for (let f = 0; f < fronds; f += 1) {
    const angle = (f / fronds) * Math.PI * 2 + (f % 2) * 0.16;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const perpX = -sin;
    const perpZ = cos;

    const lenScale = 0.84 + (f % 3) * 0.16;
    const r0 = 0.04;
    const r1 = 0.3 * lenScale;
    const r2 = 0.56 * lenScale;

    const h0 = 0.03;
    const h1 = (0.28 + (f % 2) * 0.06) * lenScale;
    const h2 = (0.14 + (f % 2) * 0.05) * lenScale;

    const w0 = 0.038;
    const w1 = 0.115 * lenScale;

    const c0x = cos * r0;
    const c0z = sin * r0;
    const c1x = cos * r1;
    const c1z = sin * r1;
    const tipX = cos * r2;
    const tipZ = sin * r2;

    const p0Lx = c0x - perpX * w0;
    const p0Lz = c0z - perpZ * w0;
    const p0Rx = c0x + perpX * w0;
    const p0Rz = c0z + perpZ * w0;

    const p1Lx = c1x - perpX * w1;
    const p1Lz = c1z - perpZ * w1;
    const p1Rx = c1x + perpX * w1;
    const p1Rz = c1z + perpZ * w1;

    positions.push(
      p0Lx, h0, p0Lz,
      p0Rx, h0, p0Rz,
      p1Rx, h1, p1Rz,

      p0Lx, h0, p0Lz,
      p1Rx, h1, p1Rz,
      p1Lx, h1, p1Lz,
    );

    positions.push(
      p1Lx, h1, p1Lz,
      p1Rx, h1, p1Rz,
      tipX, h2, tipZ,
    );

    const rawNx = cos * 0.2;
    const rawNy = 0.98;
    const rawNz = sin * 0.2;
    const nLen = Math.hypot(rawNx, rawNy, rawNz) || 1;
    const nx = rawNx / nLen;
    const ny = rawNy / nLen;
    const nz = rawNz / nLen;
    for (let v = 0; v < 9; v += 1) {
      normals.push(nx, ny, nz);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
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

  private readonly windTimeUniform = { value: 0 };
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly instancedMeshes: THREE.InstancedMesh[] = [];

  constructor() {
    this.group.name = 'OvergrownTropicalFoliage';

    const grassGeo = this.trackGeo(createGrassTuftGeometry());
    const fernGeo = this.trackGeo(createTropicalFernGeometry());

    const grassMat = this.trackMat(this.createWindSwayMaterial(0.88));
    const fernMat = this.trackMat(this.createWindSwayMaterial(0.84));

    const grassInstances: FoliageInstance[] = [];
    const fernInstances: FoliageInstance[] = [];

    const grassPalette = [0x78964a, 0x6b8c42, 0x889e52, 0x63823d, 0x94a358];
    const fernPalette = [0x4c7a38, 0x58883f, 0x416e32, 0x628f44];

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

      if (isInsideTownExclusion(x, z, 0.25) || isOnRingRoad(x, z, 0.5)) {
        continue;
      }
      if (Math.abs(x) >= 6.0 && Math.abs(x) <= 9.0 && z >= 26.2 && z <= 40.5) {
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

      if (x >= BRIDGE_BOUNDS.minX - 2 && x <= BRIDGE_BOUNDS.maxX + 2 && Math.abs(z - BRIDGE_BOUNDS.centerZ) < 5.8) {
        continue;
      }
      if (
        x >= SE_CAUSEWAY_BOUNDS.minX - 3 &&
        x <= SE_CAUSEWAY_BOUNDS.maxX + 3 &&
        Math.abs(z - SE_CAUSEWAY_BOUNDS.centerZ) < 6.2
      ) {
        continue;
      }
      if (isOnRingRoad(x, z, 1.1) || getDirtPathFactor(x, z) > 0.45) {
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
      if (isOnRingRoad(x, z, 1.1)) {
        continue;
      }
      if (Math.abs(x) >= 6.0 && Math.abs(x) <= 9.0 && z >= 26.2 && z <= 40.5) {
        continue;
      }
      if (isInStreamChannel(x, z, 4.4)) {
        continue;
      }
      if (
        x >= BRIDGE_BOUNDS.minX - 2.5 &&
        x <= BRIDGE_BOUNDS.maxX + 2.5 &&
        Math.abs(z - BRIDGE_BOUNDS.centerZ) < 5.8
      ) {
        continue;
      }
      if (
        x >= SE_CAUSEWAY_BOUNDS.minX - 3 &&
        x <= SE_CAUSEWAY_BOUNDS.maxX + 3 &&
        Math.abs(z - SE_CAUSEWAY_BOUNDS.centerZ) < 6.2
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

  public update(elapsedSeconds: number): void {
    this.windTimeUniform.value = elapsedSeconds;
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

  private createWindSwayMaterial(roughness: number): THREE.MeshStandardMaterial {
    const material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });

    material.customProgramCacheKey = (): string => 'tengah-foliage-wind-v1';
    material.onBeforeCompile = (shader): void => {
      shader.uniforms.uWindTime = this.windTimeUniform;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uWindTime;')
        .replace(
          '#include <begin_vertex>',
          [
            '#include <begin_vertex>',
            '#ifdef USE_INSTANCING',
            '  float windHeight = pow( clamp( position.y * 2.0, 0.0, 1.0 ), 1.6 );',
            '  float worldSeed = instanceMatrix[3].x * 0.42 + instanceMatrix[3].z * 0.34;',
            '  float gust = sin( uWindTime * 1.85 + worldSeed ) * 0.7 + cos( uWindTime * 2.9 - worldSeed * 1.3 ) * 0.3;',
            '  transformed.x += gust * 0.085 * windHeight;',
            '  transformed.z += sin( uWindTime * 1.55 + worldSeed * 0.8 ) * 0.065 * windHeight;',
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
        mesh.boundingSphere.radius += 0.35;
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
