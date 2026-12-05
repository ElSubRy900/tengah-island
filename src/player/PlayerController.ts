import * as THREE from 'three';
import { AssetLoader } from '../core/AssetLoader';
import type { InputState } from '../input/InputState';
import type { CollisionWorld } from '../world/CollisionWorld';
import {
  MAX_WADING_DEPTH,
  PLAYER_SPAWN,
  getTerrainHeight,
  getWalkableHeight,
} from '../world/Terrain';
import {
  type SurvivorAnimState,
  SurvivorMesh,
} from './SurvivorMesh';
import { SurvivorTorch } from './SurvivorTorch';

const WALK_SPEED = 4.6;
const SPRINT_SPEED = 8.8;
const GROUND_ACCEL = 16.0;
const GROUND_DECEL = 14.0;
const AIR_ACCEL = 6.5;
const GRAVITY = 22.0;
const JUMP_VELOCITY = 8.2;
const PLAYER_RADIUS = 0.42;
const COYOTE_TIME = 0.12;
const JUMP_BUFFER_TIME = 0.12;
const STEP_SNAP_DOWN = 0.36;

export interface FootstepEvent {
  isSprint: boolean;
  isLanding: boolean;
}

export class PlayerController {
  public readonly mesh: SurvivorMesh;
  public readonly torch: SurvivorTorch;
  public readonly position = new THREE.Vector3();
  public readonly velocity = new THREE.Vector3();

  private readonly assetLoader = new AssetLoader();
  private readonly footstepEventScratch: FootstepEvent = {
    isSprint: false,
    isLanding: false,
  };
  private footstepPending = false;
  private footstepPhase = 0;
  private lastStepHalfCycle = 0;
  private actuallySprinting = false;
  private lastHorizSpeed = 0;

  private yaw: number = PLAYER_SPAWN.yaw;
  private isGrounded = true;
  private coyoteTimer = 0;
  private jumpBufferTimer = 0;
  private isDisposed = false;

  constructor() {
    this.mesh = new SurvivorMesh();
    this.torch = new SurvivorTorch(this.mesh.torchMount);

    const spawnY = getWalkableHeight(PLAYER_SPAWN.x, PLAYER_SPAWN.z);
    this.position.set(PLAYER_SPAWN.x, spawnY, PLAYER_SPAWN.z);
    this.mesh.root.position.copy(this.position);
    this.mesh.root.rotation.y = this.yaw;
  }

  public getYaw(): number {
    return this.yaw;
  }

  public teleportTo(
    x: number,
    z: number,
    yaw: number,
    collisionWorld: CollisionWorld,
  ): boolean {
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(z) ||
      !Number.isFinite(yaw) ||
      Math.abs(x) > 270 ||
      Math.abs(z) > 270
    ) {
      return false;
    }

    const safeY = collisionWorld.getSupportHeight(x, z, 100);
    const onBridge = collisionWorld.isOnWaterBridgeSurface(x, z, safeY);
    if (!onBridge && getTerrainHeight(x, z) < MAX_WADING_DEPTH - 0.05) {
      return false;
    }

    this.position.set(x, safeY, z);
    collisionWorld.resolvePlayerPosition(x, z, this.position, PLAYER_RADIUS);
    this.position.y = collisionWorld.getSupportHeight(
      this.position.x,
      this.position.z,
      100,
    );

    this.velocity.set(0, 0, 0);
    this.yaw = yaw;
    this.isGrounded = true;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.footstepPhase = 0;
    this.lastStepHalfCycle = 0;
    this.footstepPending = false;
    this.actuallySprinting = false;
    this.lastHorizSpeed = 0;

    this.mesh.root.position.copy(this.position);
    this.mesh.root.rotation.y = this.yaw;
    return true;
  }

  public get isActuallySprinting(): boolean {
    return this.actuallySprinting;
  }

  public get horizontalSpeed(): number {
    return this.lastHorizSpeed;
  }

  public consumeFootstep(): FootstepEvent | null {
    if (!this.footstepPending) {
      return null;
    }
    this.footstepPending = false;
    return this.footstepEventScratch;
  }

  public attachToScene(scene: THREE.Scene): void {
    scene.add(this.mesh.root);
    this.torch.attachToScene(scene);
    void this.loadExternalSurvivorIfConfigured();
  }

  public isTorchEnabled(): boolean {
    return this.torch.isEnabled;
  }

  public setTorchEnabled(enabled: boolean): void {
    this.torch.setEnabled(enabled);
  }

  public triggerInteractAnimation(): void {
    this.mesh.triggerInteractReach();
  }

  public update(
    deltaSeconds: number,
    elapsedSeconds: number,
    input: InputState,
    cameraYaw: number,
    cameraPitch: number,
    nightFactor: number,
    collisionWorld: CollisionWorld,
    canSprint = true,
    torchBatteryNorm = 1,
  ): void {
    const dt = Math.min(deltaSeconds, 0.05);
    const prevX = this.position.x;
    const prevY = this.position.y;
    const prevZ = this.position.z;
    const wasGrounded = this.isGrounded;
    const prevVelY = this.velocity.y;

    if (input.torchToggleQueued) {
      this.torch.toggle();
    }

    // Camera-relative horizontal wish direction (cameraYaw = 0 looks along -Z)
    const sinCam = Math.sin(cameraYaw);
    const cosCam = Math.cos(cameraYaw);
    const camForwardX = -sinCam;
    const camForwardZ = -cosCam;
    const camRightX = cosCam;
    const camRightZ = -sinCam;

    let wishX = camForwardX * input.moveY + camRightX * input.moveX;
    let wishZ = camForwardZ * input.moveY + camRightZ * input.moveX;
    const wishLen = Math.hypot(wishX, wishZ);
    if (wishLen > 1e-4) {
      wishX /= wishLen;
      wishZ /= wishLen;
    }

    const effectiveSprint = input.sprint && canSprint;
    const clampedMag = THREE.MathUtils.clamp(input.moveMagnitude, 0, 1);
    const maxSpeed = effectiveSprint ? SPRINT_SPEED : WALK_SPEED;
    const targetSpeed = wishLen > 1e-4 ? maxSpeed * clampedMag : 0;

    const targetVx = wishX * targetSpeed;
    const targetVz = wishZ * targetSpeed;

    const accelRate = this.isGrounded
      ? targetSpeed > 0.05
        ? GROUND_ACCEL
        : GROUND_DECEL
      : AIR_ACCEL;
    const horizBlend = 1 - Math.exp(-accelRate * dt);

    this.velocity.x += (targetVx - this.velocity.x) * horizBlend;
    this.velocity.z += (targetVz - this.velocity.z) * horizBlend;

    // Smooth shortest-angle yaw interpolation toward movement vector
    if (wishLen > 1e-4 && clampedMag > 0.06) {
      const targetYaw = Math.atan2(wishX, wishZ);
      let diff = targetYaw - this.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      const yawBlend = 1 - Math.exp(-12.5 * dt);
      this.yaw += diff * yawBlend;
    }

    // Coyote time & jump buffer
    if (this.isGrounded) {
      this.coyoteTimer = COYOTE_TIME;
    } else if (this.coyoteTimer > 0) {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
    }

    if (input.jumpQueued) {
      this.jumpBufferTimer = JUMP_BUFFER_TIME;
    } else if (this.jumpBufferTimer > 0) {
      this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);
    }

    if (this.jumpBufferTimer > 0 && (this.isGrounded || this.coyoteTimer > 0)) {
      this.velocity.y = JUMP_VELOCITY;
      this.isGrounded = false;
      this.coyoteTimer = 0;
      this.jumpBufferTimer = 0;
    }

    // Horizontal motion + obstacle/shoreline collision resolution
    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;
    collisionWorld.resolvePlayerPosition(prevX, prevZ, this.position, PLAYER_RADIUS);

    // Gravity & terrain/pier/bridge/floor grounding
    this.velocity.y -= GRAVITY * dt;
    this.position.y += this.velocity.y * dt;

    const groundY = collisionWorld.getSupportHeight(
      this.position.x,
      this.position.z,
      prevY,
    );
    if (this.position.y <= groundY) {
      this.position.y = groundY;
      this.velocity.y = 0;
      this.isGrounded = true;
    } else if (
      wasGrounded &&
      this.velocity.y <= 0 &&
      this.position.y - groundY <= STEP_SNAP_DOWN
    ) {
      // Smoothly hug downward slopes without micro-bouncing
      this.position.y = groundY;
      this.velocity.y = 0;
      this.isGrounded = true;
    } else {
      this.isGrounded = false;
    }

    this.mesh.root.position.copy(this.position);
    this.mesh.root.rotation.y = this.yaw;

    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    this.lastHorizSpeed = horizSpeed;
    this.actuallySprinting = effectiveSprint && this.isGrounded && horizSpeed > 1.2;

    let animState: SurvivorAnimState = 'idle';
    if (!this.isGrounded) {
      animState = 'jump';
    } else if (effectiveSprint && horizSpeed > 1.2) {
      animState = 'sprint';
    } else if (horizSpeed > 0.35) {
      animState = 'walk';
    }

    // Compute camera-relative aim offsets for hand-held torch animation
    const camLookYaw = Math.atan2(-sinCam, -cosCam);
    let torchYawDiff = camLookYaw - this.yaw;
    while (torchYawDiff > Math.PI) torchYawDiff -= Math.PI * 2;
    while (torchYawDiff < -Math.PI) torchYawDiff += Math.PI * 2;
    const clampedTorchYaw = THREE.MathUtils.clamp(torchYawDiff, -0.88, 0.88);
    const torchAimPitch = THREE.MathUtils.clamp(-cameraPitch * 0.55 - 0.04, -0.45, 0.32);

    const justLanded = !wasGrounded && this.isGrounded && prevVelY < -2.4;
    if (justLanded) {
      this.footstepEventScratch.isSprint = effectiveSprint;
      this.footstepEventScratch.isLanding = true;
      this.footstepPending = true;
    } else if (this.isGrounded && horizSpeed > 0.45) {
      const cycleRate =
        animState === 'sprint'
          ? Math.max(9.2, horizSpeed * 1.55)
          : Math.max(6.2, horizSpeed * 1.85);
      this.footstepPhase += dt * cycleRate;
      const halfCycle = Math.floor((this.footstepPhase + Math.PI * 0.35) / Math.PI);
      if (halfCycle !== this.lastStepHalfCycle) {
        this.lastStepHalfCycle = halfCycle;
        this.footstepEventScratch.isSprint = animState === 'sprint';
        this.footstepEventScratch.isLanding = false;
        this.footstepPending = true;
      }
    } else {
      this.footstepPhase = 0;
      this.lastStepHalfCycle = 0;
    }

    this.mesh.updateAnimation(
      dt,
      elapsedSeconds,
      animState,
      horizSpeed,
      this.velocity.y,
      justLanded,
      this.torch.isEnabled,
      clampedTorchYaw,
      torchAimPitch,
    );

    this.torch.update(dt, this.yaw, cameraYaw, cameraPitch, nightFactor, torchBatteryNorm);
  }

  public dispose(): void {
    this.isDisposed = true;
    this.assetLoader.dispose();
    this.torch.dispose();
    this.mesh.dispose();
  }

  private async loadExternalSurvivorIfConfigured(): Promise<void> {
    const result = await this.assetLoader.loadManifestSurvivor();
    if (!result) {
      return;
    }
    if (this.isDisposed) {
      result.asset.dispose();
      return;
    }

    this.mesh.attachGlbModel(result.asset, {
      scale: result.manifest.survivorScale,
      yOffset: result.manifest.survivorYOffset,
      yawOffset: result.manifest.survivorYawOffset,
    });
  }
}
