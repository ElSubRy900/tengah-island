import './style.css';
import type * as THREE from 'three';
import { Engine, type WorldScene } from './core/Engine';
import { InputManager } from './input/InputManager';
import type { InputState } from './input/InputState';
import { PlayerController } from './player/PlayerController';
import { ThirdPersonCamera } from './player/ThirdPersonCamera';
import { HudOverlay } from './ui/HudOverlay';
import { TouchControlsOverlay } from './ui/TouchControlsOverlay';
import { IslandWorld } from './world/IslandWorld';
import { getZoneName } from './world/Terrain';

const canvasMount = document.getElementById('canvas-mount');
const hudRoot = document.getElementById('hud-root');

if (!canvasMount || !hudRoot) {
  throw new Error('Failed to mount Tengah Island: missing #canvas-mount or #hud-root element.');
}

const hud = new HudOverlay(hudRoot);
const touchControls = new TouchControlsOverlay(hudRoot);
const inputManager = new InputManager(canvasMount, touchControls);

const islandWorld = new IslandWorld();
const player = new PlayerController();
let thirdPersonCamera: ThirdPersonCamera | null = null;

const frameInput: InputState = {
  moveX: 0,
  moveY: 0,
  moveMagnitude: 0,
  sprint: false,
  jumpQueued: false,
  jumpHeld: false,
  lookDeltaX: 0,
  lookDeltaY: 0,
  zoomDelta: 0,
};

const gameWorld: WorldScene = {
  init(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    islandWorld.init(scene);
    scene.add(player.mesh.root);
    thirdPersonCamera = new ThirdPersonCamera(camera, player.position);
  },

  onResize(aspect: number): void {
    thirdPersonCamera?.handleResize(aspect);
  },

  update(deltaSeconds: number, elapsedSeconds: number): void {
    inputManager.updateAndRead(frameInput);

    const camYaw = thirdPersonCamera ? thirdPersonCamera.yaw : 0;
    player.update(
      deltaSeconds,
      elapsedSeconds,
      frameInput,
      camYaw,
      islandWorld.collisionWorld,
    );

    thirdPersonCamera?.update(deltaSeconds, player.position, frameInput);
    islandWorld.update(deltaSeconds, elapsedSeconds, player.position);
    hud.setZone(getZoneName(player.position.x, player.position.z));
  },

  dispose(): void {
    player.dispose();
    islandWorld.dispose();
    thirdPersonCamera = null;
  },
};

const engine = new Engine({
  container: canvasMount,
  world: gameWorld,
  onFps: (fps) => {
    hud.setFps(fps);
  },
});

engine.start();

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    engine.dispose();
    inputManager.dispose();
    touchControls.dispose();
    hud.dispose();
  });
}
