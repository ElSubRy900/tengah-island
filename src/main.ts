import './style.css';
import * as THREE from 'three';
import { MusicSystem } from './audio/MusicSystem';
import { SoundSystem } from './audio/SoundSystem';
import { Engine, type FxMode, type WorldScene } from './core/Engine';
import {
  type CampfireCookKind,
  CampfireSystem,
  type CampfireInteractCandidate,
  type CampfirePlacementCheck,
  type CraftPlacementKind,
  type MapResourceDot,
} from './gameplay/CampfireSystem';
import {
  type FishCatchResult,
  type FishingSpotCandidate,
  FishingSystem,
} from './gameplay/FishingSystem';
import {
  MissionSystem,
  type MissionInteractCandidate,
} from './gameplay/MissionSystem';
import {
  type GameSettingsData,
  MAX_PLACED_CAMPFIRES,
  MAX_PLACED_TORCHES,
  type SavedCampfireCoords,
  loadGameSettings,
  writeGameSettings,
} from './gameplay/SaveSystem';
import {
  SafehouseBunkerSystem,
  type StructureInteractTarget,
} from './gameplay/SafehouseBunkerSystem';
import { ScavengeSystem } from './gameplay/ScavengeSystem';
import { type SeatAnchor, SeatSystem } from './gameplay/SeatSystem';
import {
  SurvivalState,
  type SurvivalUpdateOptions,
} from './gameplay/SurvivalState';
import {
  CLASSIFIED_BUNKER_DOSSIER,
  CLINIC_MEDICAL_LOG,
  CONSUMABLE_META,
  CRAFTING_MATERIAL_META,
  LORE_NOTES,
  type PickupPlacement,
  TOTAL_SUPPLY_PICKUPS,
} from './gameplay/SurvivalTypes';
import { InputManager } from './input/InputManager';
import type { InputState } from './input/InputState';
import { PlayerController } from './player/PlayerController';
import type { CharacterModelMode } from './player/SurvivorMesh';
import {
  type BoatFollowOptions,
  type CameraViewMode,
  type FirstPersonContext,
  ThirdPersonCamera,
} from './player/ThirdPersonCamera';
import { CampfireModal } from './ui/CampfireModal';
import { CompassOverlay } from './ui/CompassOverlay';
import { HudOverlay } from './ui/HudOverlay';
import { RescueModal } from './ui/RescueModal';
import {
  type CraftPlacementStatus,
  SurvivalModalOverlay,
} from './ui/SurvivalModalOverlay';
import { type SettingsSnapshot, TitleScreen } from './ui/TitleScreen';
import { TouchControlsOverlay } from './ui/TouchControlsOverlay';
import { type WorldMapData, WorldMapModal } from './ui/WorldMapModal';
import {
  type BoatMapPose,
  type BoatUpdateResult,
  CoastalBoat,
} from './vehicles/CoastalBoat';
import {
  IslandRover,
  type RoverMapPose,
  type RoverUpdateResult,
} from './vehicles/IslandRover';
import type { TimePreset } from './world/AtmosphereSystem';
import { IslandWorld } from './world/IslandWorld';
import { getOceanWaveHeight } from './world/Ocean';
import type { FerryMapPose } from './world/RescueFerry';
import {
  ISLAND_POIS,
  PLAYER_SPAWN,
  getTerrainHeight,
  getZoneName,
} from './world/Terrain';
import type { WeatherMode } from './world/WeatherSystem';

type AppMode = 'title' | 'transition' | 'playing';

const TRANSITION_DURATION_SEC = 0.75;
const WAYPOINT_ARRIVAL_DIST_SQ = 25.0; // 5m radius
const SW_UPDATE_THROTTLE_MS = 15000;

let swRegistration: ServiceWorkerRegistration | null = null;
let lastSwUpdateCheckMs = 0;
let swReloading = false;

const checkServiceWorkerUpdate = (): void => {
  if (!swRegistration) {
    return;
  }
  const now = Date.now();
  if (now - lastSwUpdateCheckMs < SW_UPDATE_THROTTLE_MS) {
    return;
  }
  lastSwUpdateCheckMs = now;
  try {
    void swRegistration.update().catch(() => {});
  } catch {
    // Ignore update check failures while offline
  }
};

const canvasMount = document.getElementById('canvas-mount');
const hudRoot = document.getElementById('hud-root');

if (!canvasMount || !hudRoot) {
  throw new Error('Failed to mount Tengah Island: missing #canvas-mount or #hud-root element.');
}

const islandWorld = new IslandWorld();
const player = new PlayerController();
const survivalState = new SurvivalState();
const scavengeSystem = new ScavengeSystem();
const missionSystem = new MissionSystem();
const campfireSystem = new CampfireSystem();
const safehouseBunkerSystem = new SafehouseBunkerSystem();
const fishingSystem = new FishingSystem();
const soundSystem = new SoundSystem();
const musicSystem = new MusicSystem();

survivalState.loadFromStorage();
const gameSettings: GameSettingsData = loadGameSettings(survivalState.audioMuted);
survivalState.audioMuted = gameSettings.audioMuted;
soundSystem.setMuted(gameSettings.audioMuted);
soundSystem.setSfxVolume(gameSettings.sfxVolume);
musicSystem.setMuted(gameSettings.audioMuted);
musicSystem.setVolume(gameSettings.musicVolume);
soundSystem.setOnContextReady((ctx, masterGain) => {
  musicSystem.attachAudioContext(ctx, masterGain);
});

let activeCamera: THREE.PerspectiveCamera | null = null;
let thirdPersonCamera: ThirdPersonCamera | null = null;
let coastalBoat: CoastalBoat | null = null;
let islandRover: IslandRover | null = null;
let engine: Engine | null = null;
let inputManager: InputManager | null = null;
let hud: HudOverlay | null = null;

const touchControls = new TouchControlsOverlay(hudRoot);
const compass = new CompassOverlay(hudRoot);

let appMode: AppMode = 'title';
let photoModeActive = false;
let isPilotingBoat = false;
let isDrivingRover = false;
let aerialAngle = 0.52;
let transitionElapsed = 0;

let wasStarryNight = false;
let lastTorchVisualState = false;
let lastZoneCheckSeconds = -1;
let lastElapsedSeconds = 0;
let offshoreToastCooldown = 0;
let roverWaterToastCooldown = 0;
let nearestInteractable: PickupPlacement | null = null;
let nearestMissionInteract: MissionInteractCandidate | null = null;
let nearestCampfireInteract: CampfireInteractCandidate | null = null;
let nearestStructureInteract: StructureInteractTarget | null = null;
let nearestSeatAnchor: SeatAnchor | null = null;
let nearestFishingSpot: FishingSpotCandidate | null = null;
let activeCampfireSlotIndex = 0;
let placementPreviewKind: CraftPlacementKind | null = null;
let lastPlacementCheck: CampfirePlacementCheck | null = null;
let nearestBoatBoardReady = false;
let nearestRoverBoardReady = false;
let lastPromptIdSent: string | null = null;
let lastPromptTextSent: string | null = null;
let wasFerryDocked = false;

// Pre-allocated scratch vectors & structs (zero per-frame allocations)
const seatSystem = new SeatSystem();
const titleFocusPos = new THREE.Vector3(0, 4, 0);
const aerialLookTarget = new THREE.Vector3(0, 7.5, -4);
const aerialCamPos = new THREE.Vector3();
const transitionStartPos = new THREE.Vector3();
const transitionStartLook = new THREE.Vector3();
const transitionEndPos = new THREE.Vector3();
const transitionEndLook = new THREE.Vector3();
const transitionCurPos = new THREE.Vector3();
const transitionCurLook = new THREE.Vector3();
const boatSeatScratch = new THREE.Vector3();
const boatBowOriginScratch = new THREE.Vector3();
const boatBowForwardScratch = new THREE.Vector3();
const boatCockpitEyeScratch = new THREE.Vector3();
const disembarkScratch = new THREE.Vector3();
const roverSeatScratch = new THREE.Vector3();
const roverLampOriginScratch = new THREE.Vector3();
const roverLampForwardScratch = new THREE.Vector3();
const roverCockpitEyeScratch = new THREE.Vector3();
const roverExitScratch = new THREE.Vector3();
const fpContextScratch: FirstPersonContext = {
  isSwimming: false,
  waterSurfaceY: 0,
  isSeated: false,
  seatedEyeY: 1.18,
  isInVehicle: false,
  vehicleEyePos: null,
  vehicleYaw: 0,
  horizSpeed: 0,
  isSprinting: false,
  isGrounded: true,
  elapsedSeconds: 0,
};
const modalSeatAnchorScratch: SeatAnchor = {
  id: '',
  label: '',
  x: 0,
  y: 0,
  z: 0,
  yaw: 0,
};

const activeCampfiresScratch: SavedCampfireCoords[] = [];
const ungatheredMaterialsScratch: MapResourceDot[] = [];
const campfireCraftStatusScratch: CraftPlacementStatus = {
  canPlace: false,
  reason: '',
  placedCount: 0,
  maxPlaced: MAX_PLACED_CAMPFIRES,
};
const torchCraftStatusScratch: CraftPlacementStatus = {
  canPlace: false,
  reason: '',
  placedCount: 0,
  maxPlaced: MAX_PLACED_TORCHES,
};

const ferryMapPoseScratch: FerryMapPose = {
  x: 0,
  z: 0,
  yaw: 0,
  docked: false,
};

const boatFerryPoseScratch: FerryMapPose = {
  x: 0,
  z: 0,
  yaw: 0,
  docked: false,
};

const boatMapPoseScratch: BoatMapPose = {
  x: 0,
  z: 0,
  yaw: 0,
  piloted: false,
};

const boatUpdateScratch: BoatUpdateResult = {
  speed: 0,
  speedNorm: 0,
  boosting: false,
  hullBumpIntensity: 0,
  offshoreCurrent: false,
};

const roverMapPoseScratch: RoverMapPose = {
  x: 0,
  z: 0,
  yaw: 0,
  driven: false,
};

const roverUpdateScratch: RoverUpdateResult = {
  speed: 0,
  speedNorm: 0,
  boosting: false,
  bumpIntensity: 0,
  waterBlocked: false,
};

const boatFollowScratch: BoatFollowOptions = {
  active: false,
  boatYaw: 0,
  forwardSpeed: 0,
};

const interactPromptScratch = {
  id: '',
  text: '',
  isNote: false,
  isMission: false,
  isBoat: false,
  isRover: false,
  isCampfire: false,
  isFishing: false,
  isFishingBite: false,
};

const survivalUpdateScratch: SurvivalUpdateOptions = {
  isSprinting: false,
  isMoving: false,
  isSwimming: false,
  isSeated: false,
  torchOn: false,
  playerX: 0,
  playerZ: 0,
  playerYaw: 0,
  boatX: undefined,
  boatZ: undefined,
  boatYaw: undefined,
  roverX: undefined,
  roverZ: undefined,
  roverYaw: undefined,
  timePreset: 'sunset',
  timeOfDay: 0.5,
};

const worldMapDataScratch: WorldMapData = {
  playerX: PLAYER_SPAWN.x,
  playerZ: PLAYER_SPAWN.z,
  playerYaw: PLAYER_SPAWN.yaw,
  discoveredZones: survivalState.discoveredZones,
  readNoteIds: survivalState.readNoteIds,
  waypoint: survivalState.waypoint,
  questMarkers: missionSystem.getActiveMarkers(),
  objectiveText: missionSystem.getObjectiveText(false),
  ferryPos: null,
  boatPos: null,
  roverPos: null,
  campfires: activeCampfiresScratch,
  materials: ungatheredMaterialsScratch,
  showSignalBunker: false,
  signalBunkerUnlocked: false,
};

const populateWorldMapScratch = (): WorldMapData => {
  const ferryDocked = islandWorld.isRescueFerryDocked();
  campfireSystem.fillActiveCampfireCoords(activeCampfiresScratch);
  campfireSystem.fillUngatheredMaterialCoords(ungatheredMaterialsScratch);
  worldMapDataScratch.playerX = player.position.x;
  worldMapDataScratch.playerZ = player.position.z;
  worldMapDataScratch.playerYaw = player.getYaw();
  worldMapDataScratch.discoveredZones = survivalState.discoveredZones;
  worldMapDataScratch.readNoteIds = survivalState.readNoteIds;
  worldMapDataScratch.waypoint = survivalState.waypoint;
  worldMapDataScratch.questMarkers = missionSystem.getActiveMarkers();
  worldMapDataScratch.objectiveText = missionSystem.getObjectiveText(ferryDocked);
  worldMapDataScratch.ferryPos = islandWorld.copyRescueFerryMapPose(ferryMapPoseScratch)
    ? ferryMapPoseScratch
    : null;
  worldMapDataScratch.boatPos = coastalBoat
    ? coastalBoat.copyMapPose(boatMapPoseScratch, isPilotingBoat)
    : null;
  worldMapDataScratch.roverPos = islandRover
    ? islandRover.copyMapPose(roverMapPoseScratch, isDrivingRover)
    : null;
  worldMapDataScratch.campfires = activeCampfiresScratch;
  worldMapDataScratch.materials = ungatheredMaterialsScratch;
  worldMapDataScratch.showSignalBunker = survivalState.isSignalBunkerVisibleOnMap();
  worldMapDataScratch.signalBunkerUnlocked = survivalState.bunkerUnlocked;
  return worldMapDataScratch;
};

const settingsSnapshotScratch: SettingsSnapshot = {
  lookSensitivity: gameSettings.lookSensitivity,
  audioMuted: gameSettings.audioMuted,
  musicVolume: gameSettings.musicVolume,
  sfxVolume: gameSettings.sfxVolume,
  customMusicName: musicSystem.getCustomTrackName(),
  fxMode: gameSettings.fxMode,
  timePreset: survivalState.timePreset,
  weatherMode: survivalState.weatherMode,
  showFps: gameSettings.showFps,
  cameraMode: gameSettings.cameraMode,
  characterModel: gameSettings.characterModel,
};

const buildSettingsSnapshot = (): SettingsSnapshot => {
  settingsSnapshotScratch.lookSensitivity = gameSettings.lookSensitivity;
  settingsSnapshotScratch.audioMuted = gameSettings.audioMuted;
  settingsSnapshotScratch.musicVolume = gameSettings.musicVolume;
  settingsSnapshotScratch.sfxVolume = gameSettings.sfxVolume;
  settingsSnapshotScratch.customMusicName = musicSystem.getCustomTrackName();
  settingsSnapshotScratch.fxMode = gameSettings.fxMode;
  settingsSnapshotScratch.timePreset = islandWorld.getTimePreset();
  settingsSnapshotScratch.weatherMode = islandWorld.getWeatherMode();
  settingsSnapshotScratch.showFps = gameSettings.showFps;
  settingsSnapshotScratch.cameraMode = gameSettings.cameraMode;
  settingsSnapshotScratch.characterModel = gameSettings.characterModel;
  return settingsSnapshotScratch;
};

const syncTorchUi = (enabled: boolean): void => {
  if (enabled !== lastTorchVisualState) {
    lastTorchVisualState = enabled;
    touchControls.setTorchVisualState(enabled);
  }
};

const syncBagHud = (): void => {
  hud?.setBagCounts(
    survivalState.getTotalBagItemCount(),
    survivalState.getReadNoteCount(),
    LORE_NOTES.length,
  );
};

const syncWaypointUi = (): void => {
  const wp = survivalState.waypoint;
  compass.setWaypoint(wp);
  hud?.setHasWaypoint(wp !== null);
};

const syncHudSurvivalBars = (force = false): void => {
  hud?.updateSurvivalStats(
    survivalState.stamina,
    survivalState.hydration,
    survivalState.energy,
    survivalState.torchBattery,
    survivalState.isSprintExhausted,
    lastElapsedSeconds,
    force,
  );
};

const flushSaveNow = (): void => {
  survivalState.playerX = player.position.x;
  survivalState.playerZ = player.position.z;
  survivalState.playerYaw = player.getYaw();
  if (coastalBoat) {
    survivalState.boatX = coastalBoat.position.x;
    survivalState.boatZ = coastalBoat.position.z;
    survivalState.boatYaw = coastalBoat.yaw;
  }
  if (islandRover) {
    survivalState.roverX = islandRover.position.x;
    survivalState.roverZ = islandRover.position.z;
    survivalState.roverYaw = islandRover.yaw;
  }
  survivalState.torchOn = player.getPreferredTorchEnabled();
  survivalState.timePreset = islandWorld.getTimePreset();
  survivalState.weatherMode = islandWorld.getWeatherMode();
  const atm = islandWorld.getAtmosphereState();
  if (atm) {
    survivalState.timeOfDay = atm.timeOfDay;
  }
  survivalState.saveNow();
};

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const hadControllerAtBoot = Boolean(navigator.serviceWorker.controller);

  window.addEventListener('load', () => {
    try {
      void navigator.serviceWorker
        .register('/sw.js', { scope: '/', updateViaCache: 'none' })
        .then((reg) => {
          swRegistration = reg;
          lastSwUpdateCheckMs = Date.now();
          void reg.update().catch(() => {});
        })
        .catch(() => {});
    } catch {
      // Ignore service worker registration errors
    }
  });

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadControllerAtBoot || swReloading) {
      return;
    }
    swReloading = true;
    if (appMode !== 'title') {
      flushSaveNow();
    }
    window.location.reload();
  });
}

const persistSettings = (): void => {
  writeGameSettings(gameSettings);
};

let titleScreen!: TitleScreen;
let survivalModal!: SurvivalModalOverlay;
let worldMapModal!: WorldMapModal;
let rescueModal!: RescueModal;
let campfireModal!: CampfireModal;

const syncCampfireUi = (): void => {
  campfireSystem.fillActiveCampfireCoords(activeCampfiresScratch);
  compass.setCampfires(activeCampfiresScratch);
  worldMapModal.refreshIfOpen(populateWorldMapScratch());
};

const syncStructureMarkersUi = (): void => {
  compass.setSignalBunkerState(
    survivalState.isSignalBunkerVisibleOnMap(),
    survivalState.bunkerUnlocked,
  );
  worldMapModal.refreshIfOpen(populateWorldMapScratch());
};

const syncMissionUi = (): void => {
  const ferryDocked = islandWorld.isRescueFerryDocked();
  const objectiveText = missionSystem.getObjectiveText(ferryDocked);
  const isComplete = missionSystem.isPostGameFreeRoam();
  hud?.setObjective(objectiveText, isComplete);
  compass.setQuestMarkers(missionSystem.getActiveMarkers());
  worldMapModal.refreshIfOpen(populateWorldMapScratch());
};

const syncGameplayPaused = (): void => {
  const paused =
    appMode === 'title' ||
    titleScreen.isSettingsOpen ||
    survivalModal.isOpen ||
    worldMapModal.isOpen ||
    rescueModal.isOpen ||
    campfireModal.isOpen ||
    campfireModal.isSleeping;
  inputManager?.setGameplayPaused(paused);
};

const syncCameraModeUi = (): void => {
  const mode: CameraViewMode = thirdPersonCamera
    ? thirdPersonCamera.getViewMode()
    : gameSettings.cameraMode;
  const binocActive = thirdPersonCamera?.isBinocularsActive() ?? false;
  hud?.setCameraMode(mode);
  hud?.setBinocularsActive(binocActive);
  titleScreen.syncSettings(buildSettingsSnapshot());
};

const applyCameraViewMode = (
  mode: CameraViewMode,
  showToast = false,
  instant = false,
): void => {
  gameSettings.cameraMode = mode;
  persistSettings();
  if (thirdPersonCamera) {
    thirdPersonCamera.setViewMode(mode, instant);
    if (mode === 'first') {
      if (isDrivingRover && islandRover) {
        thirdPersonCamera.alignLookToEntityYaw(islandRover.yaw, 0.06);
      } else if (isPilotingBoat && coastalBoat) {
        thirdPersonCamera.alignLookToEntityYaw(coastalBoat.yaw, 0.06);
      } else if (player.isSeated) {
        thirdPersonCamera.alignLookToEntityYaw(player.getYaw(), 0.04);
      }
    } else {
      player.torch.setFirstPersonMeshVisible(false);
    }
  }
  if (mode === 'third') {
    player.setBodyVisible(true);
    islandRover?.setFirstPersonInterior(false);
  } else if (instant) {
    player.setBodyVisible(appMode === 'title');
    islandRover?.setFirstPersonInterior(isDrivingRover);
  }
  syncCameraModeUi();
  if (showToast) {
    survivalModal.showToast(
      mode === 'first' ? '👁️ 1st-Person View' : '🎥 3rd-Person View',
      { durationMs: 1400 },
    );
  }
};

const toggleCameraViewMode = (): void => {
  if (appMode === 'title' || photoModeActive || campfireModal.isSleeping) {
    return;
  }
  const next: CameraViewMode = gameSettings.cameraMode === 'first' ? 'third' : 'first';
  applyCameraViewMode(next, true, false);
};

const toggleBinoculars = (): void => {
  const anyModalOpen =
    survivalModal.isOpen ||
    worldMapModal.isOpen ||
    titleScreen.isSettingsOpen ||
    rescueModal.isOpen ||
    campfireModal.isOpen ||
    campfireModal.isSleeping;
  if (
    appMode !== 'playing' ||
    photoModeActive ||
    anyModalOpen ||
    fishingSystem.isActive ||
    !thirdPersonCamera ||
    !thirdPersonCamera.isFirstPerson()
  ) {
    return;
  }
  thirdPersonCamera.toggleBinoculars();
  syncCameraModeUi();
};

const computeFishingRelYaw = (): number => {
  const baseYaw = isPilotingBoat && coastalBoat ? coastalBoat.yaw : player.getYaw();
  let diff = fishingSystem.castYaw - baseYaw;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
};

const completeReelCatch = (caught: FishCatchResult | null): void => {
  player.setFishingState(false);
  nearestFishingSpot = null;
  lastPromptIdSent = null;
  lastPromptTextSent = null;
  touchControls.setInteractPrompt(null);
  if (caught) {
    survivalState.addRawFish(1);
    soundSystem.playFishingCatchFanfare();
    syncBagHud();
    survivalModal.showToast(
      `🐟 Caught ${caught.speciesName}! (+1 Raw Island Fish — Grill at any Campfire)`,
      { celebration: true, durationMs: 3200 },
    );
  }
};

const cancelActiveFishing = (playSound = false, showToast = false): void => {
  if (!fishingSystem.isActive) {
    return;
  }
  fishingSystem.cancel();
  player.setFishingState(false);
  if (playSound) {
    soundSystem.playFishingReelCancel();
  }
  if (showToast) {
    survivalModal.showToast('🎣 Line reeled in.', { durationMs: 1400 });
  }
  lastPromptIdSent = null;
  lastPromptTextSent = null;
};

const cancelActiveCooking = (showToast = false): void => {
  const wasCooking = campfireSystem.isCooking;
  campfireSystem.cancelCooking();
  player.setCookingState(false, 0);
  touchControls.setCookingBarState(false);
  if (wasCooking) {
    lastPromptIdSent = null;
    lastPromptTextSent = null;
    touchControls.setInteractPrompt(null);
    if (showToast) {
      soundSystem.playFishingReelCancel();
      survivalModal.showToast('🔥 Cooking cancelled — ingredients kept safely.', {
        durationMs: 1800,
      });
    }
  }
};

const startFishingCast = (spot: FishingSpotCandidate): void => {
  if (thirdPersonCamera?.isBinocularsActive()) {
    thirdPersonCamera.setBinocularsActive(false);
    syncCameraModeUi();
  }
  fishingSystem.startCast(spot);
  player.setFishingState(
    true,
    fishingSystem.animPhase,
    fishingSystem.phaseProgress,
    0,
    computeFishingRelYaw(),
  );
  soundSystem.playFishingCast();
  lastPromptIdSent = null;
  lastPromptTextSent = null;
};

const startCampfireCooking = (kind: CampfireCookKind): void => {
  if (activeCampfireSlotIndex < 0) {
    return;
  }
  let effectiveKind: CampfireCookKind = kind;
  let label = '🍳 Grilling Fresh Fish...';
  if (kind === 'fish') {
    if (survivalState.rawFishCount <= 0) {
      survivalModal.showToast('No Raw Island Fish in pack — catch fish near water first!');
      campfireModal.refresh(survivalState);
      return;
    }
    effectiveKind = 'fish';
    label = '🍳 Grilling Fresh Fish...';
  } else {
    if (
      survivalState.energy >= 99.5 &&
      survivalState.hydration >= 99.5 &&
      survivalState.stamina >= 99.5 &&
      !survivalState.isSprintExhausted
    ) {
      survivalModal.showToast('⚡ Stamina, Energy & Hydration are already full!');
      campfireModal.refresh(survivalState);
      return;
    }
    if (survivalState.inventory.ration > 0) {
      effectiveKind = 'ration';
      label = '🍲 Heating Canned Ration...';
    } else if (survivalState.inventory.water > 0) {
      effectiveKind = 'water';
      label = '🫖 Boiling Clean Water...';
    } else {
      effectiveKind = 'warm';
      label = '🔥 Warming by the Fire...';
    }
  }

  const seatedOk = campfireSystem.getCampfireSeatAnchor(
    activeCampfireSlotIndex,
    modalSeatAnchorScratch,
  );
  if (!seatedOk) {
    return;
  }

  cancelActiveFishing(false, false);
  cancelPlacementPreview(false);
  if (thirdPersonCamera?.isBinocularsActive()) {
    thirdPersonCamera.setBinocularsActive(false);
    syncCameraModeUi();
  }

  campfireModal.close();
  syncGameplayPaused();

  player.sitAt(modalSeatAnchorScratch);
  if (thirdPersonCamera?.isFirstPerson()) {
    thirdPersonCamera.alignLookToEntityYaw(modalSeatAnchorScratch.yaw, 0.28);
  }

  if (!campfireSystem.startCooking(activeCampfireSlotIndex, effectiveKind, label)) {
    return;
  }

  player.setCookingState(true, 0);
  touchControls.setCookingBarState(true, label, 0);
  soundSystem.playCookSizzleTick();
  nearestSeatAnchor = null;
  nearestFishingSpot = null;
  lastPromptIdSent = null;
  lastPromptTextSent = null;
  touchControls.setInteractPrompt(null);
};

const cancelPlacementPreview = (showToast = false): void => {
  const wasActive = placementPreviewKind !== null;
  placementPreviewKind = null;
  lastPlacementCheck = null;
  campfireSystem.setPlacementPreview(null);
  touchControls.setPlacementBarState(false);
  if (showToast && wasActive) {
    survivalModal.showToast('Placement cancelled', { durationMs: 1400 });
  }
};

const startPlacementPreview = (kind: CraftPlacementKind): void => {
  cancelActiveCooking(false);
  cancelActiveFishing(false, false);
  if (isPilotingBoat || isDrivingRover) {
    survivalModal.showToast(
      isDrivingRover
        ? 'Exit the Rover to place items outdoors.'
        : 'Disembark the skiff to place items outdoors.',
      { durationMs: 2200 },
    );
    return;
  }

  if (kind === 'campfire') {
    if (survivalState.placedCampfires.length >= MAX_PLACED_CAMPFIRES) {
      survivalModal.showToast(`Maximum ${MAX_PLACED_CAMPFIRES} placed campfires reached.`);
      survivalModal.refreshIfOpen(survivalState);
      return;
    }
    if (!survivalState.canCraftCampfire()) {
      survivalModal.showToast('Requires 1 Driftwood + 1 Flint Stone.');
      survivalModal.refreshIfOpen(survivalState);
      return;
    }
  } else {
    if (survivalState.placedTorches.length >= MAX_PLACED_TORCHES) {
      survivalModal.showToast(`Maximum ${MAX_PLACED_TORCHES} placed trail torches reached.`);
      survivalModal.refreshIfOpen(survivalState);
      return;
    }
    if (!survivalState.canCraftTrailTorch()) {
      survivalModal.showToast('Requires 1 Driftwood.');
      survivalModal.refreshIfOpen(survivalState);
      return;
    }
  }

  if (player.isSeated) {
    player.standUp(islandWorld.collisionWorld);
  }

  survivalModal.closeAll();
  worldMapModal.close();
  campfireModal.close();
  rescueModal.close();
  titleScreen.closeSettings();
  syncGameplayPaused();

  placementPreviewKind = kind;
  campfireSystem.setPlacementPreview(kind);
  const camYaw = thirdPersonCamera ? thirdPersonCamera.yaw : 0;
  lastPlacementCheck = campfireSystem.updatePlacementPreview(
    lastElapsedSeconds,
    player.position,
    camYaw,
    player.isSwimming,
    isPilotingBoat || isDrivingRover,
    survivalState.placedCampfires.length,
    survivalState.placedTorches.length,
    survivalState.materials.driftwood,
    survivalState.materials.flint,
  );
  const label = kind === 'campfire' ? '🔥 Place Campfire' : '🎋 Place Trail Torch';
  touchControls.setPlacementBarState(
    true,
    label,
    lastPlacementCheck?.canPlace ?? false,
    lastPlacementCheck?.reason ?? '',
  );

  lastPromptIdSent = null;
  lastPromptTextSent = null;
  touchControls.setInteractPrompt(null);
  survivalModal.showToast(
    kind === 'campfire'
      ? '🔥 Walk & aim to position Campfire — tap ✓ PLACE HERE'
      : '🎋 Walk & aim to position Trail Torch — tap ✓ PLACE HERE',
    { durationMs: 2200 },
  );
};

const confirmPlacementPreview = (): void => {
  if (placementPreviewKind === null) {
    return;
  }
  const activeKind = placementPreviewKind;
  const camYaw = thirdPersonCamera ? thirdPersonCamera.yaw : 0;
  lastPlacementCheck = campfireSystem.updatePlacementPreview(
    lastElapsedSeconds,
    player.position,
    camYaw,
    player.isSwimming,
    isPilotingBoat || isDrivingRover,
    survivalState.placedCampfires.length,
    survivalState.placedTorches.length,
    survivalState.materials.driftwood,
    survivalState.materials.flint,
  );
  const check = lastPlacementCheck;
  if (!check || !check.canPlace) {
    soundSystem.playLockedBuzz();
    survivalModal.showToast(check?.reason ?? 'Cannot place here.', { durationMs: 2000 });
    return;
  }

  if (player.isSeated) {
    player.standUp(islandWorld.collisionWorld);
  }

  if (activeKind === 'campfire') {
    if (survivalState.placeCampfire(check.x, check.y, check.z, check.yaw)) {
      campfireSystem.syncFromState(
        survivalState.gatheredMaterialIds,
        survivalState.placedCampfires,
        survivalState.shipwreckPitLit,
        survivalState.placedTorches,
      );
      soundSystem.playCampfireIgnite();
      cancelPlacementPreview(false);
      syncBagHud();
      syncCampfireUi();
      survivalModal.showToast(
        `🔥 Campfire Built & Lit! (${survivalState.placedCampfires.length}/${MAX_PLACED_CAMPFIRES})`,
        { celebration: true, durationMs: 2800 },
      );
    }
  } else if (survivalState.placeTrailTorch(check.x, check.y, check.z)) {
    campfireSystem.syncFromState(
      survivalState.gatheredMaterialIds,
      survivalState.placedCampfires,
      survivalState.shipwreckPitLit,
      survivalState.placedTorches,
    );
    soundSystem.playCampfireIgnite();
    cancelPlacementPreview(false);
    syncBagHud();
    syncCampfireUi();
    survivalModal.showToast(
      `🎋 Coastal Trail Torch Planted! (${survivalState.placedTorches.length}/${MAX_PLACED_TORCHES})`,
      { celebration: true, durationMs: 2600 },
    );
  }
};

const boardBoat = (): void => {
  if (!coastalBoat || isPilotingBoat || isDrivingRover) {
    return;
  }
  cancelActiveCooking(false);
  cancelActiveFishing(false, false);
  cancelPlacementPreview(false);
  isPilotingBoat = true;
  nearestBoatBoardReady = false;
  nearestRoverBoardReady = false;
  nearestInteractable = null;
  nearestMissionInteract = null;
  nearestCampfireInteract = null;
  nearestSeatAnchor = null;
  nearestFishingSpot = null;
  lastPromptIdSent = null;
  lastPromptTextSent = null;
  player.setPilotingBoat(true);
  touchControls.setPilotingBoat(true);
  touchControls.setSprintToggled(false);
  if (thirdPersonCamera?.isFirstPerson()) {
    thirdPersonCamera.setBinocularsActive(false);
    thirdPersonCamera.alignLookToEntityYaw(coastalBoat.yaw, 0.06);
  }
  player.torch.setFirstPersonMeshVisible(false);
  syncCameraModeUi();
  soundSystem.playBoatBoard();
};

const disembarkBoat = (): void => {
  if (!coastalBoat || !isPilotingBoat) {
    return;
  }
  cancelActiveCooking(false);
  cancelActiveFishing(false, false);
  const spot = coastalBoat.computeSafeDisembarkSpot(
    islandWorld.collisionWorld,
    disembarkScratch,
  );
  isPilotingBoat = false;
  player.setPilotingBoat(false);
  touchControls.setPilotingBoat(false);
  touchControls.setSprintToggled(false);
  soundSystem.updateBoatEngine(false, 0, false);
  coastalBoat.setBowLampGlow(0);
  player.teleportTo(spot.x, spot.z, coastalBoat.yaw, islandWorld.collisionWorld);
  if (!spot.onLandOrPier) {
    soundSystem.playWaterEntrySplash();
  }
  lastPromptIdSent = null;
  lastPromptTextSent = null;
  touchControls.setInteractPrompt(null);
  syncCameraModeUi();
  flushSaveNow();
};

const boardRover = (): void => {
  if (!islandRover || isDrivingRover || isPilotingBoat) {
    return;
  }
  cancelActiveCooking(false);
  cancelActiveFishing(false, false);
  cancelPlacementPreview(false);
  isDrivingRover = true;
  nearestRoverBoardReady = false;
  nearestBoatBoardReady = false;
  nearestInteractable = null;
  nearestMissionInteract = null;
  nearestCampfireInteract = null;
  nearestSeatAnchor = null;
  nearestFishingSpot = null;
  lastPromptIdSent = null;
  lastPromptTextSent = null;
  player.setDrivingRover(true);
  touchControls.setDrivingRover(true);
  touchControls.setSprintToggled(false);
  if (thirdPersonCamera?.isFirstPerson()) {
    thirdPersonCamera.setBinocularsActive(false);
    thirdPersonCamera.alignLookToEntityYaw(islandRover.yaw, 0.06);
    islandRover.setFirstPersonInterior(true);
  }
  player.torch.setFirstPersonMeshVisible(false);
  syncCameraModeUi();
  soundSystem.playRoverBoard();
};

const exitRover = (): void => {
  if (!islandRover || !isDrivingRover) {
    return;
  }
  cancelActiveCooking(false);
  cancelActiveFishing(false, false);
  if (!islandRover.canExitSafely()) {
    survivalModal.showToast('🚙 Slow down to exit Rover', { durationMs: 1600 });
    return;
  }
  const spot = islandRover.computeSafeExitSpot(
    islandWorld.collisionWorld,
    roverExitScratch,
  );
  isDrivingRover = false;
  player.setDrivingRover(false);
  touchControls.setDrivingRover(false);
  touchControls.setSprintToggled(false);
  soundSystem.updateRoverMotor(false, 0, false);
  islandRover.setHeadlampGlow(0);
  islandRover.setFirstPersonInterior(false);
  player.teleportTo(spot.x, spot.z, islandRover.yaw, islandWorld.collisionWorld);
  lastPromptIdSent = null;
  lastPromptTextSent = null;
  touchControls.setInteractPrompt(null);
  syncCameraModeUi();
  flushSaveNow();
};

const resetRunState = (): void => {
  cancelActiveCooking(false);
  cancelActiveFishing(false, false);
  cancelPlacementPreview(false);
  if (isPilotingBoat) {
    isPilotingBoat = false;
    player.setPilotingBoat(false);
    touchControls.setPilotingBoat(false);
    touchControls.setSprintToggled(false);
    soundSystem.updateBoatEngine(false, 0, false);
  }
  if (isDrivingRover) {
    isDrivingRover = false;
    player.setDrivingRover(false);
    touchControls.setDrivingRover(false);
    touchControls.setSprintToggled(false);
    soundSystem.updateRoverMotor(false, 0, false);
  }
  coastalBoat?.resetToHome();
  coastalBoat?.setBowLampGlow(0);
  islandRover?.resetToHome(islandWorld.collisionWorld);
  islandRover?.setHeadlampGlow(0);
  islandRover?.setFirstPersonInterior(false);

  thirdPersonCamera?.setBinocularsActive(false);
  player.torch.setFirstPersonMeshVisible(false);

  survivalState.resetProgress();
  islandWorld.setTimePreset('sunset', true);
  islandWorld.setWeatherMode('clear', true);
  islandWorld.setPowerRestored(false, true);
  islandWorld.setLighthouseCalibrated(false, true);
  islandWorld.setWatchtowerTransmitting(false);
  islandWorld.setSafehouseLightsOn(true, true);
  islandWorld.setBunkerKeycardVisible(true);
  islandWorld.setSignalBunkerUnlocked(false, true);
  islandWorld.resetRescueFerry();
  wasFerryDocked = false;
  wasStarryNight = false;
  player.setTorchEnabled(false);
  syncTorchUi(false);

  player.teleportTo(
    PLAYER_SPAWN.x,
    PLAYER_SPAWN.z,
    PLAYER_SPAWN.yaw,
    islandWorld.collisionWorld,
  );
  fpContextScratch.isSwimming = player.isSwimming;
  fpContextScratch.waterSurfaceY = player.isSwimming
    ? getOceanWaveHeight(player.position.x, player.position.z, lastElapsedSeconds)
    : 0;
  fpContextScratch.isSeated = false;
  fpContextScratch.seatedEyeY = player.getSeatedEyeY();
  fpContextScratch.isInVehicle = false;
  fpContextScratch.vehicleEyePos = null;
  thirdPersonCamera?.snapToTarget(
    player.position,
    PLAYER_SPAWN.yaw,
    islandWorld.collisionWorld,
    fpContextScratch,
  );
  player.setBodyVisible(!(thirdPersonCamera?.shouldHidePlayerBody() ?? false));
  syncCameraModeUi();

  nearestInteractable = null;
  nearestMissionInteract = null;
  nearestCampfireInteract = null;
  nearestStructureInteract = null;
  nearestSeatAnchor = null;
  nearestFishingSpot = null;
  nearestBoatBoardReady = false;
  nearestRoverBoardReady = false;
  lastPromptIdSent = null;
  lastPromptTextSent = null;
  touchControls.setInteractPrompt(null);

  scavengeSystem.syncCollectedIds(survivalState.collectedIds);
  campfireSystem.syncFromState(
    survivalState.gatheredMaterialIds,
    survivalState.placedCampfires,
    survivalState.shipwreckPitLit,
    survivalState.placedTorches,
  );
  missionSystem.syncFromState(
    survivalState.missionStage,
    survivalState.collectedFuseIds,
    survivalState.rescueCompleted,
  );
  rescueModal.close();
  campfireModal.close();
  hud?.setDiscoveredZones(survivalState.discoveredZones);
  hud?.setSheltered(false);
  hud?.setZone(getZoneName(player.position.x, player.position.z));
  syncWaypointUi();
  syncBagHud();
  syncHudSurvivalBars(true);
  syncCampfireUi();
  syncStructureMarkersUi();
  syncMissionUi();
};

const enterGameplay = (isNewVoyage: boolean): void => {
  soundSystem.unlock();

  if (isNewVoyage) {
    resetRunState();
  } else if (!survivalState.hasLoadedSave) {
    flushSaveNow();
  }

  if (activeCamera) {
    transitionStartPos.copy(activeCamera.position);
    transitionStartLook.copy(aerialLookTarget);
  } else {
    transitionStartPos.copy(player.position);
    transitionStartLook.copy(player.position);
  }

  const snapPos =
    isPilotingBoat && coastalBoat
      ? coastalBoat.position
      : isDrivingRover && islandRover
        ? islandRover.position
        : player.position;
  const snapYaw =
    isPilotingBoat && coastalBoat
      ? coastalBoat.yaw
      : isDrivingRover && islandRover
        ? islandRover.yaw
        : player.getYaw();

  fpContextScratch.isSwimming = player.isSwimming;
  fpContextScratch.waterSurfaceY = player.isSwimming
    ? getOceanWaveHeight(player.position.x, player.position.z, lastElapsedSeconds)
    : 0;
  fpContextScratch.isSeated = player.isSeated;
  fpContextScratch.seatedEyeY = player.getSeatedEyeY();
  fpContextScratch.isInVehicle = isPilotingBoat || isDrivingRover;
  fpContextScratch.vehicleEyePos =
    isPilotingBoat && coastalBoat
      ? coastalBoat.getCockpitEyeWorldPosition(boatCockpitEyeScratch)
      : isDrivingRover && islandRover
        ? islandRover.getCockpitEyeWorldPosition(roverCockpitEyeScratch)
        : null;
  fpContextScratch.vehicleYaw = snapYaw;

  thirdPersonCamera?.snapToTarget(
    snapPos,
    snapYaw,
    islandWorld.collisionWorld,
    fpContextScratch,
  );
  player.setBodyVisible(!(thirdPersonCamera?.shouldHidePlayerBody() ?? false));
  // Restore exact transition start pose until transition interpolates into thirdPersonCamera
  if (activeCamera) {
    activeCamera.position.copy(transitionStartPos);
    activeCamera.lookAt(transitionStartLook);
  }

  appMode = 'transition';
  transitionElapsed = 0;

  titleScreen.hideWithFade();
  hud?.setVisible(true);
  compass.setVisible(true);
  touchControls.setVisible(true);
  touchControls.setPilotingBoat(isPilotingBoat);
  if (isDrivingRover) {
    touchControls.setDrivingRover(true);
  }
  hud?.startControlsHint();
  syncCameraModeUi();
  syncWaypointUi();
  syncCampfireUi();
  syncMissionUi();
  syncGameplayPaused();
};

const enterPhotoMode = (): void => {
  if (appMode !== 'playing' || photoModeActive || campfireModal.isSleeping) {
    return;
  }
  cancelActiveCooking(false);
  cancelActiveFishing(false, false);
  cancelPlacementPreview(false);
  survivalModal.closeAll();
  worldMapModal.close();
  rescueModal.close();
  campfireModal.close();
  titleScreen.closeSettings();
  thirdPersonCamera?.setBinocularsActive(false);
  player.torch.setFirstPersonMeshVisible(false);
  syncCameraModeUi();
  photoModeActive = true;
  hud?.setVisible(false);
  compass.setVisible(false);
  touchControls.setVisible(false);
  survivalModal.setToastHidden(true);
  hud?.setPhotoModeHintVisible(true);
  inputManager?.setPhotoMode(true);
  syncGameplayPaused();
};

const exitPhotoMode = (): void => {
  if (!photoModeActive) {
    return;
  }
  photoModeActive = false;
  hud?.setPhotoModeHintVisible(false);
  inputManager?.setPhotoMode(false);
  if (appMode !== 'title') {
    hud?.setVisible(true);
    compass.setVisible(true);
    touchControls.setVisible(true);
    survivalModal.setToastHidden(false);
  }
  syncGameplayPaused();
};

const returnToTitleScreen = (): void => {
  soundSystem.updateBoatEngine(false, 0, false);
  soundSystem.updateRoverMotor(false, 0, false);
  cancelActiveCooking(false);
  cancelActiveFishing(false, false);
  cancelPlacementPreview(false);
  flushSaveNow();
  exitPhotoMode();
  thirdPersonCamera?.setBinocularsActive(false);
  player.torch.setFirstPersonMeshVisible(false);
  player.setBodyVisible(true);
  islandRover?.setFirstPersonInterior(false);
  syncCameraModeUi();
  survivalModal.closeAll();
  worldMapModal.close();
  rescueModal.close();
  campfireModal.close();
  titleScreen.closeSettings();
  nearestInteractable = null;
  nearestMissionInteract = null;
  nearestCampfireInteract = null;
  nearestStructureInteract = null;
  nearestFishingSpot = null;
  nearestBoatBoardReady = false;
  nearestRoverBoardReady = false;
  lastPromptIdSent = null;
  lastPromptTextSent = null;
  touchControls.setInteractPrompt(null);

  appMode = 'title';
  hud?.setVisible(false);
  compass.setVisible(false);
  touchControls.setVisible(false);

  titleScreen.show({
    hasSave: survivalState.hasLoadedSave,
    zoneName: survivalState.getSavedZoneName(),
    notesRead: survivalState.getReadNoteCount(),
    notesTotal: LORE_NOTES.length,
  });
  syncGameplayPaused();
};

const applyAudioMuteToggle = (): void => {
  const muted = soundSystem.toggleMuted();
  musicSystem.setMuted(muted);
  gameSettings.audioMuted = muted;
  if (survivalState.hasLoadedSave) {
    survivalState.setAudioMuted(muted);
  } else {
    survivalState.audioMuted = muted;
  }
  persistSettings();
  titleScreen.syncSettings(buildSettingsSnapshot());
};

const applyFxMode = (mode: FxMode): void => {
  engine?.setFxMode(mode);
  gameSettings.fxMode = mode;
  persistSettings();
  titleScreen.syncSettings(buildSettingsSnapshot());
};

const applyCharacterModelMode = (
  mode: CharacterModelMode,
  showToast = false,
): void => {
  gameSettings.characterModel = mode;
  persistSettings();
  player.setCharacterModelMode(mode);
  titleScreen.syncSettings(buildSettingsSnapshot());
  if (showToast) {
    survivalModal.showToast(
      mode === 'glb'
        ? '🧍 Character: Tactical Survivor (.GLB)'
        : '🧑 Character: Classic Stylized',
      { durationMs: 1600 },
    );
  }
};

survivalModal = new SurvivalModalOverlay(hudRoot, {
  onUseConsumable: (type) => {
    const result = survivalState.useConsumable(type);
    if (result.used) {
      soundSystem.playConsumeChime(type);
      syncBagHud();
      syncHudSurvivalBars(true);
      survivalModal.refreshIfOpen(survivalState);
    }
    survivalModal.showToast(result.feedback);
  },
  onCraftFishingRod: () => {
    if (survivalState.craftFishingRod()) {
      soundSystem.playPickupChime();
      syncBagHud();
      survivalModal.refreshIfOpen(survivalState);
      survivalModal.showToast(
        '🎣 Bamboo Fishing Rod Crafted! Stand near water or idle in Boat to cast.',
        { celebration: true, durationMs: 3200 },
      );
    }
  },
  getCampfireCraftStatus: () => {
    const placedCount = survivalState.placedCampfires.length;
    campfireCraftStatusScratch.placedCount = placedCount;
    campfireCraftStatusScratch.maxPlaced = MAX_PLACED_CAMPFIRES;
    if (placedCount >= MAX_PLACED_CAMPFIRES) {
      campfireCraftStatusScratch.canPlace = false;
      campfireCraftStatusScratch.reason = `Maximum ${MAX_PLACED_CAMPFIRES} placed campfires reached.`;
    } else if (!survivalState.canCraftCampfire()) {
      campfireCraftStatusScratch.canPlace = false;
      campfireCraftStatusScratch.reason = 'Requires 1 Driftwood + 1 Flint Stone.';
    } else if (isPilotingBoat || isDrivingRover) {
      campfireCraftStatusScratch.canPlace = false;
      campfireCraftStatusScratch.reason = isDrivingRover
        ? 'Exit the Rover to place items outdoors.'
        : 'Disembark the skiff to place items outdoors.';
    } else {
      campfireCraftStatusScratch.canPlace = true;
      campfireCraftStatusScratch.reason = 'Tap to aim & preview placement outdoors.';
    }
    return campfireCraftStatusScratch;
  },
  onCraftCampfire: () => {
    startPlacementPreview('campfire');
  },
  getTorchCraftStatus: () => {
    const placedCount = survivalState.placedTorches.length;
    torchCraftStatusScratch.placedCount = placedCount;
    torchCraftStatusScratch.maxPlaced = MAX_PLACED_TORCHES;
    if (placedCount >= MAX_PLACED_TORCHES) {
      torchCraftStatusScratch.canPlace = false;
      torchCraftStatusScratch.reason = `Maximum ${MAX_PLACED_TORCHES} placed trail torches reached.`;
    } else if (!survivalState.canCraftTrailTorch()) {
      torchCraftStatusScratch.canPlace = false;
      torchCraftStatusScratch.reason = 'Requires 1 Driftwood.';
    } else if (isPilotingBoat || isDrivingRover) {
      torchCraftStatusScratch.canPlace = false;
      torchCraftStatusScratch.reason = isDrivingRover
        ? 'Exit the Rover to place items outdoors.'
        : 'Disembark the skiff to place items outdoors.';
    } else {
      torchCraftStatusScratch.canPlace = true;
      torchCraftStatusScratch.reason = 'Tap to aim & preview placement outdoors.';
    }
    return torchCraftStatusScratch;
  },
  onCraftTorch: () => {
    startPlacementPreview('torch');
  },
  onResetProgress: () => {
    resetRunState();
    survivalModal.refreshIfOpen(survivalState);
    survivalModal.showToast('Progress reset to Harbor Pier.');
  },
  onPauseChange: () => {
    syncGameplayPaused();
  },
});

const performSleepUntilMorning = (caption?: string): void => {
  campfireModal.startSleepTransition(
    () => {
      const nextPreset = islandWorld.getTimePreset() === 'auto' ? 'auto' : 'day';
      islandWorld.setTimePreset(nextPreset, true, 0.14);
      const nextWeather = islandWorld.getWeatherMode() === 'auto' ? 'auto' : 'clear';
      islandWorld.setWeatherMode(nextWeather, true);
      player.setTorchEnabled(false);
      syncTorchUi(false);
      wasStarryNight = false;
      survivalState.respawnWildMaterials();
      survivalState.applySleepUntilMorning();
      campfireSystem.syncFromState(
        survivalState.gatheredMaterialIds,
        survivalState.placedCampfires,
        survivalState.shipwreckPitLit,
        survivalState.placedTorches,
      );
      syncBagHud();
      flushSaveNow();
      syncHudSurvivalBars(true);
      titleScreen.syncSettings(buildSettingsSnapshot());
    },
    () => {
      soundSystem.playMorningWakeChime();
    },
    () => {
      syncGameplayPaused();
      survivalModal.showToast(
        '🌅 Golden Morning — Clear skies, Stamina restored & wild materials replenished!',
        { celebration: true, durationMs: 3200 },
      );
    },
    caption,
  );
  syncGameplayPaused();
};

campfireModal = new CampfireModal(hudRoot, {
  onCook: () => {
    startCampfireCooking('ration');
  },
  onGrillFish: () => {
    startCampfireCooking('fish');
  },
  onSit: () => {
    cancelActiveCooking(false);
    let seatedOk = false;
    if (activeCampfireSlotIndex < 0) {
      campfireSystem.getWatchtowerCotSeat(modalSeatAnchorScratch);
      seatedOk = true;
    } else {
      seatedOk = campfireSystem.getCampfireSeatAnchor(
        activeCampfireSlotIndex,
        modalSeatAnchorScratch,
      );
    }
    campfireModal.close();
    syncGameplayPaused();
    if (seatedOk) {
      player.sitAt(modalSeatAnchorScratch);
      if (thirdPersonCamera?.isFirstPerson()) {
        thirdPersonCamera.alignLookToEntityYaw(modalSeatAnchorScratch.yaw, 0.04);
      }
      survivalModal.showToast(
        `🪑 Seated (${modalSeatAnchorScratch.label}) — Move or Jump to stand`,
        { durationMs: 2200 },
      );
    }
  },
  onSleep: () => {
    performSleepUntilMorning();
  },
  onPackUp: () => {
    if (activeCampfireSlotIndex < 1) {
      return;
    }
    if (survivalState.removePlacedCampfire(activeCampfireSlotIndex - 1)) {
      campfireSystem.syncFromState(
        survivalState.gatheredMaterialIds,
        survivalState.placedCampfires,
        survivalState.shipwreckPitLit,
        survivalState.placedTorches,
      );
      campfireModal.close();
      syncGameplayPaused();
      soundSystem.playPickupChime();
      syncBagHud();
      syncCampfireUi();
      survivalModal.showToast('🪵 Campfire Packed Up (+1 Driftwood refunded)', {
        durationMs: 2400,
      });
    }
  },
  onPauseChange: () => {
    syncGameplayPaused();
  },
});

worldMapModal = new WorldMapModal(hudRoot, {
  onSetWaypoint: (x, z) => {
    survivalState.setWaypoint(x, z);
    syncWaypointUi();
    soundSystem.playWaypointPinChime();
  },
  onClearWaypoint: () => {
    survivalState.clearWaypoint();
    syncWaypointUi();
  },
  onPauseChange: () => {
    syncGameplayPaused();
  },
});

titleScreen = new TitleScreen(hudRoot, {
  onContinue: () => {
    enterGameplay(false);
  },
  onNewVoyage: () => {
    enterGameplay(true);
  },
  onBeginFresh: () => {
    enterGameplay(false);
  },
  onSensitivityChange: (value) => {
    gameSettings.lookSensitivity = value;
    thirdPersonCamera?.setLookSensitivity(value);
    persistSettings();
  },
  onToggleMute: applyAudioMuteToggle,
  onMusicVolumeChange: (value) => {
    gameSettings.musicVolume = value;
    musicSystem.setVolume(value);
    persistSettings();
  },
  onSfxVolumeChange: (value) => {
    gameSettings.sfxVolume = value;
    soundSystem.setSfxVolume(value);
    persistSettings();
  },
  onSelectFxMode: applyFxMode,
  onSelectTimePreset: (preset: TimePreset) => {
    islandWorld.setTimePreset(preset, false);
    if (preset === 'night' && !player.isTorchEnabled()) {
      player.setTorchEnabled(true);
      syncTorchUi(true);
      survivalState.setTorchOn(true);
    }
    survivalState.setTimePreset(
      preset,
      islandWorld.getAtmosphereState()?.timeOfDay,
    );
    titleScreen.syncSettings(buildSettingsSnapshot());
  },
  onSelectWeatherMode: (mode: WeatherMode) => {
    islandWorld.setWeatherMode(mode, false);
    survivalState.setWeatherMode(mode);
    titleScreen.syncSettings(buildSettingsSnapshot());
  },
  onToggleShowFps: () => {
    gameSettings.showFps = !gameSettings.showFps;
    hud?.setShowFps(gameSettings.showFps);
    persistSettings();
    titleScreen.syncSettings(buildSettingsSnapshot());
  },
  onToggleCameraMode: () => {
    const nextMode: CameraViewMode = gameSettings.cameraMode === 'first' ? 'third' : 'first';
    applyCameraViewMode(nextMode, false, appMode === 'title');
  },
  onToggleCharacterModel: () => {
    const nextModel: CharacterModelMode =
      gameSettings.characterModel === 'glb' ? 'stylized' : 'glb';
    applyCharacterModelMode(nextModel, appMode !== 'title');
  },
  onEnterPhotoMode: () => {
    enterPhotoMode();
  },
  onImportCustomMusic: (file: File) => {
    soundSystem.unlock();
    void musicSystem.importCustomAudioFile(file).then((res) => {
      titleScreen.syncSettings(buildSettingsSnapshot());
      if (res.ok && res.fileName) {
        survivalModal.showToast(`🎵 Custom BGM: ${res.fileName}`, {
          durationMs: 3200,
        });
      } else if (res.error) {
        survivalModal.showToast(`⚠️ ${res.error}`, { durationMs: 3200 });
      }
    });
  },
  onResetCustomMusic: () => {
    soundSystem.unlock();
    void musicSystem.resetToIslandPiano().then(() => {
      titleScreen.syncSettings(buildSettingsSnapshot());
      survivalModal.showToast('🎹 Restored Island Piano Soundtrack', {
        durationMs: 2600,
      });
    });
  },
  onReturnToTitle: returnToTitleScreen,
  onSettingsPauseChange: () => {
    syncGameplayPaused();
  },
});

musicSystem.setOnCustomTrackChange(() => {
  titleScreen.syncSettings(buildSettingsSnapshot());
});
void musicSystem.hydrateCustomTrackFromStorage();

rescueModal = new RescueModal(hudRoot, {
  onContinueFreeRoam: () => {
    rescueModal.close();
    survivalState.markRescueCompleted();
    missionSystem.syncFromState(
      survivalState.missionStage,
      survivalState.collectedFuseIds,
      survivalState.rescueCompleted,
    );
    syncMissionUi();
    syncGameplayPaused();
    survivalModal.showToast(
      '🛳️ Free-Roam Mode Active — Enjoy powered Tengah Island!',
      { celebration: true, durationMs: 3600 },
    );
  },
  onNewVoyage: () => {
    rescueModal.close();
    enterGameplay(true);
  },
  onPauseChange: () => {
    syncGameplayPaused();
  },
});

touchControls.setPlacementCallbacks(confirmPlacementPreview, () => {
  cancelPlacementPreview(true);
});
touchControls.setCookingCancelCallback(() => {
  cancelActiveCooking(true);
});

inputManager = new InputManager(canvasMount, touchControls, {
  onToggleBackpack: () => {
    if (appMode === 'title' || photoModeActive || campfireModal.isSleeping) {
      return;
    }
    cancelActiveCooking(false);
    cancelActiveFishing(false, false);
    cancelPlacementPreview(false);
    worldMapModal.close();
    rescueModal.close();
    campfireModal.close();
    titleScreen.closeSettings();
    survivalModal.toggleBackpack(survivalState);
    syncGameplayPaused();
  },
  onToggleMap: () => {
    if (appMode === 'title' || photoModeActive || campfireModal.isSleeping) {
      return;
    }
    cancelActiveCooking(false);
    cancelActiveFishing(false, false);
    cancelPlacementPreview(false);
    survivalModal.closeAll();
    rescueModal.close();
    campfireModal.close();
    titleScreen.closeSettings();
    worldMapModal.toggle(populateWorldMapScratch());
    syncGameplayPaused();
  },
  onToggleMute: applyAudioMuteToggle,
  onTogglePhotoMode: () => {
    if (photoModeActive) {
      exitPhotoMode();
    } else {
      enterPhotoMode();
    }
  },
  onPhotoModeTapExit: exitPhotoMode,
  onToggleCameraView: toggleCameraViewMode,
  onToggleBinoculars: toggleBinoculars,
  onEscape: () => {
    if (campfireModal.isSleeping) {
      return;
    }
    if (photoModeActive) {
      exitPhotoMode();
      return;
    }
    if (titleScreen.closeSettings()) {
      syncGameplayPaused();
      return;
    }
    if (appMode === 'title') {
      return;
    }
    if (thirdPersonCamera?.isBinocularsActive()) {
      thirdPersonCamera.setBinocularsActive(false);
      syncCameraModeUi();
      return;
    }
    if (campfireSystem.isCooking) {
      cancelActiveCooking(true);
      return;
    }
    if (fishingSystem.isActive) {
      cancelActiveFishing(true, true);
      return;
    }
    if (placementPreviewKind !== null) {
      cancelPlacementPreview(true);
      return;
    }
    if (campfireModal.close()) {
      syncGameplayPaused();
      return;
    }
    if (rescueModal.close()) {
      syncGameplayPaused();
      return;
    }
    if (worldMapModal.close()) {
      syncGameplayPaused();
      return;
    }
    survivalModal.closeTopModal();
    syncGameplayPaused();
  },
});

hud = new HudOverlay(hudRoot, {
  onOpenBackpack: () => {
    if (appMode === 'title' || photoModeActive || campfireModal.isSleeping) {
      return;
    }
    cancelActiveCooking(false);
    cancelActiveFishing(false, false);
    cancelPlacementPreview(false);
    worldMapModal.close();
    rescueModal.close();
    campfireModal.close();
    titleScreen.closeSettings();
    survivalModal.openBackpack(survivalState);
    syncGameplayPaused();
  },
  onOpenMap: () => {
    if (appMode === 'title' || photoModeActive || campfireModal.isSleeping) {
      return;
    }
    cancelActiveCooking(false);
    cancelActiveFishing(false, false);
    cancelPlacementPreview(false);
    survivalModal.closeAll();
    rescueModal.close();
    campfireModal.close();
    titleScreen.closeSettings();
    worldMapModal.open(populateWorldMapScratch());
    syncGameplayPaused();
  },
  onOpenSettings: () => {
    if (campfireModal.isSleeping) {
      return;
    }
    cancelActiveCooking(false);
    cancelActiveFishing(false, false);
    cancelPlacementPreview(false);
    survivalModal.closeAll();
    worldMapModal.close();
    rescueModal.close();
    campfireModal.close();
    titleScreen.openSettings(buildSettingsSnapshot(), appMode !== 'title');
    syncGameplayPaused();
  },
  onToggleCameraView: toggleCameraViewMode,
  onToggleBinoculars: toggleBinoculars,
  onZoneDiscovered: (zone) => {
    survivalState.markZoneDiscovered(zone);
  },
});

hud.setDiscoveredZones(survivalState.discoveredZones);
hud.setShowFps(gameSettings.showFps);
syncBagHud();
syncWaypointUi();
syncHudSurvivalBars(true);

// Start in Title Screen mode: hide gameplay HUD, compass, and touch controls cleanly
hud.setVisible(false);
compass.setVisible(false);
touchControls.setVisible(false);
titleScreen.syncSettings(buildSettingsSnapshot());
titleScreen.show({
  hasSave: survivalState.hasLoadedSave,
  zoneName: survivalState.getSavedZoneName(),
  notesRead: survivalState.getReadNoteCount(),
  notesTotal: LORE_NOTES.length,
});
syncGameplayPaused();

const frameInput: InputState = {
  moveX: 0,
  moveY: 0,
  moveMagnitude: 0,
  sprint: false,
  jumpQueued: false,
  jumpHeld: false,
  torchToggleQueued: false,
  interactQueued: false,
  lookDeltaX: 0,
  lookDeltaY: 0,
  zoomDelta: 0,
};

const gameWorld: WorldScene = {
  init(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    renderer?: THREE.WebGLRenderer,
  ): void {
    activeCamera = camera;
    islandWorld.init(scene, renderer);
    islandWorld.setTimePreset(
      survivalState.timePreset,
      true,
      survivalState.timeOfDay,
    );
    islandWorld.setWeatherMode(survivalState.weatherMode, true);

    player.setCharacterModelMode(gameSettings.characterModel);
    player.attachToScene(scene);
    fishingSystem.init(scene, player.mesh.torchMount);

    let restored = false;
    if (survivalState.hasSavedPosition) {
      restored = player.teleportTo(
        survivalState.playerX,
        survivalState.playerZ,
        survivalState.playerYaw,
        islandWorld.collisionWorld,
      );
    }
    if (!restored) {
      player.teleportTo(
        PLAYER_SPAWN.x,
        PLAYER_SPAWN.z,
        PLAYER_SPAWN.yaw,
        islandWorld.collisionWorld,
      );
    }

    const atmInit = islandWorld.getAtmosphereState();
    wasStarryNight = atmInit ? atmInit.isStarryNight : false;
    player.setTorchEnabled(survivalState.torchOn);
    syncTorchUi(survivalState.torchOn);

    scavengeSystem.init(scene, survivalState.collectedIds);

    const textures = islandWorld.getTextures();
    if (textures) {
      missionSystem.init(scene, islandWorld.collisionWorld, textures);
      campfireSystem.init(
        scene,
        islandWorld.collisionWorld,
        textures,
        survivalState.gatheredMaterialIds,
        survivalState.placedCampfires,
        survivalState.shipwreckPitLit,
        survivalState.placedTorches,
      );
      seatSystem.clear();
      seatSystem.registerSeats(islandWorld.getWorldSeats());
      coastalBoat = new CoastalBoat(textures);
      scene.add(coastalBoat.root);
      if (survivalState.hasSavedBoatPose) {
        coastalBoat.setPose(
          survivalState.boatX,
          survivalState.boatZ,
          survivalState.boatYaw,
        );
      } else {
        coastalBoat.resetToHome();
      }

      islandRover = new IslandRover(textures);
      scene.add(islandRover.root);
      if (survivalState.hasSavedRoverPose) {
        islandRover.setPose(
          survivalState.roverX,
          survivalState.roverZ,
          survivalState.roverYaw,
          islandWorld.collisionWorld,
        );
      } else {
        islandRover.resetToHome(islandWorld.collisionWorld);
      }
    }

    const savedStage = survivalState.missionStage;
    missionSystem.syncFromState(
      savedStage,
      survivalState.collectedFuseIds,
      survivalState.rescueCompleted,
    );
    islandWorld.setPowerRestored(savedStage >= 3, true);
    islandWorld.setLighthouseCalibrated(savedStage >= 4, true);
    islandWorld.setWatchtowerTransmitting(savedStage >= 5);
    islandWorld.setSafehouseLightsOn(survivalState.safehouseLightsOn, true);
    islandWorld.setBunkerKeycardVisible(!survivalState.hasBunkerKeycard);
    islandWorld.setSignalBunkerUnlocked(survivalState.bunkerUnlocked, true);
    if (savedStage >= 5) {
      islandWorld.setRescueFerryDockedInstant();
      wasFerryDocked = true;
    } else {
      islandWorld.resetRescueFerry();
      wasFerryDocked = false;
    }

    thirdPersonCamera = new ThirdPersonCamera(camera, player.position);
    thirdPersonCamera.setLookSensitivity(gameSettings.lookSensitivity);
    thirdPersonCamera.setViewMode(gameSettings.cameraMode, true);
    fpContextScratch.isSwimming = player.isSwimming;
    fpContextScratch.waterSurfaceY = player.isSwimming
      ? getOceanWaveHeight(player.position.x, player.position.z, 0)
      : 0;
    fpContextScratch.isSeated = player.isSeated;
    fpContextScratch.seatedEyeY = player.getSeatedEyeY();
    fpContextScratch.isInVehicle = false;
    fpContextScratch.vehicleEyePos = null;
    thirdPersonCamera.snapToTarget(
      player.position,
      player.getYaw(),
      islandWorld.collisionWorld,
      fpContextScratch,
    );
    syncCameraModeUi();

    // Position initial aerial camera immediately so frame 0 shows Tengah Island cleanly
    const r0 = 136 + Math.sin(aerialAngle * 0.7) * 14;
    const ax0 = Math.cos(aerialAngle) * r0;
    const az0 = Math.sin(aerialAngle) * r0;
    const ay0 = Math.max(46 + Math.sin(aerialAngle * 1.4) * 7, getTerrainHeight(ax0, az0) + 18);
    camera.position.set(ax0, ay0, az0);
    camera.lookAt(aerialLookTarget);

    titleScreen.syncSettings(buildSettingsSnapshot());
    hud?.setZone(getZoneName(player.position.x, player.position.z));
    syncCampfireUi();
    syncStructureMarkersUi();
    syncMissionUi();
  },

  onResize(aspect: number, pixelRatio: number): void {
    thirdPersonCamera?.handleResize(aspect);
    islandWorld.setPixelRatio(pixelRatio);
  },

  update(deltaSeconds: number, elapsedSeconds: number): void {
    lastElapsedSeconds = elapsedSeconds;
    if (offshoreToastCooldown > 0) {
      offshoreToastCooldown = Math.max(0, offshoreToastCooldown - deltaSeconds);
    }
    if (roverWaterToastCooldown > 0) {
      roverWaterToastCooldown = Math.max(0, roverWaterToastCooldown - deltaSeconds);
    }

    const ferryPoseRef = islandWorld.copyRescueFerryMapPose(boatFerryPoseScratch)
      ? boatFerryPoseScratch
      : null;

    if (appMode === 'title') {
      player.setBodyVisible(true);
      player.torch.setFirstPersonMeshVisible(false);
      aerialAngle += deltaSeconds * 0.052;
      const radius = 136 + Math.sin(aerialAngle * 0.7) * 14;
      const ax = Math.cos(aerialAngle) * radius;
      const az = Math.sin(aerialAngle) * radius;
      const ay = Math.max(
        46 + Math.sin(aerialAngle * 1.4) * 7,
        getTerrainHeight(ax, az) + 18,
      );
      aerialCamPos.set(ax, ay, az);
      if (activeCamera) {
        activeCamera.position.copy(aerialCamPos);
        activeCamera.lookAt(aerialLookTarget);
      }
      coastalBoat?.update(
        deltaSeconds,
        elapsedSeconds,
        null,
        false,
        islandWorld.collisionWorld,
        ferryPoseRef,
        boatUpdateScratch,
      );
      islandWorld.update(deltaSeconds, elapsedSeconds, titleFocusPos);
      const atmTitle = islandWorld.getAtmosphereState();
      const weatherTitle = islandWorld.getWeatherState();
      islandRover?.update(
        deltaSeconds,
        null,
        false,
        islandWorld.collisionWorld,
        atmTitle ? atmTitle.nightFactor : 0.08,
        roverUpdateScratch,
      );
      campfireSystem.updateVisualsOnly(
        deltaSeconds,
        elapsedSeconds,
        titleFocusPos,
        atmTitle ? atmTitle.nightFactor : 0.08,
      );
      musicSystem.update(
        deltaSeconds,
        atmTitle ? atmTitle.nightFactor : 0.08,
        weatherTitle ? weatherTitle.stormIntensity : 0,
      );
      return;
    }

    inputManager?.updateAndRead(frameInput);

    if (appMode === 'transition') {
      const playerActed =
        frameInput.lookDeltaX !== 0 ||
        frameInput.lookDeltaY !== 0 ||
        frameInput.moveMagnitude > 0.1 ||
        frameInput.jumpQueued ||
        frameInput.torchToggleQueued;

      if (!playerActed) {
        transitionElapsed += deltaSeconds;
        const t = Math.min(1, transitionElapsed / TRANSITION_DURATION_SEC);
        const ease = 1 - (1 - t) * (1 - t) * (1 - t);

        if (thirdPersonCamera && activeCamera) {
          fpContextScratch.isSwimming = player.isSwimming;
          fpContextScratch.waterSurfaceY = player.isSwimming
            ? getOceanWaveHeight(player.position.x, player.position.z, elapsedSeconds)
            : 0;
          fpContextScratch.isSeated = player.isSeated;
          fpContextScratch.seatedEyeY = player.getSeatedEyeY();
          fpContextScratch.isInVehicle = isPilotingBoat || isDrivingRover;
          fpContextScratch.vehicleEyePos =
            isPilotingBoat && coastalBoat
              ? coastalBoat.getCockpitEyeWorldPosition(boatCockpitEyeScratch)
              : isDrivingRover && islandRover
                ? islandRover.getCockpitEyeWorldPosition(roverCockpitEyeScratch)
                : null;
          fpContextScratch.vehicleYaw =
            isPilotingBoat && coastalBoat
              ? coastalBoat.yaw
              : isDrivingRover && islandRover
                ? islandRover.yaw
                : player.getYaw();
          thirdPersonCamera.computeTargetPose(
            player.position,
            islandWorld.collisionWorld,
            transitionEndPos,
            transitionEndLook,
            fpContextScratch,
          );
          player.setBodyVisible(!(thirdPersonCamera.shouldHidePlayerBody()));
          transitionCurPos.lerpVectors(transitionStartPos, transitionEndPos, ease);
          transitionCurLook.lerpVectors(transitionStartLook, transitionEndLook, ease);
          activeCamera.position.copy(transitionCurPos);
          activeCamera.lookAt(transitionCurLook);
        }

        coastalBoat?.update(
          deltaSeconds,
          elapsedSeconds,
          null,
          false,
          islandWorld.collisionWorld,
          ferryPoseRef,
          boatUpdateScratch,
        );
        islandRover?.update(
          deltaSeconds,
          null,
          false,
          islandWorld.collisionWorld,
          0.08,
          roverUpdateScratch,
        );
        islandWorld.update(deltaSeconds, elapsedSeconds, player.position);
        scavengeSystem.update(elapsedSeconds, player.position);
        missionSystem.update(
          deltaSeconds,
          elapsedSeconds,
          player.position,
          islandWorld.isRescueFerryDocked(),
        );

        const atmTrans = islandWorld.getAtmosphereState();
        const weatherTrans = islandWorld.getWeatherState();
        campfireSystem.updateVisualsOnly(
          deltaSeconds,
          elapsedSeconds,
          player.position,
          atmTrans ? atmTrans.nightFactor : 0.08,
        );
        musicSystem.update(
          deltaSeconds,
          atmTrans ? atmTrans.nightFactor : 0.08,
          weatherTrans ? weatherTrans.stormIntensity : 0,
        );

        if (t >= 1) {
          appMode = 'playing';
        }
        return;
      }

      appMode = 'playing';
    }

    thirdPersonCamera?.applyLookInput(frameInput);

    const anyModalOpen =
      survivalModal.isOpen ||
      worldMapModal.isOpen ||
      titleScreen.isSettingsOpen ||
      rescueModal.isOpen ||
      campfireModal.isOpen ||
      campfireModal.isSleeping;

    if (campfireSystem.isCooking) {
      if (
        anyModalOpen ||
        photoModeActive ||
        placementPreviewKind !== null ||
        isPilotingBoat ||
        isDrivingRover ||
        !player.isSeated
      ) {
        cancelActiveCooking(false);
      } else if (frameInput.moveMagnitude > 0.22 || frameInput.jumpQueued) {
        cancelActiveCooking(true);
      }
    }

    if (fishingSystem.isActive) {
      if (
        anyModalOpen ||
        photoModeActive ||
        placementPreviewKind !== null ||
        campfireSystem.isCooking ||
        isDrivingRover ||
        player.isSwimming
      ) {
        cancelActiveFishing(false, false);
      } else if (frameInput.moveMagnitude > 0.16 || frameInput.jumpQueued) {
        if (fishingSystem.isReeling) {
          completeReelCatch(fishingSystem.forceCompleteReelIfReeling());
        } else {
          cancelActiveFishing(true, false);
        }
        if (player.isSeated) {
          player.blockSeatedStandBriefly(0.32);
        }
        if (frameInput.jumpQueued) {
          frameInput.jumpQueued = false;
        }
      } else if (isPilotingBoat && coastalBoat && Math.abs(coastalBoat.speed) >= 0.85) {
        cancelActiveFishing(true, false);
      }
    }

    if (
      frameInput.interactQueued &&
      !anyModalOpen &&
      !photoModeActive &&
      placementPreviewKind === null &&
      !campfireSystem.isCooking
    ) {
      if (fishingSystem.isActive) {
        if (fishingSystem.isBiting) {
          if (fishingSystem.beginReelIn()) {
            soundSystem.playFishingReelStart();
            lastPromptIdSent = null;
            lastPromptTextSent = null;
            touchControls.setInteractPrompt(null);
          }
        } else if (!fishingSystem.isReeling) {
          cancelActiveFishing(true, true);
          touchControls.setInteractPrompt(null);
        }
      } else if (isPilotingBoat) {
        if (nearestFishingSpot !== null) {
          startFishingCast(nearestFishingSpot);
        } else {
          disembarkBoat();
        }
      } else if (isDrivingRover) {
        exitRover();
      } else if (player.isSeated) {
        if (nearestFishingSpot !== null) {
          startFishingCast(nearestFishingSpot);
        } else {
          player.standUp(islandWorld.collisionWorld);
          lastPromptIdSent = null;
          lastPromptTextSent = null;
          touchControls.setInteractPrompt(null);
        }
      } else if (nearestMissionInteract !== null) {
        const missionTarget = nearestMissionInteract;
        switch (missionTarget.action) {
          case 'collect_fuse': {
            if (missionTarget.fuseId) {
              const fuseResult = survivalState.collectRelayFuse(missionTarget.fuseId);
              if (fuseResult.isNew) {
                soundSystem.playFusePickupChime(fuseResult.totalCollected);
                missionSystem.syncFromState(
                  survivalState.missionStage,
                  survivalState.collectedFuseIds,
                  survivalState.rescueCompleted,
                );
                syncMissionUi();
                if (fuseResult.stageAdvanced) {
                  survivalModal.showToast(
                    '⚡ ALL 3 RELAY FUSES COLLECTED — HEAD TO TOWN SUBSTATION!',
                    { celebration: true, durationMs: 4200 },
                  );
                } else {
                  survivalModal.showToast(
                    `⚡ Relay Fuse Collected (${fuseResult.totalCollected}/3)`,
                  );
                }
              }
            }
            break;
          }
          case 'restore_power': {
            if (survivalState.advanceMissionStage(3)) {
              soundSystem.playSubstationPowerUp();
              islandWorld.setPowerRestored(true, false);
              missionSystem.syncFromState(
                survivalState.missionStage,
                survivalState.collectedFuseIds,
                survivalState.rescueCompleted,
              );
              syncMissionUi();
              survivalModal.showToast(
                '⚡ TOWN SUBSTATION ONLINE — POWER RESTORED TO TENGAH TOWN!',
                { celebration: true, durationMs: 4500 },
              );
            }
            break;
          }
          case 'calibrate_lighthouse': {
            if (survivalState.advanceMissionStage(4)) {
              soundSystem.playLighthouseCalibrate();
              islandWorld.setLighthouseCalibrated(true, false);
              missionSystem.syncFromState(
                survivalState.missionStage,
                survivalState.collectedFuseIds,
                survivalState.rescueCompleted,
              );
              syncMissionUi();
              survivalModal.showToast(
                '🗼 LIGHTHOUSE OPTICAL RELAY LOCKED — HEAD TO RADIO WATCHTOWER!',
                { celebration: true, durationMs: 4500 },
              );
            }
            break;
          }
          case 'transmit_rescue': {
            if (survivalState.advanceMissionStage(5)) {
              soundSystem.playWatchtowerRescueTransmit();
              islandWorld.setWatchtowerTransmitting(true);
              islandWorld.triggerRescueFerryArrival();
              missionSystem.syncFromState(
                survivalState.missionStage,
                survivalState.collectedFuseIds,
                survivalState.rescueCompleted,
              );
              syncMissionUi();
              survivalModal.showToast(
                '📡 ALL-CLEAR TRANSMITTED — MV MERLION APPROACHING HARBOR PIER!',
                { celebration: true, durationMs: 5000 },
              );
            }
            break;
          }
          case 'board_ferry': {
            soundSystem.playRescueCompleteFanfare();
            survivalState.markRescueCompleted();
            missionSystem.syncFromState(
              survivalState.missionStage,
              survivalState.collectedFuseIds,
              survivalState.rescueCompleted,
            );
            syncMissionUi();
            rescueModal.open({
              zonesDiscovered: survivalState.getDiscoveredNamedZoneCount(),
              zonesTotal: ISLAND_POIS.length,
              notesRead: survivalState.getReadNoteCount(),
              notesTotal: LORE_NOTES.length,
              suppliesScavenged: survivalState.getScavengedSupplyCount(),
              suppliesTotal: TOTAL_SUPPLY_PICKUPS,
            });
            syncGameplayPaused();
            break;
          }
          case 'inspect_locked': {
            soundSystem.playLockedBuzz();
            survivalModal.showToast(
              missionTarget.lockedMessage ??
                '⚡ Terminal offline — follow the active mission objective.',
              { durationMs: 3000 },
            );
            break;
          }
        }

        if (missionTarget.action !== 'inspect_locked') {
          player.triggerInteractAnimation();
          nearestMissionInteract = null;
          lastPromptIdSent = null;
          lastPromptTextSent = null;
          touchControls.setInteractPrompt(null);
        }
      } else if (nearestStructureInteract !== null) {
        const structTarget = nearestStructureInteract;
        switch (structTarget.action) {
          case 'pickup_bunker_keycard': {
            if (survivalState.collectBunkerKeycard()) {
              islandWorld.setBunkerKeycardVisible(false);
              player.triggerInteractAnimation();
              soundSystem.playKeycardPickup();
              syncStructureMarkersUi();
              survivalModal.showToast(
                '🔑 Bunker Keycard Collected — Signal Bunker marked near Watchtower Ridge!',
                { celebration: true, durationMs: 4200 },
              );
            }
            break;
          }
          case 'toggle_safehouse_lights': {
            const lightsOn = survivalState.toggleSafehouseLights();
            islandWorld.setSafehouseLightsOn(lightsOn, false);
            player.triggerInteractAnimation();
            soundSystem.playLightSwitchClick();
            survivalModal.showToast(
              lightsOn ? '💡 Safehouse Lights: ON' : '💡 Safehouse Lights: OFF',
              { durationMs: 2000 },
            );
            break;
          }
          case 'sleep_safehouse_bed': {
            performSleepUntilMorning('🛏️ Resting in Guesthouse Safehouse…');
            break;
          }
          case 'bunker_door_locked': {
            soundSystem.playLockedBuzz();
            survivalModal.showToast(
              '🔒 Blast Door Sealed — Collect the Bunker Keycard from WEST GUESTHOUSE in Town.',
              { durationMs: 3200 },
            );
            break;
          }
          case 'unlock_bunker_door': {
            if (survivalState.unlockSignalBunker()) {
              islandWorld.setSignalBunkerUnlocked(true, false);
              player.triggerInteractAnimation();
              soundSystem.playBlastDoorHydraulicOpen();
              syncStructureMarkersUi();
              survivalModal.showToast(
                '🔓 Hydraulic Seal Released — Hillside Signal Bunker Unlocked!',
                { celebration: true, durationMs: 4400 },
              );
            }
            break;
          }
          case 'read_bunker_archive': {
            survivalState.markBunkerArchiveRead();
            player.triggerInteractAnimation();
            soundSystem.playNoteChime();
            survivalModal.openClassifiedDossier(CLASSIFIED_BUNKER_DOSSIER, false);
            break;
          }
          case 'rest_clinic_bed': {
            const didRecover = survivalState.restAndRecoverAtClinic();
            player.triggerInteractAnimation();
            soundSystem.playConsumeChime('medkit');
            syncHudSurvivalBars(true);
            survivalModal.showToast(
              didRecover
                ? '🏥 Rested at Tengah Clinic — Full Energy & Stamina restored!'
                : '🏥 Rested on Exam Bed — Energy & Stamina already at 100%!',
              { celebration: didRecover, durationMs: 3000 },
            );
            break;
          }
          case 'read_clinic_log': {
            survivalState.markClinicLogRead();
            player.triggerInteractAnimation();
            soundSystem.playNoteChime();
            survivalModal.openClinicMedicalLog(CLINIC_MEDICAL_LOG, false);
            break;
          }
        }

        if (structTarget.action !== 'bunker_door_locked') {
          nearestStructureInteract = null;
          lastPromptIdSent = null;
          lastPromptTextSent = null;
          touchControls.setInteractPrompt(null);
        }
      } else if (nearestInteractable !== null) {
        const target = nearestInteractable;
        player.triggerInteractAnimation();
        const result = survivalState.collectPickup(target);
        scavengeSystem.markCollected(target.id);

        if (result.loreNote) {
          soundSystem.playNoteChime();
          syncBagHud();
          const readCount = survivalState.getReadNoteCount();
          survivalModal.openLoreNote(result.loreNote, readCount);
          if (result.isNew && readCount === LORE_NOTES.length) {
            survivalModal.showToast(
              '📡 ALL 6 ISLAND LOGS RECOVERED — MYSTERY SOLVED!',
              { celebration: true, durationMs: 4800 },
            );
          }
        } else if (target.kind !== 'lore') {
          const meta = CONSUMABLE_META[target.kind];
          soundSystem.playPickupChime();
          syncBagHud();
          survivalModal.showToast(`${meta.icon} +1 ${meta.name}`);
        }

        nearestInteractable = null;
        lastPromptIdSent = null;
        lastPromptTextSent = null;
        touchControls.setInteractPrompt(null);
      } else if (nearestCampfireInteract !== null) {
        const campTarget = nearestCampfireInteract;
        switch (campTarget.action) {
          case 'gather_material': {
            if (campTarget.materialId && campTarget.materialKind) {
              if (
                survivalState.collectCraftingMaterial(
                  campTarget.materialId,
                  campTarget.materialKind,
                )
              ) {
                campfireSystem.markMaterialGathered(campTarget.materialId);
                player.triggerInteractAnimation();
                soundSystem.playPickupChime();
                syncBagHud();
                const meta = CRAFTING_MATERIAL_META[campTarget.materialKind];
                survivalModal.showToast(`${meta.icon} +1 ${meta.name}`);
              }
            }
            nearestCampfireInteract = null;
            lastPromptIdSent = null;
            lastPromptTextSent = null;
            touchControls.setInteractPrompt(null);
            break;
          }
          case 'light_firepit': {
            if (survivalState.lightShipwreckPit()) {
              campfireSystem.setShipwreckPitLit(true);
              player.triggerInteractAnimation();
              soundSystem.playCampfireIgnite();
              syncBagHud();
              syncCampfireUi();
              survivalModal.showToast('🔥 Shipwreck Cove Firepit Lit!', {
                celebration: true,
                durationMs: 2600,
              });
            }
            nearestCampfireInteract = null;
            lastPromptIdSent = null;
            lastPromptTextSent = null;
            touchControls.setInteractPrompt(null);
            break;
          }
          case 'inspect_unlit_firepit': {
            soundSystem.playLockedBuzz();
            survivalModal.showToast(
              '🪵 Gather 1 Driftwood + 1 Flint Stone on the beach to light this firepit.',
              { durationMs: 2800 },
            );
            break;
          }
          case 'open_campfire': {
            cancelPlacementPreview(false);
            activeCampfireSlotIndex = campTarget.slotIndex ?? 0;
            campfireModal.open('campfire', survivalState, activeCampfireSlotIndex >= 1);
            syncGameplayPaused();
            nearestCampfireInteract = null;
            lastPromptIdSent = null;
            lastPromptTextSent = null;
            touchControls.setInteractPrompt(null);
            break;
          }
          case 'open_cot': {
            cancelPlacementPreview(false);
            activeCampfireSlotIndex = -1;
            campfireModal.open('cot', survivalState);
            syncGameplayPaused();
            nearestCampfireInteract = null;
            lastPromptIdSent = null;
            lastPromptTextSent = null;
            touchControls.setInteractPrompt(null);
            break;
          }
        }
      } else if (nearestBoatBoardReady && coastalBoat) {
        boardBoat();
      } else if (nearestRoverBoardReady && islandRover) {
        boardRover();
      } else if (nearestSeatAnchor !== null) {
        const seatTarget = nearestSeatAnchor;
        player.sitAt(seatTarget);
        if (thirdPersonCamera?.isFirstPerson()) {
          thirdPersonCamera.alignLookToEntityYaw(seatTarget.yaw, 0.04);
        }
        nearestSeatAnchor = null;
        lastPromptIdSent = null;
        lastPromptTextSent = null;
        touchControls.setInteractPrompt(null);
        survivalModal.showToast(
          `🪑 Seated (${seatTarget.label}) — Move or Jump to stand`,
          { durationMs: 2200 },
        );
      } else if (nearestFishingSpot !== null) {
        startFishingCast(nearestFishingSpot);
      }
    }

    if (fishingSystem.isActive) {
      const fishEvent = fishingSystem.stepSimulation(deltaSeconds);
      if (fishEvent === 'nibble') {
        soundSystem.playFishingNibble();
      } else if (fishEvent === 'bite') {
        soundSystem.playFishingBiteAlert();
      } else if (fishEvent === 'escaped') {
        player.setFishingState(false);
        soundSystem.playFishingReelCancel();
        survivalModal.showToast('🌊 The fish slipped away…', { durationMs: 1800 });
        lastPromptIdSent = null;
        lastPromptTextSent = null;
      } else if (fishEvent === 'caught') {
        completeReelCatch(fishingSystem.consumeCompletedCatch());
      }
    }

    if (fishingSystem.isActive) {
      if (player.isSeated) {
        const seatId = player.getActiveSeatId();
        if (seatId !== null && seatId.startsWith('campfire_log_')) {
          player.faceSeatedYawSmooth(fishingSystem.castYaw, deltaSeconds);
        }
      } else if (!isPilotingBoat && !(thirdPersonCamera?.isFirstPerson() ?? false)) {
        player.faceYawSmooth(fishingSystem.castYaw, deltaSeconds);
      }
      player.setFishingState(
        true,
        fishingSystem.animPhase,
        fishingSystem.phaseProgress,
        fishingSystem.bitePull,
        computeFishingRelYaw(),
      );
    } else {
      player.setFishingState(false);
    }

    const atmBefore = islandWorld.getAtmosphereState();
    const camYaw = thirdPersonCamera ? thirdPersonCamera.yaw : 0;
    const camPitch = thirdPersonCamera ? thirdPersonCamera.pitch : 0.25;
    const nightFactor = atmBefore ? atmBefore.nightFactor : 0.08;

    coastalBoat?.update(
      deltaSeconds,
      elapsedSeconds,
      anyModalOpen || photoModeActive ? null : frameInput,
      isPilotingBoat,
      islandWorld.collisionWorld,
      ferryPoseRef,
      boatUpdateScratch,
    );
    islandRover?.update(
      deltaSeconds,
      anyModalOpen || photoModeActive ? null : frameInput,
      isDrivingRover,
      islandWorld.collisionWorld,
      nightFactor,
      roverUpdateScratch,
    );

    if (isPilotingBoat && coastalBoat) {
      islandRover?.setHeadlampGlow(0);
      islandRover?.setFirstPersonInterior(false);
      soundSystem.updateRoverMotor(false, 0, false);

      coastalBoat.getSeatWorldPosition(boatSeatScratch);
      player.updateSeatedInBoat(
        deltaSeconds,
        elapsedSeconds,
        boatSeatScratch,
        coastalBoat.yaw,
        coastalBoat.pitch,
        coastalBoat.roll,
        coastalBoat.steerVisual,
        frameInput.torchToggleQueued,
      );

      coastalBoat.getBowLampWorldPose(boatBowOriginScratch, boatBowForwardScratch);
      const bowPower = player.torch.updateFromExternalMount(
        deltaSeconds,
        boatBowOriginScratch,
        boatBowForwardScratch,
        nightFactor,
        1.0,
      );
      coastalBoat.setBowLampGlow(bowPower);

      soundSystem.updateBoatEngine(
        !anyModalOpen && !photoModeActive,
        boatUpdateScratch.speedNorm,
        boatUpdateScratch.boosting,
      );
      if (boatUpdateScratch.hullBumpIntensity > 0) {
        soundSystem.playBoatHullBump(boatUpdateScratch.hullBumpIntensity);
      }

      if (!anyModalOpen && !photoModeActive) {
        survivalUpdateScratch.isSprinting = false;
        survivalUpdateScratch.isMoving = Math.abs(boatUpdateScratch.speed) > 0.35;
        survivalUpdateScratch.isSwimming = false;
        survivalUpdateScratch.isSeated = false;
        survivalUpdateScratch.torchOn = false;
        survivalUpdateScratch.playerX = player.position.x;
        survivalUpdateScratch.playerZ = player.position.z;
        survivalUpdateScratch.playerYaw = coastalBoat.yaw;
        survivalUpdateScratch.boatX = coastalBoat.position.x;
        survivalUpdateScratch.boatZ = coastalBoat.position.z;
        survivalUpdateScratch.boatYaw = coastalBoat.yaw;
        if (islandRover) {
          survivalUpdateScratch.roverX = islandRover.position.x;
          survivalUpdateScratch.roverZ = islandRover.position.z;
          survivalUpdateScratch.roverYaw = islandRover.yaw;
        }
        survivalUpdateScratch.timePreset = islandWorld.getTimePreset();
        survivalUpdateScratch.timeOfDay = atmBefore ? atmBefore.timeOfDay : 0.5;
        survivalState.update(deltaSeconds, survivalUpdateScratch);
      }

      boatFollowScratch.active = true;
      boatFollowScratch.boatYaw = coastalBoat.yaw;
      boatFollowScratch.forwardSpeed = boatUpdateScratch.speed;
      boatFollowScratch.distanceOffset = 1.9;
      boatFollowScratch.pivotYOffset = 0.12;
      fpContextScratch.isSwimming = false;
      fpContextScratch.waterSurfaceY = 0;
      fpContextScratch.isSeated = false;
      fpContextScratch.isInVehicle = true;
      fpContextScratch.vehicleEyePos = coastalBoat.getCockpitEyeWorldPosition(boatCockpitEyeScratch);
      fpContextScratch.vehicleYaw = coastalBoat.yaw;
      fpContextScratch.horizSpeed = 0;
      fpContextScratch.isSprinting = false;
      fpContextScratch.isGrounded = false;
      fpContextScratch.elapsedSeconds = elapsedSeconds;
      thirdPersonCamera?.update(
        deltaSeconds,
        coastalBoat.position,
        null,
        islandWorld.collisionWorld,
        boatFollowScratch,
        fpContextScratch,
      );
      player.setBodyVisible(!(thirdPersonCamera?.shouldHidePlayerBody() ?? false));
      player.torch.setFirstPersonMeshVisible(false);
      islandWorld.update(deltaSeconds, elapsedSeconds, coastalBoat.position);
    } else if (isDrivingRover && islandRover) {
      coastalBoat?.setBowLampGlow(0);
      soundSystem.updateBoatEngine(false, 0, false);

      islandRover.getSeatWorldPosition(roverSeatScratch);
      player.updateSeatedInBoat(
        deltaSeconds,
        elapsedSeconds,
        roverSeatScratch,
        islandRover.yaw,
        islandRover.pitch,
        islandRover.roll,
        islandRover.steerVisual,
        frameInput.torchToggleQueued,
      );

      islandRover.getHeadlampWorldPose(roverLampOriginScratch, roverLampForwardScratch);
      const lampPower = player.torch.updateFromExternalMount(
        deltaSeconds,
        roverLampOriginScratch,
        roverLampForwardScratch,
        nightFactor,
        1.0,
      );
      islandRover.setHeadlampGlow(lampPower);

      soundSystem.updateRoverMotor(
        !anyModalOpen && !photoModeActive,
        roverUpdateScratch.speedNorm,
        roverUpdateScratch.boosting,
      );
      if (roverUpdateScratch.bumpIntensity > 0) {
        soundSystem.playRoverBump(roverUpdateScratch.bumpIntensity);
      }
      if (
        roverUpdateScratch.waterBlocked &&
        roverWaterToastCooldown <= 0 &&
        !anyModalOpen &&
        !photoModeActive
      ) {
        roverWaterToastCooldown = 2.6;
        survivalModal.showToast('🌊 Shallow water limit — Rover stopped', {
          durationMs: 2200,
        });
      }

      if (!anyModalOpen && !photoModeActive) {
        survivalUpdateScratch.isSprinting = false;
        survivalUpdateScratch.isMoving = Math.abs(roverUpdateScratch.speed) > 0.35;
        survivalUpdateScratch.isSwimming = false;
        survivalUpdateScratch.isSeated = false;
        survivalUpdateScratch.torchOn = false;
        survivalUpdateScratch.playerX = player.position.x;
        survivalUpdateScratch.playerZ = player.position.z;
        survivalUpdateScratch.playerYaw = islandRover.yaw;
        if (coastalBoat) {
          survivalUpdateScratch.boatX = coastalBoat.position.x;
          survivalUpdateScratch.boatZ = coastalBoat.position.z;
          survivalUpdateScratch.boatYaw = coastalBoat.yaw;
        }
        survivalUpdateScratch.roverX = islandRover.position.x;
        survivalUpdateScratch.roverZ = islandRover.position.z;
        survivalUpdateScratch.roverYaw = islandRover.yaw;
        survivalUpdateScratch.timePreset = islandWorld.getTimePreset();
        survivalUpdateScratch.timeOfDay = atmBefore ? atmBefore.timeOfDay : 0.5;
        survivalState.update(deltaSeconds, survivalUpdateScratch);
      }

      boatFollowScratch.active = true;
      boatFollowScratch.boatYaw = islandRover.yaw;
      boatFollowScratch.forwardSpeed = roverUpdateScratch.speed;
      boatFollowScratch.distanceOffset = 1.45;
      boatFollowScratch.pivotYOffset = 0.25;
      fpContextScratch.isSwimming = false;
      fpContextScratch.waterSurfaceY = 0;
      fpContextScratch.isSeated = false;
      fpContextScratch.isInVehicle = true;
      fpContextScratch.vehicleEyePos = islandRover.getCockpitEyeWorldPosition(roverCockpitEyeScratch);
      fpContextScratch.vehicleYaw = islandRover.yaw;
      fpContextScratch.horizSpeed = 0;
      fpContextScratch.isSprinting = false;
      fpContextScratch.isGrounded = false;
      fpContextScratch.elapsedSeconds = elapsedSeconds;
      thirdPersonCamera?.update(
        deltaSeconds,
        islandRover.position,
        null,
        islandWorld.collisionWorld,
        boatFollowScratch,
        fpContextScratch,
      );
      const hideRoverDriver = thirdPersonCamera?.shouldHidePlayerBody() ?? false;
      player.setBodyVisible(!hideRoverDriver);
      islandRover.setFirstPersonInterior(hideRoverDriver);
      player.torch.setFirstPersonMeshVisible(false);
      islandWorld.update(deltaSeconds, elapsedSeconds, islandRover.position);
    } else {
      coastalBoat?.setBowLampGlow(0);
      soundSystem.updateBoatEngine(false, 0, false);
      islandRover?.setHeadlampGlow(0);
      islandRover?.setFirstPersonInterior(false);
      soundSystem.updateRoverMotor(false, 0, false);

      const isFirstPerson = thirdPersonCamera?.isFirstPerson() ?? false;
      if (campfireSystem.isCooking) {
        player.setCookingState(true, campfireSystem.cookingProgress);
      } else {
        player.setCookingState(false, 0);
      }
      player.update(
        deltaSeconds,
        elapsedSeconds,
        frameInput,
        camYaw,
        camPitch,
        nightFactor,
        islandWorld.collisionWorld,
        survivalState.canSprint(),
        survivalState.torchBattery / 100,
        isFirstPerson,
      );

      if (campfireSystem.isCooking) {
        if (!player.isSeated || anyModalOpen || photoModeActive) {
          cancelActiveCooking(false);
        } else {
          const cookKindNow = campfireSystem.cookingKind;
          const cookStatus = campfireSystem.stepCooking(deltaSeconds);
          if (cookStatus === 'sizzle') {
            soundSystem.playCookSizzleTick();
          } else if (cookStatus === 'done') {
            player.setCookingState(false, 0);
            touchControls.setCookingBarState(false);
            const result =
              cookKindNow === 'fish'
                ? survivalState.grillRawFish()
                : survivalState.cookOrWarmAtCampfire();
            soundSystem.playCookSizzleChime();
            syncBagHud();
            syncHudSurvivalBars(true);
            survivalModal.refreshIfOpen(survivalState);
            survivalModal.showToast(result.feedback, {
              celebration: cookKindNow === 'fish' && result.ok,
              durationMs: 2800,
            });
          } else {
            player.setCookingState(true, campfireSystem.cookingProgress);
            touchControls.setCookingBarState(
              true,
              campfireSystem.cookingLabel,
              campfireSystem.cookingProgress,
            );
          }
        }
      }

      if (islandRover && !player.isSeated) {
        islandRover.resolvePlayerCollision(player.position, 0.42);
        player.mesh.root.position.copy(player.position);
      }

      if (!anyModalOpen && !photoModeActive) {
        survivalUpdateScratch.isSprinting = player.isActuallySprinting;
        survivalUpdateScratch.isMoving = player.horizontalSpeed > 0.35;
        survivalUpdateScratch.isSwimming = player.isSwimming;
        survivalUpdateScratch.isSeated = player.isSeated;
        survivalUpdateScratch.torchOn = player.isTorchEnabled();
        survivalUpdateScratch.playerX = player.position.x;
        survivalUpdateScratch.playerZ = player.position.z;
        survivalUpdateScratch.playerYaw = player.getYaw();
        if (coastalBoat) {
          survivalUpdateScratch.boatX = coastalBoat.position.x;
          survivalUpdateScratch.boatZ = coastalBoat.position.z;
          survivalUpdateScratch.boatYaw = coastalBoat.yaw;
        }
        if (islandRover) {
          survivalUpdateScratch.roverX = islandRover.position.x;
          survivalUpdateScratch.roverZ = islandRover.position.z;
          survivalUpdateScratch.roverYaw = islandRover.yaw;
        }
        survivalUpdateScratch.timePreset = islandWorld.getTimePreset();
        survivalUpdateScratch.timeOfDay = atmBefore ? atmBefore.timeOfDay : 0.5;
        survivalState.update(deltaSeconds, survivalUpdateScratch);
      }

      boatFollowScratch.active = false;
      boatFollowScratch.distanceOffset = undefined;
      boatFollowScratch.pivotYOffset = undefined;
      fpContextScratch.isSwimming = player.isSwimming;
      fpContextScratch.waterSurfaceY = player.isSwimming
        ? getOceanWaveHeight(player.position.x, player.position.z, elapsedSeconds)
        : 0;
      fpContextScratch.isSeated = player.isSeated;
      fpContextScratch.seatedEyeY = player.getSeatedEyeY();
      fpContextScratch.isInVehicle = false;
      fpContextScratch.vehicleEyePos = null;
      fpContextScratch.horizSpeed = player.horizontalSpeed;
      fpContextScratch.isSprinting = player.isActuallySprinting;
      fpContextScratch.isGrounded = player.isGroundedState;
      fpContextScratch.elapsedSeconds = elapsedSeconds;
      thirdPersonCamera?.update(
        deltaSeconds,
        player.position,
        null,
        islandWorld.collisionWorld,
        boatFollowScratch,
        fpContextScratch,
      );
      const hideBody = thirdPersonCamera?.shouldHidePlayerBody() ?? false;
      player.setBodyVisible(!hideBody);
      if (thirdPersonCamera && activeCamera && isFirstPerson) {
        player.updateFirstPersonTorch(
          deltaSeconds,
          elapsedSeconds,
          activeCamera,
          nightFactor,
          survivalState.torchBattery / 100,
          thirdPersonCamera.isBinocularsActive() || !hideBody,
        );
      } else {
        player.torch.setFirstPersonMeshVisible(false);
      }
      islandWorld.update(deltaSeconds, elapsedSeconds, player.position);
    }

    const isFirstPersonView = thirdPersonCamera?.shouldHidePlayerBody() ?? false;
    fishingSystem.updateVisuals(
      deltaSeconds,
      elapsedSeconds,
      activeCamera,
      isFirstPersonView,
      fishingSystem.isActive ? computeFishingRelYaw() : 0,
      player.position,
      player.isSeated,
    );
    campfireSystem.updateCookingVisuals(
      deltaSeconds,
      elapsedSeconds,
      player.mesh.torchMount,
      activeCamera,
      isFirstPersonView,
    );

    if (frameInput.torchToggleQueued && !player.isSeated) {
      const torchEnabled = player.isTorchEnabled();
      soundSystem.playTorchClick(torchEnabled);
      survivalState.setTorchOn(torchEnabled);
    }

    const hitOffshoreCurrent = isPilotingBoat
      ? boatUpdateScratch.offshoreCurrent
      : player.consumeOffshoreCurrentWarning();
    if (hitOffshoreCurrent && offshoreToastCooldown <= 0 && !anyModalOpen && !photoModeActive) {
      offshoreToastCooldown = 4.5;
      survivalModal.showToast('🌊 Strong offshore current', { durationMs: 2200 });
    }

    const ferryDocked = islandWorld.isRescueFerryDocked();
    if (ferryDocked && !wasFerryDocked) {
      wasFerryDocked = true;
      lastPromptIdSent = null;
      lastPromptTextSent = null;
      soundSystem.playDistantShipHorn();
      syncMissionUi();
      survivalModal.showToast(
        '🛳️ MV MERLION DOCKED AT HARBOR PIER — READY TO BOARD!',
        { celebration: true, durationMs: 5000 },
      );
    }

    const nearbyScavenge = scavengeSystem.update(elapsedSeconds, player.position);
    const nearbyMission = missionSystem.update(
      deltaSeconds,
      elapsedSeconds,
      player.position,
      ferryDocked,
    );
    const nearbyCampfire = campfireSystem.update(
      deltaSeconds,
      elapsedSeconds,
      player.position,
      nightFactor,
      survivalState.materials.driftwood,
      survivalState.materials.flint,
    );
    const structureCheck = safehouseBunkerSystem.update(
      player.position,
      survivalState,
    );
    if (structureCheck.newlyDiscoveredBunker) {
      survivalState.markBunkerDiscovered();
      soundSystem.playNoteChime();
      syncStructureMarkersUi();
      survivalModal.showToast(
        survivalState.hasBunkerKeycard
          ? '🔓 Discovered: Hillside Signal Bunker — Use Keycard to Unseal'
          : '🔐 Discovered: Hillside Signal Bunker (Locked)',
        { durationMs: 3200 },
      );
    }
    const nearbyStructure = structureCheck.interact;
    if (placementPreviewKind !== null) {
      if (
        anyModalOpen ||
        photoModeActive ||
        isPilotingBoat ||
        isDrivingRover ||
        survivalModal.isOpen ||
        worldMapModal.isOpen ||
        titleScreen.isSettingsOpen ||
        rescueModal.isOpen ||
        campfireModal.isOpen ||
        campfireModal.isSleeping
      ) {
        cancelPlacementPreview(false);
      } else {
        lastPlacementCheck = campfireSystem.updatePlacementPreview(
          elapsedSeconds,
          player.position,
          camYaw,
          player.isSwimming,
          isPilotingBoat || isDrivingRover,
          survivalState.placedCampfires.length,
          survivalState.placedTorches.length,
          survivalState.materials.driftwood,
          survivalState.materials.flint,
        );
        const previewLabel =
          placementPreviewKind === 'campfire' ? '🔥 Place Campfire' : '🎋 Place Trail Torch';
        touchControls.setPlacementBarState(
          true,
          previewLabel,
          lastPlacementCheck?.canPlace ?? false,
          lastPlacementCheck?.reason ?? '',
        );
      }
    }
    const inBoatBoardRange =
      !isPilotingBoat &&
      !isDrivingRover &&
      coastalBoat !== null &&
      coastalBoat.isPlayerInBoardRange(player.position);
    const inRoverBoardRange =
      !isDrivingRover &&
      !isPilotingBoat &&
      islandRover !== null &&
      islandRover.isPlayerInBoardRange(player.position);
    const nearbySeat =
      !isPilotingBoat && !isDrivingRover && !player.isSeated && !player.isSwimming
        ? seatSystem.findNearestSeat(
            player.position.x,
            player.position.y,
            player.position.z,
          )
        : null;

    nearestMissionInteract = null;
    nearestStructureInteract = null;
    nearestInteractable = null;
    nearestCampfireInteract = null;
    nearestBoatBoardReady = false;
    nearestRoverBoardReady = false;
    nearestSeatAnchor = null;
    nearestFishingSpot = null;

    if (
      !(
        anyModalOpen ||
        photoModeActive ||
        isPilotingBoat ||
        isDrivingRover ||
        player.isSeated ||
        placementPreviewKind !== null ||
        fishingSystem.isActive ||
        campfireSystem.isCooking
      )
    ) {
      if (nearbyMission !== null && nearbyMission.action !== 'inspect_locked') {
        nearestMissionInteract = nearbyMission;
      } else if (
        nearbyStructure !== null &&
        nearbyStructure.action !== 'bunker_door_locked'
      ) {
        nearestStructureInteract = nearbyStructure;
      } else if (nearbyScavenge !== null) {
        nearestInteractable = nearbyScavenge;
      } else if (nearbyCampfire !== null) {
        nearestCampfireInteract = nearbyCampfire;
      } else if (nearbyStructure !== null) {
        nearestStructureInteract = nearbyStructure;
      } else if (inBoatBoardRange) {
        nearestBoatBoardReady = true;
      } else if (inRoverBoardRange) {
        nearestRoverBoardReady = true;
      } else if (nearbySeat !== null) {
        nearestSeatAnchor = nearbySeat;
      } else if (nearbyMission !== null) {
        nearestMissionInteract = nearbyMission;
      } else if (survivalState.hasFishingRod && !player.isSwimming) {
        nearestFishingSpot = fishingSystem.evaluateSpot(
          player.position,
          camYaw,
          false,
          0,
          elapsedSeconds,
        );
      }
    } else if (
      isPilotingBoat &&
      coastalBoat !== null &&
      survivalState.hasFishingRod &&
      !fishingSystem.isActive &&
      !campfireSystem.isCooking &&
      !anyModalOpen &&
      !photoModeActive &&
      placementPreviewKind === null
    ) {
      nearestFishingSpot = fishingSystem.evaluateSpot(
        coastalBoat.position,
        camYaw,
        true,
        coastalBoat.speed,
        elapsedSeconds,
      );
    } else if (
      player.isSeated &&
      survivalState.hasFishingRod &&
      !fishingSystem.isActive &&
      !campfireSystem.isCooking &&
      !anyModalOpen &&
      !photoModeActive &&
      placementPreviewKind === null
    ) {
      nearestFishingSpot = fishingSystem.evaluateSeatedSpot(
        player.position,
        player.getActiveSeatYaw(),
        camYaw,
        elapsedSeconds,
      );
    }

    const nextPromptId =
      anyModalOpen ||
      photoModeActive ||
      placementPreviewKind !== null ||
      campfireSystem.isCooking ||
      fishingSystem.isReeling
        ? null
        : fishingSystem.isActive
          ? fishingSystem.isBiting
            ? 'fishing_bite'
            : 'fishing_waiting'
          : isPilotingBoat
            ? nearestFishingSpot
              ? 'fishing_cast'
              : 'boat_disembark'
            : isDrivingRover
              ? 'rover_exit'
              : player.isSeated
                ? nearestFishingSpot
                  ? 'fishing_cast'
                  : 'seat_stand'
                : nearestMissionInteract
                  ? nearestMissionInteract.id
                  : nearestStructureInteract
                    ? nearestStructureInteract.id
                    : nearestInteractable
                      ? nearestInteractable.id
                      : nearestCampfireInteract
                        ? nearestCampfireInteract.id
                        : nearestBoatBoardReady
                          ? 'boat_board'
                          : nearestRoverBoardReady
                            ? 'rover_board'
                            : nearestSeatAnchor
                              ? nearestSeatAnchor.id
                              : nearestFishingSpot
                                ? 'fishing_cast'
                                : null;
    const nextPromptText =
      anyModalOpen ||
      photoModeActive ||
      placementPreviewKind !== null ||
      campfireSystem.isCooking ||
      fishingSystem.isReeling
        ? null
        : fishingSystem.isActive
          ? fishingSystem.isBiting
            ? '🐟 Reel In!'
            : '🎣 Reel In'
          : isPilotingBoat
            ? nearestFishingSpot
              ? '🎣 Cast Line'
              : 'Disembark'
            : isDrivingRover
              ? islandRover?.canExitSafely()
                ? 'Exit Rover'
                : 'Slow to Exit'
              : player.isSeated
                ? nearestFishingSpot
                  ? '🎣 Cast Line'
                  : 'Stand Up'
                : nearestMissionInteract
                  ? nearestMissionInteract.promptText
                  : nearestStructureInteract
                    ? nearestStructureInteract.promptText
                    : nearestInteractable
                      ? nearestInteractable.kind === 'lore'
                        ? 'Read Note'
                        : nearestInteractable.label
                      : nearestCampfireInteract
                        ? nearestCampfireInteract.promptText
                        : nearestBoatBoardReady
                          ? 'Board Skiff'
                          : nearestRoverBoardReady
                            ? 'Drive Rover'
                            : nearestSeatAnchor
                              ? `🪑 Sit (${nearestSeatAnchor.label})`
                              : nearestFishingSpot
                                ? '🎣 Cast Line'
                                : null;

    if (nextPromptId !== lastPromptIdSent || nextPromptText !== lastPromptTextSent) {
      lastPromptIdSent = nextPromptId;
      lastPromptTextSent = nextPromptText;
      if (
        (nextPromptId === 'fishing_bite' ||
          nextPromptId === 'fishing_waiting' ||
          nextPromptId === 'fishing_cast') &&
        nextPromptText !== null
      ) {
        interactPromptScratch.id = nextPromptId;
        interactPromptScratch.isNote = false;
        interactPromptScratch.isMission = false;
        interactPromptScratch.isBoat = false;
        interactPromptScratch.isRover = false;
        interactPromptScratch.isCampfire = false;
        interactPromptScratch.isFishing = true;
        interactPromptScratch.isFishingBite = nextPromptId === 'fishing_bite';
        interactPromptScratch.text = nextPromptText;
        touchControls.setInteractPrompt(interactPromptScratch);
      } else if (nextPromptId === 'boat_disembark' && nextPromptText !== null) {
        interactPromptScratch.id = 'boat_disembark';
        interactPromptScratch.isNote = false;
        interactPromptScratch.isMission = false;
        interactPromptScratch.isBoat = true;
        interactPromptScratch.isRover = false;
        interactPromptScratch.isCampfire = false;
        interactPromptScratch.isFishing = false;
        interactPromptScratch.isFishingBite = false;
        interactPromptScratch.text = nextPromptText;
        touchControls.setInteractPrompt(interactPromptScratch);
      } else if (nextPromptId === 'rover_exit' && nextPromptText !== null) {
        interactPromptScratch.id = 'rover_exit';
        interactPromptScratch.isNote = false;
        interactPromptScratch.isMission = false;
        interactPromptScratch.isBoat = false;
        interactPromptScratch.isRover = true;
        interactPromptScratch.isCampfire = false;
        interactPromptScratch.isFishing = false;
        interactPromptScratch.isFishingBite = false;
        interactPromptScratch.text = nextPromptText;
        touchControls.setInteractPrompt(interactPromptScratch);
      } else if (nextPromptId === 'seat_stand' && nextPromptText !== null) {
        interactPromptScratch.id = 'seat_stand';
        interactPromptScratch.isNote = false;
        interactPromptScratch.isMission = false;
        interactPromptScratch.isBoat = false;
        interactPromptScratch.isRover = false;
        interactPromptScratch.isCampfire = false;
        interactPromptScratch.isFishing = false;
        interactPromptScratch.isFishingBite = false;
        interactPromptScratch.text = nextPromptText;
        touchControls.setInteractPrompt(interactPromptScratch);
      } else if (nearestMissionInteract) {
        interactPromptScratch.id = nearestMissionInteract.id;
        interactPromptScratch.isNote = false;
        interactPromptScratch.isMission =
          nearestMissionInteract.isObjective ||
          nearestMissionInteract.action === 'board_ferry';
        interactPromptScratch.isBoat = false;
        interactPromptScratch.isRover = false;
        interactPromptScratch.isCampfire = false;
        interactPromptScratch.isFishing = false;
        interactPromptScratch.isFishingBite = false;
        interactPromptScratch.text = nearestMissionInteract.promptText;
        touchControls.setInteractPrompt(interactPromptScratch);
      } else if (nearestStructureInteract) {
        interactPromptScratch.id = nearestStructureInteract.id;
        interactPromptScratch.isNote = nearestStructureInteract.styleKind === 'note';
        interactPromptScratch.isMission = nearestStructureInteract.styleKind === 'mission';
        interactPromptScratch.isBoat = false;
        interactPromptScratch.isRover = false;
        interactPromptScratch.isCampfire = nearestStructureInteract.styleKind === 'campfire';
        interactPromptScratch.isFishing = false;
        interactPromptScratch.isFishingBite = false;
        interactPromptScratch.text = nearestStructureInteract.promptText;
        touchControls.setInteractPrompt(interactPromptScratch);
      } else if (nearestInteractable) {
        interactPromptScratch.id = nearestInteractable.id;
        interactPromptScratch.isNote = nearestInteractable.kind === 'lore';
        interactPromptScratch.isMission = false;
        interactPromptScratch.isBoat = false;
        interactPromptScratch.isRover = false;
        interactPromptScratch.isCampfire = false;
        interactPromptScratch.isFishing = false;
        interactPromptScratch.isFishingBite = false;
        interactPromptScratch.text = interactPromptScratch.isNote
          ? 'Read Note'
          : nearestInteractable.label;
        touchControls.setInteractPrompt(interactPromptScratch);
      } else if (nearestCampfireInteract) {
        interactPromptScratch.id = nearestCampfireInteract.id;
        interactPromptScratch.isNote = false;
        interactPromptScratch.isMission = false;
        interactPromptScratch.isBoat = false;
        interactPromptScratch.isRover = false;
        interactPromptScratch.isCampfire = nearestCampfireInteract.isCampfire;
        interactPromptScratch.isFishing = false;
        interactPromptScratch.isFishingBite = false;
        interactPromptScratch.text = nearestCampfireInteract.promptText;
        touchControls.setInteractPrompt(interactPromptScratch);
      } else if (nearestBoatBoardReady) {
        interactPromptScratch.id = 'boat_board';
        interactPromptScratch.isNote = false;
        interactPromptScratch.isMission = false;
        interactPromptScratch.isBoat = true;
        interactPromptScratch.isRover = false;
        interactPromptScratch.isCampfire = false;
        interactPromptScratch.isFishing = false;
        interactPromptScratch.isFishingBite = false;
        interactPromptScratch.text = 'Board Skiff';
        touchControls.setInteractPrompt(interactPromptScratch);
      } else if (nearestRoverBoardReady) {
        interactPromptScratch.id = 'rover_board';
        interactPromptScratch.isNote = false;
        interactPromptScratch.isMission = false;
        interactPromptScratch.isBoat = false;
        interactPromptScratch.isRover = true;
        interactPromptScratch.isCampfire = false;
        interactPromptScratch.isFishing = false;
        interactPromptScratch.isFishingBite = false;
        interactPromptScratch.text = 'Drive Rover';
        touchControls.setInteractPrompt(interactPromptScratch);
      } else if (nearestSeatAnchor && nextPromptText !== null) {
        interactPromptScratch.id = nearestSeatAnchor.id;
        interactPromptScratch.isNote = false;
        interactPromptScratch.isMission = false;
        interactPromptScratch.isBoat = false;
        interactPromptScratch.isRover = false;
        interactPromptScratch.isCampfire = false;
        interactPromptScratch.isFishing = false;
        interactPromptScratch.isFishingBite = false;
        interactPromptScratch.text = nextPromptText;
        touchControls.setInteractPrompt(interactPromptScratch);
      } else {
        touchControls.setInteractPrompt(null);
      }
    }

    touchControls.setSprintExhausted(
      !isPilotingBoat && !isDrivingRover && survivalState.isSprintExhausted,
    );

    const atmAfter = islandWorld.getAtmosphereState();
    const isStarryNight = atmAfter ? atmAfter.isStarryNight : false;
    if (isStarryNight && !wasStarryNight && !player.getPreferredTorchEnabled()) {
      player.setTorchEnabled(true);
    }
    wasStarryNight = isStarryNight;

    syncTorchUi(player.isTorchEnabled());

    // Custom Waypoint Auto-Clear within 5m
    const wp = survivalState.waypoint;
    if (wp !== null) {
      const refX =
        isPilotingBoat && coastalBoat
          ? coastalBoat.position.x
          : isDrivingRover && islandRover
            ? islandRover.position.x
            : player.position.x;
      const refZ =
        isPilotingBoat && coastalBoat
          ? coastalBoat.position.z
          : isDrivingRover && islandRover
            ? islandRover.position.z
            : player.position.z;
      const wdx = wp.x - refX;
      const wdz = wp.z - refZ;
      if (wdx * wdx + wdz * wdz <= WAYPOINT_ARRIVAL_DIST_SQ) {
        survivalState.clearWaypoint();
        syncWaypointUi();
        soundSystem.playWaypointArrivedChime();
        survivalModal.showToast('📍 Waypoint Reached');
        if (worldMapModal.isOpen) {
          worldMapModal.refreshIfOpen(populateWorldMapScratch());
        }
      }
    }

    const activePos =
      isPilotingBoat && coastalBoat
        ? coastalBoat.position
        : isDrivingRover && islandRover
          ? islandRover.position
          : player.position;
    if (lastZoneCheckSeconds < 0 || elapsedSeconds - lastZoneCheckSeconds >= 0.1) {
      lastZoneCheckSeconds = elapsedSeconds;
      hud?.setZone(getZoneName(activePos.x, activePos.z));
    }

    compass.setBoatPose(
      coastalBoat ? coastalBoat.position.x : 0,
      coastalBoat ? coastalBoat.position.z : 0,
      coastalBoat !== null && !isPilotingBoat,
    );
    compass.setRoverPose(
      islandRover ? islandRover.position.x : 0,
      islandRover ? islandRover.position.z : 0,
      islandRover !== null && !isDrivingRover,
    );
    compass.update(camYaw, activePos.x, activePos.z, elapsedSeconds);
    syncHudSurvivalBars(false);

    const weatherState = islandWorld.getWeatherState();
    const isSheltered = weatherState !== null && weatherState.isSheltered;
    hud?.setSheltered(weatherState !== null && weatherState.isRaining && isSheltered);

    const thunderIntensity = islandWorld.consumeThunderEvent();
    if (thunderIntensity !== null) {
      soundSystem.playThunderRumble(thunderIntensity, isSheltered);
    }

    const activeNightFactor = atmAfter ? atmAfter.nightFactor : nightFactor;
    const nearestCampfireDist = campfireSystem.getNearestActiveCampfireDistance(activePos);
    soundSystem.update(
      deltaSeconds,
      elapsedSeconds,
      activePos,
      activeNightFactor,
      isPilotingBoat || isDrivingRover ? null : player.consumeFootstep(),
      weatherState ?? undefined,
      nearestCampfireDist,
    );
    musicSystem.update(
      deltaSeconds,
      activeNightFactor,
      weatherState ? weatherState.stormIntensity : 0,
    );
  },

  dispose(): void {
    cancelActiveCooking(false);
    cancelActiveFishing(false, false);
    cancelPlacementPreview(false);
    nearestStructureInteract = null;
    nearestFishingSpot = null;
    coastalBoat?.dispose();
    coastalBoat = null;
    islandRover?.dispose();
    islandRover = null;
    fishingSystem.dispose();
    player.dispose();
    seatSystem.clear();
    scavengeSystem.dispose();
    campfireSystem.dispose();
    missionSystem.dispose();
    islandWorld.dispose();
    thirdPersonCamera = null;
    activeCamera = null;
  },
};

const handleVisibilityChange = (): void => {
  if (document.hidden) {
    if (appMode !== 'title') {
      flushSaveNow();
    }
  } else {
    checkServiceWorkerUpdate();
  }
};

const handlePageHideSave = (): void => {
  if (appMode !== 'title') {
    flushSaveNow();
  }
};

document.addEventListener('visibilitychange', handleVisibilityChange);
window.addEventListener('pagehide', handlePageHideSave);

engine = new Engine({
  container: canvasMount,
  world: gameWorld,
  onFps: (fps) => {
    hud?.setFps(fps);
  },
});

engine.setFxMode(gameSettings.fxMode);
titleScreen.syncSettings(buildSettingsSnapshot());
engine.start();

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    window.removeEventListener('pagehide', handlePageHideSave);
    if (appMode !== 'title') {
      flushSaveNow();
    }
    engine?.dispose();
    musicSystem.dispose();
    soundSystem.dispose();
    inputManager?.dispose();
    titleScreen.dispose();
    rescueModal.dispose();
    campfireModal.dispose();
    worldMapModal.dispose();
    survivalModal.dispose();
    compass.dispose();
    touchControls.dispose();
    hud?.dispose();
  });
}
