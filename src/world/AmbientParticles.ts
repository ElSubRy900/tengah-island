import * as THREE from 'three';

const PARTICLE_COUNT = 210;
const BOX_SPAN_XZ = 44;
const BOX_SPAN_Y = 7.5;

const PARTICLE_VERTEX_SHADER = /* glsl */ `
attribute float aPhase;
attribute float aScale;
attribute float aSeed;

uniform float uTime;
uniform vec3 uFocusPos;
uniform float uNightFactor;
uniform float uPixelRatio;

varying vec3 vColor;
varying float vAlpha;

void main() {
  vec3 boxSize = vec3(${BOX_SPAN_XZ.toFixed(1)}, ${BOX_SPAN_Y.toFixed(1)}, ${BOX_SPAN_XZ.toFixed(1)});

  // Drift smoothly and wrap around player focus so particles always frame the scene
  float driftSpeed = mix(0.24, 0.42, uNightFactor);
  vec3 drift = vec3(
    sin(uTime * 0.42 + aPhase * 6.2831) * 1.4 + uTime * driftSpeed * (aSeed - 0.5),
    sin(uTime * 0.65 + aSeed * 12.56) * 0.65 + uTime * 0.08 * (aPhase - 0.5),
    cos(uTime * 0.37 + aPhase * 6.2831) * 1.4 + uTime * driftSpeed * (0.5 - aSeed)
  );

  vec3 rel = mod((position + drift) - uFocusPos + boxSize * 0.5, boxSize) - boxSize * 0.5;
  vec3 worldPos = uFocusPos + rel;
  worldPos.y = max(worldPos.y, max(uFocusPos.y - 0.7, 0.9));

  vec4 mvPosition = viewMatrix * vec4(worldPos, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  float dist = max(1.0, -mvPosition.z);
  float baseSize = mix(0.11, 0.19, uNightFactor) * aScale;
  gl_PointSize = clamp((baseSize * uPixelRatio * 185.0) / dist, 2.0, 26.0);

  // Day/sunset warm dust motes -> Night softly pulsing bioluminescent fireflies
  vec3 moteColor = mix(vec3(1.0, 0.86, 0.56), vec3(1.0, 0.78, 0.44), aSeed);
  vec3 fireflyColor = mix(vec3(0.95, 1.48, 0.38), vec3(1.28, 1.44, 0.42), aSeed);
  vColor = mix(moteColor, fireflyColor, uNightFactor);

  float motePulse = 0.65 + 0.35 * sin(uTime * 1.1 + aPhase * 6.2831);
  float fireflyWave = max(0.0, sin(uTime * (1.35 + aSeed * 1.5) + aPhase * 6.2831));
  float fireflyPulse = 0.14 + 0.86 * pow(fireflyWave, 2.6);

  float distFade = 1.0 - smoothstep(14.0, 22.0, length(worldPos.xz - uFocusPos.xz));
  vAlpha = mix(0.32 * motePulse, 0.88 * fireflyPulse, uNightFactor) * distFade;
}
`;

const PARTICLE_FRAGMENT_SHADER = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;

void main() {
  vec2 centered = (gl_PointCoord - 0.5) * 2.0;
  float rSq = dot(centered, centered);
  if (rSq > 1.0) {
    discard;
  }

  float radial = exp(-rSq * 3.4);
  float core = smoothstep(0.45, 0.0, rSq);
  vec3 color = vColor * (0.72 + 0.75 * core);

  gl_FragColor = vec4(color, vAlpha * radial);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export class AmbientParticles {
  public readonly mesh: THREE.Points;

  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.ShaderMaterial;

  private readonly timeUniform = { value: 0 };
  private readonly focusPosUniform = { value: new THREE.Vector3(0, 2, 42) };
  private readonly nightFactorUniform = { value: 0.08 };
  private readonly pixelRatioUniform = { value: 1 };

  constructor() {
    this.geometry = new THREE.BufferGeometry();

    const positions = new Float32Array(PARTICLE_COUNT * 3);
    const phases = new Float32Array(PARTICLE_COUNT);
    const scales = new Float32Array(PARTICLE_COUNT);
    const seeds = new Float32Array(PARTICLE_COUNT);

    const rand = (s: number): number => {
      const v = Math.sin(s * 91.345 + 17.89) * 47453.5453;
      return v - Math.floor(v);
    };

    let seed = 1;
    for (let i = 0; i < PARTICLE_COUNT; i += 1) {
      positions[i * 3] = (rand(seed++) - 0.5) * BOX_SPAN_XZ;
      positions[i * 3 + 1] = rand(seed++) * BOX_SPAN_Y;
      positions[i * 3 + 2] = (rand(seed++) - 0.5) * BOX_SPAN_XZ;

      phases[i] = rand(seed++);
      scales[i] = 0.7 + rand(seed++) * 0.75;
      seeds[i] = rand(seed++);
    }

    this.geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    this.geometry.setAttribute('aScale', new THREE.BufferAttribute(scales, 1));
    this.geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));

    this.pixelRatioUniform.value = Math.min(window.devicePixelRatio || 1, 2);

    this.material = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VERTEX_SHADER,
      fragmentShader: PARTICLE_FRAGMENT_SHADER,
      uniforms: {
        uTime: this.timeUniform,
        uFocusPos: this.focusPosUniform,
        uNightFactor: this.nightFactorUniform,
        uPixelRatio: this.pixelRatioUniform,
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });

    this.mesh = new THREE.Points(this.geometry, this.material);
    this.mesh.name = 'AmbientMotesAndFireflies';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 9;
  }

  public setPixelRatio(pixelRatio: number): void {
    this.pixelRatioUniform.value = pixelRatio;
  }

  public update(
    elapsedSeconds: number,
    focusPos: THREE.Vector3 | undefined,
    nightFactor: number,
  ): void {
    this.timeUniform.value = elapsedSeconds;
    this.nightFactorUniform.value = nightFactor;
    if (focusPos) {
      this.focusPosUniform.value.copy(focusPos);
    }
  }

  public dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
