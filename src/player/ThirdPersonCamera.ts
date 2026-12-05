import * as THREE from 'three';
import type { InputState } from '../input/InputState';
import {
  WATER_LEVEL,
  getTerrainHeight,
} from '../world/Terrain';

const MIN_PITCH = -0.18;
const MAX_PITCH = 1.08;
const LOOK_SENSITIVITY_X = 0.0046;
const LOOK_SENSITIVITY_Y = 0.0038;
const MIN_ZOOM_OFFSET = -1.3;
const MAX_ZOOM_OFFSET = 2.6;
const TERRAIN_CLEARANCE = 0.7;

export class ThirdPersonCamera {
  private readonly camera: THREE.PerspectiveCamera;
  private readonly smoothedTarget = new THREE.Vector3();
  private readonly desiredTarget = new THREE.Vector3();

  private targetYaw = 0;
  private currentYaw = 0;
  private targetPitch = 0.25;
  private currentPitch = 0.25;

  private baseDistance = 5.4;
  private zoomOffset = 0;
  private currentDistance = 5.4;
  private hasInitialized = false;

  constructor(camera: THREE.PerspectiveCamera, initialPlayerPos: THREE.Vector3) {
    this.camera = camera;
    this.smoothedTarget.set(
      initialPlayerPos.x,
      initialPlayerPos.y + 1.48,
      initialPlayerPos.z,
    );
    this.applyCameraTransform(this.smoothedTarget);
    this.hasInitialized = true;
  }

  public get yaw(): number {
    return this.currentYaw;
  }

  public get pitch(): number {
    return this.currentPitch;
  }

  public handleResize(aspect: number): void {
    if (aspect < 0.72) {
      this.baseDistance = 6.35;
    } else if (aspect < 1.0) {
      this.baseDistance = 5.85;
    } else {
      this.baseDistance = 5.25;
    }
  }

  public update(
    deltaSeconds: number,
    playerPos: THREE.Vector3,
    input: InputState,
  ): void {
    if (input.lookDeltaX !== 0 || input.lookDeltaY !== 0) {
      this.targetYaw -= input.lookDeltaX * LOOK_SENSITIVITY_X;
      this.targetPitch = THREE.MathUtils.clamp(
        this.targetPitch + input.lookDeltaY * LOOK_SENSITIVITY_Y,
        MIN_PITCH,
        MAX_PITCH,
      );
    }

    if (input.zoomDelta !== 0) {
      this.zoomOffset = THREE.MathUtils.clamp(
        this.zoomOffset + input.zoomDelta * 0.0025,
        MIN_ZOOM_OFFSET,
        MAX_ZOOM_OFFSET,
      );
    }

    const dt = Math.min(deltaSeconds, 0.05);
    const angleBlend = 1 - Math.exp(-18.0 * dt);
    const targetBlend = 1 - Math.exp(-14.0 * dt);
    const distBlend = 1 - Math.exp(-10.0 * dt);

    this.currentYaw += (this.targetYaw - this.currentYaw) * angleBlend;
    this.currentPitch += (this.targetPitch - this.currentPitch) * angleBlend;

    const targetDist = this.baseDistance + this.zoomOffset;
    this.currentDistance += (targetDist - this.currentDistance) * distBlend;

    this.desiredTarget.set(playerPos.x, playerPos.y + 1.48, playerPos.z);
    if (!this.hasInitialized) {
      this.smoothedTarget.copy(this.desiredTarget);
      this.hasInitialized = true;
    } else {
      this.smoothedTarget.lerp(this.desiredTarget, targetBlend);
    }

    this.applyCameraTransform(this.smoothedTarget);
  }

  private applyCameraTransform(focus: THREE.Vector3): void {
    const cosPitch = Math.cos(this.currentPitch);
    const sinPitch = Math.sin(this.currentPitch);
    const sinYaw = Math.sin(this.currentYaw);
    const cosYaw = Math.cos(this.currentYaw);

    const camX = focus.x + sinYaw * cosPitch * this.currentDistance;
    let camY = focus.y + sinPitch * this.currentDistance;
    const camZ = focus.z + cosYaw * cosPitch * this.currentDistance;

    const minCamY =
      Math.max(getTerrainHeight(camX, camZ), WATER_LEVEL + 0.1) + TERRAIN_CLEARANCE;
    if (camY < minCamY) {
      camY = minCamY;
    }

    this.camera.position.set(camX, camY, camZ);
    this.camera.lookAt(focus);
  }
}
