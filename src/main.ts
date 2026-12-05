import './style.css';
import * as THREE from 'three';
import { SoundSystem } from './audio/SoundSystem';
import { Engine, type FxMode, type WorldScene } from './core/Engine';
import {
  type GameSettingsData,
  loadGameSettings,
  writeGameSettings,
} from './gameplay/SaveSystem';
import { ScavengeSystem } from './gameplay/ScavengeSystem';
import {
  SurvivalState,
  type SurvivalUpdateOptions,
} from './gameplay/SurvivalState';
import {
  CONSUMABLE_META,
  LORE_NOTES,
  type PickupPlacement,
} from './gameplay/SurvivalTypes';
import { InputManager } from './input/InputManager';
import type { InputState } from './input/InputState';
import { PlayerController } from './player/PlayerController';
import { ThirdPersonCamera } from './player/ThirdPersonCamera';
import { CompassOverlay } from './ui/CompassOverlay';
import { HudOverlay } from './ui/HudOverlay';
import { SurvivalModalOverlay } from './ui/SurvivalModalOverlay';
import { TitleScreen } from './ui/TitleScreen';
import { TouchControlsOverlay } from './ui/TouchControlsOverlay';
import { type WorldMapData, WorldMapModal } from './ui/WorldMapModal';
import { IslandWorld } from './world/IslandWorld';
import { PLAYER_SPAWN, getTerrainHeight, getZoneName } from './world/Terrain';

type AppMode = 'title' | 'transition' | 'playing';

const TRANSITION_DURATION_SEC = 0.75;
const WAYPOINT_ARRIVAL_DIST_SQ = 25.0; // 5m radius

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    try {
      void navigator.serviceWorker.register('/sw.js').catch(() => {});
    } catch {
      // Ignore service worker registration errors
    }
  });
}

const canvasMount = document.getElementById('canvas-mount');
const hudRoot = document.getElementById('hud-root');

if (!canvasMount || !hudRoot) {
  throw new Error('Failed to mount Tengah Island: missing #canvas-mount or #hud-root element.');
}

const islandWorld = new IslandWorld();
const player = new PlayerController();
const survivalState = new SurvivalState();
const scavengeSystem = new ScavengeSystem();
const soundSystem = new SoundSystem();

survivalState.loadFromStorage();
const gameSettings: GameSettingsData = loadGameSettings(survivalState.audioMuted);
survivalState.audioMuted = gameSettings.audioMuted;
soundSystem.setMuted(gameSettings.audioMuted);

let activeCamera: THREE.PerspectiveCamera | null = null;
let thirdPersonCamera: ThirdPersonCamera | null = null;
let engine: Engine | null = null;
let inputManager: InputManager | null = null;
let hud: HudOverlay | null = null;

const touchControls = new TouchControlsOverlay(hudRoot);
const compass = new CompassOverlay(hudRoot);

let appMode: AppMode = 'title';
let aerialAngle = 0.52;
let transitionElapsed = 0;

let wasStarryNight = false;
let lastTorchVisualState = false;
let lastZoneCheckSeconds = -1;
let lastElapsedSeconds = 0;
let nearestInteractable: PickupPlacement | null = null;
let lastPromptIdSent: string | null = null;

// Pre-allocated scratch vectors (zero per-frame allocations)
const titleFocusPos = new THREE.Vector3(0, 4, 0);
const aerialLookTarget = new THREE.Vector3(0, 7.5, -4);
const aerialCamPos = new THREE.Vector3();
const transitionStartPos = new THREE.Vector3();
const transitionStartLook = new THREE.Vector3();
const transitionEndPos = new THREE.Vector3();
const transitionEndLook = new THREE.Vector3();
const transitionCurPos = new THREE.Vector3();
const transitionCurLook = new THREE.Vector3();

const interactPromptScratch = {
  id: '',
  text: '',
  isNote: false,
};

const survivalUpdateScratch: SurvivalUpdateOptions = {
  isSprinting: false,
  isMoving: false,
  torchOn: false,
  playerX: 0,
  playerZ: 0,
  playerYaw: 0,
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
};

const populateWorldMapScratch = (): WorldMapData => {
  worldMapDataScratch.playerX = player.position.x;
  worldMapDataScratch.playerZ = player.position.z;
  worldMapDataScratch.playerYaw = player.getYaw();
  worldMapDataScratch.discoveredZones = survivalState.discoveredZones;
  worldMapDataScratch.readNoteIds = survivalState.readNoteIds;
  worldMapDataScratch.waypoint = survivalState.waypoint;
  return worldMapDataScratch;
};

const syncTorchUi = (enabled: boolean): void => {
  if (enabled !== lastTorchVisualState) {
    lastTorchVisualState = enabled;
    touchControls.setTorchVisualState(enabled);
  }
};

const syncBagHud = (): void => {
  hud?.setBagCounts(
    survivalState.getTotalSupplyCount(),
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
  survivalState.torchOn = player.isTorchEnabled();
  survivalState.timePreset = islandWorld.getTimePreset();
  survivalState.weatherMode = islandWorld.getWeatherMode();
  const atm = islandWorld.getAtmosphereState();
  if (atm) {
    survivalState.timeOfDay = atm.timeOfDay;
  }
  survivalState.saveNow();
};

const persistSettings = (): void => {
  writeGameSettings(gameSettings);
};

let titleScreen!: TitleScreen;
let survivalModal!: SurvivalModalOverlay;
let worldMapModal!: WorldMapModal;

const syncGameplayPaused = (): void => {
  const paused =
    appMode === 'title' ||
    titleScreen.isSettingsOpen ||
    survivalModal.isOpen ||
    worldMapModal.isOpen;
  inputManager?.setGameplayPaused(paused);
};

const resetRunState = (): void => {
  survivalState.resetProgress();
  islandWorld.setTimePreset('sunset', true);
  islandWorld.setWeatherMode('clear', true);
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

  scavengeSystem.syncCollectedIds(survivalState.collectedIds);
  hud?.setDiscoveredZones(survivalState.discoveredZones);
  hud?.setTimePreset('sunset');
  hud?.setWeatherMode('clear');
  hud?.setSheltered(false);
  hud?.setZone(getZoneName(player.position.x, player.position.z));
  syncWaypointUi();
  syncBagHud();
  syncHudSurvivalBars(true);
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

  thirdPersonCamera?.snapToTarget(
    player.position,
    player.getYaw(),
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
  hud?.startControlsHint();
  syncWaypointUi();
  syncGameplayPaused();
};

const returnToTitleScreen = (): void => {
  flushSaveNow();
  survivalModal.closeAll();
  worldMapModal.close();
  titleScreen.closeSettings();
  nearestInteractable = null;
  lastPromptIdSent = null;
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
  gameSettings.audioMuted = muted;
  if (survivalState.hasLoadedSave) {
    survivalState.setAudioMuted(muted);
  } else {
    survivalState.audioMuted = muted;
  }
  hud?.setAudioMuted(muted);
  persistSettings();
  titleScreen.syncSettings(gameSettings);
};

const applyFxMode = (mode: FxMode): void => {
  engine?.setFxMode(mode);
  gameSettings.fxMode = mode;
  hud?.setFxMode(mode);
  persistSettings();
  titleScreen.syncSettings(gameSettings);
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
  onResetProgress: () => {
    resetRunState();
    survivalModal.refreshIfOpen(survivalState);
    survivalModal.showToast('Progress reset to Harbor Pier.');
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
  onSelectFxMode: applyFxMode,
  onReturnToTitle: returnToTitleScreen,
  onSettingsPauseChange: () => {
    syncGameplayPaused();
  },
});

inputManager = new InputManager(canvasMount, touchControls, {
  onToggleBackpack: () => {
    if (appMode === 'title') {
      return;
    }
    worldMapModal.close();
    titleScreen.closeSettings();
    survivalModal.toggleBackpack(survivalState);
    syncGameplayPaused();
  },
  onToggleMap: () => {
    if (appMode === 'title') {
      return;
    }
    survivalModal.closeAll();
    titleScreen.closeSettings();
    worldMapModal.toggle(populateWorldMapScratch());
    syncGameplayPaused();
  },
  onToggleMute: applyAudioMuteToggle,
  onEscape: () => {
    if (titleScreen.closeSettings()) {
      syncGameplayPaused();
      return;
    }
    if (appMode === 'title') {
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
  onCycleTime: () => {
    const nextPreset = islandWorld.cycleTimePreset();
    hud?.setTimePreset(nextPreset);
    if (nextPreset === 'night' && !player.isTorchEnabled()) {
      player.setTorchEnabled(true);
      syncTorchUi(true);
      survivalState.setTorchOn(true);
    }
    survivalState.setTimePreset(
      nextPreset,
      islandWorld.getAtmosphereState()?.timeOfDay,
    );
  },
  onCycleWeather: () => {
    const nextWeather = islandWorld.cycleWeatherMode();
    hud?.setWeatherMode(nextWeather);
    survivalState.setWeatherMode(nextWeather);
  },
  onToggleFx: () => {
    if (!engine) {
      return;
    }
    const nextMode = engine.cycleFxMode();
    gameSettings.fxMode = nextMode;
    hud?.setFxMode(nextMode);
    persistSettings();
    titleScreen.syncSettings(gameSettings);
  },
  onToggleMute: applyAudioMuteToggle,
  onOpenBackpack: () => {
    if (appMode === 'title') {
      return;
    }
    worldMapModal.close();
    titleScreen.closeSettings();
    survivalModal.openBackpack(survivalState);
    syncGameplayPaused();
  },
  onOpenMap: () => {
    if (appMode === 'title') {
      return;
    }
    survivalModal.closeAll();
    titleScreen.closeSettings();
    worldMapModal.open(populateWorldMapScratch());
    syncGameplayPaused();
  },
  onOpenSettings: () => {
    survivalModal.closeAll();
    worldMapModal.close();
    titleScreen.openSettings(gameSettings, appMode !== 'title');
    syncGameplayPaused();
  },
  onZoneDiscovered: (zone) => {
    survivalState.markZoneDiscovered(zone);
  },
});

hud.setDiscoveredZones(survivalState.discoveredZones);
hud.setAudioMuted(gameSettings.audioMuted);
hud.setFxMode(gameSettings.fxMode);
syncBagHud();
syncWaypointUi();
syncHudSurvivalBars(true);

// Start in Title Screen mode: hide gameplay HUD, compass, and touch controls cleanly
hud.setVisible(false);
compass.setVisible(false);
touchControls.setVisible(false);
titleScreen.syncSettings(gameSettings);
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
  init(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    activeCamera = camera;
    islandWorld.init(scene);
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

    hud?.setTimePreset(islandWorld.getTimePreset());
    hud?.setWeatherMode(islandWorld.getWeatherMode());
    hud?.setZone(getZoneName(player.position.x, player.position.z));
  },

  onResize(aspect: number, pixelRatio: number): void {
    thirdPersonCamera?.handleResize(aspect);
    islandWorld.setPixelRatio(pixelRatio);
  },

  update(deltaSeconds: number, elapsedSeconds: number): void {
    lastElapsedSeconds = elapsedSeconds;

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
      islandWorld.update(deltaSeconds, elapsedSeconds, titleFocusPos);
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

        islandWorld.update(deltaSeconds, elapsedSeconds, player.position);
        scavengeSystem.update(elapsedSeconds, player.position);

        if (t >= 1) {
          appMode = 'playing';
        }
        return;
      }

      appMode = 'playing';
    }

    thirdPersonCamera?.applyLookInput(frameInput);

    const anyModalOpen =
      survivalModal.isOpen || worldMapModal.isOpen || titleScreen.isSettingsOpen;

    if (frameInput.interactQueued && !anyModalOpen && nearestInteractable !== null) {
      const target = nearestInteractable;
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
      touchControls.setInteractPrompt(null);
    }

    const atmBefore = islandWorld.getAtmosphereState();
    const camYaw = thirdPersonCamera ? thirdPersonCamera.yaw : 0;
    const camPitch = thirdPersonCamera ? thirdPersonCamera.pitch : 0.25;
    const nightFactor = atmBefore ? atmBefore.nightFactor : 0.08;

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

    if (frameInput.torchToggleQueued) {
      const torchEnabled = player.isTorchEnabled();
      soundSystem.playTorchClick(torchEnabled);
      survivalState.setTorchOn(torchEnabled);
    }

    if (!anyModalOpen) {
      survivalUpdateScratch.isSprinting = player.isActuallySprinting;
      survivalUpdateScratch.isMoving = player.horizontalSpeed > 0.35;
      survivalUpdateScratch.torchOn = player.isTorchEnabled();
      survivalUpdateScratch.playerX = player.position.x;
      survivalUpdateScratch.playerZ = player.position.z;
      survivalUpdateScratch.playerYaw = player.getYaw();
      survivalUpdateScratch.timePreset = islandWorld.getTimePreset();
      survivalUpdateScratch.timeOfDay = atmBefore ? atmBefore.timeOfDay : 0.5;
      survivalState.update(deltaSeconds, survivalUpdateScratch);
    }

    thirdPersonCamera?.update(
      deltaSeconds,
      player.position,
      null,
      islandWorld.collisionWorld,
    );
    islandWorld.update(deltaSeconds, elapsedSeconds, player.position);

    const nearby = scavengeSystem.update(elapsedSeconds, player.position);
    nearestInteractable = anyModalOpen ? null : nearby;
    const nextPromptId = nearestInteractable ? nearestInteractable.id : null;
    if (nextPromptId !== lastPromptIdSent) {
      lastPromptIdSent = nextPromptId;
      if (nearestInteractable) {
        interactPromptScratch.id = nearestInteractable.id;
        interactPromptScratch.isNote = nearestInteractable.kind === 'lore';
        interactPromptScratch.text = interactPromptScratch.isNote
          ? `📖 READ: ${nearestInteractable.label}`
          : `✋ PICK UP: ${nearestInteractable.label}`;
        touchControls.setInteractPrompt(interactPromptScratch);
      } else {
        touchControls.setInteractPrompt(null);
      }
    }

    touchControls.setSprintExhausted(survivalState.isSprintExhausted);

    const atmAfter = islandWorld.getAtmosphereState();
    const isStarryNight = atmAfter ? atmAfter.isStarryNight : false;
    if (isStarryNight && !wasStarryNight && !player.isTorchEnabled()) {
      player.setTorchEnabled(true);
    }
    wasStarryNight = isStarryNight;

    syncTorchUi(player.isTorchEnabled());

    // Custom Waypoint Auto-Clear within 5m
    const wp = survivalState.waypoint;
    if (wp !== null) {
      const wdx = wp.x - player.position.x;
      const wdz = wp.z - player.position.z;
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

    if (lastZoneCheckSeconds < 0 || elapsedSeconds - lastZoneCheckSeconds >= 0.1) {
      lastZoneCheckSeconds = elapsedSeconds;
      hud?.setZone(getZoneName(player.position.x, player.position.z));
    }

    compass.update(camYaw, player.position.x, player.position.z, elapsedSeconds);
    syncHudSurvivalBars(false);

    const weatherState = islandWorld.getWeatherState();
    const isSheltered = weatherState !== null && weatherState.isSheltered;
    hud?.setSheltered(weatherState !== null && weatherState.isRaining && isSheltered);

    const thunderIntensity = islandWorld.consumeThunderEvent();
    if (thunderIntensity !== null) {
      soundSystem.playThunderRumble(thunderIntensity, isSheltered);
    }

    soundSystem.update(
      deltaSeconds,
      elapsedSeconds,
      player.position,
      atmAfter ? atmAfter.nightFactor : nightFactor,
      player.consumeFootstep(),
      weatherState ?? undefined,
    );
  },

  dispose(): void {
    player.dispose();
    scavengeSystem.dispose();
    islandWorld.dispose();
    thirdPersonCamera = null;
    activeCamera = null;
  },
};

const handleVisibilitySave = (): void => {
  if (document.hidden && appMode !== 'title') {
    flushSaveNow();
  }
};

const handlePageHideSave = (): void => {
  if (appMode !== 'title') {
    flushSaveNow();
  }
};

document.addEventListener('visibilitychange', handleVisibilitySave);
window.addEventListener('pagehide', handlePageHideSave);

engine = new Engine({
  container: canvasMount,
  world: gameWorld,
  onFps: (fps) => {
    hud?.setFps(fps);
  },
});

engine.setFxMode(gameSettings.fxMode);
hud.setFxMode(engine.getFxMode());
engine.start();

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    document.removeEventListener('visibilitychange', handleVisibilitySave);
    window.removeEventListener('pagehide', handlePageHideSave);
    if (appMode !== 'title') {
      flushSaveNow();
    }
    engine?.dispose();
    soundSystem.dispose();
    inputManager?.dispose();
    titleScreen.dispose();
    worldMapModal.dispose();
    survivalModal.dispose();
    compass.dispose();
    touchControls.dispose();
    hud?.dispose();
  });
}
