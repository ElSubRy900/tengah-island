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

varying vec3 vWorldDir;

float hash31(vec3 p) {
  p = fract(p * vec3(443.897, 441.423, 437.195));
  p += dot(p, p.yzx + 19.19);
  return fract((p.x + p.y) * p.z);
}

vec3 hash33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}

float starLayer(vec3 dir, float scale, float threshold, float maxRadius, float timeSec) {
  vec3 grid = dir * scale;
  vec3 cell = floor(grid);
  vec3 local = fract(grid) - 0.5;

  float chance = hash31(cell);
  if (chance < threshold) {
    return 0.0;
  }

  vec3 rnd = hash33(cell);
  vec3 center = (rnd - 0.5) * 0.68;
  float dist = length(local - center);
  float starSize = mix(maxRadius * 0.48, maxRadius, rnd.x);
  float core = 1.0 - smoothstep(0.0, starSize, dist);
  float twinkleSpeed = 1.4 + rnd.y * 3.1;
  float twinkle = 0.62 + 0.38 * sin(timeSec * twinkleSpeed + rnd.z * 6.2831);
  return core * core * twinkle;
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

  // Sun disc & atmospheric scattering halo
  vec3 sunDirN = normalize(uSunDir);
  float sunCos = max(dot(dir, sunDirN), 0.0);
  float sunVisibility = smoothstep(-0.08, 0.09, sunDirN.y) * clamp(uSunIntensity, 0.0, 1.0);
  float sunHalo = (pow(sunCos, 6.0) * 0.34 + pow(sunCos, 42.0) * 0.58) * sunVisibility;
  float sunDisc = smoothstep(0.9986, 0.99945, sunCos) * sunVisibility;

  vec3 sunCore = uSunTint * 1.72;
  skyColor += uSunTint * sunHalo;
  skyColor = mix(skyColor, sunCore, sunDisc);

  float horizonBand = exp(-abs(dir.y) * 14.0) * (0.16 + 0.28 * pow(sunCos, 3.0) * sunVisibility);
  skyColor += uHorizonGlowColor * horizonBand;

  // Moon disc & soft silver halo
  if (uMoonVisibility > 0.01) {
    vec3 moonDirN = normalize(uMoonDir);
    float moonCos = max(dot(dir, moonDirN), 0.0);
    float moonAbove = smoothstep(-0.04, 0.10, moonDirN.y) * uMoonVisibility;
    float moonHalo = (pow(moonCos, 16.0) * 0.16 + pow(moonCos, 120.0) * 0.32) * moonAbove;
    float moonDisc = smoothstep(0.9989, 0.9994, moonCos) * moonAbove;

    skyColor += vec3(0.46, 0.62, 0.88) * moonHalo;
    skyColor = mix(skyColor, vec3(1.18, 1.24, 1.34), moonDisc);
  }

  // Twinkling spherical-cell starfield above horizon
  if (uStarVisibility > 0.01 && dir.y > 0.02) {
    float altitudeMask = smoothstep(0.02, 0.30, dir.y);
    float moonGlareSuppress = 1.0 - smoothstep(0.96, 0.998, max(dot(dir, normalize(uMoonDir)), 0.0)) * uMoonVisibility;
    float sPrimary = starLayer(dir, 96.0, 0.935, 0.15, uTime);
    float sSecondary = starLayer(dir + vec3(0.17, 0.29, 0.11), 165.0, 0.955, 0.12, uTime * 1.15);
    vec3 starTint = mix(vec3(0.84, 0.92, 1.12), vec3(1.14, 1.02, 0.84), hash31(floor(dir * 96.0)));
    float starStrength = (sPrimary * 1.15 + sSecondary * 0.72) * altitudeMask * moonGlareSuppress * uStarVisibility;
    skyColor += starTint * starStrength;
  }

  gl_FragColor = vec4(skyColor, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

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
      envIntensity: 0.48,
      starVisibility: 0.35,
      moonVisibility: 0.35,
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
      envIntensity: 0.72,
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
      envIntensity: 0.95,
      starVisibility: 0.06,
      moonVisibility: 0.08,
    },
    {
      // Misty Dusk — violet-indigo twilight & coastal mist awakening town lamps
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
      envIntensity: 0.44,
      starVisibility: 0.45,
      moonVisibility: 0.55,
    },
    {
      // Starry Night — midnight sapphire sky, silver moonlight, glowing town & fireflies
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
      envIntensity: 0.16,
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
      envIntensity: 0.95,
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
      },
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });

    this.skyMesh = new THREE.Mesh(this.skyGeometry, this.skyMaterial);
    this.skyMesh.name = 'DynamicEquatorialSky';
    this.skyMesh.frustumCulled = false;

    this.evaluateAtTime(this.currentTime, 0);
  }

  public init(scene: THREE.Scene, rootGroup: THREE.Group): void {
    this.sceneRef = scene;
    this.bgColorRef = new THREE.Color().copy(this.state.fogColor);
    this.fogRef = new THREE.FogExp2(this.state.fogColor.getHex(), this.state.fogDensity);
    scene.background = this.bgColorRef;
    scene.fog = this.fogRef;

    rootGroup.add(this.skyMesh);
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
      this.updateShadowFocus(focusPos.x, focusPos.y, focusPos.z);
    }
  }

  public dispose(): void {
    this.skyMesh.removeFromParent();
    this.keyLight.removeFromParent();
    this.keyLight.target.removeFromParent();
    this.hemiLight.removeFromParent();

    this.skyGeometry.dispose();
    this.skyMaterial.dispose();

    this.sceneRef = null;
    this.fogRef = null;
    this.bgColorRef = null;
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
      ? Math.max(0.04, Math.sin(THREE.MathUtils.clamp(nightProgress, 0, 1) * Math.PI) * 0.64)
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

    // Dynamic tropical weather & distant storm lightning modulation (zero new lights / zero shader recompiles)
    if (weather) {
      const cloudCover = THREE.MathUtils.clamp(weather.cloudCover, 0, 1);
      const rain = THREE.MathUtils.clamp(weather.rainIntensity, 0, 1);
      const storm = THREE.MathUtils.clamp(weather.stormIntensity, 0, 1);
      const flash = THREE.MathUtils.clamp(weather.lightningFlash, 0, 1);
      const wetness = THREE.MathUtils.clamp(weather.wetness ?? 0, 0, 1);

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

        this.skySunIntensityUniform.value *= 1 - cloudCover * 0.92;
        this.skyStarVisUniform.value *= 1 - cloudCover * 0.96;
        this.skyMoonVisUniform.value *= 1 - cloudCover * 0.88;

        this.state.fogDensity *= 1 + cloudCover * 0.45 + rain * 0.72 + storm * 0.52;
        this.keyLight.intensity *= Math.max(0.18, 1 - cloudCover * 0.52 - storm * 0.14);
        this.keyLight.color.lerp(this.overcastHorizonScratch, cloudCover * 0.38);
        this.state.keyLightColor.copy(this.keyLight.color);

        this.overcastHemiSkyScratch.setRGB(0.68 * dayScale, 0.74 * dayScale, 0.84 * dayScale);
        this.hemiLight.color.lerp(this.overcastHemiSkyScratch, cloudCover * 0.45);
        this.hemiLight.intensity *= Math.max(0.55, 1 - cloudCover * 0.18 - storm * 0.12);
        this.state.envIntensity *= 1 - cloudCover * 0.24;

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
        this.state.envIntensity += wetness * 0.18;
      }

      if (flash > 0.005) {
        this.hemiLight.intensity += flash * 1.45;
        this.hemiLight.color.lerp(
          this.lightningHemiScratch,
          THREE.MathUtils.clamp(flash * 0.72, 0, 1),
        );
        this.state.envIntensity += flash * 0.65;

        const skyFlash = THREE.MathUtils.clamp(flash * 0.5, 0, 0.65);
        this.skyZenithUniform.value.lerp(this.lightningSkyScratch, skyFlash * 0.85);
        this.skyUpperUniform.value.lerp(this.lightningSkyScratch, skyFlash * 0.95);
        this.skyMidUniform.value.lerp(this.lightningSkyScratch, skyFlash);
        this.skyHorizonUniform.value.lerp(this.lightningSkyScratch, skyFlash * 0.85);
        this.skyNadirUniform.value.lerp(this.lightningSkyScratch, skyFlash * 0.65);
        this.state.fogColor.lerp(this.lightningSkyScratch, skyFlash * 0.7);
      }
    }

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
