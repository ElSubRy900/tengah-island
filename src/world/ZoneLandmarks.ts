import * as THREE from 'three';
import type { AtmosphereState } from './AtmosphereSystem';
import type { CollisionWorld } from './CollisionWorld';
import {
  createFramedCrateGeometry,
  createSteelDrumGeometry,
  mergeAndDisposeParts,
  pushTransformedPart,
} from './GeometryUtils';
import { loadNatureGlb, type NatureModelTemplate } from './NatureAssetLoader';
import type { ProceduralTextureLibrary } from './ProceduralTextures';
import {
  BRIDGE_BOUNDS,
  RADIO_TOWER_POS,
  SHIPWRECK_POS,
  STREAM_SAMPLES,
  getBridgeDeckY,
  getTerrainHeight,
} from './Terrain';
import type { RoofShelterBounds, WeatherSystem, WetSurfaceSpec } from './WeatherSystem';

const STREAM_TINT_DEEP = new THREE.Color(0x144e56);
const STREAM_TINT_SHALLOW = new THREE.Color(0x32928a);

const STREAM_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorldPos;

void main() {
  vUv = uv;
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const STREAM_FRAGMENT_SHADER = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uDeepColor;
uniform vec3 uShallowColor;
uniform vec3 uFoamColor;
uniform vec3 uSkyHorizonColor;
uniform float uAmbientScale;
uniform float uDaylightFactor;
uniform vec3 uFogColor;
uniform float uFogDensity;

varying vec2 vUv;
varying vec3 vWorldPos;

float streamRipple(vec2 p) {
  float w1 = sin(p.x * 3.1 + p.y * 5.2) * 0.5 + 0.5;
  float w2 = cos(p.x * 5.4 - p.y * 4.3 + 1.4) * 0.5 + 0.5;
  float w3 = sin((p.x + p.y) * 7.8 + 0.7) * 0.5 + 0.5;
  return w1 * 0.45 + w2 * 0.35 + w3 * 0.2;
}

void main() {
  float across = abs(vUv.x - 0.5) * 2.0; // 0 = center, 1 = bank edge
  float bankFeather = 1.0 - smoothstep(0.68, 1.0, across);
  if (bankFeather < 0.01) {
    discard;
  }

  // Animated longitudinal flow streaks and ripples along curved stream spline
  float waveWarp = sin(vUv.y * 1.4 - uTime * 0.7) * 0.16;
  float streak = streamRipple(vec2(vUv.x * 10.5 + waveWarp, vUv.y * 0.85 - uTime * 0.95));
  float flowA = streamRipple(vec2(vUv.x * 5.2, vUv.y * 2.4 - uTime * 1.35));
  float flowB = streamRipple(vec2(vUv.x * 9.0 + 0.35, vUv.y * 5.4 - uTime * 1.85));
  float ripple = streak * 0.38 + flowA * 0.37 + flowB * 0.25;

  vec3 N = normalize(vec3((flowA - 0.5) * 0.24, 1.0, (flowB - 0.5) * 0.26));
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);
  float lightTerm = uAmbientScale + (1.0 - uAmbientScale) * max(dot(N, L), 0.0);

  vec3 baseWater = mix(uDeepColor, uShallowColor, 0.62 + ripple * 0.28) * lightTerm;
  float edgeFoamMask = smoothstep(0.56, 0.90, ripple) * smoothstep(0.32, 0.86, across);
  vec3 waterCol = mix(baseWater, uFoamColor * lightTerm, edgeFoamMask * 0.38);

  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.2);
  waterCol += uSkyHorizonColor * (0.08 + 0.26 * fresnel) * mix(0.28, 0.85, uDaylightFactor);

  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 0.0), 96.0) * mix(0.28, 0.82, uDaylightFactor);
  waterCol += uSunColor * spec;

  float distToCam = length(cameraPosition - vWorldPos);
  float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * distToCam * distToCam);
  waterCol = mix(waterCol, uFogColor, clamp(fogFactor, 0.0, 1.0));

  float alpha = mix(0.76, 0.52, smoothstep(0.0, 0.72, across)) * bankFeather;
  gl_FragColor = vec4(waterCol, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export class ZoneLandmarks {
  public readonly group = new THREE.Group();
  public readonly roofShelters: RoofShelterBounds[] = [];
  public readonly wetSurfaces: WetSurfaceSpec[] = [];

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly loadedTemplates: NatureModelTemplate[] = [];
  private readonly instancedMeshes: THREE.InstancedMesh[] = [];
  private weather: WeatherSystem | null = null;
  private disposed = false;

  private readonly streamTimeUniform = { value: 0 };
  private readonly streamSunDirUniform = { value: new THREE.Vector3(-0.6, 0.3, -0.7).normalize() };
  private readonly streamSunColorUniform = { value: new THREE.Color(0xffca7a) };
  private readonly streamDeepColorUniform = { value: new THREE.Color(0x0d3646) };
  private readonly streamShallowColorUniform = { value: new THREE.Color(0x288488) };
  private readonly streamFoamColorUniform = { value: new THREE.Color(0xf2e8d6) };
  private readonly streamSkyHorizonUniform = { value: new THREE.Color(0xf8af5e) };
  private readonly streamAmbientScaleUniform = { value: 0.66 };
  private readonly streamDaylightUniform = { value: 0.92 };
  private readonly streamFogColorUniform = { value: new THREE.Color(0xc97856) };
  private readonly streamFogDensityUniform = { value: 0.0024 };

  private readonly bridgeLanternMat: THREE.MeshStandardMaterial;
  private readonly bridgeHaloMat: THREE.SpriteMaterial;
  private readonly bridgeHalos: THREE.Sprite[] = [];

  private readonly beaconRedMat: THREE.MeshStandardMaterial;
  private readonly beaconRedHaloMat: THREE.SpriteMaterial;
  private readonly beaconRedHalos: THREE.Sprite[] = [];

  private watchtowerTransmitting = false;
  private transmitPulseSprite: THREE.Sprite | null = null;
  private transmitPulseMat: THREE.SpriteMaterial | null = null;

  constructor(collisionWorld: CollisionWorld, textures: ProceduralTextureLibrary) {
    this.group.name = 'OpenWorldZoneLandmarks';

    this.bridgeLanternMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffe4a0,
        emissive: 0xffb352,
        emissiveIntensity: 2.0,
        roughness: 0.22,
      }),
    );

    this.bridgeHaloMat = this.trackMat(
      new THREE.SpriteMaterial({
        map: textures.radialGlow,
        color: 0xffcf7e,
        transparent: true,
        opacity: 0.65,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );

    this.beaconRedMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x5c1111,
        emissive: 0xff281c,
        emissiveIntensity: 3.0,
        roughness: 0.25,
      }),
    );

    this.beaconRedHaloMat = this.trackMat(
      new THREE.SpriteMaterial({
        map: textures.radialGlow,
        color: 0xff3624,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );

    this.buildRainforestStream(textures);
    this.buildRainforestFootbridge(collisionWorld, textures);
    this.buildStreamBoulders(collisionWorld);
    this.buildRadioWatchtowerRidge(collisionWorld, textures);
    this.buildShipwreckCove(collisionWorld, textures);
  }

  public attachWeather(weather: WeatherSystem): void {
    this.weather = weather;
  }

  public setWatchtowerTransmitting(active: boolean): void {
    this.watchtowerTransmitting = active;
    if (this.transmitPulseSprite) {
      this.transmitPulseSprite.visible = active;
    }
  }

  public update(elapsedSeconds: number, atm: AtmosphereState | null): void {
    this.streamTimeUniform.value = elapsedSeconds;

    if (atm) {
      const daylight = THREE.MathUtils.clamp(1.0 - atm.nightFactor, 0, 1);
      this.streamSunDirUniform.value.copy(atm.keyLightDir);
      this.streamSunColorUniform.value.copy(atm.oceanSpecColor);
      this.streamDeepColorUniform.value
        .copy(atm.oceanDeepColor)
        .lerp(STREAM_TINT_DEEP, 0.32 * daylight);
      this.streamShallowColorUniform.value
        .copy(atm.oceanShallowColor)
        .lerp(STREAM_TINT_SHALLOW, 0.24 * daylight);
      this.streamFoamColorUniform.value.copy(atm.oceanFoamColor);
      this.streamSkyHorizonUniform.value.copy(atm.skyHorizonColor);
      this.streamAmbientScaleUniform.value = atm.oceanAmbientScale;
      this.streamDaylightUniform.value = daylight;
      this.streamFogColorUniform.value.copy(atm.fogColor);
      this.streamFogDensityUniform.value = atm.fogDensity;

      const lf = THREE.MathUtils.clamp(atm.lampFactor, 0, 1);
      this.bridgeLanternMat.emissiveIntensity = THREE.MathUtils.lerp(0.15, 3.1, lf);
      const haloOp = THREE.MathUtils.lerp(0.0, 0.8, lf);
      this.bridgeHaloMat.opacity = haloOp;
      const showBridgeHalo = haloOp > 0.02;
      for (let i = 0; i < this.bridgeHalos.length; i += 1) {
        this.bridgeHalos[i].visible = showBridgeHalo;
      }
    }

    // Pulsing aviation warning beacon (~1.3s cycle)
    const pulse = 0.25 + 0.75 * Math.pow(0.5 + 0.5 * Math.sin(elapsedSeconds * 3.8), 2.2);
    this.beaconRedMat.emissiveIntensity = 0.3 + pulse * 4.2;
    this.beaconRedHaloMat.opacity = 0.14 + pulse * 0.78;
    const haloScale = 3.2 + pulse * 1.9;
    for (let i = 0; i < this.beaconRedHalos.length; i += 1) {
      const h = this.beaconRedHalos[i];
      const baseScale = i === 0 ? haloScale : haloScale * 0.55;
      h.scale.set(baseScale, baseScale, 1);
    }

    if (this.watchtowerTransmitting && this.transmitPulseSprite && this.transmitPulseMat) {
      const txWave = 0.5 + 0.5 * Math.sin(elapsedSeconds * 5.2);
      const txScale = 4.4 + txWave * 5.2;
      this.transmitPulseSprite.visible = true;
      this.transmitPulseSprite.scale.set(txScale, txScale, 1);
      this.transmitPulseMat.opacity = 0.25 + (1 - txWave * 0.5) * 0.62;
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.weather = null;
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
    this.bridgeHalos.length = 0;
    this.beaconRedHalos.length = 0;
    this.roofShelters.length = 0;
    this.wetSurfaces.length = 0;
    this.transmitPulseSprite = null;
    this.transmitPulseMat = null;
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.geometries.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.materials.push(mat);
    return mat;
  }

  private buildRainforestStream(_textures: ProceduralTextureLibrary): void {
    const crossCols = 5;
    const halfWidth = 4.65;
    const rows = STREAM_SAMPLES.length;

    const positions = new Float32Array(rows * crossCols * 3);
    const uvs = new Float32Array(rows * crossCols * 2);
    const indices: number[] = [];

    for (let r = 0; r < rows; r += 1) {
      const s = STREAM_SAMPLES[r];
      // Taper width slightly wider near sea estuary
      const widthScale = 0.88 + s.t * 0.42;
      for (let c = 0; c < crossCols; c += 1) {
        const u = c / (crossCols - 1);
        const offset = (u - 0.5) * 2 * halfWidth * widthScale;
        const idx = r * crossCols + c;
        positions[idx * 3] = s.x + s.nx * offset;
        positions[idx * 3 + 1] = s.waterY;
        positions[idx * 3 + 2] = s.z + s.nz * offset;

        uvs[idx * 2] = u;
        uvs[idx * 2 + 1] = s.t * 14.0;
      }
    }

    for (let r = 0; r < rows - 1; r += 1) {
      for (let c = 0; c < crossCols - 1; c += 1) {
        const a = r * crossCols + c;
        const b = a + 1;
        const d = (r + 1) * crossCols + c;
        const e = d + 1;
        indices.push(a, d, b, b, d, e);
      }
    }

    const geometry = this.trackGeo(new THREE.BufferGeometry());
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();

    const material = this.trackMat(
      new THREE.ShaderMaterial({
        vertexShader: STREAM_VERTEX_SHADER,
        fragmentShader: STREAM_FRAGMENT_SHADER,
        uniforms: {
          uTime: this.streamTimeUniform,
          uSunDir: this.streamSunDirUniform,
          uSunColor: this.streamSunColorUniform,
          uDeepColor: this.streamDeepColorUniform,
          uShallowColor: this.streamShallowColorUniform,
          uFoamColor: this.streamFoamColorUniform,
          uSkyHorizonColor: this.streamSkyHorizonUniform,
          uAmbientScale: this.streamAmbientScaleUniform,
          uDaylightFactor: this.streamDaylightUniform,
          uFogColor: this.streamFogColorUniform,
          uFogDensity: this.streamFogDensityUniform,
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );

    const streamMesh = new THREE.Mesh(geometry, material);
    streamMesh.name = 'RainforestFreshwaterStream';
    streamMesh.renderOrder = 4;
    streamMesh.castShadow = false;
    streamMesh.receiveShadow = false;
    this.group.add(streamMesh);
  }

  private buildRainforestFootbridge(
    collisionWorld: CollisionWorld,
    textures: ProceduralTextureLibrary,
  ): void {
    const bridge = new THREE.Group();
    bridge.name = 'RainforestWoodenFootbridge';

    const deckMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: textures.pierTimber.map,
        roughnessMap: textures.pierTimber.roughnessMap,
        roughness: 1.0,
      }),
    );

    this.wetSurfaces.push({
      material: deckMat,
      dryRoughness: 0.96,
      wetRoughness: 0.42,
      dryMetalness: 0.0,
      wetMetalness: 0.05,
      dryEnvMapIntensity: 0.26,
      wetEnvMapIntensity: 0.62,
      dryColorHex: 0xffffff,
      wetColorHex: 0xa29c95,
    });

    const timberMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x5c422f,
        map: textures.pierTimber.map,
        roughnessMap: textures.pierTimber.roughnessMap,
        roughness: 1.0,
      }),
    );

    const stoneMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x6f685f,
        map: textures.sidewalk.map,
        roughnessMap: textures.sidewalk.roughnessMap,
        roughness: 1.0,
      }),
    );

    const ironMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x262930,
        roughness: 0.62,
        metalness: 0.45,
      }),
    );

    const startX = BRIDGE_BOUNDS.minX;
    const endX = BRIDGE_BOUNDS.maxX;
    const span = endX - startX;
    const cz = BRIDGE_BOUNDS.centerZ;
    const widthZ = BRIDGE_BOUNDS.halfWidthZ * 2;
    const plankSteps = 22;
    const stepLen = span / plankSteps;

    const PIER_TIMBER_PLANKS_PER_UV = 32 * 3.2;
    const remapBridgeDeckUvs = (
      geo: THREE.BufferGeometry,
      baseU: Float32Array,
      baseV: Float32Array,
      planksAcrossX: number,
      startPlank: number,
    ): void => {
      const uvAttr = geo.getAttribute('uv');
      const normAttr = geo.getAttribute('normal');
      for (let k = 0; k < uvAttr.count; k += 1) {
        const u = baseU[k];
        const v = baseV[k];
        const ny = normAttr.getY(k);
        if (Math.abs(ny) > 0.5) {
          uvAttr.setXY(k, v, (startPlank + u * planksAcrossX) / PIER_TIMBER_PLANKS_PER_UV);
        } else {
          uvAttr.setXY(
            k,
            0.14 + u * 0.72,
            (startPlank + 0.16 + v * 0.68) / PIER_TIMBER_PLANKS_PER_UV,
          );
        }
      }
      uvAttr.needsUpdate = true;
    };

    const remapTimberBeamUvs = (
      geo: THREE.BufferGeometry,
      grainAlongY: boolean,
      plankIndex: number,
    ): void => {
      const uvAttr = geo.getAttribute('uv');
      const normAttr = geo.getAttribute('normal');
      const vMin = (plankIndex + 0.16) / PIER_TIMBER_PLANKS_PER_UV;
      const vMax = (plankIndex + 0.84) / PIER_TIMBER_PLANKS_PER_UV;
      const vSpan = vMax - vMin;
      for (let k = 0; k < uvAttr.count; k += 1) {
        const u = uvAttr.getX(k);
        const v = uvAttr.getY(k);
        const ny = normAttr.getY(k);
        if (grainAlongY) {
          if (Math.abs(ny) < 0.5) {
            uvAttr.setXY(k, 0.14 + v * 0.72, vMin + u * vSpan);
          } else {
            uvAttr.setXY(k, 0.2 + u * 0.6, vMin + v * vSpan);
          }
        } else {
          uvAttr.setXY(k, 0.14 + u * 0.72, vMin + v * vSpan);
        }
      }
      uvAttr.needsUpdate = true;
    };

    const dummy = new THREE.Object3D();
    const deckParts: THREE.BufferGeometry[] = [];
    const timberParts: THREE.BufferGeometry[] = [];
    const stoneParts: THREE.BufferGeometry[] = [];
    const ironParts: THREE.BufferGeometry[] = [];
    const bulbParts: THREE.BufferGeometry[] = [];

    // Arched plank deck segments following exact getBridgeDeckY curve (merged into 1 mesh)
    const plankBase = new THREE.BoxGeometry(stepLen + 0.06, 0.14, widthZ);
    const plankUv = plankBase.getAttribute('uv');
    const plankBaseU = new Float32Array(plankUv.count);
    const plankBaseV = new Float32Array(plankUv.count);
    for (let k = 0; k < plankUv.count; k += 1) {
      plankBaseU[k] = plankUv.getX(k);
      plankBaseV[k] = plankUv.getY(k);
    }

    for (let i = 0; i < plankSteps; i += 1) {
      const x0 = startX + i * stepLen;
      const x1 = x0 + stepLen;
      const xc = (x0 + x1) * 0.5;
      const y0 = getBridgeDeckY(x0);
      const y1 = getBridgeDeckY(x1);
      const yc = getBridgeDeckY(xc);

      remapBridgeDeckUvs(plankBase, plankBaseU, plankBaseV, 3, (i * 3) % 32);
      dummy.position.set(xc, yc - 0.07, cz);
      dummy.rotation.set(0, 0, Math.atan2(y1 - y0, stepLen));
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      pushTransformedPart(deckParts, plankBase, dummy.matrix);
    }
    plankBase.dispose();

    // Flush sloped wooden approach ramps bridging bank terrain into West & East deck ends
    const rampSpan = 1.15;
    const westOuterX = startX - rampSpan;
    const eastOuterX = endX + rampSpan;
    const westOuterY = Math.min(getTerrainHeight(westOuterX, cz) - 0.05, BRIDGE_BOUNDS.endY - 0.06);
    const eastOuterY = Math.min(getTerrainHeight(eastOuterX, cz) - 0.05, BRIDGE_BOUNDS.endY - 0.06);

    const rampBase = new THREE.BoxGeometry(rampSpan + 0.12, 0.14, widthZ);
    const rampUv = rampBase.getAttribute('uv');
    const rampBaseU = new Float32Array(rampUv.count);
    const rampBaseV = new Float32Array(rampUv.count);
    for (let k = 0; k < rampUv.count; k += 1) {
      rampBaseU[k] = rampUv.getX(k);
      rampBaseV[k] = rampUv.getY(k);
    }

    remapBridgeDeckUvs(rampBase, rampBaseU, rampBaseV, 4, 2);
    dummy.position.set(
      (westOuterX + startX) * 0.5,
      (westOuterY + BRIDGE_BOUNDS.endY) * 0.5 - 0.07,
      cz,
    );
    dummy.rotation.set(0, 0, Math.atan2(BRIDGE_BOUNDS.endY - westOuterY, rampSpan));
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    pushTransformedPart(deckParts, rampBase, dummy.matrix);

    remapBridgeDeckUvs(rampBase, rampBaseU, rampBaseV, 4, 18);
    dummy.position.set(
      (endX + eastOuterX) * 0.5,
      (BRIDGE_BOUNDS.endY + eastOuterY) * 0.5 - 0.07,
      cz,
    );
    dummy.rotation.set(0, 0, Math.atan2(eastOuterY - BRIDGE_BOUNDS.endY, rampSpan));
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    pushTransformedPart(deckParts, rampBase, dummy.matrix);
    rampBase.dispose();

    const deckMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(deckParts, { keepUv: true })),
      deckMat,
    );
    deckMesh.castShadow = true;
    deckMesh.receiveShadow = true;
    bridge.add(deckMesh);

    // Register elevated walkable surface (including flushed approach ramps) over the stream
    collisionWorld.addWalkableSurface(
      westOuterX,
      eastOuterX,
      cz - BRIDGE_BOUNDS.halfWidthZ,
      cz + BRIDGE_BOUNDS.halfWidthZ,
      (x: number) => {
        if (x < startX) {
          const rt = THREE.MathUtils.clamp((x - westOuterX) / rampSpan, 0, 1);
          return THREE.MathUtils.lerp(westOuterY, BRIDGE_BOUNDS.endY, rt);
        }
        if (x > endX) {
          const rt = THREE.MathUtils.clamp((x - endX) / rampSpan, 0, 1);
          return THREE.MathUtils.lerp(BRIDGE_BOUNDS.endY, eastOuterY, rt);
        }
        return getBridgeDeckY(x);
      },
      0.75,
      true,
    );

    // Stone bank abutments seated cleanly under bridge ends & banks (merged into 1 mesh)
    const abutBase = new THREE.BoxGeometry(1.5, 2.4, widthZ + 0.65);
    for (const ax of [startX + 0.25, endX - 0.25]) {
      dummy.position.set(ax, BRIDGE_BOUNDS.endY - 1.32, cz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      pushTransformedPart(stoneParts, abutBase, dummy.matrix);
    }
    abutBase.dispose();

    const abutMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(stoneParts, { keepUv: true })),
      stoneMat,
    );
    abutMesh.castShadow = true;
    abutMesh.receiveShadow = true;
    bridge.add(abutMesh);

    // Support piers seated into the stream bed terminating >= 0.15m below deck + railings (merged into 1 mesh)
    const pierBase = new THREE.CylinderGeometry(0.14, 0.17, 1.0, 8);
    remapTimberBeamUvs(pierBase, true, 12);
    for (const px of [108.5, 115.5]) {
      const pilingTopY = getBridgeDeckY(px) - 0.18;
      const pilingBottomY = -0.35;
      const pilingHeight = Math.max(0.5, pilingTopY - pilingBottomY);
      const pilingCenterY = (pilingTopY + pilingBottomY) * 0.5;
      for (const side of [-1, 1] as const) {
        dummy.position.set(px, pilingCenterY, cz + side * (BRIDGE_BOUNDS.halfWidthZ - 0.22));
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, pilingHeight, 1);
        dummy.updateMatrix();
        pushTransformedPart(timberParts, pierBase, dummy.matrix);
      }
    }
    pierBase.dispose();

    const postHeight = 1.05;
    const postBase = new THREE.BoxGeometry(0.14, postHeight, 0.14);
    remapTimberBeamUvs(postBase, true, 5);
    const railSegBase = new THREE.BoxGeometry(span / 4 + 0.08, 0.09, 0.1);
    remapTimberBeamUvs(railSegBase, false, 8);
    const postCount = 5;
    const cornerPostTops: Array<{ x: number; topY: number; z: number }> = [];
    for (const side of [-1, 1] as const) {
      const rz = cz + side * (BRIDGE_BOUNDS.halfWidthZ - 0.1);
      for (let i = 0; i < postCount; i += 1) {
        const px = startX + (i / (postCount - 1)) * span;
        const py = getBridgeDeckY(px);
        const postCenterY = py + 0.5;
        dummy.position.set(px, postCenterY, rz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        pushTransformedPart(timberParts, postBase, dummy.matrix);

        if (i === 0 || i === postCount - 1) {
          cornerPostTops.push({
            x: px,
            topY: postCenterY + postHeight * 0.5,
            z: rz,
          });
        }

        if (i < postCount - 1) {
          const nx = startX + ((i + 1) / (postCount - 1)) * span;
          const ny = getBridgeDeckY(nx);
          const mx = (px + nx) * 0.5;
          const my = (py + ny) * 0.5;
          const slope = Math.atan2(ny - py, nx - px);

          for (const railHeight of [0.55, 0.94]) {
            dummy.position.set(mx, my + railHeight, rz);
            dummy.rotation.set(0, 0, slope);
            dummy.scale.setScalar(1);
            dummy.updateMatrix();
            pushTransformedPart(timberParts, railSegBase, dummy.matrix);
          }
        }
      }

      // Rail collider keeps player on deck
      collisionWorld.addBox(112, rz, span - 0.3, 0.26, 0);
    }
    postBase.dispose();
    railSegBase.dispose();

    const timberMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(timberParts, { keepUv: true })),
      timberMat,
    );
    timberMesh.castShadow = true;
    timberMesh.receiveShadow = true;
    bridge.add(timberMesh);

    // 4 symmetrical trail lanterns flush-mounted on top of all 4 corner railing posts
    const basePlateBase = new THREE.BoxGeometry(0.18, 0.045, 0.18);
    const baseCollarBase = new THREE.CylinderGeometry(0.095, 0.115, 0.06, 8);
    const bulbBase = new THREE.CylinderGeometry(0.105, 0.088, 0.23, 8);
    const capBase = new THREE.ConeGeometry(0.19, 0.14, 8);
    const finialBase = new THREE.CylinderGeometry(0.012, 0.026, 0.05, 8);

    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(1);

    for (let c = 0; c < cornerPostTops.length; c += 1) {
      const { x, topY, z } = cornerPostTops[c];

      // Iron mounting base plate wrapping & resting flush on post top
      dummy.position.set(x, topY + 0.0125, z);
      dummy.updateMatrix();
      pushTransformedPart(ironParts, basePlateBase, dummy.matrix);

      // Seated iron collar bridging plate into lantern housing
      dummy.position.set(x, topY + 0.06, z);
      dummy.updateMatrix();
      pushTransformedPart(ironParts, baseCollarBase, dummy.matrix);

      // Warm glowing lantern glass seated directly inside collar
      dummy.position.set(x, topY + 0.195, z);
      dummy.updateMatrix();
      pushTransformedPart(bulbParts, bulbBase, dummy.matrix);

      // Conical iron weather cap overlapping lantern top
      dummy.position.set(x, topY + 0.37, z);
      dummy.updateMatrix();
      pushTransformedPart(ironParts, capBase, dummy.matrix);

      // Top finial accent
      dummy.position.set(x, topY + 0.455, z);
      dummy.updateMatrix();
      pushTransformedPart(ironParts, finialBase, dummy.matrix);

      const halo = new THREE.Sprite(this.bridgeHaloMat);
      halo.position.set(x, topY + 0.195, z);
      halo.scale.set(1.55, 1.55, 1);
      halo.renderOrder = 10;
      halo.frustumCulled = false;
      bridge.add(halo);
      this.bridgeHalos.push(halo);
    }

    basePlateBase.dispose();
    baseCollarBase.dispose();
    bulbBase.dispose();
    capBase.dispose();
    finialBase.dispose();

    const bulbMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(bulbParts, { keepUv: false })),
      this.bridgeLanternMat,
    );
    bridge.add(bulbMesh);

    const capMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(ironParts, { keepUv: false })),
      ironMat,
    );
    capMesh.castShadow = true;
    capMesh.receiveShadow = true;
    bridge.add(capMesh);

    this.group.add(bridge);
  }

  private buildStreamBoulders(collisionWorld: CollisionWorld): void {
    const rand = (seed: number): number => {
      const v = Math.sin(seed * 78.233 + 19.37) * 43758.5453;
      return v - Math.floor(v);
    };

    const transforms: THREE.Matrix4[] = [];
    const tintPalette = [0xffffff, 0xf2f0ea, 0xf6f6f0, 0xeae8e0];
    const tints: number[] = [];
    const dummy = new THREE.Object3D();

    for (let i = 0; i < 62; i += 1) {
      const sIdx = Math.min(
        STREAM_SAMPLES.length - 1,
        Math.floor(rand(i * 4 + 1) * STREAM_SAMPLES.length),
      );
      const sample = STREAM_SAMPLES[sIdx];
      const side = i % 2 === 0 ? -1 : 1;
      const dist = 4.3 + rand(i * 4 + 2) * 3.8;
      const bx = sample.x + sample.nx * side * dist;
      const bz = sample.z + sample.nz * side * dist;

      // Keep wooden footbridge footprint & trail approaches completely clear
      if (bx >= 100 && bx <= 124 && Math.abs(bz - BRIDGE_BOUNDS.centerZ) < 6.5) {
        continue;
      }

      const by = getTerrainHeight(bx, bz);
      if (by < -0.2) continue;

      const baseScale = 0.58 + rand(i * 5 + 1) * 0.72;
      const sx = baseScale * (0.85 + rand(i * 5 + 2) * 0.3);
      const sy = baseScale * (1.2 + rand(i * 5 + 3) * 0.55);
      const sz = baseScale * (0.85 + rand(i * 5 + 4) * 0.3);
      const rotY = rand(i * 5 + 5) * Math.PI * 2;
      const tiltX = (rand(i * 5 + 6) - 0.5) * 0.2;
      const tiltZ = (rand(i * 5 + 7) - 0.5) * 0.2;

      dummy.position.set(bx, by - 0.09 * sy, bz);
      dummy.rotation.set(tiltX, rotY, tiltZ);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      transforms.push(dummy.matrix.clone());
      tints.push(tintPalette[tints.length % tintPalette.length]);

      if (Math.max(sx, sz) > 0.8) {
        collisionWorld.addCircle(bx, bz, Math.max(sx, sz) * 0.85);
      }
    }

    void this.loadStreamBoulderGlb(transforms, tints);
  }

  private async loadStreamBoulderGlb(
    transforms: readonly THREE.Matrix4[],
    tints: readonly number[],
  ): Promise<void> {
    if (transforms.length === 0) {
      return;
    }
    try {
      const template = await loadNatureGlb('models/nature/boulder.glb', {
        targetMaxHoriz: 1.9,
        recenterHoriz: true,
        foliageNormalBias: 'none',
      });
      if (this.disposed) {
        template.dispose();
        return;
      }
      this.loadedTemplates.push(template);

      const tintColor = new THREE.Color();
      for (let p = 0; p < template.primitives.length; p += 1) {
        const prim = template.primitives[p];
        const wetSpec: WetSurfaceSpec = {
          material: prim.material,
          dryRoughness: 0.92,
          wetRoughness: 0.4,
          dryEnvMapIntensity: 0.28,
          wetEnvMapIntensity: 0.65,
          dryColorHex: 0xffffff,
          wetColorHex: 0xcad2c8,
        };
        this.wetSurfaces.push(wetSpec);
        this.weather?.registerWetSurfaces([wetSpec]);

        const inst = new THREE.InstancedMesh(prim.geometry, prim.material, transforms.length);
        inst.name = `StreamBankBoulders_${p}`;
        inst.castShadow = false;
        inst.receiveShadow = true;
        inst.frustumCulled = true;
        for (let i = 0; i < transforms.length; i += 1) {
          inst.setMatrixAt(i, transforms[i]);
          tintColor.setHex(tints[i]);
          inst.setColorAt(i, tintColor);
        }
        inst.instanceMatrix.needsUpdate = true;
        if (inst.instanceColor) {
          inst.instanceColor.needsUpdate = true;
        }
        inst.computeBoundingBox();
        inst.computeBoundingSphere();
        this.instancedMeshes.push(inst);
        this.group.add(inst);
      }
    } catch (err) {
      console.warn('[ZoneLandmarks] Failed to load models/nature/boulder.glb:', err);
    }
  }

  private buildRadioWatchtowerRidge(
    collisionWorld: CollisionWorld,
    textures: ProceduralTextureLibrary,
  ): void {
    const tx = RADIO_TOWER_POS.x;
    const tz = RADIO_TOWER_POS.z;
    const baseY = getTerrainHeight(tx, tz) - 0.12;

    const ridgeGroup = new THREE.Group();
    ridgeGroup.name = 'RadioWatchtowerComplex';

    const concreteMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xa29c91,
        map: textures.sidewalk.map,
        roughnessMap: textures.sidewalk.roughnessMap,
        roughness: 1.0,
      }),
    );

    this.wetSurfaces.push({
      material: concreteMat,
      dryRoughness: 0.96,
      wetRoughness: 0.42,
      dryMetalness: 0.0,
      wetMetalness: 0.04,
      dryEnvMapIntensity: 0.22,
      wetEnvMapIntensity: 0.5,
      dryColorHex: 0xa29c91,
      wetColorHex: 0x78746c,
    });

    const steelMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x5c646b,
        roughness: 0.52,
        metalness: 0.62,
      }),
    );

    const darkIronMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x262b30,
        roughness: 0.58,
        metalness: 0.55,
      }),
    );

    const bunkerConcreteMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xa29c91,
        map: textures.sidewalk.map,
        roughnessMap: textures.sidewalk.roughnessMap,
        roughness: 0.96,
        envMapIntensity: 0.03,
      }),
    );

    const bunkerSteelMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x5c646b,
        roughness: 0.58,
        metalness: 0.55,
        envMapIntensity: 0.03,
      }),
    );

    const bunkerDarkIronMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x262b30,
        roughness: 0.62,
        metalness: 0.48,
        envMapIntensity: 0.03,
      }),
    );

    const dishMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe6e2d6,
        roughness: 0.45,
        metalness: 0.25,
      }),
    );

    const solarMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x162b47,
        roughness: 0.25,
        metalness: 0.55,
      }),
    );

    // 1. Concrete Foundation Pad (extended 2m+ downward) + Steel Lattice Tower
    const padGeo = this.trackGeo(new THREE.BoxGeometry(5.0, 2.65, 5.0));
    const pad = new THREE.Mesh(padGeo, concreteMat);
    pad.position.set(tx, baseY + 0.52 - 1.325, tz);
    pad.castShadow = true;
    pad.receiveShadow = true;
    ridgeGroup.add(pad);

    const strutMatrices: THREE.Matrix4[] = [];
    const up = new THREE.Vector3(0, 1, 0);
    const dir = new THREE.Vector3();
    const mid = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scaleVec = new THREE.Vector3();
    const mat4 = new THREE.Matrix4();

    const addStrut = (
      ax: number,
      ay: number,
      az: number,
      bx: number,
      by: number,
      bz: number,
      thickness: number,
    ): void => {
      dir.set(bx - ax, by - ay, bz - az);
      const len = dir.length();
      if (len < 1e-4) return;
      dir.divideScalar(len);
      mid.set((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
      quat.setFromUnitVectors(up, dir);
      scaleVec.set(thickness, len, thickness);
      mat4.compose(mid, quat, scaleVec);
      strutMatrices.push(mat4.clone());
    };

    const tiers = 7;
    const baseHalf = 2.05;
    const topHalf = 0.52;
    const tierH = 3.1;
    const towerStartY = baseY + 0.48;
    const corners: Array<[number, number]> = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];

    for (let t = 0; t < tiers; t += 1) {
      const f0 = t / tiers;
      const f1 = (t + 1) / tiers;
      const r0 = THREE.MathUtils.lerp(baseHalf, topHalf, f0);
      const r1 = THREE.MathUtils.lerp(baseHalf, topHalf, f1);
      const y0 = towerStartY + t * tierH;
      const y1 = towerStartY + (t + 1) * tierH;

      for (let c = 0; c < 4; c += 1) {
        const [cx0, cz0] = corners[c];
        const [nx0, nz0] = corners[(c + 1) % 4];

        const ax = tx + cx0 * r0;
        const az = tz + cz0 * r0;
        const bx = tx + cx0 * r1;
        const bz = tz + cz0 * r1;

        const cxNext0 = tx + nx0 * r0;
        const czNext0 = tz + nz0 * r0;
        const cxNext1 = tx + nx0 * r1;
        const czNext1 = tz + nz0 * r1;

        // Main corner leg
        addStrut(ax, y0, az, bx, y1, bz, 0.14);
        // Upper horizontal ring bar
        addStrut(bx, y1, bz, cxNext1, y1, czNext1, 0.085);
        // Diagonal X-bracing on all 4 faces
        addStrut(ax, y0, az, cxNext1, y1, czNext1, 0.065);
        addStrut(cxNext0, y0, czNext0, bx, y1, bz, 0.065);
      }
    }

    const strutGeo = this.trackGeo(new THREE.BoxGeometry(1, 1, 1));
    const latticeMesh = new THREE.InstancedMesh(strutGeo, steelMat, strutMatrices.length);
    latticeMesh.name = 'RadioTowerLatticeTruss';
    latticeMesh.castShadow = true;
    latticeMesh.receiveShadow = true;
    for (let i = 0; i < strutMatrices.length; i += 1) {
      latticeMesh.setMatrixAt(i, strutMatrices[i]);
    }
    latticeMesh.instanceMatrix.needsUpdate = true;
    latticeMesh.computeBoundingBox();
    latticeMesh.computeBoundingSphere();
    this.instancedMeshes.push(latticeMesh);
    ridgeGroup.add(latticeMesh);

    const topDeckY = towerStartY + tiers * tierH; // ~22.18m above baseY
    const platGeo = this.trackGeo(new THREE.BoxGeometry(2.1, 0.16, 2.1));
    const platform = new THREE.Mesh(platGeo, darkIronMat);
    platform.position.set(tx, topDeckY, tz);
    platform.castShadow = true;
    ridgeGroup.add(platform);

    // Microwave Relay Dish + Mast Spire + Aviation Warning Beacon
    const mastGeo = this.trackGeo(new THREE.CylinderGeometry(0.055, 0.09, 4.4, 7));
    const mast = new THREE.Mesh(mastGeo, steelMat);
    mast.position.set(tx, topDeckY + 2.2, tz);
    mast.castShadow = true;
    ridgeGroup.add(mast);

    const dishGeo = this.trackGeo(new THREE.CylinderGeometry(0.68, 0.25, 0.35, 12));
    dishGeo.rotateX(Math.PI / 2);
    const dish = new THREE.Mesh(dishGeo, dishMat);
    dish.position.set(tx + 0.55, topDeckY + 1.0, tz + 0.45);
    dish.rotation.y = 0.65;
    ridgeGroup.add(dish);

    // Top Red Pulsing Aviation Beacon + 2 Platform Obstacle Lights
    const topBulbGeo = this.trackGeo(new THREE.SphereGeometry(0.24, 10, 8));
    const topBeacon = new THREE.Mesh(topBulbGeo, this.beaconRedMat);
    topBeacon.position.set(tx, topDeckY + 4.45, tz);
    ridgeGroup.add(topBeacon);

    const topHalo = new THREE.Sprite(this.beaconRedHaloMat);
    topHalo.position.set(tx, topDeckY + 4.45, tz);
    topHalo.scale.set(4.4, 4.4, 1);
    topHalo.renderOrder = 12;
    topHalo.frustumCulled = false;
    ridgeGroup.add(topHalo);
    this.beaconRedHalos.push(topHalo);

    this.transmitPulseMat = this.trackMat(
      new THREE.SpriteMaterial({
        map: textures.radialGlow,
        color: 0x62f5d8,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.transmitPulseSprite = new THREE.Sprite(this.transmitPulseMat);
    this.transmitPulseSprite.position.set(tx, topDeckY + 4.45, tz);
    this.transmitPulseSprite.scale.set(5.2, 5.2, 1);
    this.transmitPulseSprite.renderOrder = 12;
    this.transmitPulseSprite.frustumCulled = false;
    this.transmitPulseSprite.visible = this.watchtowerTransmitting;
    ridgeGroup.add(this.transmitPulseSprite);

    const sideBulbGeo = this.trackGeo(new THREE.SphereGeometry(0.13, 8, 6));
    for (const dx of [-0.95, 0.95]) {
      const sideBulb = new THREE.Mesh(sideBulbGeo, this.beaconRedMat);
      sideBulb.position.set(tx + dx, topDeckY + 0.32, tz + 0.95);
      ridgeGroup.add(sideBulb);

      const sideHalo = new THREE.Sprite(this.beaconRedHaloMat);
      sideHalo.position.set(tx + dx, topDeckY + 0.32, tz + 0.95);
      sideHalo.scale.set(2.2, 2.2, 1);
      sideHalo.renderOrder = 12;
      sideHalo.frustumCulled = false;
      ridgeGroup.add(sideHalo);
      this.beaconRedHalos.push(sideHalo);
    }

    collisionWorld.addBox(tx, tz, 4.7, 4.7, 0);
    collisionWorld.addCameraBox(tx - 2.35, baseY, tz - 2.35, tx + 2.35, baseY + 6.5, tz + 2.35);

    // 2. Concrete Equipment Bunker beside the Radio Tower
    const bx = tx + 8.4;
    const bz = tz + 3.0;
    const bunkerBaseY = getTerrainHeight(bx, bz) - 0.12;

    const bunkerPlinthGeo = this.trackGeo(new THREE.BoxGeometry(5.6, 2.6, 4.4));
    const bunkerPlinth = new THREE.Mesh(bunkerPlinthGeo, bunkerConcreteMat);
    bunkerPlinth.position.set(bx, bunkerBaseY + 0.45 - 1.3, bz);
    bunkerPlinth.receiveShadow = true;
    ridgeGroup.add(bunkerPlinth);

    const bunkerBodyGeo = this.trackGeo(new THREE.BoxGeometry(5.0, 2.85, 3.8));
    const bunkerBody = new THREE.Mesh(bunkerBodyGeo, bunkerConcreteMat);
    bunkerBody.position.set(bx, bunkerBaseY + 1.65, bz);
    bunkerBody.castShadow = true;
    bunkerBody.receiveShadow = true;
    ridgeGroup.add(bunkerBody);

    const bunkerDoorGeo = this.trackGeo(new THREE.BoxGeometry(1.15, 2.1, 0.16));
    const bunkerDoor = new THREE.Mesh(bunkerDoorGeo, bunkerDarkIronMat);
    bunkerDoor.position.set(bx - 1.1, bunkerBaseY + 1.32, bz + 1.9);
    ridgeGroup.add(bunkerDoor);

    const louverGeo = this.trackGeo(new THREE.BoxGeometry(1.4, 0.72, 0.14));
    const louver = new THREE.Mesh(louverGeo, bunkerSteelMat);
    louver.position.set(bx + 1.1, bunkerBaseY + 1.9, bz + 1.9);
    ridgeGroup.add(louver);

    const solarGeo = this.trackGeo(new THREE.BoxGeometry(2.8, 0.1, 1.8));
    const solar = new THREE.Mesh(solarGeo, solarMat);
    solar.position.set(bx, bunkerBaseY + 3.25, bz - 0.2);
    solar.rotation.x = 0.22;
    solar.castShadow = true;
    ridgeGroup.add(solar);

    const conduitGeo = this.trackGeo(new THREE.BoxGeometry(5.8, 0.52, 0.3));
    const conduit = new THREE.Mesh(conduitGeo, darkIronMat);
    conduit.position.set((tx + bx) * 0.5, Math.min(baseY, bunkerBaseY) + 0.08, (tz + bz) * 0.5);
    conduit.rotation.y = Math.atan2(-(bz - tz), bx - tx);
    ridgeGroup.add(conduit);

    // Cantilevered steel storm awning over bunker south doorway (zero floor posts)
    const canopyGeo = this.trackGeo(new THREE.BoxGeometry(4.6, 0.12, 1.95));
    const canopy = new THREE.Mesh(canopyGeo, bunkerSteelMat);
    canopy.position.set(bx, bunkerBaseY + 2.68, bz + 2.88);
    canopy.rotation.x = 0.08;
    canopy.castShadow = true;
    canopy.receiveShadow = true;
    ridgeGroup.add(canopy);

    const braceGeo = this.trackGeo(new THREE.BoxGeometry(0.1, 0.1, 1.55));
    for (const braceX of [bx - 1.75, bx + 1.75]) {
      const brace = new THREE.Mesh(braceGeo, bunkerDarkIronMat);
      brace.position.set(braceX, bunkerBaseY + 2.28, bz + 2.48);
      brace.rotation.x = -0.58;
      ridgeGroup.add(brace);
    }

    collisionWorld.addBox(bx, bz, 5.2, 4.0, 0);
    collisionWorld.addCameraBox(
      bx - 2.6,
      bunkerBaseY,
      bz - 2.0,
      bx + 2.6,
      bunkerBaseY + 3.4,
      bz + 2.0,
    );
    collisionWorld.addCameraBox(
      bx - 2.35,
      bunkerBaseY + 2.45,
      bz + 1.85,
      bx + 2.35,
      bunkerBaseY + 2.9,
      bz + 3.9,
    );

    this.roofShelters.push(
      {
        id: 'watchtower_bunker_roof',
        minX: bx - 2.6,
        maxX: bx + 2.6,
        minZ: bz - 2.0,
        maxZ: bz + 2.0,
        minY: bunkerBaseY - 0.5,
        roofY: bunkerBaseY + 3.15,
      },
      {
        id: 'watchtower_bunker_porch',
        minX: bx - 2.35,
        maxX: bx + 2.35,
        minZ: bz + 1.9,
        maxZ: bz + 3.88,
        minY: bunkerBaseY - 0.5,
        roofY: bunkerBaseY + 2.66,
      },
    );

    this.group.add(ridgeGroup);
  }

  private buildShipwreckCove(
    collisionWorld: CollisionWorld,
    textures: ProceduralTextureLibrary,
  ): void {
    const sx = SHIPWRECK_POS.x;
    const sz = SHIPWRECK_POS.z;
    const shipYaw = 0.65;

    const coveGroup = new THREE.Group();
    coveGroup.name = 'ShipwreckCoveLandmark';

    const hullRedMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x7c3428,
        map: textures.plasterWeathered.map,
        roughnessMap: textures.plasterWeathered.roughnessMap,
        roughness: 0.9,
      }),
    );

    const hullTealMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x344c4f,
        map: textures.plasterWeathered.map,
        roughnessMap: textures.plasterWeathered.roughnessMap,
        roughness: 0.88,
      }),
    );

    const deckWoodMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x6e543b,
        map: textures.pierTimber.map,
        roughnessMap: textures.pierTimber.roughnessMap,
        roughness: 0.96,
      }),
    );

    this.wetSurfaces.push({
      material: deckWoodMat,
      dryRoughness: 0.96,
      wetRoughness: 0.42,
      dryEnvMapIntensity: 0.25,
      wetEnvMapIntensity: 0.58,
      dryColorHex: 0x6e543b,
      wetColorHex: 0x4f3b28,
    });

    const cabinMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd9cdb8,
        map: textures.plasterWeathered.map,
        roughnessMap: textures.plasterWeathered.roughnessMap,
        roughness: 0.9,
      }),
    );

    const rustMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x4b3328,
        roughness: 0.9,
        metalness: 0.25,
      }),
    );

    const darkGlassMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x161a1e,
        roughness: 0.4,
      }),
    );

    // Stranded Tilted Coastal Freighter Hull half-resting in shallow surf
    const ship = new THREE.Group();
    ship.name = 'StrandedCoastalVessel';
    ship.position.set(sx, 0.35, sz);
    ship.rotation.order = 'YXZ';
    ship.rotation.set(-0.06, shipYaw, 0.24);

    // Lower rusted red hull + tapered bow wedge
    const lowerHullGeo = this.trackGeo(new THREE.BoxGeometry(13.2, 1.85, 5.0));
    const lowerHull = new THREE.Mesh(lowerHullGeo, hullRedMat);
    lowerHull.position.set(-1.0, 0.45, 0);
    lowerHull.castShadow = true;
    lowerHull.receiveShadow = true;
    ship.add(lowerHull);

    const bowGeo = this.trackGeo(new THREE.ConeGeometry(2.9, 5.8, 4));
    bowGeo.rotateY(Math.PI / 4);
    bowGeo.rotateZ(-Math.PI / 2);
    const bow = new THREE.Mesh(bowGeo, hullRedMat);
    bow.position.set(8.2, 0.72, 0);
    bow.scale.set(1, 0.75, 1.25);
    bow.castShadow = true;
    bow.receiveShadow = true;
    ship.add(bow);

    // Upper freeboard hull + raised timber main deck
    const upperHullGeo = this.trackGeo(new THREE.BoxGeometry(14.0, 1.45, 5.2));
    const upperHull = new THREE.Mesh(upperHullGeo, hullTealMat);
    upperHull.position.set(-0.8, 1.95, 0);
    upperHull.castShadow = true;
    upperHull.receiveShadow = true;
    ship.add(upperHull);

    const deckGeo = this.trackGeo(new THREE.BoxGeometry(13.6, 0.22, 4.75));
    const deck = new THREE.Mesh(deckGeo, deckWoodMat);
    deck.position.set(-0.8, 2.7, 0);
    deck.receiveShadow = true;
    ship.add(deck);

    // Aft Wheelhouse Cabin & Funnel Stack
    const cabinGeo = this.trackGeo(new THREE.BoxGeometry(4.2, 2.6, 3.8));
    const cabin = new THREE.Mesh(cabinGeo, cabinMat);
    cabin.position.set(-4.6, 4.0, 0);
    cabin.castShadow = true;
    cabin.receiveShadow = true;
    ship.add(cabin);

    const cabinRoofGeo = this.trackGeo(new THREE.BoxGeometry(4.6, 0.24, 4.2));
    const cabinRoof = new THREE.Mesh(cabinRoofGeo, hullTealMat);
    cabinRoof.position.set(-4.6, 5.38, 0);
    cabinRoof.castShadow = true;
    ship.add(cabinRoof);

    const bridgeWinGeo = this.trackGeo(new THREE.BoxGeometry(0.14, 0.72, 3.1));
    const bridgeWin = new THREE.Mesh(bridgeWinGeo, darkGlassMat);
    bridgeWin.position.set(-2.48, 4.45, 0);
    ship.add(bridgeWin);

    const funnelGeo = this.trackGeo(new THREE.CylinderGeometry(0.5, 0.62, 2.1, 10));
    const funnel = new THREE.Mesh(funnelGeo, rustMat);
    funnel.position.set(-5.8, 6.2, 0);
    funnel.rotation.z = 0.14;
    funnel.castShadow = true;
    ship.add(funnel);

    // Broken cargo mast & tilted derrick boom
    const mastGeo = this.trackGeo(new THREE.CylinderGeometry(0.14, 0.22, 6.8, 8));
    const mast = new THREE.Mesh(mastGeo, rustMat);
    mast.position.set(1.8, 5.6, 0);
    mast.rotation.z = -0.18;
    mast.castShadow = true;
    ship.add(mast);

    const boomGeo = this.trackGeo(new THREE.CylinderGeometry(0.09, 0.12, 4.8, 7));
    const boom = new THREE.Mesh(boomGeo, rustMat);
    boom.position.set(3.4, 4.4, 0.5);
    boom.rotation.z = -1.05;
    boom.rotation.y = 0.25;
    boom.castShadow = true;
    ship.add(boom);

    coveGroup.add(ship);

    collisionWorld.addBox(sx, sz, 17.6, 5.4, shipYaw);
    collisionWorld.addCameraBox(sx - 8.5, 0, sz - 7.5, sx + 8.5, 6.8, sz + 7.5);

    // Scattered Framed Cargo Crates, Coastal Steel Drums & Driftwood Logs along Shipwreck Cove sand
    const drumDummy = new THREE.Object3D();
    const crateGeo = this.trackGeo(createFramedCrateGeometry());
    const crateCoords: Array<[number, number, number, number]> = [
      [-117.5, 92.8, 0.3, 1.08],
      [-118.6, 93.7, 1.1, 0.92],
      [-114.2, 87.5, 0.6, 1.2],
      [-121.0, 86.2, 2.1, 0.98],
      [-124.5, 83.4, 0.9, 1.1],
      [-115.8, 97.6, 1.6, 0.94],
      [-111.5, 91.2, 0.2, 1.02],
      [-119.5, 102.0, 2.6, 0.96],
    ];
    const coveCrates = new THREE.InstancedMesh(crateGeo, deckWoodMat, crateCoords.length);
    coveCrates.name = 'ShipwreckCoveCrates';
    coveCrates.castShadow = false;
    coveCrates.receiveShadow = true;
    for (let i = 0; i < crateCoords.length; i += 1) {
      const [cx, cz, rot, sc] = crateCoords[i];
      const cy = getTerrainHeight(cx, cz);
      drumDummy.position.set(cx, cy + 0.32 * sc, cz);
      drumDummy.rotation.set(0.08 * ((i % 3) - 1), rot, 0.1 * (((i + 1) % 3) - 1));
      drumDummy.scale.setScalar(sc);
      drumDummy.updateMatrix();
      coveCrates.setMatrixAt(i, drumDummy.matrix);
      collisionWorld.addBox(cx, cz, 0.94 * sc, 0.94 * sc, rot);
    }
    coveCrates.instanceMatrix.needsUpdate = true;
    coveCrates.computeBoundingBox();
    coveCrates.computeBoundingSphere();
    this.instancedMeshes.push(coveCrates);
    coveGroup.add(coveCrates);

    const drumGeo = this.trackGeo(createSteelDrumGeometry());
    const drumMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.68,
        metalness: 0.38,
      }),
    );
    const coveDrumSpecs: Array<[number, number, number, number, number, number]> = [
      [-116.4, 92.4, 0.4, 0.12, -0.08, 0x8a422d],
      [-120.2, 88.0, 1.2, -0.15, 0.18, 0x385e60],
      [-113.2, 89.2, 2.1, 0.08, 0.1, 0x997332],
      [-122.8, 84.8, 0.7, 1.48, 0.25, 0x7d3b29],
      [-117.2, 99.1, 1.8, -0.1, -0.12, 0x3c5d56],
      [-112.0, 94.8, 2.6, 0.14, -0.14, 0x8f6b36],
    ];
    const coveDrums = new THREE.InstancedMesh(drumGeo, drumMat, coveDrumSpecs.length);
    coveDrums.name = 'ShipwreckCoveSteelDrums';
    coveDrums.castShadow = false;
    coveDrums.receiveShadow = true;

    const drumColor = new THREE.Color();
    for (let i = 0; i < coveDrumSpecs.length; i += 1) {
      const [dx, dz, rotY, tiltX, tiltZ, hex] = coveDrumSpecs[i];
      const dy = getTerrainHeight(dx, dz);
      const isToppled = Math.abs(tiltX) > 1.0;
      drumDummy.position.set(dx, dy + (isToppled ? 0.24 : 0.38), dz);
      drumDummy.rotation.set(tiltX, rotY, tiltZ);
      drumDummy.scale.setScalar(1);
      drumDummy.updateMatrix();
      coveDrums.setMatrixAt(i, drumDummy.matrix);
      drumColor.setHex(hex);
      coveDrums.setColorAt(i, drumColor);
      collisionWorld.addCircle(dx, dz, isToppled ? 0.44 : 0.34);
    }
    coveDrums.instanceMatrix.needsUpdate = true;
    if (coveDrums.instanceColor) {
      coveDrums.instanceColor.needsUpdate = true;
    }
    coveDrums.computeBoundingBox();
    coveDrums.computeBoundingSphere();
    this.instancedMeshes.push(coveDrums);
    coveGroup.add(coveDrums);

    const logGeo = this.trackGeo(new THREE.CylinderGeometry(0.18, 0.25, 3.4, 7));
    logGeo.rotateZ(Math.PI / 2);
    const driftLogs: Array<[number, number, number]> = [
      [-115.0, 95.0, 0.55],
      [-122.4, 88.8, -0.4],
      [-108.5, 89.5, 1.2],
      [-112.2, 99.5, 0.15],
      [-127.0, 84.5, 0.82],
    ];
    const coveLogs = new THREE.InstancedMesh(logGeo, hullTealMat, driftLogs.length);
    coveLogs.name = 'ShipwreckCoveDriftwood';
    coveLogs.castShadow = false;
    coveLogs.receiveShadow = true;
    for (let i = 0; i < driftLogs.length; i += 1) {
      const [lx, lz, rot] = driftLogs[i];
      const ly = getTerrainHeight(lx, lz);
      drumDummy.position.set(lx, ly + 0.12, lz);
      drumDummy.rotation.set(0, rot, 0);
      drumDummy.scale.setScalar(1);
      drumDummy.updateMatrix();
      coveLogs.setMatrixAt(i, drumDummy.matrix);
    }
    coveLogs.instanceMatrix.needsUpdate = true;
    coveLogs.computeBoundingBox();
    coveLogs.computeBoundingSphere();
    this.instancedMeshes.push(coveLogs);
    coveGroup.add(coveLogs);

    // Rusted Harbor Buoy half-buried in sand
    const buoyGeo = this.trackGeo(new THREE.SphereGeometry(0.85, 10, 8));
    const by = getTerrainHeight(-123.5, 91.5);
    const buoy = new THREE.Mesh(buoyGeo, hullRedMat);
    buoy.position.set(-123.5, by + 0.32, 91.5);
    buoy.castShadow = false;
    buoy.receiveShadow = true;
    coveGroup.add(buoy);
    collisionWorld.addCircle(-123.5, 91.5, 0.88);

    this.group.add(coveGroup);
  }
}
