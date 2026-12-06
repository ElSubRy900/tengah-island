import * as THREE from 'three';
import type { CollisionWorld } from './CollisionWorld';
import {
  applyConstantFlutter,
  applyConstantVertexColor,
  safeMergeGeometries,
} from './GeometryUtils';
import {
  applyFoliageWindAndLightShader,
  loadNatureGlb,
  syncWindUniformsOnMaterials,
  type NatureModelTemplate,
} from './NatureAssetLoader';
import type { ProceduralTextureLibrary } from './ProceduralTextures';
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
  getTownFlatMask,
  getWalkableHeight,
  isInStreamChannel,
  sampleStreamChannel,
} from './Terrain';
import { TOWN_EXCLUSION_BOXES } from './TownProps';
import type { FloraWindUniforms } from './WeatherSystem';

interface TreePlacement {
  matrix: THREE.Matrix4;
  colorHex: number;
}

interface TubeRingSpec {
  x: number;
  y: number;
  z: number;
  r: number;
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
  return false;
}

/**
 * Builds a smooth, continuous tapered bark tube along `rings` using parallel-transport
 * frames, cylindrical UVs (seamless wrap), analytical radial normals, and per-ring vertex colors.
 */
function buildTaperedBarkTube(
  rings: readonly TubeRingSpec[],
  radialSegs: number,
  uvRepeatV: number,
): THREE.BufferGeometry {
  const ringCount = rings.length;
  const stride = radialSegs + 1;
  const vCount = ringCount * stride;

  const positions = new Float32Array(vCount * 3);
  const normals = new Float32Array(vCount * 3);
  const uvs = new Float32Array(vCount * 2);
  const colors = new Float32Array(vCount * 3);
  const indices: number[] = [];

  const tangent = new THREE.Vector3();
  const prevTangent = new THREE.Vector3();
  const normalVec = new THREE.Vector3();
  const binormalVec = new THREE.Vector3();
  const rotQuat = new THREE.Quaternion();
  const c = new THREE.Color();

  for (let i = 0; i < ringCount; i += 1) {
    const prev = rings[Math.max(0, i - 1)];
    const next = rings[Math.min(ringCount - 1, i + 1)];
    tangent.set(next.x - prev.x, next.y - prev.y, next.z - prev.z);
    if (tangent.lengthSq() < 1e-8) {
      tangent.set(0, 1, 0);
    } else {
      tangent.normalize();
    }

    if (i === 0) {
      if (Math.abs(tangent.x) < 0.88) {
        normalVec.set(1, 0, 0);
      } else {
        normalVec.set(0, 0, 1);
      }
      normalVec.addScaledVector(tangent, -normalVec.dot(tangent)).normalize();
    } else {
      rotQuat.setFromUnitVectors(prevTangent, tangent);
      normalVec.applyQuaternion(rotQuat);
      normalVec.addScaledVector(tangent, -normalVec.dot(tangent)).normalize();
    }
    prevTangent.copy(tangent);
    // B = N x T so (a, c, b) triangles wind strictly outward
    binormalVec.crossVectors(normalVec, tangent).normalize();

    const spec = rings[i];
    const vCoord = (i / Math.max(1, ringCount - 1)) * uvRepeatV;
    c.setHex(spec.colorHex);

    for (let s = 0; s < stride; s += 1) {
      const uCoord = s / radialSegs;
      const theta = uCoord * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      const nx = cosT * normalVec.x + sinT * binormalVec.x;
      const ny = cosT * normalVec.y + sinT * binormalVec.y;
      const nz = cosT * normalVec.z + sinT * binormalVec.z;

      const idx = i * stride + s;
      positions[idx * 3] = spec.x + nx * spec.r;
      positions[idx * 3 + 1] = spec.y + ny * spec.r;
      positions[idx * 3 + 2] = spec.z + nz * spec.r;

      normals[idx * 3] = nx;
      normals[idx * 3 + 1] = ny;
      normals[idx * 3 + 2] = nz;

      uvs[idx * 2] = uCoord;
      uvs[idx * 2 + 1] = vCoord;

      colors[idx * 3] = c.r;
      colors[idx * 3 + 1] = c.g;
      colors[idx * 3 + 2] = c.b;
    }
  }

  for (let i = 0; i < ringCount - 1; i += 1) {
    for (let s = 0; s < radialSegs; s += 1) {
      const a = i * stride + s;
      const b = a + 1;
      const cIdx = (i + 1) * stride + s;
      const d = cIdx + 1;
      indices.push(a, cIdx, b);
      indices.push(b, cIdx, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(indices);
  return geo;
}

function buildFeatheryPalmFrondGeometry(
  yaw: number,
  length: number,
  archHeight: number,
  droopEnd: number,
  leafletWidthScale: number,
  tipColorHex: number,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  const flutt: number[] = [];

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const rightX = -sinY;
  const rightZ = cosY;

  const cStemBase = new THREE.Color(0x466326);
  const cStemTip = new THREE.Color(0x6d8236);
  const cLeafBase = new THREE.Color(0x2d5023);
  const cLeafMid = new THREE.Color(0x456e2d);
  const cLeafTip = new THREE.Color(tipColorHex);

  const colA = new THREE.Color();
  const colB = new THREE.Color();
  const colC = new THREE.Color();

  const pushTri = (
    ax: number, ay: number, az: number, ca: THREE.Color, fa: number,
    bx: number, by: number, bz: number, cb: THREE.Color, fb: number,
    cx: number, cy: number, cz: number, cc: THREE.Color, fc: number,
  ): void => {
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    colors.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cc.r, cc.g, cc.b);
    flutt.push(fa, fb, fc);
  };

  const spinePoint = (t: number): [number, number, number] => {
    const r = t * length;
    const h = Math.sin(t * Math.PI * 0.72) * archHeight - Math.pow(t, 2.15) * droopEnd;
    return [cosY * r, h, sinY * r];
  };

  // 1. Arched central midrib / rachis
  const rachisSteps = 6;
  for (let s = 0; s < rachisSteps; s += 1) {
    const t0 = s / rachisSteps;
    const t1 = (s + 1) / rachisSteps;
    const [x0, y0, z0] = spinePoint(t0);
    const [x1, y1, z1] = spinePoint(t1);
    const w0 = THREE.MathUtils.lerp(0.044, 0.012, t0);
    const w1 = THREE.MathUtils.lerp(0.044, 0.012, t1);
    const f0 = t0 * t0 * 0.8;
    const f1 = t1 * t1 * 0.8;

    colA.copy(cStemBase).lerp(cStemTip, t0);
    colB.copy(cStemBase).lerp(cStemTip, t1);

    const l0x = x0 - rightX * w0;
    const l0z = z0 - rightZ * w0;
    const r0x = x0 + rightX * w0;
    const r0z = z0 + rightZ * w0;
    const l1x = x1 - rightX * w1;
    const l1z = z1 - rightZ * w1;
    const r1x = x1 + rightX * w1;
    const r1z = z1 + rightZ * w1;

    pushTri(
      x0, y0 + 0.012, z0, colA, f0,
      l0x, y0 - 0.008, l0z, colA, f0,
      l1x, y1 - 0.006, l1z, colB, f1,
    );
    pushTri(
      x0, y0 + 0.012, z0, colA, f0,
      l1x, y1 - 0.006, l1z, colB, f1,
      x1, y1 + 0.01, z1, colB, f1,
    );
    pushTri(
      x0, y0 + 0.012, z0, colA, f0,
      r1x, y1 - 0.006, r1z, colB, f1,
      r0x, y0 - 0.008, r0z, colA, f0,
    );
    pushTri(
      x0, y0 + 0.012, z0, colA, f0,
      x1, y1 + 0.01, z1, colB, f1,
      r1x, y1 - 0.006, r1z, colB, f1,
    );
  }

  // 2. 11 pairs of angled, naturally drooping feathered pinnate leaflets
  const pairCount = 11;
  for (let p = 0; p < pairCount; p += 1) {
    const tk = 0.08 + (p / (pairCount - 1)) * 0.88;
    const [sx, sy, sz] = spinePoint(tk);
    const envelope = Math.sin(Math.pow(tk, 0.72) * Math.PI);
    const leafletLen = (0.14 + envelope * 0.44) * leafletWidthScale;
    const leafletHalfW = (0.022 + envelope * 0.032) * leafletWidthScale;
    const baseFlutt = tk * tk * 0.8;

    for (const side of [-1, 1] as const) {
      // Swept forward along frond & drooping gently downward
      const sweepDirX = rightX * side * 0.82 + cosY * 0.57;
      const sweepDirZ = rightZ * side * 0.82 + sinY * 0.57;
      const bladeTangentX = cosY * 0.82 - rightX * side * 0.57;
      const bladeTangentZ = sinY * 0.82 - rightZ * side * 0.57;

      const midDist = leafletLen * 0.52;
      const tipDist = leafletLen;
      const midDrop = leafletLen * 0.16 + (p % 2) * 0.02;
      const tipDrop = leafletLen * (0.46 + tk * 0.22);

      const mx = sx + sweepDirX * midDist;
      const my = sy - midDrop;
      const mz = sz + sweepDirZ * midDist;

      const tx = sx + sweepDirX * tipDist;
      const ty = sy - tipDrop;
      const tz = sz + sweepDirZ * tipDist;

      const b0x = sx - bladeTangentX * (leafletHalfW * 0.42);
      const b0z = sz - bladeTangentZ * (leafletHalfW * 0.42);
      const b1x = sx + bladeTangentX * (leafletHalfW * 0.42);
      const b1z = sz + bladeTangentZ * (leafletHalfW * 0.42);

      const m0x = mx - bladeTangentX * leafletHalfW;
      const m0z = mz - bladeTangentZ * leafletHalfW;
      const m1x = mx + bladeTangentX * leafletHalfW;
      const m1z = mz + bladeTangentZ * leafletHalfW;

      colA.copy(cLeafBase);
      colB.copy(cLeafMid);
      colC.copy(cLeafTip);

      const fBase = baseFlutt;
      const fMid = Math.min(1.0, baseFlutt + 0.16);
      const fTip = Math.min(1.0, baseFlutt + 0.34);

      pushTri(b0x, sy, b0z, colA, fBase, b1x, sy, b1z, colA, fBase, m1x, my, m1z, colB, fMid);
      pushTri(b0x, sy, b0z, colA, fBase, m1x, my, m1z, colB, fMid, m0x, my, m0z, colB, fMid);
      pushTri(m0x, my, m0z, colB, fMid, m1x, my, m1z, colB, fMid, tx, ty, tz, colC, fTip);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('aFlutter', new THREE.Float32BufferAttribute(flutt, 1));
  geo.computeVertexNormals();
  return geo;
}

function buildCoconutPalmArchetype(): {
  trunkGeo: THREE.BufferGeometry;
  coconutGeo: THREE.BufferGeometry;
  crownGeo: THREE.BufferGeometry;
} {
  // 1. Smooth curved, ringed-bark coastal coconut palm trunk
  const rings: TubeRingSpec[] = [];
  const stepCount = 18;
  const height = 6.55;
  const curveX = 1.15;
  const curveZ = 0.2;

  let apexX = 0;
  let apexY = height;
  let apexZ = 0;

  for (let i = 0; i <= stepCount; i += 1) {
    const t = i / stepCount;
    const x = Math.pow(t, 1.52) * curveX;
    const y = THREE.MathUtils.lerp(-0.32, height, t);
    const z = Math.sin(t * Math.PI * 0.92) * curveZ;

    // Flared sandy root bole tapering smoothly into ringed crown shaft
    const rootFlare = t < 0.14 ? Math.pow(1 - t / 0.14, 1.6) * 0.11 : 0;
    const ringWave = Math.pow(0.5 + 0.5 * Math.sin(t * Math.PI * 2 * 13), 2.4);
    const baseR = THREE.MathUtils.lerp(0.25, 0.115, Math.pow(t, 0.85)) + rootFlare;
    const r = baseR * (1 + ringWave * 0.068 * (t > 0.1 ? 1 : 0.3));

    let colorHex = 0xdad2c6;
    if (t < 0.16) {
      colorHex = 0x9c8e7d;
    } else if (t > 0.88) {
      colorHex = 0xcfd1ab;
    } else if (ringWave < 0.28) {
      colorHex = 0xc6bcb0;
    } else if (ringWave > 0.72) {
      colorHex = 0xe6dfd3;
    }

    rings.push({ x, y, z, r, colorHex });
    apexX = x;
    apexY = y;
    apexZ = z;
  }

  const trunkGeo = buildTaperedBarkTube(rings, 10, 4.5);

  // 2. Crown heart & cluster of 7 coconuts nestled cleanly beneath fronds
  const cocoParts: THREE.BufferGeometry[] = [];
  const heart = new THREE.SphereGeometry(0.185, 8, 6);
  heart.scale(1.0, 1.25, 1.0);
  heart.translate(apexX, apexY - 0.06, apexZ);
  applyConstantVertexColor(heart, 0x4c542b);
  cocoParts.push(heart);

  for (let c = 0; c < 7; c += 1) {
    const angle = (c / 7) * Math.PI * 2 + 0.35;
    const dist = 0.19 + (c % 2) * 0.055;
    const coco = new THREE.SphereGeometry(0.14, 8, 6);
    coco.scale(0.9, 1.18, 0.9);
    coco.translate(
      apexX + Math.cos(angle) * dist,
      apexY - 0.21 - (c % 2) * 0.08,
      apexZ + Math.sin(angle) * dist,
    );
    applyConstantVertexColor(coco, c % 3 === 0 ? 0x6a6e2f : 0x5a3e22);
    cocoParts.push(coco);
  }
  const coconutGeo = safeMergeGeometries(cocoParts, { keepUv: true, keepColor: true });
  for (let i = 0; i < cocoParts.length; i += 1) {
    cocoParts[i].dispose();
  }

  // 3. Rich 3-tier crown of 15 arching feathery palm fronds
  const frondParts: THREE.BufferGeometry[] = [];
  const lowerFronds = 5;
  for (let f = 0; f < lowerFronds; f += 1) {
    const yaw = (f / lowerFronds) * Math.PI * 2 + 0.12;
    const tipHex = f % 2 === 0 ? 0x827d3c : 0x6b8439;
    const frond = buildFeatheryPalmFrondGeometry(
      yaw,
      2.75 + (f % 2) * 0.22,
      0.56 + (f % 2) * 0.08,
      1.48 + (f % 2) * 0.16,
      1.06,
      tipHex,
    );
    frond.translate(apexX, apexY - 0.04, apexZ);
    frondParts.push(frond);
  }

  const midFronds = 6;
  for (let f = 0; f < midFronds; f += 1) {
    const yaw = (f / midFronds) * Math.PI * 2 + 0.48;
    const frond = buildFeatheryPalmFrondGeometry(
      yaw,
      2.45 + (f % 2) * 0.18,
      0.92 + (f % 3) * 0.08,
      1.02 + (f % 2) * 0.12,
      1.0,
      0x6d893a,
    );
    frond.translate(apexX, apexY + 0.02, apexZ);
    frondParts.push(frond);
  }

  const upperFronds = 4;
  for (let f = 0; f < upperFronds; f += 1) {
    const yaw = (f / upperFronds) * Math.PI * 2 + 0.78;
    const frond = buildFeatheryPalmFrondGeometry(
      yaw,
      1.88 + (f % 2) * 0.18,
      1.18 + (f % 2) * 0.1,
      0.66,
      0.9,
      0x76923f,
    );
    frond.translate(apexX, apexY + 0.09, apexZ);
    frondParts.push(frond);
  }

  const crownGeo = safeMergeGeometries(frondParts, {
    keepColor: true,
    keepFlutter: true,
  });
  for (let i = 0; i < frondParts.length; i += 1) {
    frondParts[i].dispose();
  }

  return { trunkGeo, coconutGeo, crownGeo };
}

export class TropicalFlora {
  public readonly group = new THREE.Group();

  private readonly windUniforms: FloraWindUniforms;
  private readonly playerFocusUniform = { value: new THREE.Vector3(0, -999, 0) };

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly windMaterials: THREE.MeshStandardMaterial[] = [];
  private readonly loadedTemplates: NatureModelTemplate[] = [];
  private readonly instancedMeshes: THREE.InstancedMesh[] = [];
  private disposed = false;

  constructor(
    collisionWorld: CollisionWorld,
    textures: ProceduralTextureLibrary,
    windUniforms: FloraWindUniforms,
  ) {
    this.group.name = 'InstancedTropicalFlora';
    this.windUniforms = windUniforms;

    const palmArchetype = buildCoconutPalmArchetype();
    this.trackGeo(palmArchetype.trunkGeo);
    this.trackGeo(palmArchetype.coconutGeo);
    this.trackGeo(palmArchetype.crownGeo);

    applyConstantFlutter(palmArchetype.trunkGeo, 0);
    applyConstantFlutter(palmArchetype.coconutGeo, 0);

    const woodMat = this.createFloraMaterial({
      cacheKey: 'tengah-flora-wood-v3',
      color: 0xffffff,
      map: textures.treeBark.map,
      roughnessMap: textures.treeBark.roughnessMap,
      normalMap: textures.treeBark.normalMap,
      normalScale: 0.75,
      roughness: 0.94,
      envMapIntensity: 0.22,
      windMaxHeight: 6.2,
      windAmplitude: 0.36,
      flutterAmplitude: 0.0,
      rootMinY: 0.4,
      side: THREE.FrontSide,
    });

    const palmFrondMat = this.createFloraMaterial({
      cacheKey: 'tengah-flora-palm-frond-v4',
      color: FROND_LEAF_MAT_COLOR,
      roughness: 0.82,
      envMapIntensity: 0.24,
      windMaxHeight: 6.2,
      windAmplitude: 0.36,
      flutterAmplitude: 0.24,
      rootMinY: 0.4,
      side: THREE.DoubleSide,
      shadowSide: THREE.DoubleSide,
    });

    const palmPalette = [0xeef2e6, 0xe2ebda, 0xf4f6ec];
    const rainTreePalette = [0xffffff, 0xf6f8f0, 0xeff3e8, 0xfaf7ee];
    const bushPalette = [0xffffff, 0xf2f6ec, 0xeaf0e4, 0xf6f5eb];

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
        Math.abs(z - BRIDGE_BOUNDS.centerZ) < 6.0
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
          0.82 + rand(seed++) * 0.4,
          rand(seed++) * Math.PI * 2,
          (rand(seed++) - 0.5) * 0.06,
          (rand(seed++) - 0.5) * 0.06,
          minSpacing,
        );
      }
    }

    // 5. Lush Tropical Shrubs along town building edges & Rainforest stream banks
    const tryAddBush = (x: number, z: number, scale: number): void => {
      if (isOnRoadOrSidewalk(x, z, 0.25) || isInsideTownExclusion(x, z, 0.15)) {
        return;
      }
      if (isNearBuildingDoorwayOrPatio(x, z)) {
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
        tryAddBush(x, z, 0.84 + rand(seed++) * 0.36);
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
        Math.abs(bz - BRIDGE_BOUNDS.centerZ) < 4.5
      ) {
        continue;
      }
      if (getTownFlatMask(bx, bz) > 0.3) {
        continue;
      }
      tryAddBush(bx, bz, 0.9 + rand(seed++) * 0.4);
    }

    this.createInstancedBatch('InstancedCoconutPalmTrunks', palmArchetype.trunkGeo, woodMat, palmPlacements, true);
    this.createInstancedBatch('InstancedCoconutPalmCoconuts', palmArchetype.coconutGeo, woodMat, palmPlacements, false, false);
    this.createInstancedBatch('InstancedCoconutPalmFronds', palmArchetype.crownGeo, palmFrondMat, palmPlacements, true);

    void this.loadGlbFlora(rainTreePlacements, bushPlacements);
  }

  public update(focusPos?: THREE.Vector3): void {
    if (focusPos) {
      this.playerFocusUniform.value.set(focusPos.x, focusPos.y + 1.48, focusPos.z);
    }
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

  private async loadGlbFlora(
    rainTreePlacements: readonly TreePlacement[],
    bushPlacements: readonly TreePlacement[],
  ): Promise<void> {
    const [treeResult, shrubResult] = await Promise.allSettled([
      loadNatureGlb('models/nature/tree.glb', {
        targetHeight: 9.0,
        recenterHoriz: false,
        foliageNormalBias: 'canopy',
      }),
      loadNatureGlb('models/nature/shrub.glb', {
        targetHeight: 1.55,
        recenterHoriz: true,
        foliageNormalBias: 'upward',
        forceAllFoliage: true,
      }),
    ]);

    if (this.disposed) {
      if (treeResult.status === 'fulfilled') treeResult.value.dispose();
      if (shrubResult.status === 'fulfilled') shrubResult.value.dispose();
      return;
    }

    if (treeResult.status === 'fulfilled') {
      const tpl = treeResult.value;
      this.loadedTemplates.push(tpl);
      for (let p = 0; p < tpl.primitives.length; p += 1) {
        const prim = tpl.primitives[p];
        applyFoliageWindAndLightShader(prim.material, {
          cacheKey: prim.isFoliage ? 'tengah-glb-tree-leaf-v1' : 'tengah-glb-tree-wood-v1',
          windUniforms: this.windUniforms,
          rootMinY: 0.4,
          windMaxHeight: 9.0,
          windAmplitude: 0.36,
          flutterAmplitude: prim.isFoliage ? 0.16 : 0.0,
          isFoliage: prim.isFoliage,
          playerFocusUniform: this.playerFocusUniform,
        });
        this.windMaterials.push(prim.material);
        this.createInstancedBatch(
          `InstancedRainTree_${prim.name}`,
          prim.geometry,
          prim.material,
          rainTreePlacements,
          true,
          true,
        );
      }
    } else {
      console.warn('[TropicalFlora] Failed to load models/nature/tree.glb:', treeResult.reason);
    }

    if (shrubResult.status === 'fulfilled') {
      const tpl = shrubResult.value;
      this.loadedTemplates.push(tpl);
      for (let p = 0; p < tpl.primitives.length; p += 1) {
        const prim = tpl.primitives[p];
        applyFoliageWindAndLightShader(prim.material, {
          cacheKey: 'tengah-glb-shrub-v1',
          windUniforms: this.windUniforms,
          rootMinY: 0.06,
          windMaxHeight: 1.55,
          windAmplitude: 0.14,
          flutterAmplitude: 0.08,
          isFoliage: true,
          playerFocusUniform: this.playerFocusUniform,
        });
        this.windMaterials.push(prim.material);
        this.createInstancedBatch(
          `InstancedTropicalShrubs_${prim.name}`,
          prim.geometry,
          prim.material,
          bushPlacements,
          false,
          true,
        );
      }
    } else {
      console.warn('[TropicalFlora] Failed to load models/nature/shrub.glb:', shrubResult.reason);
    }
  }

  private createFloraMaterial(options: {
    cacheKey: string;
    color: number;
    map?: THREE.Texture;
    roughnessMap?: THREE.Texture;
    normalMap?: THREE.Texture;
    normalScale?: number;
    alphaTest?: number;
    roughness: number;
    envMapIntensity?: number;
    windMaxHeight: number;
    windAmplitude: number;
    flutterAmplitude: number;
    rootMinY?: number;
    side: THREE.Side;
    shadowSide?: THREE.Side;
  }): THREE.MeshStandardMaterial {
    const material = new THREE.MeshStandardMaterial({
      color: options.color,
      map: options.map,
      roughnessMap: options.roughnessMap,
      normalMap: options.normalMap,
      normalScale: options.normalMap
        ? new THREE.Vector2(options.normalScale ?? 0.75, options.normalScale ?? 0.75)
        : undefined,
      alphaTest: options.alphaTest ?? 0,
      roughness: options.roughness,
      metalness: 0.01,
      envMapIntensity: options.envMapIntensity ?? 0.22,
      vertexColors: true,
      side: options.side,
      shadowSide: options.shadowSide ?? options.side,
      flatShading: false,
    });

    const rootMinYStr = (options.rootMinY ?? 0.4).toFixed(2);
    const maxHStr = options.windMaxHeight.toFixed(2);
    const ampStr = options.windAmplitude.toFixed(3);
    const flutStr = options.flutterAmplitude.toFixed(3);
    const hasFlutter = options.flutterAmplitude > 0.0001;
    const isDoubleSideFoliage = options.side === THREE.DoubleSide;

    material.customProgramCacheKey = (): string => options.cacheKey;
    material.onBeforeCompile = (shader): void => {
      shader.uniforms.uTime = { value: this.windUniforms.uTime.value };
      shader.uniforms.uWindStrength = { value: this.windUniforms.uWindStrength.value };
      shader.uniforms.uPlayerFocusPos = this.playerFocusUniform;

      const windShaders =
        (material.userData.windShaders as Array<typeof shader> | undefined) ?? [];
      windShaders.push(shader);
      material.userData.windShaders = windShaders;
      material.userData.windShader = shader;

      const commonDecl = [
        '#include <common>',
        'uniform float uTime;',
        'uniform float uWindStrength;',
      ];
      if (hasFlutter) {
        commonDecl.push('attribute float aFlutter;');
      }
      if (isDoubleSideFoliage) {
        commonDecl.push('varying vec3 vFoliageViewUp;');
      }
      commonDecl.push('varying vec3 vFloraWorldPos;');

      const vertexLines = [
        '#include <begin_vertex>',
        '#ifdef USE_INSTANCING',
        `  float heightMask = smoothstep( ${rootMinYStr}, ${maxHStr}, position.y );`,
        '  float swayMask = heightMask * ( 0.45 + 0.55 * heightMask );',
        '  vec3 instPos = instanceMatrix[3].xyz;',
        '  vec3 windWorldPos = ( modelMatrix * instanceMatrix * vec4( position, 1.0 ) ).xyz;',
        '  vec2 windDir = vec2( -0.866, -0.50 );',
        '  vec2 windPerp = vec2( 0.50, -0.866 );',
        '  float primaryWave = sin( uTime * 1.25 + instPos.x * 0.14 + instPos.z * 0.11 );',
        '  float crossWave = cos( uTime * 0.92 + instPos.x * 0.10 - instPos.z * 0.13 );',
        '  float steadyLean = 0.22 * uWindStrength * uWindStrength;',
        `  vec2 worldDispXZ = ( windDir * ( steadyLean + primaryWave * uWindStrength ) + windPerp * ( crossWave * 0.42 * uWindStrength ) ) * ( ${ampStr} * swayMask );`,
        '  float worldDispY = -length( worldDispXZ ) * 0.16 * swayMask;',
      ];
      if (hasFlutter) {
        vertexLines.push(
          '  float flutterMask = aFlutter * smoothstep( 0.0, 0.12, heightMask );',
          '  float leafWave = sin( uTime * 1.85 + windWorldPos.x * 0.14 + windWorldPos.z * 0.11 );',
          '  float leafRustle = sin( uTime * 4.35 + windWorldPos.x * 0.72 + windWorldPos.z * 0.61 + position.y * 1.9 );',
          `  worldDispXZ += ( windDir * leafWave + windPerp * leafRustle * 0.5 ) * ( ${flutStr} * uWindStrength * flutterMask );`,
          `  worldDispY += ( leafRustle * 0.38 - abs( leafWave ) * 0.24 ) * ( ${flutStr} * uWindStrength * flutterMask );`,
        );
      }
      vertexLines.push(
        '  vec3 worldSway = vec3( worldDispXZ.x, worldDispY, worldDispXZ.y );',
        '  vec3 instCol0 = instanceMatrix[0].xyz;',
        '  vec3 instCol1 = instanceMatrix[1].xyz;',
        '  vec3 instCol2 = instanceMatrix[2].xyz;',
        '  transformed.x += dot( worldSway, instCol0 ) / max( dot( instCol0, instCol0 ), 0.0001 );',
        '  transformed.y += dot( worldSway, instCol1 ) / max( dot( instCol1, instCol1 ), 0.0001 );',
        '  transformed.z += dot( worldSway, instCol2 ) / max( dot( instCol2, instCol2 ), 0.0001 );',
        '  vec4 floraWp = modelMatrix * instanceMatrix * vec4( transformed, 1.0 );',
        '#else',
        '  vec4 floraWp = modelMatrix * vec4( transformed, 1.0 );',
        '#endif',
      );
      if (isDoubleSideFoliage) {
        vertexLines.push('vFoliageViewUp = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );');
      }
      vertexLines.push('vFloraWorldPos = floraWp.xyz;');

      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', commonDecl.join('\n'))
        .replace('#include <begin_vertex>', vertexLines.join('\n'));

      const fragCommon = [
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
      ];
      if (isDoubleSideFoliage) {
        fragCommon.push('varying vec3 vFoliageViewUp;');
      }

      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', fragCommon.join('\n'))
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

      if (isDoubleSideFoliage) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <normal_fragment_maps>',
          [
            '#include <normal_fragment_maps>',
            'vec3 foliageViewUp = normalize( vFoliageViewUp );',
            'float foliageUpDot = dot( normal, foliageViewUp );',
            'if ( foliageUpDot < 0.28 ) {',
            '  normal = normalize( normal + foliageViewUp * ( 0.52 - foliageUpDot ) );',
            '}',
          ].join('\n'),
        );
      }
    };

    this.windMaterials.push(material);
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
        mesh.boundingSphere.radius += 1.8;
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
