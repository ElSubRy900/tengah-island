import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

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
