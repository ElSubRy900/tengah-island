import './style.css';
import type * as THREE from 'three';
import { SoundSystem } from './audio/SoundSystem';
import { Engine, type WorldScene } from './core/Engine';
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
import { HudOverlay } from './ui/HudOverlay';
import { SurvivalModalOverlay } from './ui/SurvivalModalOverlay';
import {
  type InteractPromptInfo,
  TouchControlsOverlay,
} from './ui/TouchControlsOverlay';
import { IslandWorld } from './world/IslandWorld';
import { PLAYER_SPAWN, getZoneName } from './world/Terrain';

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
soundSystem.setMuted(survivalState.audioMuted);

let thirdPersonCamera: ThirdPersonCamera | null = null;
let engine: Engine | null = null;
let inputManager: InputManager | null = null;
let hud: HudOverlay | null = null;

const touchControls = new TouchControlsOverlay(hudRoot);

let wasStarryNight = false;
let lastTorchVisualState = false;
let lastZoneCheckSeconds = -1;
let lastElapsedSeconds = 0;
let nearestInteractable: PickupPlacement | null = null;
let lastPromptIdSent: string | null = null;

const interactPromptScratch: InteractPromptInfo = {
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

const survivalModal = new SurvivalModalOverlay(hudRoot, {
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
    syncBagHud();
    syncHudSurvivalBars(true);
    survivalModal.refreshIfOpen(survivalState);
    survivalModal.showToast('Progress reset to Harbor Pier.');
  },
  onPauseChange: (paused) => {
    inputManager?.setGameplayPaused(paused);
  },
});

const toggleAudioMute = (): void => {
  const muted = soundSystem.toggleMuted();
  survivalState.setAudioMuted(muted);
  hud?.setAudioMuted(muted);
};

inputManager = new InputManager(canvasMount, touchControls, {
  onToggleBackpack: () => {
    survivalModal.toggleBackpack(survivalState);
  },
  onToggleMute: toggleAudioMute,
  onEscape: () => {
    survivalModal.closeTopModal();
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
    hud?.setFxMode(nextMode);
  },
  onToggleMute: toggleAudioMute,
  onOpenBackpack: () => {
    survivalModal.openBackpack(survivalState);
  },
  onZoneDiscovered: (zone) => {
    survivalState.markZoneDiscovered(zone);
  },
});

hud.setDiscoveredZones(survivalState.discoveredZones);
hud.setAudioMuted(survivalState.audioMuted);
syncBagHud();
syncHudSurvivalBars(true);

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
    thirdPersonCamera.snapToTarget(
      player.position,
      player.getYaw(),
      islandWorld.collisionWorld,
    );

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
    inputManager?.updateAndRead(frameInput);
    thirdPersonCamera?.applyLookInput(frameInput);

    if (
      frameInput.interactQueued &&
      !survivalModal.isOpen &&
      nearestInteractable !== null
    ) {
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

    if (!survivalModal.isOpen) {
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
    nearestInteractable = survivalModal.isOpen ? null : nearby;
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

    if (lastZoneCheckSeconds < 0 || elapsedSeconds - lastZoneCheckSeconds >= 0.1) {
      lastZoneCheckSeconds = elapsedSeconds;
      hud?.setZone(getZoneName(player.position.x, player.position.z));
    }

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
  },
};

const handleVisibilitySave = (): void => {
  if (document.hidden) {
    flushSaveNow();
  }
};

const handlePageHideSave = (): void => {
  flushSaveNow();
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

hud.setFxMode(engine.getFxMode());
engine.start();

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    document.removeEventListener('visibilitychange', handleVisibilitySave);
    window.removeEventListener('pagehide', handlePageHideSave);
    flushSaveNow();
    engine?.dispose();
    soundSystem.dispose();
    inputManager?.dispose();
    survivalModal.dispose();
    touchControls.dispose();
    hud?.dispose();
  });
}
