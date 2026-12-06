import * as THREE from 'three';
import {
  mergeGeometries,
  mergeVertices,
} from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface SafeMergeOptions {
  keepUv?: boolean;
  keepColor?: boolean;
  keepFlutter?: boolean;
}

export function safeMergeGeometries(
  parts: readonly THREE.BufferGeometry[],
  options: SafeMergeOptions = {},
): THREE.BufferGeometry {
  if (parts.length === 0) {
    throw new Error('safeMergeGeometries requires at least one BufferGeometry part.');
  }

  const keepUv = options.keepUv ?? false;
  const keepColor = options.keepColor ?? false;
  const keepFlutter = options.keepFlutter ?? false;
  const normalized: THREE.BufferGeometry[] = [];

  try {
    for (let i = 0; i < parts.length; i += 1) {
      const src = parts[i];
      const geo = src.index ? src.toNonIndexed() : src.clone();

      if (!geo.getAttribute('normal')) {
        geo.computeVertexNormals();
      }

      const posAttr = geo.getAttribute('position');
      const count = posAttr.count;

      if (keepUv) {
        if (!geo.getAttribute('uv')) {
          geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
        }
      } else if (geo.getAttribute('uv')) {
        geo.deleteAttribute('uv');
      }

      if (keepColor) {
        if (!geo.getAttribute('color')) {
          const colors = new Float32Array(count * 3);
          colors.fill(1);
          geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
        }
      } else if (geo.getAttribute('color')) {
        geo.deleteAttribute('color');
      }

      if (keepFlutter) {
        if (!geo.getAttribute('aFlutter')) {
          geo.setAttribute(
            'aFlutter',
            new THREE.Float32BufferAttribute(new Float32Array(count), 1),
          );
        }
      } else if (geo.getAttribute('aFlutter')) {
        geo.deleteAttribute('aFlutter');
      }

      for (const attrName of Object.keys(geo.attributes)) {
        if (
          attrName !== 'position' &&
          attrName !== 'normal' &&
          !(keepUv && attrName === 'uv') &&
          !(keepColor && attrName === 'color') &&
          !(keepFlutter && attrName === 'aFlutter')
        ) {
          geo.deleteAttribute(attrName);
        }
      }

      normalized.push(geo);
    }

    const merged = mergeGeometries(normalized, false);
    if (!merged) {
      throw new Error('BufferGeometryUtils.mergeGeometries returned null.');
    }
    return merged;
  } finally {
    for (let i = 0; i < normalized.length; i += 1) {
      normalized[i].dispose();
    }
  }
}

export function applyVertexColorGradient(
  geometry: THREE.BufferGeometry,
  bottomHex: number,
  topHex: number,
  minY: number,
  maxY: number,
): THREE.BufferGeometry {
  const posAttr = geometry.getAttribute('position');
  const count = posAttr.count;
  const colors = new Float32Array(count * 3);

  const cBottom = new THREE.Color(bottomHex);
  const cTop = new THREE.Color(topHex);
  const temp = new THREE.Color();
  const invSpan = 1 / Math.max(1e-4, maxY - minY);

  for (let i = 0; i < count; i += 1) {
    const t = THREE.MathUtils.clamp((posAttr.getY(i) - minY) * invSpan, 0, 1);
    temp.copy(cBottom).lerp(cTop, t);
    colors[i * 3] = temp.r;
    colors[i * 3 + 1] = temp.g;
    colors[i * 3 + 2] = temp.b;
  }

  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geometry;
}

export function applyConstantVertexColor(
  geometry: THREE.BufferGeometry,
  hex: number,
): THREE.BufferGeometry {
  const posAttr = geometry.getAttribute('position');
  const count = posAttr.count;
  const colors = new Float32Array(count * 3);
  const c = new THREE.Color(hex);

  for (let i = 0; i < count; i += 1) {
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }

  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geometry;
}

export function applyConstantFlutter(
  geometry: THREE.BufferGeometry,
  value: number,
): THREE.BufferGeometry {
  const posAttr = geometry.getAttribute('position');
  const flutter = new Float32Array(posAttr.count);
  flutter.fill(value);
  geometry.setAttribute('aFlutter', new THREE.Float32BufferAttribute(flutter, 1));
  return geometry;
}

function hash3D(ix: number, iy: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iy * 311.7 + iz * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function noise3D(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;

  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const n000 = hash3D(ix, iy, iz);
  const n100 = hash3D(ix + 1, iy, iz);
  const n010 = hash3D(ix, iy + 1, iz);
  const n110 = hash3D(ix + 1, iy + 1, iz);
  const n001 = hash3D(ix, iy, iz + 1);
  const n101 = hash3D(ix + 1, iy, iz + 1);
  const n011 = hash3D(ix, iy + 1, iz + 1);
  const n111 = hash3D(ix + 1, iy + 1, iz + 1);

  const nx00 = n000 + (n100 - n000) * ux;
  const nx10 = n010 + (n110 - n010) * ux;
  const nx01 = n001 + (n101 - n001) * ux;
  const nx11 = n011 + (n111 - n011) * ux;

  const nxy0 = nx00 + (nx10 - nx00) * uy;
  const nxy1 = nx01 + (nx11 - nx01) * uy;

  return nxy0 + (nxy1 - nxy0) * uz;
}

function fbm3D(x: number, y: number, z: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = 1;
  for (let i = 0; i < octaves; i += 1) {
    sum += amp * noise3D(x * freq, y * freq, z * freq);
    norm += amp;
    amp *= 0.5;
    freq *= 2.04;
  }
  return sum / norm;
}

function smoothstepScalar(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Sculpted subdivided granite boulder with smooth continuous vertex normals,
 * multi-octave 3D rock noise & terraced strata, seamless dominant-axis UVs,
 * and vertex colors blending dark wet base -> warm granite -> upward moss (normal.y > 0.55).
 */
export function createSculptedMossyBoulderGeometry(options?: {
  seed?: number;
  mossStrength?: number;
}): THREE.BufferGeometry {
  const seed = options?.seed ?? 1.7;
  const mossStrength = options?.mossStrength ?? 0.9;

  const raw = new THREE.IcosahedronGeometry(1, 3);
  raw.deleteAttribute('uv');
  raw.deleteAttribute('normal');

  const welded = mergeVertices(raw, 1e-4);
  raw.dispose();

  const wPos = welded.getAttribute('position') as THREE.BufferAttribute;
  let minY = Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < wPos.count; i += 1) {
    const vx = wPos.getX(i);
    const vy = wPos.getY(i);
    const vz = wPos.getZ(i);
    const len = Math.hypot(vx, vy, vz) || 1;
    const ux = vx / len;
    const uy = vy / len;
    const uz = vz / len;

    const oct1 = fbm3D(ux * 1.45 + seed, uy * 1.45, uz * 1.45, 3) * 2 - 1;
    const oct2 = fbm3D(ux * 3.1 - seed * 0.7, uy * 3.6 + 4.1, uz * 3.1, 2) * 2 - 1;
    const ridge = 1.0 - Math.abs(oct2);
    const strataPhase = uy * 3.4 + oct1 * 0.85;
    const terrace =
      Math.sin(strataPhase * Math.PI) * 0.048 +
      Math.sin(strataPhase * Math.PI * 2.0) * 0.018;
    const bottomCompress =
      uy < -0.35 ? 1.0 - Math.min(0.28, (-0.35 - uy) * 0.42) : 1.0;

    const r = THREE.MathUtils.clamp(
      0.88 + oct1 * 0.22 + (ridge - 0.5) * 0.14 + terrace,
      0.62,
      1.24,
    );

    const px = ux * r * 1.06;
    const py = uy * r * 0.88 * bottomCompress;
    const pz = uz * r * 0.96;

    wPos.setXYZ(i, px, py, pz);
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  }

  welded.computeVertexNormals();
  const geo = welded.toNonIndexed();
  welded.dispose();

  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
  const normAttr = geo.getAttribute('normal') as THREE.BufferAttribute;
  const vCount = posAttr.count;

  const uvs = new Float32Array(vCount * 2);
  const colors = new Float32Array(vCount * 3);

  const uvScale = 0.62;
  for (let i = 0; i + 2 < vCount; i += 3) {
    const anx = Math.abs(
      (normAttr.getX(i) + normAttr.getX(i + 1) + normAttr.getX(i + 2)) / 3,
    );
    const any = Math.abs(
      (normAttr.getY(i) + normAttr.getY(i + 1) + normAttr.getY(i + 2)) / 3,
    );
    const anz = Math.abs(
      (normAttr.getZ(i) + normAttr.getZ(i + 1) + normAttr.getZ(i + 2)) / 3,
    );

    for (let k = 0; k < 3; k += 1) {
      const idx = i + k;
      const x = posAttr.getX(idx);
      const y = posAttr.getY(idx);
      const z = posAttr.getZ(idx);

      if (any >= anx && any >= anz) {
        uvs[idx * 2] = x * uvScale + 0.5;
        uvs[idx * 2 + 1] = z * uvScale + 0.5;
      } else if (anx >= anz) {
        uvs[idx * 2] = z * uvScale + 0.5;
        uvs[idx * 2 + 1] = y * uvScale + 0.5;
      } else {
        uvs[idx * 2] = x * uvScale + 0.5;
        uvs[idx * 2 + 1] = y * uvScale + 0.5;
      }
    }
  }

  const invSpanY = 1 / Math.max(1e-4, maxY - minY);
  const cWetBase = new THREE.Color(0x626661);
  const cGraniteMid = new THREE.Color(0xeae5dc);
  const cGraniteLight = new THREE.Color(0xfaf7f0);
  const cMossDeep = new THREE.Color(0x5c803d);
  const cMossLush = new THREE.Color(0x7aa04c);
  const col = new THREE.Color();
  const mossCol = new THREE.Color();

  for (let i = 0; i < vCount; i += 1) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    const ny = normAttr.getY(i);

    const rad = Math.hypot(x, y, z);
    const hNorm = THREE.MathUtils.clamp((y - minY) * invSpanY, 0, 1);
    const patch = fbm3D(x * 2.2 + 7.3 + seed, y * 2.2, z * 2.2 - 3.1, 2);
    const ao = THREE.MathUtils.clamp(0.84 + (rad - 0.72) * 0.45, 0.84, 1.05);

    col.copy(cWetBase).lerp(cGraniteMid, smoothstepScalar(0.06, 0.42, hNorm));
    col.lerp(
      cGraniteLight,
      smoothstepScalar(0.45, 0.88, patch * 0.65 + hNorm * 0.35) * 0.45,
    );
    col.multiplyScalar(ao);

    const mossUp = smoothstepScalar(0.55, 0.84, ny);
    const mossAboveWater = smoothstepScalar(0.24, 0.5, hNorm);
    const mossPatch = smoothstepScalar(0.26, 0.72, patch + (ny - 0.55) * 0.55);
    const mossMask = mossUp * mossAboveWater * mossPatch * mossStrength;

    if (mossMask > 0.001) {
      mossCol.copy(cMossDeep).lerp(cMossLush, patch);
      col.lerp(mossCol, mossMask);
    }

    colors[i * 3] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;
  }

  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geo;
}

/**
 * Projects rock diffuse + roughness maps via seamless 3-axis object-space triplanar blending
 * so sculpted boulders show zero UV seam lines or stretching across any rock face.
 */
export function applyBoulderTriplanarShader(
  material: THREE.MeshStandardMaterial,
): void {
  material.customProgramCacheKey = (): string => 'tengah-boulder-triplanar-v1';
  material.onBeforeCompile = (shader): void => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        [
          '#include <common>',
          'varying vec3 vTriPos;',
          'varying vec3 vTriNorm;',
        ].join('\n'),
      )
      .replace(
        '#include <begin_vertex>',
        [
          '#include <begin_vertex>',
          'vTriPos = position * 0.58;',
          'vTriNorm = normalize( normal );',
        ].join('\n'),
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        [
          '#include <common>',
          'varying vec3 vTriPos;',
          'varying vec3 vTriNorm;',
        ].join('\n'),
      )
      .replace(
        '#include <map_fragment>',
        [
          '#ifdef USE_MAP',
          '  vec3 triW = pow( abs( normalize( vTriNorm ) ), vec3( 4.0 ) );',
          '  triW /= max( triW.x + triW.y + triW.z, 0.0001 );',
          '  vec4 triX = texture2D( map, vTriPos.zy );',
          '  vec4 triY = texture2D( map, vTriPos.xz );',
          '  vec4 triZ = texture2D( map, vTriPos.xy );',
          '  vec4 sampledDiffuseColor = triX * triW.x + triY * triW.y + triZ * triW.z;',
          '  diffuseColor *= sampledDiffuseColor;',
          '#endif',
        ].join('\n'),
      )
      .replace(
        '#include <roughnessmap_fragment>',
        [
          'float roughnessFactor = roughness;',
          '#ifdef USE_ROUGHNESSMAP',
          '  vec3 rTriW = pow( abs( normalize( vTriNorm ) ), vec3( 4.0 ) );',
          '  rTriW /= max( rTriW.x + rTriW.y + rTriW.z, 0.0001 );',
          '  float rX = texture2D( roughnessMap, vTriPos.zy ).g;',
          '  float rY = texture2D( roughnessMap, vTriPos.xz ).g;',
          '  float rZ = texture2D( roughnessMap, vTriPos.xy ).g;',
          '  roughnessFactor *= ( rX * rTriW.x + rY * rTriW.y + rZ * rTriW.z );',
          '#endif',
        ].join('\n'),
      );
  };
}

/**
 * Framed coastal cargo crate centered at (0,0,0), outer span 0.86 x 0.80 x 0.86.
 * Proud edge rails, corner posts, and diagonal face battens eliminate Z-fighting.
 */
export function createFramedCrateGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const track = <T extends THREE.BufferGeometry>(g: T): T => {
    parts.push(g);
    return g;
  };

  // Recessed timber core
  track(new THREE.BoxGeometry(0.79, 0.74, 0.79));

  // 4 corner vertical posts
  for (const sx of [-1, 1] as const) {
    for (const sz of [-1, 1] as const) {
      const post = track(new THREE.BoxGeometry(0.085, 0.8, 0.085));
      post.translate(sx * 0.388, 0, sz * 0.388);
    }
  }

  // Top & bottom perimeter frame rails along X and Z
  for (const sy of [-1, 1] as const) {
    for (const sz of [-1, 1] as const) {
      const railX = track(new THREE.BoxGeometry(0.76, 0.075, 0.065));
      railX.translate(0, sy * 0.362, sz * 0.398);
    }
    for (const sx of [-1, 1] as const) {
      const railZ = track(new THREE.BoxGeometry(0.065, 0.075, 0.76));
      railZ.translate(sx * 0.398, sy * 0.362, 0);
    }
  }

  // Diagonal cross-braces proud of the recessed face panels
  for (const sz of [-1, 1] as const) {
    const brace = track(new THREE.BoxGeometry(0.92, 0.068, 0.028));
    brace.rotateZ(sz > 0 ? 0.74 : -0.74);
    brace.translate(0, 0, sz * 0.405);
  }
  for (const sx of [-1, 1] as const) {
    const brace = track(new THREE.BoxGeometry(0.028, 0.068, 0.92));
    brace.rotateX(sx > 0 ? -0.74 : 0.74);
    brace.translate(sx * 0.405, 0, 0);
  }

  try {
    return safeMergeGeometries(parts, { keepUv: true });
  } finally {
    for (let i = 0; i < parts.length; i += 1) {
      parts[i].dispose();
    }
  }
}

/**
 * Ribbed coastal steel drum centered at (0,0,0), outer height 0.88, diameter ~0.58.
 */
export function createSteelDrumGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const track = <T extends THREE.BufferGeometry>(g: T): T => {
    parts.push(g);
    return g;
  };

  track(new THREE.CylinderGeometry(0.28, 0.28, 0.86, 12));

  // Top & bottom chime rims
  for (const yOff of [-0.422, 0.422]) {
    const rim = track(new THREE.TorusGeometry(0.282, 0.017, 6, 12));
    rim.rotateX(Math.PI / 2);
    rim.translate(0, yOff, 0);
  }

  // Twin rolled rolling-hoops around waist
  for (const yOff of [-0.15, 0.15]) {
    const hoop = track(new THREE.TorusGeometry(0.286, 0.018, 6, 12));
    hoop.rotateX(Math.PI / 2);
    hoop.translate(0, yOff, 0);
  }

  // Top bung plug
  const bung = track(new THREE.CylinderGeometry(0.032, 0.032, 0.024, 8));
  bung.translate(0.13, 0.44, 0.06);

  try {
    return safeMergeGeometries(parts, { keepUv: false });
  } finally {
    for (let i = 0; i < parts.length; i += 1) {
      parts[i].dispose();
    }
  }
}

export function pushTransformedPart(
  bucket: THREE.BufferGeometry[],
  source: THREE.BufferGeometry,
  matrix: THREE.Matrix4,
  colorHex?: number,
): void {
  const clone = source.index ? source.toNonIndexed() : source.clone();
  clone.applyMatrix4(matrix);
  if (colorHex !== undefined) {
    applyConstantVertexColor(clone, colorHex);
  }
  bucket.push(clone);
}

export function mergeAndDisposeParts(
  parts: THREE.BufferGeometry[],
  options: SafeMergeOptions = {},
): THREE.BufferGeometry {
  try {
    return safeMergeGeometries(parts, options);
  } finally {
    for (let i = 0; i < parts.length; i += 1) {
      parts[i].dispose();
    }
    parts.length = 0;
  }
}
