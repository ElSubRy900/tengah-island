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
const SHOULDER_HEIGHT = 1.48;

const CAMERA_COLLISION_MARGIN = 0.35;
const MIN_CAMERA_DISTANCE = 0.72;
const SPRING_PULL_IN_SPEED = 26.0;
const SPRING_EASE_OUT_SPEED = 6.5;

export interface BoatFollowOptions {
  active: boolean;
  boatYaw: number;
  forwardSpeed: number;
  distanceOffset?: number;
  pivotYOffset?: number;
}

export class ThirdPersonCamera {
  private readonly camera: THREE.PerspectiveCamera;
  private readonly pivot = new THREE.Vector3();
  private readonly desiredCamPos = new THREE.Vector3();
  private readonly finalCamPos = new THREE.Vector3();

  private currentYaw = 0;
  private currentPitch = 0.25;

  private baseDistance = 5.4;
  private zoomOffset = 0;
  private modeDistanceOffset = 0;
  private modePivotYOffset = 0;
  private springDistance = 5.4;
  private lookSensitivity = 1.0;
  private timeSinceLookInput = 10.0;

  constructor(camera: THREE.PerspectiveCamera, initialPlayerPos: THREE.Vector3) {
    this.camera = camera;
    this.pivot.set(
      initialPlayerPos.x,
      initialPlayerPos.y + SHOULDER_HEIGHT,
      initialPlayerPos.z,
    );
    this.applyCameraTransform(this.pivot, this.springDistance);
  }

  public get yaw(): number {
    return this.currentYaw;
  }

  public get pitch(): number {
    return this.currentPitch;
  }

  public getLookSensitivity(): number {
    return this.lookSensitivity;
  }

  public setLookSensitivity(scale: number): void {
    if (!Number.isFinite(scale)) {
      return;
    }
    this.lookSensitivity = THREE.MathUtils.clamp(scale, 0.5, 2.0);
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

    this.currentYaw = camYaw;
    this.currentPitch = 0.25;

    this.pivot.set(
      playerPos.x,
      playerPos.y + SHOULDER_HEIGHT + this.modePivotYOffset,
      playerPos.z,
    );
    this.springDistance = this.baseDistance + this.zoomOffset + this.modeDistanceOffset;

    this.computeOrbitPosition(
      this.pivot,
      this.springDistance,
      this.finalCamPos,
      collisionWorld,
    );
    this.camera.position.copy(this.finalCamPos);
    this.camera.lookAt(this.pivot);
  }

  public computeTargetPose(
    playerPos: THREE.Vector3,
    collisionWorld: CollisionWorld | undefined,
    outPos: THREE.Vector3,
    outLook: THREE.Vector3,
  ): void {
    outLook.set(playerPos.x, playerPos.y + SHOULDER_HEIGHT + this.modePivotYOffset, playerPos.z);
    this.computeOrbitPosition(outLook, this.springDistance, outPos, collisionWorld);
  }

  public applyLookInput(input: InputState): void {
    if (input.lookDeltaX !== 0 || input.lookDeltaY !== 0) {
      this.timeSinceLookInput = 0;
      this.currentYaw -= input.lookDeltaX * LOOK_SENSITIVITY_X * this.lookSensitivity;
      this.currentPitch = THREE.MathUtils.clamp(
        this.currentPitch + input.lookDeltaY * LOOK_SENSITIVITY_Y * this.lookSensitivity,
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
  }

  public update(
    deltaSeconds: number,
    playerPos: THREE.Vector3,
    input: InputState | null,
    collisionWorld?: CollisionWorld,
    boatFollow?: BoatFollowOptions,
  ): void {
    if (input !== null) {
      this.applyLookInput(input);
    }

    const dt = Math.min(deltaSeconds, 0.05);
    this.timeSinceLookInput = Math.min(10, this.timeSinceLookInput + dt);

    const isBoating = boatFollow?.active === true;
    const targetModeDist = isBoating ? (boatFollow.distanceOffset ?? 1.9) : 0;
    const targetModePivotY = isBoating ? (boatFollow.pivotYOffset ?? 0.12) : 0;
    this.modeDistanceOffset = THREE.MathUtils.damp(
      this.modeDistanceOffset,
      targetModeDist,
      6.0,
      dt,
    );
    this.modePivotYOffset = THREE.MathUtils.damp(
      this.modePivotYOffset,
      targetModePivotY,
      6.0,
      dt,
    );

    if (
      isBoating &&
      boatFollow &&
      boatFollow.forwardSpeed > 1.5 &&
      this.timeSinceLookInput > 1.8
    ) {
      const targetCamYaw = boatFollow.boatYaw - Math.PI;
      let diff = targetCamYaw - this.currentYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.currentYaw += diff * (1 - Math.exp(-1.4 * dt));
    }

    this.pivot.set(
      playerPos.x,
      playerPos.y + SHOULDER_HEIGHT + this.modePivotYOffset,
      playerPos.z,
    );

    const desiredDist = this.baseDistance + this.zoomOffset + this.modeDistanceOffset;
    this.computeOrbitPosition(
      this.pivot,
      desiredDist,
      this.desiredCamPos,
      collisionWorld,
    );

    const hitFraction = collisionWorld
      ? collisionWorld.castCameraSpringArm(
          this.pivot,
          this.desiredCamPos,
          CAMERA_COLLISION_MARGIN,
        )
      : 1;

    const targetSpringDist = Math.max(
      MIN_CAMERA_DISTANCE,
      hitFraction * desiredDist,
    );

    if (hitFraction >= 0.999 && Math.abs(this.springDistance - desiredDist) < 0.002) {
      this.springDistance = desiredDist;
    } else if (targetSpringDist < this.springDistance) {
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

    this.computeOrbitPosition(
      this.pivot,
      this.springDistance,
      this.finalCamPos,
      collisionWorld,
    );

    this.camera.position.copy(this.finalCamPos);
    this.camera.lookAt(this.pivot);

    collisionWorld?.updateCameraOcclusionFade(
      this.pivot,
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
