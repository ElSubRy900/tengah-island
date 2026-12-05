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
  LIGHTHOUSE_POS,
  createIslandTerrainMesh,
  getDirtPathFactor,
  getTerrainHeight,
} from './Terrain';
import { TownProps } from './TownProps';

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

interface TreeSwayRig {
  group: THREE.Group;
  baseRotX: number;
  baseRotZ: number;
  phase: number;
  speed: number;
  amp: number;
}

export class IslandWorld {
  public readonly collisionWorld = new CollisionWorld();

  private rootGroup: THREE.Group | null = null;
  private textures: ProceduralTextureLibrary | null = null;
  private atmosphere: AtmosphereSystem | null = null;
  private ocean: OceanSurface | null = null;
  private townProps: TownProps | null = null;
  private foliage: FoliageSystem | null = null;
  private particles: AmbientParticles | null = null;

  private beaconPivot: THREE.Group | null = null;
  private beaconLight: THREE.PointLight | null = null;
  private beaconCoreMaterial: THREE.MeshStandardMaterial | null = null;
  private beaconBeamMaterial: THREE.MeshBasicMaterial | null = null;

  private readonly seabirds: SeabirdRig[] = [];
  private readonly swayingTrees: TreeSwayRig[] = [];
  private readonly geometriesToDispose: THREE.BufferGeometry[] = [];
  private readonly materialsToDispose: THREE.Material[] = [];

  public init(scene: THREE.Scene): void {
    this.collisionWorld.clear();

    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'TengahWalkableWorld';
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
    if (this.atmosphere) {
      this.atmosphere.update(deltaSeconds, elapsedSeconds, focusPos);
      const atm = this.atmosphere.state;

      this.ocean?.applyAtmosphere(atm);
      this.townProps?.updateNightLighting(atm.lampFactor, atm.windowFactor, elapsedSeconds);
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
        const beamOpacity = THREE.MathUtils.lerp(0.02, 0.25, lhFactor) * beaconPulse;
        this.beaconBeamMaterial.opacity = beamOpacity;
      }
    }

    this.ocean?.update(elapsedSeconds);
    this.foliage?.update(elapsedSeconds);

    if (this.beaconPivot) {
      this.beaconPivot.rotation.y += deltaSeconds * 0.85;
    }

    for (let i = 0; i < this.swayingTrees.length; i += 1) {
      const t = this.swayingTrees[i];
      const sway = Math.sin(elapsedSeconds * t.speed + t.phase) * t.amp;
      t.group.rotation.x = t.baseRotX + sway;
      t.group.rotation.z =
        t.baseRotZ + Math.cos(elapsedSeconds * (t.speed * 0.82) + t.phase) * t.amp * 0.7;
    }

    for (let i = 0; i < this.seabirds.length; i += 1) {
      const bird = this.seabirds[i];
      const angle = elapsedSeconds * bird.orbitSpeed + bird.phaseOffset;
      bird.orbitPivot.rotation.y = angle;
      bird.bodyGroup.position.set(
        bird.baseRadius,
        bird.baseHeight + Math.sin(elapsedSeconds * 1.1 + bird.phaseOffset) * 0.65,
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

    this.foliage?.dispose();
    this.foliage = null;

    this.particles?.dispose();
    this.particles = null;

    for (let i = 0; i < this.geometriesToDispose.length; i += 1) {
      this.geometriesToDispose[i].dispose();
    }
    for (let i = 0; i < this.materialsToDispose.length; i += 1) {
      this.materialsToDispose[i].dispose();
    }

    this.textures?.dispose();
    this.textures = null;

    this.geometriesToDispose.length = 0;
    this.materialsToDispose.length = 0;
    this.swayingTrees.length = 0;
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

    // Stone apron & foundation
    const apronGeo = this.trackGeometry(new THREE.CylinderGeometry(3.2, 3.6, 0.45, 10));
    const apron = new THREE.Mesh(apronGeo, stoneMat);
    apron.position.y = 0.22;
    apron.receiveShadow = true;
    lighthouse.add(apron);

    const foundationGeo = this.trackGeometry(new THREE.CylinderGeometry(2.15, 2.55, 1.5, 8));
    const foundation = new THREE.Mesh(foundationGeo, stoneMat);
    foundation.position.y = 0.95;
    foundation.castShadow = true;
    foundation.receiveShadow = true;
    lighthouse.add(foundation);

    // Tapered octagonal tower bands (base band features weathered moss near foundation)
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

    // Observation gallery & railing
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

    // Lantern room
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

    // Oxidized teal cap & finial spire
    const roofGeo = this.trackGeometry(new THREE.ConeGeometry(1.38, 1.4, 8));
    const roof = new THREE.Mesh(roofGeo, oxidizedTealMat);
    roof.position.y = 12.82;
    roof.castShadow = true;
    lighthouse.add(roof);

    const spireGeo = this.trackGeometry(new THREE.CylinderGeometry(0.03, 0.07, 0.85, 6));
    const spire = new THREE.Mesh(spireGeo, darkIronMat);
    spire.position.y = 13.9;
    lighthouse.add(spire);

    this.beaconLight = new THREE.PointLight(0xffbe64, 9.0, 32, 1.7);
    this.beaconLight.position.set(0, lanternY, 0);
    lighthouse.add(this.beaconLight);

    // Rotating volumetric twin light beams
    this.beaconPivot = new THREE.Group();
    this.beaconPivot.position.set(0, lanternY, 0);

    const beamGeo = this.trackGeometry(new THREE.ConeGeometry(3.2, 27.0, 16, 1, true));
    beamGeo.translate(0, -13.5, 0);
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

    let placed = 0;
    for (let i = 0; i < 65 && placed < 32; i += 1) {
      const angle = (i / 65) * Math.PI * 2 + rand(i * 3 + 1) * 0.25;
      const dist = 46 + rand(i * 3 + 2) * 38;
      const x = Math.cos(angle) * dist;
      const z = Math.sin(angle) * dist;

      // Keep pier, street corridor, lighthouse terrace, and dirt path clear
      if (Math.abs(x) < 16 && z > -28 && z < 66) {
        continue;
      }
      if (Math.hypot(x - LIGHTHOUSE_POS.x, z - LIGHTHOUSE_POS.z) < 9.5) {
        continue;
      }
      if (getDirtPathFactor(x, z) > 0.08) {
        continue;
      }

      const y = getTerrainHeight(x, z);
      if (y < -0.5 || y > 7.5) {
        continue;
      }

      const sx = 1.0 + rand(i * 5 + 1) * 1.5;
      const sy = 0.7 + rand(i * 5 + 2) * 0.9;
      const sz = 1.0 + rand(i * 5 + 3) * 1.4;
      const rotY = rand(i * 5 + 4) * Math.PI * 2;

      const rock = new THREE.Mesh(boulderGeo, boulderMat);
      rock.position.set(x, y + sy * 0.25, z);
      rock.scale.set(sx, sy, sz);
      rock.rotation.set(rotY * 0.18, rotY, rotY * 0.14);
      rock.castShadow = true;
      rock.receiveShadow = true;
      parent.add(rock);

      this.collisionWorld.addCircle(x, z, Math.max(sx, sz) * 0.82);
      this.collisionWorld.addCameraCylinder(
        x,
        z,
        Math.max(sx, sz) * 0.85,
        y - 0.3,
        y + sy * 1.15,
      );
      placed += 1;
    }
  }

  private buildTropicalTrees(parent: THREE.Group): void {
    const palmTrunkGeo = this.trackGeometry(new THREE.CylinderGeometry(0.14, 0.28, 4.6, 7));
    palmTrunkGeo.translate(0, 2.3, 0);

    const canopyTrunkGeo = this.trackGeometry(new THREE.CylinderGeometry(0.2, 0.34, 3.2, 7));
    canopyTrunkGeo.translate(0, 1.6, 0);

    const frondClusterGeo = this.trackGeometry(new THREE.ConeGeometry(1.95, 1.35, 7));
    const upperCrownGeo = this.trackGeometry(new THREE.DodecahedronGeometry(1.15, 0));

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

    const rand = (seed: number): number => {
      const v = Math.sin(seed * 173.3 + 57.1) * 29481.7123;
      return v - Math.floor(v);
    };

    const placedCoords: Array<[number, number]> = [];
    let seed = 10;

    for (let attempt = 0; attempt < 180 && placedCoords.length < 52; attempt += 1) {
      const angle = rand(seed++) * Math.PI * 2;
      const radius = 17 + rand(seed++) * 58;
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius;

      // Clear town street, sidewalks, shophouses & pier
      if (Math.abs(x) < 15.2 && z > -27 && z < 66) {
        continue;
      }
      // Clear lighthouse apron & dirt path
      if (Math.hypot(x - LIGHTHOUSE_POS.x, z - LIGHTHOUSE_POS.z) < 7.5) {
        continue;
      }
      if (getDirtPathFactor(x, z) > 0.1) {
        continue;
      }

      const groundY = getTerrainHeight(x, z);
      if (groundY < 0.72) {
        continue;
      }

      // Minimum spacing between trees
      let tooClose = false;
      for (let j = 0; j < placedCoords.length; j += 1) {
        const [ox, oz] = placedCoords[j];
        if (Math.hypot(x - ox, z - oz) < 6.2) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) {
        continue;
      }

      placedCoords.push([x, z]);

      const idx = placedCoords.length;
      const scale = 0.88 + rand(seed++) * 0.48;
      const isPalm = idx % 3 !== 0;
      const baseRotX = (rand(seed++) - 0.5) * 0.16;
      const baseRotZ = (rand(seed++) - 0.5) * 0.16;

      const treeGroup = new THREE.Group();
      treeGroup.position.set(x, groundY - 0.14, z);
      treeGroup.rotation.set(baseRotX, rand(seed++) * Math.PI * 2, baseRotZ);
      treeGroup.scale.setScalar(scale);

      const leafMat = idx % 2 === 0 ? foliageMatA : foliageMatB;
      const treeMeshes: THREE.Mesh[] = [];

      if (isPalm) {
        const trunk = new THREE.Mesh(palmTrunkGeo, trunkMat);
        trunk.castShadow = true;
        trunk.receiveShadow = true;
        treeGroup.add(trunk);

        const lowerCrown = new THREE.Mesh(frondClusterGeo, leafMat);
        lowerCrown.position.y = 4.45;
        lowerCrown.scale.set(1.18, 0.68, 1.18);
        lowerCrown.castShadow = true;
        lowerCrown.receiveShadow = true;
        treeGroup.add(lowerCrown);

        const topCrown = new THREE.Mesh(upperCrownGeo, leafMat);
        topCrown.position.y = 5.05;
        topCrown.scale.set(1.15, 0.7, 1.15);
        topCrown.castShadow = true;
        topCrown.receiveShadow = true;
        treeGroup.add(topCrown);

        treeMeshes.push(trunk, lowerCrown, topCrown);
      } else {
        const trunk = new THREE.Mesh(canopyTrunkGeo, trunkMat);
        trunk.castShadow = true;
        trunk.receiveShadow = true;
        treeGroup.add(trunk);

        const crownA = new THREE.Mesh(upperCrownGeo, leafMat);
        crownA.position.set(0, 3.8, 0);
        crownA.scale.set(1.8, 1.35, 1.8);
        crownA.castShadow = true;
        crownA.receiveShadow = true;
        treeGroup.add(crownA);

        const crownB = new THREE.Mesh(upperCrownGeo, leafMat);
        crownB.position.set(0.85, 3.35, 0.4);
        crownB.scale.set(1.25, 0.95, 1.25);
        crownB.castShadow = true;
        crownB.receiveShadow = true;
        treeGroup.add(crownB);

        treeMeshes.push(trunk, crownA, crownB);
      }

      parent.add(treeGroup);
      this.collisionWorld.addCircle(x, z, 0.36 * scale);
      this.collisionWorld.addFadeableCylinder(
        treeMeshes,
        x,
        z,
        0.52 * scale,
        groundY - 0.15,
        groundY + (isPalm ? 6.0 : 5.4) * scale,
        groundY + (isPalm ? 3.5 : 2.6) * scale,
        (isPalm ? 2.0 : 2.15) * scale,
      );

      this.swayingTrees.push({
        group: treeGroup,
        baseRotX,
        baseRotZ,
        phase: idx * 0.73,
        speed: 1.05 + (idx % 4) * 0.18,
        amp: 0.022 + (idx % 3) * 0.008,
      });
    }
  }

  private buildSeabirds(parent: THREE.Group): void {
    const wingGeo = this.trackGeometry(new THREE.BoxGeometry(0.55, 0.04, 0.18));
    wingGeo.translate(0.275, 0, 0);

    const birdMat = this.trackMaterial(
      new THREE.MeshBasicMaterial({
        color: 0x261d28,
      }),
    );

    const specs: Array<[number, number, number, number]> = [
      [34, 24, 0.11, 0.0],
      [48, 28, 0.09, 1.8],
      [26, 22, 0.13, 3.2],
      [58, 31, 0.08, 4.7],
      [41, 25, 0.10, 5.5],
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
