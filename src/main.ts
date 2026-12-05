import './style.css';
import type * as THREE from 'three';
import { Engine, type WorldScene } from './core/Engine';
import { InputManager } from './input/InputManager';
import type { InputState } from './input/InputState';
import { PlayerController } from './player/PlayerController';
import { ThirdPersonCamera } from './player/ThirdPersonCamera';
import { HudOverlay } from './ui/HudOverlay';
import { CompassOverlay } from './ui/CompassOverlay';
import { TouchControlsOverlay } from './ui/TouchControlsOverlay';
import { IslandWorld } from './world/IslandWorld';
import { getZoneName } from './world/Terrain';

const canvasMount = document.getElementById('canvas-mount');
const hudRoot = document.getElementById('hud-root');

if (!canvasMount || !hudRoot) {
  throw new Error('Failed to mount Tengah Island: missing #canvas-mount or #hud-root element.');
}

const islandWorld = new IslandWorld();
const player = new PlayerController();
let thirdPersonCamera: ThirdPersonCamera | null = null;
let engine: Engine | null = null;

const touchControls = new TouchControlsOverlay(hudRoot);
const compass = new CompassOverlay(hudRoot);
const inputManager = new InputManager(canvasMount, touchControls);

let wasStarryNight = false;
let lastTorchVisualState = false;
let lastZoneCheckSeconds = -1;

const syncTorchUi = (enabled: boolean): void => {
  if (enabled !== lastTorchVisualState) {
    lastTorchVisualState = enabled;
    touchControls.setTorchVisualState(enabled);
  }
};

const hud = new HudOverlay(hudRoot, {
  onCycleTime: () => {
    const nextPreset = islandWorld.cycleTimePreset();
    hud.setTimePreset(nextPreset);
    engine?.requestShadowUpdate();
    if (nextPreset === 'night' && !player.isTorchEnabled()) {
      player.setTorchEnabled(true);
      syncTorchUi(true);
    }
  },
  onToggleFx: () => {
    if (!engine) {
      return;
    }
    const nextMode = engine.cycleFxMode();
    hud.setFxMode(nextMode);
  },
});

const frameInput: InputState = {
  moveX: 0,
  moveY: 0,
  moveMagnitude: 0,
  sprint: false,
  jumpQueued: false,
  jumpHeld: false,
  torchToggleQueued: false,
  lookDeltaX: 0,
  lookDeltaY: 0,
  zoomDelta: 0,
};

const gameWorld: WorldScene = {
  init(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    islandWorld.init(scene);
    player.attachToScene(scene);
    thirdPersonCamera = new ThirdPersonCamera(camera, player.position);
    hud.setTimePreset(islandWorld.getTimePreset());
  },

  onResize(aspect: number, pixelRatio: number): void {
    thirdPersonCamera?.handleResize(aspect);
    islandWorld.setPixelRatio(pixelRatio);
  },

  update(deltaSeconds: number, elapsedSeconds: number): void {
    inputManager.updateAndRead(frameInput);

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
    );

    thirdPersonCamera?.update(
      deltaSeconds,
      player.position,
      frameInput,
      islandWorld.collisionWorld,
    );
    islandWorld.update(deltaSeconds, elapsedSeconds, player.position);

    const atmAfter = islandWorld.getAtmosphereState();
    const isStarryNight = atmAfter ? atmAfter.isStarryNight : false;
    if (isStarryNight && !wasStarryNight && !player.isTorchEnabled()) {
      player.setTorchEnabled(true);
    }
    wasStarryNight = isStarryNight;

    syncTorchUi(player.isTorchEnabled());
    compass.update(camYaw, player.position.x, player.position.z, elapsedSeconds);

    if (lastZoneCheckSeconds < 0 || elapsedSeconds - lastZoneCheckSeconds >= 0.1) {
      lastZoneCheckSeconds = elapsedSeconds;
      hud.setZone(getZoneName(player.position.x, player.position.z));
    }
  },

  dispose(): void {
    player.dispose();
    islandWorld.dispose();
    thirdPersonCamera = null;
  },
};

engine = new Engine({
  container: canvasMount,
  world: gameWorld,
  onFps: (fps) => {
    hud.setFps(fps);
  },
});

hud.setFxMode(engine.getFxMode());
engine.start();

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    engine?.dispose();
    inputManager.dispose();
    touchControls.dispose();
    compass.dispose();
    hud.dispose();
  });
}
