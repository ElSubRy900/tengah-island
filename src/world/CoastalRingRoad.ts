import * as THREE from 'three';
import type { CollisionWorld } from './CollisionWorld';
import { mergeAndDisposeParts, pushTransformedPart } from './GeometryUtils';
import type { ProceduralTextureLibrary } from './ProceduralTextures';
import {
  BRIDGE_BOUNDS,
  COASTAL_RING_ROAD_SAMPLES,
  RING_ROAD_CONNECTOR_SAMPLES,
  RING_ROAD_HALF_WIDTH,
  SE_CAUSEWAY_BOUNDS,
  type RingRoadSample,
} from './Terrain';
import type { WetSurfaceSpec } from './WeatherSystem';

export class CoastalRingRoad {
  public readonly group = new THREE.Group();
  public readonly wetSurfaces: WetSurfaceSpec[] = [];

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly instancedMeshes: THREE.InstancedMesh[] = [];

  constructor(collisionWorld: CollisionWorld, textures: ProceduralTextureLibrary) {
    this.group.name = 'CoastalRingRoadNetwork';

    this.buildRoadRibbon(textures);
    this.buildSoutheastCausewayBridge(collisionWorld, textures);
    this.buildGuideBollards(collisionWorld);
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
    this.wetSurfaces.length = 0;
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.geometries.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.materials.push(mat);
    return mat;
  }

  private buildRoadRibbon(textures: ProceduralTextureLibrary): void {
    const roadMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe6e3dc,
        map: textures.road.map,
        roughnessMap: textures.road.roughnessMap,
        roughness: 0.92,
        metalness: 0.0,
        envMapIntensity: 0.24,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      }),
    );

    this.wetSurfaces.push({
      material: roadMat,
      dryRoughness: 0.92,
      wetRoughness: 0.42,
      dryMetalness: 0.0,
      wetMetalness: 0.04,
      dryEnvMapIntensity: 0.24,
      wetEnvMapIntensity: 0.62,
      dryColorHex: 0xe6e3dc,
      wetColorHex: 0x9aa2ad,
    });

    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    const colOffsets = [-RING_ROAD_HALF_WIDTH - 0.55, -RING_ROAD_HALF_WIDTH + 0.05, RING_ROAD_HALF_WIDTH - 0.05, RING_ROAD_HALF_WIDTH + 0.55];
    const colLifts = [-0.14, 0.055, 0.055, -0.14];
    const colUs = [0.0, 0.0, 1.0, 1.0];

    const isInsideBridgeCutout = (x: number, z: number): boolean => {
      const inSeCauseway =
        x >= SE_CAUSEWAY_BOUNDS.minX + 0.25 &&
        x <= SE_CAUSEWAY_BOUNDS.maxX - 0.25 &&
        Math.abs(z - SE_CAUSEWAY_BOUNDS.centerZ) < 5.0;
      const inRainforestBridge =
        x >= BRIDGE_BOUNDS.minX + 0.25 &&
        x <= BRIDGE_BOUNDS.maxX - 0.25 &&
        Math.abs(z - BRIDGE_BOUNDS.centerZ) < 5.0;
      return inSeCauseway || inRainforestBridge;
    };

    const appendRibbon = (samples: readonly RingRoadSample[], closed: boolean): void => {
      const rowCount = closed ? samples.length + 1 : samples.length;
      const baseVertex = positions.length / 3;
      const cols = 4;

      let totalArcLen = 0;
      if (closed && samples.length > 1) {
        const first = samples[0];
        const last = samples[samples.length - 1];
        totalArcLen = last.s + Math.hypot(first.x - last.x, first.z - last.z);
      }

      for (let r = 0; r < rowCount; r += 1) {
        const isWrapRow = closed && r === samples.length;
        const s = isWrapRow ? samples[0] : samples[r];
        const arcLen = isWrapRow ? totalArcLen : s.s;
        // Slight 3mm clearance at South Avenue crossing prevents exact coplanar Z-overlap
        const nearSouthCross = Math.hypot(s.x, s.z - 60.5) < 4.8 ? 0.004 : 0.0;

        for (let c = 0; c < cols; c += 1) {
          const off = colOffsets[c];
          const lift = colLifts[c] + (c === 1 || c === 2 ? nearSouthCross : 0);
          positions.push(
            s.x + s.nx * off,
            s.roadY + lift,
            s.z + s.nz * off,
          );
          normals.push(0, 1, 0);
          uvs.push(colUs[c], arcLen / 18.0);
        }
      }

      for (let r = 0; r < rowCount - 1; r += 1) {
        const sa = samples[r % samples.length];
        const sb = samples[(r + 1) % samples.length];
        const mx = (sa.x + sb.x) * 0.5;
        const mz = (sa.z + sb.z) * 0.5;
        if (isInsideBridgeCutout(mx, mz)) {
          continue;
        }

        const rowA = baseVertex + r * cols;
        const rowB = baseVertex + (r + 1) * cols;
        for (let c = 0; c < cols - 1; c += 1) {
          const a = rowA + c;
          const b = rowA + c + 1;
          const d = rowB + c;
          const e = rowB + c + 1;
          indices.push(a, b, d, b, e, d);
        }
      }
    };

    appendRibbon(COASTAL_RING_ROAD_SAMPLES, true);
    for (let i = 0; i < RING_ROAD_CONNECTOR_SAMPLES.length; i += 1) {
      appendRibbon(RING_ROAD_CONNECTOR_SAMPLES[i], false);
    }

    const roadGeo = this.trackGeo(new THREE.BufferGeometry());
    roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    roadGeo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    roadGeo.setIndex(indices);
    roadGeo.computeVertexNormals();

    const roadMesh = new THREE.Mesh(roadGeo, roadMat);
    roadMesh.name = 'CoastalRingRoadAsphaltMerged';
    roadMesh.receiveShadow = true;
    roadMesh.castShadow = false;
    roadMesh.renderOrder = 3;
    this.group.add(roadMesh);
  }

  private buildSoutheastCausewayBridge(
    collisionWorld: CollisionWorld,
    textures: ProceduralTextureLibrary,
  ): void {
    const causewayGroup = new THREE.Group();
    causewayGroup.name = 'SoutheastCoastalCauseway';

    const deckMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xa29d93,
        map: textures.sidewalk.map,
        roughnessMap: textures.sidewalk.roughnessMap,
        roughness: 0.94,
        metalness: 0.02,
      }),
    );

    const stoneMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x6f685f,
        map: textures.sidewalk.map,
        roughnessMap: textures.sidewalk.roughnessMap,
        roughness: 0.96,
      }),
    );

    const timberMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x5c422f,
        map: textures.pierTimber.map,
        roughnessMap: textures.pierTimber.roughnessMap,
        roughness: 0.94,
      }),
    );

    this.wetSurfaces.push({
      material: deckMat,
      dryRoughness: 0.94,
      wetRoughness: 0.42,
      dryMetalness: 0.02,
      wetMetalness: 0.05,
      dryEnvMapIntensity: 0.24,
      wetEnvMapIntensity: 0.58,
      dryColorHex: 0xa29d93,
      wetColorHex: 0x76746e,
    });

    const startX = SE_CAUSEWAY_BOUNDS.minX;
    const endX = SE_CAUSEWAY_BOUNDS.maxX;
    const span = endX - startX;
    const cx = (startX + endX) * 0.5;
    const cz = SE_CAUSEWAY_BOUNDS.centerZ;
    const widthZ = SE_CAUSEWAY_BOUNDS.halfWidthZ * 2;
    const deckY = SE_CAUSEWAY_BOUNDS.deckY;
    const rampSpan = 1.4;
    const westOuterX = startX - rampSpan;
    const eastOuterX = endX + rampSpan;
    const rampEndY = deckY - 0.04;

    const dummy = new THREE.Object3D();
    const deckParts: THREE.BufferGeometry[] = [];
    const stoneParts: THREE.BufferGeometry[] = [];
    const timberParts: THREE.BufferGeometry[] = [];

    // Main concrete causeway slab + flush end approach ramps
    const mainSlab = new THREE.BoxGeometry(span + 0.2, 0.24, widthZ);
    mainSlab.translate(cx, deckY - 0.12, cz);
    deckParts.push(mainSlab);

    const rampBase = new THREE.BoxGeometry(rampSpan + 0.18, 0.2, widthZ);
    dummy.position.set((westOuterX + startX) * 0.5, (rampEndY + deckY) * 0.5 - 0.1, cz);
    dummy.rotation.set(0, 0, Math.atan2(deckY - rampEndY, rampSpan));
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    pushTransformedPart(deckParts, rampBase, dummy.matrix);

    dummy.position.set((endX + eastOuterX) * 0.5, (deckY + rampEndY) * 0.5 - 0.1, cz);
    dummy.rotation.set(0, 0, Math.atan2(rampEndY - deckY, rampSpan));
    dummy.updateMatrix();
    pushTransformedPart(deckParts, rampBase, dummy.matrix);
    rampBase.dispose();

    // Raised concrete curb lips flanking both edges of causeway
    const curbBase = new THREE.BoxGeometry(span + 0.4, 0.16, 0.22);
    dummy.rotation.set(0, 0, 0);
    for (const side of [-1, 1] as const) {
      dummy.position.set(cx, deckY + 0.06, cz + side * (SE_CAUSEWAY_BOUNDS.halfWidthZ - 0.11));
      dummy.updateMatrix();
      pushTransformedPart(deckParts, curbBase, dummy.matrix);
    }
    curbBase.dispose();

    const deckMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(deckParts, { keepUv: true })),
      deckMat,
    );
    deckMesh.castShadow = true;
    deckMesh.receiveShadow = true;
    causewayGroup.add(deckMesh);

    // Stone bank abutments seated cleanly under both bridge ends
    const abutBase = new THREE.BoxGeometry(1.8, 2.5, widthZ + 0.7);
    for (const ax of [startX + 0.3, endX - 0.3]) {
      dummy.position.set(ax, deckY - 1.35, cz);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      pushTransformedPart(stoneParts, abutBase, dummy.matrix);
    }
    abutBase.dispose();

    const abutMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(stoneParts, { keepUv: true })),
      stoneMat,
    );
    abutMesh.castShadow = true;
    abutMesh.receiveShadow = true;
    causewayGroup.add(abutMesh);

    // Riverbed pilings + low roadside timber safety guardrails (5.7m clear lane for IslandRover)
    const pilingBase = new THREE.CylinderGeometry(0.18, 0.22, 2.7, 8);
    for (const px of [122.0, 127.0, 132.0]) {
      for (const side of [-1, 1] as const) {
        dummy.position.set(px, deckY - 1.5, cz + side * (SE_CAUSEWAY_BOUNDS.halfWidthZ - 0.35));
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        pushTransformedPart(timberParts, pilingBase, dummy.matrix);
      }
    }
    pilingBase.dispose();

    const postBase = new THREE.BoxGeometry(0.16, 0.76, 0.16);
    const railBase = new THREE.BoxGeometry(span, 0.11, 0.12);
    for (const side of [-1, 1] as const) {
      const rz = cz + side * (SE_CAUSEWAY_BOUNDS.halfWidthZ - 0.12);
      for (let i = 0; i < 6; i += 1) {
        const px = startX + (i / 5) * span;
        dummy.position.set(px, deckY + 0.38, rz);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        pushTransformedPart(timberParts, postBase, dummy.matrix);
      }
      dummy.position.set(cx, deckY + 0.66, rz);
      dummy.updateMatrix();
      pushTransformedPart(timberParts, railBase, dummy.matrix);

      // Height-bounded rail collider (camera unobstructed)
      collisionWorld.addBox3(
        startX - 0.2,
        deckY - 0.1,
        rz - 0.16,
        endX + 0.2,
        deckY + 1.4,
        rz + 0.16,
        false,
        true,
      );
    }
    postBase.dispose();
    railBase.dispose();

    const timberMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(timberParts, { keepUv: true })),
      timberMat,
    );
    timberMesh.castShadow = true;
    timberMesh.receiveShadow = true;
    causewayGroup.add(timberMesh);

    // Register elevated water-override deck surface so IslandRover drives straight across stream
    collisionWorld.addWalkableSurface(
      westOuterX,
      eastOuterX,
      cz - SE_CAUSEWAY_BOUNDS.halfWidthZ,
      cz + SE_CAUSEWAY_BOUNDS.halfWidthZ,
      (x: number) => {
        if (x < startX) {
          const rt = THREE.MathUtils.clamp((x - westOuterX) / rampSpan, 0, 1);
          return THREE.MathUtils.lerp(rampEndY, deckY, rt);
        }
        if (x > endX) {
          const rt = THREE.MathUtils.clamp((x - endX) / rampSpan, 0, 1);
          return THREE.MathUtils.lerp(deckY, rampEndY, rt);
        }
        return deckY;
      },
      0.85,
      true,
    );

    this.group.add(causewayGroup);
  }

  private buildGuideBollards(collisionWorld: CollisionWorld): void {
    const postMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe8e2d5,
        roughness: 0.78,
        metalness: 0.05,
        envMapIntensity: 0.14,
      }),
    );

    const bandMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf4a238,
        emissive: 0xff9a24,
        emissiveIntensity: 0.45,
        roughness: 0.35,
        envMapIntensity: 0.12,
      }),
    );

    const postGeo = this.trackGeo(new THREE.CylinderGeometry(0.085, 0.105, 0.76, 8));
    postGeo.translate(0, 0.38, 0);

    const bandGeo = this.trackGeo(new THREE.CylinderGeometry(0.092, 0.092, 0.14, 8));
    bandGeo.translate(0, 0.6, 0);

    const placements: Array<{ x: number; y: number; z: number }> = [];
    for (let i = 8; i < COASTAL_RING_ROAD_SAMPLES.length; i += 6) {
      const s = COASTAL_RING_ROAD_SAMPLES[i];
      // Keep town junction, connectors, and bridges completely clear
      if (Math.hypot(s.x, s.z - 60.5) < 12.0) continue;
      if (Math.hypot(s.x, s.z + 93) < 8.5) continue;
      if (Math.hypot(s.x + 164, s.z + 18) < 9.5) continue;
      if (Math.hypot(s.x - 146, s.z + 8) < 9.5) continue;
      if (
        s.x >= SE_CAUSEWAY_BOUNDS.minX - 4 &&
        s.x <= SE_CAUSEWAY_BOUNDS.maxX + 4 &&
        Math.abs(s.z - SE_CAUSEWAY_BOUNDS.centerZ) < 8
      ) {
        continue;
      }

      // Outer coastal side (+normal points outward around the CCW loop? Check radially from origin)
      const dotOut = s.x * s.nx + s.z * s.nz;
      const outSign = dotOut >= 0 ? 1 : -1;
      const bx = s.x + s.nx * outSign * (RING_ROAD_HALF_WIDTH + 0.92);
      const bz = s.z + s.nz * outSign * (RING_ROAD_HALF_WIDTH + 0.92);
      placements.push({ x: bx, y: s.roadY - 0.04, z: bz });
    }

    if (placements.length === 0) {
      return;
    }

    const postInst = new THREE.InstancedMesh(postGeo, postMat, placements.length);
    postInst.name = 'CoastalRingRoadBollards';
    postInst.castShadow = false;
    postInst.receiveShadow = true;

    const bandInst = new THREE.InstancedMesh(bandGeo, bandMat, placements.length);
    bandInst.name = 'CoastalRingRoadBollardBands';
    bandInst.castShadow = false;
    bandInst.receiveShadow = false;

    const dummy = new THREE.Object3D();
    for (let i = 0; i < placements.length; i += 1) {
      const p = placements[i];
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      postInst.setMatrixAt(i, dummy.matrix);
      bandInst.setMatrixAt(i, dummy.matrix);
      collisionWorld.addCircle(p.x, p.z, 0.14, p.y, p.y + 1.0);
    }

    postInst.instanceMatrix.needsUpdate = true;
    bandInst.instanceMatrix.needsUpdate = true;
    postInst.computeBoundingBox();
    postInst.computeBoundingSphere();
    bandInst.computeBoundingBox();
    bandInst.computeBoundingSphere();

    this.instancedMeshes.push(postInst, bandInst);
    this.group.add(postInst, bandInst);
  }
}
