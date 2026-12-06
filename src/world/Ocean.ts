import * as THREE from 'three';
import type { AtmosphereState } from './AtmosphereSystem';
import {
  ISLAND_WORLD_SIZE,
  WATER_LEVEL,
  createTerrainHeightTexture,
  getTerrainHeight,
} from './Terrain';

export interface OceanOptions {
  sunDir: THREE.Vector3;
  fogColor: number | THREE.Color;
  fogDensity: number;
}

export interface OceanWaveSample {
  height: number;
  slopeX: number;
  slopeZ: number;
}

interface GerstnerWaveSpec {
  dirX: number;
  dirZ: number;
  k: number;
  amplitude: number;
  speed: number;
}

const GERSTNER_WAVES: readonly GerstnerWaveSpec[] = [
  [0.21, 29.0, 0.16, 1.05],
  [1.38, 19.3, 0.115, 1.32],
  [2.29, 12.7, 0.075, 1.62],
  [3.67, 8.9, 0.05, 1.98],
  [4.53, 5.7, 0.032, 2.38],
  [5.71, 3.8, 0.02, 2.85],
].map(([angle, wavelength, amplitude, speed]) => ({
  dirX: Math.cos(angle),
  dirZ: Math.sin(angle),
  k: (Math.PI * 2) / wavelength,
  amplitude,
  speed,
}));

function smoothstepOcean(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function getOceanWaveHeight(x: number, z: number, elapsedSeconds: number): number {
  const terrainY = getTerrainHeight(x, z);
  const depthAtten = THREE.MathUtils.lerp(0.18, 1.0, smoothstepOcean(-0.25, 2.2, -terrainY));
  let y = WATER_LEVEL;
  for (let i = 0; i < GERSTNER_WAVES.length; i += 1) {
    const w = GERSTNER_WAVES[i];
    const phase = w.k * (w.dirX * x + w.dirZ * z) + w.speed * elapsedSeconds;
    y += w.amplitude * depthAtten * Math.sin(phase);
  }
  return y;
}

export function sampleOceanWaveSurface(
  x: number,
  z: number,
  elapsedSeconds: number,
  out: OceanWaveSample,
): OceanWaveSample {
  const terrainY = getTerrainHeight(x, z);
  const depthAtten = THREE.MathUtils.lerp(0.18, 1.0, smoothstepOcean(-0.25, 2.2, -terrainY));
  let y = WATER_LEVEL;
  let slopeX = 0;
  let slopeZ = 0;

  for (let i = 0; i < GERSTNER_WAVES.length; i += 1) {
    const w = GERSTNER_WAVES[i];
    const amp = w.amplitude * depthAtten;
    const phase = w.k * (w.dirX * x + w.dirZ * z) + w.speed * elapsedSeconds;
    const s = Math.sin(phase);
    const c = Math.cos(phase);
    y += amp * s;
    const wa = w.k * amp * c;
    slopeX += w.dirX * wa;
    slopeZ += w.dirZ * wa;
  }

  out.height = y;
  out.slopeX = slopeX;
  out.slopeZ = slopeZ;
  return out;
}

const OCEAN_VERTEX_SHADER = /* glsl */ `
uniform float uTime;
uniform sampler2D uHeightMap;
uniform float uWorldSize;

varying vec3 vWorldPos;
varying vec3 vWaveNormal;

float sampleTerrainHeight(vec2 xz) {
  float halfWorld = uWorldSize * 0.5;
  if (abs(xz.x) >= halfWorld || abs(xz.y) >= halfWorld) {
    return -5.0;
  }
  vec2 uv = (xz + halfWorld) / uWorldSize;
  return texture2D(uHeightMap, uv).r * 10.0 - 5.0;
}

void gerstnerWave(
  vec2 xz,
  float angle,
  float wavelength,
  float amplitude,
  float steepness,
  float speed,
  float depthAtten,
  inout vec3 offset,
  inout vec3 normalAccum
) {
  vec2 dir = vec2(cos(angle), sin(angle));
  float k = 6.2831853 / wavelength;
  float a = amplitude * depthAtten;
  float phase = k * dot(dir, xz) + speed * uTime;
  float c = cos(phase);
  float s = sin(phase);
  float q = steepness;

  offset.x += q * a * dir.x * c;
  offset.z += q * a * dir.y * c;
  offset.y += a * s;

  float wa = k * a;
  normalAccum.x -= dir.x * wa * c;
  normalAccum.z -= dir.y * wa * c;
  normalAccum.y -= q * wa * s;
}

void main() {
  vec4 worldBase = modelMatrix * vec4(position, 1.0);
  vec2 xz = worldBase.xz;

  float terrainY = sampleTerrainHeight(xz);
  float depthAtten = mix(0.18, 1.0, smoothstep(-0.25, 2.2, -terrainY));

  vec3 offset = vec3(0.0);
  vec3 normalAccum = vec3(0.0, 1.0, 0.0);

  // 6 non-orthogonal layered Gerstner swells with incommensurate wavelengths
  gerstnerWave(xz, 0.21, 29.0, 0.160, 0.22, 1.05, depthAtten, offset, normalAccum);
  gerstnerWave(xz, 1.38, 19.3, 0.115, 0.20, 1.32, depthAtten, offset, normalAccum);
  gerstnerWave(xz, 2.29, 12.7, 0.075, 0.18, 1.62, depthAtten, offset, normalAccum);
  gerstnerWave(xz, 3.67,  8.9, 0.050, 0.16, 1.98, depthAtten, offset, normalAccum);
  gerstnerWave(xz, 4.53,  5.7, 0.032, 0.14, 2.38, depthAtten, offset, normalAccum);
  gerstnerWave(xz, 5.71,  3.8, 0.020, 0.12, 2.85, depthAtten, offset, normalAccum);

  worldBase.xyz += offset;
  vWorldPos = worldBase.xyz;
  vWaveNormal = normalize(vec3(normalAccum.x, max(normalAccum.y, 0.2), normalAccum.z));

  gl_Position = projectionMatrix * viewMatrix * worldBase;
}
`;

const OCEAN_FRAGMENT_SHADER = /* glsl */ `
uniform float uTime;
uniform sampler2D uHeightMap;
uniform float uWorldSize;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uDeepColor;
uniform vec3 uShallowColor;
uniform vec3 uFoamColor;
uniform float uAmbientScale;
uniform float uEnvIntensity;
uniform vec3 uSkyHorizonColor;
uniform vec3 uSkyZenithColor;
uniform vec3 uFogColor;
uniform float uFogDensity;

varying vec3 vWorldPos;
varying vec3 vWaveNormal;

const mat2 OCTAVE_ROT = mat2(0.80, -0.60, 0.60, 0.80);

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);

  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));

  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm3(vec2 p) {
  float value = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 3; i++) {
    value += amp * valueNoise(p);
    p = OCTAVE_ROT * p * 2.03 + vec2(17.1, 31.7);
    amp *= 0.5;
  }
  return value;
}

float sampleWaterSurfaceDetail(vec2 xz, float time) {
  vec2 warp = vec2(
    fbm3(xz * 0.14 + vec2(time * 0.08, -time * 0.06)),
    fbm3(xz * 0.14 + vec2(-time * 0.07, time * 0.09) + 11.4)
  );
  float layerA = fbm3(xz * 0.42 + warp * 0.85 + vec2(time * 0.24, time * 0.17));
  float layerB = fbm3(xz * 0.68 - warp * 0.65 + vec2(-time * 0.21, time * 0.27));
  return layerA * 0.6 + layerB * 0.4;
}

float sampleTerrainHeight(vec2 xz) {
  float halfWorld = uWorldSize * 0.5;
  if (abs(xz.x) >= halfWorld || abs(xz.y) >= halfWorld) {
    return -5.0;
  }
  vec2 uv = (xz + halfWorld) / uWorldSize;
  return texture2D(uHeightMap, uv).r * 10.0 - 5.0;
}

void main() {
  vec2 xz = vWorldPos.xz;
  float distToCam = length(cameraPosition - vWorldPos);

  float detailAtten = 1.0 - smoothstep(22.0, 175.0, distToCam);
  vec3 rippleOffset = vec3(0.0);
  if (detailAtten > 0.02) {
    float eps = 0.22;
    float hC = sampleWaterSurfaceDetail(xz, uTime);
    float hX = sampleWaterSurfaceDetail(xz + vec2(eps, 0.0), uTime);
    float hZ = sampleWaterSurfaceDetail(xz + vec2(0.0, eps), uTime);

    rippleOffset = vec3(
      ((hC - hX) / eps) * 0.14 * detailAtten,
      0.0,
      ((hC - hZ) / eps) * 0.14 * detailAtten
    );
  }

  vec3 N = normalize(vWaveNormal + rippleOffset);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);

  float terrainY = sampleTerrainHeight(xz);
  float waterDepth = max(0.0, vWorldPos.y - terrainY);

  float shallowMask = 1.0 - smoothstep(0.1, 3.6, waterDepth);
  vec3 waterBase = mix(uDeepColor, uShallowColor, shallowMask * 0.9);

  // Organic lacy shoreline foam driven by terrain depth + rotated FBM
  float foamNoise = fbm3(xz * 0.95 + vec2(uTime * 0.18, -uTime * 0.14));
  float shorePulse = 0.5 + 0.5 * sin(waterDepth * 9.5 - uTime * 2.1 + foamNoise * 4.5);
  float innerFoam = (1.0 - smoothstep(0.02, 0.42, waterDepth)) * smoothstep(0.32, 0.68, foamNoise + 0.16);
  float outerSurfLine =
    smoothstep(0.22, 0.52, waterDepth) *
    (1.0 - smoothstep(0.52, 1.05, waterDepth)) *
    shorePulse *
    smoothstep(0.38, 0.72, foamNoise);
  float foamAmount = clamp(innerFoam * 0.78 + outerSurfLine * 0.52, 0.0, 1.0);
  waterBase = mix(waterBase, uFoamColor, foamAmount * 0.75);

  float nDotV = max(dot(N, V), 0.0);
  float fresnel = mix(0.04, 0.92, pow(1.0 - nDotV, 4.0));
  fresnel *= (1.0 - foamAmount * 0.65);

  vec3 R = reflect(-V, N);
  float skyBlend = clamp(R.y * 2.4, 0.0, 1.0);
  vec3 skyReflection = mix(uSkyHorizonColor, uSkyZenithColor, skyBlend);
  float horizonSheen =
    exp(-abs(R.y) * 9.0) *
    (0.28 + 0.35 * max(dot(normalize(vec3(R.x, 0.0, R.z)), normalize(vec3(L.x, 0.0, L.z))), 0.0));
  skyReflection += uSunColor * horizonSheen * uEnvIntensity * 0.55;

  vec3 H = normalize(L + V);
  float nDotH = max(dot(N, H), 0.0);
  float specTight = pow(nDotH, 210.0) * 2.1;
  float specBroad = pow(nDotH, 30.0) * 0.36;
  vec3 specular =
    uSunColor * (specTight + specBroad) * (1.0 - foamAmount * 0.7) * (1.0 + uEnvIntensity * 0.26);

  float nDotL = max(dot(N, L), 0.0);
  vec3 subsurface =
    uShallowColor *
    pow(max(dot(V, -L), 0.0), 3.0) *
    0.24 *
    (0.35 + 0.65 * shallowMask) *
    max(0.25, uAmbientScale);

  vec3 color =
    mix(waterBase * (uAmbientScale + (1.0 - uAmbientScale) * nDotL) + subsurface, skyReflection, fresnel) +
    specular;

  float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * distToCam * distToCam);
  color = mix(color, uFogColor, clamp(fogFactor, 0.0, 1.0));

  float shallowAlpha = mix(0.46, 1.0, smoothstep(0.06, 2.2, waterDepth));
  float waterAlpha = clamp(max(shallowAlpha, max(foamAmount * 0.9, fresnel * 0.85)), 0.46, 1.0);
  gl_FragColor = vec4(color, waterAlpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export class OceanSurface {
  public readonly mesh: THREE.Mesh;

  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly heightTexture: THREE.DataTexture;
  private readonly timeUniform: { value: number };
  private readonly sunDirUniform: { value: THREE.Vector3 };
  private readonly sunColorUniform: { value: THREE.Color };
  private readonly deepColorUniform: { value: THREE.Color };
  private readonly shallowColorUniform: { value: THREE.Color };
  private readonly foamColorUniform: { value: THREE.Color };
  private readonly ambientScaleUniform: { value: number };
  private readonly envIntensityUniform: { value: number };
  private readonly skyHorizonUniform: { value: THREE.Color };
  private readonly skyZenithUniform: { value: THREE.Color };
  private readonly fogColorUniform: { value: THREE.Color };
  private readonly fogDensityUniform: { value: number };

  constructor(options: OceanOptions) {
    this.geometry = new THREE.PlaneGeometry(2400, 2400, 144, 144);
    this.geometry.rotateX(-Math.PI / 2);

    // Non-linear axis warp concentrates wave vertices near the 600m island while spanning 2400m
    const posAttr = this.geometry.attributes.position as THREE.BufferAttribute;
    const halfSpan = 1200;
    for (let i = 0; i < posAttr.count; i += 1) {
      const ux = posAttr.getX(i) / halfSpan;
      const uz = posAttr.getZ(i) / halfSpan;
      const wx = Math.sign(ux) * (0.38 * Math.abs(ux) + 0.62 * ux * ux) * halfSpan;
      const wz = Math.sign(uz) * (0.38 * Math.abs(uz) + 0.62 * uz * uz) * halfSpan;
      posAttr.setX(i, wx);
      posAttr.setZ(i, wz);
    }
    posAttr.needsUpdate = true;
    this.geometry.computeBoundingSphere();

    this.heightTexture = createTerrainHeightTexture(256);
    this.timeUniform = { value: 0 };
    this.sunDirUniform = { value: options.sunDir.clone() };
    this.sunColorUniform = { value: new THREE.Color(0xffca7a) };
    this.deepColorUniform = { value: new THREE.Color(0x0a2336) };
    this.shallowColorUniform = { value: new THREE.Color(0x1c6670) };
    this.foamColorUniform = { value: new THREE.Color(0xf2e8d6) };
    this.ambientScaleUniform = { value: 0.64 };
    this.envIntensityUniform = { value: 0.95 };
    this.skyHorizonUniform = { value: new THREE.Color(0xf8af5e) };
    this.skyZenithUniform = { value: new THREE.Color(0x1b2449) };
    this.fogColorUniform = { value: new THREE.Color(options.fogColor) };
    this.fogDensityUniform = { value: options.fogDensity };

    this.material = new THREE.ShaderMaterial({
      vertexShader: OCEAN_VERTEX_SHADER,
      fragmentShader: OCEAN_FRAGMENT_SHADER,
      uniforms: {
        uTime: this.timeUniform,
        uHeightMap: { value: this.heightTexture },
        uWorldSize: { value: ISLAND_WORLD_SIZE },
        uSunDir: this.sunDirUniform,
        uSunColor: this.sunColorUniform,
        uDeepColor: this.deepColorUniform,
        uShallowColor: this.shallowColorUniform,
        uFoamColor: this.foamColorUniform,
        uAmbientScale: this.ambientScaleUniform,
        uEnvIntensity: this.envIntensityUniform,
        uSkyHorizonColor: this.skyHorizonUniform,
        uSkyZenithColor: this.skyZenithUniform,
        uFogColor: this.fogColorUniform,
        uFogDensity: this.fogDensityUniform,
      },
      transparent: true,
      depthWrite: false,
      fog: false,
    });

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.name = 'TropicalOcean';
    this.mesh.position.y = 0;
    this.mesh.renderOrder = 1;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
  }

  public applyAtmosphere(state: AtmosphereState): void {
    this.sunDirUniform.value.copy(state.keyLightDir);
    this.sunColorUniform.value.copy(state.oceanSpecColor);
    this.deepColorUniform.value.copy(state.oceanDeepColor);
    this.shallowColorUniform.value.copy(state.oceanShallowColor);
    this.foamColorUniform.value.copy(state.oceanFoamColor);
    this.ambientScaleUniform.value = state.oceanAmbientScale;
    this.envIntensityUniform.value = state.envIntensity;
    this.skyHorizonUniform.value.copy(state.skyHorizonColor);
    this.skyZenithUniform.value.copy(state.skyZenithColor);
    this.fogColorUniform.value.copy(state.fogColor);
    this.fogDensityUniform.value = state.fogDensity;
  }

  public update(elapsedSeconds: number): void {
    this.timeUniform.value = elapsedSeconds;
  }

  public dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
    this.heightTexture.dispose();
  }
}
