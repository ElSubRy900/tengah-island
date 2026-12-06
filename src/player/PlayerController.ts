import * as THREE from 'three';
import { AssetLoader } from '../core/AssetLoader';
import type { FishingAnimPhase } from '../gameplay/FishingSystem';
import type { SeatAnchor } from '../gameplay/SeatSystem';
import type { InputState } from '../input/InputState';
import type { CollisionWorld } from '../world/CollisionWorld';
import { getOceanWaveHeight } from '../world/Ocean';
import {
  OFFSHORE_CURRENT_RADIUS,
  OFFSHORE_HARD_RADIUS,
  PLAYER_SPAWN,
  WATER_LEVEL,
  getTerrainHeight,
  getWalkableHeight,
} from '../world/Terrain';
import {
  type CharacterModelMode,
  type SurvivorAnimState,
  SurvivorMesh,
} from './SurvivorMesh';
import { SurvivorTorch } from './SurvivorTorch';

const WALK_SPEED = 4.6;
const SPRINT_SPEED = 8.8;
const SWIM_CALM_SPEED = 2.65;
const SWIM_SPRINT_SPEED = 4.55;
const GROUND_ACCEL = 16.0;
const GROUND_DECEL = 14.0;
const SWIM_ACCEL = 5.4;
const SWIM_DECEL = 4.2;
const AIR_ACCEL = 6.5;
const GRAVITY = 22.0;
const JUMP_VELOCITY = 8.2;
const PLAYER_RADIUS = 0.42;
const COYOTE_TIME = 0.12;
const JUMP_BUFFER_TIME = 0.12;
const STEP_SNAP_DOWN = 0.36;

const SWIM_ENTER_DEPTH = 0.95;
const SWIM_EXIT_DEPTH = 0.82;
const SWIM_SUBMERGE_OFFSET = 0.98;

export interface FootstepEvent {
  isSprint: boolean;
  isLanding: boolean;
  isSwimStroke?: boolean;
  isWaterEntry?: boolean;
}

function createSwimRippleTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const c = size * 0.5;
    ctx.clearRect(0, 0, size, size);

    ctx.strokeStyle = 'rgba(236, 250, 255, 0.82)';
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.arc(c, c, 48, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(216, 244, 255, 0.42)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(c, c, 34, 0, Math.PI * 2);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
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
    isSwimStroke: false,
    isWaterEntry: false,
  };
  private readonly steadyTorchOriginScratch = new THREE.Vector3();

  private readonly rippleGroup = new THREE.Group();
  private readonly rippleGeo: THREE.PlaneGeometry;
  private readonly rippleTexture: THREE.CanvasTexture;
  private readonly rippleMaterials: [THREE.MeshBasicMaterial, THREE.MeshBasicMaterial];
  private readonly rippleMeshes: [THREE.Mesh, THREE.Mesh];

  private footstepPending = false;
  private footstepPhase = 0;
  private lastStepHalfCycle = 0;
  private swimStrokePhase = 0;
  private lastSwimHalfCycle = 0;
  private ripplePhase = 0;

  private actuallySprinting = false;
  private lastHorizSpeed = 0;
  private isSwimmingState = false;
  private pilotingBoatState = false;
  private drivingRoverState = false;
  private seatedState = false;
  private torchWasEnabledBeforeSit = false;
  private activeSeat: SeatAnchor | null = null;
  private readonly preSitPos = new THREE.Vector3();
  private hasPreSitPos = false;
  private offshoreCurrentTriggered = false;
  private fishingActiveState = false;
  private fishingPhase: FishingAnimPhase = 'idle';
  private fishingPhaseProgress = 0;
  private fishingBitePull = 0;
  private fishingRelativeYaw = 0;
  private cookingActiveState = false;
  private cookingProgress = 0;
  private seatedStandBlockTimer = 0;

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

    // Zero-light-cost water ripple rings shown while swimming
    this.rippleGroup.name = 'SurvivorSwimRipples';
    this.rippleGroup.visible = false;
    this.rippleTexture = createSwimRippleTexture();
    this.rippleGeo = new THREE.PlaneGeometry(2.35, 2.35);
    this.rippleGeo.rotateX(-Math.PI / 2);

    const createRippleMat = (): THREE.MeshBasicMaterial =>
      new THREE.MeshBasicMaterial({
        map: this.rippleTexture,
        color: 0xe6f8ff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      });

    this.rippleMaterials = [createRippleMat(), createRippleMat()];
    const ringA = new THREE.Mesh(this.rippleGeo, this.rippleMaterials[0]);
    const ringB = new THREE.Mesh(this.rippleGeo, this.rippleMaterials[1]);
    ringA.renderOrder = 4;
    ringB.renderOrder = 4;
    this.rippleMeshes = [ringA, ringB];
    this.rippleGroup.add(ringA, ringB);
  }

  public getYaw(): number {
    return this.yaw;
  }

  public get isSwimming(): boolean {
    return this.isSwimmingState && !this.pilotingBoatState && !this.drivingRoverState;
  }

  public get isPilotingBoat(): boolean {
    return this.pilotingBoatState;
  }

  public get isDrivingRover(): boolean {
    return this.drivingRoverState;
  }

  public get isInVehicle(): boolean {
    return this.pilotingBoatState || this.drivingRoverState;
  }

  public consumeOffshoreCurrentWarning(): boolean {
    if (!this.offshoreCurrentTriggered) {
      return false;
    }
    this.offshoreCurrentTriggered = false;
    return true;
  }

  public setPilotingBoat(piloting: boolean): void {
    if (piloting && this.seatedState) {
      this.seatedState = false;
      this.activeSeat = null;
      this.hasPreSitPos = false;
      this.torch.setEnabled(this.torchWasEnabledBeforeSit);
      this.torchWasEnabledBeforeSit = false;
    }
    if (this.pilotingBoatState === piloting) {
      return;
    }
    this.pilotingBoatState = piloting;
    if (piloting) {
      this.drivingRoverState = false;
    }
    this.syncHandheldTorchVisibility();
    this.velocity.set(0, 0, 0);
    this.isSwimmingState = false;
    this.isGrounded = !this.isInVehicle;
    this.actuallySprinting = false;
    this.lastHorizSpeed = 0;
    this.footstepPending = false;
    this.rippleGroup.visible = false;
    if (!this.isInVehicle) {
      this.mesh.root.rotation.order = 'XYZ';
      this.mesh.root.rotation.set(0, this.yaw, 0);
    }
  }

  public setDrivingRover(driving: boolean): void {
    if (driving && this.seatedState) {
      this.seatedState = false;
      this.activeSeat = null;
      this.hasPreSitPos = false;
      this.torch.setEnabled(this.torchWasEnabledBeforeSit);
      this.torchWasEnabledBeforeSit = false;
    }
    if (this.drivingRoverState === driving) {
      return;
    }
    this.drivingRoverState = driving;
    if (driving) {
      this.pilotingBoatState = false;
    }
    this.syncHandheldTorchVisibility();
    this.velocity.set(0, 0, 0);
    this.isSwimmingState = false;
    this.isGrounded = !this.isInVehicle;
    this.actuallySprinting = false;
    this.lastHorizSpeed = 0;
    this.footstepPending = false;
    this.rippleGroup.visible = false;
    if (!this.isInVehicle) {
      this.mesh.root.rotation.order = 'XYZ';
      this.mesh.root.rotation.set(0, this.yaw, 0);
    }
  }

  public get isSeated(): boolean {
    return this.seatedState;
  }

  public get isGroundedState(): boolean {
    return this.isGrounded;
  }

  public setBodyVisible(visible: boolean): void {
    this.mesh.setBodyVisible(visible);
  }

  public setCharacterModelMode(mode: CharacterModelMode): void {
    this.mesh.setCharacterModelMode(mode);
    this.syncHandheldTorchVisibility();
  }

  private syncHandheldTorchVisibility(): void {
    const allowed =
      !this.isInVehicle &&
      !this.seatedState &&
      !this.fishingActiveState &&
      !this.cookingActiveState;
    const showForRig = this.mesh.isUsingGlbModel() ? this.torch.isEnabled : true;
    this.torch.setHandheldVisible(allowed && showForRig);
  }

  public getSeatedEyeY(): number {
    return this.activeSeat ? this.activeSeat.y + 0.72 : this.position.y + 1.18;
  }

  public sitAt(seat: SeatAnchor): void {
    if (this.isInVehicle) {
      return;
    }
    if (!this.seatedState) {
      this.preSitPos.copy(this.position);
      this.hasPreSitPos = true;
      this.torchWasEnabledBeforeSit = this.torch.isEnabled;
    }
    this.seatedState = true;
    this.activeSeat = seat;
    this.seatedStandBlockTimer = 0;
    this.torch.setEnabled(false);
    this.torch.forceZeroBeam();
    this.syncHandheldTorchVisibility();
    this.isSwimmingState = false;
    this.isGrounded = true;
    this.velocity.set(0, 0, 0);
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.actuallySprinting = false;
    this.lastHorizSpeed = 0;
    this.footstepPending = false;
    this.rippleGroup.visible = false;

    this.position.set(seat.x, seat.y - 0.48, seat.z);
    this.yaw = seat.yaw;
    this.mesh.root.position.copy(this.position);
    this.mesh.root.rotation.order = 'XYZ';
    this.mesh.root.rotation.set(0, this.yaw, 0);
  }

  public standUp(collisionWorld: CollisionWorld): void {
    if (!this.seatedState) {
      return;
    }
    const seat = this.activeSeat;
    this.seatedState = false;
    this.activeSeat = null;
    this.seatedStandBlockTimer = 0;
    this.torch.setEnabled(this.torchWasEnabledBeforeSit);
    this.torchWasEnabledBeforeSit = false;
    this.syncHandheldTorchVisibility();
    this.velocity.set(0, 0, 0);
    this.isSwimmingState = false;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.footstepPhase = 0;
    this.lastStepHalfCycle = 0;

    if (this.hasPreSitPos) {
      const dx = this.preSitPos.x - this.position.x;
      const dz = this.preSitPos.z - this.position.z;
      if (dx * dx + dz * dz <= 3.2 * 3.2) {
        this.position.copy(this.preSitPos);
      } else if (seat) {
        const dirSign = seat.standBackward ? -1 : 1;
        this.position.set(
          seat.x + Math.sin(seat.yaw) * 0.85 * dirSign,
          seat.y,
          seat.z + Math.cos(seat.yaw) * 0.85 * dirSign,
        );
      }
    } else if (seat) {
      const dirSign = seat.standBackward ? -1 : 1;
      this.position.set(
        seat.x + Math.sin(seat.yaw) * 0.85 * dirSign,
        seat.y,
        seat.z + Math.cos(seat.yaw) * 0.85 * dirSign,
      );
    }

    this.hasPreSitPos = false;
    const prevX = this.position.x;
    const prevZ = this.position.z;
    collisionWorld.resolvePlayerPosition(prevX, prevZ, this.position, PLAYER_RADIUS);
    const supportY = collisionWorld.getSupportHeight(
      this.position.x,
      this.position.z,
      this.position.y + 0.6,
    );
    this.position.y = supportY;
    this.isGrounded = true;
    this.mesh.root.position.copy(this.position);
    this.mesh.root.rotation.order = 'XYZ';
    this.mesh.root.rotation.set(0, this.yaw, 0);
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
      Math.hypot(x, z) > OFFSHORE_HARD_RADIUS
    ) {
      return false;
    }

    const safeY = collisionWorld.getSupportHeight(x, z, 100);
    const onBridge = collisionWorld.isOnWaterBridgeSurface(x, z, safeY);
    const terrainY = getTerrainHeight(x, z);
    const waterDepth = WATER_LEVEL - terrainY;
    const startSwimming = !onBridge && waterDepth > SWIM_ENTER_DEPTH;

    this.position.set(x, startSwimming ? WATER_LEVEL - SWIM_SUBMERGE_OFFSET : safeY, z);
    collisionWorld.resolvePlayerPosition(x, z, this.position, PLAYER_RADIUS);

    if (startSwimming) {
      const resolvedTerrain = getTerrainHeight(this.position.x, this.position.z);
      const resolvedDepth = WATER_LEVEL - resolvedTerrain;
      if (resolvedDepth > SWIM_EXIT_DEPTH) {
        this.isSwimmingState = true;
        this.isGrounded = false;
        this.position.y = Math.max(resolvedTerrain, WATER_LEVEL - SWIM_SUBMERGE_OFFSET);
      } else {
        this.isSwimmingState = false;
        this.isGrounded = true;
        this.position.y = collisionWorld.getSupportHeight(
          this.position.x,
          this.position.z,
          100,
        );
      }
    } else {
      this.isSwimmingState = false;
      this.isGrounded = true;
      this.position.y = collisionWorld.getSupportHeight(
        this.position.x,
        this.position.z,
        100,
      );
    }

    if (this.seatedState) {
      this.torch.setEnabled(this.torchWasEnabledBeforeSit);
      this.torchWasEnabledBeforeSit = false;
    }
    this.seatedState = false;
    this.activeSeat = null;
    this.hasPreSitPos = false;
    this.syncHandheldTorchVisibility();
    this.velocity.set(0, 0, 0);
    this.yaw = yaw;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.footstepPhase = 0;
    this.lastStepHalfCycle = 0;
    this.swimStrokePhase = 0;
    this.lastSwimHalfCycle = 0;
    this.footstepPending = false;
    this.actuallySprinting = false;
    this.lastHorizSpeed = 0;
    this.offshoreCurrentTriggered = false;
    this.rippleGroup.visible = false;

    this.mesh.root.position.copy(this.position);
    this.mesh.root.rotation.order = 'XYZ';
    this.mesh.root.rotation.set(0, this.yaw, 0);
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
    scene.add(this.rippleGroup);
    this.torch.attachToScene(scene);
    void this.loadExternalSurvivorIfConfigured();
  }

  public isTorchEnabled(): boolean {
    return this.seatedState ? false : this.torch.isEnabled;
  }

  public getPreferredTorchEnabled(): boolean {
    return this.seatedState ? this.torchWasEnabledBeforeSit : this.torch.isEnabled;
  }

  public setTorchEnabled(enabled: boolean): void {
    if (this.seatedState) {
      this.torchWasEnabledBeforeSit = enabled;
      this.torch.setEnabled(false);
      this.torch.forceZeroBeam();
      this.syncHandheldTorchVisibility();
      return;
    }
    this.torch.setEnabled(enabled);
    this.syncHandheldTorchVisibility();
  }

  public triggerInteractAnimation(): void {
    this.mesh.triggerInteractReach();
  }

  public getActiveSeatId(): string | null {
    return this.seatedState && this.activeSeat ? this.activeSeat.id : null;
  }

  public getActiveSeatYaw(): number {
    return this.seatedState && this.activeSeat ? this.activeSeat.yaw : this.yaw;
  }

  public blockSeatedStandBriefly(seconds: number): void {
    this.seatedStandBlockTimer = Math.max(this.seatedStandBlockTimer, seconds);
  }

  public setFishingState(
    active: boolean,
    phase: FishingAnimPhase = 'idle',
    phaseProgress = 0,
    bitePull = 0,
    relativeYaw = 0,
  ): void {
    this.fishingActiveState = active;
    this.fishingPhase = active ? phase : 'idle';
    this.fishingPhaseProgress = active ? phaseProgress : 0;
    this.fishingBitePull = active ? bitePull : 0;
    this.fishingRelativeYaw = active ? relativeYaw : 0;
    this.syncHandheldTorchVisibility();
    if (active) {
      this.torch.setFirstPersonMeshVisible(false);
    }
  }

  public setCookingState(active: boolean, progress = 0): void {
    this.cookingActiveState = active;
    this.cookingProgress = active ? progress : 0;
    this.syncHandheldTorchVisibility();
    if (active) {
      this.torch.setFirstPersonMeshVisible(false);
    }
  }

  public faceYawSmooth(targetYaw: number, deltaSeconds: number): void {
    let diff = targetYaw - this.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    const blend = 1 - Math.exp(-14.0 * Math.min(Math.max(deltaSeconds, 0), 0.05));
    this.yaw += diff * blend;
    this.mesh.root.rotation.y = this.yaw;
  }

  public faceSeatedYawSmooth(targetYaw: number, deltaSeconds: number): void {
    let diff = targetYaw - this.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    const blend = 1 - Math.exp(-12.0 * Math.min(Math.max(deltaSeconds, 0), 0.05));
    this.yaw += diff * blend;
    this.mesh.root.rotation.y = this.yaw;
  }

  public updateSeatedInBoat(
    deltaSeconds: number,
    elapsedSeconds: number,
    seatWorldPos: THREE.Vector3,
    boatYaw: number,
    hullPitch: number,
    hullRoll: number,
    steerVisual: number,
    torchToggleQueued: boolean,
  ): void {
    const dt = Math.min(deltaSeconds, 0.05);
    if (torchToggleQueued) {
      this.torch.toggle();
      this.syncHandheldTorchVisibility();
    }

    this.position.copy(seatWorldPos);
    this.yaw = boatYaw;
    this.velocity.set(0, 0, 0);
    this.isSwimmingState = false;
    this.isGrounded = false;
    this.actuallySprinting = false;
    this.lastHorizSpeed = 0;
    this.rippleGroup.visible = false;

    this.mesh.root.position.copy(seatWorldPos);
    this.mesh.root.rotation.order = 'YXZ';
    this.mesh.root.rotation.set(hullPitch, boatYaw, hullRoll);

    this.mesh.updateAnimation(
      dt,
      elapsedSeconds,
      'boat_seated',
      0,
      0,
      false,
      false,
      0,
      0,
      steerVisual,
      this.fishingActiveState,
      this.fishingPhase,
      this.fishingPhaseProgress,
      this.fishingBitePull,
      this.fishingRelativeYaw,
      this.cookingActiveState,
      this.cookingProgress,
    );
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
    isFirstPerson = false,
  ): void {
    const dt = Math.min(deltaSeconds, 0.05);

    if (this.seatedState) {
      if (this.seatedStandBlockTimer > 0) {
        this.seatedStandBlockTimer = Math.max(0, this.seatedStandBlockTimer - dt);
      }
      const standTriggeredByJump = input.jumpQueued;
      const canStand = this.seatedStandBlockTimer <= 0;
      if (canStand && (input.moveMagnitude > 0.22 || standTriggeredByJump)) {
        this.standUp(collisionWorld);
        if (standTriggeredByJump) {
          if (input.torchToggleQueued) {
            this.torch.toggle();
            this.syncHandheldTorchVisibility();
          }
          const sinCam = Math.sin(cameraYaw);
          const cosCam = Math.cos(cameraYaw);
          const camLookYaw = Math.atan2(-sinCam, -cosCam);
          let torchYawDiff = camLookYaw - this.yaw;
          while (torchYawDiff > Math.PI) torchYawDiff -= Math.PI * 2;
          while (torchYawDiff < -Math.PI) torchYawDiff += Math.PI * 2;
          const clampedTorchYaw = THREE.MathUtils.clamp(torchYawDiff, -0.88, 0.88);
          const torchAimPitch = THREE.MathUtils.clamp(-cameraPitch * 0.55 - 0.04, -0.45, 0.32);

          this.mesh.updateAnimation(
            dt,
            elapsedSeconds,
            'idle',
            0,
            0,
            false,
            this.torch.isEnabled,
            clampedTorchYaw,
            torchAimPitch,
          );
          if (!isFirstPerson) {
            this.torch.setFirstPersonMeshVisible(false);
            this.torch.update(dt, this.yaw, cameraYaw, cameraPitch, nightFactor, torchBatteryNorm);
          }
          return;
        }
      } else {
        this.torch.setEnabled(false);
        this.torch.forceZeroBeam();
        this.syncHandheldTorchVisibility();
        if (this.activeSeat) {
          this.position.set(this.activeSeat.x, this.activeSeat.y - 0.48, this.activeSeat.z);
          if (!(this.fishingActiveState && this.activeSeat.id.startsWith('campfire_log_'))) {
            let diff = this.activeSeat.yaw - this.yaw;
            while (diff > Math.PI) diff -= Math.PI * 2;
            while (diff < -Math.PI) diff += Math.PI * 2;
            const blend = 1 - Math.exp(-10.0 * dt);
            this.yaw += diff * blend;
          }
        }
        this.velocity.set(0, 0, 0);
        this.isGrounded = true;
        this.actuallySprinting = false;
        this.lastHorizSpeed = 0;
        this.footstepPending = false;
        this.mesh.root.position.copy(this.position);
        this.mesh.root.rotation.order = 'XYZ';
        this.mesh.root.rotation.set(0, this.yaw, 0);

        this.mesh.updateAnimation(
          dt,
          elapsedSeconds,
          'seated',
          0,
          0,
          false,
          false,
          0,
          0,
          0,
          this.fishingActiveState,
          this.fishingPhase,
          this.fishingPhaseProgress,
          this.fishingBitePull,
          this.fishingRelativeYaw,
          this.cookingActiveState,
          this.cookingProgress,
        );
        return;
      }
    }

    const prevX = this.position.x;
    const prevY = this.position.y;
    const prevZ = this.position.z;
    const wasGrounded = this.isGrounded;
    const wasSwimming = this.isSwimmingState;
    const prevVelY = this.velocity.y;

    this.mesh.root.rotation.order = 'XYZ';
    this.mesh.root.rotation.x = 0;
    this.mesh.root.rotation.z = 0;

    if (input.torchToggleQueued) {
      this.torch.toggle();
      this.syncHandheldTorchVisibility();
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
    const maxSpeed = this.isSwimmingState
      ? effectiveSprint
        ? SWIM_SPRINT_SPEED
        : SWIM_CALM_SPEED
      : effectiveSprint
        ? SPRINT_SPEED
        : WALK_SPEED;
    const targetSpeed = wishLen > 1e-4 ? maxSpeed * clampedMag : 0;

    const targetVx = wishX * targetSpeed;
    const targetVz = wishZ * targetSpeed;

    const accelRate = this.isSwimmingState
      ? targetSpeed > 0.05
        ? SWIM_ACCEL
        : SWIM_DECEL
      : this.isGrounded
        ? targetSpeed > 0.05
          ? GROUND_ACCEL
          : GROUND_DECEL
        : AIR_ACCEL;
    const horizBlend = 1 - Math.exp(-accelRate * dt);

    this.velocity.x += (targetVx - this.velocity.x) * horizBlend;
    this.velocity.z += (targetVz - this.velocity.z) * horizBlend;

    // In 1st-person align survivor yaw directly to camera gaze for true strafing & accurate map arrow;
    // in 3rd-person smoothly interpolate yaw toward movement vector
    if (isFirstPerson) {
      this.yaw = Math.atan2(-sinCam, -cosCam);
    } else if (wishLen > 1e-4 && clampedMag > 0.06) {
      const targetYaw = Math.atan2(wishX, wishZ);
      let diff = targetYaw - this.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      const yawBlend = 1 - Math.exp(-(this.isSwimmingState ? 8.5 : 12.5) * dt);
      this.yaw += diff * yawBlend;
    }

    // Coyote time & jump buffer (disabled while swimming)
    if (this.isSwimmingState) {
      this.coyoteTimer = 0;
      this.jumpBufferTimer = 0;
    } else {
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
    }

    // Horizontal motion + obstacle collision resolution
    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;

    // Gentle offshore current pushback & turn when swimming far out (> 330m)
    const radialDist = Math.hypot(this.position.x, this.position.z);
    if (radialDist > OFFSHORE_CURRENT_RADIUS && radialDist > 1e-4) {
      const invR = 1 / radialDist;
      const inwardX = -this.position.x * invR;
      const inwardZ = -this.position.z * invR;
      const excess = THREE.MathUtils.clamp(
        (radialDist - OFFSHORE_CURRENT_RADIUS) / (OFFSHORE_HARD_RADIUS - OFFSHORE_CURRENT_RADIUS),
        0,
        1,
      );
      this.velocity.x += inwardX * (8.5 + excess * 14.0) * dt;
      this.velocity.z += inwardZ * (8.5 + excess * 14.0) * dt;
      this.position.x += inwardX * (1.2 + excess * 3.2) * dt;
      this.position.z += inwardZ * (1.2 + excess * 3.2) * dt;

      if (!isFirstPerson) {
        const inwardYaw = Math.atan2(inwardX, inwardZ);
        let yawDiff = inwardYaw - this.yaw;
        while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
        while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
        this.yaw += yawDiff * Math.min(1, (1.8 + excess * 2.5) * dt);
      }
      this.offshoreCurrentTriggered = true;
    }

    collisionWorld.resolvePlayerPosition(prevX, prevZ, this.position, PLAYER_RADIUS);

    const terrainY = getTerrainHeight(this.position.x, this.position.z);
    const waveY = getOceanWaveHeight(this.position.x, this.position.z, elapsedSeconds);
    const waterDepth = WATER_LEVEL - terrainY;
    const onElevatedBridge = collisionWorld.isOnWaterBridgeSurface(
      this.position.x,
      this.position.z,
      prevY,
    );

    if (!this.isSwimmingState) {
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
        this.position.y = groundY;
        this.velocity.y = 0;
        this.isGrounded = true;
      } else {
        this.isGrounded = false;
      }

      if (!onElevatedBridge && waterDepth > SWIM_ENTER_DEPTH && this.position.y <= waveY + 0.12) {
        this.isSwimmingState = true;
        this.isGrounded = false;
        this.coyoteTimer = 0;
        this.jumpBufferTimer = 0;
        this.velocity.y *= 0.35;
        this.swimStrokePhase = 0;
        this.lastSwimHalfCycle = 0;

        if (!wasGrounded || prevVelY < -2.0) {
          this.footstepEventScratch.isSprint = false;
          this.footstepEventScratch.isLanding = false;
          this.footstepEventScratch.isSwimStroke = false;
          this.footstepEventScratch.isWaterEntry = true;
          this.footstepPending = true;
        }
      }
    } else if (onElevatedBridge || waterDepth < SWIM_EXIT_DEPTH) {
      // Seamlessly step back onto shallow sand, pier, or footbridge
      this.isSwimmingState = false;
      const supportY = collisionWorld.getSupportHeight(
        this.position.x,
        this.position.z,
        Math.max(prevY, waveY),
      );
      if (this.position.y < supportY) {
        this.position.y = supportY;
      }
      this.velocity.y = 0;
      this.isGrounded = this.position.y <= supportY + 0.08;
    } else {
      // Buoyant wave-following swimming height
      this.isGrounded = false;
      if (Math.abs(this.velocity.y) > 0.01) {
        this.velocity.y *= Math.exp(-8.5 * dt);
        this.position.y += this.velocity.y * dt;
      }
      const targetSwimY = Math.max(terrainY, waveY - SWIM_SUBMERGE_OFFSET);
      this.position.y = THREE.MathUtils.damp(this.position.y, targetSwimY, 7.5, dt);
    }

    this.mesh.root.position.copy(this.position);
    this.mesh.root.rotation.y = this.yaw;

    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    this.lastHorizSpeed = horizSpeed;
    if (this.isSwimmingState) {
      // Calm swimming uses 0 stamina; Sprint triggers faster freestyle swim
      this.actuallySprinting = effectiveSprint && horizSpeed > 0.45;
    } else {
      this.actuallySprinting = effectiveSprint && this.isGrounded && horizSpeed > 1.2;
    }

    let animState: SurvivorAnimState = 'idle';
    if (this.isSwimmingState) {
      if (horizSpeed > 0.4) {
        animState = this.actuallySprinting ? 'swim_sprint' : 'swim';
      } else {
        animState = 'swim_idle';
      }
    } else if (!this.isGrounded) {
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

    const justLanded = !this.isSwimmingState && !wasGrounded && this.isGrounded && prevVelY < -2.4;
    if (this.isSwimmingState) {
      this.footstepPhase = 0;
      this.lastStepHalfCycle = 0;
      if (horizSpeed > 0.45) {
        const strokeRate = this.actuallySprinting
          ? Math.max(7.8, horizSpeed * 1.95)
          : Math.max(4.8, horizSpeed * 1.9);
        this.swimStrokePhase += dt * strokeRate;
        const halfCycle = Math.floor((this.swimStrokePhase + Math.PI * 0.25) / Math.PI);
        if (halfCycle !== this.lastSwimHalfCycle) {
          this.lastSwimHalfCycle = halfCycle;
          this.footstepEventScratch.isSprint = this.actuallySprinting;
          this.footstepEventScratch.isLanding = false;
          this.footstepEventScratch.isSwimStroke = true;
          this.footstepEventScratch.isWaterEntry = false;
          this.footstepPending = true;
        }
      } else {
        this.swimStrokePhase = 0;
        this.lastSwimHalfCycle = 0;
      }
    } else {
      this.swimStrokePhase = 0;
      this.lastSwimHalfCycle = 0;
      if (justLanded) {
        this.footstepEventScratch.isSprint = effectiveSprint;
        this.footstepEventScratch.isLanding = true;
        this.footstepEventScratch.isSwimStroke = false;
        this.footstepEventScratch.isWaterEntry = false;
        this.footstepPending = true;
      } else if (this.isGrounded && horizSpeed > 0.45 && !wasSwimming) {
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
          this.footstepEventScratch.isSwimStroke = false;
          this.footstepEventScratch.isWaterEntry = false;
          this.footstepPending = true;
        }
      } else {
        this.footstepPhase = 0;
        this.lastStepHalfCycle = 0;
      }
    }

    this.updateSwimRipples(dt, waveY, horizSpeed);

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
      0,
      this.fishingActiveState,
      this.fishingPhase,
      this.fishingPhaseProgress,
      this.fishingBitePull,
      this.fishingRelativeYaw,
      this.cookingActiveState,
      this.cookingProgress,
    );

    if (isFirstPerson) {
      return;
    }

    this.torch.setFirstPersonMeshVisible(false);
    if (this.isSwimmingState && horizSpeed > 0.4) {
      this.steadyTorchOriginScratch.set(
        this.position.x + Math.sin(this.yaw) * 0.42,
        this.position.y + 1.24,
        this.position.z + Math.cos(this.yaw) * 0.42,
      );
      this.torch.update(
        dt,
        this.yaw,
        cameraYaw,
        cameraPitch,
        nightFactor,
        torchBatteryNorm,
        this.steadyTorchOriginScratch,
      );
    } else {
      this.torch.update(dt, this.yaw, cameraYaw, cameraPitch, nightFactor, torchBatteryNorm);
    }
  }

  public updateFirstPersonTorch(
    deltaSeconds: number,
    elapsedSeconds: number,
    camera: THREE.PerspectiveCamera,
    nightFactor: number,
    batteryLevel: number,
    binocularsActive: boolean,
  ): void {
    if (this.seatedState || this.isInVehicle) {
      this.torch.setFirstPersonMeshVisible(false);
      return;
    }
    const showHandheldMesh =
      !this.isSwimmingState && !binocularsActive && !this.fishingActiveState;
    this.torch.updateFirstPerson(
      deltaSeconds,
      elapsedSeconds,
      camera,
      nightFactor,
      batteryLevel,
      showHandheldMesh,
      this.lastHorizSpeed,
      this.actuallySprinting,
    );
  }

  public dispose(): void {
    this.isDisposed = true;
    this.rippleGroup.removeFromParent();
    this.rippleGeo.dispose();
    this.rippleMaterials[0].dispose();
    this.rippleMaterials[1].dispose();
    this.rippleTexture.dispose();
    this.assetLoader.dispose();
    this.torch.dispose();
    this.mesh.dispose();
  }

  private updateSwimRipples(dt: number, waveY: number, horizSpeed: number): void {
    if (!this.isSwimmingState || this.isInVehicle) {
      if (this.rippleGroup.visible) {
        this.rippleGroup.visible = false;
      }
      return;
    }

    this.rippleGroup.visible = true;
    this.rippleGroup.position.set(this.position.x, waveY + 0.055, this.position.z);

    const rate = horizSpeed > 0.4 ? (this.actuallySprinting ? 1.15 : 0.78) : 0.45;
    this.ripplePhase = (this.ripplePhase + dt * rate) % 1;
    const baseOpacity = horizSpeed > 0.4 ? (this.actuallySprinting ? 0.56 : 0.44) : 0.26;

    for (let i = 0; i < 2; i += 1) {
      const p = (this.ripplePhase + i * 0.5) % 1;
      const scale = 0.46 + p * 1.38;
      this.rippleMeshes[i].scale.set(scale, 1, scale);
      this.rippleMaterials[i].opacity = Math.sin(p * Math.PI) * baseOpacity;
    }
  }

  private async loadExternalSurvivorIfConfigured(): Promise<void> {
    const result = await this.assetLoader.loadManifestCharacters();
    if (!result) {
      return;
    }
    if (this.isDisposed) {
      result.civilianAsset?.dispose();
      result.explorerAsset?.dispose();
      return;
    }

    this.mesh.attachGlbCharacters(result.civilianAsset, result.explorerAsset, {
      scale: result.manifest.survivorScale,
      yOffset: result.manifest.survivorYOffset,
      yawOffset: result.manifest.survivorYawOffset,
    });
    this.syncHandheldTorchVisibility();
  }
}
