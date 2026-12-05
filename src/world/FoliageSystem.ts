import * as THREE from 'three';
import {
  LIGHTHOUSE_POS,
  STREET_BOUNDS,
  getDirtPathFactor,
  getTerrainHeight,
  getWalkableHeight,
} from './Terrain';
import { SHOPHOUSE_FOOTPRINTS } from './TownProps';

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

    // Lower quad (2 tris)
    positions.push(
      b0x, 0, b0z,
      b1x, 0, b1z,
      m1x, midH, m1z,

      b0x, 0, b0z,
      m1x, midH, m1z,
      m0x, midH, m0z,
    );

    // Upper tapered blade tip (1 tri)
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
    const r1 = 0.30 * lenScale;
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

    // Inner rising frond segment
    positions.push(
      p0Lx, h0, p0Lz,
      p0Rx, h0, p0Rz,
      p1Rx, h1, p1Rz,

      p0Lx, h0, p0Lz,
      p1Rx, h1, p1Rz,
      p1Lx, h1, p1Lz,
    );

    // Outer arching tapered frond tip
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

function isInsideShophouse(x: number, z: number, margin = 0.15): boolean {
  for (let i = 0; i < SHOPHOUSE_FOOTPRINTS.length; i += 1) {
    const f = SHOPHOUSE_FOOTPRINTS[i];
    if (
      Math.abs(x - f.cx) <= f.widthX * 0.5 + margin &&
      Math.abs(z - f.cz) <= f.depthZ * 0.5 + margin
    ) {
      return true;
    }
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

    // 1. Overgrown grass tufts creeping along road shoulders & sidewalk expansion edges (~320)
    for (let i = 0; i < 320; i += 1) {
      const side = i % 2 === 0 ? -1 : 1;
      const z = STREET_BOUNDS.minZ + 0.8 + rand(seed++) * (STREET_BOUNDS.maxZ - STREET_BOUNDS.minZ - 1.6);
      const lanePick = rand(seed++);
      const xAbs =
        lanePick > 0.38
          ? STREET_BOUNDS.roadHalfWidth - 0.35 + rand(seed++) * 0.65 // creeping over asphalt curb!
          : STREET_BOUNDS.sidewalkOuterX - 0.2 + rand(seed++) * 1.15; // sidewalk outer verge
      const x = side * xAbs;
      if (isInsideShophouse(x, z, 0.2)) {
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

    // 2. Lush ferns & grass hugging shophouse foundations & bus shelter (~110 tufts, ~90 ferns)
    for (let h = 0; h < SHOPHOUSE_FOOTPRINTS.length; h += 1) {
      const house = SHOPHOUSE_FOOTPRINTS[h];
      const halfW = house.widthX * 0.5;
      const halfD = house.depthZ * 0.5;

      for (let k = 0; k < 38; k += 1) {
        const edge = k % 4;
        let x = house.cx;
        let z = house.cz;
        const along = (rand(seed++) - 0.5) * 1.9;
        const out = 0.26 + rand(seed++) * 0.95;

        if (edge === 0) {
          x += (house.cx > 0 ? -1 : 1) * (halfW + out);
          z += along * halfD;
        } else if (edge === 1) {
          x += (house.cx > 0 ? 1 : -1) * (halfW + out);
          z += along * halfD;
        } else if (edge === 2) {
          x += along * halfW;
          z += halfD + out;
        } else {
          x += along * halfW;
          z -= halfD + out;
        }

        if (isInsideShophouse(x, z, 0.12)) {
          continue;
        }
        const y = getWalkableHeight(x, z) - 0.02;
        if (y < 0.8) {
          continue;
        }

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

    // 3. Dirt trail borders, Lighthouse Hill slopes & coastal grassy ridges (~200 tufts, ~190 ferns)
    for (let attempt = 0; attempt < 680 && (grassInstances.length < 600 || fernInstances.length < 280); attempt += 1) {
      const nearPath = attempt < 180;
      let x: number;
      let z: number;

      if (nearPath) {
        const t = rand(seed++);
        x = -34 * t + (rand(seed++) - 0.5) * 11;
        z = -22 - t * 14 + (rand(seed++) - 0.5) * 11;
      } else {
        const angle = rand(seed++) * Math.PI * 2;
        const dist = 14 + rand(seed++) * 58;
        x = Math.cos(angle) * dist;
        z = Math.sin(angle) * dist;
      }

      // Avoid road surface, pier, lighthouse stone apron, and shophouse interiors
      if (Math.abs(x) < 5.9 && z > STREET_BOUNDS.minZ - 0.5 && z < 65) {
        continue;
      }
      if (Math.hypot(x - LIGHTHOUSE_POS.x, z - LIGHTHOUSE_POS.z) < 4.4) {
        continue;
      }
      if (isInsideShophouse(x, z, 0.3)) {
        continue;
      }
      // Keep the center of the dirt trail clear
      if (getDirtPathFactor(x, z) > 0.55) {
        continue;
      }

      const y = getTerrainHeight(x, z) - 0.025;
      if (y < 1.15) {
        continue;
      }

      const spawnFern = attempt % 2 === 1 && fernInstances.length < 280;
      if (spawnFern) {
        fernInstances.push({
          x,
          y,
          z,
          scale: 0.85 + rand(seed++) * 0.78,
          rotY: rand(seed++) * Math.PI * 2,
          tiltX: (rand(seed++) - 0.5) * 0.16,
          tiltZ: (rand(seed++) - 0.5) * 0.16,
          colorHex: fernPalette[attempt % fernPalette.length],
        });
      } else if (grassInstances.length < 600) {
        grassInstances.push({
          x,
          y,
          z,
          scale: 0.78 + rand(seed++) * 0.82,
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
    name: string,
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    items: readonly FoliageInstance[],
  ): void {
    if (items.length === 0) {
      return;
    }

    const mesh = new THREE.InstancedMesh(geometry, material, items.length);
    mesh.name = name;
    mesh.castShadow = false;
    mesh.receiveShadow = true;

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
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

    this.instancedMeshes.push(mesh);
    this.group.add(mesh);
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
