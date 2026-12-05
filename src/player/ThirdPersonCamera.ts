import * as THREE from 'three';
import type { InputState } from '../input/InputState';
import type { CollisionWorld } from '../world/CollisionWorld';
import {
  WATER_LEVEL,
  getTerrainHeight,
} from '../world/Terrain';

const MIN_PITCH = -0.18;
const MAX_PITCH = 1.08;
const LOOK_SENSITIVITY_X = 0.0052;
const LOOK_SENSITIVITY_Y = 0.004;
const MIN_ZOOM_OFFSET = -1.3;
const MAX_ZOOM_OFFSET = 2.6;
const TERRAIN_CLEARANCE = 0.58;

const CAMERA_COLLISION_MARGIN = 0.35;
const MIN_CAMERA_DISTANCE = 0.72;
const SPRING_PULL_IN_SPEED = 26.0;
const SPRING_EASE_OUT_SPEED = 6.5;

export class ThirdPersonCamera {
  private readonly camera: THREE.PerspectiveCamera;
  private readonly smoothedTarget = new THREE.Vector3();
  private readonly desiredTarget = new THREE.Vector3();
  private readonly desiredCamPos = new THREE.Vector3();
  private readonly finalCamPos = new THREE.Vector3();

  private targetYaw = 0;
  private currentYaw = 0;
  private targetPitch = 0.25;
  private currentPitch = 0.25;

  private baseDistance = 5.4;
  private zoomOffset = 0;
  private desiredDistance = 5.4;
  private springDistance = 5.4;
  private hasInitialized = false;

  constructor(camera: THREE.PerspectiveCamera, initialPlayerPos: THREE.Vector3) {
    this.camera = camera;
    this.smoothedTarget.set(
      initialPlayerPos.x,
      initialPlayerPos.y + 1.48,
      initialPlayerPos.z,
    );
    this.applyCameraTransform(this.smoothedTarget, this.springDistance);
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

  public snapToTarget(
    playerPos: THREE.Vector3,
    playerYaw: number,
    collisionWorld?: CollisionWorld,
  ): void {
    let camYaw = playerYaw - Math.PI;
    while (camYaw > Math.PI) camYaw -= Math.PI * 2;
    while (camYaw < -Math.PI) camYaw += Math.PI * 2;

    this.targetYaw = camYaw;
    this.currentYaw = camYaw;
    this.targetPitch = 0.25;
    this.currentPitch = 0.25;

    this.smoothedTarget.set(playerPos.x, playerPos.y + 1.48, playerPos.z);
    this.hasInitialized = true;

    this.desiredDistance = this.baseDistance + this.zoomOffset;
    this.springDistance = this.desiredDistance;

    this.computeOrbitPosition(
      this.smoothedTarget,
      this.springDistance,
      this.finalCamPos,
      collisionWorld,
    );
    this.camera.position.copy(this.finalCamPos);
    this.camera.lookAt(this.smoothedTarget);
  }

  public applyLookInput(input: InputState): void {
    if (input.lookDeltaX !== 0 || input.lookDeltaY !== 0) {
      this.targetYaw -= input.lookDeltaX * LOOK_SENSITIVITY_X;
      this.targetPitch = THREE.MathUtils.clamp(
        this.targetPitch + input.lookDeltaY * LOOK_SENSITIVITY_Y,
        MIN_PITCH,
        MAX_PITCH,
      );
      this.currentYaw = this.targetYaw;
      this.currentPitch = this.targetPitch;
    }

    if (input.zoomDelta !== 0) {
      this.zoomOffset = THREE.MathUtils.clamp(
        this.zoomOffset + input.zoomDelta * 0.0025,
        MIN_ZOOM_OFFSET,
        MAX_ZOOM_OFFSET,
      );
    }
  }

  public update(
    deltaSeconds: number,
    playerPos: THREE.Vector3,
    input: InputState | null,
    collisionWorld?: CollisionWorld,
  ): void {
    if (input !== null) {
      this.applyLookInput(input);
    }

    const dt = Math.min(deltaSeconds, 0.05);
    const targetBlend = 1 - Math.exp(-14.0 * dt);
    const distBlend = 1 - Math.exp(-10.0 * dt);

    this.currentYaw = this.targetYaw;
    this.currentPitch = this.targetPitch;

    const targetDesiredDist = this.baseDistance + this.zoomOffset;
    this.desiredDistance += (targetDesiredDist - this.desiredDistance) * distBlend;

    this.desiredTarget.set(playerPos.x, playerPos.y + 1.48, playerPos.z);
    if (!this.hasInitialized) {
      this.smoothedTarget.copy(this.desiredTarget);
      this.hasInitialized = true;
    } else {
      this.smoothedTarget.lerp(this.desiredTarget, targetBlend);
    }

    this.computeOrbitPosition(
      this.smoothedTarget,
      this.desiredDistance,
      this.desiredCamPos,
      collisionWorld,
    );

    const hitFraction = collisionWorld
      ? collisionWorld.castCameraSpringArm(
          this.smoothedTarget,
          this.desiredCamPos,
          CAMERA_COLLISION_MARGIN,
        )
      : 1;

    const targetSpringDist = Math.max(
      MIN_CAMERA_DISTANCE,
      hitFraction * this.desiredDistance,
    );

    if (targetSpringDist < this.springDistance) {
      this.springDistance = Math.min(
        THREE.MathUtils.damp(
          this.springDistance,
          targetSpringDist,
          SPRING_PULL_IN_SPEED,
          dt,
        ),
        targetSpringDist + 0.12,
      );
    } else {
      this.springDistance = THREE.MathUtils.damp(
        this.springDistance,
        targetSpringDist,
        SPRING_EASE_OUT_SPEED,
        dt,
      );
    }

    const frac = this.desiredDistance > 1e-4 ? this.springDistance / this.desiredDistance : 1;
    this.finalCamPos
      .copy(this.desiredCamPos)
      .sub(this.smoothedTarget)
      .multiplyScalar(frac)
      .add(this.smoothedTarget);

    const supportFinalY = collisionWorld
      ? collisionWorld.getSupportHeight(
          this.finalCamPos.x,
          this.finalCamPos.z,
          this.smoothedTarget.y,
        )
      : getTerrainHeight(this.finalCamPos.x, this.finalCamPos.z);
    const minFinalY = Math.max(supportFinalY, WATER_LEVEL + 0.1) + TERRAIN_CLEARANCE;
    if (this.finalCamPos.y < minFinalY) {
      this.finalCamPos.y = minFinalY;
    }

    this.camera.position.copy(this.finalCamPos);
    this.camera.lookAt(this.smoothedTarget);

    collisionWorld?.updateCameraOcclusionFade(
      this.smoothedTarget,
      this.camera.position,
      dt,
    );
  }

  private computeOrbitPosition(
    focus: THREE.Vector3,
    distance: number,
    out: THREE.Vector3,
    collisionWorld?: CollisionWorld,
  ): void {
    const cosPitch = Math.cos(this.currentPitch);
    const sinPitch = Math.sin(this.currentPitch);
    const sinYaw = Math.sin(this.currentYaw);
    const cosYaw = Math.cos(this.currentYaw);

    const camX = focus.x + sinYaw * cosPitch * distance;
    let camY = focus.y + sinPitch * distance;
    const camZ = focus.z + cosYaw * cosPitch * distance;

    const supportCamY = collisionWorld
      ? collisionWorld.getSupportHeight(camX, camZ, focus.y)
      : getTerrainHeight(camX, camZ);
    const minCamY = Math.max(supportCamY, WATER_LEVEL + 0.1) + TERRAIN_CLEARANCE;
    if (camY < minCamY) {
      camY = minCamY;
    }

    out.set(camX, camY, camZ);
  }

  private applyCameraTransform(focus: THREE.Vector3, distance: number): void {
    this.computeOrbitPosition(focus, distance, this.finalCamPos);
    this.camera.position.copy(this.finalCamPos);
    this.camera.lookAt(focus);
  }
}
