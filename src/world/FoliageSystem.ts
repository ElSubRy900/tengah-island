import * as THREE from 'three';
import {
  applyFoliageWindAndLightShader,
  loadNatureGlb,
  syncWindUniformsOnMaterials,
  type NatureModelTemplate,
} from './NatureAssetLoader';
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

  const cRoot = new THREE.Color(0x3b4828);
  const cMid = new THREE.Color(0x627343);
  const cTip = new THREE.Color(0x899a5c);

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
  private readonly windMaterials: THREE.MeshStandardMaterial[] = [];
  private readonly loadedTemplates: NatureModelTemplate[] = [];
  private readonly instancedMeshes: THREE.InstancedMesh[] = [];
  private disposed = false;

  constructor(windUniforms: FloraWindUniforms) {
    this.group.name = 'OvergrownTropicalFoliage';
    this.windUniforms = windUniforms;

    const grassGeo = this.trackGeo(createGrassTuftGeometry());
    const grassMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.92,
        metalness: 0.0,
        envMapIntensity: 0.18,
        vertexColors: true,
        side: THREE.DoubleSide,
        shadowSide: THREE.DoubleSide,
        flatShading: false,
      }),
    );
    applyFoliageWindAndLightShader(grassMat, {
      cacheKey: 'tengah-foliage-grass-v4',
      windUniforms: this.windUniforms,
      rootMinY: 0.02,
      windMaxHeight: 0.36,
      windAmplitude: 0.14,
      flutterAmplitude: 0.065,
      isFoliage: true,
    });
    this.windMaterials.push(grassMat);

    const grassInstances: FoliageInstance[] = [];
    const fernInstances: FoliageInstance[] = [];

    const grassPalette = [0xffffff, 0xf2f4ea, 0xe8eee0, 0xf6f6ec];
    const fernPalette = [0xffffff, 0xf2f6ec, 0xeaf2e4, 0xf6f6ec];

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

        if (k % 3 === 0) {
          fernInstances.push({
            x,
            y,
            z,
            scale: 0.78 + rand(seed++) * 0.42,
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

    // 3. Dense Rainforest Valley Stream Bank Ferns & Grass
    for (let i = 0; i < 650 && fernInstances.length < 300; i += 1) {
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

      if (i % 2 === 0) {
        fernInstances.push({
          x,
          y,
          z,
          scale: 0.85 + rand(seed++) * 0.45,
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

    // 4. Open-World Island Scatter (~560 real 3D ferns total across 4 quadrants)
    for (
      let attempt = 0;
      attempt < 2400 && (grassInstances.length < 1800 || fernInstances.length < 560);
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
        (inRainforest ? attempt % 3 === 0 : attempt % 4 === 1) && fernInstances.length < 560;

      if (spawnFern) {
        fernInstances.push({
          x,
          y,
          z,
          scale: (inRainforest ? 0.85 : 0.78) + rand(seed++) * 0.45,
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
    void this.loadFernGlb(fernInstances);
  }

  public update(): void {
    syncWindUniformsOnMaterials(this.windMaterials, this.windUniforms);
  }

  public dispose(): void {
    this.disposed = true;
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
    for (let i = 0; i < this.loadedTemplates.length; i += 1) {
      this.loadedTemplates[i].dispose();
    }
    this.instancedMeshes.length = 0;
    this.geometries.length = 0;
    this.materials.length = 0;
    this.loadedTemplates.length = 0;
    this.windMaterials.length = 0;
  }

  private async loadFernGlb(fernInstances: readonly FoliageInstance[]): Promise<void> {
    if (fernInstances.length === 0) {
      return;
    }
    try {
      const template = await loadNatureGlb('models/nature/fern.glb', {
        targetMaxHoriz: 1.05,
        recenterHoriz: true,
        foliageNormalBias: 'upward',
        forceAllFoliage: true,
      });
      if (this.disposed) {
        template.dispose();
        return;
      }
      this.loadedTemplates.push(template);

      for (let p = 0; p < template.primitives.length; p += 1) {
        const prim = template.primitives[p];
        applyFoliageWindAndLightShader(prim.material, {
          cacheKey: 'tengah-glb-fern-v1',
          windUniforms: this.windUniforms,
          rootMinY: 0.03,
          windMaxHeight: 0.55,
          windAmplitude: 0.14,
          flutterAmplitude: 0.075,
          isFoliage: true,
        });
        this.windMaterials.push(prim.material);
        this.buildInstancedBatch(
          `InstancedTropicalFerns_${prim.name}`,
          prim.geometry,
          prim.material,
          fernInstances,
        );
      }
    } catch (err) {
      console.warn('[FoliageSystem] Failed to load models/nature/fern.glb:', err);
    }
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
        mesh.boundingSphere.radius += 0.7;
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
