import * as THREE from 'three';
import type { WeatherAtmosphereInput } from './WeatherSystem';

export type TimePreset = 'sunset' | 'dusk' | 'night' | 'day' | 'auto';

export type AtmospherePhaseName =
  | 'Tropical Day'
  | 'Golden Sunset'
  | 'Misty Dusk'
  | 'Starry Night';

export interface AtmosphereState {
  timeOfDay: number;
  preset: TimePreset;
  phaseName: AtmospherePhaseName;
  keyLightDir: THREE.Vector3;
  keyLightColor: THREE.Color;
  oceanSpecColor: THREE.Color;
  oceanDeepColor: THREE.Color;
  oceanShallowColor: THREE.Color;
  oceanFoamColor: THREE.Color;
  oceanAmbientScale: number;
  skyHorizonColor: THREE.Color;
  skyZenithColor: THREE.Color;
  fogColor: THREE.Color;
  fogDensity: number;
  lampFactor: number;
  windowFactor: number;
  lighthouseFactor: number;
  nightFactor: number;
  envIntensity: number;
  isStarryNight: boolean;
}

interface AtmosphereKeyframe {
  time: number;
  skyZenith: THREE.Color;
  skyUpper: THREE.Color;
  skyMid: THREE.Color;
  skyHorizon: THREE.Color;
  skyNadir: THREE.Color;
  sunTint: THREE.Color;
  horizonGlow: THREE.Color;
  fogColor: THREE.Color;
  fogDensity: number;
  keyColor: THREE.Color;
  keyIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  oceanDeep: THREE.Color;
  oceanShallow: THREE.Color;
  oceanSpec: THREE.Color;
  oceanFoam: THREE.Color;
  oceanAmbientScale: number;
  lampFactor: number;
  windowFactor: number;
  lighthouseFactor: number;
  nightFactor: number;
  envIntensity: number;
  starVisibility: number;
  moonVisibility: number;
}

const SHADOW_HALF_EXTENT = 34.0;
const SHADOW_MAP_RES = 1024;
const AUTO_DAY_DURATION_SECONDS = 120;
const STAR_COUNT = 1150;
const STAR_RADIUS = 1420;
const SUN_DIST = 1340;
const MOON_DIST = 1300;

const PRESET_TARGET_TIME: Record<Exclude<TimePreset, 'auto'>, number> = {
  day: 0.25,
  sunset: 0.50,
  dusk: 0.67,
  night: 0.85,
};

const PRESET_CYCLE_ORDER: readonly TimePreset[] = [
  'sunset',
  'dusk',
  'night',
  'day',
  'auto',
];

const SKY_VERTEX_SHADER = /* glsl */ `
varying vec3 vWorldDir;

void main() {
  vWorldDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform vec3 uZenithColor;
uniform vec3 uUpperColor;
uniform vec3 uMidColor;
uniform vec3 uHorizonColor;
uniform vec3 uNadirColor;
uniform vec3 uSunTint;
uniform vec3 uHorizonGlowColor;
uniform float uSunIntensity;
uniform float uMoonVisibility;
uniform float uStarVisibility;
uniform float uCloudCover;
uniform float uStormIntensity;
uniform float uNightFactor;
uniform float uLightningFlash;

varying vec3 vWorldDir;

float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float noise2D(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbmCloud(vec2 p) {
  float v = 0.0;
  float amp = 0.52;
  vec2 shift = vec2(37.2, 17.9);
  for (int i = 0; i < 3; i++) {
    v += amp * noise2D(p);
    p = p * 2.06 + shift;
    amp *= 0.48;
  }
  return v;
}

void main() {
  vec3 dir = normalize(vWorldDir);
  float h = clamp(dir.y, -0.25, 1.0);

  vec3 skyColor;
  if (h < 0.0) {
    float t = smoothstep(-0.25, 0.0, h);
    skyColor = mix(uNadirColor, uHorizonColor, t);
  } else if (h < 0.14) {
    float t = smoothstep(0.0, 0.14, h);
    skyColor = mix(uHorizonColor, uMidColor, t);
  } else if (h < 0.42) {
    float t = smoothstep(0.14, 0.42, h);
    skyColor = mix(uMidColor, uUpperColor, t);
  } else {
    float t = smoothstep(0.42, 0.96, h);
    skyColor = mix(uUpperColor, uZenithColor, t);
  }

  // Broad atmospheric sun scattering glow (3D Sun sphere + corona renders on top)
  vec3 sunDirN = normalize(uSunDir);
  float sunCos = max(dot(dir, sunDirN), 0.0);
  float sunVisibility = smoothstep(-0.08, 0.09, sunDirN.y) * clamp(uSunIntensity, 0.0, 1.0);
  float sunHalo = (pow(sunCos, 5.0) * 0.28 + pow(sunCos, 24.0) * 0.40) * sunVisibility;
  skyColor += uSunTint * sunHalo;

  float horizonBand = exp(-abs(dir.y) * 14.0) * (0.14 + 0.24 * pow(sunCos, 3.0) * sunVisibility);
  skyColor += uHorizonGlowColor * horizonBand;

  // Soft Milky Way luminous band across dusk/night dome
  vec3 moonDirN = normalize(uMoonDir);
  float moonCos = max(dot(dir, moonDirN), 0.0);
  float moonAbove = smoothstep(-0.04, 0.12, moonDirN.y) * uMoonVisibility;
  if (moonAbove > 0.01) {
    float moonAtmos = pow(moonCos, 12.0) * 0.12 * moonAbove;
    skyColor += vec3(0.44, 0.60, 0.88) * moonAtmos;
  }

  if (uStarVisibility > 0.01 && dir.y > 0.01) {
    vec3 mwNormal = normalize(vec3(0.56, 0.34, -0.75));
    vec3 mwTangent = normalize(cross(mwNormal, vec3(0.0, 1.0, 0.0)));
    vec3 mwBitangent = cross(mwNormal, mwTangent);
    float bandDist = abs(dot(dir, mwNormal));
    float bandCoord = dot(dir, mwTangent);
    float bandWidth = dot(dir, mwBitangent);
    float mwCore = exp(-bandDist * bandDist * 19.0);
    float mwDetail = fbmCloud(vec2(bandCoord * 3.4 + 2.1, bandWidth * 6.5));
    float rift = smoothstep(0.0, 0.12, abs(bandDist - (mwDetail - 0.5) * 0.08));
    float altMask = smoothstep(0.02, 0.34, dir.y);
    float mwStrength = mwCore * (0.45 + 0.75 * mwDetail) * (0.65 + 0.35 * rift) * altMask * uStarVisibility * 0.34;
    skyColor += vec3(0.28, 0.39, 0.64) * mwStrength;
  }

  // Multi-layered drifting tropical clouds with sunset silver-linings & storm mood
  if (dir.y > 0.008) {
    float horizonFade = smoothstep(0.008, 0.17, dir.y);
    vec2 domeUV = dir.xz / (dir.y + 0.22);
    float driftRate = 1.0 + uStormIntensity * 1.45;
    float cLayer1 = fbmCloud(domeUV * 0.56 + vec2(0.0085, 0.0038) * uTime * driftRate);
    float cLayer2 = fbmCloud(domeUV * 1.24 + vec2(-0.0055, 0.0112) * uTime * driftRate + vec2(4.3, 1.7));
    float cloudNoise = cLayer1 * 0.68 + cLayer2 * 0.32;

    float coverThreshold = mix(0.51, 0.15, uCloudCover);
    float coverSoftness = mix(0.18, 0.28, uCloudCover);
    float rawCloud = smoothstep(coverThreshold, coverThreshold + coverSoftness, cloudNoise);
    float maxCloudOpacity = mix(0.68, 0.92, uCloudCover);
    float cloudAlpha = clamp(rawCloud * horizonFade * maxCloudOpacity, 0.0, 0.94);

    if (cloudAlpha > 0.005) {
      float cloudThickness = smoothstep(coverThreshold, coverThreshold + 0.42, cloudNoise);
      float dayNess = 1.0 - clamp(uNightFactor, 0.0, 1.0);

      vec3 dayLit = mix(vec3(0.96, 0.96, 0.94), uSunTint * 1.05, smoothstep(0.45, 0.05, sunDirN.y) * 0.72);
      vec3 clearLit = mix(vec3(0.16, 0.23, 0.35), dayLit, dayNess);
      vec3 stormLit = mix(vec3(0.12, 0.15, 0.22), vec3(0.42, 0.46, 0.52), dayNess);
      vec3 cloudLit = mix(clearLit, stormLit, uCloudCover * (0.72 + uStormIntensity * 0.24));

      vec3 clearShade = mix(vec3(0.08, 0.12, 0.22), uMidColor * 0.86, dayNess);
      vec3 stormShade = mix(vec3(0.06, 0.08, 0.13), vec3(0.24, 0.27, 0.33), dayNess);
      vec3 cloudShade = mix(clearShade, stormShade, uCloudCover * (0.78 + uStormIntensity * 0.2));

      float shadeMix = clamp(cloudThickness * 0.78 + (1.0 - cLayer2) * 0.22, 0.0, 1.0);
      vec3 cloudColor = mix(cloudLit, cloudShade, shadeMix);

      // Warm golden / coral forward-scattered silver-lining near Sun
      float sunForward = (pow(sunCos, 6.0) * 0.42 + pow(sunCos, 24.0) * 0.85) * sunVisibility;
      float edgeMask = 1.0 - cloudThickness * 0.55;
      cloudColor += uSunTint * sunForward * edgeMask * mix(1.0, 0.32, uCloudCover);

      // Subtle cool moonlit rim on clouds at night
      float moonRim = pow(moonCos, 10.0) * moonAbove * edgeMask;
      cloudColor += vec3(0.42, 0.58, 0.84) * moonRim * 0.36 * mix(1.0, 0.35, uStormIntensity);

      // Storm lightning illumination inside cloud bottoms
      if (uLightningFlash > 0.005) {
        cloudColor += vec3(0.75, 0.86, 1.0) * uLightningFlash * 0.46 * (0.45 + 0.55 * cloudThickness);
      }

      skyColor = mix(skyColor, cloudColor, cloudAlpha);
    }
  }

  gl_FragColor = vec4(skyColor, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const STAR_VERTEX_SHADER = /* glsl */ `
attribute float aSize;
attribute vec3 aColor;
attribute float aPhase;

uniform float uTime;
uniform float uPixelRatio;
uniform vec3 uMoonDir;
uniform float uMoonVisibility;

varying vec3 vColor;
varying float vAlpha;
varying float vBright;

void main() {
  vec3 dir = normalize(position);
  float horizonFade = smoothstep(0.03, 0.21, dir.y);
  float moonDot = max(dot(dir, normalize(uMoonDir)), 0.0);
  float moonSuppress = 1.0 - smoothstep(0.985, 0.999, moonDot) * clamp(uMoonVisibility, 0.0, 1.0);

  float twinkleSpeed = 1.3 + fract(aPhase * 0.37) * 2.2;
  float twinkle = 0.68 + 0.32 * sin(uTime * twinkleSpeed + aPhase);

  vColor = aColor;
  vAlpha = horizonFade * moonSuppress * twinkle;
  vBright = clamp((aSize - 3.6) / 5.0, 0.0, 1.0);

  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  gl_PointSize = clamp(aSize * uPixelRatio * (0.86 + 0.14 * twinkle), 1.5, 16.0);
}
`;

const STAR_FRAGMENT_SHADER = /* glsl */ `
uniform float uStarVisibility;

varying vec3 vColor;
varying float vAlpha;
varying float vBright;

void main() {
  vec2 uv = gl_PointCoord - 0.5;
  float distSq = dot(uv, uv);
  if (distSq > 0.25) {
    discard;
  }

  float core = exp(-distSq * 22.0);
  float crossSpike = max(exp(-abs(uv.x) * 20.0) * exp(-abs(uv.y) * 5.0),
                         exp(-abs(uv.y) * 20.0) * exp(-abs(uv.x) * 5.0)) * vBright * 0.55;
  float alpha = clamp((core + crossSpike) * vAlpha * uStarVisibility, 0.0, 1.0);
  if (alpha <= 0.004) {
    discard;
  }

  gl_FragColor = vec4(vColor * (1.05 + 0.25 * vBright), alpha);
}
`;

function createRadialGlowTexture(
  size: number,
  innerRgba: string,
  midRgba: string,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const c = size * 0.5;
    const grad = ctx.createRadialGradient(c, c, 0, c, c, c);
    grad.addColorStop(0.0, innerRgba);
    grad.addColorStop(0.28, midRgba);
    grad.addColorStop(0.66, 'rgba(255, 255, 255, 0.08)');
    grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createCrateredMoonTexture(size = 256): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Silvery ivory lunar regolith base
    ctx.fillStyle = '#e7edf7';
    ctx.fillRect(0, 0, size, size);

    // Deterministic pseudo-random helper
    let seed = 1337;
    const rnd = (): number => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    // Subtle global regolith mottling
    for (let i = 0; i < 220; i += 1) {
      const mx = rnd() * size;
      const my = rnd() * size;
      const mr = 8 + rnd() * 24;
      const shade = 212 + Math.floor(rnd() * 34);
      const grad = ctx.createRadialGradient(mx, my, 0, mx, my, mr);
      grad.addColorStop(0, `rgba(${shade}, ${shade + 4}, ${Math.min(255, shade + 10)}, 0.16)`);
      grad.addColorStop(1, 'rgba(220, 228, 240, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(mx, my, mr, 0, Math.PI * 2);
      ctx.fill();
    }

    // Hero lunar basalt maria concentrated around u = 0.5 (x = 128, facing viewer)
    const maria: Array<[number, number, number, number, number]> = [
      [0.44, 0.36, 0.13, 0.10, 0.44], // Mare Imbrium
      [0.57, 0.42, 0.11, 0.09, 0.42], // Mare Serenitatis
      [0.62, 0.55, 0.12, 0.08, 0.40], // Mare Tranquillitatis
      [0.37, 0.50, 0.13, 0.15, 0.38], // Oceanus Procellarum
      [0.50, 0.57, 0.07, 0.06, 0.34], // Mare Vaporum
      [0.69, 0.49, 0.06, 0.07, 0.42], // Mare Crisium
      [0.43, 0.66, 0.09, 0.07, 0.32], // Mare Nubium
      [0.18, 0.46, 0.10, 0.09, 0.30], // Far side subtle maria
      [0.84, 0.48, 0.10, 0.09, 0.30],
    ];

    for (let i = 0; i < maria.length; i += 1) {
      const [ux, uy, rx, ry, alpha] = maria[i];
      const cx = ux * size;
      const cy = uy * size;
      const rad = Math.max(rx, ry) * size;
      const grad = ctx.createRadialGradient(cx, cy, rad * 0.12, cx, cy, rad);
      grad.addColorStop(0, `rgba(116, 128, 150, ${alpha})`);
      grad.addColorStop(0.62, `rgba(134, 146, 168, ${alpha * 0.72})`);
      grad.addColorStop(1, 'rgba(160, 172, 192, 0)');
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(rx / Math.max(rx, ry), ry / Math.max(rx, ry));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, rad, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Crisp impact craters with recessed dark floor & bright sun-kissed rim
    const drawCrater = (cx: number, cy: number, r: number, depth: number): void => {
      // Soft outer ejecta highlight
      const rimGrad = ctx.createRadialGradient(
        cx - r * 0.16,
        cy - r * 0.16,
        r * 0.7,
        cx,
        cy,
        r * 1.45,
      );
      rimGrad.addColorStop(0, `rgba(255, 255, 255, ${0.22 * depth})`);
      rimGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = rimGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 1.45, 0, Math.PI * 2);
      ctx.fill();

      // Crater basin shadow gradient (lit from upper-left)
      const bowlGrad = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
      bowlGrad.addColorStop(0, `rgba(88, 98, 118, ${0.55 * depth})`);
      bowlGrad.addColorStop(0.55, `rgba(176, 186, 204, ${0.24 * depth})`);
      bowlGrad.addColorStop(1, `rgba(246, 250, 255, ${0.42 * depth})`);
      ctx.fillStyle = bowlGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();

      // Thin crescent rim highlight
      ctx.strokeStyle = `rgba(255, 255, 255, ${0.38 * depth})`;
      ctx.lineWidth = Math.max(0.9, r * 0.11);
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.94, Math.PI * 0.85, Math.PI * 1.85);
      ctx.stroke();

      // Thin shadow inner lip
      ctx.strokeStyle = `rgba(74, 84, 102, ${0.36 * depth})`;
      ctx.lineWidth = Math.max(0.8, r * 0.1);
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.92, -Math.PI * 0.15, Math.PI * 0.75);
      ctx.stroke();
    };

    // Notable named-style hero craters on visible face (near u = 0.5)
    drawCrater(0.49 * size, 0.74 * size, 13, 1.0); // Tycho-like bright southern crater
    drawCrater(0.41 * size, 0.48 * size, 10, 0.95); // Copernicus-like
    drawCrater(0.55 * size, 0.30 * size, 8.5, 0.9);
    drawCrater(0.60 * size, 0.66 * size, 9.5, 0.9);
    drawCrater(0.35 * size, 0.36 * size, 7.5, 0.85);

    // Scatter smaller micro craters all around
    for (let i = 0; i < 40; i += 1) {
      const cx = (0.08 + rnd() * 0.84) * size;
      const cy = (0.14 + rnd() * 0.72) * size;
      const r = 2.4 + rnd() * 6.5;
      drawCrater(cx, cy, r, 0.55 + rnd() * 0.4);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildKeyframes(): AtmosphereKeyframe[] {
  return [
    {
      // Early Dawn / Pre-sunrise transition
      time: 0.0,
      skyZenith: new THREE.Color(0x111a36),
      skyUpper: new THREE.Color(0x362b52),
      skyMid: new THREE.Color(0x9a4d4c),
      skyHorizon: new THREE.Color(0xe59062),
      skyNadir: new THREE.Color(0x52313a),
      sunTint: new THREE.Color(0xffaf6e),
      horizonGlow: new THREE.Color(0xff985a),
      fogColor: new THREE.Color(0x7e5456),
      fogDensity: 0.0028,
      keyColor: new THREE.Color(0xffb478),
      keyIntensity: 0.88,
      hemiSky: new THREE.Color(0x9e8ab4),
      hemiGround: new THREE.Color(0x4a3d46),
      hemiIntensity: 0.88,
      oceanDeep: new THREE.Color(0x0c2238),
      oceanShallow: new THREE.Color(0x1c5766),
      oceanSpec: new THREE.Color(0xffbb7c),
      oceanFoam: new THREE.Color(0xdfd0be),
      oceanAmbientScale: 0.44,
      lampFactor: 0.65,
      windowFactor: 0.45,
      lighthouseFactor: 0.75,
      nightFactor: 0.42,
      envIntensity: 0.11,
      starVisibility: 0.42,
      moonVisibility: 0.48,
    },
    {
      // Tropical Day — crisp blue-turquoise sky, clear ocean, vibrant sunlit shadows
      time: 0.25,
      skyZenith: new THREE.Color(0x175a9e),
      skyUpper: new THREE.Color(0x3b86c7),
      skyMid: new THREE.Color(0x74b5db),
      skyHorizon: new THREE.Color(0xbce0ea),
      skyNadir: new THREE.Color(0x5a8ca4),
      sunTint: new THREE.Color(0xfff1d6),
      horizonGlow: new THREE.Color(0xd7eef2),
      fogColor: new THREE.Color(0x9ec9da),
      fogDensity: 0.0016,
      keyColor: new THREE.Color(0xfff3de),
      keyIntensity: 2.25,
      hemiSky: new THREE.Color(0xbfe4ff),
      hemiGround: new THREE.Color(0x7a8064),
      hemiIntensity: 1.45,
      oceanDeep: new THREE.Color(0x0a3d5c),
      oceanShallow: new THREE.Color(0x1e8f96),
      oceanSpec: new THREE.Color(0xfff6e0),
      oceanFoam: new THREE.Color(0xf2efe6),
      oceanAmbientScale: 0.78,
      lampFactor: 0.0,
      windowFactor: 0.0,
      lighthouseFactor: 0.14,
      nightFactor: 0.0,
      envIntensity: 0.22,
      starVisibility: 0.0,
      moonVisibility: 0.0,
    },
    {
      // Golden Sunset — warm golden-hour atmosphere with rich sky/ground bounce
      time: 0.50,
      skyZenith: new THREE.Color(0x1b2449),
      skyUpper: new THREE.Color(0x5f3c6a),
      skyMid: new THREE.Color(0xc85c3a),
      skyHorizon: new THREE.Color(0xf8af5e),
      skyNadir: new THREE.Color(0x9a4b34),
      sunTint: new THREE.Color(0xffc978),
      horizonGlow: new THREE.Color(0xffaa58),
      fogColor: new THREE.Color(0xc97856),
      fogDensity: 0.0024,
      keyColor: new THREE.Color(0xffbe74),
      keyIntensity: 2.35,
      hemiSky: new THREE.Color(0xffd2a0),
      hemiGround: new THREE.Color(0x6e5544),
      hemiIntensity: 1.48,
      oceanDeep: new THREE.Color(0x0a2336),
      oceanShallow: new THREE.Color(0x1c6670),
      oceanSpec: new THREE.Color(0xffca7a),
      oceanFoam: new THREE.Color(0xf2e8d6),
      oceanAmbientScale: 0.66,
      lampFactor: 0.44,
      windowFactor: 0.34,
      lighthouseFactor: 0.58,
      nightFactor: 0.08,
      envIntensity: 0.18,
      starVisibility: 0.04,
      moonVisibility: 0.0,
    },
    {
      // Misty Dusk — violet-indigo twilight & coastal mist awakening town lamps & stars
      time: 0.67,
      skyZenith: new THREE.Color(0x0b1229),
      skyUpper: new THREE.Color(0x272046),
      skyMid: new THREE.Color(0x633556),
      skyHorizon: new THREE.Color(0xa65c52),
      skyNadir: new THREE.Color(0x2b2438),
      sunTint: new THREE.Color(0xff8e5a),
      horizonGlow: new THREE.Color(0xb65e54),
      fogColor: new THREE.Color(0x463952),
      fogDensity: 0.0032,
      keyColor: new THREE.Color(0xd2856c),
      keyIntensity: 0.96,
      hemiSky: new THREE.Color(0x8c7ab0),
      hemiGround: new THREE.Color(0x3b354a),
      hemiIntensity: 0.88,
      oceanDeep: new THREE.Color(0x071728),
      oceanShallow: new THREE.Color(0x124250),
      oceanSpec: new THREE.Color(0xe69578),
      oceanFoam: new THREE.Color(0xb8aea6),
      oceanAmbientScale: 0.38,
      lampFactor: 0.90,
      windowFactor: 0.84,
      lighthouseFactor: 0.86,
      nightFactor: 0.56,
      envIntensity: 0.09,
      starVisibility: 0.65,
      moonVisibility: 0.78,
    },
    {
      // Starry Night — midnight sapphire sky, silver cratered moon, glowing town & fireflies
      time: 0.85,
      skyZenith: new THREE.Color(0x030714),
      skyUpper: new THREE.Color(0x071228),
      skyMid: new THREE.Color(0x0d1c36),
      skyHorizon: new THREE.Color(0x162a48),
      skyNadir: new THREE.Color(0x08101e),
      sunTint: new THREE.Color(0x7898c8),
      horizonGlow: new THREE.Color(0x182b47),
      fogColor: new THREE.Color(0x0c1526),
      fogDensity: 0.0029,
      keyColor: new THREE.Color(0x88b0e6),
      keyIntensity: 0.68,
      hemiSky: new THREE.Color(0x325086),
      hemiGround: new THREE.Color(0x18253a),
      hemiIntensity: 0.52,
      oceanDeep: new THREE.Color(0x040d1a),
      oceanShallow: new THREE.Color(0x0b2938),
      oceanSpec: new THREE.Color(0x9ac0f2),
      oceanFoam: new THREE.Color(0x526478),
      oceanAmbientScale: 0.24,
      lampFactor: 1.0,
      windowFactor: 1.0,
      lighthouseFactor: 1.0,
      nightFactor: 1.0,
      envIntensity: 0.04,
      starVisibility: 1.0,
      moonVisibility: 1.0,
    },
  ];
}

export class AtmosphereSystem {
  public readonly state: AtmosphereState;

  private readonly keyframes = buildKeyframes();
  private readonly keyLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly skyMesh: THREE.Mesh;
  private readonly skyGeometry: THREE.BufferGeometry;
  private readonly skyMaterial: THREE.ShaderMaterial;

  // Celestial dome (stars + 3D Sun + 3D cratered Moon, all fog: false & depthWrite: false)
  private readonly celestialGroup: THREE.Group;
  private readonly starGeometry: THREE.BufferGeometry;
  private readonly starMaterial: THREE.ShaderMaterial;
  private readonly starField: THREE.Points;

  private readonly sunGeometry: THREE.BufferGeometry;
  private readonly sunMaterial: THREE.MeshBasicMaterial;
  private readonly sunMesh: THREE.Mesh;
  private readonly sunCoronaTexture: THREE.CanvasTexture;
  private readonly sunCoronaMaterial: THREE.SpriteMaterial;
  private readonly sunCorona: THREE.Sprite;

  private readonly moonGeometry: THREE.BufferGeometry;
  private readonly moonTexture: THREE.CanvasTexture;
  private readonly moonMaterial: THREE.MeshBasicMaterial;
  private readonly moonMesh: THREE.Mesh;
  private readonly moonHaloTexture: THREE.CanvasTexture;
  private readonly moonHaloMaterial: THREE.SpriteMaterial;
  private readonly moonHalo: THREE.Sprite;

  private sceneRef: THREE.Scene | null = null;
  private fogRef: THREE.FogExp2 | null = null;
  private bgColorRef: THREE.Color | null = null;

  private presetValue: TimePreset = 'sunset';
  private currentTime = PRESET_TARGET_TIME.sunset;
  private targetTime = PRESET_TARGET_TIME.sunset;

  private readonly sunDirScratch = new THREE.Vector3(-0.62, 0.22, -0.755).normalize();
  private readonly moonDirScratch = new THREE.Vector3(0.45, 0.62, -0.64).normalize();
  private readonly worldUpScratch = new THREE.Vector3(0, 1, 0);
  private readonly lightRightScratch = new THREE.Vector3();
  private readonly lightUpScratch = new THREE.Vector3();
  private readonly focusScratch = new THREE.Vector3();
  private readonly snappedTargetScratch = new THREE.Vector3();
  private readonly overcastZenithScratch = new THREE.Color();
  private readonly overcastUpperScratch = new THREE.Color();
  private readonly overcastMidScratch = new THREE.Color();
  private readonly overcastHorizonScratch = new THREE.Color();
  private readonly overcastFogScratch = new THREE.Color();
  private readonly overcastHemiSkyScratch = new THREE.Color();
  private readonly lightningHemiScratch = new THREE.Color(0xcfe4ff);
  private readonly lightningSkyScratch = new THREE.Color(0xb8d4f5);
  private readonly sunHighColorScratch = new THREE.Color(0xfff9e8);
  private readonly sunLowColorScratch = new THREE.Color(0xffcf84);

  private readonly skyZenithUniform = { value: new THREE.Color() };
  private readonly skyUpperUniform = { value: new THREE.Color() };
  private readonly skyMidUniform = { value: new THREE.Color() };
  private readonly skyHorizonUniform = { value: new THREE.Color() };
  private readonly skyNadirUniform = { value: new THREE.Color() };
  private readonly skySunTintUniform = { value: new THREE.Color() };
  private readonly skyHorizonGlowUniform = { value: new THREE.Color() };
  private readonly skyTimeUniform = { value: 0 };
  private readonly skySunIntensityUniform = { value: 1 };
  private readonly skyMoonVisUniform = { value: 0 };
  private readonly skyStarVisUniform = { value: 0 };
  private readonly skyCloudCoverUniform = { value: 0 };
  private readonly skyStormIntensityUniform = { value: 0 };
  private readonly skyNightFactorUniform = { value: 0.08 };
  private readonly skyLightningFlashUniform = { value: 0 };
  private readonly starPixelRatioUniform = { value: 1 };

  constructor() {
    this.state = {
      timeOfDay: this.currentTime,
      preset: this.presetValue,
      phaseName: 'Golden Sunset',
      keyLightDir: new THREE.Vector3(-0.62, 0.22, -0.755).normalize(),
      keyLightColor: new THREE.Color(0xffbe74),
      oceanSpecColor: new THREE.Color(0xffca7a),
      oceanDeepColor: new THREE.Color(0x0a2336),
      oceanShallowColor: new THREE.Color(0x1c6670),
      oceanFoamColor: new THREE.Color(0xf2e8d6),
      oceanAmbientScale: 0.66,
      skyHorizonColor: new THREE.Color(0xf8af5e),
      skyZenithColor: new THREE.Color(0x1b2449),
      fogColor: new THREE.Color(0xc97856),
      fogDensity: 0.0024,
      lampFactor: 0.44,
      windowFactor: 0.34,
      lighthouseFactor: 0.58,
      nightFactor: 0.08,
      envIntensity: 0.18,
      isStarryNight: false,
    };

    // Single shadow-casting directional light (Sun by day/sunset/dusk, Moon at night)
    this.keyLight = new THREE.DirectionalLight(0xffbe74, 2.35);
    this.keyLight.position.copy(this.state.keyLightDir).multiplyScalar(120);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(SHADOW_MAP_RES, SHADOW_MAP_RES);
    this.keyLight.shadow.camera.left = -SHADOW_HALF_EXTENT;
    this.keyLight.shadow.camera.right = SHADOW_HALF_EXTENT;
    this.keyLight.shadow.camera.top = SHADOW_HALF_EXTENT;
    this.keyLight.shadow.camera.bottom = -SHADOW_HALF_EXTENT;
    this.keyLight.shadow.camera.near = 24;
    this.keyLight.shadow.camera.far = 220;
    this.keyLight.shadow.bias = -0.00045;
    this.keyLight.shadow.normalBias = 0.035;
    this.keyLight.shadow.radius = 1.75;

    // Single Hemisphere ambient fill
    this.hemiLight = new THREE.HemisphereLight(0xffd2a0, 0x6e5544, 1.48);

    this.skyGeometry = new THREE.SphereGeometry(1500, 32, 20);
    this.skyMaterial = new THREE.ShaderMaterial({
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
      uniforms: {
        uTime: this.skyTimeUniform,
        uSunDir: { value: this.sunDirScratch },
        uMoonDir: { value: this.moonDirScratch },
        uZenithColor: this.skyZenithUniform,
        uUpperColor: this.skyUpperUniform,
        uMidColor: this.skyMidUniform,
        uHorizonColor: this.skyHorizonUniform,
        uNadirColor: this.skyNadirUniform,
        uSunTint: this.skySunTintUniform,
        uHorizonGlowColor: this.skyHorizonGlowUniform,
        uSunIntensity: this.skySunIntensityUniform,
        uMoonVisibility: this.skyMoonVisUniform,
        uStarVisibility: this.skyStarVisUniform,
        uCloudCover: this.skyCloudCoverUniform,
        uStormIntensity: this.skyStormIntensityUniform,
        uNightFactor: this.skyNightFactorUniform,
        uLightningFlash: this.skyLightningFlashUniform,
      },
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });

    this.skyMesh = new THREE.Mesh(this.skyGeometry, this.skyMaterial);
    this.skyMesh.name = 'DynamicEquatorialSky';
    this.skyMesh.frustumCulled = false;
    this.skyMesh.renderOrder = -10;

    // Celestial group tracks player XZ so stars/Sun/Moon sit infinitely far without clipping
    this.celestialGroup = new THREE.Group();
    this.celestialGroup.name = 'CelestialDome';

    this.starGeometry = this.buildStarfieldGeometry();
    this.starMaterial = new THREE.ShaderMaterial({
      vertexShader: STAR_VERTEX_SHADER,
      fragmentShader: STAR_FRAGMENT_SHADER,
      uniforms: {
        uTime: this.skyTimeUniform,
        uStarVisibility: this.skyStarVisUniform,
        uPixelRatio: this.starPixelRatioUniform,
        uMoonDir: { value: this.moonDirScratch },
        uMoonVisibility: this.skyMoonVisUniform,
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    this.starField = new THREE.Points(this.starGeometry, this.starMaterial);
    this.starField.name = 'StarfieldDome';
    this.starField.frustumCulled = false;
    this.starField.renderOrder = -9;

    // Real 3D Glowing Sun Disc + Soft Corona
    this.sunGeometry = new THREE.SphereGeometry(42, 20, 16);
    this.sunMaterial = new THREE.MeshBasicMaterial({
      color: 0xfff6dc,
      transparent: true,
      opacity: 1,
      fog: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.sunMesh = new THREE.Mesh(this.sunGeometry, this.sunMaterial);
    this.sunMesh.name = 'Sun3DDisc';
    this.sunMesh.frustumCulled = false;
    this.sunMesh.renderOrder = -8;

    this.sunCoronaTexture = createRadialGlowTexture(
      128,
      'rgba(255, 248, 224, 0.95)',
      'rgba(255, 204, 128, 0.42)',
    );
    this.sunCoronaMaterial = new THREE.SpriteMaterial({
      map: this.sunCoronaTexture,
      color: 0xffd186,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      fog: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.sunCorona = new THREE.Sprite(this.sunCoronaMaterial);
    this.sunCorona.name = 'SunCoronaGlow';
    this.sunCorona.scale.set(340, 340, 1);
    this.sunCorona.frustumCulled = false;
    this.sunCorona.renderOrder = -8;

    // Real 3D Cratered Full Moon + Silvery Halo
    this.moonGeometry = new THREE.SphereGeometry(40, 24, 18);
    this.moonTexture = createCrateredMoonTexture(256);
    this.moonMaterial = new THREE.MeshBasicMaterial({
      map: this.moonTexture,
      color: 0xf4f8ff,
      transparent: true,
      opacity: 1,
      fog: false,
      depthWrite: false,
    });
    this.moonMesh = new THREE.Mesh(this.moonGeometry, this.moonMaterial);
    this.moonMesh.name = 'CrateredMoon3D';
    this.moonMesh.frustumCulled = false;
    this.moonMesh.renderOrder = -8;

    this.moonHaloTexture = createRadialGlowTexture(
      128,
      'rgba(232, 242, 255, 0.82)',
      'rgba(152, 192, 245, 0.28)',
    );
    this.moonHaloMaterial = new THREE.SpriteMaterial({
      map: this.moonHaloTexture,
      color: 0xa4c6f5,
      transparent: true,
      opacity: 0.56,
      blending: THREE.AdditiveBlending,
      fog: false,
      depthWrite: false,
    });
    this.moonHalo = new THREE.Sprite(this.moonHaloMaterial);
    this.moonHalo.name = 'MoonSilveryHalo';
    this.moonHalo.scale.set(270, 270, 1);
    this.moonHalo.frustumCulled = false;
    this.moonHalo.renderOrder = -8;

    this.celestialGroup.add(
      this.starField,
      this.sunCorona,
      this.sunMesh,
      this.moonHalo,
      this.moonMesh,
    );

    this.evaluateAtTime(this.currentTime, 0);
  }

  public init(scene: THREE.Scene, rootGroup: THREE.Group): void {
    this.sceneRef = scene;
    this.bgColorRef = new THREE.Color().copy(this.state.fogColor);
    this.fogRef = new THREE.FogExp2(this.state.fogColor.getHex(), this.state.fogDensity);
    scene.background = this.bgColorRef;
    scene.fog = this.fogRef;

    rootGroup.add(this.skyMesh);
    rootGroup.add(this.celestialGroup);
    rootGroup.add(this.keyLight);
    rootGroup.add(this.keyLight.target);
    rootGroup.add(this.hemiLight);

    this.evaluateAtTime(this.currentTime, 0);
  }

  public setPreset(preset: TimePreset, instant = false, overrideTime?: number): void {
    this.presetValue = preset;
    this.state.preset = preset;
    if (preset !== 'auto') {
      this.targetTime = PRESET_TARGET_TIME[preset];
    }

    if (instant) {
      if (preset === 'auto' && overrideTime !== undefined && Number.isFinite(overrideTime)) {
        this.currentTime = ((overrideTime % 1) + 1) % 1;
      } else if (preset !== 'auto') {
        this.currentTime = this.targetTime;
      }
      this.evaluateAtTime(this.currentTime, 0);
    }
  }

  public getPreset(): TimePreset {
    return this.presetValue;
  }

  public cyclePreset(): TimePreset {
    const idx = PRESET_CYCLE_ORDER.indexOf(this.presetValue);
    const next = PRESET_CYCLE_ORDER[(idx + 1) % PRESET_CYCLE_ORDER.length];
    this.setPreset(next);
    return next;
  }

  public update(
    deltaSeconds: number,
    elapsedSeconds: number,
    focusPos?: THREE.Vector3,
    weather?: WeatherAtmosphereInput,
  ): void {
    const dt = Math.min(deltaSeconds, 0.1);

    if (this.presetValue === 'auto') {
      this.currentTime = (this.currentTime + dt / AUTO_DAY_DURATION_SECONDS) % 1;
    } else {
      let diff = this.targetTime - this.currentTime;
      if (diff > 0.5) diff -= 1;
      if (diff < -0.5) diff += 1;
      const blend = 1 - Math.exp(-3.4 * dt);
      this.currentTime = (this.currentTime + diff * blend + 1) % 1;
    }

    this.evaluateAtTime(this.currentTime, elapsedSeconds, weather);

    if (focusPos) {
      this.skyMesh.position.set(focusPos.x, 0, focusPos.z);
      this.celestialGroup.position.set(focusPos.x, 0, focusPos.z);
      this.updateShadowFocus(focusPos.x, focusPos.y, focusPos.z);
    }
  }

  public dispose(): void {
    this.skyMesh.removeFromParent();
    this.celestialGroup.removeFromParent();
    this.keyLight.removeFromParent();
    this.keyLight.target.removeFromParent();
    this.hemiLight.removeFromParent();

    this.skyGeometry.dispose();
    this.skyMaterial.dispose();

    this.starGeometry.dispose();
    this.starMaterial.dispose();

    this.sunGeometry.dispose();
    this.sunMaterial.dispose();
    this.sunCoronaTexture.dispose();
    this.sunCoronaMaterial.dispose();

    this.moonGeometry.dispose();
    this.moonTexture.dispose();
    this.moonMaterial.dispose();
    this.moonHaloTexture.dispose();
    this.moonHaloMaterial.dispose();

    this.sceneRef = null;
    this.fogRef = null;
    this.bgColorRef = null;
  }

  private buildStarfieldGeometry(): THREE.BufferGeometry {
    const positions = new Float32Array(STAR_COUNT * 3);
    const sizes = new Float32Array(STAR_COUNT);
    const colors = new Float32Array(STAR_COUNT * 3);
    const phases = new Float32Array(STAR_COUNT);

    // Tilted Milky Way plane basis (matches shader Milky Way band!)
    const mwNormal = new THREE.Vector3(0.56, 0.34, -0.75).normalize();
    const mwTangent = new THREE.Vector3().crossVectors(mwNormal, new THREE.Vector3(0, 1, 0)).normalize();
    const mwBitangent = new THREE.Vector3().crossVectors(mwNormal, mwTangent).normalize();
    const dir = new THREE.Vector3();

    let seed = 42069;
    const rnd = (): number => {
      seed = (seed * 48271) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    for (let i = 0; i < STAR_COUNT; i += 1) {
      const alongMilkyWay = i < Math.floor(STAR_COUNT * 0.36);

      if (alongMilkyWay) {
        const theta = rnd() * Math.PI * 2;
        const spread = (rnd() + rnd() - 1) * 0.24;
        dir
          .set(0, 0, 0)
          .addScaledVector(mwTangent, Math.cos(theta))
          .addScaledVector(mwBitangent, Math.sin(theta))
          .addScaledVector(mwNormal, spread)
          .normalize();
        if (dir.y < 0.04) {
          dir.y = 0.04 + rnd() * 0.72;
          dir.normalize();
        }
      } else {
        const y = 0.04 + rnd() * 0.96;
        const rXZ = Math.sqrt(Math.max(0, 1 - y * y));
        const phi = rnd() * Math.PI * 2;
        dir.set(Math.cos(phi) * rXZ, y, Math.sin(phi) * rXZ);
      }

      const i3 = i * 3;
      positions[i3] = dir.x * STAR_RADIUS;
      positions[i3 + 1] = dir.y * STAR_RADIUS;
      positions[i3 + 2] = dir.z * STAR_RADIUS;

      // 3-tier star magnitude distribution: tiny pinpoints, medium stars, rare beacons
      const tierRoll = rnd();
      if (tierRoll > 0.975) {
        sizes[i] = 7.2 + rnd() * 1.8;
      } else if (tierRoll > 0.85) {
        sizes[i] = 4.4 + rnd() * 2.1;
      } else {
        sizes[i] = 2.0 + rnd() * 2.0;
      }

      // Spectral tints: sapphire-white, crisp white, warm gold
      const temp = rnd();
      if (temp < 0.35) {
        colors[i3] = 0.78;
        colors[i3 + 1] = 0.89;
        colors[i3 + 2] = 1.0;
      } else if (temp < 0.78) {
        colors[i3] = 0.96;
        colors[i3 + 1] = 0.97;
        colors[i3 + 2] = 1.0;
      } else {
        colors[i3] = 1.0;
        colors[i3 + 1] = 0.89;
        colors[i3 + 2] = 0.72;
      }

      phases[i] = rnd() * Math.PI * 2;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    return geo;
  }

  private updateShadowFocus(x: number, y: number, z: number): void {
    const dir = this.state.keyLightDir;
    if (Math.abs(dir.y) > 0.99) {
      this.worldUpScratch.set(0, 0, 1);
    } else {
      this.worldUpScratch.set(0, 1, 0);
    }

    this.lightRightScratch.crossVectors(this.worldUpScratch, dir).normalize();
    this.lightUpScratch.crossVectors(dir, this.lightRightScratch).normalize();

    this.focusScratch.set(x, y, z);
    const texelStep = (SHADOW_HALF_EXTENT * 2) / SHADOW_MAP_RES;
    const uCoord = this.focusScratch.dot(this.lightRightScratch);
    const vCoord = this.focusScratch.dot(this.lightUpScratch);
    const dCoord = this.focusScratch.dot(dir);

    const snappedU = Math.round(uCoord / texelStep) * texelStep;
    const snappedV = Math.round(vCoord / texelStep) * texelStep;

    this.snappedTargetScratch
      .set(0, 0, 0)
      .addScaledVector(this.lightRightScratch, snappedU)
      .addScaledVector(this.lightUpScratch, snappedV)
      .addScaledVector(dir, dCoord);

    this.keyLight.target.position.copy(this.snappedTargetScratch);
    this.keyLight.target.updateMatrixWorld();

    this.keyLight.position
      .copy(this.snappedTargetScratch)
      .addScaledVector(dir, 120);
  }

  private evaluateAtTime(
    time: number,
    elapsedSeconds: number,
    weather?: WeatherAtmosphereInput,
  ): void {
    const tNorm = ((time % 1) + 1) % 1;
    this.state.timeOfDay = tNorm;
    this.skyTimeUniform.value = elapsedSeconds;
    this.starPixelRatioUniform.value = Math.min(window.devicePixelRatio || 1, 2);

    // Find bounding keyframes around the cyclic [0, 1) timeline
    const frames = this.keyframes;
    let prev = frames[frames.length - 1];
    let next = frames[0];
    for (let i = 0; i < frames.length; i += 1) {
      if (frames[i].time <= tNorm) {
        prev = frames[i];
        next = frames[(i + 1) % frames.length];
      }
    }

    const span = next.time >= prev.time ? next.time - prev.time : 1 - prev.time + next.time;
    const rawStep = tNorm >= prev.time ? tNorm - prev.time : 1 - prev.time + tNorm;
    const alpha = span > 1e-5 ? THREE.MathUtils.clamp(rawStep / span, 0, 1) : 0;

    // Smoothstep makes preset holds and transitions feel cinematic
    const s = alpha * alpha * (3 - 2 * alpha);

    this.skyZenithUniform.value.copy(prev.skyZenith).lerp(next.skyZenith, s);
    this.skyUpperUniform.value.copy(prev.skyUpper).lerp(next.skyUpper, s);
    this.skyMidUniform.value.copy(prev.skyMid).lerp(next.skyMid, s);
    this.skyHorizonUniform.value.copy(prev.skyHorizon).lerp(next.skyHorizon, s);
    this.skyNadirUniform.value.copy(prev.skyNadir).lerp(next.skyNadir, s);
    this.skySunTintUniform.value.copy(prev.sunTint).lerp(next.sunTint, s);
    this.skyHorizonGlowUniform.value.copy(prev.horizonGlow).lerp(next.horizonGlow, s);

    this.state.fogColor.copy(prev.fogColor).lerp(next.fogColor, s);
    this.state.fogDensity = THREE.MathUtils.lerp(prev.fogDensity, next.fogDensity, s);

    this.state.keyLightColor.copy(prev.keyColor).lerp(next.keyColor, s);
    const baseKeyIntensity = THREE.MathUtils.lerp(prev.keyIntensity, next.keyIntensity, s);

    this.hemiLight.color.copy(prev.hemiSky).lerp(next.hemiSky, s);
    this.hemiLight.groundColor.copy(prev.hemiGround).lerp(next.hemiGround, s);
    this.hemiLight.intensity = THREE.MathUtils.lerp(prev.hemiIntensity, next.hemiIntensity, s);

    this.state.oceanDeepColor.copy(prev.oceanDeep).lerp(next.oceanDeep, s);
    this.state.oceanShallowColor.copy(prev.oceanShallow).lerp(next.oceanShallow, s);
    this.state.oceanSpecColor.copy(prev.oceanSpec).lerp(next.oceanSpec, s);
    this.state.oceanFoamColor.copy(prev.oceanFoam).lerp(next.oceanFoam, s);
    this.state.oceanAmbientScale = THREE.MathUtils.lerp(
      prev.oceanAmbientScale,
      next.oceanAmbientScale,
      s,
    );

    this.state.lampFactor = THREE.MathUtils.lerp(prev.lampFactor, next.lampFactor, s);
    this.state.windowFactor = THREE.MathUtils.lerp(prev.windowFactor, next.windowFactor, s);
    this.state.lighthouseFactor = THREE.MathUtils.lerp(
      prev.lighthouseFactor,
      next.lighthouseFactor,
      s,
    );
    this.state.nightFactor = THREE.MathUtils.lerp(prev.nightFactor, next.nightFactor, s);
    this.state.envIntensity = THREE.MathUtils.lerp(prev.envIntensity, next.envIntensity, s);
    this.skyStarVisUniform.value = THREE.MathUtils.lerp(
      prev.starVisibility,
      next.starVisibility,
      s,
    );
    this.skyMoonVisUniform.value = THREE.MathUtils.lerp(
      prev.moonVisibility,
      next.moonVisibility,
      s,
    );
    this.skyNightFactorUniform.value = this.state.nightFactor;

    // Sun trajectory: rises in +X at dawn (~0.02), high at Day (0.25),
    // sets low over western sea horizon at Golden Sunset (0.50), dips below horizon before Dusk (0.55)
    const isDayArc = tNorm >= 0.02 && tNorm <= 0.55;
    const dayPhase = isDayArc ? (tNorm - 0.02) / 0.53 : 1;
    let sunElev: number;
    if (isDayArc) {
      sunElev = Math.sin(dayPhase * Math.PI) * 0.84;
    } else {
      const belowPhase = tNorm > 0.55 ? (tNorm - 0.55) / 0.47 : (tNorm + 0.45) / 0.47;
      sunElev = -Math.sin(THREE.MathUtils.clamp(belowPhase, 0, 1) * Math.PI) * 0.22;
    }

    const horizProgress = isDayArc ? dayPhase : 1;
    const sunHorizX = THREE.MathUtils.lerp(0.68, -0.64, horizProgress);
    const sunHorizZ = THREE.MathUtils.lerp(-0.36, -0.78, horizProgress);
    const horizLen = Math.hypot(sunHorizX, sunHorizZ) || 1;
    const horizScale = Math.sqrt(Math.max(0.02, 1 - sunElev * sunElev));

    this.sunDirScratch.set(
      (sunHorizX / horizLen) * horizScale,
      sunElev,
      (sunHorizZ / horizLen) * horizScale,
    ).normalize();

    // Moon trajectory over twilight/night arc (0.56 .. 1.02)
    const isNightArc = tNorm >= 0.56 || tNorm < 0.02;
    const nightProgress = isNightArc
      ? tNorm >= 0.56
        ? (tNorm - 0.56) / 0.46
        : (tNorm + 0.44) / 0.46
      : 0;
    const moonElev = isNightArc
      ? Math.max(0.06, Math.sin(THREE.MathUtils.clamp(nightProgress, 0, 1) * Math.PI) * 0.64)
      : 0.04;
    const moonX = THREE.MathUtils.lerp(0.58, -0.45, THREE.MathUtils.clamp(nightProgress, 0, 1));
    const moonZ = -0.64;
    const moonH = Math.hypot(moonX, moonZ) || 1;
    const moonScale = Math.sqrt(Math.max(0.05, 1 - moonElev * moonElev));
    this.moonDirScratch.set(
      (moonX / moonH) * moonScale,
      moonElev,
      (moonZ / moonH) * moonScale,
    ).normalize();

    this.skySunIntensityUniform.value = THREE.MathUtils.smoothstep(
      this.sunDirScratch.y,
      -0.04,
      0.14,
    );

    // Smooth sun -> moon key light handoff around t = 0.58 and t = 0.02 so shadow angles never snap visibly
    const useMoon = tNorm >= 0.58 || tNorm < 0.02;
    if (useMoon) {
      this.state.keyLightDir.copy(this.moonDirScratch);
    } else {
      this.state.keyLightDir.copy(this.sunDirScratch);
    }

    let handoffAtten: number;
    if (useMoon) {
      const distPastMoonRise = tNorm >= 0.58 ? tNorm - 0.58 : tNorm + 0.42;
      const distBeforeMoonSet = tNorm < 0.02 ? 0.02 - tNorm : 1.02 - tNorm;
      handoffAtten = THREE.MathUtils.smoothstep(
        Math.min(distPastMoonRise, distBeforeMoonSet),
        0.0,
        0.05,
      );
    } else {
      handoffAtten = Math.min(
        THREE.MathUtils.smoothstep(tNorm, 0.02, 0.07),
        1 - THREE.MathUtils.smoothstep(tNorm, 0.54, 0.58),
      );
    }

    this.keyLight.color.copy(this.state.keyLightColor);
    this.keyLight.intensity = baseKeyIntensity * Math.max(0.08, handoffAtten);

    let cloudCover = 0;
    if (weather) {
      cloudCover = THREE.MathUtils.clamp(weather.cloudCover, 0, 1);
      const rain = THREE.MathUtils.clamp(weather.rainIntensity, 0, 1);
      const storm = THREE.MathUtils.clamp(weather.stormIntensity, 0, 1);
      const flash = THREE.MathUtils.clamp(weather.lightningFlash, 0, 1);
      const wetness = THREE.MathUtils.clamp(weather.wetness ?? 0, 0, 1);

      this.skyCloudCoverUniform.value = cloudCover;
      this.skyStormIntensityUniform.value = storm;
      this.skyLightningFlashUniform.value = flash;

      if (cloudCover > 0.001) {
        const dayScale = THREE.MathUtils.lerp(1.0, 0.22, this.state.nightFactor);
        const stormDark = THREE.MathUtils.lerp(1.0, 0.56, storm);
        const skyScale = dayScale * stormDark;
        const cloudBlend = THREE.MathUtils.clamp(cloudCover * (0.86 + storm * 0.08), 0, 0.96);

        this.overcastZenithScratch.setRGB(0.20 * skyScale, 0.25 * skyScale, 0.32 * skyScale);
        this.overcastUpperScratch.setRGB(0.26 * skyScale, 0.31 * skyScale, 0.38 * skyScale);
        this.overcastMidScratch.setRGB(0.34 * skyScale, 0.39 * skyScale, 0.45 * skyScale);
        this.overcastHorizonScratch.setRGB(0.45 * skyScale, 0.49 * skyScale, 0.54 * skyScale);
        this.overcastFogScratch.setRGB(0.39 * skyScale, 0.43 * skyScale, 0.48 * skyScale);

        this.skyZenithUniform.value.lerp(this.overcastZenithScratch, cloudBlend);
        this.skyUpperUniform.value.lerp(this.overcastUpperScratch, cloudBlend);
        this.skyMidUniform.value.lerp(this.overcastMidScratch, cloudBlend);
        this.skyHorizonUniform.value.lerp(this.overcastHorizonScratch, cloudBlend);
        this.skyNadirUniform.value.lerp(this.overcastMidScratch, cloudBlend * 0.9);
        this.skySunTintUniform.value.lerp(this.overcastHorizonScratch, cloudBlend);
        this.skyHorizonGlowUniform.value.lerp(this.overcastHorizonScratch, cloudBlend);
        this.state.fogColor.lerp(this.overcastFogScratch, cloudBlend);

        this.skySunIntensityUniform.value *= 1 - cloudCover * 0.90;
        this.skyStarVisUniform.value *= 1 - cloudCover * 0.92;
        this.skyMoonVisUniform.value *= 1 - cloudCover * 0.85;

        this.state.fogDensity *= 1 + cloudCover * 0.45 + rain * 0.72 + storm * 0.52;
        this.keyLight.intensity *= Math.max(0.18, 1 - cloudCover * 0.52 - storm * 0.14);
        this.keyLight.color.lerp(this.overcastHorizonScratch, cloudCover * 0.38);
        this.state.keyLightColor.copy(this.keyLight.color);

        this.overcastHemiSkyScratch.setRGB(0.68 * dayScale, 0.74 * dayScale, 0.84 * dayScale);
        this.hemiLight.color.lerp(this.overcastHemiSkyScratch, cloudCover * 0.45);
        this.hemiLight.intensity *= Math.max(0.55, 1 - cloudCover * 0.18 - storm * 0.12);
        this.state.envIntensity *= 1 - cloudCover * 0.18;

        this.state.oceanSpecColor.lerp(this.overcastHorizonScratch, cloudCover * 0.65);
        this.state.oceanDeepColor.lerp(this.overcastZenithScratch, cloudCover * 0.32);
        this.state.oceanShallowColor.lerp(this.overcastMidScratch, cloudCover * 0.28);
        this.state.oceanAmbientScale = THREE.MathUtils.lerp(
          this.state.oceanAmbientScale,
          this.state.oceanAmbientScale * 0.76,
          cloudCover,
        );

        this.state.lampFactor = Math.max(
          this.state.lampFactor,
          THREE.MathUtils.clamp(storm * 0.72 + rain * 0.42, 0, 1),
        );
        this.state.windowFactor = Math.max(
          this.state.windowFactor,
          THREE.MathUtils.clamp(storm * 0.65 + rain * 0.35, 0, 1),
        );
        this.state.lighthouseFactor = Math.max(
          this.state.lighthouseFactor,
          THREE.MathUtils.clamp(storm * 0.68 + rain * 0.36, 0, 1),
        );
      }

      if (wetness > 0.001) {
        this.state.envIntensity += wetness * 0.03;
      }

      if (flash > 0.005) {
        this.hemiLight.intensity += flash * 1.45;
        this.hemiLight.color.lerp(
          this.lightningHemiScratch,
          THREE.MathUtils.clamp(flash * 0.72, 0, 1),
        );
        this.state.envIntensity += flash * 0.22;

        const skyFlash = THREE.MathUtils.clamp(flash * 0.5, 0, 0.65);
        this.skyZenithUniform.value.lerp(this.lightningSkyScratch, skyFlash * 0.85);
        this.skyUpperUniform.value.lerp(this.lightningSkyScratch, skyFlash * 0.95);
        this.skyMidUniform.value.lerp(this.lightningSkyScratch, skyFlash);
        this.skyHorizonUniform.value.lerp(this.lightningSkyScratch, skyFlash * 0.85);
        this.skyNadirUniform.value.lerp(this.lightningSkyScratch, skyFlash * 0.65);
        this.state.fogColor.lerp(this.lightningSkyScratch, skyFlash * 0.7);
      }
    } else {
      this.skyCloudCoverUniform.value = 0;
      this.skyStormIntensityUniform.value = 0;
      this.skyLightningFlashUniform.value = 0;
    }

    // Update Starfield, 3D Sun & 3D Cratered Moon positions & opacities
    this.starField.visible = this.skyStarVisUniform.value > 0.01;

    this.sunMesh.position.copy(this.sunDirScratch).multiplyScalar(SUN_DIST);
    this.sunCorona.position.copy(this.sunMesh.position);
    const sunElevFactor = THREE.MathUtils.smoothstep(this.sunDirScratch.y, 0.02, 0.45);
    const sunVis = THREE.MathUtils.smoothstep(this.sunDirScratch.y, -0.04, 0.08) * (1 - cloudCover * 0.90);
    this.sunMaterial.color.copy(this.sunLowColorScratch).lerp(this.sunHighColorScratch, sunElevFactor);
    this.sunMaterial.opacity = sunVis;
    this.sunCoronaMaterial.color.copy(this.skySunTintUniform.value);
    this.sunCoronaMaterial.opacity = sunVis * 0.72;
    const showSun = sunVis > 0.01;
    this.sunMesh.visible = showSun;
    this.sunCorona.visible = showSun;

    this.moonMesh.position.copy(this.moonDirScratch).multiplyScalar(MOON_DIST);
    this.moonMesh.lookAt(0, 0, 0);
    this.moonMesh.rotateY(-Math.PI * 0.5);
    this.moonHalo.position.copy(this.moonMesh.position);
    const moonAbove = THREE.MathUtils.smoothstep(this.moonDirScratch.y, -0.02, 0.12);
    const moonVis = moonAbove * this.skyMoonVisUniform.value;
    this.moonMaterial.opacity = moonVis;
    this.moonHaloMaterial.opacity = moonVis * 0.58;
    const showMoon = moonVis > 0.01;
    this.moonMesh.visible = showMoon;
    this.moonHalo.visible = showMoon;

    this.state.skyZenithColor.copy(this.skyZenithUniform.value);
    this.state.skyHorizonColor.copy(this.skyHorizonUniform.value);

    if (this.fogRef) {
      this.fogRef.color.copy(this.state.fogColor);
      this.fogRef.density = this.state.fogDensity;
    }
    if (this.bgColorRef) {
      this.bgColorRef.copy(this.state.fogColor);
    }
    if (this.sceneRef && this.sceneRef.background instanceof THREE.Color) {
      this.sceneRef.background.copy(this.state.fogColor);
    }

    // Semantic phase label & starry-night flag
    if (tNorm >= 0.10 && tNorm < 0.40) {
      this.state.phaseName = 'Tropical Day';
    } else if (tNorm >= 0.40 && tNorm < 0.59) {
      this.state.phaseName = 'Golden Sunset';
    } else if (tNorm >= 0.59 && tNorm < 0.75) {
      this.state.phaseName = 'Misty Dusk';
    } else {
      this.state.phaseName = 'Starry Night';
    }
    this.state.isStarryNight = this.state.nightFactor >= 0.78;
  }
}
