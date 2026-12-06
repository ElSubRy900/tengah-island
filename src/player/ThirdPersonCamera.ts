import * as THREE from 'three';
import type { InputState } from '../input/InputState';
import type { CollisionWorld } from '../world/CollisionWorld';
import {
  WATER_LEVEL,
  getTerrainHeight,
} from '../world/Terrain';

export type CameraViewMode = 'third' | 'first';

export interface FirstPersonContext {
  isSwimming: boolean;
  waterSurfaceY: number;
  isSeated: boolean;
  seatedEyeY: number;
  isInVehicle: boolean;
  vehicleEyePos: THREE.Vector3 | null;
  vehicleYaw: number;
  horizSpeed: number;
  isSprinting: boolean;
  isGrounded: boolean;
  elapsedSeconds: number;
}

const MIN_PITCH = -0.18;
const MAX_PITCH = 1.08;
const FP_MIN_PITCH = -THREE.MathUtils.degToRad(78);
const FP_MAX_PITCH = THREE.MathUtils.degToRad(75);

const LOOK_SENSITIVITY_X = 0.0052;
const LOOK_SENSITIVITY_Y = 0.004;
const MIN_ZOOM_OFFSET = -1.3;
const MAX_ZOOM_OFFSET = 2.6;
const TERRAIN_CLEARANCE = 0.58;
const SHOULDER_HEIGHT = 1.48;
const FP_STANDING_EYE_HEIGHT = 1.62;

const BINOCULARS_ZOOM_FACTOR = 2.8;
const BINOCULARS_LOOK_SENS_MULT = 0.36;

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

function wrapAngleRad(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export class ThirdPersonCamera {
  private readonly camera: THREE.PerspectiveCamera;
  private readonly pivot = new THREE.Vector3();
  private readonly desiredCamPos = new THREE.Vector3();
  private readonly finalCamPos = new THREE.Vector3();
  private readonly fpEyePos = new THREE.Vector3();
  private readonly fpForward = new THREE.Vector3();
  private readonly fpRight = new THREE.Vector3();
  private readonly fpLookTarget = new THREE.Vector3();
  private readonly blendCamPos = new THREE.Vector3();
  private readonly blendLookTarget = new THREE.Vector3();

  private currentYaw = 0;
  private currentPitch = 0.25;

  private baseDistance = 5.4;
  private zoomOffset = 0;
  private modeDistanceOffset = 0;
  private modePivotYOffset = 0;
  private springDistance = 5.4;
  private lookSensitivity = 1.0;
  private timeSinceLookInput = 10.0;

  private viewMode: CameraViewMode = 'third';
  private firstPersonBlend = 0;
  private binocularsActive = false;
  private binocularsBlend = 0;
  private baseFov: number;
  private bobPhase = 0;
  private bobWeight = 0;
  private wasInVehicle = false;
  private lastVehicleYaw = 0;

  constructor(camera: THREE.PerspectiveCamera, initialPlayerPos: THREE.Vector3) {
    this.camera = camera;
    this.baseFov = camera.fov;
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

  public getViewMode(): CameraViewMode {
    return this.viewMode;
  }

  public isFirstPerson(): boolean {
    return this.viewMode === 'first';
  }

  public shouldHidePlayerBody(): boolean {
    return (
      this.firstPersonBlend > 0.62 ||
      (this.viewMode === 'first' && this.firstPersonBlend > 0.25)
    );
  }

  public setViewMode(mode: CameraViewMode, instant = false): void {
    this.viewMode = mode;
    if (mode === 'third') {
      this.binocularsActive = false;
      this.currentPitch = THREE.MathUtils.clamp(this.currentPitch, MIN_PITCH, MAX_PITCH);
    } else {
      this.currentPitch = THREE.MathUtils.clamp(this.currentPitch, FP_MIN_PITCH, FP_MAX_PITCH);
    }

    if (instant) {
      this.firstPersonBlend = mode === 'first' ? 1 : 0;
      if (mode === 'third') {
        this.binocularsBlend = 0;
        this.applyBinocularsFov();
      }
    }
  }

  public toggleViewMode(): CameraViewMode {
    const next: CameraViewMode = this.viewMode === 'third' ? 'first' : 'third';
    this.setViewMode(next, false);
    return next;
  }

  public isBinocularsActive(): boolean {
    return this.binocularsActive && this.viewMode === 'first';
  }

  public setBinocularsActive(active: boolean): boolean {
    const next = active && this.viewMode === 'first';
    this.binocularsActive = next;
    return next;
  }

  public toggleBinoculars(): boolean {
    return this.setBinocularsActive(!this.binocularsActive);
  }

  public alignLookToEntityYaw(entityYaw: number, pitch = 0.06): void {
    this.currentYaw = wrapAngleRad(entityYaw - Math.PI);
    const minP = this.viewMode === 'first' ? FP_MIN_PITCH : MIN_PITCH;
    const maxP = this.viewMode === 'first' ? FP_MAX_PITCH : MAX_PITCH;
    this.currentPitch = THREE.MathUtils.clamp(pitch, minP, maxP);
    this.timeSinceLookInput = 10.0;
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

    this.baseFov = this.camera.fov;
    if (this.binocularsBlend > 0.001) {
      this.applyBinocularsFov();
    }
  }

  public snapToTarget(
    playerPos: THREE.Vector3,
    playerYaw: number,
    collisionWorld?: CollisionWorld,
    fpContext?: FirstPersonContext,
  ): void {
    this.currentYaw = wrapAngleRad(playerYaw - Math.PI);
    this.currentPitch = this.viewMode === 'first' ? 0.05 : 0.25;
    this.firstPersonBlend = this.viewMode === 'first' ? 1 : 0;

    if (this.viewMode === 'first') {
      this.computeFirstPersonEyeAndForward(playerPos, fpContext, 0, false);
      this.fpLookTarget.copy(this.fpEyePos).addScaledVector(this.fpForward, 12);
      this.camera.position.copy(this.fpEyePos);
      this.camera.lookAt(this.fpLookTarget);
      return;
    }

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
    fpContext?: FirstPersonContext,
  ): void {
    if (this.viewMode === 'first') {
      this.computeFirstPersonEyeAndForward(playerPos, fpContext, 0, false);
      outPos.copy(this.fpEyePos);
      outLook.copy(this.fpEyePos).addScaledVector(this.fpForward, 12);
      return;
    }

    outLook.set(playerPos.x, playerPos.y + SHOULDER_HEIGHT + this.modePivotYOffset, playerPos.z);
    this.computeOrbitPosition(outLook, this.springDistance, outPos, collisionWorld);
  }

  public applyLookInput(input: InputState): void {
    const sensMult = THREE.MathUtils.lerp(1.0, BINOCULARS_LOOK_SENS_MULT, this.binocularsBlend);
    const minPitch = this.viewMode === 'first' ? FP_MIN_PITCH : MIN_PITCH;
    const maxPitch = this.viewMode === 'first' ? FP_MAX_PITCH : MAX_PITCH;

    if (input.lookDeltaX !== 0 || input.lookDeltaY !== 0) {
      this.timeSinceLookInput = 0;
      this.currentYaw -= input.lookDeltaX * LOOK_SENSITIVITY_X * this.lookSensitivity * sensMult;
      this.currentPitch = THREE.MathUtils.clamp(
        this.currentPitch + input.lookDeltaY * LOOK_SENSITIVITY_Y * this.lookSensitivity * sensMult,
        minPitch,
        maxPitch,
      );
    }

    if (input.zoomDelta !== 0 && this.viewMode === 'third') {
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
    fpContext?: FirstPersonContext,
  ): void {
    if (input !== null) {
      this.applyLookInput(input);
    }

    const dt = Math.min(deltaSeconds, 0.05);
    this.timeSinceLookInput = Math.min(10, this.timeSinceLookInput + dt);

    // Track vehicle heading turns in 1st-person so cockpit view rotates naturally with the vehicle
    if (fpContext?.isInVehicle) {
      if (this.wasInVehicle && this.viewMode === 'first') {
        const deltaVehYaw = wrapAngleRad(fpContext.vehicleYaw - this.lastVehicleYaw);
        this.currentYaw = wrapAngleRad(this.currentYaw + deltaVehYaw);
      }
      this.lastVehicleYaw = fpContext.vehicleYaw;
      this.wasInVehicle = true;
    } else {
      this.wasInVehicle = false;
    }

    const targetFpBlend = this.viewMode === 'first' ? 1 : 0;
    this.firstPersonBlend = THREE.MathUtils.damp(
      this.firstPersonBlend,
      targetFpBlend,
      14.0,
      dt,
    );
    if (Math.abs(this.firstPersonBlend - targetFpBlend) < 0.002) {
      this.firstPersonBlend = targetFpBlend;
    }

    const targetBinocBlend = this.binocularsActive && this.viewMode === 'first' ? 1 : 0;
    this.binocularsBlend = THREE.MathUtils.damp(
      this.binocularsBlend,
      targetBinocBlend,
      11.0,
      dt,
    );
    if (Math.abs(this.binocularsBlend - targetBinocBlend) < 0.002) {
      this.binocularsBlend = targetBinocBlend;
    }
    this.applyBinocularsFov();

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
      this.viewMode === 'third' &&
      isBoating &&
      boatFollow &&
      boatFollow.forwardSpeed > 1.5 &&
      this.timeSinceLookInput > 1.8
    ) {
      const targetCamYaw = boatFollow.boatYaw - Math.PI;
      const diff = wrapAngleRad(targetCamYaw - this.currentYaw);
      this.currentYaw += diff * (1 - Math.exp(-1.4 * dt));
    }

    if (this.firstPersonBlend >= 0.998) {
      this.computeFirstPersonEyeAndForward(playerPos, fpContext, dt, true);
      this.fpLookTarget.copy(this.fpEyePos).addScaledVector(this.fpForward, 12);
      this.camera.position.copy(this.fpEyePos);
      this.camera.lookAt(this.fpLookTarget);
      collisionWorld?.updateCameraOcclusionFade(this.fpEyePos, this.fpEyePos, dt);
      return;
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

    if (this.firstPersonBlend <= 0.002) {
      this.bobWeight = THREE.MathUtils.damp(this.bobWeight, 0, 12, dt);
      this.camera.position.copy(this.finalCamPos);
      this.camera.lookAt(this.pivot);
      collisionWorld?.updateCameraOcclusionFade(
        this.pivot,
        this.camera.position,
        dt,
      );
      return;
    }

    // Smoothly blend between 3rd-person orbit and 1st-person eye pose
    this.computeFirstPersonEyeAndForward(playerPos, fpContext, dt, true);
    this.fpLookTarget.copy(this.fpEyePos).addScaledVector(this.fpForward, 12);

    const b = this.firstPersonBlend;
    const smoothT = b * b * (3 - 2 * b);
    this.blendCamPos.lerpVectors(this.finalCamPos, this.fpEyePos, smoothT);
    this.blendLookTarget.lerpVectors(this.pivot, this.fpLookTarget, smoothT);

    this.camera.position.copy(this.blendCamPos);
    this.camera.lookAt(this.blendLookTarget);
    collisionWorld?.updateCameraOcclusionFade(
      this.pivot,
      this.camera.position,
      dt,
    );
  }

  private applyBinocularsFov(): void {
    const zoomScale = THREE.MathUtils.lerp(1.0, BINOCULARS_ZOOM_FACTOR, this.binocularsBlend);
    const halfFovRad = THREE.MathUtils.degToRad(this.baseFov * 0.5);
    const desiredFov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(halfFovRad) / zoomScale));
    if (Math.abs(this.camera.fov - desiredFov) > 0.01) {
      this.camera.fov = desiredFov;
      this.camera.updateProjectionMatrix();
    }
  }

  private computeFirstPersonEyeAndForward(
    playerPos: THREE.Vector3,
    fpContext: FirstPersonContext | undefined,
    dt: number,
    advanceBob: boolean,
  ): void {
    const cosPitch = Math.cos(this.currentPitch);
    const sinPitch = Math.sin(this.currentPitch);
    const sinYaw = Math.sin(this.currentYaw);
    const cosYaw = Math.cos(this.currentYaw);

    this.fpForward.set(
      -sinYaw * cosPitch,
      -sinPitch,
      -cosYaw * cosPitch,
    ).normalize();
    this.fpRight.set(cosYaw, 0, -sinYaw);

    if (fpContext?.isInVehicle && fpContext.vehicleEyePos) {
      this.fpEyePos.copy(fpContext.vehicleEyePos);
      if (advanceBob) {
        this.bobWeight = THREE.MathUtils.damp(this.bobWeight, 0, 12, dt);
      }
      return;
    }

    if (fpContext?.isSeated) {
      this.fpEyePos.set(playerPos.x, fpContext.seatedEyeY, playerPos.z);
      if (advanceBob) {
        this.bobWeight = THREE.MathUtils.damp(this.bobWeight, 0, 12, dt);
      }
      return;
    }

    if (fpContext?.isSwimming) {
      const swimEyeY = Math.max(playerPos.y + 1.32, fpContext.waterSurfaceY + 0.34);
      this.fpEyePos.set(playerPos.x, swimEyeY, playerPos.z);
      if (advanceBob) {
        this.bobWeight = THREE.MathUtils.damp(this.bobWeight, 0, 10, dt);
      }
      return;
    }

    const baseEyeY = playerPos.y + FP_STANDING_EYE_HEIGHT;
    this.fpEyePos.set(playerPos.x, baseEyeY, playerPos.z);

    if (!advanceBob || !fpContext) {
      return;
    }

    const isMovingOnGround = fpContext.isGrounded && fpContext.horizSpeed > 0.35;
    const targetBobWeight = isMovingOnGround ? 1 - this.binocularsBlend * 0.85 : 0;
    this.bobWeight = THREE.MathUtils.damp(this.bobWeight, targetBobWeight, 10, dt);

    if (isMovingOnGround) {
      const strideRate = fpContext.isSprinting
        ? Math.max(9.0, fpContext.horizSpeed * 1.45)
        : Math.max(6.2, fpContext.horizSpeed * 1.65);
      this.bobPhase = (this.bobPhase + dt * strideRate) % (Math.PI * 2);
    }

    if (this.bobWeight > 0.01) {
      const amp = fpContext.isSprinting ? 0.042 : 0.024;
      const vertBob = Math.sin(this.bobPhase * 2.0) * amp * this.bobWeight;
      const swayBob = Math.cos(this.bobPhase) * amp * 0.42 * this.bobWeight;
      this.fpEyePos.y += vertBob;
      this.fpEyePos.addScaledVector(this.fpRight, swayBob);
    }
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
