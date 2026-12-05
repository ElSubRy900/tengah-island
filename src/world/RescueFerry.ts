import * as THREE from 'three';
import type { AtmosphereState } from './AtmosphereSystem';
import { mergeAndDisposeParts, pushTransformedPart } from './GeometryUtils';
import type { ProceduralTextureLibrary } from './ProceduralTextures';

export type FerryState = 'hidden' | 'approaching' | 'docked';

export interface FerryMapPose {
  x: number;
  z: number;
  yaw: number;
  docked: boolean;
}

const APPROACH_DURATION_SEC = 20.0;

// Quadratic Bezier approach path from offshore SW strait to Harbor Pier berth
const PATH_P0_X = -118.0;
const PATH_P0_Z = 240.0;
const PATH_P1_X = -46.0;
const PATH_P1_Z = 128.0;
const PATH_P2_X = 0.0;
const PATH_P2_Z = 115.6;

function createNameplateTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#152942';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = '#e5a342';
    ctx.lineWidth = 3;
    ctx.strokeRect(4, 4, canvas.width - 8, canvas.height - 8);

    ctx.fillStyle = '#fff4de';
    ctx.font = '800 30px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('MV MERLION', canvas.width * 0.5, canvas.height * 0.52);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createWakeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Subtle V-wake plumes trailing aft (-X, left side of texture) around hull (+X right)
    const grad = ctx.createRadialGradient(168, 64, 14, 128, 64, 124);
    grad.addColorStop(0, 'rgba(235, 248, 255, 0.72)');
    grad.addColorStop(0.45, 'rgba(210, 238, 248, 0.34)');
    grad.addColorStop(1, 'rgba(180, 224, 240, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = 'rgba(245, 252, 255, 0.58)';
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(212, 56);
    ctx.quadraticCurveTo(120, 32, 16, 12);
    ctx.moveTo(212, 72);
    ctx.quadraticCurveTo(120, 96, 16, 116);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(232, 246, 252, 0.35)';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(148, 64);
    ctx.lineTo(14, 64);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export class RescueFerry {
  public readonly group = new THREE.Group();

  private readonly vesselPivot = new THREE.Group();
  private readonly radarBar: THREE.Mesh;
  private readonly gangwayMesh: THREE.Mesh;
  private readonly wakeMesh: THREE.Mesh;
  private readonly wakeMat: THREE.MeshBasicMaterial;
  private readonly windowMat: THREE.MeshStandardMaterial;

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly ownTextures: THREE.Texture[] = [];

  private state: FerryState = 'hidden';
  private approachProgress = 0;
  private curX = PATH_P0_X;
  private curZ = PATH_P0_Z;
  private curYaw = 0;

  constructor(textures: ProceduralTextureLibrary) {
    this.group.name = 'MVMerlionRescueFerry';
    this.group.visible = false;

    this.vesselPivot.name = 'MVMerlionVesselPivot';
    this.group.add(this.vesselPivot);

    const navyHullMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x162b46,
        roughness: 0.32,
        metalness: 0.28,
        envMapIntensity: 1.35,
      }),
    );

    const waterlineRedMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x8e2e24,
        roughness: 0.52,
        metalness: 0.16,
      }),
    );

    const goldStripeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe39b34,
        roughness: 0.28,
        metalness: 0.55,
        envMapIntensity: 1.6,
      }),
    );

    const whiteCabinMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf4f0e6,
        roughness: 0.36,
        metalness: 0.12,
        envMapIntensity: 1.25,
      }),
    );

    const bridgeGlassMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x162432,
        roughness: 0.08,
        metalness: 0.82,
        envMapIntensity: 2.1,
      }),
    );

    const tealFunnelMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x225a64,
        roughness: 0.54,
        metalness: 0.22,
      }),
    );

    const deckWoodMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x7b6957,
        map: textures.pierTimber.map,
        roughnessMap: textures.pierTimber.roughnessMap,
        roughness: 0.92,
      }),
    );

    const darkRubberMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1d2026,
        roughness: 0.82,
        metalness: 0.15,
      }),
    );

    const lifeRingMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe84b2c,
        roughness: 0.48,
      }),
    );

    this.windowMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffe4ad,
        emissive: 0xffb854,
        emissiveIntensity: 1.75,
        roughness: 0.14,
        metalness: 0.2,
        envMapIntensity: 1.5,
      }),
    );

    const portNavMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xff4538,
        emissive: 0xff2a20,
        emissiveIntensity: 2.8,
        roughness: 0.2,
      }),
    );

    const starboardNavMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x4bff90,
        emissive: 0x1ef272,
        emissiveIntensity: 2.8,
        roughness: 0.2,
      }),
    );

    const mastLightMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xfff8e6,
        emissive: 0xfff0c8,
        emissiveIntensity: 2.6,
        roughness: 0.2,
      }),
    );

    const dummy = new THREE.Object3D();
    const navyParts: THREE.BufferGeometry[] = [];
    const waterlineParts: THREE.BufferGeometry[] = [];
    const goldParts: THREE.BufferGeometry[] = [];
    const whiteParts: THREE.BufferGeometry[] = [];
    const glassParts: THREE.BufferGeometry[] = [];
    const tealParts: THREE.BufferGeometry[] = [];
    const deckParts: THREE.BufferGeometry[] = [];
    const rubberParts: THREE.BufferGeometry[] = [];
    const ringParts: THREE.BufferGeometry[] = [];
    const windowParts: THREE.BufferGeometry[] = [];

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

    // 1. Navy Hull + Tapered Bow Wedge + Red Waterline Boot + Gold Accent Stripe
    pushBox(navyParts, 13.8, 1.85, 5.2, -1.4, 0.88, 0);
    pushBox(waterlineParts, 14.0, 0.42, 5.28, -1.4, 0.16, 0);
    pushBox(goldParts, 13.9, 0.14, 5.26, -1.4, 1.56, 0);

    // Tapered bow cone wedge (x = +5.5 .. +9.7)
    const bowNavy = new THREE.ConeGeometry(3.05, 4.4, 4);
    bowNavy.rotateY(Math.PI / 4);
    bowNavy.rotateZ(-Math.PI / 2);
    dummy.position.set(7.6, 0.92, 0);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1.0, 0.48, 1.2);
    dummy.updateMatrix();
    pushTransformedPart(navyParts, bowNavy, dummy.matrix);
    bowNavy.dispose();

    const bowBoot = new THREE.ConeGeometry(3.08, 4.45, 4);
    bowBoot.rotateY(Math.PI / 4);
    bowBoot.rotateZ(-Math.PI / 2);
    dummy.position.set(7.62, 0.16, 0);
    dummy.scale.set(1.0, 0.11, 1.21);
    dummy.updateMatrix();
    pushTransformedPart(waterlineParts, bowBoot, dummy.matrix);
    bowBoot.dispose();

    // Raised bow bulwark & aft stern transom
    pushBox(whiteParts, 3.2, 0.52, 4.9, 5.3, 2.02, 0);
    pushBox(navyParts, 0.55, 0.65, 5.1, -8.1, 2.06, 0);

    // 2. Main Deck Planks + White Passenger Deckhouse + Upper Wheelhouse Bridge
    pushBox(deckParts, 14.0, 0.16, 4.9, -1.2, 1.76, 0);
    pushBox(whiteParts, 9.8, 1.88, 4.15, -1.2, 2.74, 0);
    // Overhanging sun deck roof slab
    pushBox(whiteParts, 10.6, 0.18, 4.55, -1.35, 3.74, 0);

    // Upper bridge / wheelhouse cabin
    pushBox(whiteParts, 4.8, 1.52, 3.45, 0.6, 4.56, 0);
    pushBox(whiteParts, 5.2, 0.16, 3.85, 0.55, 5.38, 0);
    // Forward & side bridge windshield glass
    pushBox(glassParts, 0.14, 0.68, 3.05, 3.01, 4.72, 0);
    for (const side of [-1, 1] as const) {
      pushBox(glassParts, 1.9, 0.65, 0.12, 1.7, 4.72, side * 1.74);
    }

    // Main passenger cabin warm glowing windows (5 along port & starboard, plus aft door glow)
    for (let i = 0; i < 5; i += 1) {
      const wx = -4.7 + i * 1.75;
      for (const side of [-1, 1] as const) {
        pushBox(windowParts, 1.05, 0.68, 0.1, wx, 2.86, side * 2.08);
      }
    }
    pushBox(windowParts, 0.12, 1.15, 1.25, -6.12, 2.55, 0);

    // 3. Funnel Stack + Teal Cap + Mast + Deck Railings
    const funnelBase = new THREE.CylinderGeometry(0.46, 0.58, 1.55, 10);
    dummy.position.set(-4.3, 4.55, 0);
    dummy.rotation.set(0, 0, 0.1);
    dummy.scale.set(1.25, 1, 0.85);
    dummy.updateMatrix();
    pushTransformedPart(whiteParts, funnelBase, dummy.matrix);
    funnelBase.dispose();

    const funnelCap = new THREE.CylinderGeometry(0.48, 0.48, 0.34, 10);
    dummy.position.set(-4.38, 5.36, 0);
    dummy.rotation.set(0, 0, 0.1);
    dummy.scale.set(1.25, 1, 0.85);
    dummy.updateMatrix();
    pushTransformedPart(tealParts, funnelCap, dummy.matrix);
    funnelCap.dispose();

    const mastPole = new THREE.CylinderGeometry(0.055, 0.085, 2.35, 7);
    dummy.position.set(-0.2, 6.62, 0);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    pushTransformedPart(whiteParts, mastPole, dummy.matrix);
    mastPole.dispose();

    // Signal yardarm crossbar
    pushBox(whiteParts, 0.08, 0.08, 1.65, -0.2, 7.15, 0);

    // Upper sun-deck safety rails & hull bow rails
    for (const side of [-1, 1] as const) {
      pushBox(whiteParts, 10.4, 0.06, 0.06, -1.35, 4.35, side * 2.2);
      pushBox(whiteParts, 10.4, 0.05, 0.05, -1.35, 4.05, side * 2.2);
      for (let p = 0; p < 6; p += 1) {
        const px = -6.2 + p * 1.94;
        pushBox(whiteParts, 0.06, 0.56, 0.06, px, 4.06, side * 2.2);
      }
      // Aft cockpit rails
      pushBox(whiteParts, 2.0, 0.06, 0.06, -7.1, 2.36, side * 2.42);
    }

    // 4. Port-side Black Rubber Dock Fenders + Life Rings
    for (let f = 0; f < 5; f += 1) {
      const fx = -5.4 + f * 2.6;
      const fender = new THREE.CylinderGeometry(0.16, 0.16, 0.95, 8);
      dummy.position.set(fx, 1.32, -2.66);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 0.72);
      dummy.updateMatrix();
      pushTransformedPart(rubberParts, fender, dummy.matrix);
      fender.dispose();
    }

    const lifeRingGeo = new THREE.TorusGeometry(0.26, 0.075, 7, 14);
    for (const side of [-1, 1] as const) {
      for (const rx of [-2.8, 1.4]) {
        dummy.position.set(rx, 2.75, side * 2.13);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        pushTransformedPart(ringParts, lifeRingGeo, dummy.matrix);
      }
    }
    lifeRingGeo.dispose();

    // Commit merged vessel meshes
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
      this.vesselPivot.add(mesh);
      return mesh;
    };

    addMerged(navyParts, navyHullMat, false, true);
    addMerged(waterlineParts, waterlineRedMat, false, false);
    addMerged(goldParts, goldStripeMat, false, false);
    addMerged(whiteParts, whiteCabinMat, false, true);
    addMerged(glassParts, bridgeGlassMat, false, false);
    addMerged(tealParts, tealFunnelMat, false, true);
    addMerged(deckParts, deckWoodMat, true, false);
    addMerged(rubberParts, darkRubberMat, false, false);
    addMerged(ringParts, lifeRingMat, false, false);
    addMerged(windowParts, this.windowMat, false, false);

    // 5. Rotating Bridge Radar Bar
    const radarGeo = this.trackGeo(new THREE.BoxGeometry(0.14, 0.1, 1.15));
    this.radarBar = new THREE.Mesh(radarGeo, whiteCabinMat);
    this.radarBar.position.set(0.8, 5.62, 0);
    this.vesselPivot.add(this.radarBar);

    // 6. Port & Starboard "MV MERLION" Nameplates (polygonOffset prevents Z-fighting)
    const nameTex = this.trackTexture(createNameplateTexture());
    const nameMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: nameTex,
        emissive: 0xffe4b2,
        emissiveMap: nameTex,
        emissiveIntensity: 0.42,
        roughness: 0.45,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );
    const nameGeo = this.trackGeo(new THREE.PlaneGeometry(2.8, 0.7));
    for (const side of [-1, 1] as const) {
      const plate = new THREE.Mesh(nameGeo, nameMat);
      plate.position.set(-1.1, 2.02, side * 2.1);
      plate.rotation.y = side > 0 ? 0 : Math.PI;
      this.vesselPivot.add(plate);
    }

    // 7. Port (Red), Starboard (Green), and Masthead (White) Navigation Lights + Additive Halos
    const navBulbGeo = this.trackGeo(new THREE.SphereGeometry(0.14, 8, 6));
    const addNavLight = (
      x: number,
      y: number,
      z: number,
      bulbMat: THREE.MeshStandardMaterial,
      haloColorHex: number,
      haloSize: number,
    ): void => {
      const bulb = new THREE.Mesh(navBulbGeo, bulbMat);
      bulb.position.set(x, y, z);
      this.vesselPivot.add(bulb);

      const haloMat = this.trackMat(
        new THREE.SpriteMaterial({
          map: textures.radialGlow,
          color: haloColorHex,
          transparent: true,
          opacity: 0.85,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      const halo = new THREE.Sprite(haloMat);
      halo.position.set(x, y, z);
      halo.scale.set(haloSize, haloSize, 1);
      halo.renderOrder = 12;
      halo.frustumCulled = false;
      this.vesselPivot.add(halo);
    };

    addNavLight(1.1, 4.78, -1.86, portNavMat, 0xff3b2f, 2.4);
    addNavLight(1.1, 4.78, 1.86, starboardNavMat, 0x2eff88, 2.4);
    addNavLight(-0.2, 7.82, 0, mastLightMat, 0xfff4cf, 2.8);

    // 8. Port Boarding Gangway Ramp (deployed onto Harbor Pier end when docked)
    const gangwayParts: THREE.BufferGeometry[] = [];
    const rampDeck = new THREE.BoxGeometry(1.45, 0.08, 1.35);
    rampDeck.translate(0, 0, 0);
    gangwayParts.push(rampDeck);
    for (const rx of [-0.68, 0.68]) {
      const rail = new THREE.BoxGeometry(0.06, 0.72, 1.32);
      rail.translate(rx, 0.36, 0);
      gangwayParts.push(rail);
    }
    const gangwayGeo = this.trackGeo(mergeAndDisposeParts(gangwayParts, { keepUv: false }));
    this.gangwayMesh = new THREE.Mesh(gangwayGeo, whiteCabinMat);
    this.gangwayMesh.name = 'MVMerlionGangway';
    this.gangwayMesh.position.set(0.0, 1.69, -3.12);
    this.gangwayMesh.castShadow = true;
    this.gangwayMesh.visible = false;
    this.vesselPivot.add(this.gangwayMesh);

    // 9. Subtle Water Wake Decal with polygonOffset (follows ferry XZ/yaw, zero heave clip)
    const wakeTex = this.trackTexture(createWakeTexture());
    this.wakeMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        map: wakeTex,
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }),
    );
    const wakeGeo = this.trackGeo(new THREE.PlaneGeometry(25.0, 10.6));
    wakeGeo.rotateX(-Math.PI / 2);
    this.wakeMesh = new THREE.Mesh(wakeGeo, this.wakeMat);
    this.wakeMesh.name = 'MVMerlionWaterWake';
    this.wakeMesh.position.set(-3.2, 0.18, 0);
    this.wakeMesh.renderOrder = 5;
    this.group.add(this.wakeMesh);
  }

  public getState(): FerryState {
    return this.state;
  }

  public isDocked(): boolean {
    return this.state === 'docked';
  }

  public triggerArrival(): void {
    if (this.state !== 'hidden') {
      return;
    }
    this.state = 'approaching';
    this.approachProgress = 0;
    this.gangwayMesh.visible = false;
    this.group.visible = true;
    this.applyPoseAtProgress(0);
  }

  public setDockedInstant(): void {
    this.state = 'docked';
    this.approachProgress = 1;
    this.curX = PATH_P2_X;
    this.curZ = PATH_P2_Z;
    this.curYaw = 0;
    this.group.position.set(PATH_P2_X, 0, PATH_P2_Z);
    this.group.rotation.y = 0;
    this.vesselPivot.position.y = 0;
    this.vesselPivot.rotation.set(0, 0, 0);
    this.gangwayMesh.visible = true;
    this.wakeMat.opacity = 0.16;
    this.group.visible = true;
  }

  public reset(): void {
    this.state = 'hidden';
    this.approachProgress = 0;
    this.curX = PATH_P0_X;
    this.curZ = PATH_P0_Z;
    this.curYaw = 0;
    this.gangwayMesh.visible = false;
    this.wakeMat.opacity = 0;
    this.group.visible = false;
  }

  public copyMapPose(out: FerryMapPose): boolean {
    if (this.state === 'hidden') {
      return false;
    }
    out.x = this.curX;
    out.z = this.curZ;
    out.yaw = this.curYaw;
    out.docked = this.state === 'docked';
    return true;
  }

  public update(
    deltaSeconds: number,
    elapsedSeconds: number,
    atm: AtmosphereState | null,
  ): void {
    if (this.state === 'hidden') {
      return;
    }

    const dt = Math.min(Math.max(deltaSeconds, 0), 0.1);

    if (this.state === 'approaching') {
      this.approachProgress = Math.min(1, this.approachProgress + dt / APPROACH_DURATION_SEC);
      const tEased = 1 - Math.pow(1 - this.approachProgress, 2.35);
      this.applyPoseAtProgress(tEased);

      if (this.approachProgress >= 1) {
        this.state = 'docked';
        this.gangwayMesh.visible = true;
      }
    }

    // Gentle ocean heave, roll, pitch & radar sweep
    const speedFactor =
      this.state === 'approaching' ? 1 - Math.pow(this.approachProgress, 1.8) : 0.18;
    this.vesselPivot.position.y = Math.sin(elapsedSeconds * 1.45) * 0.085;
    this.vesselPivot.rotation.order = 'YXZ';
    this.vesselPivot.rotation.x = Math.sin(elapsedSeconds * 1.12 + 0.6) * 0.014;
    this.vesselPivot.rotation.z =
      Math.cos(elapsedSeconds * 1.28) * (0.012 + 0.012 * speedFactor);

    this.radarBar.rotation.y += dt * 3.1;

    // Wake decal opacity & gentle pulse
    const targetWake = this.state === 'approaching' ? 0.56 * speedFactor + 0.18 : 0.15;
    this.wakeMat.opacity = targetWake * (0.9 + 0.1 * Math.sin(elapsedSeconds * 2.4));

    // Warm glowing cabin windows scaled cleanly by atmosphere lampFactor
    const lf = atm ? THREE.MathUtils.clamp(atm.lampFactor, 0, 1) : 0.65;
    this.windowMat.emissiveIntensity = THREE.MathUtils.lerp(1.3, 2.9, lf);
  }

  public dispose(): void {
    this.group.removeFromParent();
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

  private applyPoseAtProgress(t: number): void {
    const inv = 1 - t;
    const x = inv * inv * PATH_P0_X + 2 * inv * t * PATH_P1_X + t * t * PATH_P2_X;
    const z = inv * inv * PATH_P0_Z + 2 * inv * t * PATH_P1_Z + t * t * PATH_P2_Z;

    const dx = 2 * inv * (PATH_P1_X - PATH_P0_X) + 2 * t * (PATH_P2_X - PATH_P1_X);
    const dz = 2 * inv * (PATH_P1_Z - PATH_P0_Z) + 2 * t * (PATH_P2_Z - PATH_P1_Z);
    const tangentYaw = Math.atan2(-dz, dx);

    const alignT = THREE.MathUtils.smoothstep(t, 0.85, 1.0);
    const yaw = THREE.MathUtils.lerp(tangentYaw, 0, alignT);

    this.curX = x;
    this.curZ = z;
    this.curYaw = yaw;
    this.group.position.set(x, 0, z);
    this.group.rotation.y = yaw;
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
