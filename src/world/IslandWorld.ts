import * as THREE from 'three';
import { CollisionWorld } from './CollisionWorld';
import { OceanSurface } from './Ocean';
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

const FOG_COLOR = 0xd07c58;
const FOG_DENSITY = 0.0046;
const SHADOW_HALF_EXTENT = 34;
const SHADOW_MAP_RES = 1024;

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

export class IslandWorld {
  public readonly collisionWorld = new CollisionWorld();

  private rootGroup: THREE.Group | null = null;
  private ocean: OceanSurface | null = null;
  private townProps: TownProps | null = null;

  private sunLight: THREE.DirectionalLight | null = null;
  private readonly sunDir = new THREE.Vector3(-0.62, 0.22, -0.755).normalize();

  private beaconPivot: THREE.Group | null = null;
  private beaconLight: THREE.PointLight | null = null;
  private beaconCoreMaterial: THREE.MeshStandardMaterial | null = null;

  private readonly seabirds: SeabirdRig[] = [];
  private readonly swayingTrees: TreeSwayRig[] = [];
  private readonly geometriesToDispose: THREE.BufferGeometry[] = [];
  private readonly materialsToDispose: THREE.Material[] = [];

  public init(scene: THREE.Scene): void {
    this.collisionWorld.clear();

    scene.background = new THREE.Color(0x1b1523);
    scene.fog = new THREE.FogExp2(FOG_COLOR, FOG_DENSITY);

    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'TengahWalkableWorld';
    scene.add(this.rootGroup);

    this.buildSky(this.rootGroup);
    this.buildLighting(this.rootGroup);

    this.ocean = new OceanSurface({
      sunDir: this.sunDir,
      fogColor: FOG_COLOR,
      fogDensity: FOG_DENSITY,
    });
    this.rootGroup.add(this.ocean.mesh);

    const terrainBuild = createTerrainWithTracker(
      this.geometriesToDispose,
      this.materialsToDispose,
    );
    this.rootGroup.add(terrainBuild.mesh);

    this.townProps = new TownProps(this.collisionWorld);
    this.rootGroup.add(this.townProps.group);

    this.buildLighthouse(this.rootGroup);
    this.buildShorelineBoulders(this.rootGroup);
    this.buildTropicalTrees(this.rootGroup);
    this.buildSeabirds(this.rootGroup);
  }

  public update(
    deltaSeconds: number,
    elapsedSeconds: number,
    focusPos?: THREE.Vector3,
  ): void {
    if (this.ocean) {
      this.ocean.update(elapsedSeconds);
    }

    if (focusPos) {
      this.updateShadowFocus(focusPos.x, focusPos.y, focusPos.z);
    }

    if (this.beaconPivot) {
      this.beaconPivot.rotation.y += deltaSeconds * 0.85;
    }

    const beaconPulse = 0.88 + 0.12 * Math.sin(elapsedSeconds * 2.4);
    if (this.beaconLight) {
      this.beaconLight.intensity = 9.0 * beaconPulse;
    }
    if (this.beaconCoreMaterial) {
      this.beaconCoreMaterial.emissiveIntensity = 2.8 * beaconPulse;
    }

    for (let i = 0; i < this.swayingTrees.length; i += 1) {
      const t = this.swayingTrees[i];
      const sway = Math.sin(elapsedSeconds * t.speed + t.phase) * t.amp;
      t.group.rotation.x = t.baseRotX + sway;
      t.group.rotation.z = t.baseRotZ + Math.cos(elapsedSeconds * (t.speed * 0.82) + t.phase) * t.amp * 0.7;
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
    this.ocean?.dispose();
    this.ocean = null;

    this.townProps?.dispose();
    this.townProps = null;

    for (let i = 0; i < this.geometriesToDispose.length; i += 1) {
      this.geometriesToDispose[i].dispose();
    }
    for (let i = 0; i < this.materialsToDispose.length; i += 1) {
      this.materialsToDispose[i].dispose();
    }

    this.geometriesToDispose.length = 0;
    this.materialsToDispose.length = 0;
    this.swayingTrees.length = 0;
    this.seabirds.length = 0;
    this.collisionWorld.clear();

    if (this.rootGroup) {
      this.rootGroup.removeFromParent();
      this.rootGroup = null;
    }

    this.sunLight = null;
    this.beaconPivot = null;
    this.beaconLight = null;
    this.beaconCoreMaterial = null;
  }

  private trackGeometry<T extends THREE.BufferGeometry>(geometry: T): T {
    this.geometriesToDispose.push(geometry);
    return geometry;
  }

  private trackMaterial<T extends THREE.Material>(material: T): T {
    this.materialsToDispose.push(material);
    return material;
  }

  private updateShadowFocus(x: number, y: number, z: number): void {
    if (!this.sunLight) {
      return;
    }
    // Snap shadow target to texel increments to prevent shadow swimming
    const texelStep = (SHADOW_HALF_EXTENT * 2) / SHADOW_MAP_RES;
    const snapX = Math.round(x / texelStep) * texelStep;
    const snapZ = Math.round(z / texelStep) * texelStep;
    this.sunLight.target.position.set(snapX, y, snapZ);
    this.sunLight.target.updateMatrixWorld();

    this.sunLight.position.set(
      snapX + this.sunDir.x * 95,
      y + this.sunDir.y * 95,
      snapZ + this.sunDir.z * 95,
    );
  }

  private buildSky(parent: THREE.Group): void {
    const geometry = this.trackGeometry(new THREE.SphereGeometry(420, 32, 20));
    const material = this.trackMaterial(
      new THREE.ShaderMaterial({
        vertexShader: SKY_VERTEX_SHADER,
        fragmentShader: SKY_FRAGMENT_SHADER,
        uniforms: {
          uSunDir: { value: this.sunDir.clone() },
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

  private buildLighting(parent: THREE.Group): void {
    const sunLight = new THREE.DirectionalLight(0xffb46a, 3.0);
    sunLight.position.copy(this.sunDir).multiplyScalar(95);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(SHADOW_MAP_RES, SHADOW_MAP_RES);
    sunLight.shadow.camera.left = -SHADOW_HALF_EXTENT;
    sunLight.shadow.camera.right = SHADOW_HALF_EXTENT;
    sunLight.shadow.camera.top = SHADOW_HALF_EXTENT;
    sunLight.shadow.camera.bottom = -SHADOW_HALF_EXTENT;
    sunLight.shadow.camera.near = 20;
    sunLight.shadow.camera.far = 190;
    sunLight.shadow.bias = -0.0004;
    sunLight.shadow.normalBias = 0.035;
    sunLight.shadow.radius = 2.5;
    parent.add(sunLight);
    parent.add(sunLight.target);
    this.sunLight = sunLight;

    const hemiLight = new THREE.HemisphereLight(0xffbe86, 0x1c3a4c, 1.18);
    parent.add(hemiLight);

    const fillLight = new THREE.DirectionalLight(0x6da7c4, 0.36);
    fillLight.position.set(45, 22, 55);
    parent.add(fillLight);
  }

  private buildLighthouse(parent: THREE.Group): void {
    const lx = LIGHTHOUSE_POS.x;
    const lz = LIGHTHOUSE_POS.z;
    const baseHeight = getTerrainHeight(lx, lz) - 0.15;

    const lighthouse = new THREE.Group();
    lighthouse.name = 'HeadlandLighthouse';
    lighthouse.position.set(lx, baseHeight, lz);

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

    // Tapered octagonal tower bands
    const band1Geo = this.trackGeometry(new THREE.CylinderGeometry(1.78, 2.02, 2.5, 8));
    const band1 = new THREE.Mesh(band1Geo, whiteWashMat);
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
    const band3 = new THREE.Mesh(band3Geo, whiteWashMat);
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

    const beamGeo = this.trackGeometry(new THREE.ConeGeometry(3.1, 26.0, 16, 1, true));
    beamGeo.translate(0, -13.0, 0);
    beamGeo.rotateX(Math.PI / 2);

    const beamMat = this.trackMaterial(
      new THREE.MeshBasicMaterial({
        color: 0xffd584,
        transparent: true,
        opacity: 0.13,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );

    const beamForward = new THREE.Mesh(beamGeo, beamMat);
    beamForward.position.z = 0.55;
    beamForward.rotation.x = 0.07;
    this.beaconPivot.add(beamForward);

    const beamBackward = new THREE.Mesh(beamGeo, beamMat);
    beamBackward.rotation.y = Math.PI;
    beamBackward.position.z = -0.55;
    beamBackward.rotation.x = -0.07;
    this.beaconPivot.add(beamBackward);

    lighthouse.add(this.beaconPivot);
    parent.add(lighthouse);

    this.collisionWorld.addCircle(lx, lz, 2.55);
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
      }

      parent.add(treeGroup);
      this.collisionWorld.addCircle(x, z, 0.36 * scale);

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
  geometries: THREE.BufferGeometry[],
  materials: THREE.Material[],
): { mesh: THREE.Mesh } {
  const build = createIslandTerrainMesh();
  geometries.push(build.geometry);
  materials.push(build.material);
  return { mesh: build.mesh };
}
