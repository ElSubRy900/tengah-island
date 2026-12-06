import * as THREE from 'three';
import type { InputState } from '../input/InputState';
import type { CollisionWorld } from '../world/CollisionWorld';
import { mergeAndDisposeParts, pushTransformedPart } from '../world/GeometryUtils';
import type { ProceduralTextureLibrary } from '../world/ProceduralTextures';
import {
  OFFSHORE_HARD_RADIUS,
  ROVER_HOME_POSE,
  WATER_LEVEL,
  getTerrainHeight,
} from '../world/Terrain';

const BOARD_RADIUS = 3.2;
const BOARD_MAX_Y_DIFF = 2.6;
const EXIT_MAX_SPEED = 3.2;
const ROVER_COLLISION_RADIUS = 1.05;
const MAX_WATER_DEPTH = 0.5;
const WHEEL_RADIUS = 0.38;

const CRUISE_MAX_SPEED = 11.8;
const BOOST_MAX_SPEED = 17.6;
const REVERSE_MAX_SPEED = 5.0;
const FORWARD_ACCEL = 11.5;
const BOOST_ACCEL = 16.8;
const REVERSE_ACCEL = 8.2;
const BRAKE_DECEL = 16.0;
const ROLLING_DRAG = 3.6;
const MAX_STEER_RATE_RAD = 1.95;

const CHASSIS_WATER_PROBES: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [0.82, 1.55],
  [-0.82, 1.55],
  [0.82, -1.55],
  [-0.82, -1.55],
];

const EXIT_CANDIDATE_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [1.56, -0.05], // Driver door side (+X)
  [1.56, 0.72],
  [1.56, -0.82],
  [-1.56, -0.05], // Passenger side (-X)
  [-1.56, 0.72],
  [0, -2.35], // Rear tailgate
  [0, 2.35], // Front bumper
];

export interface RoverMapPose {
  x: number;
  z: number;
  yaw: number;
  driven: boolean;
}

export interface RoverUpdateResult {
  speed: number;
  speedNorm: number;
  boosting: boolean;
  bumpIntensity: number;
  waterBlocked: boolean;
}

export interface RoverExitSpot {
  x: number;
  z: number;
}

export class IslandRover {
  public readonly root = new THREE.Group();
  public readonly position = new THREE.Vector3(ROVER_HOME_POSE.x, 0, ROVER_HOME_POSE.z);

  private readonly bodyPivot = new THREE.Group();
  private readonly seatAnchor = new THREE.Object3D();
  private readonly cockpitEyeAnchor = new THREE.Object3D();
  private readonly headlampAnchor = new THREE.Object3D();
  private readonly steeringWheelPivot = new THREE.Group();

  private readonly frontLeftSteer = new THREE.Group();
  private readonly frontRightSteer = new THREE.Group();
  private readonly frontLeftSpin = new THREE.Group();
  private readonly frontRightSpin = new THREE.Group();
  private readonly rearLeftSpin = new THREE.Group();
  private readonly rearRightSpin = new THREE.Group();

  private readonly windshieldMat: THREE.MeshStandardMaterial;
  private readonly headlampLensMat: THREE.MeshStandardMaterial;
  private readonly tailLightMat: THREE.MeshStandardMaterial;
  private readonly headlampHalos: [THREE.Sprite, THREE.Sprite];
  private readonly headlampHaloMat: THREE.SpriteMaterial;

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly tempResolveVec = new THREE.Vector3();

  private yawValue: number = ROVER_HOME_POSE.yaw;
  private forwardSpeed = 0;
  private smoothSteer = 0;
  private currentPitch = 0;
  private currentRoll = 0;
  private wheelSpinAngle = 0;
  private bumpPitchJolt = 0;
  private bumpCooldown = 0;

  constructor(textures: ProceduralTextureLibrary) {
    this.root.name = 'TengahIslandUtilityRover';
    this.root.position.copy(this.position);
    this.root.rotation.y = this.yawValue;

    this.bodyPivot.name = 'IslandRoverBodyPivot';
    this.root.add(this.bodyPivot);

    const bodyPaintMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x356861,
        roughness: 0.36,
        metalness: 0.24,
        envMapIntensity: 1.35,
      }),
    );

    const creamStripeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xece3d2,
        roughness: 0.4,
        metalness: 0.14,
        envMapIntensity: 1.1,
      }),
    );

    const chassisMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x20242a,
        roughness: 0.68,
        metalness: 0.35,
      }),
    );

    const timberBedMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x9b7956,
        map: textures.pierTimber.map,
        roughnessMap: textures.pierTimber.roughnessMap,
        roughness: 0.88,
      }),
    );

    const seatLeatherMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x9c623b,
        roughness: 0.72,
      }),
    );

    const metalTrimMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc2cbd4,
        roughness: 0.25,
        metalness: 0.84,
        envMapIntensity: 1.55,
      }),
    );

    this.windshieldMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1e3848,
        roughness: 0.08,
        metalness: 0.75,
        transparent: true,
        opacity: 0.66,
        envMapIntensity: 1.8,
      }),
    );

    const dashGaugeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x9af0ff,
        emissive: 0x42d2f0,
        emissiveIntensity: 0.85,
        roughness: 0.22,
      }),
    );

    const tireMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1a1d22,
        roughness: 0.86,
        metalness: 0.08,
      }),
    );

    const rimMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x9aa4ae,
        roughness: 0.28,
        metalness: 0.78,
        envMapIntensity: 1.4,
      }),
    );

    this.headlampLensMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xfff3d8,
        emissive: 0xffe4ad,
        emissiveIntensity: 0.08,
        roughness: 0.16,
      }),
    );

    this.tailLightMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x7a1a18,
        emissive: 0xff2b1e,
        emissiveIntensity: 0.22,
        roughness: 0.25,
      }),
    );

    const dummy = new THREE.Object3D();
    const paintParts: THREE.BufferGeometry[] = [];
    const stripeParts: THREE.BufferGeometry[] = [];
    const chassisParts: THREE.BufferGeometry[] = [];
    const timberParts: THREE.BufferGeometry[] = [];
    const seatParts: THREE.BufferGeometry[] = [];
    const metalParts: THREE.BufferGeometry[] = [];
    const glassParts: THREE.BufferGeometry[] = [];
    const gaugeParts: THREE.BufferGeometry[] = [];
    const tailParts: THREE.BufferGeometry[] = [];

    const pushBox = (
      bucket: THREE.BufferGeometry[],
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      rx = 0,
      ry = 0,
      rz = 0,
    ): void => {
      const geo = new THREE.BoxGeometry(w, h, d);
      dummy.position.set(x, y, z);
      dummy.rotation.set(rx, ry, rz);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      pushTransformedPart(bucket, geo, dummy.matrix);
      geo.dispose();
    };

    const pushCyl = (
      bucket: THREE.BufferGeometry[],
      rt: number,
      rb: number,
      h: number,
      x: number,
      y: number,
      z: number,
      rx = 0,
      ry = 0,
      rz = 0,
      seg = 8,
    ): void => {
      const geo = new THREE.CylinderGeometry(rt, rb, h, seg);
      dummy.position.set(x, y, z);
      dummy.rotation.set(rx, ry, rz);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      pushTransformedPart(bucket, geo, dummy.matrix);
      geo.dispose();
    };

    // 1. Lower Chassis Frame, Bumpers, Wheel Arch Flares & Rocker Rails (+Z = Front, -Z = Rear)
    pushBox(chassisParts, 1.38, 0.16, 3.28, 0, 0.38, 0);
    pushBox(chassisParts, 1.72, 0.16, 0.22, 0, 0.48, 1.72); // Front bumper
    pushBox(chassisParts, 1.72, 0.16, 0.2, 0, 0.48, -1.72); // Rear bumper
    pushBox(metalParts, 1.24, 0.08, 0.06, 0, 0.42, 1.82); // Front skid plate lip
    // Tubular front bull-bar
    pushCyl(chassisParts, 0.032, 0.032, 1.18, 0, 0.84, 1.78, 0, 0, Math.PI / 2);
    pushCyl(chassisParts, 0.032, 0.032, 0.34, -0.44, 0.68, 1.78);
    pushCyl(chassisParts, 0.032, 0.032, 0.34, 0.44, 0.68, 1.78);

    // Side rocker steps & sculpted matte fender flares over all 4 wheels
    for (const side of [-1, 1] as const) {
      pushBox(chassisParts, 0.14, 0.08, 1.44, side * 0.84, 0.38, 0.02);
      for (const wz of [1.12, -1.08]) {
        pushBox(chassisParts, 0.2, 0.08, 0.56, side * 0.82, 0.84, wz);
        pushBox(chassisParts, 0.18, 0.24, 0.12, side * 0.82, 0.72, wz + 0.32, 0.45, 0, 0);
        pushBox(chassisParts, 0.18, 0.24, 0.12, side * 0.82, 0.72, wz - 0.32, -0.45, 0, 0);
      }
    }

    // 2. Sculpted Front Nose, Hood, Grille, Cutaway Cabin Tub & Rear Pickup Utility Bed
    pushBox(paintParts, 1.54, 0.48, 1.06, 0, 0.76, 1.18); // Front engine bay
    pushBox(paintParts, 1.5, 0.14, 1.02, 0, 1.04, 1.14, 0.07, 0, 0); // Hood crown
    pushBox(stripeParts, 1.58, 0.12, 3.36, 0, 0.66, 0); // Coastal sand beltline stripe
    pushBox(chassisParts, 0.94, 0.28, 0.08, 0, 0.8, 1.71); // Front grille recess
    for (let g = -3; g <= 3; g += 1) {
      pushBox(metalParts, 0.035, 0.22, 0.04, g * 0.12, 0.8, 1.74);
    }

    // Cabin floor pan + low cutaway safari doors + B-pillar bulkhead
    pushBox(chassisParts, 1.52, 0.1, 1.24, 0, 0.44, 0.08);
    for (const side of [-1, 1] as const) {
      pushBox(paintParts, 0.12, 0.4, 1.18, side * 0.74, 0.66, 0.06); // Low door sills
      pushBox(paintParts, 0.14, 0.54, 0.22, side * 0.73, 0.88, -0.48); // Cabin rear pillar
    }
    pushBox(paintParts, 1.58, 0.54, 0.14, 0, 0.78, -0.52); // Cab-to-bed bulkhead

    // Open rear utility pickup bed (side walls, tailgate, teak bed deck & cargo crate)
    pushBox(timberParts, 1.44, 0.08, 1.22, 0, 0.54, -1.16);
    for (const side of [-1, 1] as const) {
      pushBox(paintParts, 0.14, 0.54, 1.28, side * 0.73, 0.8, -1.16);
    }
    pushBox(paintParts, 1.58, 0.5, 0.14, 0, 0.78, -1.7); // Tailgate
    pushBox(metalParts, 0.26, 0.05, 0.04, 0, 0.94, -1.78); // Tailgate handle
    // Small utility toolbox tucked neatly in rear bed corner
    pushBox(metalParts, 0.56, 0.32, 0.42, -0.34, 0.74, -0.88);
    pushBox(chassisParts, 0.58, 0.06, 0.44, -0.34, 0.91, -0.88);

    // 3. Windshield Frame, Tinted Glass & Tubular Roll-Bar Cage
    pushBox(paintParts, 1.52, 0.12, 0.14, 0, 1.06, 0.64); // Cowl
    pushBox(chassisParts, 1.44, 0.08, 0.08, 0, 1.72, 0.4); // Upper windshield frame
    for (const side of [-1, 1] as const) {
      pushBox(chassisParts, 0.08, 0.72, 0.08, side * 0.7, 1.38, 0.52, -0.34, 0, 0);
    }
    pushBox(glassParts, 1.32, 0.64, 0.03, 0, 1.38, 0.52, -0.34, 0, 0);

    // Roll-bar hoop behind cabin + diagonal rear bed braces
    for (const side of [-1, 1] as const) {
      pushCyl(chassisParts, 0.038, 0.038, 0.86, side * 0.68, 1.44, -0.46);
      pushCyl(chassisParts, 0.034, 0.034, 1.15, side * 0.66, 1.4, -0.94, -0.78, 0, 0);
    }
    pushCyl(chassisParts, 0.038, 0.038, 1.4, 0, 1.86, -0.46, 0, 0, Math.PI / 2);

    // 4. Cabin Dashboard, Gauges & Twin Bucket Seats (driver on +X matching seatAnchor)
    pushBox(chassisParts, 1.38, 0.34, 0.3, 0, 0.9, 0.52);
    pushBox(gaugeParts, 0.34, 0.11, 0.04, 0.36, 0.98, 0.37, -0.25, 0, 0);

    for (const sx of [0.36, -0.36]) {
      pushBox(chassisParts, 0.42, 0.24, 0.44, sx, 0.6, -0.2); // Seat pedestal
      pushBox(seatParts, 0.48, 0.12, 0.48, sx, 0.75, -0.2); // Seat cushion (top y = 0.81)
      pushBox(seatParts, 0.46, 0.48, 0.12, sx, 1.02, -0.42, -0.1, 0, 0); // Backrest
      pushBox(seatParts, 0.24, 0.16, 0.1, sx, 1.3, -0.45); // Headrest
    }

    // 5. Twin Front Headlamps & Rear Tail-Lights
    for (const side of [-1, 1] as const) {
      pushCyl(metalParts, 0.12, 0.11, 0.1, side * 0.56, 0.86, 1.7, Math.PI / 2, 0, 0, 12);
      pushBox(tailParts, 0.18, 0.11, 0.06, side * 0.64, 0.88, -1.75);
    }

    // Commit merged static meshes onto bodyPivot
    const addMerged = (
      parts: THREE.BufferGeometry[],
      mat: THREE.Material,
      keepUv: boolean,
      castShadow: boolean,
    ): THREE.Mesh => {
      const mesh = new THREE.Mesh(
        this.trackGeo(mergeAndDisposeParts(parts, { keepUv })),
        mat,
      );
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      this.bodyPivot.add(mesh);
      return mesh;
    };

    addMerged(paintParts, bodyPaintMat, false, true);
    addMerged(stripeParts, creamStripeMat, false, true);
    addMerged(chassisParts, chassisMat, false, true);
    addMerged(timberParts, timberBedMat, true, false);
    addMerged(seatParts, seatLeatherMat, false, false);
    addMerged(metalParts, metalTrimMat, false, true);
    addMerged(glassParts, this.windshieldMat, false, false);
    addMerged(gaugeParts, dashGaugeMat, false, false);
    addMerged(tailParts, this.tailLightMat, false, false);

    // Twin emissive front headlamp lenses + additive halos (zero WebGL lights!)
    const lensGeo = this.trackGeo(new THREE.CylinderGeometry(0.095, 0.095, 0.03, 12));
    lensGeo.rotateX(Math.PI / 2);
    const leftLens = new THREE.Mesh(lensGeo, this.headlampLensMat);
    leftLens.position.set(0.56, 0.86, 1.74);
    const rightLens = new THREE.Mesh(lensGeo, this.headlampLensMat);
    rightLens.position.set(-0.56, 0.86, 1.74);
    this.bodyPivot.add(leftLens, rightLens);

    this.headlampHaloMat = this.trackMat(
      new THREE.SpriteMaterial({
        map: textures.radialGlow,
        color: 0xffe8b5,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );

    const haloL = new THREE.Sprite(this.headlampHaloMat);
    haloL.position.set(0.56, 0.86, 1.8);
    haloL.scale.set(1.2, 1.2, 1);
    haloL.renderOrder = 12;
    haloL.visible = false;

    const haloR = new THREE.Sprite(this.headlampHaloMat);
    haloR.position.set(-0.56, 0.86, 1.8);
    haloR.scale.set(1.2, 1.2, 1);
    haloR.renderOrder = 12;
    haloR.visible = false;
    this.bodyPivot.add(haloL, haloR);
    this.headlampHalos = [haloL, haloR];

    this.headlampAnchor.position.set(0, 0.88, 1.8);
    this.bodyPivot.add(this.headlampAnchor);

    // 6. Rotating Driver Steering Wheel
    this.steeringWheelPivot.position.set(0.36, 1.1, 0.38);
    this.steeringWheelPivot.rotation.x = -0.38;
    this.bodyPivot.add(this.steeringWheelPivot);

    const wheelRimGeo = this.trackGeo(new THREE.TorusGeometry(0.15, 0.022, 6, 16));
    const wheelRim = new THREE.Mesh(wheelRimGeo, chassisMat);
    const wheelHubGeo = this.trackGeo(new THREE.CylinderGeometry(0.04, 0.04, 0.08, 8));
    wheelHubGeo.rotateX(Math.PI / 2);
    const wheelHub = new THREE.Mesh(wheelHubGeo, metalTrimMat);
    const wheelSpokeGeo = this.trackGeo(new THREE.BoxGeometry(0.26, 0.024, 0.016));
    const wheelSpoke = new THREE.Mesh(wheelSpokeGeo, metalTrimMat);
    this.steeringWheelPivot.add(wheelRim, wheelHub, wheelSpoke);

    // 7. Seated Driver Anchor & 1st-Person Cockpit Eye Anchor
    this.seatAnchor.position.set(0.36, 0.34, -0.1);
    this.bodyPivot.add(this.seatAnchor);

    this.cockpitEyeAnchor.position.set(0.36, 1.48, -0.14);
    this.bodyPivot.add(this.cockpitEyeAnchor);

    // 8. 4 Off-Road Wheels (shared tire & rim geometries, steering pivot on front wheels)
    const tireGeo = this.trackGeo(new THREE.CylinderGeometry(WHEEL_RADIUS, WHEEL_RADIUS, 0.24, 16));
    tireGeo.rotateZ(Math.PI / 2);

    const rimParts: THREE.BufferGeometry[] = [];
    const rimDisk = new THREE.CylinderGeometry(0.22, 0.22, 0.25, 12);
    rimDisk.rotateZ(Math.PI / 2);
    rimParts.push(rimDisk);
    const hubCap = new THREE.CylinderGeometry(0.08, 0.08, 0.28, 8);
    hubCap.rotateZ(Math.PI / 2);
    rimParts.push(hubCap);
    for (let sp = 0; sp < 5; sp += 1) {
      const a = (sp / 5) * Math.PI * 2;
      const spoke = new THREE.BoxGeometry(0.26, 0.038, 0.36);
      spoke.rotateX(a);
      rimParts.push(spoke);
    }
    const sharedRimGeo = this.trackGeo(mergeAndDisposeParts(rimParts, { keepUv: false }));

    const buildWheelRig = (
      x: number,
      z: number,
      steerPivot: THREE.Group | null,
      spinPivot: THREE.Group,
    ): void => {
      const tireMesh = new THREE.Mesh(tireGeo, tireMat);
      tireMesh.castShadow = true;
      tireMesh.receiveShadow = true;
      const rimMesh = new THREE.Mesh(sharedRimGeo, rimMat);
      spinPivot.add(tireMesh, rimMesh);

      if (steerPivot) {
        steerPivot.position.set(x, WHEEL_RADIUS, z);
        steerPivot.add(spinPivot);
        this.bodyPivot.add(steerPivot);
      } else {
        spinPivot.position.set(x, WHEEL_RADIUS, z);
        this.bodyPivot.add(spinPivot);
      }
    };

    buildWheelRig(0.82, 1.12, this.frontLeftSteer, this.frontLeftSpin);
    buildWheelRig(-0.82, 1.12, this.frontRightSteer, this.frontRightSpin);
    buildWheelRig(0.82, -1.08, null, this.rearLeftSpin);
    buildWheelRig(-0.82, -1.08, null, this.rearRightSpin);
  }

  public get yaw(): number {
    return this.yawValue;
  }

  public get speed(): number {
    return this.forwardSpeed;
  }

  public get pitch(): number {
    return this.currentPitch;
  }

  public get roll(): number {
    return this.currentRoll;
  }

  public get steerVisual(): number {
    return this.smoothSteer;
  }

  public setPose(
    x: number,
    z: number,
    yaw: number,
    collisionWorld?: CollisionWorld,
  ): void {
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(yaw)) {
      return;
    }
    const groundY = collisionWorld
      ? collisionWorld.getSupportHeight(x, z, 20)
      : getTerrainHeight(x, z);
    this.position.set(x, groundY, z);
    this.yawValue = yaw;
    this.forwardSpeed = 0;
    this.smoothSteer = 0;
    this.currentPitch = 0;
    this.currentRoll = 0;
    this.bumpPitchJolt = 0;
    this.root.position.copy(this.position);
    this.root.rotation.y = this.yawValue;
    this.bodyPivot.rotation.set(0, 0, 0);
    this.frontLeftSteer.rotation.y = 0;
    this.frontRightSteer.rotation.y = 0;
  }

  public resetToHome(collisionWorld?: CollisionWorld): void {
    this.setPose(ROVER_HOME_POSE.x, ROVER_HOME_POSE.z, ROVER_HOME_POSE.yaw, collisionWorld);
  }

  public isPlayerInBoardRange(playerPos: THREE.Vector3): boolean {
    const dx = playerPos.x - this.position.x;
    const dz = playerPos.z - this.position.z;
    if (dx * dx + dz * dz > BOARD_RADIUS * BOARD_RADIUS) {
      return false;
    }
    return Math.abs(playerPos.y - this.position.y) <= BOARD_MAX_Y_DIFF;
  }

  public canExitSafely(): boolean {
    return Math.abs(this.forwardSpeed) <= EXIT_MAX_SPEED;
  }

  public getSeatWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    this.root.updateMatrixWorld(true);
    return this.seatAnchor.getWorldPosition(out);
  }

  public getCockpitEyeWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    this.root.updateMatrixWorld(true);
    return this.cockpitEyeAnchor.getWorldPosition(out);
  }

  public setFirstPersonInterior(active: boolean): void {
    this.windshieldMat.opacity = active ? 0.24 : 0.66;
  }

  public getHeadlampWorldPose(outOrigin: THREE.Vector3, outForward: THREE.Vector3): void {
    this.root.updateMatrixWorld(true);
    this.headlampAnchor.getWorldPosition(outOrigin);
    outForward
      .set(
        Math.sin(this.yawValue),
        -0.065 - Math.sin(this.currentPitch) * 0.55,
        Math.cos(this.yawValue),
      )
      .normalize();
  }

  public setHeadlampGlow(powerLevel: number): void {
    const p = THREE.MathUtils.clamp(powerLevel, 0, 1);
    this.headlampLensMat.emissiveIntensity = THREE.MathUtils.lerp(0.08, 3.6, p);
    const showHalos = p > 0.02;
    const haloSize = THREE.MathUtils.lerp(0.85, 1.55, p);
    this.headlampHaloMat.opacity = p * 0.68;
    for (let i = 0; i < 2; i += 1) {
      const h = this.headlampHalos[i];
      h.visible = showHalos;
      h.scale.set(haloSize, haloSize, 1);
    }
  }

  public copyMapPose(out: RoverMapPose, driven: boolean): RoverMapPose {
    out.x = this.position.x;
    out.z = this.position.z;
    out.yaw = this.yawValue;
    out.driven = driven;
    return out;
  }

  public resolvePlayerCollision(playerPos: THREE.Vector3, playerRadius: number): void {
    if (playerPos.y + 1.65 <= this.position.y || playerPos.y >= this.position.y + 1.95) {
      return;
    }

    const dx = playerPos.x - this.position.x;
    const dz = playerPos.z - this.position.z;
    if (dx * dx + dz * dz > 9.0) {
      return;
    }

    const cosR = Math.cos(this.yawValue);
    const sinR = Math.sin(this.yawValue);
    const lx = dx * cosR - dz * sinR;
    const lz = dx * sinR + dz * cosR;

    const halfW = 0.96;
    const halfD = 1.86;
    const clampedX = THREE.MathUtils.clamp(lx, -halfW, halfW);
    const clampedZ = THREE.MathUtils.clamp(lz, -halfD, halfD);
    const diffX = lx - clampedX;
    const diffZ = lz - clampedZ;
    const distSq = diffX * diffX + diffZ * diffZ;

    if (distSq >= playerRadius * playerRadius) {
      return;
    }

    let pushLx = 0;
    let pushLz = 0;
    if (distSq > 1e-8) {
      const dist = Math.sqrt(distSq);
      const pen = playerRadius - dist;
      pushLx = (diffX / dist) * pen;
      pushLz = (diffZ / dist) * pen;
    } else {
      const penNegX = lx + halfW;
      const penPosX = halfW - lx;
      const penNegZ = lz + halfD;
      const penPosZ = halfD - lz;
      const minPen = Math.min(penNegX, penPosX, penNegZ, penPosZ);
      if (minPen === penNegX) {
        pushLx = -(penNegX + playerRadius);
      } else if (minPen === penPosX) {
        pushLx = penPosX + playerRadius;
      } else if (minPen === penNegZ) {
        pushLz = -(penNegZ + playerRadius);
      } else {
        pushLz = penPosZ + playerRadius;
      }
    }

    playerPos.x += pushLx * cosR + pushLz * sinR;
    playerPos.z += -pushLx * sinR + pushLz * cosR;
  }

  public computeSafeExitSpot(
    collisionWorld: CollisionWorld,
    outPos: THREE.Vector3,
  ): RoverExitSpot {
    const cosR = Math.cos(this.yawValue);
    const sinR = Math.sin(this.yawValue);

    for (let i = 0; i < EXIT_CANDIDATE_OFFSETS.length; i += 1) {
      const [ox, oz] = EXIT_CANDIDATE_OFFSETS[i];
      const wx = this.position.x + ox * cosR + oz * sinR;
      const wz = this.position.z - ox * sinR + oz * cosR;
      if (Math.hypot(wx, wz) > OFFSHORE_HARD_RADIUS - 2) {
        continue;
      }
      const groundY = collisionWorld.getSupportHeight(wx, wz, this.position.y + 0.85);
      const onBridge = collisionWorld.isOnWaterBridgeSurface(wx, wz, groundY);
      const waterDepth = WATER_LEVEL - getTerrainHeight(wx, wz);
      if (!onBridge && waterDepth > 0.72) {
        continue;
      }
      if (!collisionWorld.hasHorizontalObstacle(wx, wz, 0.45, groundY)) {
        outPos.set(wx, groundY, wz);
        return { x: wx, z: wz };
      }
    }

    const fallbackX = this.position.x + 1.56 * cosR;
    const fallbackZ = this.position.z - 1.56 * sinR;
    outPos.set(fallbackX, this.position.y, fallbackZ);
    collisionWorld.resolvePlayerPosition(this.position.x, this.position.z, outPos, 0.42);
    return { x: outPos.x, z: outPos.z };
  }

  public update(
    deltaSeconds: number,
    input: InputState | null,
    driven: boolean,
    collisionWorld: CollisionWorld,
    nightFactor: number,
    outResult: RoverUpdateResult,
  ): void {
    const dt = Math.min(Math.max(deltaSeconds, 0), 0.05);
    if (this.bumpCooldown > 0) {
      this.bumpCooldown = Math.max(0, this.bumpCooldown - dt);
    }

    let throttle = 0;
    let rawSteer = 0;
    let boosting = false;

    if (driven && input !== null) {
      const mag = THREE.MathUtils.clamp(input.moveMagnitude, 0, 1);
      throttle = THREE.MathUtils.clamp(input.moveY * mag, -1, 1);
      rawSteer = THREE.MathUtils.clamp(input.moveX * mag, -1, 1);
      boosting = input.sprint && throttle > 0.15;
    }

    this.smoothSteer = THREE.MathUtils.damp(this.smoothSteer, rawSteer, 9.5, dt);

    const isBraking =
      (throttle > 0.05 && this.forwardSpeed < -0.2) ||
      (throttle < -0.05 && this.forwardSpeed > 0.2);

    if (Math.abs(throttle) > 0.05) {
      if (isBraking) {
        const sign = Math.sign(this.forwardSpeed);
        this.forwardSpeed -= sign * BRAKE_DECEL * dt;
        if (Math.sign(this.forwardSpeed) !== sign) {
          this.forwardSpeed = 0;
        }
      } else if (throttle > 0) {
        const maxSpd = boosting ? BOOST_MAX_SPEED : CRUISE_MAX_SPEED;
        const accel = boosting ? BOOST_ACCEL : FORWARD_ACCEL;
        const targetSpd = throttle * maxSpd;
        this.forwardSpeed = THREE.MathUtils.damp(
          this.forwardSpeed,
          targetSpd,
          accel * 0.28,
          dt,
        );
      } else {
        const targetRev = throttle * REVERSE_MAX_SPEED;
        this.forwardSpeed = THREE.MathUtils.damp(
          this.forwardSpeed,
          targetRev,
          REVERSE_ACCEL * 0.45,
          dt,
        );
      }
    } else {
      this.forwardSpeed *= Math.exp(-ROLLING_DRAG * dt);
      if (Math.abs(this.forwardSpeed) < 0.02) {
        this.forwardSpeed = 0;
      }
    }

    // Speed-sensitive steering (only steers when rolling; reverses direction cleanly in reverse)
    const absSpeed = Math.abs(this.forwardSpeed);
    const speedRatio = THREE.MathUtils.clamp(absSpeed / BOOST_MAX_SPEED, 0, 1);
    const rollGrip = Math.min(1, absSpeed / 2.6);
    const highSpeedStability = THREE.MathUtils.lerp(1.0, 0.72, speedRatio);
    const reverseSign = this.forwardSpeed < -0.2 ? -1 : 1;
    if (driven && rollGrip > 0.02 && Math.abs(this.smoothSteer) > 0.01) {
      this.yawValue +=
        -this.smoothSteer * MAX_STEER_RATE_RAD * rollGrip * highSpeedStability * reverseSign * dt;
    }

    const prevX = this.position.x;
    const prevZ = this.position.z;
    const fx = Math.sin(this.yawValue);
    const fz = Math.cos(this.yawValue);
    const lx = fz;
    const lz = -fx;

    this.position.x += fx * this.forwardSpeed * dt;
    this.position.z += fz * this.forwardSpeed * dt;

    // 1. Building, Tree, Prop & Boulder obstacle collision resolution
    let bumpIntensity = 0;
    this.tempResolveVec.copy(this.position);
    const hitObstacle = collisionWorld.resolveRoverObstacles(
      prevX,
      prevZ,
      this.tempResolveVec,
      ROVER_COLLISION_RADIUS,
    );
    if (hitObstacle) {
      const pushX = this.tempResolveVec.x - this.position.x;
      const pushZ = this.tempResolveVec.z - this.position.z;
      this.position.x = this.tempResolveVec.x;
      this.position.z = this.tempResolveVec.z;
      const pushLen = Math.hypot(pushX, pushZ);
      if (pushLen > 1e-4) {
        const intoDot = -(fx * (pushX / pushLen) + fz * (pushZ / pushLen)) * this.forwardSpeed;
        if (intoDot > 0) {
          this.forwardSpeed *= 0.42;
          if (intoDot > 2.2 && this.bumpCooldown <= 0) {
            bumpIntensity = THREE.MathUtils.clamp((intoDot - 1.5) / 10.0, 0.3, 0.95);
            this.bumpPitchJolt = -0.055 * bumpIntensity;
            this.bumpCooldown = 0.42;
          }
        }
      }
    }

    // 2. Shallow coastal water stop (waterDepth > 0.5m)
    let waterBlocked = false;
    let deepestWater = 0;
    let deepX = this.position.x;
    let deepZ = this.position.z;
    for (let i = 0; i < CHASSIS_WATER_PROBES.length; i += 1) {
      const [ox, oz] = CHASSIS_WATER_PROBES[i];
      const sx = this.position.x + lx * ox + fx * oz;
      const sz = this.position.z + lz * ox + fz * oz;
      if (collisionWorld.isOnWaterBridgeSurface(sx, sz, this.position.y + 0.35)) {
        continue;
      }
      const th = getTerrainHeight(sx, sz);
      const depth = WATER_LEVEL - th;
      if (depth > deepestWater) {
        deepestWater = depth;
        deepX = sx;
        deepZ = sz;
      }
    }

    if (deepestWater > MAX_WATER_DEPTH) {
      waterBlocked = true;
      const eps = 0.65;
      const h0 = getTerrainHeight(deepX, deepZ);
      const gradX = (getTerrainHeight(deepX + eps, deepZ) - h0) / eps;
      const gradZ = (getTerrainHeight(deepX, deepZ + eps) - h0) / eps;
      const gradLen = Math.hypot(gradX, gradZ);

      let outX = -fx;
      let outZ = -fz;
      if (gradLen > 1e-4) {
        outX = gradX / gradLen;
        outZ = gradZ / gradLen;
      }

      const pen = Math.min(1.6, (deepestWater - MAX_WATER_DEPTH) * 1.45 + 0.06);
      this.position.x += outX * pen;
      this.position.z += outZ * pen;

      const vx = fx * this.forwardSpeed;
      const vz = fz * this.forwardSpeed;
      const seawardDot = -(vx * outX + vz * outZ);
      if (seawardDot > 0) {
        this.forwardSpeed *= 0.25;
      }
    }

    // 3. Support height & 4-wheel terrain slope pitch/roll
    const supportCenter = collisionWorld.getSupportHeight(
      this.position.x,
      this.position.z,
      this.position.y + 0.6,
    );
    const flY = collisionWorld.getSupportHeight(
      this.position.x + lx * 0.8 + fx * 1.12,
      this.position.z + lz * 0.8 + fz * 1.12,
      this.position.y + 0.6,
    );
    const frY = collisionWorld.getSupportHeight(
      this.position.x - lx * 0.8 + fx * 1.12,
      this.position.z - lz * 0.8 + fz * 1.12,
      this.position.y + 0.6,
    );
    const rlY = collisionWorld.getSupportHeight(
      this.position.x + lx * 0.8 - fx * 1.08,
      this.position.z + lz * 0.8 - fz * 1.08,
      this.position.y + 0.6,
    );
    const rrY = collisionWorld.getSupportHeight(
      this.position.x - lx * 0.8 - fx * 1.08,
      this.position.z - lz * 0.8 - fz * 1.08,
      this.position.y + 0.6,
    );

    const avgY = (supportCenter + (flY + frY + rlY + rrY) * 0.25) * 0.5;
    this.position.y =
      dt > 0 && Math.abs(this.position.y - avgY) < 2.0
        ? THREE.MathUtils.damp(this.position.y, avgY, 18.0, dt)
        : avgY;

    this.root.position.copy(this.position);
    this.root.rotation.y = this.yawValue;

    const frontMidY = (flY + frY) * 0.5;
    const rearMidY = (rlY + rrY) * 0.5;
    const leftMidY = (flY + rlY) * 0.5;
    const rightMidY = (frY + rrY) * 0.5;

    const slopePitch = -Math.atan2(frontMidY - rearMidY, 2.2);
    const slopeRoll = Math.atan2(leftMidY - rightMidY, 1.6);
    const turnLeanRoll =
      -this.smoothSteer *
      THREE.MathUtils.clamp(this.forwardSpeed / CRUISE_MAX_SPEED, -0.5, 1.0) *
      (boosting ? 0.085 : 0.055);

    this.bumpPitchJolt *= Math.exp(-8.5 * dt);
    const targetPitch = slopePitch + this.bumpPitchJolt;
    const targetRoll = slopeRoll + turnLeanRoll;

    this.currentPitch = THREE.MathUtils.damp(this.currentPitch, targetPitch, 11.0, dt);
    this.currentRoll = THREE.MathUtils.damp(this.currentRoll, targetRoll, 10.5, dt);

    this.bodyPivot.rotation.order = 'YXZ';
    this.bodyPivot.rotation.set(this.currentPitch, 0, this.currentRoll);

    // 4. Steering wheel, front wheel pivots, 4-wheel spin, and brake/night tail-lights
    this.steeringWheelPivot.rotation.z = -this.smoothSteer * 1.15;
    const steerAngle = -this.smoothSteer * 0.48;
    this.frontLeftSteer.rotation.y = steerAngle;
    this.frontRightSteer.rotation.y = steerAngle;

    this.wheelSpinAngle =
      (this.wheelSpinAngle + (this.forwardSpeed / WHEEL_RADIUS) * dt) % (Math.PI * 2);
    this.frontLeftSpin.rotation.x = this.wheelSpinAngle;
    this.frontRightSpin.rotation.x = this.wheelSpinAngle;
    this.rearLeftSpin.rotation.x = this.wheelSpinAngle;
    this.rearRightSpin.rotation.x = this.wheelSpinAngle;

    const brakingOrReversing = isBraking || this.forwardSpeed < -0.2;
    this.tailLightMat.emissiveIntensity = driven
      ? brakingOrReversing
        ? 2.8
        : 0.95 + nightFactor * 0.65
      : 0.14 + nightFactor * 0.28;

    outResult.speed = this.forwardSpeed;
    outResult.speedNorm = speedRatio;
    outResult.boosting = boosting;
    outResult.bumpIntensity = bumpIntensity;
    outResult.waterBlocked = waterBlocked;
  }

  public dispose(): void {
    this.root.removeFromParent();
    for (let i = 0; i < this.geometries.length; i += 1) {
      this.geometries[i].dispose();
    }
    for (let i = 0; i < this.materials.length; i += 1) {
      this.materials[i].dispose();
    }
    this.geometries.length = 0;
    this.materials.length = 0;
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.geometries.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.materials.push(mat);
    return mat;
  }
}
