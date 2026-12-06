import * as THREE from 'three';
import type { SeatAnchor } from '../gameplay/SeatSystem';
import { AmbientParticles } from './AmbientParticles';
import {
  type AtmosphereState,
  AtmosphereSystem,
  type TimePreset,
} from './AtmosphereSystem';
import { CoastalBirds } from './CoastalBirds';
import { CollisionWorld } from './CollisionWorld';
import { EnvironmentHdri } from './EnvironmentHdri';
import { FoliageSystem } from './FoliageSystem';
import { loadNatureGlb, type NatureModelTemplate } from './NatureAssetLoader';
import { OceanSurface } from './Ocean';
import { ProceduralTextureLibrary } from './ProceduralTextures';
import { type FerryMapPose, RescueFerry } from './RescueFerry';
import { SignalBunker } from './SignalBunker';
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
import { TropicalFlora } from './TropicalFlora';
import {
  type FloraWindUniforms,
  type WeatherMode,
  type WeatherState,
  WeatherSystem,
} from './WeatherSystem';
import { WestGuesthouseSafehouse } from './WestGuesthouseSafehouse';
import { WildlifeSystem } from './WildlifeSystem';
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
  private safehouse: WestGuesthouseSafehouse | null = null;
  private signalBunker: SignalBunker | null = null;
  private landmarks: ZoneLandmarks | null = null;
  private foliage: FoliageSystem | null = null;
  private tropicalFlora: TropicalFlora | null = null;
  private particles: AmbientParticles | null = null;
  private weather: WeatherSystem | null = null;
  private wildlife: WildlifeSystem | null = null;
  private rescueFerry: RescueFerry | null = null;
  private environmentHdri: EnvironmentHdri | null = null;
  private coastalBirds: CoastalBirds | null = null;
  private fallbackSeabirdsGroup: THREE.Group | null = null;

  private beaconPivot: THREE.Group | null = null;
  private beaconLight: THREE.PointLight | null = null;
  private beaconCoreMaterial: THREE.MeshStandardMaterial | null = null;
  private beaconBeamMaterial: THREE.MeshBasicMaterial | null = null;
  private beaconCoreBeamMat: THREE.MeshBasicMaterial | null = null;
  private readonly beaconCoreBeams: THREE.Mesh[] = [];
  private beaconCoronaSprite: THREE.Sprite | null = null;
  private beaconCoronaMat: THREE.SpriteMaterial | null = null;
  private readonly beaconBaseCoreColor = new THREE.Color(0xffb84d);
  private readonly beaconUpgradedCoreColor = new THREE.Color(0xfff3c8);
  private readonly beaconBaseBeamColor = new THREE.Color(0xffd584);
  private readonly beaconUpgradedBeamColor = new THREE.Color(0xfff4cf);
  private lighthouseCalibratedTarget = 0;
  private lighthouseCalibratedLevel = 0;

  private readonly floraWindUniforms: FloraWindUniforms = {
    uTime: { value: 0 },
    uWindStrength: { value: 0.35 },
  };
  private windPhase = 0;

  private readonly seabirds: SeabirdRig[] = [];
  private readonly worldSeats: SeatAnchor[] = [];
  private readonly instancedMeshes: THREE.InstancedMesh[] = [];
  private readonly geometriesToDispose: THREE.BufferGeometry[] = [];
  private readonly materialsToDispose: THREE.Material[] = [];
  private readonly loadedNatureTemplates: NatureModelTemplate[] = [];
  private disposed = false;

  public init(scene: THREE.Scene, renderer?: THREE.WebGLRenderer): void {
    this.disposed = false;
    this.collisionWorld.clear();
    this.lighthouseCalibratedTarget = 0;
    this.lighthouseCalibratedLevel = 0;
    this.windPhase = 0;
    this.floraWindUniforms.uTime.value = 0;
    this.floraWindUniforms.uWindStrength.value = 0.35;

    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'TengahOpenWorld';
    scene.add(this.rootGroup);

    this.textures = new ProceduralTextureLibrary(4);

    this.atmosphere = new AtmosphereSystem();
    this.atmosphere.init(scene, this.rootGroup);

    const atmState = this.atmosphere.state;

    this.environmentHdri = new EnvironmentHdri();
    this.environmentHdri.setIntensity(atmState.envIntensity);
    if (renderer) {
      this.environmentHdri.load(scene, renderer);
    }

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
    this.rootGroup.add(terrainBuild.group);

    this.townProps = new TownProps(this.collisionWorld, this.textures);
    this.townProps.updateNightLighting(atmState.lampFactor, atmState.windowFactor, 0, 0, 0);
    this.rootGroup.add(this.townProps.group);

    this.safehouse = new WestGuesthouseSafehouse(this.collisionWorld, this.textures);
    this.rootGroup.add(this.safehouse.group);

    this.signalBunker = new SignalBunker(this.collisionWorld, this.textures);
    this.rootGroup.add(this.signalBunker.group);

    this.worldSeats.length = 0;
    for (let i = 0; i < this.townProps.seatAnchors.length; i += 1) {
      this.worldSeats.push(this.townProps.seatAnchors[i]);
    }
    for (let i = 0; i < this.safehouse.seatAnchors.length; i += 1) {
      this.worldSeats.push(this.safehouse.seatAnchors[i]);
    }
    for (let i = 0; i < this.signalBunker.seatAnchors.length; i += 1) {
      this.worldSeats.push(this.signalBunker.seatAnchors[i]);
    }

    this.landmarks = new ZoneLandmarks(this.collisionWorld, this.textures);
    this.landmarks.update(0, atmState);
    this.rootGroup.add(this.landmarks.group);

    this.foliage = new FoliageSystem(this.floraWindUniforms);
    this.rootGroup.add(this.foliage.group);

    this.tropicalFlora = new TropicalFlora(
      this.collisionWorld,
      this.textures,
      this.floraWindUniforms,
    );
    this.rootGroup.add(this.tropicalFlora.group);

    this.particles = new AmbientParticles();
    this.rootGroup.add(this.particles.mesh);

    this.weather = new WeatherSystem();
    this.landmarks.attachWeather(this.weather);
    this.weather.registerShelters(this.townProps.roofShelters);
    this.weather.registerShelters(this.safehouse.roofShelters);
    this.weather.registerShelters(this.signalBunker.roofShelters);
    this.weather.registerShelters(this.landmarks.roofShelters);
    this.weather.registerWetSurfaces(this.townProps.wetSurfaces);
    this.weather.registerWetSurfaces(this.safehouse.wetSurfaces);
    this.weather.registerWetSurfaces(this.signalBunker.wetSurfaces);
    this.weather.registerWetSurfaces(this.landmarks.wetSurfaces);
    this.weather.registerWetSurfaces([
      {
        material: terrainBuild.material,
        dryRoughness: 1.0,
        wetRoughness: 0.58,
        dryEnvMapIntensity: 0.25,
        wetEnvMapIntensity: 0.72,
        dryColorHex: 0xffffff,
        wetColorHex: 0xd8dcd8,
      },
    ]);
    this.rootGroup.add(this.weather.group);

    this.wildlife = new WildlifeSystem();
    this.rootGroup.add(this.wildlife.group);

    this.rescueFerry = new RescueFerry(this.textures);
    this.rootGroup.add(this.rescueFerry.group);

    this.buildLighthouse(this.rootGroup, this.textures);
    this.buildShorelineBoulders(this.rootGroup);

    this.fallbackSeabirdsGroup = new THREE.Group();
    this.fallbackSeabirdsGroup.name = 'FallbackProceduralSeabirds';
    this.rootGroup.add(this.fallbackSeabirdsGroup);
    this.buildSeabirds(this.fallbackSeabirdsGroup);

    this.coastalBirds = new CoastalBirds();
    this.rootGroup.add(this.coastalBirds.group);
    this.coastalBirds.load(() => {
      if (this.fallbackSeabirdsGroup) {
        this.fallbackSeabirdsGroup.visible = false;
      }
    });
  }

  public getTextures(): ProceduralTextureLibrary | null {
    return this.textures;
  }

  public getWorldSeats(): readonly SeatAnchor[] {
    return this.worldSeats;
  }

  public setSafehouseLightsOn(on: boolean, instant = false): void {
    this.safehouse?.setLightsOn(on, instant);
  }

  public setBunkerKeycardVisible(visible: boolean): void {
    this.safehouse?.setKeycardVisible(visible);
  }

  public setSignalBunkerUnlocked(unlocked: boolean, instant = false): void {
    this.signalBunker?.setUnlocked(unlocked, instant);
  }

  public setPowerRestored(restored: boolean, instant = false): void {
    this.townProps?.setPowerRestored(restored, instant);
  }

  public setLighthouseCalibrated(calibrated: boolean, instant = false): void {
    this.lighthouseCalibratedTarget = calibrated ? 1 : 0;
    if (instant) {
      this.lighthouseCalibratedLevel = this.lighthouseCalibratedTarget;
    }
  }

  public setWatchtowerTransmitting(active: boolean): void {
    this.landmarks?.setWatchtowerTransmitting(active);
  }

  public triggerRescueFerryArrival(): void {
    this.rescueFerry?.triggerArrival();
  }

  public setRescueFerryDockedInstant(): void {
    this.rescueFerry?.setDockedInstant();
  }

  public resetRescueFerry(): void {
    this.rescueFerry?.reset();
  }

  public isRescueFerryDocked(): boolean {
    return this.rescueFerry ? this.rescueFerry.isDocked() : false;
  }

  public copyRescueFerryMapPose(out: FerryMapPose): boolean {
    return this.rescueFerry ? this.rescueFerry.copyMapPose(out) : false;
  }

  public cycleTimePreset(): TimePreset {
    if (!this.atmosphere) {
      return 'sunset';
    }
    return this.atmosphere.cyclePreset();
  }

  public setTimePreset(
    preset: TimePreset,
    instant = false,
    timeOfDay?: number,
  ): void {
    if (!this.atmosphere) {
      return;
    }
    this.atmosphere.setPreset(preset, instant, timeOfDay);
    if (instant) {
      const wState = this.weather ? this.weather.state : undefined;
      if (wState) {
        this.atmosphere.update(0, 0, undefined, wState);
      }
      const atm = this.atmosphere.state;
      this.environmentHdri?.setIntensity(atm.envIntensity);
      this.ocean?.applyAtmosphere(atm);
      this.townProps?.updateNightLighting(
        atm.lampFactor,
        atm.windowFactor,
        0,
        wState ? wState.wetness : 0,
        0,
      );
      this.landmarks?.update(0, atm);
      this.weather?.syncRainTint(atm);
    }
  }

  public getTimePreset(): TimePreset {
    return this.atmosphere ? this.atmosphere.getPreset() : 'sunset';
  }

  public getAtmosphereState(): AtmosphereState | null {
    return this.atmosphere ? this.atmosphere.state : null;
  }

  public cycleWeatherMode(): WeatherMode {
    if (!this.weather) {
      return 'clear';
    }
    return this.weather.cycleMode();
  }

  public setWeatherMode(mode: WeatherMode, instant = false): void {
    if (!this.weather) {
      return;
    }
    this.weather.setMode(mode, instant);
    if (instant) {
      this.floraWindUniforms.uWindStrength.value = this.weather.state.windStrength;
    }
    if (instant && this.atmosphere) {
      const wState = this.weather.state;
      this.atmosphere.update(0, 0, undefined, wState);
      const atm = this.atmosphere.state;
      this.environmentHdri?.setIntensity(atm.envIntensity);
      this.ocean?.applyAtmosphere(atm);
      this.townProps?.updateNightLighting(
        atm.lampFactor,
        atm.windowFactor,
        0,
        wState.wetness,
        0,
      );
      this.landmarks?.update(0, atm);
      this.weather.syncRainTint(atm);
    }
  }

  public getWeatherMode(): WeatherMode {
    return this.weather ? this.weather.getMode() : 'clear';
  }

  public getWeatherState(): WeatherState | null {
    return this.weather ? this.weather.state : null;
  }

  public isPointSheltered(x: number, y: number, z: number): boolean {
    return this.weather ? this.weather.isPointSheltered(x, y, z) : false;
  }

  public consumeThunderEvent(): number | null {
    return this.weather ? this.weather.consumeThunderEvent() : null;
  }

  public setPixelRatio(pixelRatio: number): void {
    this.particles?.setPixelRatio(pixelRatio);
  }

  public update(
    deltaSeconds: number,
    elapsedSeconds: number,
    focusPos?: THREE.Vector3,
  ): void {
    const dt = Math.min(Math.max(deltaSeconds, 0), 0.1);
    this.lighthouseCalibratedLevel = THREE.MathUtils.damp(
      this.lighthouseCalibratedLevel,
      this.lighthouseCalibratedTarget,
      2.2,
      dt,
    );
    const cal = this.lighthouseCalibratedLevel;

    this.weather?.update(deltaSeconds, elapsedSeconds, focusPos);
    const weatherState = this.weather ? this.weather.state : null;
    const wetness = weatherState ? weatherState.wetness : 0;
    const rainIntensity = weatherState ? weatherState.rainIntensity : 0;
    const windStrength = weatherState ? weatherState.windStrength : 0.35;
    const windSpeed = 0.95 + windStrength * 0.95;
    this.windPhase += dt * windSpeed;
    this.floraWindUniforms.uTime.value = this.windPhase;
    this.floraWindUniforms.uWindStrength.value = windStrength;

    if (this.atmosphere) {
      this.atmosphere.update(
        deltaSeconds,
        elapsedSeconds,
        focusPos,
        weatherState ?? undefined,
      );
      const atm = this.atmosphere.state;

      this.environmentHdri?.setIntensity(atm.envIntensity);
      this.ocean?.applyAtmosphere(atm);
      this.townProps?.updateNightLighting(
        atm.lampFactor,
        atm.windowFactor,
        elapsedSeconds,
        wetness,
        deltaSeconds,
      );
      this.safehouse?.update(deltaSeconds, elapsedSeconds, atm.lampFactor);
      this.signalBunker?.update(deltaSeconds, elapsedSeconds);
      this.landmarks?.update(elapsedSeconds, atm);
      this.weather?.syncRainTint(atm);
      this.rescueFerry?.update(deltaSeconds, elapsedSeconds, atm);

      if (this.particles) {
        const showParticles = rainIntensity < 0.25;
        this.particles.mesh.visible = showParticles;
        if (showParticles) {
          this.particles.update(elapsedSeconds, focusPos, atm.nightFactor);
        }
      }

      const beaconPulse = 0.88 + 0.12 * Math.sin(elapsedSeconds * 2.4);
      const lhFactor = atm.lighthouseFactor;
      if (this.beaconLight) {
        this.beaconLight.intensity =
          THREE.MathUtils.lerp(2.2, 15.5, lhFactor) * beaconPulse * (1 + 0.55 * cal);
      }
      if (this.beaconCoreMaterial) {
        this.beaconCoreMaterial.emissive
          .copy(this.beaconBaseCoreColor)
          .lerp(this.beaconUpgradedCoreColor, cal);
        this.beaconCoreMaterial.emissiveIntensity =
          THREE.MathUtils.lerp(1.2, 4.4, lhFactor) * beaconPulse * (1 + 0.75 * cal);
      }
      if (this.beaconBeamMaterial) {
        this.beaconBeamMaterial.color
          .copy(this.beaconBaseBeamColor)
          .lerp(this.beaconUpgradedBeamColor, cal);
        const baseBeamOp = THREE.MathUtils.lerp(0.02, 0.25, lhFactor);
        const calBeamOp = THREE.MathUtils.lerp(0.14, 0.36, lhFactor);
        this.beaconBeamMaterial.opacity =
          THREE.MathUtils.lerp(baseBeamOp, calBeamOp, cal) * beaconPulse;
      }

      const showUpgradedOptical = cal > 0.01;
      if (this.beaconCoreBeamMat) {
        this.beaconCoreBeamMat.opacity =
          cal * THREE.MathUtils.lerp(0.18, 0.42, lhFactor) * beaconPulse;
      }
      for (let i = 0; i < this.beaconCoreBeams.length; i += 1) {
        this.beaconCoreBeams[i].visible = showUpgradedOptical;
      }
      if (this.beaconCoronaSprite && this.beaconCoronaMat) {
        this.beaconCoronaSprite.visible = showUpgradedOptical;
        if (showUpgradedOptical) {
          this.beaconCoronaMat.opacity =
            cal * THREE.MathUtils.lerp(0.45, 0.92, lhFactor) * beaconPulse;
          const cScale = (4.2 + cal * 2.4) * (0.94 + 0.06 * beaconPulse);
          this.beaconCoronaSprite.scale.set(cScale, cScale, 1);
        }
      }
    } else {
      this.safehouse?.update(deltaSeconds, elapsedSeconds, 0.2);
      this.signalBunker?.update(deltaSeconds, elapsedSeconds);
      this.landmarks?.update(elapsedSeconds, null);
      this.rescueFerry?.update(deltaSeconds, elapsedSeconds, null);
    }

    this.ocean?.update(elapsedSeconds);
    this.foliage?.update();
    this.tropicalFlora?.update(focusPos);
    this.townProps?.updateDetailCulling(focusPos);
    this.wildlife?.update(deltaSeconds, elapsedSeconds, focusPos, rainIntensity);
    this.coastalBirds?.update(deltaSeconds, elapsedSeconds);

    if (this.beaconPivot) {
      this.beaconPivot.rotation.y += deltaSeconds * (0.85 + 0.37 * cal);
      this.beaconPivot.scale.set(1 + 0.32 * cal, 1 + 0.32 * cal, 1 + 0.55 * cal);
    }

    if (!this.coastalBirds?.hasLoadedGlb()) {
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
  }

  public dispose(): void {
    this.disposed = true;
    this.environmentHdri?.dispose();
    this.environmentHdri = null;

    this.coastalBirds?.dispose();
    this.coastalBirds = null;

    if (this.fallbackSeabirdsGroup) {
      this.fallbackSeabirdsGroup.removeFromParent();
      this.fallbackSeabirdsGroup = null;
    }

    this.atmosphere?.dispose();
    this.atmosphere = null;

    this.weather?.dispose();
    this.weather = null;

    this.wildlife?.dispose();
    this.wildlife = null;

    this.rescueFerry?.dispose();
    this.rescueFerry = null;

    this.ocean?.dispose();
    this.ocean = null;

    this.townProps?.dispose();
    this.townProps = null;

    this.safehouse?.dispose();
    this.safehouse = null;

    this.signalBunker?.dispose();
    this.signalBunker = null;

    this.worldSeats.length = 0;

    this.landmarks?.dispose();
    this.landmarks = null;

    this.foliage?.dispose();
    this.foliage = null;

    this.tropicalFlora?.dispose();
    this.tropicalFlora = null;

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
    for (let i = 0; i < this.loadedNatureTemplates.length; i += 1) {
      this.loadedNatureTemplates[i].dispose();
    }

    this.textures?.dispose();
    this.textures = null;

    this.instancedMeshes.length = 0;
    this.geometriesToDispose.length = 0;
    this.materialsToDispose.length = 0;
    this.loadedNatureTemplates.length = 0;
    this.seabirds.length = 0;
    this.beaconCoreBeams.length = 0;
    this.collisionWorld.clear();

    if (this.rootGroup) {
      this.rootGroup.removeFromParent();
      this.rootGroup = null;
    }

    this.beaconPivot = null;
    this.beaconLight = null;
    this.beaconCoreMaterial = null;
    this.beaconBeamMaterial = null;
    this.beaconCoreBeamMat = null;
    this.beaconCoronaSprite = null;
    this.beaconCoronaMat = null;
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
        roughnessMap: textures.sidewalk.roughnessMap,
        roughness: 1.0,
        flatShading: true,
      }),
    );

    const whiteWashBaseMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xebe1d0,
        map: textures.plasterWeathered.map,
        roughnessMap: textures.plasterWeathered.roughnessMap,
        roughness: 1.0,
        flatShading: true,
      }),
    );

    const whiteWashUpperMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xebe1d0,
        map: textures.plasterStucco.map,
        roughnessMap: textures.plasterStucco.roughnessMap,
        roughness: 1.0,
        flatShading: true,
      }),
    );

    const maritimeRedMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xb14b36,
        map: textures.plasterStucco.map,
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
      mullion.castShadow = false;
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
    beamForward.renderOrder = 11;
    this.beaconPivot.add(beamForward);

    const beamBackward = new THREE.Mesh(beamGeo, this.beaconBeamMaterial);
    beamBackward.rotation.y = Math.PI;
    beamBackward.position.z = -0.55;
    beamBackward.rotation.x = -0.07;
    beamBackward.renderOrder = 11;
    this.beaconPivot.add(beamBackward);

    const beamCoreGeo = this.trackGeometry(new THREE.ConeGeometry(1.45, 32.0, 12, 1, true));
    beamCoreGeo.translate(0, -16.0, 0);
    beamCoreGeo.rotateX(Math.PI / 2);

    this.beaconCoreBeamMat = this.trackMaterial(
      new THREE.MeshBasicMaterial({
        color: 0x9cf7ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );

    const coreForward = new THREE.Mesh(beamCoreGeo, this.beaconCoreBeamMat);
    coreForward.position.z = 0.55;
    coreForward.rotation.x = 0.07;
    coreForward.renderOrder = 11;
    coreForward.visible = false;
    this.beaconPivot.add(coreForward);

    const coreBackward = new THREE.Mesh(beamCoreGeo, this.beaconCoreBeamMat);
    coreBackward.rotation.y = Math.PI;
    coreBackward.position.z = -0.55;
    coreBackward.rotation.x = -0.07;
    coreBackward.renderOrder = 11;
    coreBackward.visible = false;
    this.beaconPivot.add(coreBackward);

    this.beaconCoreBeams.push(coreForward, coreBackward);

    this.beaconCoronaMat = this.trackMaterial(
      new THREE.SpriteMaterial({
        map: textures.radialGlow,
        color: 0xd8fbff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.beaconCoronaSprite = new THREE.Sprite(this.beaconCoronaMat);
    this.beaconCoronaSprite.position.set(0, lanternY, 0);
    this.beaconCoronaSprite.scale.set(4.5, 4.5, 1);
    this.beaconCoronaSprite.renderOrder = 12;
    this.beaconCoronaSprite.frustumCulled = false;
    this.beaconCoronaSprite.visible = false;
    lighthouse.add(this.beaconCoronaSprite);

    lighthouse.add(this.beaconPivot);
    parent.add(lighthouse);

    this.collisionWorld.addCircle(lx, lz, 2.55);
    this.collisionWorld.addCameraCylinder(lx, lz, 2.45, baseHeight, baseHeight + 13.8);
  }

  private buildShorelineBoulders(parent: THREE.Group): void {
    const rand = (seed: number): number => {
      const v = Math.sin(seed * 91.7 + 143.3) * 43758.5453;
      return v - Math.floor(v);
    };

    const tintPalette = [0xffffff, 0xf2efe8, 0xf6f6f0, 0xeae7df];
    const buckets: Record<
      'NW' | 'NE' | 'SW' | 'SE',
      Array<{ matrix: THREE.Matrix4; colorHex: number }>
    > = {
      NW: [],
      NE: [],
      SW: [],
      SE: [],
    };
    const dummy = new THREE.Object3D();
    let totalPlaced = 0;

    for (let i = 0; i < 290 && totalPlaced < 140; i += 1) {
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

      const baseScale = 0.85 + rand(i * 5 + 1) * 1.15;
      const sx = baseScale * (0.9 + rand(i * 5 + 2) * 0.25);
      const sy = baseScale * (1.25 + rand(i * 5 + 3) * 0.6);
      const sz = baseScale * (0.9 + rand(i * 5 + 4) * 0.25);
      const rotY = rand(i * 5 + 5) * Math.PI * 2;
      const tiltX = (rand(i * 5 + 6) - 0.5) * 0.2;
      const tiltZ = (rand(i * 5 + 7) - 0.5) * 0.2;

      dummy.position.set(x, y - sy * 0.14, z);
      dummy.rotation.set(tiltX, rotY, tiltZ);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();

      const quad =
        z < 0
          ? x < 0
            ? 'NW'
            : 'NE'
          : x < 0
            ? 'SW'
            : 'SE';
      buckets[quad].push({
        matrix: dummy.matrix.clone(),
        colorHex: tintPalette[totalPlaced % tintPalette.length],
      });
      totalPlaced += 1;

      this.collisionWorld.addCircle(x, z, Math.max(sx, sz) * 0.88);
    }

    void this.loadShorelineBoulderGlb(parent, buckets);
  }

  private async loadShorelineBoulderGlb(
    parent: THREE.Group,
    buckets: Record<'NW' | 'NE' | 'SW' | 'SE', Array<{ matrix: THREE.Matrix4; colorHex: number }>>,
  ): Promise<void> {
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
      this.loadedNatureTemplates.push(template);

      const tintColor = new THREE.Color();
      const quadrantOrder: ReadonlyArray<'NW' | 'NE' | 'SW' | 'SE'> = ['NW', 'NE', 'SW', 'SE'];

      for (let p = 0; p < template.primitives.length; p += 1) {
        const prim = template.primitives[p];
        this.weather?.registerWetSurfaces([
          {
            material: prim.material,
            dryRoughness: 0.92,
            wetRoughness: 0.42,
            dryEnvMapIntensity: 0.28,
            wetEnvMapIntensity: 0.62,
            dryColorHex: 0xffffff,
            wetColorHex: 0xcfd4ce,
          },
        ]);

        for (let q = 0; q < quadrantOrder.length; q += 1) {
          const quadKey = quadrantOrder[q];
          const items = buckets[quadKey];
          if (items.length === 0) {
            continue;
          }
          const boulders = new THREE.InstancedMesh(prim.geometry, prim.material, items.length);
          boulders.name = `InstancedShorelineBoulders_${p}_${quadKey}`;
          boulders.castShadow = true;
          boulders.receiveShadow = true;
          boulders.frustumCulled = true;
          for (let i = 0; i < items.length; i += 1) {
            boulders.setMatrixAt(i, items[i].matrix);
            tintColor.setHex(items[i].colorHex);
            boulders.setColorAt(i, tintColor);
          }
          boulders.instanceMatrix.needsUpdate = true;
          if (boulders.instanceColor) {
            boulders.instanceColor.needsUpdate = true;
          }
          boulders.computeBoundingBox();
          boulders.computeBoundingSphere();
          this.instancedMeshes.push(boulders);
          parent.add(boulders);
        }
      }
    } catch (err) {
      console.warn('[IslandWorld] Failed to load models/nature/boulder.glb:', err);
    }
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
): { group: THREE.Group; material: THREE.MeshStandardMaterial } {
  const build = createIslandTerrainMesh(textures);
  for (let i = 0; i < build.geometries.length; i += 1) {
    geometries.push(build.geometries[i]);
  }
  materials.push(build.material);
  return { group: build.group, material: build.material };
}
