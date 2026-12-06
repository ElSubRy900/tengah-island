import * as THREE from 'three';
import type { InputState } from '../input/InputState';
import type { CollisionWorld } from '../world/CollisionWorld';
import { mergeAndDisposeParts, pushTransformedPart } from '../world/GeometryUtils';
import { type OceanWaveSample, sampleOceanWaveSurface } from '../world/Ocean';
import type { ProceduralTextureLibrary } from '../world/ProceduralTextures';
import type { FerryMapPose } from '../world/RescueFerry';
import {
  BOAT_HOME_POSE,
  OFFSHORE_CURRENT_RADIUS,
  OFFSHORE_HARD_RADIUS,
  PIER_BOUNDS,
  WATER_LEVEL,
  getTerrainHeight,
} from '../world/Terrain';

const BOARD_RADIUS = 3.6;
const BOARD_MAX_Y_DIFF = 3.2;
const BOAT_COLLISION_RADIUS = 1.15;
const BOAT_MIN_WATER_HEIGHT = WATER_LEVEL - 0.45;

const CRUISE_MAX_SPEED = 11.5;
const BOOST_MAX_SPEED = 17.5;
const REVERSE_MAX_SPEED = 4.2;
const FORWARD_ACCEL = 11.0;
const BOOST_ACCEL = 16.5;
const REVERSE_ACCEL = 7.5;
const WATER_DRAG = 2.6;
const TURN_RATE_RAD = 1.65;
const IDLE_PIVOT_RATE_RAD = 0.68;

const HULL_CHECK_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [0, 2.08],
  [0, -2.08],
  [0.92, 0.35],
  [-0.92, 0.35],
  [0.85, -1.25],
  [-0.85, -1.25],
];

export interface BoatMapPose {
  x: number;
  z: number;
  yaw: number;
  piloted: boolean;
}

export interface BoatUpdateResult {
  speed: number;
  speedNorm: number;
  boosting: boolean;
  hullBumpIntensity: number;
  offshoreCurrent: boolean;
}

export interface SafeDisembarkResult {
  x: number;
  z: number;
  onLandOrPier: boolean;
}

function createVWakeTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, size, size);

    // +Z (near boat) is canvas bottom (y=size, uv.y=0); -Z (trailing aft) is canvas top (y=0, uv.y=1)
    const glow = ctx.createRadialGradient(128, 174, 10, 128, 128, 122);
    glow.addColorStop(0, 'rgba(235, 249, 255, 0.46)');
    glow.addColorStop(0.55, 'rgba(210, 240, 252, 0.2)');
    glow.addColorStop(1, 'rgba(185, 228, 244, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, size, size);

    // Port & Starboard V-foam arms flaring aft toward y=0 (-Z)
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(248, 253, 255, 0.78)';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(114, 224);
    ctx.quadraticCurveTo(84, 134, 24, 18);
    ctx.moveTo(142, 224);
    ctx.quadraticCurveTo(172, 134, 232, 18);
    ctx.stroke();

    // Inner secondary feather ripples
    ctx.strokeStyle = 'rgba(228, 246, 255, 0.44)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(118, 202);
    ctx.quadraticCurveTo(96, 122, 58, 20);
    ctx.moveTo(138, 202);
    ctx.quadraticCurveTo(160, 122, 198, 20);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createPropFrothTexture(): THREE.CanvasTexture {
  const width = 128;
  const height = 256;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, width, height);
    const grad = ctx.createLinearGradient(0, height, 0, 0);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.08)');
    grad.addColorStop(0.22, 'rgba(246, 252, 255, 0.72)');
    grad.addColorStop(0.7, 'rgba(226, 246, 255, 0.34)');
    grad.addColorStop(1, 'rgba(210, 238, 250, 0)');
    ctx.fillStyle = grad;

    ctx.beginPath();
    ctx.moveTo(48, height);
    ctx.lineTo(80, height);
    ctx.lineTo(106, 0);
    ctx.lineTo(22, 0);
    ctx.closePath();
    ctx.fill();

    // Subtle aerated froth streaks
    ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
    for (let i = 0; i < 18; i += 1) {
      const y = (i / 18) * height;
      const w = 14 + (i % 3) * 8;
      const x = 64 - w * 0.5 + Math.sin(i * 2.1) * 14;
      ctx.fillRect(x, y, w, 7);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

export class CoastalBoat {
  public readonly root = new THREE.Group();
  public readonly position = new THREE.Vector3(BOAT_HOME_POSE.x, 0, BOAT_HOME_POSE.z);

  private readonly hullPivot = new THREE.Group();
  private readonly seatAnchor = new THREE.Object3D();
  private readonly cockpitEyeAnchor = new THREE.Object3D();
  private readonly bowLampAnchor = new THREE.Object3D();
  private readonly steeringWheelPivot = new THREE.Group();
  private readonly outboardPivot = new THREE.Group();
  private readonly propellerPivot = new THREE.Group();

  private readonly vWakeMesh: THREE.Mesh;
  private readonly vWakeMat: THREE.MeshBasicMaterial;
  private readonly propWakeMesh: THREE.Mesh;
  private readonly propWakeMat: THREE.MeshBasicMaterial;
  private readonly propFrothTex: THREE.CanvasTexture;
  private readonly bowLampLensMat: THREE.MeshStandardMaterial;
  private readonly bowLampHalo: THREE.Sprite;
  private readonly bowLampHaloMat: THREE.SpriteMaterial;

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly ownTextures: THREE.Texture[] = [];

  private readonly waveScratch: OceanWaveSample = { height: 0, slopeX: 0, slopeZ: 0 };
  private readonly tempResolveVec = new THREE.Vector3();

  private yawValue: number = BOAT_HOME_POSE.yaw;
  private forwardSpeed = 0;
  private smoothSteer = 0;
  private currentPitch = 0;
  private currentRoll = 0;
  private bumpPitchJolt = 0;
  private bumpCooldown = 0;
  private wakeScrollOffset = 0;

  constructor(textures: ProceduralTextureLibrary) {
    this.root.name = 'CoastalMotorboat';
    this.root.position.copy(this.position);
    this.root.rotation.y = this.yawValue;

    this.hullPivot.name = 'CoastalMotorboatHullPivot';
    this.root.add(this.hullPivot);

    const hullCreamMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf2ede2,
        roughness: 0.34,
        metalness: 0.12,
        envMapIntensity: 1.25,
      }),
    );

    const tealStripeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1e5363,
        roughness: 0.36,
        metalness: 0.18,
        envMapIntensity: 1.35,
      }),
    );

    const waterlineBootMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x8e3528,
        roughness: 0.52,
        metalness: 0.12,
      }),
    );

    const teakDeckMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x9b7956,
        map: textures.pierTimber.map,
        roughnessMap: textures.pierTimber.roughnessMap,
        roughness: 0.86,
      }),
    );

    const cushionMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc97b42,
        roughness: 0.72,
      }),
    );

    const metalMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc8d2da,
        roughness: 0.25,
        metalness: 0.82,
        envMapIntensity: 1.6,
      }),
    );

    const darkRubberMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1d2128,
        roughness: 0.78,
        metalness: 0.2,
      }),
    );

    const windscreenMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1b3648,
        roughness: 0.08,
        metalness: 0.78,
        envMapIntensity: 1.9,
      }),
    );

    const consoleGaugeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x9ef0ff,
        emissive: 0x4ad8f4,
        emissiveIntensity: 0.9,
        roughness: 0.2,
      }),
    );

    this.bowLampLensMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xfff3d8,
        emissive: 0xffe4ad,
        emissiveIntensity: 0.08,
        roughness: 0.16,
      }),
    );

    const dummy = new THREE.Object3D();
    const creamParts: THREE.BufferGeometry[] = [];
    const tealParts: THREE.BufferGeometry[] = [];
    const bootParts: THREE.BufferGeometry[] = [];
    const teakParts: THREE.BufferGeometry[] = [];
    const cushionParts: THREE.BufferGeometry[] = [];
    const metalParts: THREE.BufferGeometry[] = [];
    const darkParts: THREE.BufferGeometry[] = [];
    const glassParts: THREE.BufferGeometry[] = [];
    const gaugeParts: THREE.BufferGeometry[] = [];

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

    // 1. Sculpted Main Fiberglass Hull + Tapered V-Bow (Bow along +Z, Stern along -Z)
    pushBox(creamParts, 1.92, 0.78, 3.05, 0, 0.36, -0.58);
    pushBox(tealParts, 1.96, 0.16, 3.08, 0, 0.62, -0.58);
    pushBox(bootParts, 1.94, 0.22, 3.06, 0, 0.02, -0.58);
    pushBox(darkParts, 2.0, 0.08, 3.1, 0, 0.78, -0.58); // Rub rail

    // Flared V-bow cone pointing forward (+Z)
    const bowHull = new THREE.ConeGeometry(1.16, 1.68, 4);
    bowHull.rotateY(Math.PI / 4);
    bowHull.rotateX(Math.PI / 2);
    dummy.position.set(0, 0.4, 1.72);
    dummy.rotation.set(-0.08, 0, 0);
    dummy.scale.set(1.16, 0.48, 1.0);
    dummy.updateMatrix();
    pushTransformedPart(creamParts, bowHull, dummy.matrix);
    bowHull.dispose();

    const bowBoot = new THREE.ConeGeometry(1.17, 1.66, 4);
    bowBoot.rotateY(Math.PI / 4);
    bowBoot.rotateX(Math.PI / 2);
    dummy.position.set(0, 0.06, 1.72);
    dummy.rotation.set(-0.04, 0, 0);
    dummy.scale.set(1.16, 0.14, 1.0);
    dummy.updateMatrix();
    pushTransformedPart(bootParts, bowBoot, dummy.matrix);
    bowBoot.dispose();

    const bowAccent = new THREE.ConeGeometry(1.18, 1.62, 4);
    bowAccent.rotateY(Math.PI / 4);
    bowAccent.rotateX(Math.PI / 2);
    dummy.position.set(0, 0.65, 1.7);
    dummy.rotation.set(-0.06, 0, 0);
    dummy.scale.set(1.17, 0.1, 1.0);
    dummy.updateMatrix();
    pushTransformedPart(tealParts, bowAccent, dummy.matrix);
    bowAccent.dispose();

    // Port & Starboard raised side gunwales + Stern transom
    for (const side of [-1, 1] as const) {
      pushBox(creamParts, 0.16, 0.28, 3.1, side * 0.88, 0.86, -0.55);
      pushBox(tealParts, 0.06, 0.1, 2.95, side * 0.96, 0.82, -0.52);
    }
    pushBox(creamParts, 1.92, 0.32, 0.18, 0, 0.84, -2.02);

    // 2. Teak Cockpit Deck + Foredeck + Cushion Benches
    pushBox(teakParts, 1.62, 0.1, 2.7, 0, 0.22, -0.56);
    pushBox(creamParts, 1.56, 0.28, 1.05, 0, 0.72, 1.38);
    pushBox(teakParts, 1.12, 0.06, 0.82, 0, 0.88, 1.48);

    // Forward casting seat cushion
    pushBox(creamParts, 1.38, 0.3, 0.56, 0, 0.42, 0.76);
    pushBox(cushionParts, 1.3, 0.1, 0.48, 0, 0.6, 0.76);

    // Helmsman bench seat (matches seated survivor pelvis at y ≈ 0.72 above hull origin)
    pushBox(creamParts, 1.24, 0.34, 0.48, 0, 0.42, -0.92);
    pushBox(cushionParts, 1.28, 0.12, 0.5, 0, 0.64, -0.92);
    pushBox(cushionParts, 1.22, 0.28, 0.12, 0, 0.86, -1.14); // Backrest bolster
    pushBox(metalParts, 0.05, 0.22, 0.05, -0.52, 0.74, -1.14);
    pushBox(metalParts, 0.05, 0.22, 0.05, 0.52, 0.74, -1.14);

    // 3. Center Steering Console, Acrylic Windscreen, Grab Rails & Gauges
    pushBox(creamParts, 0.72, 0.72, 0.56, 0, 0.62, 0.05);
    pushBox(tealParts, 0.76, 0.12, 0.6, 0, 0.98, 0.05);
    pushBox(glassParts, 0.68, 0.36, 0.06, 0, 1.18, 0.18, -0.32, 0, 0);
    pushBox(gaugeParts, 0.42, 0.12, 0.04, 0, 0.94, -0.23, -0.35, 0, 0);

    // Stainless grab rails (console + bow deck + stern cleats)
    for (const side of [-1, 1] as const) {
      pushBox(metalParts, 0.04, 0.34, 0.04, side * 0.38, 1.16, 0.08);
      pushBox(metalParts, 0.04, 0.2, 0.75, side * 0.62, 0.98, 1.42);
      pushBox(darkParts, 0.18, 0.06, 0.08, side * 0.86, 1.02, -1.94);

      // Port & Starboard rubber hull dock fenders
      const fender = new THREE.CylinderGeometry(0.085, 0.085, 0.44, 8);
      dummy.position.set(side * 1.01, 0.52, 0.18);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(0.85, 1, 1);
      dummy.updateMatrix();
      pushTransformedPart(darkParts, fender, dummy.matrix);
      fender.dispose();
    }
    pushBox(metalParts, 0.78, 0.04, 0.04, 0, 1.32, 0.08);

    // 4. Bow Searchlight Housing (receives the player's transferred SpotLight when piloting)
    const lampBody = new THREE.CylinderGeometry(0.11, 0.08, 0.22, 10);
    lampBody.rotateX(Math.PI / 2);
    dummy.position.set(0, 0.92, 2.22);
    dummy.rotation.set(0.06, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    pushTransformedPart(darkParts, lampBody, dummy.matrix);
    lampBody.dispose();

    pushBox(metalParts, 0.08, 0.12, 0.08, 0, 0.82, 2.18);

    // Commit merged static hull meshes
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
      this.hullPivot.add(mesh);
      return mesh;
    };

    addMerged(creamParts, hullCreamMat, false, true);
    addMerged(tealParts, tealStripeMat, false, true);
    addMerged(bootParts, waterlineBootMat, false, false);
    addMerged(teakParts, teakDeckMat, true, false);
    addMerged(cushionParts, cushionMat, false, false);
    addMerged(metalParts, metalMat, false, true);
    addMerged(darkParts, darkRubberMat, false, false);
    addMerged(glassParts, windscreenMat, false, false);
    addMerged(gaugeParts, consoleGaugeMat, false, false);

    // Bow Searchlight glowing lens & additive halo sprite
    const lensGeo = this.trackGeo(new THREE.CylinderGeometry(0.095, 0.095, 0.03, 10));
    lensGeo.rotateX(Math.PI / 2);
    const lensMesh = new THREE.Mesh(lensGeo, this.bowLampLensMat);
    lensMesh.position.set(0, 0.91, 2.33);
    this.hullPivot.add(lensMesh);

    this.bowLampHaloMat = this.trackMat(
      new THREE.SpriteMaterial({
        map: textures.radialGlow,
        color: 0xffe8b5,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.bowLampHalo = new THREE.Sprite(this.bowLampHaloMat);
    this.bowLampHalo.position.set(0, 0.91, 2.38);
    this.bowLampHalo.scale.set(1.5, 1.5, 1);
    this.bowLampHalo.renderOrder = 12;
    this.bowLampHalo.visible = false;
    this.hullPivot.add(this.bowLampHalo);

    this.bowLampAnchor.position.set(0, 0.91, 2.38);
    this.hullPivot.add(this.bowLampAnchor);

    // 5. Rotating Helmsman Steering Wheel
    this.steeringWheelPivot.position.set(0, 1.0, -0.24);
    this.steeringWheelPivot.rotation.x = -0.36;
    this.hullPivot.add(this.steeringWheelPivot);

    const wheelRimGeo = this.trackGeo(new THREE.TorusGeometry(0.16, 0.022, 6, 16));
    const wheelRim = new THREE.Mesh(wheelRimGeo, darkRubberMat);
    this.steeringWheelPivot.add(wheelRim);

    const wheelHubGeo = this.trackGeo(new THREE.CylinderGeometry(0.04, 0.04, 0.09, 8));
    wheelHubGeo.rotateX(Math.PI / 2);
    const wheelHub = new THREE.Mesh(wheelHubGeo, metalMat);
    this.steeringWheelPivot.add(wheelHub);

    const spokeGeo = this.trackGeo(new THREE.BoxGeometry(0.28, 0.024, 0.018));
    const spoke = new THREE.Mesh(spokeGeo, metalMat);
    this.steeringWheelPivot.add(spoke);

    // 6. Articulated Stern Outboard Motor + Spinning Propeller
    this.outboardPivot.position.set(0, 0.44, -2.18);
    this.hullPivot.add(this.outboardPivot);

    const motorPartsDark: THREE.BufferGeometry[] = [];
    const motorPartsTeal: THREE.BufferGeometry[] = [];
    pushBox(motorPartsDark, 0.34, 0.42, 0.5, 0, 0.42, -0.14);
    pushBox(motorPartsTeal, 0.36, 0.14, 0.48, 0, 0.56, -0.14);
    pushBox(motorPartsDark, 0.14, 0.66, 0.22, 0, -0.08, -0.14); // Drive shaft leg
    pushBox(motorPartsDark, 0.06, 0.2, 0.26, 0, -0.45, -0.18); // Skeg fin

    const motorDarkMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(motorPartsDark, { keepUv: false })),
      darkRubberMat,
    );
    motorDarkMesh.castShadow = true;
    const motorTealMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(motorPartsTeal, { keepUv: false })),
      tealStripeMat,
    );
    this.outboardPivot.add(motorDarkMesh, motorTealMesh);

    this.propellerPivot.position.set(0, -0.34, -0.28);
    this.outboardPivot.add(this.propellerPivot);

    const bladeGeo = this.trackGeo(new THREE.BoxGeometry(0.055, 0.16, 0.018));
    for (let b = 0; b < 3; b += 1) {
      const blade = new THREE.Mesh(bladeGeo, metalMat);
      const a = (b / 3) * Math.PI * 2;
      blade.position.set(Math.cos(a) * 0.06, Math.sin(a) * 0.06, 0);
      blade.rotation.z = a;
      blade.rotation.y = 0.42;
      this.propellerPivot.add(blade);
    }

    // 7. Seated Survivor Anchor & 1st-Person Helm Eye Anchor inside cockpit
    this.seatAnchor.position.set(0, 0.24, -0.78);
    this.hullPivot.add(this.seatAnchor);

    this.cockpitEyeAnchor.position.set(0, 1.54, -0.76);
    this.hullPivot.add(this.cockpitEyeAnchor);

    // 8. Animated V-shaped White Foam Wake Decals (polygonOffset & depthWrite: false)
    const vWakeTex = this.trackTexture(createVWakeTexture());
    this.vWakeMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        map: vWakeTex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }),
    );
    const vWakeGeo = this.trackGeo(new THREE.PlaneGeometry(5.6, 10.5));
    vWakeGeo.rotateX(-Math.PI / 2);
    this.vWakeMesh = new THREE.Mesh(vWakeGeo, this.vWakeMat);
    this.vWakeMesh.name = 'CoastalBoatVWake';
    this.vWakeMesh.position.set(0, 0.085, -3.55);
    this.vWakeMesh.renderOrder = 5;
    this.vWakeMesh.visible = false;
    this.root.add(this.vWakeMesh);

    this.propFrothTex = this.trackTexture(createPropFrothTexture());
    this.propWakeMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        map: this.propFrothTex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }),
    );
    const propWakeGeo = this.trackGeo(new THREE.PlaneGeometry(1.65, 8.2));
    propWakeGeo.rotateX(-Math.PI / 2);
    this.propWakeMesh = new THREE.Mesh(propWakeGeo, this.propWakeMat);
    this.propWakeMesh.name = 'CoastalBoatPropWake';
    this.propWakeMesh.position.set(0, 0.09, -6.2);
    this.propWakeMesh.renderOrder = 5;
    this.propWakeMesh.visible = false;
    this.root.add(this.propWakeMesh);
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

  public setPose(x: number, z: number, yaw: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(yaw)) {
      return;
    }
    this.position.set(x, 0, z);
    this.yawValue = yaw;
    this.forwardSpeed = 0;
    this.smoothSteer = 0;
    this.currentPitch = 0;
    this.currentRoll = 0;
    this.bumpPitchJolt = 0;
    this.root.position.copy(this.position);
    this.root.rotation.y = this.yawValue;
    this.hullPivot.rotation.set(0, 0, 0);
    this.vWakeMesh.visible = false;
    this.propWakeMesh.visible = false;
  }

  public resetToHome(): void {
    this.setPose(BOAT_HOME_POSE.x, BOAT_HOME_POSE.z, BOAT_HOME_POSE.yaw);
  }

  public isPlayerInBoardRange(playerPos: THREE.Vector3): boolean {
    const dx = playerPos.x - this.position.x;
    const dz = playerPos.z - this.position.z;
    if (dx * dx + dz * dz > BOARD_RADIUS * BOARD_RADIUS) {
      return false;
    }
    return Math.abs(playerPos.y - this.position.y) <= BOARD_MAX_Y_DIFF;
  }

  public getSeatWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    this.root.updateMatrixWorld(true);
    return this.seatAnchor.getWorldPosition(out);
  }

  public getCockpitEyeWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    this.root.updateMatrixWorld(true);
    return this.cockpitEyeAnchor.getWorldPosition(out);
  }

  public getBowLampWorldPose(outOrigin: THREE.Vector3, outForward: THREE.Vector3): void {
    this.root.updateMatrixWorld(true);
    this.bowLampAnchor.getWorldPosition(outOrigin);
    outForward
      .set(
        Math.sin(this.yawValue),
        -0.075 - Math.sin(this.currentPitch) * 0.45,
        Math.cos(this.yawValue),
      )
      .normalize();
  }

  public setBowLampGlow(powerLevel: number): void {
    const p = THREE.MathUtils.clamp(powerLevel, 0, 1);
    this.bowLampLensMat.emissiveIntensity = THREE.MathUtils.lerp(0.08, 3.6, p);
    this.bowLampHalo.visible = p > 0.02;
    this.bowLampHaloMat.opacity = p * 0.76;
    const haloSize = THREE.MathUtils.lerp(0.9, 1.75, p);
    this.bowLampHalo.scale.set(haloSize, haloSize, 1);
  }

  public copyMapPose(out: BoatMapPose, piloted: boolean): BoatMapPose {
    out.x = this.position.x;
    out.z = this.position.z;
    out.yaw = this.yawValue;
    out.piloted = piloted;
    return out;
  }

  public computeSafeDisembarkSpot(
    collisionWorld: CollisionWorld,
    outPos: THREE.Vector3,
  ): SafeDisembarkResult {
    const bx = this.position.x;
    const bz = this.position.z;

    // 1. If moored alongside Harbor Pier, step safely onto the timber deck
    if (
      bx >= PIER_BOUNDS.minX - 3.8 &&
      bx <= PIER_BOUNDS.maxX + 3.8 &&
      bz >= PIER_BOUNDS.startZ - 2.5 &&
      bz <= PIER_BOUNDS.endZ + 2.5
    ) {
      const pierX = THREE.MathUtils.clamp(bx, PIER_BOUNDS.minX + 0.65, PIER_BOUNDS.maxX - 0.65);
      const pierZ = THREE.MathUtils.clamp(bz, PIER_BOUNDS.startZ + 0.5, PIER_BOUNDS.endZ - 0.8);
      outPos.set(pierX, PIER_BOUNDS.deckY, pierZ);
      collisionWorld.resolvePlayerPosition(pierX, pierZ, outPos, 0.42);
      return { x: outPos.x, z: outPos.z, onLandOrPier: true };
    }

    // 2. Check perimeter points for dry/shallow shoreline sand within step-off reach
    const radii = [2.25, 3.25];
    const angleSteps = 12;
    for (let rIdx = 0; rIdx < radii.length; rIdx += 1) {
      const r = radii[rIdx];
      for (let aIdx = 0; aIdx < angleSteps; aIdx += 1) {
        const angle = this.yawValue + (aIdx / angleSteps) * Math.PI * 2;
        const cx = bx + Math.cos(angle) * r;
        const cz = bz + Math.sin(angle) * r;
        const th = getTerrainHeight(cx, cz);
        if (th >= WATER_LEVEL - 0.65 && th <= 3.5) {
          outPos.set(cx, th, cz);
          collisionWorld.resolvePlayerPosition(cx, cz, outPos, 0.42);
          const resolvedTh = getTerrainHeight(outPos.x, outPos.z);
          if (
            resolvedTh >= WATER_LEVEL - 0.72 &&
            Math.hypot(outPos.x - bx, outPos.z - bz) < 5.0
          ) {
            return { x: outPos.x, z: outPos.z, onLandOrPier: true };
          }
        }
      }
    }

    // 3. Offshore fallback: slip into ocean water cleanly beside port or starboard beam
    const portX = Math.cos(this.yawValue);
    const portZ = -Math.sin(this.yawValue);
    const sideSign = bx + portX * 2.25 > PIER_BOUNDS.minX - 0.4 && bx + portX * 2.25 < PIER_BOUNDS.maxX + 0.4 && bz > PIER_BOUNDS.startZ - 1 && bz < PIER_BOUNDS.endZ + 1 ? -1 : 1;
    let waterX = bx + portX * sideSign * 2.25;
    let waterZ = bz + portZ * sideSign * 2.25;
    const rad = Math.hypot(waterX, waterZ);
    if (rad > OFFSHORE_HARD_RADIUS - 2 && rad > 1e-4) {
      const s = (OFFSHORE_HARD_RADIUS - 2) / rad;
      waterX *= s;
      waterZ *= s;
    }
    outPos.set(waterX, WATER_LEVEL - 0.98, waterZ);
    collisionWorld.resolvePlayerPosition(waterX, waterZ, outPos, 0.42);
    return { x: outPos.x, z: outPos.z, onLandOrPier: false };
  }

  public update(
    deltaSeconds: number,
    elapsedSeconds: number,
    input: InputState | null,
    piloted: boolean,
    collisionWorld: CollisionWorld,
    ferryPos: FerryMapPose | null,
    outResult: BoatUpdateResult,
  ): void {
    const dt = Math.min(Math.max(deltaSeconds, 0), 0.05);
    if (this.bumpCooldown > 0) {
      this.bumpCooldown = Math.max(0, this.bumpCooldown - dt);
    }

    let throttle = 0;
    let rawSteer = 0;
    let boosting = false;

    if (piloted && input !== null) {
      const mag = THREE.MathUtils.clamp(input.moveMagnitude, 0, 1);
      throttle = THREE.MathUtils.clamp(input.moveY * mag, -1, 1);
      rawSteer = THREE.MathUtils.clamp(input.moveX * mag, -1, 1);
      boosting = input.sprint && throttle > 0.15;
    }

    this.smoothSteer = THREE.MathUtils.damp(this.smoothSteer, rawSteer, 8.5, dt);

    if (Math.abs(throttle) > 0.05) {
      if (throttle > 0) {
        const maxSpd = boosting ? BOOST_MAX_SPEED : CRUISE_MAX_SPEED;
        const accel = boosting ? BOOST_ACCEL : FORWARD_ACCEL;
        const targetSpd = throttle * maxSpd;
        this.forwardSpeed = THREE.MathUtils.damp(
          this.forwardSpeed,
          targetSpd,
          accel * 0.24,
          dt,
        );
      } else {
        const targetRev = throttle * REVERSE_MAX_SPEED;
        this.forwardSpeed = THREE.MathUtils.damp(
          this.forwardSpeed,
          targetRev,
          REVERSE_ACCEL * 0.42,
          dt,
        );
      }
    } else {
      this.forwardSpeed *= Math.exp(-WATER_DRAG * dt);
      if (Math.abs(this.forwardSpeed) < 0.015) {
        this.forwardSpeed = 0;
      }
    }

    // Rudder steering (with gentle dock-maneuverability pivot + reversed steering in reverse)
    const speedFactor = Math.min(1, Math.abs(this.forwardSpeed) / 5.2);
    const reverseSign = this.forwardSpeed < -0.55 ? -1 : 1;
    const effectiveTurnRate =
      (IDLE_PIVOT_RATE_RAD + (TURN_RATE_RAD - IDLE_PIVOT_RATE_RAD) * speedFactor) *
      reverseSign;
    if (piloted && Math.abs(this.smoothSteer) > 0.01) {
      this.yawValue += -this.smoothSteer * effectiveTurnRate * dt;
    }

    const fwdX = Math.sin(this.yawValue);
    const fwdZ = Math.cos(this.yawValue);

    this.position.x += fwdX * this.forwardSpeed * dt;
    this.position.z += fwdZ * this.forwardSpeed * dt;

    // Gentle offshore current pushback & turn (radius > 330m)
    let offshoreCurrent = false;
    const radialDist = Math.hypot(this.position.x, this.position.z);
    if (radialDist > OFFSHORE_CURRENT_RADIUS && radialDist > 1e-4) {
      offshoreCurrent = true;
      const invR = 1 / radialDist;
      const inX = -this.position.x * invR;
      const inZ = -this.position.z * invR;
      const excess = THREE.MathUtils.clamp(
        (radialDist - OFFSHORE_CURRENT_RADIUS) / (OFFSHORE_HARD_RADIUS - OFFSHORE_CURRENT_RADIUS),
        0,
        1,
      );
      this.position.x += inX * (2.6 + excess * 7.0) * dt;
      this.position.z += inZ * (2.6 + excess * 7.0) * dt;

      const inwardYaw = Math.atan2(inX, inZ);
      let yawDiff = inwardYaw - this.yawValue;
      while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
      while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
      this.yawValue += yawDiff * Math.min(1, (1.4 + excess * 2.2) * dt);

      const postR = Math.hypot(this.position.x, this.position.z);
      if (postR > OFFSHORE_HARD_RADIUS) {
        const clampScale = OFFSHORE_HARD_RADIUS / postR;
        this.position.x *= clampScale;
        this.position.z *= clampScale;
      }
    }

    // Dry land & shallow-water hull grounding protection (smooth slide along coastline)
    let hullBumpIntensity = 0;
    const fx = Math.sin(this.yawValue);
    const fz = Math.cos(this.yawValue);
    const lx = fz;
    const lz = -fx;

    let maxGroundHeight = -99;
    let shallowX = this.position.x;
    let shallowZ = this.position.z;
    for (let i = 0; i < HULL_CHECK_OFFSETS.length; i += 1) {
      const [ox, oz] = HULL_CHECK_OFFSETS[i];
      const sx = this.position.x + lx * ox + fx * oz;
      const sz = this.position.z + lz * ox + fz * oz;
      const th = getTerrainHeight(sx, sz);
      if (th > maxGroundHeight) {
        maxGroundHeight = th;
        shallowX = sx;
        shallowZ = sz;
      }
    }

    if (maxGroundHeight > BOAT_MIN_WATER_HEIGHT) {
      const eps = 0.65;
      const gradX = (getTerrainHeight(shallowX + eps, shallowZ) - maxGroundHeight) / eps;
      const gradZ = (getTerrainHeight(shallowX, shallowZ + eps) - maxGroundHeight) / eps;
      const gradLen = Math.hypot(gradX, gradZ);

      let outX = -fx;
      let outZ = -fz;
      if (gradLen > 1e-4) {
        outX = -gradX / gradLen;
        outZ = -gradZ / gradLen;
      }

      const pen = Math.min(1.8, (maxGroundHeight - BOAT_MIN_WATER_HEIGHT) * 1.45 + 0.08);
      this.position.x += outX * pen;
      this.position.z += outZ * pen;

      // Project velocity onto tangent if driving shoreward so hull slides cleanly
      const vx = fx * this.forwardSpeed;
      const vz = fz * this.forwardSpeed;
      const inwardDot = -(vx * outX + vz * outZ);
      if (inwardDot > 0) {
        this.forwardSpeed *= 0.45;
        if (inwardDot > 2.2 && this.bumpCooldown <= 0) {
          hullBumpIntensity = THREE.MathUtils.clamp((inwardDot - 1.5) / 10.0, 0.3, 1.0);
          this.bumpPitchJolt = -0.075 * hullBumpIntensity;
          this.bumpCooldown = 0.45;
        }
      }
    }

    // Pier & solid obstacle collision + MV Merlion safety clearance
    this.tempResolveVec.copy(this.position);
    const hitObstacle = collisionWorld.resolveBoatObstacles(
      this.tempResolveVec,
      BOAT_COLLISION_RADIUS,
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
          this.forwardSpeed *= 0.65;
          if (intoDot > 2.4 && this.bumpCooldown <= 0) {
            hullBumpIntensity = Math.max(
              hullBumpIntensity,
              THREE.MathUtils.clamp((intoDot - 1.5) / 10.0, 0.3, 0.9),
            );
            this.bumpCooldown = 0.45;
          }
        }
      }
    }

    if (ferryPos) {
      const fdx = this.position.x - ferryPos.x;
      const fdz = this.position.z - ferryPos.z;
      const ferryMinRadius = 7.4;
      const dSq = fdx * fdx + fdz * fdz;
      if (dSq < ferryMinRadius * ferryMinRadius && dSq > 1e-5) {
        const d = Math.sqrt(dSq);
        const nx = fdx / d;
        const nz = fdz / d;
        this.position.x = ferryPos.x + nx * ferryMinRadius;
        this.position.z = ferryPos.z + nz * ferryMinRadius;
        this.forwardSpeed *= 0.6;
      }
    }

    // Wave buoyancy height + pitch/roll + turn banking + Boost bow lift
    sampleOceanWaveSurface(this.position.x, this.position.z, elapsedSeconds, this.waveScratch);
    this.position.y = this.waveScratch.height;
    this.root.position.copy(this.position);
    this.root.rotation.y = this.yawValue;

    const slopeFwd = this.waveScratch.slopeX * fx + this.waveScratch.slopeZ * fz;
    const slopeLeft = this.waveScratch.slopeX * lx + this.waveScratch.slopeZ * lz;
    const wavePitch = -Math.atan(slopeFwd * 0.72);
    const waveRoll = Math.atan(slopeLeft * 0.68);

    const speedRatio = THREE.MathUtils.clamp(Math.abs(this.forwardSpeed) / BOOST_MAX_SPEED, 0, 1);
    const fwdPlanLift =
      this.forwardSpeed > 0.2
        ? -THREE.MathUtils.clamp(this.forwardSpeed / CRUISE_MAX_SPEED, 0, 1.35) *
          (boosting ? 0.125 : 0.055)
        : 0;
    const turnBank =
      this.smoothSteer *
      THREE.MathUtils.clamp(this.forwardSpeed / 10.5, -0.5, 1.0) *
      (boosting ? 0.24 : 0.18);

    this.bumpPitchJolt *= Math.exp(-7.5 * dt);
    const targetPitch = wavePitch + fwdPlanLift + this.bumpPitchJolt;
    const targetRoll = waveRoll + turnBank;

    this.currentPitch = THREE.MathUtils.damp(this.currentPitch, targetPitch, 9.0, dt);
    this.currentRoll = THREE.MathUtils.damp(this.currentRoll, targetRoll, 8.5, dt);

    this.hullPivot.rotation.order = 'YXZ';
    this.hullPivot.rotation.set(this.currentPitch, 0, this.currentRoll);

    // Steering wheel, outboard rudder angle, and propeller spin
    this.steeringWheelPivot.rotation.z = -this.smoothSteer * 1.15;
    this.outboardPivot.rotation.y = this.smoothSteer * 0.44;
    const propSpinRate = 4.5 + Math.abs(this.forwardSpeed) * 2.2 + (boosting ? 14.0 : 0);
    this.propellerPivot.rotation.z +=
      (this.forwardSpeed >= -0.2 ? 1 : -1) * propSpinRate * dt;

    // Animated V-shaped white foam wake decals
    const absSpeed = Math.abs(this.forwardSpeed);
    const showWake = absSpeed > 0.35;
    this.vWakeMesh.visible = showWake;
    this.propWakeMesh.visible = showWake;
    if (showWake) {
      const wakeStrength = THREE.MathUtils.clamp(absSpeed / CRUISE_MAX_SPEED, 0, 1.25);
      const boostScale = boosting ? 1.28 : 1.0;
      const dirSign = this.forwardSpeed >= -0.2 ? -1 : 1;
      this.wakeScrollOffset =
        (this.wakeScrollOffset + dirSign * dt * (0.9 + absSpeed * 0.28) + 1.0) % 1.0;
      this.propFrothTex.offset.y = this.wakeScrollOffset;

      const vWidth = (0.72 + wakeStrength * 0.55) * boostScale;
      const vLength = (0.52 + wakeStrength * 0.68) * boostScale;
      this.vWakeMesh.scale.set(vWidth, 1, vLength);
      this.vWakeMesh.position.z = -2.2 - vLength * 3.1;
      this.vWakeMat.opacity = THREE.MathUtils.clamp(
        wakeStrength * (boosting ? 0.78 : 0.58) * (0.92 + 0.08 * Math.sin(elapsedSeconds * 4.5)),
        0,
        0.82,
      );

      const pWidth = (0.75 + wakeStrength * 0.45) * boostScale;
      const pLength = (0.45 + wakeStrength * 0.75) * boostScale;
      this.propWakeMesh.scale.set(pWidth, 1, pLength);
      this.propWakeMesh.position.z = -2.55 - pLength * 3.2;
      this.propWakeMat.opacity = THREE.MathUtils.clamp(
        wakeStrength * (boosting ? 0.66 : 0.46),
        0,
        0.7,
      );
    }

    outResult.speed = this.forwardSpeed;
    outResult.speedNorm = speedRatio;
    outResult.boosting = boosting;
    outResult.hullBumpIntensity = hullBumpIntensity;
    outResult.offshoreCurrent = offshoreCurrent;
  }

  public dispose(): void {
    this.root.removeFromParent();
    for (let i = 0; i < this.geometries.length; i += 1) {
      this.geometries[i].dispose();
    }
    for (let i = 0; i < this.materials.length; i += 1) {
      this.materials[i].dispose();
    }
    for (let i = 0; i < this.ownTextures.length; i += 1) {
      this.ownTextures[i].dispose();
    }
    this.geometries.length = 0;
    this.materials.length = 0;
    this.ownTextures.length = 0;
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.geometries.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.materials.push(mat);
    return mat;
  }

  private trackTexture<T extends THREE.Texture>(tex: T): T {
    this.ownTextures.push(tex);
    return tex;
  }
}
