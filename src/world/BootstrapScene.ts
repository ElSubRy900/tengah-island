import * as THREE from 'three';
import type { WorldScene } from '../core/Engine';

interface SeabirdRig {
  orbitPivot: THREE.Group;
  bodyGroup: THREE.Group;
  leftWing: THREE.Mesh;
  rightWing: THREE.Mesh;
  orbitSpeed: number;
  baseRadius: number;
  baseHeight: number;
  phaseOffset: number;
}

const FOG_COLOR = 0xd07c58;
const FOG_DENSITY = 0.0078;

const SKY_VERTEX_SHADER = /* glsl */ `
varying vec3 vWorldDir;

void main() {
  vWorldDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uSunDir;

varying vec3 vWorldDir;

void main() {
  vec3 dir = normalize(vWorldDir);
  float h = clamp(dir.y, -0.2, 1.0);

  vec3 zenithColor = vec3(0.043, 0.078, 0.195);
  vec3 upperDuskColor = vec3(0.240, 0.165, 0.340);
  vec3 coralColor = vec3(0.760, 0.280, 0.165);
  vec3 horizonGlowColor = vec3(1.000, 0.675, 0.320);
  vec3 nadirMistColor = vec3(0.680, 0.310, 0.185);

  vec3 skyColor;
  if (h < 0.0) {
    float t = smoothstep(-0.2, 0.0, h);
    skyColor = mix(nadirMistColor, horizonGlowColor, t);
  } else if (h < 0.14) {
    float t = smoothstep(0.0, 0.14, h);
    skyColor = mix(horizonGlowColor, coralColor, t);
  } else if (h < 0.42) {
    float t = smoothstep(0.14, 0.42, h);
    skyColor = mix(coralColor, upperDuskColor, t);
  } else {
    float t = smoothstep(0.42, 0.95, h);
    skyColor = mix(upperDuskColor, zenithColor, t);
  }

  float sunCos = max(dot(dir, normalize(uSunDir)), 0.0);
  float sunHalo = pow(sunCos, 6.0) * 0.42 + pow(sunCos, 38.0) * 0.65;
  float sunDisc = smoothstep(0.9986, 0.9994, sunCos);

  vec3 sunTint = vec3(1.0, 0.78, 0.46);
  vec3 sunCore = vec3(1.35, 1.08, 0.78);
  skyColor += sunTint * sunHalo;
  skyColor = mix(skyColor, sunCore, sunDisc);

  float horizonBand = exp(-abs(dir.y) * 14.0) * (0.22 + 0.32 * pow(sunCos, 3.0));
  skyColor += vec3(1.0, 0.66, 0.35) * horizonBand;

  gl_FragColor = vec4(skyColor, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const OCEAN_VERTEX_SHADER = /* glsl */ `
uniform float uTime;

varying vec3 vWorldPos;
varying vec3 vWaveNormal;

void main() {
  vec4 worldBase = modelMatrix * vec4(position, 1.0);
  vec2 xz = worldBase.xz;

  vec2 d1 = normalize(vec2(0.86, 0.51));
  vec2 d2 = normalize(vec2(-0.55, 0.83));
  vec2 d3 = normalize(vec2(0.28, -0.96));
  vec2 d4 = normalize(vec2(-0.92, -0.39));

  float a1 = 0.13; float f1 = 0.16; float s1 = 0.85;
  float a2 = 0.08; float f2 = 0.25; float s2 = 1.15;
  float a3 = 0.05; float f3 = 0.39; float s3 = 1.42;
  float a4 = 0.03; float f4 = 0.58; float s4 = 1.85;

  float p1 = dot(d1, xz) * f1 + uTime * s1;
  float p2 = dot(d2, xz) * f2 + uTime * s2;
  float p3 = dot(d3, xz) * f3 + uTime * s3;
  float p4 = dot(d4, xz) * f4 + uTime * s4;

  float h = a1 * sin(p1) + a2 * sin(p2) + a3 * sin(p3) + a4 * sin(p4);

  float dHdX =
    a1 * f1 * d1.x * cos(p1) +
    a2 * f2 * d2.x * cos(p2) +
    a3 * f3 * d3.x * cos(p3) +
    a4 * f4 * d4.x * cos(p4);

  float dHdZ =
    a1 * f1 * d1.y * cos(p1) +
    a2 * f2 * d2.y * cos(p2) +
    a3 * f3 * d3.y * cos(p3) +
    a4 * f4 * d4.y * cos(p4);

  worldBase.y += h;
  vWorldPos = worldBase.xyz;
  vWaveNormal = normalize(vec3(-dHdX, 1.0, -dHdZ));

  gl_Position = projectionMatrix * viewMatrix * worldBase;
}
`;

const OCEAN_FRAGMENT_SHADER = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uDeepColor;
uniform vec3 uShallowColor;
uniform vec3 uSkyHorizonColor;
uniform vec3 uSkyZenithColor;
uniform vec3 uFogColor;
uniform float uFogDensity;

varying vec3 vWorldPos;
varying vec3 vWaveNormal;

void main() {
  vec2 xz = vWorldPos.xz;
  float distToCam = length(cameraPosition - vWorldPos);

  float rippleAtten = 1.0 - smoothstep(18.0, 120.0, distToCam);
  float r1 = cos(xz.x * 1.45 + xz.y * 0.95 + uTime * 2.15);
  float r2 = sin(xz.x * -1.15 + xz.y * 1.65 - uTime * 1.75);
  float r3 = cos(xz.x * 2.35 - xz.y * 1.85 + uTime * 2.65);

  vec3 rippleOffset = vec3(
    (r1 * 0.048 + r3 * 0.028) * rippleAtten,
    0.0,
    (r2 * 0.048 - r3 * 0.025) * rippleAtten
  );
  vec3 N = normalize(vWaveNormal + rippleOffset);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);

  float radialDist = length(xz);
  float angle = atan(xz.y, xz.x);
  float coveShape =
    1.0 +
    0.11 * sin(angle * 2.0 + 0.6) +
    0.07 * cos(angle * 3.0 - 1.1);
  float islandEdge = 15.2 * coveShape;

  float shallowMask = 1.0 - smoothstep(islandEdge - 2.5, islandEdge + 7.5, radialDist);
  vec3 waterBase = mix(uDeepColor, uShallowColor, shallowMask * 0.85);

  float shoreFoamBand =
    smoothstep(islandEdge - 1.2, islandEdge + 0.25, radialDist) *
    (1.0 - smoothstep(islandEdge + 0.25, islandEdge + 1.8, radialDist));
  float foamPulse = 0.55 + 0.45 * sin(radialDist * 3.4 - uTime * 2.4 + sin(angle * 5.0));
  waterBase = mix(waterBase, vec3(0.95, 0.88, 0.78), shoreFoamBand * foamPulse * 0.42);

  float nDotV = max(dot(N, V), 0.0);
  float fresnel = mix(0.05, 0.94, pow(1.0 - nDotV, 4.0));

  vec3 R = reflect(-V, N);
  float skyBlend = clamp(R.y * 2.4, 0.0, 1.0);
  vec3 skyReflection = mix(uSkyHorizonColor, uSkyZenithColor, skyBlend);

  vec3 H = normalize(L + V);
  float nDotH = max(dot(N, H), 0.0);
  float specTight = pow(nDotH, 180.0) * 2.4;
  float specBroad = pow(nDotH, 28.0) * 0.45;
  vec3 specular = uSunColor * (specTight + specBroad);

  float nDotL = max(dot(N, L), 0.0);
  vec3 subsurface = uShallowColor * pow(max(dot(V, -L), 0.0), 3.0) * 0.22 * (0.4 + 0.6 * shallowMask);

  vec3 color = mix(waterBase * (0.65 + 0.35 * nDotL) + subsurface, skyReflection, fresnel) + specular;

  float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * distToCam * distToCam);
  color = mix(color, uFogColor, clamp(fogFactor, 0.0, 1.0));

  gl_FragColor = vec4(color, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

function getIslandHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const angle = Math.atan2(z, x);

  const coastMod =
    1.0 +
    0.11 * Math.sin(angle * 2.0 + 0.6) +
    0.07 * Math.cos(angle * 3.0 - 1.1) +
    0.04 * Math.sin(angle * 5.0 + 1.9);

  // Carve a gentle sheltered sandy cove toward (+x, +z)
  const coveAngleDiff = Math.atan2(Math.sin(angle - 0.72), Math.cos(angle - 0.72));
  const coveIndent = Math.exp(-(coveAngleDiff * coveAngleDiff) / 0.24) * 2.4;

  const effectiveRadius = Math.max(8.5, 15.2 * coastMod - coveIndent);
  const normR = r / effectiveRadius;

  if (normR >= 1.28) {
    return -1.8;
  }

  // Smooth central knoll peaking at ~5.4 with a coastal bench
  const mainHill = Math.max(0, 1 - normR * normR);
  const peak = 5.45 * Math.pow(mainHill, 1.42);

  // Subtle rocky ridge terrace on the west/back side
  const ridgeMod =
    0.55 * Math.sin(x * 0.28 + 0.4) * Math.cos(z * 0.26 - 0.3) * Math.max(0, 1 - normR * 0.9);

  // Below waterline smooth seabed slope
  const seabed = normR > 0.92 ? -1.8 * Math.min(1, (normR - 0.92) / 0.36) : 0;

  // Slightly flatten central lighthouse plateau
  const plateauFlatten = r < 2.6 ? (1 - r / 2.6) * 0.22 : 0;

  return peak + ridgeMod + seabed + plateauFlatten * 0.4;
}

export class BootstrapScene implements WorldScene {
  private rootGroup: THREE.Group | null = null;
  private beaconPivot: THREE.Group | null = null;
  private beaconLight: THREE.PointLight | null = null;
  private beaconCoreMaterial: THREE.MeshStandardMaterial | null = null;
  private oceanUniforms: { uTime: { value: number } } | null = null;
  private readonly seabirds: SeabirdRig[] = [];

  private readonly geometriesToDispose: THREE.BufferGeometry[] = [];
  private readonly materialsToDispose: THREE.Material[] = [];

  public init(scene: THREE.Scene, _camera: THREE.PerspectiveCamera): void {
    const sunDir = new THREE.Vector3(-0.62, 0.21, -0.755).normalize();

    scene.background = new THREE.Color(0x1b1523);
    scene.fog = new THREE.FogExp2(FOG_COLOR, FOG_DENSITY);

    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'TengahBootstrapWorld';
    scene.add(this.rootGroup);

    this.buildSky(this.rootGroup, sunDir);
    this.buildLighting(this.rootGroup, sunDir);
    this.buildOcean(this.rootGroup, sunDir);
    this.buildIslandTerrain(this.rootGroup);
    this.buildShorelineBoulders(this.rootGroup);
    this.buildTropicalPalms(this.rootGroup);
    this.buildCoastalTownOutpost(this.rootGroup);
    this.buildLighthouse(this.rootGroup);
    this.buildSeabirds(this.rootGroup);
  }

  public update(deltaSeconds: number, elapsedSeconds: number): void {
    if (this.oceanUniforms) {
      this.oceanUniforms.uTime.value = elapsedSeconds;
    }

    if (this.beaconPivot) {
      this.beaconPivot.rotation.y += deltaSeconds * 0.95;
    }

    const beaconPulse = 0.88 + 0.12 * Math.sin(elapsedSeconds * 2.4);
    if (this.beaconLight) {
      this.beaconLight.intensity = 8.0 * beaconPulse;
    }
    if (this.beaconCoreMaterial) {
      this.beaconCoreMaterial.emissiveIntensity = 2.6 * beaconPulse;
    }

    for (let i = 0; i < this.seabirds.length; i += 1) {
      const bird = this.seabirds[i];
      const angle = elapsedSeconds * bird.orbitSpeed + bird.phaseOffset;
      bird.orbitPivot.rotation.y = angle;
      bird.bodyGroup.position.set(
        bird.baseRadius,
        bird.baseHeight + Math.sin(elapsedSeconds * 1.1 + bird.phaseOffset) * 0.45,
        0,
      );

      const flap = Math.sin(elapsedSeconds * 5.2 + bird.phaseOffset * 2.0) * 0.36;
      bird.leftWing.rotation.z = flap;
      bird.rightWing.rotation.z = -flap;
    }
  }

  public dispose(): void {
    for (let i = 0; i < this.geometriesToDispose.length; i += 1) {
      this.geometriesToDispose[i].dispose();
    }
    for (let i = 0; i < this.materialsToDispose.length; i += 1) {
      this.materialsToDispose[i].dispose();
    }

    this.geometriesToDispose.length = 0;
    this.materialsToDispose.length = 0;
    this.seabirds.length = 0;

    if (this.rootGroup) {
      this.rootGroup.removeFromParent();
      this.rootGroup = null;
    }

    this.beaconPivot = null;
    this.beaconLight = null;
    this.beaconCoreMaterial = null;
    this.oceanUniforms = null;
  }

  private trackGeometry<T extends THREE.BufferGeometry>(geometry: T): T {
    this.geometriesToDispose.push(geometry);
    return geometry;
  }

  private trackMaterial<T extends THREE.Material>(material: T): T {
    this.materialsToDispose.push(material);
    return material;
  }

  private buildSky(parent: THREE.Group, sunDir: THREE.Vector3): void {
    const geometry = this.trackGeometry(new THREE.SphereGeometry(280, 32, 20));
    const material = this.trackMaterial(
      new THREE.ShaderMaterial({
        vertexShader: SKY_VERTEX_SHADER,
        fragmentShader: SKY_FRAGMENT_SHADER,
        uniforms: {
          uSunDir: { value: sunDir.clone() },
        },
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
      }),
    );

    const skyMesh = new THREE.Mesh(geometry, material);
    skyMesh.name = 'EquatorialSunsetSky';
    skyMesh.frustumCulled = false;
    parent.add(skyMesh);
  }

  private buildLighting(parent: THREE.Group, sunDir: THREE.Vector3): void {
    const sunLight = new THREE.DirectionalLight(0xffb46a, 3.0);
    sunLight.position.copy(sunDir).multiplyScalar(85);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(1024, 1024);
    sunLight.shadow.camera.left = -26;
    sunLight.shadow.camera.right = 26;
    sunLight.shadow.camera.top = 26;
    sunLight.shadow.camera.bottom = -26;
    sunLight.shadow.camera.near = 30;
    sunLight.shadow.camera.far = 155;
    sunLight.shadow.bias = -0.0004;
    sunLight.shadow.normalBias = 0.03;
    sunLight.shadow.radius = 3;
    parent.add(sunLight);

    const hemiLight = new THREE.HemisphereLight(0xffbe86, 0x1c3a4c, 1.15);
    parent.add(hemiLight);

    const fillLight = new THREE.DirectionalLight(0x6da7c4, 0.35);
    fillLight.position.set(35, 16, 40);
    parent.add(fillLight);
  }

  private buildOcean(parent: THREE.Group, sunDir: THREE.Vector3): void {
    const geometry = this.trackGeometry(new THREE.PlaneGeometry(460, 460, 100, 100));
    geometry.rotateX(-Math.PI / 2);

    const uniforms = {
      uTime: { value: 0 },
      uSunDir: { value: sunDir.clone() },
      uSunColor: { value: new THREE.Color(0xffca7a) },
      uDeepColor: { value: new THREE.Color(0x0b2436) },
      uShallowColor: { value: new THREE.Color(0x1d5e6b) },
      uSkyHorizonColor: { value: new THREE.Color(0xffbc6e) },
      uSkyZenithColor: { value: new THREE.Color(0x243354) },
      uFogColor: { value: new THREE.Color(FOG_COLOR) },
      uFogDensity: { value: FOG_DENSITY },
    };
    this.oceanUniforms = uniforms;

    const material = this.trackMaterial(
      new THREE.ShaderMaterial({
        vertexShader: OCEAN_VERTEX_SHADER,
        fragmentShader: OCEAN_FRAGMENT_SHADER,
        uniforms,
        fog: false,
      }),
    );

    const oceanMesh = new THREE.Mesh(geometry, material);
    oceanMesh.name = 'TropicalOcean';
    oceanMesh.position.y = 0;
    parent.add(oceanMesh);
  }

  private buildIslandTerrain(parent: THREE.Group): void {
    const baseGeometry = new THREE.PlaneGeometry(42, 42, 60, 60);
    baseGeometry.rotateX(-Math.PI / 2);

    const posAttr = baseGeometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < posAttr.count; i += 1) {
      const x = posAttr.getX(i);
      const z = posAttr.getZ(i);
      posAttr.setY(i, getIslandHeight(x, z));
    }

    const islandGeo = this.trackGeometry(baseGeometry.toNonIndexed());
    baseGeometry.dispose();
    islandGeo.computeVertexNormals();

    const nonIndexedPos = islandGeo.attributes.position as THREE.BufferAttribute;
    const nonIndexedNorm = islandGeo.attributes.normal as THREE.BufferAttribute;
    const colors = new Float32Array(nonIndexedPos.count * 3);

    const submergedSand = new THREE.Color(0x7c6a4f);
    const beachSand = new THREE.Color(0xd7be8f);
    const coastalGrass = new THREE.Color(0x526c3d);
    const lushJungle = new THREE.Color(0x354e2e);
    const cliffRock = new THREE.Color(0x6e665c);
    const tempColor = new THREE.Color();

    for (let i = 0; i < nonIndexedPos.count; i += 1) {
      const y = nonIndexedPos.getY(i);
      const ny = nonIndexedNorm.getY(i);

      if (y < 0.05) {
        tempColor.copy(submergedSand).lerp(beachSand, THREE.MathUtils.clamp((y + 1.2) / 1.25, 0, 1));
      } else if (y < 0.92) {
        tempColor.copy(beachSand);
      } else if (y < 2.2) {
        const t = THREE.MathUtils.clamp((y - 0.92) / 1.28, 0, 1);
        tempColor.copy(beachSand).lerp(coastalGrass, t);
      } else {
        const t = THREE.MathUtils.clamp((y - 2.2) / 2.6, 0, 1);
        tempColor.copy(coastalGrass).lerp(lushJungle, t);
      }

      if (ny < 0.78 && y > 0.55) {
        const rockFactor = THREE.MathUtils.clamp((0.78 - ny) / 0.24, 0, 1);
        tempColor.lerp(cliffRock, rockFactor);
      }

      colors[i * 3] = tempColor.r;
      colors[i * 3 + 1] = tempColor.g;
      colors[i * 3 + 2] = tempColor.b;
    }

    islandGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const islandMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        flatShading: true,
        roughness: 0.9,
        metalness: 0.03,
      }),
    );

    const islandMesh = new THREE.Mesh(islandGeo, islandMat);
    islandMesh.name = 'CoastalIslandTerrain';
    islandMesh.castShadow = true;
    islandMesh.receiveShadow = true;
    parent.add(islandMesh);
  }

  private buildShorelineBoulders(parent: THREE.Group): void {
    const boulderGeo = this.trackGeometry(new THREE.DodecahedronGeometry(1, 0));
    const boulderMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x6b6359,
        flatShading: true,
        roughness: 0.92,
        metalness: 0.04,
      }),
    );

    const placements: Array<[number, number, number, number, number, number]> = [
      [-11.8, 5.4, 1.3, 0.85, 1.1, 0.4],
      [-9.6, -8.2, 1.6, 1.05, 1.25, 1.1],
      [-13.4, -1.6, 1.1, 0.72, 0.9, 2.0],
      [2.8, -12.6, 1.45, 0.9, 1.2, 0.7],
      [11.4, -7.2, 1.2, 0.75, 1.0, 2.5],
      [13.6, 1.2, 0.95, 0.65, 0.9, 1.6],
      [-4.2, 12.1, 1.35, 0.85, 1.15, 0.2],
      [1.8, 12.8, 0.85, 0.6, 0.85, 1.3],
      [-7.8, 9.8, 1.1, 0.8, 0.95, 2.8],
    ];

    for (let i = 0; i < placements.length; i += 1) {
      const [x, z, sx, sy, sz, rotY] = placements[i];
      const y = getIslandHeight(x, z);
      const rock = new THREE.Mesh(boulderGeo, boulderMat);
      rock.position.set(x, y + sy * 0.28, z);
      rock.scale.set(sx, sy, sz);
      rock.rotation.set(rotY * 0.25, rotY, rotY * 0.15);
      rock.castShadow = true;
      rock.receiveShadow = true;
      parent.add(rock);
    }
  }

  private buildTropicalPalms(parent: THREE.Group): void {
    const trunkGeo = this.trackGeometry(new THREE.CylinderGeometry(0.11, 0.2, 2.8, 6));
    trunkGeo.translate(0, 1.4, 0);

    const frondClusterGeo = this.trackGeometry(new THREE.ConeGeometry(1.35, 1.15, 6));
    const upperCrownGeo = this.trackGeometry(new THREE.DodecahedronGeometry(0.68, 0));

    const trunkMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x6f533b,
        flatShading: true,
        roughness: 0.92,
      }),
    );

    const foliageMatA = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x3b5f31,
        flatShading: true,
        roughness: 0.86,
      }),
    );

    const foliageMatB = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x4c7138,
        flatShading: true,
        roughness: 0.86,
      }),
    );

    const palmCoords: Array<[number, number, number, number]> = [
      [-6.8, -3.5, 1.05, 0.14],
      [-8.4, 1.8, 0.92, -0.12],
      [-5.2, 6.4, 1.12, 0.1],
      [-3.4, -7.8, 0.98, 0.16],
      [3.8, -7.4, 1.15, -0.11],
      [7.2, -3.8, 0.95, 0.13],
      [8.6, 0.6, 1.04, -0.15],
      [-1.8, 8.6, 0.9, 0.12],
      [4.5, 4.9, 0.88, -0.09],
      [-6.0, 2.4, 1.18, 0.08],
      [1.4, -9.2, 1.0, -0.14],
      [-9.5, -4.4, 0.86, 0.15],
      [5.9, -6.5, 0.94, 0.11],
      [-4.1, 4.1, 1.08, -0.1],
    ];

    for (let i = 0; i < palmCoords.length; i += 1) {
      const [x, z, scale, tilt] = palmCoords[i];
      const groundY = getIslandHeight(x, z);
      if (groundY < 0.7) {
        continue;
      }

      const palmGroup = new THREE.Group();
      palmGroup.position.set(x, groundY - 0.1, z);
      palmGroup.rotation.set(tilt, i * 1.15, tilt * 0.7);
      palmGroup.scale.setScalar(scale);

      const trunk = new THREE.Mesh(trunkGeo, trunkMat);
      trunk.castShadow = true;
      trunk.receiveShadow = true;
      palmGroup.add(trunk);

      const leafMat = i % 2 === 0 ? foliageMatA : foliageMatB;

      const lowerCrown = new THREE.Mesh(frondClusterGeo, leafMat);
      lowerCrown.position.y = 2.75;
      lowerCrown.scale.set(1.15, 0.7, 1.15);
      lowerCrown.castShadow = true;
      lowerCrown.receiveShadow = true;
      palmGroup.add(lowerCrown);

      const topCrown = new THREE.Mesh(upperCrownGeo, leafMat);
      topCrown.position.y = 3.2;
      topCrown.scale.set(1.25, 0.75, 1.25);
      topCrown.castShadow = true;
      topCrown.receiveShadow = true;
      palmGroup.add(topCrown);

      parent.add(palmGroup);
    }
  }

  private buildCoastalTownOutpost(parent: THREE.Group): void {
    const plasterMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xd9ccb8,
        flatShading: true,
        roughness: 0.9,
      }),
    );

    const roofMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x8f4e3c,
        flatShading: true,
        roughness: 0.85,
      }),
    );

    const woodMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x5c4636,
        flatShading: true,
        roughness: 0.94,
      }),
    );

    const bodyGeo = this.trackGeometry(new THREE.BoxGeometry(1.7, 1.15, 1.35));
    const roofGeo = this.trackGeometry(new THREE.ConeGeometry(1.32, 0.78, 4));
    roofGeo.rotateY(Math.PI / 4);

    // Cottage 1 near the sheltered front-right cove
    const c1x = 6.9;
    const c1z = 6.2;
    const cottage1 = new THREE.Group();
    cottage1.position.set(c1x, getIslandHeight(c1x, c1z) - 0.08, c1z);
    cottage1.rotation.y = -0.68;

    const c1Walls = new THREE.Mesh(bodyGeo, plasterMat);
    c1Walls.position.y = 0.56;
    c1Walls.castShadow = true;
    c1Walls.receiveShadow = true;
    cottage1.add(c1Walls);

    const c1Roof = new THREE.Mesh(roofGeo, roofMat);
    c1Roof.position.y = 1.48;
    c1Roof.scale.set(1.06, 1, 0.9);
    c1Roof.castShadow = true;
    c1Roof.receiveShadow = true;
    cottage1.add(c1Roof);
    parent.add(cottage1);

    // Cottage 2 tucked beside it along the coastal path
    const c2x = 8.9;
    const c2z = 4.5;
    const cottage2 = new THREE.Group();
    cottage2.position.set(c2x, getIslandHeight(c2x, c2z) - 0.08, c2z);
    cottage2.rotation.y = -1.05;
    cottage2.scale.setScalar(0.84);

    const c2Walls = new THREE.Mesh(bodyGeo, plasterMat);
    c2Walls.position.y = 0.56;
    c2Walls.castShadow = true;
    c2Walls.receiveShadow = true;
    cottage2.add(c2Walls);

    const c2Roof = new THREE.Mesh(roofGeo, roofMat);
    c2Roof.position.y = 1.48;
    c2Roof.scale.set(1.06, 1, 0.9);
    c2Roof.castShadow = true;
    c2Roof.receiveShadow = true;
    cottage2.add(c2Roof);
    parent.add(cottage2);

    // Small weathered wooden pier extending into the shallow cove water
    const pierGroup = new THREE.Group();
    pierGroup.position.set(8.8, 0.42, 8.6);
    pierGroup.rotation.y = 0.72;

    const deckGeo = this.trackGeometry(new THREE.BoxGeometry(0.95, 0.1, 3.6));
    const deck = new THREE.Mesh(deckGeo, woodMat);
    deck.castShadow = true;
    deck.receiveShadow = true;
    pierGroup.add(deck);

    const postGeo = this.trackGeometry(new THREE.CylinderGeometry(0.06, 0.07, 1.0, 5));
    const postOffsets: Array<[number, number]> = [
      [-0.38, -1.2],
      [0.38, -1.2],
      [-0.38, 0.1],
      [0.38, 0.1],
      [-0.38, 1.45],
      [0.38, 1.45],
    ];
    for (let i = 0; i < postOffsets.length; i += 1) {
      const [px, pz] = postOffsets[i];
      const post = new THREE.Mesh(postGeo, woodMat);
      post.position.set(px, -0.32, pz);
      post.castShadow = true;
      pierGroup.add(post);
    }
    parent.add(pierGroup);
  }

  private buildLighthouse(parent: THREE.Group): void {
    const baseHeight = getIslandHeight(0, 0) - 0.15;
    const lighthouse = new THREE.Group();
    lighthouse.name = 'CentralLighthouseBeacon';
    lighthouse.position.set(0, baseHeight, 0);

    const stoneMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x6f685f,
        flatShading: true,
        roughness: 0.92,
      }),
    );

    const whiteWashMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xebe1d0,
        flatShading: true,
        roughness: 0.78,
      }),
    );

    const maritimeRedMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xb14b36,
        flatShading: true,
        roughness: 0.76,
      }),
    );

    const darkIronMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x262930,
        flatShading: true,
        roughness: 0.62,
        metalness: 0.4,
      }),
    );

    const oxidizedTealMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x2c5c5a,
        flatShading: true,
        roughness: 0.68,
        metalness: 0.2,
      }),
    );

    this.beaconCoreMaterial = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xffe6a8,
        emissive: 0xffb84d,
        emissiveIntensity: 2.6,
        roughness: 0.2,
      }),
    );

    // 1. Stone Foundation
    const foundationGeo = this.trackGeometry(new THREE.CylinderGeometry(1.55, 1.9, 1.1, 8));
    const foundation = new THREE.Mesh(foundationGeo, stoneMat);
    foundation.position.y = 0.55;
    foundation.castShadow = true;
    foundation.receiveShadow = true;
    lighthouse.add(foundation);

    // 2. Tapered Octagonal Tower Bands (white / red / white / red)
    const band1Geo = this.trackGeometry(new THREE.CylinderGeometry(1.26, 1.42, 1.65, 8));
    const band1 = new THREE.Mesh(band1Geo, whiteWashMat);
    band1.position.y = 1.92;
    band1.castShadow = true;
    band1.receiveShadow = true;
    lighthouse.add(band1);

    const band2Geo = this.trackGeometry(new THREE.CylinderGeometry(1.11, 1.26, 1.45, 8));
    const band2 = new THREE.Mesh(band2Geo, maritimeRedMat);
    band2.position.y = 3.47;
    band2.castShadow = true;
    band2.receiveShadow = true;
    lighthouse.add(band2);

    const band3Geo = this.trackGeometry(new THREE.CylinderGeometry(0.96, 1.11, 1.45, 8));
    const band3 = new THREE.Mesh(band3Geo, whiteWashMat);
    band3.position.y = 4.92;
    band3.castShadow = true;
    band3.receiveShadow = true;
    lighthouse.add(band3);

    const band4Geo = this.trackGeometry(new THREE.CylinderGeometry(0.84, 0.96, 1.1, 8));
    const band4 = new THREE.Mesh(band4Geo, maritimeRedMat);
    band4.position.y = 6.2;
    band4.castShadow = true;
    band4.receiveShadow = true;
    lighthouse.add(band4);

    // 3. Observation Gallery Deck & Railing
    const galleryGeo = this.trackGeometry(new THREE.CylinderGeometry(1.16, 1.02, 0.24, 8));
    const gallery = new THREE.Mesh(galleryGeo, darkIronMat);
    gallery.position.y = 6.86;
    gallery.castShadow = true;
    gallery.receiveShadow = true;
    lighthouse.add(gallery);

    const railRingGeo = this.trackGeometry(new THREE.TorusGeometry(1.1, 0.035, 5, 8));
    railRingGeo.rotateX(Math.PI / 2);
    railRingGeo.rotateY(Math.PI / 8);
    const railRing = new THREE.Mesh(railRingGeo, darkIronMat);
    railRing.position.y = 7.22;
    lighthouse.add(railRing);

    // 4. Lantern Room (Mullions + Emissive Beacon Core)
    const lanternY = 7.42;
    const beaconCoreGeo = this.trackGeometry(new THREE.CylinderGeometry(0.46, 0.46, 0.82, 8));
    const beaconCore = new THREE.Mesh(beaconCoreGeo, this.beaconCoreMaterial);
    beaconCore.position.y = lanternY;
    lighthouse.add(beaconCore);

    const mullionGeo = this.trackGeometry(new THREE.CylinderGeometry(0.035, 0.035, 0.95, 5));
    for (let i = 0; i < 6; i += 1) {
      const a = (i / 6) * Math.PI * 2;
      const mullion = new THREE.Mesh(mullionGeo, darkIronMat);
      mullion.position.set(Math.cos(a) * 0.66, lanternY, Math.sin(a) * 0.66);
      mullion.castShadow = true;
      lighthouse.add(mullion);
    }

    // 5. Oxidized Teal Conical Cap & Finial Spire
    const roofGeo = this.trackGeometry(new THREE.ConeGeometry(0.95, 0.95, 8));
    const roof = new THREE.Mesh(roofGeo, oxidizedTealMat);
    roof.position.y = 8.32;
    roof.castShadow = true;
    lighthouse.add(roof);

    const spireGeo = this.trackGeometry(new THREE.CylinderGeometry(0.02, 0.05, 0.55, 6));
    const spire = new THREE.Mesh(spireGeo, darkIronMat);
    spire.position.y = 9.02;
    lighthouse.add(spire);

    // 6. Warm Beacon PointLight
    this.beaconLight = new THREE.PointLight(0xffbe64, 8.0, 22, 1.8);
    this.beaconLight.position.set(0, lanternY, 0);
    lighthouse.add(this.beaconLight);

    // 7. Rotating Volumetric Twin Light Beams
    this.beaconPivot = new THREE.Group();
    this.beaconPivot.position.set(0, lanternY, 0);

    const beamGeo = this.trackGeometry(new THREE.ConeGeometry(1.75, 12.5, 16, 1, true));
    beamGeo.translate(0, -6.25, 0);
    beamGeo.rotateX(Math.PI / 2);

    const beamMat = this.trackMaterial(
      new THREE.MeshBasicMaterial({
        color: 0xffd584,
        transparent: true,
        opacity: 0.14,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );

    const beamForward = new THREE.Mesh(beamGeo, beamMat);
    beamForward.position.z = 0.4;
    beamForward.rotation.x = 0.08;
    this.beaconPivot.add(beamForward);

    const beamBackward = new THREE.Mesh(beamGeo, beamMat);
    beamBackward.rotation.y = Math.PI;
    beamBackward.position.z = -0.4;
    beamBackward.rotation.x = -0.08;
    this.beaconPivot.add(beamBackward);

    lighthouse.add(this.beaconPivot);
    parent.add(lighthouse);
  }

  private buildSeabirds(parent: THREE.Group): void {
    const wingGeo = this.trackGeometry(new THREE.BoxGeometry(0.42, 0.03, 0.14));
    wingGeo.translate(0.21, 0, 0);

    const birdMat = this.trackMaterial(
      new THREE.MeshBasicMaterial({
        color: 0x261d28,
      }),
    );

    const specs: Array<[number, number, number, number]> = [
      [15.5, 14.5, 0.16, 0.0],
      [18.2, 16.0, 0.13, 2.2],
      [13.4, 15.2, 0.19, 4.1],
    ];

    for (let i = 0; i < specs.length; i += 1) {
      const [radius, height, speed, phase] = specs[i];
      const orbitPivot = new THREE.Group();
      const bodyGroup = new THREE.Group();
      bodyGroup.position.set(radius, height, 0);

      const leftWing = new THREE.Mesh(wingGeo, birdMat);
      leftWing.rotation.y = -0.18;

      const rightWing = new THREE.Mesh(wingGeo, birdMat);
      rightWing.scale.x = -1;
      rightWing.rotation.y = 0.18;

      bodyGroup.add(leftWing, rightWing);
      orbitPivot.add(bodyGroup);
      parent.add(orbitPivot);

      this.seabirds.push({
        orbitPivot,
        bodyGroup,
        leftWing,
        rightWing,
        orbitSpeed: speed,
        baseRadius: radius,
        baseHeight: height,
        phaseOffset: phase,
      });
    }
  }
}
