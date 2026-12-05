import * as THREE from 'three';
import { AmbientParticles } from './AmbientParticles';
import {
  type AtmosphereState,
  AtmosphereSystem,
  type TimePreset,
} from './AtmosphereSystem';
import { CollisionWorld } from './CollisionWorld';
import { FoliageSystem } from './FoliageSystem';
import { OceanSurface } from './Ocean';
import { ProceduralTextureLibrary } from './ProceduralTextures';
import {
  BRIDGE_BOUNDS,
  LIGHTHOUSE_POS,
  RADIO_TOWER_POS,
  SHIPWRECK_POS,
  STREET_BOUNDS,
  createIslandTerrainMesh,
  getDirtPathFactor,
  getTerrainHeight,
  getTownFlatMask,
  isInStreamChannel,
} from './Terrain';
import { TOWN_EXCLUSION_BOXES, TownProps } from './TownProps';
import { ZoneLandmarks } from './ZoneLandmarks';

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

function mergeStaticGeometries(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const nonIndexed = parts.map((p) => (p.index ? p.toNonIndexed() : p));
  let totalVertices = 0;
  for (let i = 0; i < nonIndexed.length; i += 1) {
    totalVertices += nonIndexed[i].attributes.position.count;
  }

  const positions = new Float32Array(totalVertices * 3);
  const normals = new Float32Array(totalVertices * 3);
  let offset = 0;

  for (let i = 0; i < nonIndexed.length; i += 1) {
    const geom = nonIndexed[i];
    const pos = geom.attributes.position as THREE.BufferAttribute;
    const norm = geom.attributes.normal as THREE.BufferAttribute;
    positions.set(pos.array as Float32Array, offset * 3);
    normals.set(norm.array as Float32Array, offset * 3);
    offset += pos.count;
    if (geom !== parts[i]) {
      geom.dispose();
    }
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return merged;
}

function isInsideTownBuildings(x: number, z: number, margin = 1.4): boolean {
  for (let i = 0; i < TOWN_EXCLUSION_BOXES.length; i += 1) {
    const b = TOWN_EXCLUSION_BOXES[i];
    if (
      x >= b.minX - margin &&
      x <= b.maxX + margin &&
      z >= b.minZ - margin &&
      z <= b.maxZ + margin
    ) {
      return true;
    }
  }
  return false;
}

function isNearRoadOrPier(x: number, z: number, margin = 2.6): boolean {
  const halfCorridor = STREET_BOUNDS.sidewalkOuterX + margin;
  if (Math.abs(x) <= halfCorridor && z >= STREET_BOUNDS.nsMinZ - 2 && z <= 114) {
    return true;
  }
  if (
    Math.abs(z) <= halfCorridor &&
    x >= STREET_BOUNDS.ewMinX - 2 &&
    x <= STREET_BOUNDS.ewMaxX + 2
  ) {
    return true;
  }
  return false;
}

export class IslandWorld {
  public readonly collisionWorld = new CollisionWorld();

  private rootGroup: THREE.Group | null = null;
  private textures: ProceduralTextureLibrary | null = null;
  private atmosphere: AtmosphereSystem | null = null;
  private ocean: OceanSurface | null = null;
  private townProps: TownProps | null = null;
  private landmarks: ZoneLandmarks | null = null;
  private foliage: FoliageSystem | null = null;
  private particles: AmbientParticles | null = null;

  private beaconPivot: THREE.Group | null = null;
  private beaconLight: THREE.PointLight | null = null;
  private beaconCoreMaterial: THREE.MeshStandardMaterial | null = null;
  private beaconBeamMaterial: THREE.MeshBasicMaterial | null = null;

  private readonly treeWindTimeUniform = { value: 0 };
  private readonly seabirds: SeabirdRig[] = [];
  private readonly instancedMeshes: THREE.InstancedMesh[] = [];
  private readonly geometriesToDispose: THREE.BufferGeometry[] = [];
  private readonly materialsToDispose: THREE.Material[] = [];

  public init(scene: THREE.Scene): void {
    this.collisionWorld.clear();

    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'TengahOpenWorld';
    scene.add(this.rootGroup);

    this.textures = new ProceduralTextureLibrary(4);

    this.atmosphere = new AtmosphereSystem();
    this.atmosphere.init(scene, this.rootGroup);

    const atmState = this.atmosphere.state;

    this.ocean = new OceanSurface({
      sunDir: atmState.keyLightDir,
      fogColor: atmState.fogColor,
      fogDensity: atmState.fogDensity,
    });
    this.ocean.applyAtmosphere(atmState);
    this.rootGroup.add(this.ocean.mesh);

    const terrainBuild = createTerrainWithTracker(
      this.textures,
      this.geometriesToDispose,
      this.materialsToDispose,
    );
    this.rootGroup.add(terrainBuild.mesh);

    this.townProps = new TownProps(this.collisionWorld, this.textures);
    this.townProps.updateNightLighting(atmState.lampFactor, atmState.windowFactor, 0);
    this.rootGroup.add(this.townProps.group);

    this.landmarks = new ZoneLandmarks(this.collisionWorld, this.textures);
    this.landmarks.update(0, atmState);
    this.rootGroup.add(this.landmarks.group);

    this.foliage = new FoliageSystem();
    this.rootGroup.add(this.foliage.group);

    this.particles = new AmbientParticles();
    this.rootGroup.add(this.particles.mesh);

    this.buildLighthouse(this.rootGroup, this.textures);
    this.buildShorelineBoulders(this.rootGroup, this.textures);
    this.buildTropicalTrees(this.rootGroup);
    this.buildSeabirds(this.rootGroup);
  }

  public cycleTimePreset(): TimePreset {
    if (!this.atmosphere) {
      return 'sunset';
    }
    return this.atmosphere.cyclePreset();
  }

  public getTimePreset(): TimePreset {
    return this.atmosphere ? this.atmosphere.getPreset() : 'sunset';
  }

  public getAtmosphereState(): AtmosphereState | null {
    return this.atmosphere ? this.atmosphere.state : null;
  }

  public setPixelRatio(pixelRatio: number): void {
    this.particles?.setPixelRatio(pixelRatio);
  }

  public update(
    deltaSeconds: number,
    elapsedSeconds: number,
    focusPos?: THREE.Vector3,
  ): void {
    this.treeWindTimeUniform.value = elapsedSeconds;

    if (this.atmosphere) {
      this.atmosphere.update(deltaSeconds, elapsedSeconds, focusPos);
      const atm = this.atmosphere.state;

      this.ocean?.applyAtmosphere(atm);
      this.townProps?.updateNightLighting(atm.lampFactor, atm.windowFactor, elapsedSeconds);
      this.landmarks?.update(elapsedSeconds, atm);
      this.particles?.update(elapsedSeconds, focusPos, atm.nightFactor);

      const beaconPulse = 0.88 + 0.12 * Math.sin(elapsedSeconds * 2.4);
      const lhFactor = atm.lighthouseFactor;
      if (this.beaconLight) {
        this.beaconLight.intensity = THREE.MathUtils.lerp(2.2, 15.5, lhFactor) * beaconPulse;
      }
      if (this.beaconCoreMaterial) {
        this.beaconCoreMaterial.emissiveIntensity =
          THREE.MathUtils.lerp(1.2, 4.4, lhFactor) * beaconPulse;
      }
      if (this.beaconBeamMaterial) {
        this.beaconBeamMaterial.opacity =
          THREE.MathUtils.lerp(0.02, 0.25, lhFactor) * beaconPulse;
      }
    } else {
      this.landmarks?.update(elapsedSeconds, null);
    }

    this.ocean?.update(elapsedSeconds);
    this.foliage?.update(elapsedSeconds);

    if (this.beaconPivot) {
      this.beaconPivot.rotation.y += deltaSeconds * 0.85;
    }

    for (let i = 0; i < this.seabirds.length; i += 1) {
      const bird = this.seabirds[i];
      const angle = elapsedSeconds * bird.orbitSpeed + bird.phaseOffset;
      bird.orbitPivot.rotation.y = angle;
      bird.bodyGroup.position.set(
        bird.baseRadius,
        bird.baseHeight + Math.sin(elapsedSeconds * 1.1 + bird.phaseOffset) * 0.85,
        0,
      );

      const flap = Math.sin(elapsedSeconds * 5.0 + bird.phaseOffset * 2.0) * 0.36;
      bird.leftWing.rotation.z = flap;
      bird.rightWing.rotation.z = -flap;
    }
  }

  public dispose(): void {
    this.atmosphere?.dispose();
    this.atmosphere = null;

    this.ocean?.dispose();
    this.ocean = null;

    this.townProps?.dispose();
    this.townProps = null;

    this.landmarks?.dispose();
    this.landmarks = null;

    this.foliage?.dispose();
    this.foliage = null;

    this.particles?.dispose();
    this.particles = null;

    for (let i = 0; i < this.instancedMeshes.length; i += 1) {
      this.instancedMeshes[i].dispose();
    }
    for (let i = 0; i < this.geometriesToDispose.length; i += 1) {
      this.geometriesToDispose[i].dispose();
    }
    for (let i = 0; i < this.materialsToDispose.length; i += 1) {
      this.materialsToDispose[i].dispose();
    }

    this.textures?.dispose();
    this.textures = null;

    this.instancedMeshes.length = 0;
    this.geometriesToDispose.length = 0;
    this.materialsToDispose.length = 0;
    this.seabirds.length = 0;
    this.collisionWorld.clear();

    if (this.rootGroup) {
      this.rootGroup.removeFromParent();
      this.rootGroup = null;
    }

    this.beaconPivot = null;
    this.beaconLight = null;
    this.beaconCoreMaterial = null;
    this.beaconBeamMaterial = null;
  }

  private trackGeometry<T extends THREE.BufferGeometry>(geometry: T): T {
    this.geometriesToDispose.push(geometry);
    return geometry;
  }

  private trackMaterial<T extends THREE.Material>(material: T): T {
    this.materialsToDispose.push(material);
    return material;
  }

  private createTreeWindMaterial(options: {
    color: number;
    roughness: number;
  }): THREE.MeshStandardMaterial {
    const material = new THREE.MeshStandardMaterial({
      color: options.color,
      flatShading: true,
      roughness: options.roughness,
    });

    material.customProgramCacheKey = (): string => 'tengah-tree-wind-v1';
    material.onBeforeCompile = (shader): void => {
      shader.uniforms.uWindTime = this.treeWindTimeUniform;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uWindTime;')
        .replace(
          '#include <begin_vertex>',
          [
            '#include <begin_vertex>',
            '#ifdef USE_INSTANCING',
            '  float swayH = pow( clamp( position.y / 5.2, 0.0, 1.0 ), 1.45 );',
            '  float treeSeed = instanceMatrix[3].x * 0.19 + instanceMatrix[3].z * 0.23;',
            '  transformed.x += sin( uWindTime * 1.15 + treeSeed ) * 0.22 * swayH;',
            '  transformed.z += cos( uWindTime * 0.92 + treeSeed * 1.3 ) * 0.17 * swayH;',
            '#endif',
          ].join('\n'),
        );
    };

    return this.trackMaterial(material);
  }

  private buildLighthouse(
    parent: THREE.Group,
    textures: ProceduralTextureLibrary,
  ): void {
    const lx = LIGHTHOUSE_POS.x;
    const lz = LIGHTHOUSE_POS.z;
    const baseHeight = getTerrainHeight(lx, lz) - 0.15;

    const lighthouse = new THREE.Group();
    lighthouse.name = 'HeadlandLighthouse';
    lighthouse.position.set(lx, baseHeight, lz);

    const stoneMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x736b61,
        bumpMap: textures.sidewalk.bumpMap,
        bumpScale: 0.04,
        roughnessMap: textures.sidewalk.roughnessMap,
        roughness: 1.0,
        flatShading: true,
      }),
    );

    const whiteWashBaseMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xebe1d0,
        map: textures.plasterWeathered.map,
        bumpMap: textures.plasterWeathered.bumpMap,
        bumpScale: 0.045,
        roughnessMap: textures.plasterWeathered.roughnessMap,
        roughness: 1.0,
        flatShading: true,
      }),
    );

    const whiteWashUpperMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xebe1d0,
        map: textures.plasterStucco.map,
        bumpMap: textures.plasterStucco.bumpMap,
        bumpScale: 0.04,
        roughnessMap: textures.plasterStucco.roughnessMap,
        roughness: 1.0,
        flatShading: true,
      }),
    );

    const maritimeRedMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xb14b36,
        map: textures.plasterStucco.map,
        bumpMap: textures.plasterStucco.bumpMap,
        bumpScale: 0.04,
        roughnessMap: textures.plasterStucco.roughnessMap,
        roughness: 1.0,
        flatShading: true,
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
        emissiveIntensity: 2.8,
        roughness: 0.2,
      }),
    );

    const apronGeo = this.trackGeometry(new THREE.CylinderGeometry(3.4, 4.2, 2.45, 10));
    const apron = new THREE.Mesh(apronGeo, stoneMat);
    apron.position.y = -0.775;
    apron.receiveShadow = true;
    lighthouse.add(apron);

    const foundationGeo = this.trackGeometry(new THREE.CylinderGeometry(2.15, 2.55, 1.5, 8));
    const foundation = new THREE.Mesh(foundationGeo, stoneMat);
    foundation.position.y = 0.95;
    foundation.castShadow = true;
    foundation.receiveShadow = true;
    lighthouse.add(foundation);

    const band1Geo = this.trackGeometry(new THREE.CylinderGeometry(1.78, 2.02, 2.5, 8));
    const band1 = new THREE.Mesh(band1Geo, whiteWashBaseMat);
    band1.position.y = 2.95;
    band1.castShadow = true;
    band1.receiveShadow = true;
    lighthouse.add(band1);

    const band2Geo = this.trackGeometry(new THREE.CylinderGeometry(1.56, 1.78, 2.2, 8));
    const band2 = new THREE.Mesh(band2Geo, maritimeRedMat);
    band2.position.y = 5.3;
    band2.castShadow = true;
    band2.receiveShadow = true;
    lighthouse.add(band2);

    const band3Geo = this.trackGeometry(new THREE.CylinderGeometry(1.34, 1.56, 2.2, 8));
    const band3 = new THREE.Mesh(band3Geo, whiteWashUpperMat);
    band3.position.y = 7.5;
    band3.castShadow = true;
    band3.receiveShadow = true;
    lighthouse.add(band3);

    const band4Geo = this.trackGeometry(new THREE.CylinderGeometry(1.16, 1.34, 1.8, 8));
    const band4 = new THREE.Mesh(band4Geo, maritimeRedMat);
    band4.position.y = 9.5;
    band4.castShadow = true;
    band4.receiveShadow = true;
    lighthouse.add(band4);

    const galleryGeo = this.trackGeometry(new THREE.CylinderGeometry(1.65, 1.42, 0.34, 8));
    const gallery = new THREE.Mesh(galleryGeo, darkIronMat);
    gallery.position.y = 10.55;
    gallery.castShadow = true;
    gallery.receiveShadow = true;
    lighthouse.add(gallery);

    const railRingGeo = this.trackGeometry(new THREE.TorusGeometry(1.55, 0.045, 5, 8));
    railRingGeo.rotateX(Math.PI / 2);
    railRingGeo.rotateY(Math.PI / 8);
    const railRing = new THREE.Mesh(railRingGeo, darkIronMat);
    railRing.position.y = 11.12;
    lighthouse.add(railRing);

    const lanternY = 11.45;
    const beaconCoreGeo = this.trackGeometry(new THREE.CylinderGeometry(0.65, 0.65, 1.25, 8));
    const beaconCore = new THREE.Mesh(beaconCoreGeo, this.beaconCoreMaterial);
    beaconCore.position.y = lanternY;
    lighthouse.add(beaconCore);

    const mullionGeo = this.trackGeometry(new THREE.CylinderGeometry(0.05, 0.05, 1.42, 5));
    for (let i = 0; i < 6; i += 1) {
      const a = (i / 6) * Math.PI * 2;
      const mullion = new THREE.Mesh(mullionGeo, darkIronMat);
      mullion.position.set(Math.cos(a) * 0.94, lanternY, Math.sin(a) * 0.94);
      mullion.castShadow = true;
      lighthouse.add(mullion);
    }

    const roofGeo = this.trackGeometry(new THREE.ConeGeometry(1.38, 1.4, 8));
    const roof = new THREE.Mesh(roofGeo, oxidizedTealMat);
    roof.position.y = 12.82;
    roof.castShadow = true;
    lighthouse.add(roof);

    const spireGeo = this.trackGeometry(new THREE.CylinderGeometry(0.03, 0.07, 0.85, 6));
    const spire = new THREE.Mesh(spireGeo, darkIronMat);
    spire.position.y = 13.9;
    lighthouse.add(spire);

    this.beaconLight = new THREE.PointLight(0xffbe64, 9.0, 36, 1.7);
    this.beaconLight.position.set(0, lanternY, 0);
    lighthouse.add(this.beaconLight);

    this.beaconPivot = new THREE.Group();
    this.beaconPivot.position.set(0, lanternY, 0);

    const beamGeo = this.trackGeometry(new THREE.ConeGeometry(3.6, 32.0, 16, 1, true));
    beamGeo.translate(0, -16.0, 0);
    beamGeo.rotateX(Math.PI / 2);

    this.beaconBeamMaterial = this.trackMaterial(
      new THREE.MeshBasicMaterial({
        color: 0xffd584,
        transparent: true,
        opacity: 0.14,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );

    const beamForward = new THREE.Mesh(beamGeo, this.beaconBeamMaterial);
    beamForward.position.z = 0.55;
    beamForward.rotation.x = 0.07;
    this.beaconPivot.add(beamForward);

    const beamBackward = new THREE.Mesh(beamGeo, this.beaconBeamMaterial);
    beamBackward.rotation.y = Math.PI;
    beamBackward.position.z = -0.55;
    beamBackward.rotation.x = -0.07;
    this.beaconPivot.add(beamBackward);

    lighthouse.add(this.beaconPivot);
    parent.add(lighthouse);

    this.collisionWorld.addCircle(lx, lz, 2.55);
    this.collisionWorld.addCameraCylinder(lx, lz, 2.45, baseHeight, baseHeight + 13.8);
  }

  private buildShorelineBoulders(
    parent: THREE.Group,
    textures: ProceduralTextureLibrary,
  ): void {
    const boulderGeo = this.trackGeometry(new THREE.DodecahedronGeometry(1, 0));
    const boulderMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x6b6359,
        bumpMap: textures.sidewalk.bumpMap,
        bumpScale: 0.045,
        roughnessMap: textures.sidewalk.roughnessMap,
        roughness: 1.0,
        flatShading: true,
        metalness: 0.04,
      }),
    );

    const rand = (seed: number): number => {
      const v = Math.sin(seed * 91.7 + 143.3) * 43758.5453;
      return v - Math.floor(v);
    };

    const transforms: THREE.Matrix4[] = [];
    const dummy = new THREE.Object3D();

    for (let i = 0; i < 290 && transforms.length < 140; i += 1) {
      const angle = (i / 290) * Math.PI * 2 + rand(i * 3 + 1) * 0.18;
      const dist = 54 + rand(i * 3 + 2) * 145;
      const x = Math.cos(angle) * dist;
      const z = Math.sin(angle) * dist;

      if (isNearRoadOrPier(x, z, 3.5) || isInsideTownBuildings(x, z, 2.0)) {
        continue;
      }
      if (getTownFlatMask(x, z) > 0.2) {
        continue;
      }
      if (Math.hypot(x - LIGHTHOUSE_POS.x, z - LIGHTHOUSE_POS.z) < 10.5) {
        continue;
      }
      if (Math.hypot(x - RADIO_TOWER_POS.x, z - RADIO_TOWER_POS.z) < 16.5) {
        continue;
      }
      if (Math.hypot(x - SHIPWRECK_POS.x, z - SHIPWRECK_POS.z) < 15.5) {
        continue;
      }
      if (
        x >= BRIDGE_BOUNDS.minX - 5 &&
        x <= BRIDGE_BOUNDS.maxX + 5 &&
        Math.abs(z - BRIDGE_BOUNDS.centerZ) < 7
      ) {
        continue;
      }
      if (isInStreamChannel(x, z, 5.5) || getDirtPathFactor(x, z) > 0.08) {
        continue;
      }

      const y = getTerrainHeight(x, z);
      if (y < -0.55 || y > 22.0) {
        continue;
      }

      const sx = 1.0 + rand(i * 5 + 1) * 1.65;
      const sy = 0.72 + rand(i * 5 + 2) * 0.95;
      const sz = 1.0 + rand(i * 5 + 3) * 1.55;
      const rotY = rand(i * 5 + 4) * Math.PI * 2;

      dummy.position.set(x, y + sy * 0.25, z);
      dummy.rotation.set(rotY * 0.18, rotY, rotY * 0.14);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      transforms.push(dummy.matrix.clone());

      this.collisionWorld.addCircle(x, z, Math.max(sx, sz) * 0.8);
    }

    if (transforms.length > 0) {
      const boulders = new THREE.InstancedMesh(boulderGeo, boulderMat, transforms.length);
      boulders.name = 'InstancedShorelineBoulders';
      boulders.castShadow = true;
      boulders.receiveShadow = true;
      for (let i = 0; i < transforms.length; i += 1) {
        boulders.setMatrixAt(i, transforms[i]);
      }
      boulders.instanceMatrix.needsUpdate = true;
      this.instancedMeshes.push(boulders);
      parent.add(boulders);
    }
  }

  private buildTropicalTrees(parent: THREE.Group): void {
    const palmTrunkGeo = this.trackGeometry(new THREE.CylinderGeometry(0.14, 0.28, 4.6, 7));
    palmTrunkGeo.translate(0, 2.3, 0);

    const canopyTrunkGeo = this.trackGeometry(new THREE.CylinderGeometry(0.2, 0.34, 3.2, 7));
    canopyTrunkGeo.translate(0, 1.6, 0);

    const frondClusterGeo = new THREE.ConeGeometry(1.95, 1.35, 7);
    frondClusterGeo.scale(1.18, 0.68, 1.18);
    frondClusterGeo.translate(0, 4.45, 0);

    const palmTopGeo = new THREE.DodecahedronGeometry(1.15, 0);
    palmTopGeo.scale(1.15, 0.7, 1.15);
    palmTopGeo.translate(0, 5.05, 0);

    const palmCrownGeo = this.trackGeometry(mergeStaticGeometries([frondClusterGeo, palmTopGeo]));
    frondClusterGeo.dispose();
    palmTopGeo.dispose();

    const canopyMainGeo = new THREE.DodecahedronGeometry(1.15, 0);
    canopyMainGeo.scale(1.8, 1.35, 1.8);
    canopyMainGeo.translate(0, 3.8, 0);

    const canopySubGeo = new THREE.DodecahedronGeometry(1.15, 0);
    canopySubGeo.scale(1.25, 0.95, 1.25);
    canopySubGeo.translate(0.85, 3.35, 0.4);

    const canopyCrownGeo = this.trackGeometry(mergeStaticGeometries([canopyMainGeo, canopySubGeo]));
    canopyMainGeo.dispose();
    canopySubGeo.dispose();

    const trunkMat = this.createTreeWindMaterial({ color: 0x6f533b, roughness: 0.92 });
    const foliageMat = this.createTreeWindMaterial({ color: 0xffffff, roughness: 0.86 });

    const palmLeafPalette = [0x3d6332, 0x4b7037, 0x355a2e];
    const canopyLeafPalette = [0x385c2f, 0x486e37, 0x2f532a];

    const rand = (seed: number): number => {
      const v = Math.sin(seed * 173.3 + 57.1) * 29481.7123;
      return v - Math.floor(v);
    };

    const placedCoords: Array<[number, number]> = [];
    const palmMatrices: THREE.Matrix4[] = [];
    const palmColors: number[] = [];
    const canopyMatrices: THREE.Matrix4[] = [];
    const canopyColors: number[] = [];

    const dummy = new THREE.Object3D();
    let seed = 10;

    for (let attempt = 0; attempt < 950 && placedCoords.length < 280; attempt += 1) {
      let x: number;
      let z: number;

      // Bias extra density into eastern Rainforest Valley (first 240 attempts)
      if (attempt < 240) {
        x = 68 + rand(seed++) * 108;
        z = -114 + rand(seed++) * 212;
      } else {
        const angle = rand(seed++) * Math.PI * 2;
        const radius = 28 + Math.sqrt(rand(seed++)) * 172;
        x = Math.cos(angle) * radius;
        z = Math.sin(angle) * radius;
      }

      if (isNearRoadOrPier(x, z, 2.5) || isInsideTownBuildings(x, z, 1.8)) {
        continue;
      }
      if (Math.hypot(x - LIGHTHOUSE_POS.x, z - LIGHTHOUSE_POS.z) < 10.0) {
        continue;
      }
      if (Math.hypot(x - RADIO_TOWER_POS.x, z - RADIO_TOWER_POS.z) < 15.5) {
        continue;
      }
      if (Math.hypot(x - SHIPWRECK_POS.x, z - SHIPWRECK_POS.z) < 15.0) {
        continue;
      }
      if (
        x >= BRIDGE_BOUNDS.minX - 4 &&
        x <= BRIDGE_BOUNDS.maxX + 4 &&
        Math.abs(z - BRIDGE_BOUNDS.centerZ) < 6.0
      ) {
        continue;
      }
      if (isInStreamChannel(x, z, 5.2) || getDirtPathFactor(x, z) > 0.1) {
        continue;
      }

      const groundY = getTerrainHeight(x, z);
      if (groundY < 0.8) {
        continue;
      }

      const minSpacing = x > 68 ? 6.4 : 7.5;
      let tooClose = false;
      for (let j = 0; j < placedCoords.length; j += 1) {
        const [ox, oz] = placedCoords[j];
        if (Math.hypot(x - ox, z - oz) < minSpacing) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) {
        continue;
      }

      placedCoords.push([x, z]);
      const idx = placedCoords.length;
      const scale = 0.88 + rand(seed++) * 0.52;
      const baseRotX = (rand(seed++) - 0.5) * 0.14;
      const baseRotY = rand(seed++) * Math.PI * 2;
      const baseRotZ = (rand(seed++) - 0.5) * 0.14;

      dummy.position.set(x, groundY - 0.16, z);
      dummy.rotation.set(baseRotX, baseRotY, baseRotZ);
      dummy.scale.setScalar(scale);
      dummy.updateMatrix();

      // Rainforest favors lush canopy trees; coasts favor palms
      const isPalm = x > 68 ? idx % 3 === 0 : idx % 3 !== 0;
      if (isPalm) {
        palmMatrices.push(dummy.matrix.clone());
        palmColors.push(palmLeafPalette[idx % palmLeafPalette.length]);
      } else {
        canopyMatrices.push(dummy.matrix.clone());
        canopyColors.push(canopyLeafPalette[idx % canopyLeafPalette.length]);
      }

      this.collisionWorld.addCircle(x, z, 0.38 * scale);
    }

    const createBatch = (
      name: string,
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      matrices: THREE.Matrix4[],
      colorsHex?: number[],
    ): void => {
      if (matrices.length === 0) return;
      const inst = new THREE.InstancedMesh(geo, mat, matrices.length);
      inst.name = name;
      inst.castShadow = true;
      inst.receiveShadow = true;
      const color = new THREE.Color();
      for (let i = 0; i < matrices.length; i += 1) {
        inst.setMatrixAt(i, matrices[i]);
        if (colorsHex) {
          color.setHex(colorsHex[i]);
          inst.setColorAt(i, color);
        }
      }
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) {
        inst.instanceColor.needsUpdate = true;
      }
      this.instancedMeshes.push(inst);
      parent.add(inst);
    };

    createBatch('InstancedPalmTrunks', palmTrunkGeo, trunkMat, palmMatrices);
    createBatch('InstancedPalmCrowns', palmCrownGeo, foliageMat, palmMatrices, palmColors);
    createBatch('InstancedCanopyTrunks', canopyTrunkGeo, trunkMat, canopyMatrices);
    createBatch(
      'InstancedCanopyCrowns',
      canopyCrownGeo,
      foliageMat,
      canopyMatrices,
      canopyColors,
    );
  }

  private buildSeabirds(parent: THREE.Group): void {
    const wingGeo = this.trackGeometry(new THREE.BoxGeometry(0.65, 0.04, 0.2));
    wingGeo.translate(0.325, 0, 0);

    const birdMat = this.trackMaterial(
      new THREE.MeshBasicMaterial({
        color: 0x261d28,
      }),
    );

    const specs: Array<[number, number, number, number]> = [
      [74, 30, 0.075, 0.0],
      [118, 34, 0.06, 1.4],
      [148, 38, 0.052, 2.7],
      [96, 32, 0.068, 4.1],
      [172, 42, 0.046, 5.2],
      [132, 35, 0.056, 3.5],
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

function createTerrainWithTracker(
  textures: ProceduralTextureLibrary,
  geometries: THREE.BufferGeometry[],
  materials: THREE.Material[],
): { mesh: THREE.Mesh } {
  const build = createIslandTerrainMesh(textures);
  geometries.push(build.geometry);
  materials.push(build.material);
  return { mesh: build.mesh };
}
