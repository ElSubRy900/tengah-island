#!/usr/bin/env node
/**
 * Downloads real photo-scanned CC0 nature 3D models & terrain textures from Poly Haven's API,
 * composes embedded RGBA alpha foliage atlases with RGB edge bleeding (zero black halos),
 * clusters high-poly scanned canopies onto balanced 3D cards, simplifies via MeshoptSimplifier,
 * biases foliage vertex normals upward to prevent dark DoubleSide faces, and writes compact
 * self-contained .glb and .jpg files into public/.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, simplify, weld } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_MODELS_DIR = path.join(ROOT_DIR, 'public', 'models', 'nature');
const OUT_TEXTURES_DIR = path.join(ROOT_DIR, 'public', 'textures');
const CACHE_DIR = '/tmp/tengah-polyhaven-cache';
const USER_AGENT = 'TengahIslandAssetTool/1.0';

function createPrng(seedInit) {
  let s = seedInit >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

async function fetchJson(url) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} for ${url}`);
      }
      return await res.json();
    } catch (err) {
      if (attempt === 2) throw err;
      await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
    }
  }
  throw new Error(`Failed JSON fetch: ${url}`);
}

async function downloadCached(url, localPath) {
  try {
    const stat = await fs.stat(localPath);
    if (stat.size > 0) {
      return localPath;
    }
  } catch {
    // Miss — download below
  }
  await fs.mkdir(path.dirname(localPath), { recursive: true });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} for ${url}`);
      }
      const arrBuf = await res.arrayBuffer();
      await fs.writeFile(localPath, Buffer.from(arrBuf));
      return localPath;
    } catch (err) {
      if (attempt === 2) throw err;
      await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
    }
  }
  throw new Error(`Failed download: ${url}`);
}

async function downloadPolyHavenGltf(assetId) {
  const assetCache = path.join(CACHE_DIR, assetId);
  const filesJsonPath = path.join(assetCache, 'files.json');
  let files;
  try {
    files = JSON.parse(await fs.readFile(filesJsonPath, 'utf8'));
  } catch {
    files = await fetchJson(`https://api.polyhaven.com/files/${assetId}`);
    await fs.mkdir(assetCache, { recursive: true });
    await fs.writeFile(filesJsonPath, JSON.stringify(files), 'utf8');
  }

  const gltfEntry = files?.gltf?.['1k']?.gltf;
  if (!gltfEntry?.url) {
    throw new Error(`Asset ${assetId} missing gltf.1k.gltf`);
  }

  const gltfDir = path.join(assetCache, 'gltf1k');
  const gltfFilename = path.basename(new URL(gltfEntry.url).pathname);
  const gltfLocalPath = path.join(gltfDir, gltfFilename);
  await downloadCached(gltfEntry.url, gltfLocalPath);

  const include = gltfEntry.include ?? {};
  const entries = Object.entries(include);
  await Promise.all(
    entries.map(([relPath, info]) =>
      downloadCached(info.url, path.join(gltfDir, relPath)),
    ),
  );

  return { files, gltfPath: gltfLocalPath, cacheDir: assetCache };
}

/**
 * Dilates nearest opaque pixel RGB values outward into transparent texels (alpha < 128)
 * so WebGL bilinear filtering & mipmaps never bleed black/brown edges onto leaves.
 */
function bleedTransparentRgb(rgba, width, height, passes = 10) {
  const total = width * height;
  let filled = new Uint8Array(total);
  for (let i = 0; i < total; i += 1) {
    if (rgba[i * 4 + 3] >= 128) {
      filled[i] = 1;
    }
  }

  // Fallback leaf green in case image had any isolated transparent island far from opaque pixels
  let nextFilled = new Uint8Array(total);
  for (let pass = 0; pass < passes; pass += 1) {
    nextFilled.set(filled);
    let changed = 0;
    for (let y = 0; y < height; y += 1) {
      const yMin = y > 0 ? y - 1 : 0;
      const yMax = y < height - 1 ? y + 1 : height - 1;
      for (let x = 0; x < width; x += 1) {
        const idx = y * width + x;
        if (filled[idx]) continue;

        const xMin = x > 0 ? x - 1 : 0;
        const xMax = x < width - 1 ? x + 1 : width - 1;
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let cnt = 0;
        for (let ny = yMin; ny <= yMax; ny += 1) {
          const row = ny * width;
          for (let nx = xMin; nx <= xMax; nx += 1) {
            const nIdx = row + nx;
            if (filled[nIdx]) {
              const p = nIdx * 4;
              sr += rgba[p];
              sg += rgba[p + 1];
              sb += rgba[p + 2];
              cnt += 1;
            }
          }
        }
        if (cnt > 0) {
          const p = idx * 4;
          rgba[p] = Math.round(sr / cnt);
          rgba[p + 1] = Math.round(sg / cnt);
          rgba[p + 2] = Math.round(sb / cnt);
          nextFilled[idx] = 1;
          changed += 1;
        }
      }
    }
    const tmp = filled;
    filled = nextFilled;
    nextFilled = tmp;
    if (changed === 0) break;
  }

  for (let i = 0; i < total; i += 1) {
    if (!filled[i]) {
      const p = i * 4;
      rgba[p] = 72;
      rgba[p + 1] = 104;
      rgba[p + 2] = 48;
    }
  }
}

async function composeRgbaAlphaTexture(diffusePath, alphaPath, outSize = 512) {
  const diffRaw = await sharp(diffusePath)
    .resize(outSize, outSize, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer();

  const alphaRaw = await sharp(alphaPath)
    .resize(outSize, outSize, { fit: 'fill' })
    .greyscale()
    .raw({ depth: 'uchar' })
    .toBuffer();

  const total = outSize * outSize;
  const rgba = new Uint8Array(total * 4);
  for (let i = 0; i < total; i += 1) {
    rgba[i * 4] = Math.min(255, Math.round(diffRaw[i * 3] * 1.16 + 6));
    rgba[i * 4 + 1] = Math.min(255, Math.round(diffRaw[i * 3 + 1] * 1.18 + 8));
    rgba[i * 4 + 2] = Math.min(255, Math.round(diffRaw[i * 3 + 2] * 1.12 + 4));
    rgba[i * 4 + 3] = alphaRaw[i];
  }

  bleedTransparentRgb(rgba, outSize, outSize, 10);

  const pngBuf = await sharp(Buffer.from(rgba), {
    raw: { width: outSize, height: outSize, channels: 4 },
  })
    .png({ compressionLevel: 9 })
    .toBuffer();

  return new Uint8Array(pngBuf);
}

async function resizeJpeg(srcPathOrBuf, size = 512, quality = 82) {
  const out = await sharp(srcPathOrBuf)
    .resize(size, size, { fit: 'fill' })
    .jpeg({ quality, mozjpeg: false })
    .toBuffer();
  return new Uint8Array(out);
}

function measurePrimitiveArea(prim) {
  const pos = prim.getAttribute('POSITION')?.getArray();
  const idx = prim.getIndices()?.getArray();
  if (!pos) return 0;
  let area = 0;
  const count = idx ? idx.length : Math.floor(pos.length / 3);
  for (let i = 0; i + 2 < count; i += 3) {
    const ia = (idx ? idx[i] : i) * 3;
    const ib = (idx ? idx[i + 1] : i + 1) * 3;
    const ic = (idx ? idx[i + 2] : i + 2) * 3;
    const ux = pos[ib] - pos[ia];
    const uy = pos[ib + 1] - pos[ia + 1];
    const uz = pos[ib + 2] - pos[ia + 2];
    const vx = pos[ic] - pos[ia];
    const vy = pos[ic + 1] - pos[ia + 1];
    const vz = pos[ic + 2] - pos[ia + 2];
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    area += 0.5 * Math.hypot(cx, cy, cz);
  }
  return area;
}

function measureDocStats(doc) {
  let tris = 0;
  let verts = 0;
  let area = 0;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const posAttr = prim.getAttribute('POSITION');
      const idxAttr = prim.getIndices();
      if (!posAttr) continue;
      const pos = posAttr.getArray();
      verts += posAttr.getCount();
      tris += idxAttr ? Math.floor(idxAttr.getCount() / 3) : Math.floor(posAttr.getCount() / 3);
      area += measurePrimitiveArea(prim);
      for (let i = 0; i < pos.length; i += 3) {
        const x = pos[i];
        const y = pos[i + 1];
        const z = pos[i + 2];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
    }
  }

  return {
    tris,
    verts,
    area,
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    dims: [maxX - minX, maxY - minY, maxZ - minZ],
  };
}

function mat4Multiply(out, a, b) {
  for (let c = 0; c < 4; c += 1) {
    const b0 = b[c * 4];
    const b1 = b[c * 4 + 1];
    const b2 = b[c * 4 + 2];
    const b3 = b[c * 4 + 3];
    out[c * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

function getNodeLocalMatrix(node) {
  const m = node.getMatrix();
  if (m) return Array.from(m);
  const t = node.getTranslation() ?? [0, 0, 0];
  const r = node.getRotation() ?? [0, 0, 0, 1];
  const s = node.getScale() ?? [1, 1, 1];
  const [x, y, z, w] = r;
  const x2 = x + x;
  const y2 = y + y;
  const z2 = z + z;
  const xx = x * x2;
  const xy = x * y2;
  const xz = x * z2;
  const yy = y * y2;
  const yz = y * z2;
  const zz = z * z2;
  const wx = w * x2;
  const wy = w * y2;
  const wz = w * z2;
  const [sx, sy, sz] = s;
  return [
    (1 - (yy + zz)) * sx,
    (xy + wz) * sx,
    (xz - wy) * sx,
    0,
    (xy - wz) * sy,
    (1 - (xx + zz)) * sy,
    (yz + wx) * sy,
    0,
    (xz + wy) * sz,
    (yz - wx) * sz,
    (1 - (xx + yy)) * sz,
    0,
    t[0],
    t[1],
    t[2],
    1,
  ];
}

function isIdentityMatrix(m) {
  const id = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  for (let i = 0; i < 16; i += 1) {
    if (Math.abs(m[i] - id[i]) > 1e-6) return false;
  }
  return true;
}

function bakeAllNodeTransforms(doc) {
  const visit = (node, parentMat) => {
    const local = getNodeLocalMatrix(node);
    const world = new Array(16);
    mat4Multiply(world, parentMat, local);

    const mesh = node.getMesh();
    if (mesh && !isIdentityMatrix(world)) {
      for (const prim of mesh.listPrimitives()) {
        const posAttr = prim.getAttribute('POSITION');
        if (posAttr) {
          const arr = posAttr.getArray();
          const out = new Float32Array(arr.length);
          for (let i = 0; i < arr.length; i += 3) {
            const vx = arr[i];
            const vy = arr[i + 1];
            const vz = arr[i + 2];
            out[i] = world[0] * vx + world[4] * vy + world[8] * vz + world[12];
            out[i + 1] = world[1] * vx + world[5] * vy + world[9] * vz + world[13];
            out[i + 2] = world[2] * vx + world[6] * vy + world[10] * vz + world[14];
          }
          posAttr.setArray(out);
        }
        const normAttr = prim.getAttribute('NORMAL');
        if (normAttr) {
          const arr = normAttr.getArray();
          const out = new Float32Array(arr.length);
          for (let i = 0; i < arr.length; i += 3) {
            const nx = arr[i];
            const ny = arr[i + 1];
            const nz = arr[i + 2];
            const tx = world[0] * nx + world[4] * ny + world[8] * nz;
            const ty = world[1] * nx + world[5] * ny + world[9] * nz;
            const tz = world[2] * nx + world[6] * ny + world[10] * nz;
            const len = Math.hypot(tx, ty, tz) || 1;
            out[i] = tx / len;
            out[i + 1] = ty / len;
            out[i + 2] = tz / len;
          }
          normAttr.setArray(out);
        }
      }
    }

    node.setTranslation([0, 0, 0]);
    node.setRotation([0, 0, 0, 1]);
    node.setScale([1, 1, 1]);

    for (const child of node.listChildren()) {
      visit(child, world);
    }
  };

  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  for (const scene of doc.getRoot().listScenes()) {
    for (const child of scene.listChildren()) {
      visit(child, identity);
    }
  }
}

function normalizeDocBounds(doc, { targetHeight, targetMaxHoriz, centerFromBottomBandHeight = 0 }) {
  const stats = measureDocStats(doc);
  let centerX = (stats.min[0] + stats.max[0]) * 0.5;
  let centerZ = (stats.min[2] + stats.max[2]) * 0.5;

  if (centerFromBottomBandHeight > 0) {
    let sx = 0;
    let sz = 0;
    let cnt = 0;
    const cutoffY = stats.min[1] + centerFromBottomBandHeight;
    for (const mesh of doc.getRoot().listMeshes()) {
      for (const prim of mesh.listPrimitives()) {
        const pos = prim.getAttribute('POSITION')?.getArray();
        if (!pos) continue;
        for (let i = 0; i < pos.length; i += 3) {
          if (pos[i + 1] <= cutoffY) {
            sx += pos[i];
            sz += pos[i + 2];
            cnt += 1;
          }
        }
      }
    }
    if (cnt > 0) {
      centerX = sx / cnt;
      centerZ = sz / cnt;
    }
  }

  let scale = 1;
  if (targetHeight && stats.dims[1] > 1e-5) {
    scale = targetHeight / stats.dims[1];
  } else if (targetMaxHoriz) {
    const horiz = Math.max(stats.dims[0], stats.dims[2], 1e-5);
    scale = targetMaxHoriz / horiz;
  }

  const baseMinY = stats.min[1];
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const posAttr = prim.getAttribute('POSITION');
      if (!posAttr) continue;
      const pos = posAttr.getArray();
      const out = new Float32Array(pos.length);
      for (let i = 0; i < pos.length; i += 3) {
        out[i] = (pos[i] - centerX) * scale;
        out[i + 1] = (pos[i + 1] - baseMinY) * scale;
        out[i + 2] = (pos[i + 2] - centerZ) * scale;
      }
      posAttr.setArray(out);
    }
  }
}

function biasFoliageNormals(prim, mode = 'upward') {
  const pos = prim.getAttribute('POSITION')?.getArray();
  const normAttr = prim.getAttribute('NORMAL');
  if (!pos || !normAttr) return;
  const norm = normAttr.getArray();
  const out = new Float32Array(norm.length);

  let cx = 0;
  let cy = 0;
  let cz = 0;
  if (mode === 'canopy') {
    const vCnt = Math.floor(pos.length / 3);
    for (let i = 0; i < pos.length; i += 3) {
      cx += pos[i];
      cy += pos[i + 1];
      cz += pos[i + 2];
    }
    if (vCnt > 0) {
      cx /= vCnt;
      cy /= vCnt;
      cz /= vCnt;
    }
  }

  for (let i = 0; i < norm.length; i += 3) {
    if (mode === 'canopy') {
      const dx = pos[i] - cx;
      const dy = pos[i + 1] - cy;
      const dz = pos[i + 2] - cz;
      const dLen = Math.hypot(dx, dy, dz) || 1;
      const bx = (dx / dLen) * 0.65;
      const by = (dy / dLen) * 0.65 + 0.78;
      const bz = (dz / dLen) * 0.65;
      const len = Math.hypot(bx, by, bz) || 1;
      out[i] = bx / len;
      out[i + 1] = by / len;
      out[i + 2] = bz / len;
    } else {
      let nx = norm[i] * 0.45;
      let ny = norm[i + 1] * 0.45 + 0.55;
      let nz = norm[i + 2] * 0.45;
      const preLen = Math.hypot(nx, ny, nz) || 1;
      nx /= preLen;
      ny /= preLen;
      nz /= preLen;
      if (ny < 0.42) ny = 0.42;
      const len = Math.hypot(nx, ny, nz) || 1;
      out[i] = nx / len;
      out[i + 1] = ny / len;
      out[i + 2] = nz / len;
    }
  }

  normAttr.setArray(out);
}

function keepOnlySingleNode(doc, keepName) {
  const nodes = doc.getRoot().listNodes();
  const kept = nodes.find((n) => n.getName() === keepName);
  if (!kept) {
    throw new Error(`Node "${keepName}" not found in [${nodes.map((n) => n.getName()).join(', ')}]`);
  }
  for (const scene of doc.getRoot().listScenes()) {
    for (const child of [...scene.listChildren()]) {
      if (child !== kept) {
        scene.removeChild(child);
      }
    }
  }
  for (const n of nodes) {
    if (n !== kept) {
      n.dispose();
    }
  }
  return kept;
}

async function isolateAndSimplifyPrimitive(prim, targetTris, weldTol = 0.0002) {
  const tempDoc = new Document();
  const buf = tempDoc.createBuffer();
  const mat = tempDoc.createMaterial('temp');
  const tempPrim = tempDoc.createPrimitive().setMaterial(mat);

  for (const semantic of ['POSITION', 'NORMAL', 'TEXCOORD_0']) {
    const srcAttr = prim.getAttribute(semantic);
    if (!srcAttr) continue;
    const copy = srcAttr.getArray().slice();
    const acc = tempDoc
      .createAccessor()
      .setType(srcAttr.getType())
      .setArray(copy)
      .setBuffer(buf);
    tempPrim.setAttribute(semantic, acc);
  }

  const srcIdx = prim.getIndices();
  if (srcIdx) {
    const copyIdx = new Uint32Array(srcIdx.getArray());
    const idxAcc = tempDoc
      .createAccessor()
      .setType('SCALAR')
      .setArray(copyIdx)
      .setBuffer(buf);
    tempPrim.setIndices(idxAcc);
  }

  const tempMesh = tempDoc.createMesh('temp').addPrimitive(tempPrim);
  const tempNode = tempDoc.createNode('temp').setMesh(tempMesh);
  tempDoc.createScene('scene').addChild(tempNode);

  await tempDoc.transform(weld({ tolerance: weldTol }));

  for (let pass = 0; pass < 3; pass += 1) {
    const stats = measureDocStats(tempDoc);
    if (stats.tris <= targetTris) break;
    const ratio = Math.max(0.004, Math.min(0.95, (targetTris / stats.tris) * 0.92));
    await tempDoc.transform(
      simplify({
        simplifier: MeshoptSimplifier,
        ratio,
        error: pass === 0 ? 0.025 : 0.05,
        lockBorder: false,
      }),
    );
  }

  await tempDoc.transform(prune());
  const outPrim = tempDoc.getRoot().listMeshes()[0].listPrimitives()[0];
  return {
    positions: new Float32Array(outPrim.getAttribute('POSITION').getArray()),
    normals: outPrim.getAttribute('NORMAL')
      ? new Float32Array(outPrim.getAttribute('NORMAL').getArray())
      : null,
    uvs: outPrim.getAttribute('TEXCOORD_0')
      ? new Float32Array(outPrim.getAttribute('TEXCOORD_0').getArray())
      : null,
    indices: outPrim.getIndices()
      ? new Uint32Array(outPrim.getIndices().getArray())
      : null,
  };
}

function buildLinearPrimitiveIntoDoc(doc, buf, mat, geoData, includeColors = null) {
  const prim = doc.createPrimitive().setMaterial(mat);
  prim.setAttribute(
    'POSITION',
    doc.createAccessor().setType('VEC3').setArray(geoData.positions).setBuffer(buf),
  );
  if (geoData.normals) {
    prim.setAttribute(
      'NORMAL',
      doc.createAccessor().setType('VEC3').setArray(geoData.normals).setBuffer(buf),
    );
  }
  if (geoData.uvs) {
    prim.setAttribute(
      'TEXCOORD_0',
      doc.createAccessor().setType('VEC2').setArray(geoData.uvs).setBuffer(buf),
    );
  }
  if (includeColors) {
    prim.setAttribute(
      'COLOR_0',
      doc.createAccessor().setType('VEC3').setArray(includeColors).setBuffer(buf),
    );
  }
  if (geoData.indices) {
    const useUint16 = geoData.positions.length / 3 < 65535;
    prim.setIndices(
      doc
        .createAccessor()
        .setType('SCALAR')
        .setArray(useUint16 ? new Uint16Array(geoData.indices) : geoData.indices)
        .setBuffer(buf),
    );
  }
  return prim;
}

/**
 * Finds connected triangle components on the huge Poly Haven branch mesh so we keep
 * only major structural boughs (~top limbs) and discard tens of thousands of 4-tri twiglets.
 */
function extractMajorBranchBoughs(branchPrim, maxRawTris = 135000) {
  const pos = branchPrim.getAttribute('POSITION').getArray();
  const norm = branchPrim.getAttribute('NORMAL')?.getArray();
  const uv = branchPrim.getAttribute('TEXCOORD_0')?.getArray();
  const idx = branchPrim.getIndices().getArray();
  const vertCount = Math.floor(pos.length / 3);
  const triCount = Math.floor(idx.length / 3);

  const parent = new Int32Array(vertCount);
  for (let i = 0; i < vertCount; i += 1) parent[i] = i;

  const find = (x) => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    while (parent[x] !== r) {
      const nxt = parent[x];
      parent[x] = r;
      x = nxt;
    }
    return r;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  // Spatial weld map (~2.5mm) so branch joints without shared index also connect
  const posBuckets = new Map();
  for (let i = 0; i < vertCount; i += 1) {
    const qx = Math.round(pos[i * 3] * 400);
    const qy = Math.round(pos[i * 3 + 1] * 400);
    const qz = Math.round(pos[i * 3 + 2] * 400);
    const key = `${qx},${qy},${qz}`;
    const prev = posBuckets.get(key);
    if (prev !== undefined) {
      union(prev, i);
    } else {
      posBuckets.set(key, i);
    }
  }

  for (let t = 0; t < triCount; t += 1) {
    const a = idx[t * 3];
    const b = idx[t * 3 + 1];
    const c = idx[t * 3 + 2];
    union(a, b);
    union(a, c);
  }

  const compTris = new Map();
  for (let t = 0; t < triCount; t += 1) {
    const root = find(idx[t * 3]);
    compTris.set(root, (compTris.get(root) ?? 0) + 1);
  }

  const sortedComps = Array.from(compTris.entries()).sort((a, b) => b[1] - a[1]);
  const keptRoots = new Set();
  let keptTriSum = 0;
  for (let i = 0; i < sortedComps.length && keptRoots.size < 22; i += 1) {
    const [root, cnt] = sortedComps[i];
    if (i >= 10 && cnt < 220) break;
    if (keptTriSum + cnt > maxRawTris && keptRoots.size >= 8) break;
    keptRoots.add(root);
    keptTriSum += cnt;
  }

  // Compact kept triangles and vertices
  const remap = new Int32Array(vertCount).fill(-1);
  const outPos = [];
  const outNorm = norm ? [] : null;
  const outUv = uv ? [] : null;
  const outIdx = [];
  let nextVert = 0;

  for (let t = 0; t < triCount; t += 1) {
    const a = idx[t * 3];
    if (!keptRoots.has(find(a))) continue;
    const triVerts = [a, idx[t * 3 + 1], idx[t * 3 + 2]];
    for (let k = 0; k < 3; k += 1) {
      const ov = triVerts[k];
      let nv = remap[ov];
      if (nv === -1) {
        nv = nextVert++;
        remap[ov] = nv;
        outPos.push(pos[ov * 3], pos[ov * 3 + 1], pos[ov * 3 + 2]);
        if (outNorm) outNorm.push(norm[ov * 3], norm[ov * 3 + 1], norm[ov * 3 + 2]);
        if (outUv) outUv.push(uv[ov * 2], uv[ov * 2 + 1]);
      }
      outIdx.push(nv);
    }
  }

  return {
    positions: new Float32Array(outPos),
    normals: outNorm ? new Float32Array(outNorm) : null,
    uvs: outUv ? new Float32Array(outUv) : null,
    indices: new Uint32Array(outIdx),
    componentCount: keptRoots.size,
  };
}

/**
 * Extracts real photo-scanned leaves from island_tree_01_leaves_diff + leaves_alpha,
 * adds forked twig stems sampled from branch diffuse, and composites ~72 rotated/scaled
 * photo leaf sprites into a crisp 512x512 RGBA leaf-cluster atlas (~62% opaque coverage).
 */
async function buildTreeLeafClusterAtlas(leavesDiffPath, leavesAlphaPath, branchDiffPath, outSize = 512) {
  const srcSize = 1024;
  const diffRaw = await sharp(leavesDiffPath)
    .resize(srcSize, srcSize, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer();
  const alphaRaw = await sharp(leavesAlphaPath)
    .resize(srcSize, srcSize, { fit: 'fill' })
    .greyscale()
    .raw({ depth: 'uchar' })
    .toBuffer();
  const branchSmall = await sharp(branchDiffPath)
    .resize(16, 16, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer();
  let twigR = 0;
  let twigG = 0;
  let twigB = 0;
  for (let i = 0; i < 256; i += 1) {
    twigR += branchSmall[i * 3];
    twigG += branchSmall[i * 3 + 1];
    twigB += branchSmall[i * 3 + 2];
  }
  twigR = Math.max(38, Math.round((twigR / 256) * 0.72));
  twigG = Math.max(32, Math.round((twigG / 256) * 0.72));
  twigB = Math.max(24, Math.round((twigB / 256) * 0.72));

  // Connected component detection on 256x256 downsampled alpha to crop the 8 real photo leaves
  const dSize = 256;
  const smallA = await sharp(alphaRaw, { raw: { width: srcSize, height: srcSize, channels: 1 } })
    .resize(dSize, dSize, { fit: 'fill' })
    .raw()
    .toBuffer();

  const visited = new Uint8Array(dSize * dSize);
  const boxes = [];
  for (let y = 0; y < dSize; y += 1) {
    for (let x = 0; x < dSize; x += 1) {
      const start = y * dSize + x;
      if (visited[start] || smallA[start] <= 40) continue;
      const stack = [x, y];
      visited[start] = 1;
      let mnx = x;
      let mxx = x;
      let mny = y;
      let mxy = y;
      let cnt = 0;
      while (stack.length > 0) {
        const cy = stack.pop();
        const cx = stack.pop();
        cnt += 1;
        if (cx < mnx) mnx = cx;
        if (cx > mxx) mxx = cx;
        if (cy < mny) mny = cy;
        if (cy > mxy) mxy = cy;
        for (let dy = -1; dy <= 1; dy += 1) {
          const ny = cy + dy;
          if (ny < 0 || ny >= dSize) continue;
          for (let dx = -1; dx <= 1; dx += 1) {
            const nx = cx + dx;
            if (nx < 0 || nx >= dSize) continue;
            const nIdx = ny * dSize + nx;
            if (!visited[nIdx] && smallA[nIdx] > 40) {
              visited[nIdx] = 1;
              stack.push(nx, ny);
            }
          }
        }
      }
      if (cnt >= 20) {
        const pad = 4;
        const x0 = Math.max(0, mnx * 4 - pad);
        const y0 = Math.max(0, mny * 4 - pad);
        const x1 = Math.min(srcSize, (mxx + 1) * 4 + pad);
        const y1 = Math.min(srcSize, (mxy + 1) * 4 + pad);
        boxes.push({ x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 });
      }
    }
  }

  if (boxes.length === 0) {
    throw new Error('Could not detect leaf sprites in island_tree_01_leaves_alpha');
  }

  // Extract straight-alpha sprites with mild exposure calibration so natural green shines under ACESFilmic
  const sprites = boxes.map((b) => {
    const buf = new Uint8Array(b.w * b.h * 4);
    for (let y = 0; y < b.h; y += 1) {
      const sy = b.y0 + y;
      for (let x = 0; x < b.w; x += 1) {
        const sx = b.x0 + x;
        const sIdx = sy * srcSize + sx;
        const dIdx = (y * b.w + x) * 4;
        // Boost shadows very gently so leaves aren't muddy dark olive
        buf[dIdx] = Math.min(255, Math.round(diffRaw[sIdx * 3] * 1.18 + 6));
        buf[dIdx + 1] = Math.min(255, Math.round(diffRaw[sIdx * 3 + 1] * 1.2 + 8));
        buf[dIdx + 2] = Math.min(255, Math.round(diffRaw[sIdx * 3 + 2] * 1.14 + 4));
        buf[dIdx + 3] = alphaRaw[sIdx];
      }
    }
    return { w: b.w, h: b.h, buf };
  });

  // Render organic forked twig skeleton using SVG into 512x512 RGBA base
  const rand = createPrng(90421);
  const cx = outSize * 0.5;
  const cy = outSize * 0.5;
  const twigColor = `rgb(${twigR},${twigG},${twigB})`;
  const twigPaths = [];
  for (let b = 0; b < 9; b += 1) {
    const ang = (b / 9) * Math.PI * 2 + (rand() - 0.5) * 0.35;
    const len1 = outSize * (0.19 + rand() * 0.14);
    const mx = cx + Math.cos(ang) * len1 * 0.55 + (rand() - 0.5) * 14;
    const my = cy + Math.sin(ang) * len1 * 0.55 + (rand() - 0.5) * 14;
    const ex = cx + Math.cos(ang) * len1;
    const ey = cy + Math.sin(ang) * len1;
    twigPaths.push(
      `<path d="M ${cx.toFixed(1)} ${cy.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}" stroke="${twigColor}" stroke-width="${(3.8 + rand() * 2.2).toFixed(1)}" stroke-linecap="round" fill="none"/>`,
    );
    for (let s = -1; s <= 1; s += 2) {
      const subA = ang + s * (0.45 + rand() * 0.35);
      const subLen = outSize * (0.1 + rand() * 0.08);
      const sx2 = ex + Math.cos(subA) * subLen;
      const sy2 = ey + Math.sin(subA) * subLen;
      twigPaths.push(
        `<line x1="${ex.toFixed(1)}" y1="${ey.toFixed(1)}" x2="${sx2.toFixed(1)}" y2="${sy2.toFixed(1)}" stroke="${twigColor}" stroke-width="2.4" stroke-linecap="round"/>`,
      );
    }
  }

  const svgStr = `<svg xmlns="http://www.w3.org/2000/svg" width="${outSize}" height="${outSize}" viewBox="0 0 ${outSize} ${outSize}">${twigPaths.join('')}</svg>`;
  const canvasRaw = new Uint8Array(
    await sharp(Buffer.from(svgStr)).ensureAlpha().raw().toBuffer(),
  );

  const blitSprite = (sp, destX, destY, scaleX, scaleY, angle, gain) => {
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const halfW = sp.w * 0.5 * Math.abs(scaleX);
    const halfH = sp.h * 0.5 * Math.abs(scaleY);
    const maxR = Math.ceil(Math.hypot(halfW, halfH)) + 2;
    const xMin = Math.max(2, Math.floor(destX - maxR));
    const xMax = Math.min(outSize - 3, Math.ceil(destX + maxR));
    const yMin = Math.max(2, Math.floor(destY - maxR));
    const yMax = Math.min(outSize - 3, Math.ceil(destY + maxR));

    const spHalfW = sp.w * 0.5;
    const spHalfH = sp.h * 0.5;

    for (let y = yMin; y <= yMax; y += 1) {
      const dy = y - destY;
      for (let x = xMin; x <= xMax; x += 1) {
        const dx = x - destX;
        const rx = (dx * cosA + dy * sinA) / scaleX + spHalfW;
        const ry = (-dx * sinA + dy * cosA) / scaleY + spHalfH;
        if (rx < 0 || rx >= sp.w - 1 || ry < 0 || ry >= sp.h - 1) continue;

        const ix = Math.floor(rx);
        const iy = Math.floor(ry);
        const fx = rx - ix;
        const fy = ry - iy;
        const i00 = (iy * sp.w + ix) * 4;
        const i10 = i00 + 4;
        const i01 = i00 + sp.w * 4;
        const i11 = i01 + 4;

        const w00 = (1 - fx) * (1 - fy);
        const w10 = fx * (1 - fy);
        const w01 = (1 - fx) * fy;
        const w11 = fx * fy;

        const sa =
          (sp.buf[i00 + 3] * w00 +
            sp.buf[i10 + 3] * w10 +
            sp.buf[i01 + 3] * w01 +
            sp.buf[i11 + 3] * w11) /
          255;
        if (sa <= 0.015) continue;

        const sr = Math.min(
          255,
          (sp.buf[i00] * w00 + sp.buf[i10] * w10 + sp.buf[i01] * w01 + sp.buf[i11] * w11) * gain,
        );
        const sg = Math.min(
          255,
          (sp.buf[i00 + 1] * w00 +
            sp.buf[i10 + 1] * w10 +
            sp.buf[i01 + 1] * w01 +
            sp.buf[i11 + 1] * w11) * gain,
        );
        const sb = Math.min(
          255,
          (sp.buf[i00 + 2] * w00 +
            sp.buf[i10 + 2] * w10 +
            sp.buf[i01 + 2] * w01 +
            sp.buf[i11 + 2] * w11) * gain,
        );

        const dIdx = (y * outSize + x) * 4;
        const da = canvasRaw[dIdx + 3] / 255;
        const outA = sa + da * (1 - sa);
        if (outA > 1e-4) {
          canvasRaw[dIdx] = Math.round((sr * sa + canvasRaw[dIdx] * da * (1 - sa)) / outA);
          canvasRaw[dIdx + 1] = Math.round(
            (sg * sa + canvasRaw[dIdx + 1] * da * (1 - sa)) / outA,
          );
          canvasRaw[dIdx + 2] = Math.round(
            (sb * sa + canvasRaw[dIdx + 2] * da * (1 - sa)) / outA,
          );
          canvasRaw[dIdx + 3] = Math.min(255, Math.round(outA * 255));
        }
      }
    }
  };

  // Layer concentric botanical sprays using larger real photo-scanned leaves (~60% opaque coverage)
  const rings = [
    { count: 22, rMin: 6, rMax: 68, scMin: 0.54, scMax: 0.72, gMin: 0.78, gMax: 0.94 },
    { count: 34, rMin: 56, rMax: 122, scMin: 0.50, scMax: 0.68, gMin: 0.88, gMax: 1.04 },
    { count: 44, rMin: 108, rMax: 168, scMin: 0.46, scMax: 0.62, gMin: 0.96, gMax: 1.12 },
    { count: 48, rMin: 148, rMax: 194, scMin: 0.40, scMax: 0.54, gMin: 1.0, gMax: 1.18 },
  ];

  for (let rIdx = 0; rIdx < rings.length; rIdx += 1) {
    const ring = rings[rIdx];
    for (let i = 0; i < ring.count; i += 1) {
      const sp = sprites[Math.floor(rand() * sprites.length)];
      const theta = (i / ring.count) * Math.PI * 2 + (rand() - 0.5) * 0.45 + rIdx * 0.37;
      const rad = ring.rMin + rand() * (ring.rMax - ring.rMin);
      const px = cx + Math.cos(theta) * rad;
      const py = cy + Math.sin(theta) * rad;
      const sc = ring.scMin + rand() * (ring.scMax - ring.scMin);
      const flip = rand() > 0.5 ? 1 : -1;
      const rot = theta + Math.PI * 0.5 + (rand() - 0.5) * 1.1;
      const gain = ring.gMin + rand() * (ring.gMax - ring.gMin);
      blitSprite(sp, px, py, sc * flip, sc, rot, gain);
    }
  }

  const measureCoverage = () => {
    let opq = 0;
    const nPix = outSize * outSize;
    for (let i = 0; i < nPix; i += 1) {
      if (canvasRaw[i * 4 + 3] >= 115) opq += 1;
    }
    return opq / nPix;
  };

  let guard = 0;
  while (measureCoverage() < 0.6 && guard < 420) {
    const sp = sprites[guard % sprites.length];
    const theta = rand() * Math.PI * 2;
    const rad = 10 + Math.sqrt(rand()) * 168;
    const sc = 0.50 + rand() * 0.18;
    blitSprite(
      sp,
      cx + Math.cos(theta) * rad,
      cy + Math.sin(theta) * rad,
      sc * (rand() > 0.5 ? 1 : -1),
      sc,
      theta + Math.PI * 0.5 + (rand() - 0.5) * 1.05,
      0.92 + rand() * 0.22,
    );
    guard += 1;
  }

  const coverage = measureCoverage();
  bleedTransparentRgb(canvasRaw, outSize, outSize, 10);

  const pngBuf = await sharp(Buffer.from(canvasRaw), {
    raw: { width: outSize, height: outSize, channels: 4 },
  })
    .png({ compressionLevel: 9 })
    .toBuffer();

  return { png: new Uint8Array(pngBuf), coverage };
}

/**
 * Clusters raw 3D vertex positions from Poly Haven's 1M-tri leaf cloud into ~195
 * voxel centroids and emits 2 crossed arched leaf-spray cards (8 tris each = ~1,560 tris).
 */
function buildVoxelLeafCardCanopy(leafPrim, targetClusters = 195) {
  const pos = leafPrim.getAttribute('POSITION').getArray();
  const vCount = Math.floor(pos.length / 3);

  let minY = Infinity;
  let maxY = -Infinity;
  let sumCx = 0;
  let sumCy = 0;
  let sumCz = 0;
  for (let i = 0; i < vCount; i += 1) {
    const x = pos[i * 3];
    const y = pos[i * 3 + 1];
    const z = pos[i * 3 + 2];
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    sumCx += x;
    sumCy += y;
    sumCz += z;
  }
  const cX = sumCx / Math.max(1, vCount);
  const cY = sumCy / Math.max(1, vCount);
  const cZ = sumCz / Math.max(1, vCount);

  const cellSize = 0.44;
  const cells = new Map();
  for (let i = 0; i < vCount; i += 1) {
    const x = pos[i * 3];
    const y = pos[i * 3 + 1];
    const z = pos[i * 3 + 2];
    const gx = Math.floor(x / cellSize);
    const gy = Math.floor(y / cellSize);
    const gz = Math.floor(z / cellSize);
    const key = `${gx},${gy},${gz}`;
    let entry = cells.get(key);
    if (!entry) {
      entry = { count: 0, sx: 0, sy: 0, sz: 0 };
      cells.set(key, entry);
    }
    entry.count += 1;
    entry.sx += x;
    entry.sy += y;
    entry.sz += z;
  }

  const ranked = Array.from(cells.values())
    .filter((c) => c.count >= 16)
    .map((c) => ({
      count: c.count,
      x: c.sx / c.count,
      y: c.sy / c.count,
      z: c.sz / c.count,
    }))
    .sort((a, b) => b.count - a.count);

  const chosen = [];
  const minSepSq = 0.34 * 0.34;
  for (let i = 0; i < ranked.length && chosen.length < targetClusters; i += 1) {
    const cand = ranked[i];
    let tooClose = false;
    for (let j = 0; j < chosen.length; j += 1) {
      const o = chosen[j];
      const dx = cand.x - o.x;
      const dy = cand.y - o.y;
      const dz = cand.z - o.z;
      if (dx * dx + dy * dy + dz * dz < minSepSq) {
        tooClose = true;
        break;
      }
    }
    if (!tooClose) {
      chosen.push(cand);
    }
  }
  for (let i = 0; i < ranked.length && chosen.length < targetClusters; i += 1) {
    if (!chosen.includes(ranked[i])) {
      chosen.push(ranked[i]);
    }
  }

  const rand = createPrng(314159);
  const positions = [];
  const normals = [];
  const uvs = [];
  const colors = [];
  const indices = [];

  const ySpan = Math.max(0.5, maxY - minY);
  let vertCursor = 0;

  const emitArchedCard = (px, py, pz, cardSize, yaw, pitch, roll, shadeR, shadeG, shadeB) => {
    const cyA = Math.cos(yaw);
    const syA = Math.sin(yaw);
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const cr = Math.cos(roll);
    const sr = Math.sin(roll);

    // Local 6-vertex arched strip: left edge (3), center ridge (0? -> 2), right edge (3)
    // Layout: (-hw, -arch, -hh), (0, +arch, -hh), (+hw, -arch, -hh),
    //         (-hw, -arch, +hh), (0, +arch, +hh), (+hw, -arch, +hh)
    const hw = cardSize * 0.5;
    const hh = cardSize * 0.5;
    const arch = cardSize * 0.085;
    const verts = [
      [-hw, -arch * 0.6, -hh, 0, 0],
      [0, arch, -hh, 0.5, 0],
      [hw, -arch * 0.6, -hh, 1, 0],
      [-hw, -arch * 0.6, hh, 0, 1],
      [0, arch, hh, 0.5, 1],
      [hw, -arch * 0.6, hh, 1, 1],
    ];

    const base = vertCursor;
    for (let v = 0; v < 6; v += 1) {
      let lx = verts[v][0];
      let ly = verts[v][1];
      let lz = verts[v][2];

      // Roll around Z
      const rx = lx * cr - ly * sr;
      const ry = lx * sr + ly * cr;
      lx = rx;
      ly = ry;

      // Pitch around X
      const py2 = ly * cp - lz * sp;
      const pz2 = ly * sp + lz * cp;
      ly = py2;
      lz = pz2;

      // Yaw around Y
      const wx = px + lx * cyA + lz * syA;
      const wy = py + ly;
      const wz = pz - lx * syA + lz * cyA;

      positions.push(wx, wy, wz);
      uvs.push(verts[v][3], verts[v][4]);

      // Smooth outward dome + skyward normal bias so sunlight & clouds wrap naturally
      const dx = wx - cX;
      const dy = wy - cY;
      const dz = wz - cZ;
      const dLen = Math.hypot(dx, dy, dz) || 1;
      const nx = (dx / dLen) * 0.65;
      const ny = (dy / dLen) * 0.65 + 0.78;
      const nz = (dz / dLen) * 0.65;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      normals.push(nx / nLen, ny / nLen, nz / nLen);

      colors.push(shadeR, shadeG, shadeB);
      vertCursor += 1;
    }

    indices.push(
      base + 0, base + 3, base + 1,
      base + 1, base + 3, base + 4,
      base + 1, base + 4, base + 2,
      base + 2, base + 4, base + 5,
    );
  };

  for (let i = 0; i < chosen.length; i += 1) {
    const cl = chosen[i];
    const hT = Math.max(0, Math.min(1, (cl.y - minY) / ySpan));
    const cardSize = 0.86 + Math.min(0.42, (cl.count / 900) * 0.36) + (rand() - 0.5) * 0.14;
    const yaw = rand() * Math.PI * 2;
    const pitch = (rand() - 0.5) * 0.65;
    const roll = (rand() - 0.5) * 0.5;

    // Gentle sunlit crown gradient (warm top vs shaded lower interior)
    const lum = 0.78 + hT * 0.22;
    const shadeR = Math.min(1, lum * 0.99);
    const shadeG = Math.min(1, lum * 1.02);
    const shadeB = Math.min(1, lum * 0.94);

    emitArchedCard(cl.x, cl.y, cl.z, cardSize, yaw, pitch, roll, shadeR, shadeG, shadeB);
    emitArchedCard(
      cl.x,
      cl.y,
      cl.z,
      cardSize * 0.96,
      yaw + Math.PI * 0.5 + (rand() - 0.5) * 0.22,
      -pitch * 0.8 + (rand() - 0.5) * 0.35,
      (rand() - 0.5) * 0.45,
      shadeR,
      shadeG,
      shadeB,
    );
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    colors: new Float32Array(colors),
    indices: new Uint32Array(indices),
    clusterCount: chosen.length,
  };
}

async function buildBoulder(io) {
  console.log('\n[1/5] Building public/models/nature/boulder.glb (namaqualand_boulder_02)...');
  const { gltfPath } = await downloadPolyHavenGltf('namaqualand_boulder_02');
  const doc = await io.read(gltfPath);
  bakeAllNodeTransforms(doc);

  await doc.transform(weld());
  for (let pass = 0; pass < 3; pass += 1) {
    const st = measureDocStats(doc);
    if (st.tris <= 1700) break;
    const ratio = Math.max(0.008, (1500 / st.tris) * 0.92);
    await doc.transform(
      simplify({
        simplifier: MeshoptSimplifier,
        ratio,
        error: 0.025 + pass * 0.02,
        lockBorder: false,
      }),
    );
  }

  for (const tex of doc.getRoot().listTextures()) {
    const img = tex.getImage();
    if (img) {
      tex.setImage(await resizeJpeg(Buffer.from(img), 512, 82));
      tex.setMimeType('image/jpeg');
    }
  }

  for (const mat of doc.getRoot().listMaterials()) {
    mat.setAlphaMode('OPAQUE');
    mat.setDoubleSided(false);
    mat.setRoughnessFactor(0.92);
    mat.setMetallicFactor(0.03);
  }

  normalizeDocBounds(doc, { targetMaxHoriz: 1.9 });
  await doc.transform(dedup(), prune());

  const outPath = path.join(OUT_MODELS_DIR, 'boulder.glb');
  await io.write(outPath, doc);
  const stats = measureDocStats(doc);
  const bytes = (await fs.stat(outPath)).size;
  console.log(
    `  -> boulder.glb: ${stats.tris} tris, ${stats.verts} verts, dims=${stats.dims.map((v) => v.toFixed(2)).join('x')}m, ${(bytes / 1024).toFixed(1)} KB`,
  );
  return { file: 'boulder.glb', tris: stats.tris, bytes };
}

async function buildFern(io) {
  console.log('\n[2/5] Building public/models/nature/fern.glb (fern_02)...');
  const { files, gltfPath, cacheDir } = await downloadPolyHavenGltf('fern_02');
  const diffUrl = files?.Diffuse?.['1k']?.jpg?.url ?? files?.Diffuse?.['1k']?.png?.url;
  const alphaUrl = files?.Alpha?.['1k']?.png?.url;
  if (!diffUrl || !alphaUrl) throw new Error('fern_02 missing Diffuse or Alpha 1k map');

  const diffPath = await downloadCached(diffUrl, path.join(cacheDir, 'fern_diff_1k.img'));
  const alphaPath = await downloadCached(alphaUrl, path.join(cacheDir, 'fern_alpha_1k.png'));

  const doc = await io.read(gltfPath);
  keepOnlySingleNode(doc, 'fern_02_b');
  bakeAllNodeTransforms(doc);
  await doc.transform(prune());

  const origStats = measureDocStats(doc);
  if (origStats.tris > 1800) {
    const ratio = Math.max(0.55, 1650 / origStats.tris);
    await doc.transform(
      simplify({
        simplifier: MeshoptSimplifier,
        ratio,
        error: 0.008,
        lockBorder: true,
      }),
    );
    const postStats = measureDocStats(doc);
    if (postStats.area < origStats.area * 0.88) {
      // Restore full node geometry if simplification trimmed frond tips too aggressively
      const fresh = await io.read(gltfPath);
      keepOnlySingleNode(fresh, 'fern_02_b');
      bakeAllNodeTransforms(fresh);
      await fresh.transform(prune());
      console.log(`  kept full fern_02_b fidelity (${origStats.tris} tris) to preserve 100% frond area`);
      return await finalizeFoliageModel(io, fresh, 'fern.glb', diffPath, alphaPath, {
        targetMaxHoriz: 1.05,
        normalMode: 'upward',
      });
    }
  }

  return await finalizeFoliageModel(io, doc, 'fern.glb', diffPath, alphaPath, {
    targetMaxHoriz: 1.05,
    normalMode: 'upward',
  });
}

async function buildShrub(io) {
  console.log('\n[3/5] Building public/models/nature/shrub.glb (shrub_02)...');
  const { files, gltfPath, cacheDir } = await downloadPolyHavenGltf('shrub_02');
  const diffUrl = files?.Diffuse?.['1k']?.jpg?.url ?? files?.Diffuse?.['1k']?.png?.url;
  const alphaUrl = files?.Alpha?.['1k']?.png?.url;
  if (!diffUrl || !alphaUrl) throw new Error('shrub_02 missing Diffuse or Alpha 1k map');

  const diffPath = await downloadCached(diffUrl, path.join(cacheDir, 'shrub_diff_1k.img'));
  const alphaPath = await downloadCached(alphaUrl, path.join(cacheDir, 'shrub_alpha_1k.png'));

  let chosenDoc = null;
  for (const nodeCandidate of ['shrub_02_a', 'shrub_02_d', 'shrub_02_b']) {
    const doc = await io.read(gltfPath);
    keepOnlySingleNode(doc, nodeCandidate);
    bakeAllNodeTransforms(doc);
    await doc.transform(prune());

    const orig = measureDocStats(doc);
    await doc.transform(weld({ tolerance: 0.0005 }));
    const ratio = Math.min(0.85, 2500 / Math.max(1, orig.tris));
    await doc.transform(
      simplify({
        simplifier: MeshoptSimplifier,
        ratio,
        error: 0.015,
        lockBorder: false,
      }),
    );
    const st = measureDocStats(doc);
    if (st.tris <= 3200 && st.area >= orig.area * 0.78) {
      chosenDoc = doc;
      console.log(
        `  selected ${nodeCandidate}: ${orig.tris} -> ${st.tris} tris, area retained ${((st.area / orig.area) * 100).toFixed(1)}%`,
      );
      break;
    }

    // Retry same node with lockBorder: true
    const doc2 = await io.read(gltfPath);
    keepOnlySingleNode(doc2, nodeCandidate);
    bakeAllNodeTransforms(doc2);
    await doc2.transform(prune());
    await doc2.transform(
      simplify({
        simplifier: MeshoptSimplifier,
        ratio: Math.min(0.9, 2800 / Math.max(1, orig.tris)),
        error: 0.02,
        lockBorder: true,
      }),
    );
    const st2 = measureDocStats(doc2);
    if (st2.tris <= 3200 && st2.area >= orig.area * 0.78) {
      chosenDoc = doc2;
      console.log(
        `  selected ${nodeCandidate} (lockBorder): ${orig.tris} -> ${st2.tris} tris, area retained ${((st2.area / orig.area) * 100).toFixed(1)}%`,
      );
      break;
    }
  }

  if (!chosenDoc) {
    throw new Error('Could not simplify shrub_02 within 3200 tris and >=78% leaf area');
  }

  return await finalizeFoliageModel(io, chosenDoc, 'shrub.glb', diffPath, alphaPath, {
    targetHeight: 1.55,
    normalMode: 'upward',
  });
}

async function finalizeFoliageModel(io, doc, filename, diffPath, alphaPath, normOpts) {
  const rgbaPng = await composeRgbaAlphaTexture(diffPath, alphaPath, 512);

  for (const mat of doc.getRoot().listMaterials()) {
    const bcTex = mat.getBaseColorTexture();
    if (bcTex) {
      bcTex.setImage(rgbaPng);
      bcTex.setMimeType('image/png');
    }
    const mrTex = mat.getMetallicRoughnessTexture();
    if (mrTex?.getImage()) {
      mrTex.setImage(await resizeJpeg(Buffer.from(mrTex.getImage()), 512, 78));
      mrTex.setMimeType('image/jpeg');
    }
    const nmTex = mat.getNormalTexture();
    if (nmTex?.getImage()) {
      nmTex.setImage(await resizeJpeg(Buffer.from(nmTex.getImage()), 512, 78));
      nmTex.setMimeType('image/jpeg');
    }
    mat.setAlphaMode('MASK');
    mat.setAlphaCutoff(0.45);
    mat.setDoubleSided(true);
    mat.setRoughnessFactor(0.78);
    mat.setMetallicFactor(0.0);
  }

  normalizeDocBounds(doc, normOpts);
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      biasFoliageNormals(prim, normOpts.normalMode ?? 'upward');
    }
  }
  await doc.transform(dedup(), prune());

  const outPath = path.join(OUT_MODELS_DIR, filename);
  await io.write(outPath, doc);
  const stats = measureDocStats(doc);
  const bytes = (await fs.stat(outPath)).size;
  console.log(
    `  -> ${filename}: ${stats.tris} tris, ${stats.verts} verts, dims=${stats.dims.map((v) => v.toFixed(2)).join('x')}m, ${(bytes / 1024).toFixed(1)} KB`,
  );
  return { file: filename, tris: stats.tris, bytes };
}

async function buildTree(io) {
  console.log('\n[4/5] Building public/models/nature/tree.glb (island_tree_01)...');
  const { files, gltfPath, cacheDir } = await downloadPolyHavenGltf('island_tree_01');
  const leavesDiffUrl = files?.leaves_diff?.['1k']?.png?.url;
  const leavesAlphaUrl = files?.leaves_alpha?.['1k']?.png?.url;
  if (!leavesDiffUrl || !leavesAlphaUrl) {
    throw new Error('island_tree_01 missing leaves_diff or leaves_alpha 1k PNG');
  }

  const leavesDiffPath = await downloadCached(
    leavesDiffUrl,
    path.join(cacheDir, 'island_tree_01_leaves_diff_1k.png'),
  );
  const leavesAlphaPath = await downloadCached(
    leavesAlphaUrl,
    path.join(cacheDir, 'island_tree_01_leaves_alpha_1k.png'),
  );
  const branchDiffPath = path.join(
    path.dirname(gltfPath),
    'textures',
    'island_tree_01_branches_diff_1k.jpg',
  );

  const srcDoc = await io.read(gltfPath);
  const srcPrims = srcDoc.getRoot().listMeshes()[0].listPrimitives();
  const trunkPrim = srcPrims.find((p) => p.getMaterial()?.getName() === 'island_tree_01');
  const branchPrim = srcPrims.find((p) => p.getMaterial()?.getName() === 'island_tree_01_branches');
  const leafPrim = srcPrims.find((p) => p.getMaterial()?.getName() === 'island_tree_01_leaves');

  if (!trunkPrim || !branchPrim || !leafPrim) {
    throw new Error('Could not locate trunk, branch, and leaf primitives in island_tree_01');
  }

  console.log('  simplifying scanned trunk...');
  const trunkGeo = await isolateAndSimplifyPrimitive(trunkPrim, 920, 0.0005);

  console.log('  extracting & simplifying major structural boughs...');
  const rawBoughs = extractMajorBranchBoughs(branchPrim, 130000);
  const boughTempDoc = new Document();
  const boughBuf = boughTempDoc.createBuffer();
  const boughTempPrim = buildLinearPrimitiveIntoDoc(
    boughTempDoc,
    boughBuf,
    boughTempDoc.createMaterial('bough'),
    rawBoughs,
  );
  boughTempDoc
    .createScene('s')
    .addChild(boughTempDoc.createNode('n').setMesh(boughTempDoc.createMesh('m').addPrimitive(boughTempPrim)));
  const boughGeo = await isolateAndSimplifyPrimitive(boughTempPrim, 620, 0.001);
  const branchTx = branchPrim
    .getMaterial()
    ?.getBaseColorTextureInfo()
    ?.getExtension('KHR_texture_transform');
  if (branchTx && boughGeo.uvs) {
    const scale = branchTx.getScale() ?? [1, 1];
    const offset = branchTx.getOffset() ?? [0, 0];
    for (let i = 0; i < boughGeo.uvs.length; i += 2) {
      boughGeo.uvs[i] = boughGeo.uvs[i] * scale[0] + offset[0];
      boughGeo.uvs[i + 1] = boughGeo.uvs[i + 1] * scale[1] + offset[1];
    }
  }

  console.log('  clustering real 3D scanned crown + baking real-photo leaf atlas...');
  const atlas = await buildTreeLeafClusterAtlas(
    leavesDiffPath,
    leavesAlphaPath,
    branchDiffPath,
    512,
  );
  const canopyGeo = buildVoxelLeafCardCanopy(leafPrim, 195);
  console.log(
    `  -> trunk=${trunkGeo.indices.length / 3} tris, boughs=${boughGeo.indices.length / 3} tris (${rawBoughs.componentCount} limbs), canopy=${canopyGeo.indices.length / 3} tris (${canopyGeo.clusterCount} clusters, atlas opaque=${(atlas.coverage * 100).toFixed(1)}%)`,
  );

  // Assemble clean output Document
  const outDoc = new Document();
  const outBuf = outDoc.createBuffer();

  const attachOptimizedTextures = async (srcMat, dstMat, size = 512, quality = 80) => {
    const bc = srcMat.getBaseColorTexture()?.getImage();
    if (bc) {
      const tex = outDoc
        .createTexture(`${dstMat.getName()}_diff`)
        .setImage(await resizeJpeg(Buffer.from(bc), size, quality))
        .setMimeType('image/jpeg');
      dstMat.setBaseColorTexture(tex);
    }
    const mr = srcMat.getMetallicRoughnessTexture()?.getImage();
    if (mr) {
      const tex = outDoc
        .createTexture(`${dstMat.getName()}_arm`)
        .setImage(await resizeJpeg(Buffer.from(mr), 256, 74))
        .setMimeType('image/jpeg');
      dstMat.setMetallicRoughnessTexture(tex);
    }
    const nm = srcMat.getNormalTexture()?.getImage();
    if (nm) {
      const tex = outDoc
        .createTexture(`${dstMat.getName()}_nor`)
        .setImage(await resizeJpeg(Buffer.from(nm), 256, 74))
        .setMimeType('image/jpeg');
      dstMat.setNormalTexture(tex);
    }
  };

  const trunkMat = outDoc
    .createMaterial('tree_trunk')
    .setAlphaMode('OPAQUE')
    .setDoubleSided(false)
    .setRoughnessFactor(0.9)
    .setMetallicFactor(0.0);
  await attachOptimizedTextures(trunkPrim.getMaterial(), trunkMat, 512, 80);

  const boughMat = outDoc
    .createMaterial('tree_branches')
    .setAlphaMode('OPAQUE')
    .setDoubleSided(false)
    .setRoughnessFactor(0.9)
    .setMetallicFactor(0.0);
  await attachOptimizedTextures(branchPrim.getMaterial(), boughMat, 256, 78);

  const leafTex = outDoc
    .createTexture('tree_leaves_atlas')
    .setImage(atlas.png)
    .setMimeType('image/png');
  const leafMat = outDoc
    .createMaterial('tree_leaves')
    .setBaseColorTexture(leafTex)
    .setAlphaMode('MASK')
    .setAlphaCutoff(0.45)
    .setDoubleSided(true)
    .setRoughnessFactor(0.78)
    .setMetallicFactor(0.0);

  const outMesh = outDoc.createMesh('CanopyTree');
  outMesh.addPrimitive(buildLinearPrimitiveIntoDoc(outDoc, outBuf, trunkMat, trunkGeo));
  outMesh.addPrimitive(buildLinearPrimitiveIntoDoc(outDoc, outBuf, boughMat, boughGeo));
  outMesh.addPrimitive(
    buildLinearPrimitiveIntoDoc(outDoc, outBuf, leafMat, canopyGeo, canopyGeo.colors),
  );

  outDoc.createScene('Scene').addChild(outDoc.createNode('TreeRoot').setMesh(outMesh));

  // Center X/Z at the base of the trunk and normalize height to 9.0m
  normalizeDocBounds(outDoc, {
    targetHeight: 9.0,
    centerFromBottomBandHeight: 0.55,
  });

  await outDoc.transform(dedup(), prune());

  const outPath = path.join(OUT_MODELS_DIR, 'tree.glb');
  await io.write(outPath, outDoc);
  const stats = measureDocStats(outDoc);
  const bytes = (await fs.stat(outPath)).size;
  console.log(
    `  -> tree.glb: ${stats.tris} tris, ${stats.verts} verts, dims=${stats.dims.map((v) => v.toFixed(2)).join('x')}m, ${(bytes / 1024).toFixed(1)} KB`,
  );
  return { file: 'tree.glb', tris: stats.tris, bytes };
}

async function buildRealGrassTextures() {
  console.log('\n[5/5] Fetching Poly Haven seamless 1k grass textures (leafy_grass)...');
  const files = await fetchJson('https://api.polyhaven.com/files/leafy_grass');
  const diffUrl = files?.Diffuse?.['1k']?.jpg?.url;
  const roughUrl = files?.Rough?.['1k']?.jpg?.url;
  if (!diffUrl || !roughUrl) {
    throw new Error('leafy_grass missing 1k Diffuse or Rough JPG');
  }

  const grassCache = path.join(CACHE_DIR, 'leafy_grass');
  const rawDiff = await downloadCached(diffUrl, path.join(grassCache, 'leafy_grass_diff_1k.jpg'));
  const rawRough = await downloadCached(roughUrl, path.join(grassCache, 'leafy_grass_rough_1k.jpg'));

  const diffOutPath = path.join(OUT_TEXTURES_DIR, 'grass_real_1k.jpg');
  const roughOutPath = path.join(OUT_TEXTURES_DIR, 'grass_real_rough_1k.jpg');

  const diffBuf = await sharp(rawDiff)
    .resize(1024, 1024, { fit: 'fill' })
    .jpeg({ quality: 84 })
    .toBuffer();
  await fs.writeFile(diffOutPath, diffBuf);

  const roughBuf = await sharp(rawRough)
    .resize(512, 512, { fit: 'fill' })
    .jpeg({ quality: 80 })
    .toBuffer();
  await fs.writeFile(roughOutPath, roughBuf);

  console.log(`  -> grass_real_1k.jpg: ${(diffBuf.length / 1024).toFixed(1)} KB (1024x1024)`);
  console.log(`  -> grass_real_rough_1k.jpg: ${(roughBuf.length / 1024).toFixed(1)} KB (512x512)`);
  return [
    { file: 'grass_real_1k.jpg', bytes: diffBuf.length },
    { file: 'grass_real_rough_1k.jpg', bytes: roughBuf.length },
  ];
}

async function verifyOutputs(io) {
  console.log('\n[Verify] Re-reading all generated .glb outputs...');
  const expected = [
    { file: 'boulder.glb', maxTris: 1800, requireMask: false },
    { file: 'fern.glb', maxTris: 2400, requireMask: true },
    { file: 'shrub.glb', maxTris: 3200, requireMask: true },
    { file: 'tree.glb', maxTris: 3500, requireMask: true },
  ];

  for (const spec of expected) {
    const p = path.join(OUT_MODELS_DIR, spec.file);
    const bytes = await fs.readFile(p);
    if (bytes.subarray(0, 4).toString('ascii') !== 'glTF') {
      throw new Error(`${spec.file} invalid glTF magic header`);
    }
    const doc = await io.read(p);
    const stats = measureDocStats(doc);
    if (stats.tris > spec.maxTris) {
      throw new Error(`${spec.file} exceeds budget: ${stats.tris} > ${spec.maxTris}`);
    }
    const mats = doc.getRoot().listMaterials();
    const hasMask = mats.some((m) => m.getAlphaMode() === 'MASK' && m.getDoubleSided());
    if (spec.requireMask && !hasMask) {
      throw new Error(`${spec.file} missing alphaMode=MASK doubleSided foliage material`);
    }
    console.log(
      `  OK ${spec.file.padEnd(12)} | tris=${String(stats.tris).padStart(5)} / ${spec.maxTris} | ${(bytes.length / 1024).toFixed(1)} KB | dims=${stats.dims.map((v) => v.toFixed(2)).join('x')}m`,
    );
  }
}

async function main() {
  await fs.mkdir(OUT_MODELS_DIR, { recursive: true });
  await fs.mkdir(OUT_TEXTURES_DIR, { recursive: true });
  await fs.mkdir(CACHE_DIR, { recursive: true });
  await MeshoptSimplifier.ready;

  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  await buildBoulder(io);
  await buildFern(io);
  await buildShrub(io);
  await buildTree(io);
  await buildRealGrassTextures();
  await verifyOutputs(io);
  console.log('\nAll CC0 Poly Haven assets built and verified successfully.');
}

main().catch((err) => {
  console.error('\nAsset pipeline failed:', err);
  process.exit(1);
});
