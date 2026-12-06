import './style.css';
import * as THREE from 'three';
import { MusicSystem } from './audio/MusicSystem';
import { SoundSystem } from './audio/SoundSystem';
import { Engine, type FxMode, type WorldScene } from './core/Engine';
import {
  CampfireSystem,
  type CampfireInteractCandidate,
  type CampfirePlacementCheck,
  type CraftPlacementKind,
  type MapResourceDot,
} from './gameplay/CampfireSystem';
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
import { ScavengeSystem } from './gameplay/ScavengeSystem';
import { type SeatAnchor, SeatSystem } from './gameplay/SeatSystem';
import {
  SurvivalState,
  type SurvivalUpdateOptions,
} from './gameplay/SurvivalState';
import {
  CONSUMABLE_META,
  CRAFTING_MATERIAL_META,
  LORE_NOTES,
  type PickupPlacement,
  TOTAL_SUPPLY_PICKUPS,
} from './gameplay/SurvivalTypes';
import { InputManager } from './input/InputManager';
import type { InputState } from './input/InputState';
import { PlayerController } from './player/PlayerController';
import {
  type BoatFollowOptions,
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
import type { TimePreset } from './world/AtmosphereSystem';
import { IslandWorld } from './world/IslandWorld';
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
let engine: Engine | null = null;
let inputManager: InputManager | null = null;
let hud: HudOverlay | null = null;

const touchControls = new TouchControlsOverlay(hudRoot);
const compass = new CompassOverlay(hudRoot);

let appMode: AppMode = 'title';
let photoModeActive = false;
let isPilotingBoat = false;
let aerialAngle = 0.52;
let transitionElapsed = 0;

let wasStarryNight = false;
let lastTorchVisualState = false;
let lastZoneCheckSeconds = -1;
let lastElapsedSeconds = 0;
let offshoreToastCooldown = 0;
let nearestInteractable: PickupPlacement | null = null;
let nearestMissionInteract: MissionInteractCandidate | null = null;
let nearestCampfireInteract: CampfireInteractCandidate | null = null;
let nearestSeatAnchor: SeatAnchor | null = null;
let activeCampfireSlotIndex = 0;
let placementPreviewKind: CraftPlacementKind | null = null;
let lastPlacementCheck: CampfirePlacementCheck | null = null;
let nearestBoatBoardReady = false;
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
const disembarkScratch = new THREE.Vector3();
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
  isCampfire: false,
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
  campfires: activeCampfiresScratch,
  materials: ungatheredMaterialsScratch,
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
  worldMapDataScratch.campfires = activeCampfiresScratch;
  worldMapDataScratch.materials = ungatheredMaterialsScratch;
  return worldMapDataScratch;
};

const settingsSnapshotScratch: SettingsSnapshot = {
  lookSensitivity: gameSettings.lookSensitivity,
  audioMuted: gameSettings.audioMuted,
  musicVolume: gameSettings.musicVolume,
  sfxVolume: gameSettings.sfxVolume,
  fxMode: gameSettings.fxMode,
  timePreset: survivalState.timePreset,
  weatherMode: survivalState.weatherMode,
  showFps: gameSettings.showFps,
};

const buildSettingsSnapshot = (): SettingsSnapshot => {
  settingsSnapshotScratch.lookSensitivity = gameSettings.lookSensitivity;
  settingsSnapshotScratch.audioMuted = gameSettings.audioMuted;
  settingsSnapshotScratch.musicVolume = gameSettings.musicVolume;
  settingsSnapshotScratch.sfxVolume = gameSettings.sfxVolume;
  settingsSnapshotScratch.fxMode = gameSettings.fxMode;
  settingsSnapshotScratch.timePreset = islandWorld.getTimePreset();
  settingsSnapshotScratch.weatherMode = islandWorld.getWeatherMode();
  settingsSnapshotScratch.showFps = gameSettings.showFps;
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
  if (isPilotingBoat) {
    survivalModal.showToast('Disembark the skiff to place items outdoors.', {
      durationMs: 2200,
    });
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
    isPilotingBoat,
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
    isPilotingBoat,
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
    if (survivalState.placeCampfire(check.x, check.z, check.yaw)) {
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
  } else if (survivalState.placeTrailTorch(check.x, check.z)) {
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
  if (!coastalBoat || isPilotingBoat) {
    return;
  }
  cancelPlacementPreview(false);
  isPilotingBoat = true;
  nearestBoatBoardReady = false;
  nearestInteractable = null;
  nearestMissionInteract = null;
  nearestCampfireInteract = null;
  nearestSeatAnchor = null;
  lastPromptIdSent = null;
  lastPromptTextSent = null;
  player.setPilotingBoat(true);
  touchControls.setPilotingBoat(true);
  touchControls.setSprintToggled(false);
  soundSystem.playBoatBoard();
};

const disembarkBoat = (): void => {
  if (!coastalBoat || !isPilotingBoat) {
    return;
  }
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
  flushSaveNow();
};

const resetRunState = (): void => {
  cancelPlacementPreview(false);
  if (isPilotingBoat) {
    isPilotingBoat = false;
    player.setPilotingBoat(false);
    touchControls.setPilotingBoat(false);
    touchControls.setSprintToggled(false);
    soundSystem.updateBoatEngine(false, 0, false);
  }
  coastalBoat?.resetToHome();
  coastalBoat?.setBowLampGlow(0);

  survivalState.resetProgress();
  islandWorld.setTimePreset('sunset', true);
  islandWorld.setWeatherMode('clear', true);
  islandWorld.setPowerRestored(false, true);
  islandWorld.setLighthouseCalibrated(false, true);
  islandWorld.setWatchtowerTransmitting(false);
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
  thirdPersonCamera?.snapToTarget(
    player.position,
    PLAYER_SPAWN.yaw,
    islandWorld.collisionWorld,
  );

  nearestInteractable = null;
  nearestMissionInteract = null;
  nearestCampfireInteract = null;
  nearestSeatAnchor = null;
  nearestBoatBoardReady = false;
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
    isPilotingBoat && coastalBoat ? coastalBoat.position : player.position;
  const snapYaw =
    isPilotingBoat && coastalBoat ? coastalBoat.yaw : player.getYaw();

  thirdPersonCamera?.snapToTarget(
    snapPos,
    snapYaw,
    islandWorld.collisionWorld,
  );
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
  hud?.startControlsHint();
  syncWaypointUi();
  syncCampfireUi();
  syncMissionUi();
  syncGameplayPaused();
};

const enterPhotoMode = (): void => {
  if (appMode !== 'playing' || photoModeActive || campfireModal.isSleeping) {
    return;
  }
  cancelPlacementPreview(false);
  survivalModal.closeAll();
  worldMapModal.close();
  rescueModal.close();
  campfireModal.close();
  titleScreen.closeSettings();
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
  cancelPlacementPreview(false);
  flushSaveNow();
  exitPhotoMode();
  survivalModal.closeAll();
  worldMapModal.close();
  rescueModal.close();
  campfireModal.close();
  titleScreen.closeSettings();
  nearestInteractable = null;
  nearestMissionInteract = null;
  nearestCampfireInteract = null;
  nearestBoatBoardReady = false;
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
    } else if (isPilotingBoat) {
      campfireCraftStatusScratch.canPlace = false;
      campfireCraftStatusScratch.reason = 'Disembark the skiff to place items outdoors.';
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
    } else if (isPilotingBoat) {
      torchCraftStatusScratch.canPlace = false;
      torchCraftStatusScratch.reason = 'Disembark the skiff to place items outdoors.';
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

campfireModal = new CampfireModal(hudRoot, {
  onCook: () => {
    const result = survivalState.cookOrWarmAtCampfire();
    if (result.ok) {
      soundSystem.playCookSizzleChime();
      syncBagHud();
      syncHudSurvivalBars(true);
      campfireModal.refresh(survivalState);
    }
    survivalModal.showToast(result.feedback, { durationMs: 2600 });
  },
  onSit: () => {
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
      survivalModal.showToast(
        `🪑 Seated (${modalSeatAnchorScratch.label}) — Move or Jump to stand`,
        { durationMs: 2200 },
      );
    }
  },
  onSleep: () => {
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
    );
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
  onEnterPhotoMode: () => {
    enterPhotoMode();
  },
  onReturnToTitle: returnToTitleScreen,
  onSettingsPauseChange: () => {
    syncGameplayPaused();
  },
});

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

inputManager = new InputManager(canvasMount, touchControls, {
  onToggleBackpack: () => {
    if (appMode === 'title' || photoModeActive || campfireModal.isSleeping) {
      return;
    }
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
    cancelPlacementPreview(false);
    survivalModal.closeAll();
    worldMapModal.close();
    rescueModal.close();
    campfireModal.close();
    titleScreen.openSettings(buildSettingsSnapshot(), appMode !== 'title');
    syncGameplayPaused();
  },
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

    player.attachToScene(scene);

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
    if (savedStage >= 5) {
      islandWorld.setRescueFerryDockedInstant();
      wasFerryDocked = true;
    } else {
      islandWorld.resetRescueFerry();
      wasFerryDocked = false;
    }

    thirdPersonCamera = new ThirdPersonCamera(camera, player.position);
    thirdPersonCamera.setLookSensitivity(gameSettings.lookSensitivity);
    thirdPersonCamera.snapToTarget(
      player.position,
      player.getYaw(),
      islandWorld.collisionWorld,
    );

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

    const ferryPoseRef = islandWorld.copyRescueFerryMapPose(boatFerryPoseScratch)
      ? boatFerryPoseScratch
      : null;

    if (appMode === 'title') {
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
          thirdPersonCamera.computeTargetPose(
            player.position,
            islandWorld.collisionWorld,
            transitionEndPos,
            transitionEndLook,
          );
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

    if (
      frameInput.interactQueued &&
      !anyModalOpen &&
      !photoModeActive &&
      placementPreviewKind === null
    ) {
      if (isPilotingBoat) {
        disembarkBoat();
      } else if (player.isSeated) {
        player.standUp(islandWorld.collisionWorld);
        lastPromptIdSent = null;
        lastPromptTextSent = null;
        touchControls.setInteractPrompt(null);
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
      } else if (nearestSeatAnchor !== null) {
        const seatTarget = nearestSeatAnchor;
        player.sitAt(seatTarget);
        nearestSeatAnchor = null;
        lastPromptIdSent = null;
        lastPromptTextSent = null;
        touchControls.setInteractPrompt(null);
        survivalModal.showToast(
          `🪑 Seated (${seatTarget.label}) — Move or Jump to stand`,
          { durationMs: 2200 },
        );
      }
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

    if (isPilotingBoat && coastalBoat) {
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
        survivalUpdateScratch.timePreset = islandWorld.getTimePreset();
        survivalUpdateScratch.timeOfDay = atmBefore ? atmBefore.timeOfDay : 0.5;
        survivalState.update(deltaSeconds, survivalUpdateScratch);
      }

      boatFollowScratch.active = true;
      boatFollowScratch.boatYaw = coastalBoat.yaw;
      boatFollowScratch.forwardSpeed = boatUpdateScratch.speed;
      thirdPersonCamera?.update(
        deltaSeconds,
        coastalBoat.position,
        null,
        islandWorld.collisionWorld,
        boatFollowScratch,
      );
      islandWorld.update(deltaSeconds, elapsedSeconds, coastalBoat.position);
    } else {
      coastalBoat?.setBowLampGlow(0);
      soundSystem.updateBoatEngine(false, 0, false);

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
      );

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
        survivalUpdateScratch.timePreset = islandWorld.getTimePreset();
        survivalUpdateScratch.timeOfDay = atmBefore ? atmBefore.timeOfDay : 0.5;
        survivalState.update(deltaSeconds, survivalUpdateScratch);
      }

      boatFollowScratch.active = false;
      thirdPersonCamera?.update(
        deltaSeconds,
        player.position,
        null,
        islandWorld.collisionWorld,
        boatFollowScratch,
      );
      islandWorld.update(deltaSeconds, elapsedSeconds, player.position);
    }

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
    if (placementPreviewKind !== null) {
      if (
        anyModalOpen ||
        photoModeActive ||
        isPilotingBoat ||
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
          isPilotingBoat,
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
      coastalBoat !== null &&
      coastalBoat.isPlayerInBoardRange(player.position);
    const nearbySeat =
      !isPilotingBoat && !player.isSeated && !player.isSwimming
        ? seatSystem.findNearestSeat(
            player.position.x,
            player.position.y,
            player.position.z,
          )
        : null;

    if (
      anyModalOpen ||
      photoModeActive ||
      isPilotingBoat ||
      player.isSeated ||
      placementPreviewKind !== null
    ) {
      nearestMissionInteract = null;
      nearestInteractable = null;
      nearestCampfireInteract = null;
      nearestBoatBoardReady = false;
      nearestSeatAnchor = null;
    } else if (nearbyMission !== null) {
      if (nearbyMission.action === 'inspect_locked' && nearbyScavenge !== null) {
        nearestMissionInteract = null;
        nearestInteractable = nearbyScavenge;
        nearestCampfireInteract = null;
        nearestBoatBoardReady = false;
        nearestSeatAnchor = null;
      } else if (nearbyMission.action === 'inspect_locked' && nearbyCampfire !== null) {
        nearestMissionInteract = null;
        nearestInteractable = null;
        nearestCampfireInteract = nearbyCampfire;
        nearestBoatBoardReady = false;
        nearestSeatAnchor = null;
      } else if (nearbyMission.action === 'inspect_locked' && inBoatBoardRange) {
        nearestMissionInteract = null;
        nearestInteractable = null;
        nearestCampfireInteract = null;
        nearestBoatBoardReady = true;
        nearestSeatAnchor = null;
      } else if (nearbyMission.action === 'inspect_locked' && nearbySeat !== null) {
        nearestMissionInteract = null;
        nearestInteractable = null;
        nearestCampfireInteract = null;
        nearestBoatBoardReady = false;
        nearestSeatAnchor = nearbySeat;
      } else {
        nearestMissionInteract = nearbyMission;
        nearestInteractable = null;
        nearestCampfireInteract = null;
        nearestBoatBoardReady = false;
        nearestSeatAnchor = null;
      }
    } else if (nearbyScavenge !== null) {
      nearestMissionInteract = null;
      nearestInteractable = nearbyScavenge;
      nearestCampfireInteract = null;
      nearestBoatBoardReady = false;
      nearestSeatAnchor = null;
    } else if (nearbyCampfire !== null) {
      nearestMissionInteract = null;
      nearestInteractable = null;
      nearestCampfireInteract = nearbyCampfire;
      nearestBoatBoardReady = false;
      nearestSeatAnchor = null;
    } else {
      nearestMissionInteract = null;
      nearestInteractable = null;
      nearestCampfireInteract = null;
      nearestBoatBoardReady = inBoatBoardRange;
      nearestSeatAnchor = inBoatBoardRange ? null : nearbySeat;
    }

    const nextPromptId =
      anyModalOpen || photoModeActive || placementPreviewKind !== null
        ? null
        : isPilotingBoat
          ? 'boat_disembark'
          : player.isSeated
            ? 'seat_stand'
            : nearestMissionInteract
              ? nearestMissionInteract.id
              : nearestInteractable
                ? nearestInteractable.id
                : nearestCampfireInteract
                  ? nearestCampfireInteract.id
                  : nearestBoatBoardReady
                    ? 'boat_board'
                    : nearestSeatAnchor
                      ? nearestSeatAnchor.id
                      : null;
    const nextPromptText =
      anyModalOpen || photoModeActive || placementPreviewKind !== null
        ? null
        : isPilotingBoat
          ? 'Disembark'
          : player.isSeated
            ? 'Stand Up'
            : nearestMissionInteract
              ? nearestMissionInteract.promptText
              : nearestInteractable
                ? nearestInteractable.kind === 'lore'
                  ? 'Read Note'
                  : nearestInteractable.label
                : nearestCampfireInteract
                  ? nearestCampfireInteract.promptText
                  : nearestBoatBoardReady
                    ? 'Board Skiff'
                    : nearestSeatAnchor
                      ? `🪑 Sit (${nearestSeatAnchor.label})`
                      : null;

    if (nextPromptId !== lastPromptIdSent || nextPromptText !== lastPromptTextSent) {
      lastPromptIdSent = nextPromptId;
      lastPromptTextSent = nextPromptText;
      if (nextPromptId === 'boat_disembark' && nextPromptText !== null) {
        interactPromptScratch.id = 'boat_disembark';
        interactPromptScratch.isNote = false;
        interactPromptScratch.isMission = false;
        interactPromptScratch.isBoat = true;
        interactPromptScratch.isCampfire = false;
        interactPromptScratch.text = nextPromptText;
        touchControls.setInteractPrompt(interactPromptScratch);
      } else if (nextPromptId === 'seat_stand' && nextPromptText !== null) {
        interactPromptScratch.id = 'seat_stand';
        interactPromptScratch.isNote = false;
        interactPromptScratch.isMission = false;
        interactPromptScratch.isBoat = false;
        interactPromptScratch.isCampfire = false;
        interactPromptScratch.text = nextPromptText;
        touchControls.setInteractPrompt(interactPromptScratch);
      } else if (nearestMissionInteract) {
        interactPromptScratch.id = nearestMissionInteract.id;
        interactPromptScratch.isNote = false;
        interactPromptScratch.isMission =
          nearestMissionInteract.isObjective ||
          nearestMissionInteract.action === 'board_ferry';
        interactPromptScratch.isBoat = false;
        interactPromptScratch.isCampfire = false;
        interactPromptScratch.text = nearestMissionInteract.promptText;
        touchControls.setInteractPrompt(interactPromptScratch);
      } else if (nearestInteractable) {
        interactPromptScratch.id = nearestInteractable.id;
        interactPromptScratch.isNote = nearestInteractable.kind === 'lore';
        interactPromptScratch.isMission = false;
        interactPromptScratch.isBoat = false;
        interactPromptScratch.isCampfire = false;
        interactPromptScratch.text = interactPromptScratch.isNote
          ? 'Read Note'
          : nearestInteractable.label;
        touchControls.setInteractPrompt(interactPromptScratch);
      } else if (nearestCampfireInteract) {
        interactPromptScratch.id = nearestCampfireInteract.id;
        interactPromptScratch.isNote = false;
        interactPromptScratch.isMission = false;
        interactPromptScratch.isBoat = false;
        interactPromptScratch.isCampfire = nearestCampfireInteract.isCampfire;
        interactPromptScratch.text = nearestCampfireInteract.promptText;
        touchControls.setInteractPrompt(interactPromptScratch);
      } else if (nearestBoatBoardReady) {
        interactPromptScratch.id = 'boat_board';
        interactPromptScratch.isNote = false;
        interactPromptScratch.isMission = false;
        interactPromptScratch.isBoat = true;
        interactPromptScratch.isCampfire = false;
        interactPromptScratch.text = 'Board Skiff';
        touchControls.setInteractPrompt(interactPromptScratch);
      } else if (nearestSeatAnchor && nextPromptText !== null) {
        interactPromptScratch.id = nearestSeatAnchor.id;
        interactPromptScratch.isNote = false;
        interactPromptScratch.isMission = false;
        interactPromptScratch.isBoat = false;
        interactPromptScratch.isCampfire = false;
        interactPromptScratch.text = nextPromptText;
        touchControls.setInteractPrompt(interactPromptScratch);
      } else {
        touchControls.setInteractPrompt(null);
      }
    }

    touchControls.setSprintExhausted(!isPilotingBoat && survivalState.isSprintExhausted);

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
      const refX = isPilotingBoat && coastalBoat ? coastalBoat.position.x : player.position.x;
      const refZ = isPilotingBoat && coastalBoat ? coastalBoat.position.z : player.position.z;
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

    const activePos = isPilotingBoat && coastalBoat ? coastalBoat.position : player.position;
    if (lastZoneCheckSeconds < 0 || elapsedSeconds - lastZoneCheckSeconds >= 0.1) {
      lastZoneCheckSeconds = elapsedSeconds;
      hud?.setZone(getZoneName(activePos.x, activePos.z));
    }

    compass.setBoatPose(
      coastalBoat ? coastalBoat.position.x : 0,
      coastalBoat ? coastalBoat.position.z : 0,
      coastalBoat !== null && !isPilotingBoat,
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
      isPilotingBoat ? null : player.consumeFootstep(),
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
    cancelPlacementPreview(false);
    coastalBoat?.dispose();
    coastalBoat = null;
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
