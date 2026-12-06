import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { FloraWindUniforms } from './WeatherSystem';

export interface NaturePrimitiveSpec {
  name: string;
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  isFoliage: boolean;
}

export interface NatureModelTemplate {
  primitives: NaturePrimitiveSpec[];
  size: THREE.Vector3;
  dispose: () => void;
}

export interface FoliageWindShaderOptions {
  cacheKey: string;
  windUniforms: FloraWindUniforms;
  rootMinY: number;
  windMaxHeight: number;
  windAmplitude: number;
  flutterAmplitude: number;
  isFoliage: boolean;
  playerFocusUniform?: { value: THREE.Vector3 };
}

export interface LoadNatureGlbOptions {
  targetHeight?: number;
  targetMaxHoriz?: number;
  recenterHoriz?: boolean;
  foliageNormalBias?: 'none' | 'upward' | 'canopy';
  forceAllFoliage?: boolean;
}

interface CompiledWindShader {
  uniforms: {
    uTime: { value: number };
    uWindStrength: { value: number };
  };
}

const SHARED_LOADER = new GLTFLoader();

export function resolvePublicPath(pathOrUrl: string): string {
  if (/^(?:https?:)?\/\//i.test(pathOrUrl) || pathOrUrl.startsWith('data:')) {
    return pathOrUrl;
  }
  const base = import.meta.env.BASE_URL || '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const trimmedPath = pathOrUrl.replace(/^(?:\.\/|\/)+/, '');
  return `${normalizedBase}${trimmedPath}`;
}

export function disposeNatureMaterial(material: THREE.Material): void {
  const matRecord = material as unknown as Record<string, unknown>;
  const texKeys = [
    'map',
    'normalMap',
    'bumpMap',
    'roughnessMap',
    'metalnessMap',
    'emissiveMap',
    'aoMap',
    'alphaMap',
  ];
  for (let i = 0; i < texKeys.length; i += 1) {
    const candidate = matRecord[texKeys[i]];
    if (candidate instanceof THREE.Texture) {
      candidate.dispose();
    }
  }
  material.dispose();
}

export function syncWindUniformsOnMaterials(
  materials: readonly THREE.Material[],
  windUniforms: FloraWindUniforms,
): void {
  const uTimeVal = windUniforms.uTime.value;
  const uWindVal = windUniforms.uWindStrength.value;
  for (let i = 0; i < materials.length; i += 1) {
    const shaders = materials[i].userData.windShaders as CompiledWindShader[] | undefined;
    if (!shaders) {
      continue;
    }
    for (let j = 0; j < shaders.length; j += 1) {
      shaders[j].uniforms.uTime.value = uTimeVal;
      shaders[j].uniforms.uWindStrength.value = uWindVal;
    }
  }
}

export function applyFoliageWindAndLightShader(
  material: THREE.MeshStandardMaterial,
  options: FoliageWindShaderOptions,
): void {
  const rootMinYStr = options.rootMinY.toFixed(2);
  const maxHStr = Math.max(options.rootMinY + 0.1, options.windMaxHeight).toFixed(2);
  const ampStr = options.windAmplitude.toFixed(3);
  const flutStr = options.flutterAmplitude.toFixed(3);
  const hasFlutter = options.flutterAmplitude > 0.0001;
  const hasPlayerFade = Boolean(options.playerFocusUniform);

  material.customProgramCacheKey = (): string => options.cacheKey;
  material.onBeforeCompile = (shader): void => {
    shader.uniforms.uTime = { value: options.windUniforms.uTime.value };
    shader.uniforms.uWindStrength = { value: options.windUniforms.uWindStrength.value };
    if (options.playerFocusUniform) {
      shader.uniforms.uPlayerFocusPos = options.playerFocusUniform;
    }

    const windShaders =
      (material.userData.windShaders as CompiledWindShader[] | undefined) ?? [];
    windShaders.push(shader as unknown as CompiledWindShader);
    material.userData.windShaders = windShaders;
    material.userData.windShader = shader;

    const vertCommon = [
      '#include <common>',
      'uniform float uTime;',
      'uniform float uWindStrength;',
    ];
    if (options.isFoliage) {
      vertCommon.push('varying vec3 vFoliageViewUp;');
    }
    if (hasPlayerFade) {
      vertCommon.push('varying vec3 vFloraWorldPos;');
    }

    const vertLines = [
      '#include <begin_vertex>',
      '#ifdef USE_INSTANCING',
      `  float heightMask = smoothstep( ${rootMinYStr}, ${maxHStr}, position.y );`,
      '  float swayMask = heightMask * ( 0.42 + 0.58 * heightMask );',
      '  vec3 instPos = instanceMatrix[3].xyz;',
      '  vec3 windWorldPos = ( modelMatrix * instanceMatrix * vec4( position, 1.0 ) ).xyz;',
      '  vec2 windDir = vec2( -0.866, -0.50 );',
      '  vec2 windPerp = vec2( 0.50, -0.866 );',
      '  float primaryWave = sin( uTime * 1.28 + instPos.x * 0.14 + instPos.z * 0.11 );',
      '  float crossWave = cos( uTime * 0.94 + instPos.x * 0.10 - instPos.z * 0.13 );',
      '  float steadyLean = 0.22 * uWindStrength * uWindStrength;',
      `  vec2 worldDispXZ = ( windDir * ( steadyLean + primaryWave * uWindStrength ) + windPerp * ( crossWave * 0.42 * uWindStrength ) ) * ( ${ampStr} * swayMask );`,
      '  float worldDispY = -length( worldDispXZ ) * 0.16 * swayMask;',
    ];

    if (hasFlutter) {
      vertLines.push(
        '  float flutterMask = smoothstep( 0.0, 0.18, heightMask );',
        '  float leafWave = sin( uTime * 1.85 + windWorldPos.x * 0.14 + windWorldPos.z * 0.11 );',
        '  float leafRustle = sin( uTime * 4.2 + windWorldPos.x * 0.78 + windWorldPos.z * 0.65 + position.y * 1.8 );',
        `  worldDispXZ += ( windDir * leafWave + windPerp * leafRustle * 0.5 ) * ( ${flutStr} * uWindStrength * flutterMask );`,
        `  worldDispY += ( leafRustle * 0.36 - abs( leafWave ) * 0.22 ) * ( ${flutStr} * uWindStrength * flutterMask );`,
      );
    }

    vertLines.push(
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
    if (options.isFoliage) {
      vertLines.push('vFoliageViewUp = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );');
    }
    if (hasPlayerFade) {
      vertLines.push('vFloraWorldPos = floraWp.xyz;');
    }

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', vertCommon.join('\n'))
      .replace('#include <begin_vertex>', vertLines.join('\n'));

    if (options.isFoliage || hasPlayerFade) {
      const fragCommon = ['#include <common>'];
      if (options.isFoliage) {
        fragCommon.push('varying vec3 vFoliageViewUp;');
      }
      if (hasPlayerFade) {
        fragCommon.push(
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
        );
      }

      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', fragCommon.join('\n'));

      if (options.isFoliage) {
        // Sky-wrap normal safeguard: prevents DoubleSide flipped faces from going pitch black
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

      if (hasPlayerFade) {
        shader.fragmentShader = shader.fragmentShader.replace(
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
      }
    }
  };
}

function applyFoliageVertexNormalBias(
  geometry: THREE.BufferGeometry,
  mode: 'upward' | 'canopy',
): void {
  if (!geometry.getAttribute('normal')) {
    geometry.computeVertexNormals();
  }
  const posAttr = geometry.getAttribute('position');
  const normAttr = geometry.getAttribute('normal');
  if (!posAttr || !normAttr) return;

  const posArr = posAttr.array as Float32Array;
  const normArr = normAttr.array as Float32Array;
  const count = normAttr.count;

  let cx = 0;
  let cy = 0;
  let cz = 0;
  if (mode === 'canopy' && count > 0) {
    for (let i = 0; i < count; i += 1) {
      cx += posArr[i * 3];
      cy += posArr[i * 3 + 1];
      cz += posArr[i * 3 + 2];
    }
    cx /= count;
    cy /= count;
    cz /= count;
  }

  for (let i = 0; i < count; i += 1) {
    const i3 = i * 3;
    if (mode === 'canopy') {
      const dx = posArr[i3] - cx;
      const dy = posArr[i3 + 1] - cy;
      const dz = posArr[i3 + 2] - cz;
      const dLen = Math.hypot(dx, dy, dz) || 1;
      const nx = (dx / dLen) * 0.65;
      const ny = (dy / dLen) * 0.65 + 0.78;
      const nz = (dz / dLen) * 0.65;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      normArr[i3] = nx / nLen;
      normArr[i3 + 1] = ny / nLen;
      normArr[i3 + 2] = nz / nLen;
    } else {
      let nx = normArr[i3] * 0.45;
      let ny = normArr[i3 + 1] * 0.45 + 0.55;
      let nz = normArr[i3 + 2] * 0.45;
      const pre = Math.hypot(nx, ny, nz) || 1;
      nx /= pre;
      ny /= pre;
      nz /= pre;
      if (ny < 0.42) ny = 0.42;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      normArr[i3] = nx / nLen;
      normArr[i3 + 1] = ny / nLen;
      normArr[i3 + 2] = nz / nLen;
    }
  }
  normAttr.needsUpdate = true;
}

export async function loadNatureGlb(
  path: string,
  options: LoadNatureGlbOptions = {},
): Promise<NatureModelTemplate> {
  const url = resolvePublicPath(path);
  const gltf = await SHARED_LOADER.loadAsync(url);
  gltf.scene.updateMatrixWorld(true);

  const rawItems: Array<{
    name: string;
    geometry: THREE.BufferGeometry;
    material: THREE.MeshStandardMaterial;
    isFoliage: boolean;
  }> = [];

  gltf.scene.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) {
      return;
    }
    const materials = Array.isArray(child.material) ? child.material : [child.material];
    const clonedGeo = child.geometry.clone();
    clonedGeo.applyMatrix4(child.matrixWorld);
    if (!clonedGeo.getAttribute('normal')) {
      clonedGeo.computeVertexNormals();
    }

    const baseMat = materials[0];
    const stdMat =
      baseMat instanceof THREE.MeshStandardMaterial
        ? baseMat.clone()
        : new THREE.MeshStandardMaterial({
            color: 0xffffff,
            roughness: 0.85,
            metalness: 0.02,
          });
    // Avoid double-disposal tracking issues with unused cloned extra materials
    if (Array.isArray(child.material)) {
      for (let i = 0; i < child.material.length; i += 1) {
        child.material[i].dispose();
      }
    } else {
      child.material.dispose();
    }
    child.geometry.dispose();

    const isFoliage =
      Boolean(options.forceAllFoliage) ||
      stdMat.alphaTest > 0 ||
      stdMat.transparent ||
      /leaf|leaves|fern|shrub|foliage|canopy/i.test(`${child.name}_${stdMat.name}`);

    rawItems.push({
      name: stdMat.name || child.name || `part_${rawItems.length}`,
      geometry: clonedGeo,
      material: stdMat,
      isFoliage,
    });
  });

  if (rawItems.length === 0) {
    throw new Error(`[NatureAssetLoader] No mesh found in "${path}"`);
  }

  // Compute global bounds across all primitives
  const globalBox = new THREE.Box3();
  const partBox = new THREE.Box3();
  for (let i = 0; i < rawItems.length; i += 1) {
    rawItems[i].geometry.computeBoundingBox();
    if (rawItems[i].geometry.boundingBox) {
      partBox.copy(rawItems[i].geometry.boundingBox!);
      globalBox.union(partBox);
    }
  }

  const curSize = new THREE.Vector3();
  globalBox.getSize(curSize);

  const recenterHoriz = options.recenterHoriz ?? false;
  const offsetX = recenterHoriz ? -(globalBox.min.x + globalBox.max.x) * 0.5 : 0;
  const offsetY = -globalBox.min.y;
  const offsetZ = recenterHoriz ? -(globalBox.min.z + globalBox.max.z) * 0.5 : 0;

  let uniformScale = 1;
  if (options.targetHeight && curSize.y > 1e-4) {
    uniformScale = options.targetHeight / curSize.y;
  } else if (options.targetMaxHoriz) {
    const horiz = Math.max(curSize.x, curSize.z, 1e-4);
    uniformScale = options.targetMaxHoriz / horiz;
  }

  const normalBias = options.foliageNormalBias ?? 'upward';
  const primitives: NaturePrimitiveSpec[] = [];

  for (let i = 0; i < rawItems.length; i += 1) {
    const item = rawItems[i];
    if (Math.abs(offsetX) > 1e-5 || Math.abs(offsetY) > 1e-5 || Math.abs(offsetZ) > 1e-5) {
      item.geometry.translate(offsetX, offsetY, offsetZ);
    }
    if (Math.abs(uniformScale - 1) > 1e-4) {
      item.geometry.scale(uniformScale, uniformScale, uniformScale);
    }
    item.geometry.computeBoundingBox();
    item.geometry.computeBoundingSphere();

    const mat = item.material;
    const hasVertexColor = Boolean(item.geometry.getAttribute('color'));
    mat.color.setHex(0xffffff);
    mat.vertexColors = hasVertexColor;

    if (mat.map) mat.map.anisotropy = 4;
    if (mat.normalMap) mat.normalMap.anisotropy = 4;
    if (mat.roughnessMap) mat.roughnessMap.anisotropy = 4;

    if (item.isFoliage) {
      if (normalBias !== 'none') {
        applyFoliageVertexNormalBias(item.geometry, normalBias);
      }
      mat.transparent = false;
      mat.alphaTest = 0.45;
      mat.depthWrite = true;
      mat.side = THREE.DoubleSide;
      mat.shadowSide = THREE.DoubleSide;
      mat.roughness = 0.78;
      mat.metalness = 0.0;
      mat.envMapIntensity = 0.25;
      if (mat.normalMap) {
        mat.normalScale.set(0.45, 0.45);
      }
    } else {
      mat.transparent = false;
      mat.alphaTest = 0;
      mat.side = THREE.FrontSide;
      mat.metalness = Math.min(mat.metalness, 0.04);
      mat.roughness = Math.max(0.75, mat.roughness);
      mat.envMapIntensity = 0.24;
    }
    mat.needsUpdate = true;

    primitives.push({
      name: item.name,
      geometry: item.geometry,
      material: mat,
      isFoliage: item.isFoliage,
    });
  }

  const finalSize = curSize.multiplyScalar(uniformScale);

  return {
    primitives,
    size: finalSize,
    dispose: (): void => {
      for (let i = 0; i < primitives.length; i += 1) {
        primitives[i].geometry.dispose();
        disposeNatureMaterial(primitives[i].material);
      }
      primitives.length = 0;
    },
  };
}
