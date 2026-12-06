import * as THREE from 'three';
import type { LoadedGlbAsset } from '../core/AssetLoader';
import type { FishingAnimPhase } from '../gameplay/FishingSystem';

export type SurvivorAnimState =
  | 'idle'
  | 'walk'
  | 'sprint'
  | 'jump'
  | 'swim_idle'
  | 'swim'
  | 'swim_sprint'
  | 'boat_seated'
  | 'seated';

export interface GlbAttachOptions {
  scale?: number;
  yOffset?: number;
  yawOffset?: number;
}

function wrapAngleRad(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function dampAngleRad(
  current: number,
  target: number,
  lambda: number,
  dt: number,
): number {
  const diff = wrapAngleRad(target - current);
  return current + diff * (1 - Math.exp(-lambda * Math.max(0, dt)));
}

const PELVIS_BASE_Y = 0.875;

function findRightHandBone(root: THREE.Object3D): THREE.Object3D | null {
  let match: THREE.Object3D | null = null;
  root.traverse((obj) => {
    if (match) {
      return;
    }
    if (/right.*hand|hand.*r$/i.test(obj.name)) {
      match = obj;
    }
  });
  return match;
}

function findGlbAction(
  actions: Map<string, THREE.AnimationAction>,
  keywords: readonly string[],
): THREE.AnimationAction | undefined {
  for (let i = 0; i < keywords.length; i += 1) {
    const key = keywords[i];
    const direct = actions.get(key);
    if (direct) {
      return direct;
    }
  }

  for (const [name, action] of actions.entries()) {
    const lower = name.toLowerCase();
    for (let i = 0; i < keywords.length; i += 1) {
      if (lower.includes(keywords[i])) {
        return action;
      }
    }
  }

  return undefined;
}

export class SurvivorMesh {
  public readonly root = new THREE.Group();
  public readonly torchMount = new THREE.Group();

  private readonly proceduralGroup = new THREE.Group();
  private readonly pelvis = new THREE.Group();
  private readonly torsoPivot = new THREE.Group();
  private readonly headPivot = new THREE.Group();
  private readonly leftShoulderPivot = new THREE.Group();
  private readonly leftElbowPivot = new THREE.Group();
  private readonly rightShoulderPivot = new THREE.Group();
  private readonly rightElbowPivot = new THREE.Group();
  private readonly leftHipPivot = new THREE.Group();
  private readonly leftKneePivot = new THREE.Group();
  private readonly rightHipPivot = new THREE.Group();
  private readonly rightKneePivot = new THREE.Group();

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  private stridePhase = 0;
  private landSquashTimer = 0;
  private torchRaiseBlend = 0;
  private interactReachTimer = 0;

  private glbAsset: LoadedGlbAsset | null = null;
  private activeGlbState: SurvivorAnimState | null = null;
  private activeGlbAction: THREE.AnimationAction | null = null;
  private glbActionsByState: Partial<Record<SurvivorAnimState, THREE.AnimationAction>> = {};
  private bodyVisible = true;

  constructor() {
    this.root.name = 'SurvivorCharacter';
    this.proceduralGroup.name = 'SculptedProceduralSurvivor';
    this.root.add(this.proceduralGroup);

    const skinMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd6a37d,
        roughness: 0.72,
      }),
    );

    const hairMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x241a16,
        roughness: 0.86,
      }),
    );

    const capMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x6f6148,
        roughness: 0.84,
      }),
    );

    const capBrimMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x524633,
        roughness: 0.88,
      }),
    );

    const shirtMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd9cbb1,
        roughness: 0.84,
      }),
    );

    const vestMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x455b44,
        roughness: 0.82,
      }),
    );

    const vestPocketMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b4e3a,
        roughness: 0.85,
      }),
    );

    const pantsMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x424c54,
        roughness: 0.88,
      }),
    );

    const leatherMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3f2b1f,
        roughness: 0.78,
      }),
    );

    const soleMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1f1916,
        roughness: 0.92,
      }),
    );

    const packMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x765335,
        roughness: 0.88,
      }),
    );

    const packTrimMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x593d26,
        roughness: 0.88,
      }),
    );

    const bedrollMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x587156,
        roughness: 0.86,
      }),
    );

    const metalMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x9aa3a8,
        roughness: 0.42,
        metalness: 0.48,
      }),
    );

    const eyeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1a1412,
        roughness: 0.35,
      }),
    );

    // 1. Sculpted Pelvis & Utility Belt
    this.pelvis.position.set(0, PELVIS_BASE_Y, 0);
    this.proceduralGroup.add(this.pelvis);

    const pelvisGeo = this.trackGeo(new THREE.CapsuleGeometry(0.092, 0.095, 6, 12));
    pelvisGeo.rotateZ(Math.PI / 2);
    const pelvisMesh = this.createShadowMesh(pelvisGeo, pantsMat);
    pelvisMesh.scale.set(1.0, 0.86, 0.82);
    this.pelvis.add(pelvisMesh);

    const beltGeo = this.trackGeo(new THREE.CylinderGeometry(0.148, 0.152, 0.052, 14));
    const belt = this.createShadowMesh(beltGeo, leatherMat);
    belt.position.y = 0.052;
    belt.scale.set(1.04, 1.0, 0.72);
    this.pelvis.add(belt);

    const buckleGeo = this.trackGeo(new THREE.CapsuleGeometry(0.018, 0.02, 4, 8));
    buckleGeo.rotateZ(Math.PI / 2);
    const buckle = this.createShadowMesh(buckleGeo, metalMat);
    buckle.position.set(0, 0.052, 0.11);
    buckle.scale.set(1.0, 1.0, 0.55);
    this.pelvis.add(buckle);

    // 2. Sculpted Layered Torso, Field Vest, Collar, Pockets & Straps
    this.torsoPivot.position.set(0, 0.05, 0);
    this.pelvis.add(this.torsoPivot);

    const waistShirtGeo = this.trackGeo(new THREE.CylinderGeometry(0.142, 0.128, 0.22, 14));
    const waistShirt = this.createShadowMesh(waistShirtGeo, shirtMat);
    waistShirt.position.y = 0.11;
    waistShirt.scale.set(1.06, 1.0, 0.76);
    this.torsoPivot.add(waistShirt);

    const vestBodyGeo = this.trackGeo(new THREE.CapsuleGeometry(0.148, 0.175, 8, 14));
    const vestBody = this.createShadowMesh(vestBodyGeo, vestMat);
    vestBody.position.y = 0.295;
    vestBody.scale.set(1.14, 1.0, 0.79);
    this.torsoPivot.add(vestBody);

    const vestHemGeo = this.trackGeo(new THREE.CylinderGeometry(0.158, 0.164, 0.08, 14));
    const vestHem = this.createShadowMesh(vestHemGeo, vestMat);
    vestHem.position.y = 0.175;
    vestHem.scale.set(1.12, 1.0, 0.79);
    this.torsoPivot.add(vestHem);

    const collarGeo = this.trackGeo(new THREE.CylinderGeometry(0.086, 0.104, 0.072, 12));
    const collar = this.createShadowMesh(collarGeo, vestMat);
    collar.position.set(0, 0.455, -0.008);
    collar.rotation.x = -0.14;
    collar.scale.set(1.05, 1.0, 0.94);
    this.torsoPivot.add(collar);

    const chestPocketGeo = this.trackGeo(new THREE.CapsuleGeometry(0.028, 0.036, 4, 8));
    const lowerPocketGeo = this.trackGeo(new THREE.CapsuleGeometry(0.032, 0.042, 4, 8));
    for (const side of [-1, 1] as const) {
      const chestPocket = this.createShadowMesh(chestPocketGeo, vestPocketMat);
      chestPocket.position.set(side * 0.075, 0.325, 0.112);
      chestPocket.scale.set(1.15, 1.0, 0.48);
      this.torsoPivot.add(chestPocket);

      const lowerPocket = this.createShadowMesh(lowerPocketGeo, vestPocketMat);
      lowerPocket.position.set(side * 0.084, 0.21, 0.118);
      lowerPocket.scale.set(1.18, 1.0, 0.52);
      this.torsoPivot.add(lowerPocket);
    }

    // Contoured backpack shoulder harness straps
    const strapArchGeo = this.trackGeo(new THREE.TorusGeometry(0.12, 0.022, 6, 14, Math.PI * 1.15));
    strapArchGeo.rotateY(Math.PI / 2);
    for (const side of [-1, 1] as const) {
      const strap = this.createShadowMesh(strapArchGeo, packTrimMat);
      strap.position.set(side * 0.1, 0.34, -0.015);
      strap.rotation.x = 0.12;
      strap.scale.set(0.9, 1.25, 1.0);
      this.torsoPivot.add(strap);
    }

    // 3. Detailed Tactical Backpack (Main Pack + Flap + Top Bedroll + Side Canteen + Pouches)
    const packMainGeo = this.trackGeo(new THREE.CapsuleGeometry(0.115, 0.21, 6, 12));
    const packMain = this.createShadowMesh(packMainGeo, packMat);
    packMain.position.set(0, 0.285, -0.175);
    packMain.scale.set(1.22, 1.0, 0.74);
    this.torsoPivot.add(packMain);

    const packFlapGeo = this.trackGeo(new THREE.SphereGeometry(0.12, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.6));
    const packFlap = this.createShadowMesh(packFlapGeo, packTrimMat);
    packFlap.position.set(0, 0.385, -0.175);
    packFlap.scale.set(1.22, 0.72, 0.78);
    this.torsoPivot.add(packFlap);

    const rearPouchGeo = this.trackGeo(new THREE.CapsuleGeometry(0.068, 0.08, 5, 10));
    rearPouchGeo.rotateZ(Math.PI / 2);
    const rearPouch = this.createShadowMesh(rearPouchGeo, packTrimMat);
    rearPouch.position.set(0, 0.22, -0.255);
    rearPouch.scale.set(1.0, 0.9, 0.65);
    this.torsoPivot.add(rearPouch);

    const bedrollGeo = this.trackGeo(new THREE.CylinderGeometry(0.054, 0.054, 0.32, 12));
    bedrollGeo.rotateZ(Math.PI / 2);
    const bedroll = this.createShadowMesh(bedrollGeo, bedrollMat);
    bedroll.position.set(0, 0.485, -0.165);
    this.torsoPivot.add(bedroll);

    const bedrollCapGeo = this.trackGeo(new THREE.SphereGeometry(0.054, 10, 8));
    const bedrollStrapGeo = this.trackGeo(new THREE.TorusGeometry(0.056, 0.008, 5, 12));
    bedrollStrapGeo.rotateY(Math.PI / 2);
    for (const side of [-1, 1] as const) {
      const cap = this.createShadowMesh(bedrollCapGeo, bedrollMat);
      cap.position.set(side * 0.16, 0.485, -0.165);
      cap.scale.set(0.55, 1, 1);
      this.torsoPivot.add(cap);

      const cinch = this.createShadowMesh(bedrollStrapGeo, leatherMat);
      cinch.position.set(side * 0.09, 0.485, -0.165);
      this.torsoPivot.add(cinch);
    }

    // Side metallic canteen (-X side) & canvas side pouch (+X side)
    const canteenGeo = this.trackGeo(new THREE.CylinderGeometry(0.036, 0.038, 0.13, 10));
    const canteen = this.createShadowMesh(canteenGeo, metalMat);
    canteen.position.set(-0.162, 0.235, -0.175);
    this.torsoPivot.add(canteen);

    const canteenNeckGeo = this.trackGeo(new THREE.CylinderGeometry(0.015, 0.025, 0.03, 8));
    const canteenNeck = this.createShadowMesh(canteenNeckGeo, leatherMat);
    canteenNeck.position.set(-0.162, 0.312, -0.175);
    this.torsoPivot.add(canteenNeck);

    const sidePouchGeo = this.trackGeo(new THREE.CapsuleGeometry(0.036, 0.075, 5, 8));
    const sidePouch = this.createShadowMesh(sidePouchGeo, packTrimMat);
    sidePouch.position.set(0.16, 0.24, -0.175);
    sidePouch.scale.set(0.8, 1.0, 0.9);
    this.torsoPivot.add(sidePouch);

    // 4. Sculpted Neck, Rounded Head, Hair & Explorer Cap (facing +Z)
    this.headPivot.position.set(0, 0.47, 0.004);
    this.torsoPivot.add(this.headPivot);

    const neckGeo = this.trackGeo(new THREE.CylinderGeometry(0.048, 0.058, 0.105, 12));
    const neck = this.createShadowMesh(neckGeo, skinMat);
    neck.position.y = 0.04;
    this.headPivot.add(neck);

    const headGeo = this.trackGeo(new THREE.SphereGeometry(0.106, 14, 12));
    const head = this.createShadowMesh(headGeo, skinMat);
    head.position.set(0, 0.172, 0.008);
    head.scale.set(0.94, 1.12, 1.02);
    this.headPivot.add(head);

    const noseGeo = this.trackGeo(new THREE.CapsuleGeometry(0.013, 0.022, 4, 6));
    const nose = this.createShadowMesh(noseGeo, skinMat);
    nose.position.set(0, 0.166, 0.114);
    nose.rotation.x = -0.18;
    this.headPivot.add(nose);

    const earGeo = this.trackGeo(new THREE.SphereGeometry(0.024, 8, 6));
    for (const side of [-1, 1] as const) {
      const ear = this.createShadowMesh(earGeo, skinMat);
      ear.position.set(side * 0.098, 0.17, 0.0);
      ear.scale.set(0.5, 1.05, 0.8);
      this.headPivot.add(ear);
    }

    const eyeGeo = this.trackGeo(new THREE.SphereGeometry(0.015, 8, 6));
    const browGeo = this.trackGeo(new THREE.CapsuleGeometry(0.007, 0.026, 4, 6));
    browGeo.rotateZ(Math.PI / 2);
    for (const side of [-1, 1] as const) {
      const eye = this.createShadowMesh(eyeGeo, eyeMat);
      eye.position.set(side * 0.042, 0.186, 0.101);
      eye.scale.set(1.0, 0.9, 0.65);
      this.headPivot.add(eye);

      const brow = this.createShadowMesh(browGeo, hairMat);
      brow.position.set(side * 0.043, 0.21, 0.102);
      brow.rotation.z = side * -0.08;
      this.headPivot.add(brow);
    }

    // Hair along nape and temples
    const hairBackGeo = this.trackGeo(new THREE.SphereGeometry(0.102, 12, 10));
    const hairBack = this.createShadowMesh(hairBackGeo, hairMat);
    hairBack.position.set(0, 0.188, -0.025);
    hairBack.scale.set(0.98, 1.0, 0.95);
    this.headPivot.add(hairBack);

    const hairNapeGeo = this.trackGeo(new THREE.CapsuleGeometry(0.044, 0.072, 5, 10));
    hairNapeGeo.rotateZ(Math.PI / 2);
    const hairNape = this.createShadowMesh(hairNapeGeo, hairMat);
    hairNape.position.set(0, 0.115, -0.068);
    this.headPivot.add(hairNape);

    // Explorer Field Cap (crown dome + front curved brim + top button)
    const capCrownGeo = this.trackGeo(
      new THREE.SphereGeometry(0.114, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.56),
    );
    const capCrown = this.createShadowMesh(capCrownGeo, capMat);
    capCrown.position.set(0, 0.205, 0.004);
    capCrown.rotation.x = -0.1;
    capCrown.scale.set(0.98, 0.96, 1.06);
    this.headPivot.add(capCrown);

    const capBrimGeo = this.trackGeo(
      new THREE.CylinderGeometry(0.108, 0.118, 0.016, 12, 1, false, -Math.PI * 0.4, Math.PI * 0.8),
    );
    const capBrim = this.createShadowMesh(capBrimGeo, capBrimMat);
    capBrim.position.set(0, 0.218, 0.068);
    capBrim.rotation.x = 0.16;
    capBrim.scale.set(0.98, 1.0, 1.15);
    this.headPivot.add(capBrim);

    const capButtonGeo = this.trackGeo(new THREE.SphereGeometry(0.013, 8, 6));
    const capButton = this.createShadowMesh(capButtonGeo, capBrimMat);
    capButton.position.set(0, 0.312, -0.01);
    this.headPivot.add(capButton);

    // 5. True 2-Bone Arms: Upper Arm -> Elbow Pivot -> Forearm + Hand
    this.leftShoulderPivot.rotation.order = 'YXZ';
    this.buildArm(
      this.leftShoulderPivot,
      this.leftElbowPivot,
      0.205,
      shirtMat,
      skinMat,
      leatherMat,
      true,
    );

    this.rightShoulderPivot.rotation.order = 'YXZ';
    this.buildArm(
      this.rightShoulderPivot,
      this.rightElbowPivot,
      -0.205,
      shirtMat,
      skinMat,
      leatherMat,
      false,
    );

    // Right-hand flashlight mount (local +Z along forearm -Y when relaxed, +Z when arm raises!)
    this.torchMount.name = 'SurvivorTorchMount';
    this.torchMount.position.set(0, -0.252, 0.018);
    this.torchMount.rotation.set(Math.PI / 2, 0, 0);
    this.rightElbowPivot.add(this.torchMount);

    // 6. True 2-Bone Legs: Thigh -> Knee Pivot -> Shin + Rugged Boot
    this.buildLeg(
      this.leftHipPivot,
      this.leftKneePivot,
      0.098,
      pantsMat,
      vestPocketMat,
      leatherMat,
      soleMat,
    );
    this.buildLeg(
      this.rightHipPivot,
      this.rightKneePivot,
      -0.098,
      pantsMat,
      vestPocketMat,
      leatherMat,
      soleMat,
    );
  }

  public attachGlbModel(asset: LoadedGlbAsset, options: GlbAttachOptions = {}): void {
    if (this.glbAsset) {
      this.glbAsset.dispose();
      this.glbAsset = null;
    }

    this.glbAsset = asset;
    this.activeGlbState = null;
    this.activeGlbAction = null;
    this.glbActionsByState = {
      idle: findGlbAction(asset.actions, ['idle', 'stand', 'breath']),
      walk: findGlbAction(asset.actions, ['walk']),
      sprint: findGlbAction(asset.actions, ['sprint', 'run']),
      jump: findGlbAction(asset.actions, ['jump', 'fall', 'air']),
      swim_idle: findGlbAction(asset.actions, ['swim', 'tread', 'idle']),
      swim: findGlbAction(asset.actions, ['swim', 'walk']),
      swim_sprint: findGlbAction(asset.actions, ['swim', 'sprint', 'run']),
      boat_seated: findGlbAction(asset.actions, ['sit', 'idle']),
      seated: findGlbAction(asset.actions, ['sit', 'idle']),
    };

    const scale = options.scale ?? 1.0;
    const yOffset = options.yOffset ?? 0.0;
    const yawOffset = options.yawOffset ?? 0.0;
    asset.scene.scale.setScalar(scale);
    asset.scene.position.set(0, yOffset, 0);
    asset.scene.rotation.set(0, yawOffset, 0);

    this.proceduralGroup.visible = false;
    asset.scene.visible = this.bodyVisible;
    this.root.add(asset.scene);

    const handBone = findRightHandBone(asset.scene);
    if (handBone) {
      this.torchMount.position.set(0, 0, 0);
      this.torchMount.rotation.set(0, 0, 0);
      handBone.add(this.torchMount);
    } else {
      this.torchMount.position.set(-0.22, 1.15, 0.24);
      this.torchMount.rotation.set(0, 0, 0);
      asset.scene.add(this.torchMount);
    }
  }

  public setBodyVisible(visible: boolean): void {
    if (this.bodyVisible === visible) {
      return;
    }
    this.bodyVisible = visible;
    if (this.glbAsset) {
      this.glbAsset.scene.visible = visible;
    } else {
      this.proceduralGroup.visible = visible;
    }
  }

  public triggerInteractReach(): void {
    this.interactReachTimer = 0.34;
  }

  public updateAnimation(
    deltaSeconds: number,
    elapsedSeconds: number,
    state: SurvivorAnimState,
    horizontalSpeed: number,
    verticalVelocity: number,
    justLanded: boolean,
    torchEnabled = false,
    torchAimYawOffset = 0,
    torchAimPitch = 0,
    steerVisual = 0,
    isFishing = false,
    fishingPhase: FishingAnimPhase = 'idle',
    fishingPhaseProgress = 0,
    fishingBitePull = 0,
    fishingRelativeYaw = 0,
    isCooking = false,
    cookingProgress = 0,
  ): void {
    if (this.glbAsset) {
      this.updateGlbAnimation(deltaSeconds, state);
      return;
    }

    if (justLanded) {
      this.landSquashTimer = 0.16;
    } else if (this.landSquashTimer > 0) {
      this.landSquashTimer = Math.max(0, this.landSquashTimer - deltaSeconds);
    }

    if (state === 'seated') {
      this.interactReachTimer = 0;
    } else if (this.interactReachTimer > 0) {
      this.interactReachTimer = Math.max(0, this.interactReachTimer - deltaSeconds);
    }

    const suppressTorchPose =
      isFishing ||
      isCooking ||
      state === 'swim' ||
      state === 'swim_sprint' ||
      state === 'boat_seated' ||
      state === 'seated';
    const targetTorchRaise = torchEnabled && !suppressTorchPose ? 1 : 0;
    this.torchRaiseBlend = THREE.MathUtils.damp(
      this.torchRaiseBlend,
      targetTorchRaise,
      state === 'seated' ? 24 : 10,
      deltaSeconds,
    );

    let pelvisY = PELVIS_BASE_Y;
    let pelvisPitch = 0;
    let pelvisRoll = 0;
    let torsoPitch = 0;
    let torsoYaw = 0;
    let headPitch = 0;
    let headYaw = 0;

    let leftHipX = 0;
    let rightHipX = 0;
    let leftKneeX = 0.04;
    let rightKneeX = 0.04;

    let leftShoulderX = 0;
    let rightShoulderX = 0;
    let leftShoulderZ = 0.08;
    let rightShoulderZ = -0.08;
    let leftShoulderY = 0;
    let rightShoulderY = 0;
    let leftElbowX = -0.18;
    let rightElbowX = -0.18;

    let strideS = 0;

    if (state === 'idle') {
      const breath = Math.sin(elapsedSeconds * 2.0);
      const sway = Math.sin(elapsedSeconds * 0.9);
      pelvisY = PELVIS_BASE_Y + breath * 0.007;
      pelvisRoll = sway * 0.018;
      torsoPitch = 0.025 + breath * 0.014;
      torsoYaw = sway * 0.03;
      headYaw = Math.sin(elapsedSeconds * 0.65) * 0.085;
      headPitch = Math.sin(elapsedSeconds * 1.1) * 0.028;

      leftHipX = -0.02 + sway * 0.015;
      rightHipX = -0.02 - sway * 0.015;
      leftKneeX = 0.05;
      rightKneeX = 0.05;

      leftShoulderX = 0.035 + breath * 0.02;
      rightShoulderX = 0.035 + breath * 0.02;
      leftShoulderZ = 0.095;
      rightShoulderZ = -0.095;
      leftElbowX = -0.22;
      rightElbowX = -0.22;
    } else if (state === 'walk' || state === 'sprint') {
      const isSprint = state === 'sprint';
      const cycleRate = isSprint
        ? Math.max(9.2, horizontalSpeed * 1.55)
        : Math.max(6.2, horizontalSpeed * 1.85);
      this.stridePhase += deltaSeconds * cycleRate;

      const s = Math.sin(this.stridePhase);
      const c = Math.cos(this.stridePhase);
      strideS = s;
      const doubleBob = Math.abs(Math.sin(this.stridePhase));

      const legAmp = isSprint ? 0.78 : 0.49;
      const armAmp = isSprint ? 0.88 : 0.46;

      pelvisY = (isSprint ? PELVIS_BASE_Y - 0.035 : PELVIS_BASE_Y - 0.01) + doubleBob * (isSprint ? 0.065 : 0.034);
      pelvisPitch = isSprint ? 0.07 : 0.025;
      pelvisRoll = s * (isSprint ? 0.042 : 0.022);

      torsoPitch = isSprint ? 0.24 : 0.085;
      torsoYaw = -s * (isSprint ? 0.16 : 0.085);
      headPitch = isSprint ? -0.15 : -0.04;

      // Negative rotation.x swings thigh forward (+Z)
      leftHipX = -s * legAmp;
      rightHipX = s * legAmp;

      // Positive rotation.x bends knee naturally backward during swing/push-off
      const leftSwing = Math.max(0, -c) * (isSprint ? 0.96 : 0.56);
      const rightSwing = Math.max(0, c) * (isSprint ? 0.96 : 0.56);
      leftKneeX = 0.12 + leftSwing + Math.max(0, -s) * 0.14;
      rightKneeX = 0.12 + rightSwing + Math.max(0, s) * 0.14;

      // Counter-swing arms with natural elbow flexion
      leftShoulderX = s * armAmp;
      rightShoulderX = -s * armAmp;
      leftShoulderZ = isSprint ? 0.14 : 0.095;
      rightShoulderZ = isSprint ? -0.14 : -0.095;

      leftElbowX = isSprint
        ? -0.98 + Math.max(0, -s) * 0.24
        : -0.34 - Math.max(0, -s) * 0.24;
      rightElbowX = isSprint
        ? -0.98 + Math.max(0, s) * 0.24
        : -0.34 - Math.max(0, s) * 0.24;
    } else if (state === 'swim_idle') {
      const tread = elapsedSeconds * 3.1;
      const s = Math.sin(tread);
      const c = Math.cos(tread);

      pelvisY = PELVIS_BASE_Y - 0.26 + Math.sin(elapsedSeconds * 2.1) * 0.03;
      pelvisPitch = 0.38;
      pelvisRoll = s * 0.05;
      torsoPitch = 0.1;
      torsoYaw = -s * 0.08;
      headPitch = -0.4;
      headYaw = Math.sin(elapsedSeconds * 0.75) * 0.08;

      leftHipX = -0.28 + s * 0.32;
      rightHipX = -0.28 - s * 0.32;
      leftKneeX = 0.48 + Math.max(0, c) * 0.36;
      rightKneeX = 0.48 + Math.max(0, -c) * 0.36;

      leftShoulderX = -0.52 + c * 0.26;
      rightShoulderX = -0.52 - c * 0.26;
      leftShoulderZ = 0.46 + s * 0.16;
      rightShoulderZ = -0.46 - s * 0.16;
      leftElbowX = -0.68;
      rightElbowX = -0.68;
    } else if (state === 'swim' || state === 'swim_sprint') {
      const isFast = state === 'swim_sprint';
      const strokeRate = isFast
        ? Math.max(7.8, horizontalSpeed * 1.95)
        : Math.max(4.8, horizontalSpeed * 1.9);
      this.stridePhase += deltaSeconds * strokeRate;

      const phaseL = wrapAngleRad(this.stridePhase);
      const phaseR = wrapAngleRad(this.stridePhase + Math.PI);
      const rollWave = Math.sin(this.stridePhase);
      const kick = Math.sin(this.stridePhase * 2.0);
      const kickAlt = Math.cos(this.stridePhase * 2.0);

      pelvisY = PELVIS_BASE_Y - (isFast ? 0.06 : 0.04) + Math.abs(rollWave) * 0.025;
      pelvisPitch = isFast ? 1.24 : 1.12;
      pelvisRoll = rollWave * (isFast ? 0.2 : 0.14);
      torsoPitch = 0.15;
      torsoYaw = -rollWave * (isFast ? 0.22 : 0.16);
      headPitch = isFast ? -1.06 : -0.96;

      // Flutter kick beneath water surface
      const legAmp = isFast ? 0.38 : 0.28;
      leftHipX = -0.18 + kick * legAmp;
      rightHipX = -0.18 - kick * legAmp;
      leftKneeX = 0.26 + Math.max(0, kickAlt) * (isFast ? 0.34 : 0.24);
      rightKneeX = 0.26 + Math.max(0, -kickAlt) * (isFast ? 0.34 : 0.24);

      // Alternating freestyle front-crawl strokes
      leftShoulderX = phaseL;
      rightShoulderX = phaseR;
      leftShoulderZ = 0.28 + Math.max(0, Math.sin(phaseL)) * 0.22;
      rightShoulderZ = -0.28 - Math.max(0, Math.sin(phaseR)) * 0.22;
      leftElbowX = -0.32 - Math.abs(Math.sin(phaseL)) * (isFast ? 0.78 : 0.68);
      rightElbowX = -0.32 - Math.abs(Math.sin(phaseR)) * (isFast ? 0.78 : 0.68);
    } else if (state === 'boat_seated') {
      const steerClamped = THREE.MathUtils.clamp(steerVisual, -1, 1);
      pelvisY = PELVIS_BASE_Y - 0.36;
      pelvisPitch = -0.05;
      pelvisRoll = -steerClamped * 0.04;
      torsoPitch = 0.12;
      torsoYaw = -steerClamped * 0.16;
      headPitch = -0.04;
      headYaw = -steerClamped * 0.12;

      // Seated legs resting naturally on cockpit floor
      leftHipX = -1.32;
      rightHipX = -1.32;
      leftKneeX = 1.36;
      rightKneeX = 1.36;

      // Both hands reaching forward to grip steering wheel
      leftShoulderX = -0.84 + steerClamped * 0.12;
      rightShoulderX = -0.84 - steerClamped * 0.12;
      leftShoulderZ = -0.12;
      rightShoulderZ = 0.12;
      leftElbowX = -0.58;
      rightElbowX = -0.58;
    } else if (state === 'seated') {
      const breath = Math.sin(elapsedSeconds * 1.45);
      pelvisY = PELVIS_BASE_Y - 0.315;
      pelvisPitch = -0.02;
      torsoPitch = 0.05 + breath * 0.012;
      torsoYaw = Math.sin(elapsedSeconds * 0.65) * 0.018;
      headPitch = -0.02 + Math.sin(elapsedSeconds * 1.1) * 0.02;
      headYaw = Math.sin(elapsedSeconds * 0.48) * 0.08;

      // Thighs extended ~90° forward on seat edge; knees bent ~90° with boots grounded
      leftHipX = -1.48;
      rightHipX = -1.48;
      leftKneeX = 1.48;
      rightKneeX = 1.48;

      // Upper arms hang nearly vertically beside ribs; forearms angle gently inward/downward
      // so both hands physically touch and rest directly on top of the thighs/lap
      leftShoulderX = -0.06 + breath * 0.008;
      rightShoulderX = -0.06 + breath * 0.008;
      leftShoulderY = -0.64;
      rightShoulderY = 0.64;
      leftShoulderZ = 0.05;
      rightShoulderZ = -0.05;
      leftElbowX = -0.78;
      rightElbowX = -0.78;
    } else {
      // Airborne / Jump pose
      const rising = verticalVelocity > 0.8;
      pelvisY = PELVIS_BASE_Y + 0.015;
      torsoPitch = rising ? 0.12 : 0.18;
      headPitch = rising ? -0.08 : 0.07;

      leftHipX = rising ? -0.52 : -0.34;
      rightHipX = rising ? 0.3 : -0.18;
      leftKneeX = rising ? 0.72 : 0.56;
      rightKneeX = rising ? 0.34 : 0.44;

      leftShoulderX = rising ? -0.76 : -0.44;
      rightShoulderX = rising ? 0.4 : -0.36;
      leftShoulderZ = 0.26;
      rightShoulderZ = -0.26;
      leftElbowX = -0.62;
      rightElbowX = -0.54;
    }

    // Touchdown cushion crouch
    if (this.landSquashTimer > 0) {
      const squashT = Math.sin((this.landSquashTimer / 0.16) * Math.PI);
      pelvisY -= squashT * 0.09;
      torsoPitch += squashT * 0.13;
      leftKneeX += squashT * 0.28;
      rightKneeX += squashT * 0.28;
    }

    // Smoothly raise right hand forward to aim the flashlight whenever TORCH: ON
    if (this.torchRaiseBlend > 0.001) {
      const aimYawClamped = THREE.MathUtils.clamp(torchAimYawOffset, -0.88, 0.88);
      const aimPitchClamped = THREE.MathUtils.clamp(torchAimPitch, -0.45, 0.32);
      const carryBob =
        state === 'walk' || state === 'sprint'
          ? strideS * (state === 'sprint' ? 0.065 : 0.038)
          : Math.sin(elapsedSeconds * 2.0) * 0.015;

      const aimShoulderX = -0.74 - aimPitchClamped * 0.55 + carryBob;
      const aimShoulderY = THREE.MathUtils.clamp(aimYawClamped * 0.72, -0.62, 0.62);
      const aimShoulderZ = -0.05;
      const aimElbowX = -0.83 - aimPitchClamped * 0.45 - carryBob * 0.45;

      rightShoulderX = THREE.MathUtils.lerp(rightShoulderX, aimShoulderX, this.torchRaiseBlend);
      rightShoulderY = THREE.MathUtils.lerp(rightShoulderY, aimShoulderY, this.torchRaiseBlend);
      rightShoulderZ = THREE.MathUtils.lerp(rightShoulderZ, aimShoulderZ, this.torchRaiseBlend);
      rightElbowX = THREE.MathUtils.lerp(rightElbowX, aimElbowX, this.torchRaiseBlend);

      torsoYaw += aimYawClamped * 0.16 * this.torchRaiseBlend;
      headYaw += aimYawClamped * 0.22 * this.torchRaiseBlend;
      headPitch += -aimPitchClamped * 0.18 * this.torchRaiseBlend;
    }

    // Brief crisp right-arm forward reach when player presses Interact
    if (
      this.interactReachTimer > 0 &&
      !isFishing &&
      !isCooking &&
      state !== 'boat_seated' &&
      state !== 'seated'
    ) {
      const reach = Math.sin((1 - this.interactReachTimer / 0.34) * Math.PI);
      rightShoulderX = THREE.MathUtils.lerp(rightShoulderX, -1.18, reach);
      rightShoulderY = THREE.MathUtils.lerp(rightShoulderY, 0.22, reach);
      rightShoulderZ = THREE.MathUtils.lerp(rightShoulderZ, 0.08, reach);
      rightElbowX = THREE.MathUtils.lerp(rightElbowX, -0.34, reach);
      torsoPitch += reach * 0.14;
      torsoYaw += reach * 0.18;
    }

    // Full 4-phase fishing kinematics (standing, seated on log/bench, or boat-seated)
    if (isFishing) {
      const yawTwist = THREE.MathUtils.clamp(fishingRelativeYaw, -1.05, 1.05);
      const idleBreath = Math.sin(elapsedSeconds * 1.8) * 0.018;
      const p = THREE.MathUtils.clamp(fishingPhaseProgress, 0, 1);

      if (fishingPhase === 'casting') {
        if (p < 0.42) {
          const wind = Math.sin((p / 0.42) * Math.PI * 0.5);
          rightShoulderX = THREE.MathUtils.lerp(-0.64, -2.18, wind);
          rightElbowX = THREE.MathUtils.lerp(-0.68, -1.18, wind);
          rightShoulderY = 0.14 + yawTwist * 0.45;
          rightShoulderZ = -0.06;
          torsoPitch += -0.14 * wind;
          torsoYaw += -0.2 * wind + yawTwist * 0.3;
        } else {
          const whipT = (p - 0.42) / 0.58;
          const downPass = THREE.MathUtils.smoothstep(whipT, 0, 0.52);
          const settlePass = THREE.MathUtils.smoothstep(whipT, 0.52, 1.0);
          rightShoulderX =
            -2.18 * (1 - downPass) +
            (-0.42 * (1 - settlePass) + -0.64 * settlePass) * downPass;
          rightElbowX =
            -1.18 * (1 - downPass) +
            (-0.42 * (1 - settlePass) + -0.68 * settlePass) * downPass;
          rightShoulderY = 0.14 + yawTwist * 0.55;
          rightShoulderZ = -0.06;
          torsoPitch += -0.14 * (1 - downPass) + Math.sin(whipT * Math.PI) * 0.16;
          torsoYaw += -0.2 * (1 - downPass) + Math.sin(whipT * Math.PI) * 0.1 + yawTwist * 0.32;
        }
      } else if (fishingPhase === 'biting') {
        const biteOsc = Math.sin(elapsedSeconds * 24.0) * 0.11;
        rightShoulderX = -0.5 + biteOsc + idleBreath;
        rightShoulderY = 0.14 + yawTwist * 0.55;
        rightShoulderZ = -0.06;
        rightElbowX = -0.62 + biteOsc * 0.55;
        torsoPitch += 0.08 + Math.abs(biteOsc) * 0.2;
      } else if (fishingPhase === 'reeling') {
        const haulLift = Math.sin(p * Math.PI * 0.85);
        rightShoulderX = -0.64 - haulLift * 0.52 + Math.sin(elapsedSeconds * 12.0) * 0.035;
        rightShoulderY = 0.14 + yawTwist * 0.52;
        rightShoulderZ = -0.08;
        rightElbowX = -0.78 - haulLift * 0.28;
        torsoPitch += -0.08 * haulLift;
      } else {
        const waveNod = Math.sin(elapsedSeconds * 2.4) * 0.026;
        const nibbleDip = fishingBitePull * 0.18;
        rightShoulderX = -0.64 + idleBreath + waveNod + nibbleDip;
        rightShoulderY = 0.14 + yawTwist * 0.55;
        rightShoulderZ = -0.06;
        rightElbowX = -0.68 + waveNod * 0.5 + nibbleDip * 0.4;
      }

      if (fishingPhase === 'reeling') {
        // Left hand cranks fishing reel in circular path
        const crankAngle = p * Math.PI * 8.0;
        leftShoulderX = -0.64 + Math.sin(crankAngle) * 0.16;
        leftShoulderY = -0.52 + Math.cos(crankAngle) * 0.08 + yawTwist * 0.42;
        leftShoulderZ = 0.08;
        leftElbowX = -0.92 + Math.cos(crankAngle) * 0.22;
      } else if (state === 'seated') {
        // Rest left hand comfortably on knee while seated fishing
        leftShoulderX = -0.06 + idleBreath * 0.4;
        leftShoulderY = -0.64;
        leftShoulderZ = 0.05;
        leftElbowX = -0.78;
      } else {
        leftShoulderX =
          -0.52 +
          idleBreath * 0.6 +
          (fishingPhase === 'casting' ? 0.16 : fishingBitePull * 0.08);
        leftShoulderY = -0.46 + yawTwist * 0.45;
        leftShoulderZ = 0.08;
        leftElbowX = -0.78 - fishingBitePull * 0.12;
      }

      if (state === 'boat_seated' || state === 'seated') {
        torsoYaw += yawTwist * 0.42;
        headYaw = yawTwist * 0.3;
        headPitch = -0.03 + (fishingPhase === 'casting' && p < 0.42 ? -0.08 : 0);
      } else {
        torsoYaw += yawTwist * 0.28;
        headYaw += yawTwist * 0.22;
      }
    } else if (isCooking) {
      const turnOsc = Math.sin(elapsedSeconds * 2.9);
      const turnCos = Math.cos(elapsedSeconds * 2.9);
      const breath = Math.sin(elapsedSeconds * 1.5);
      const endNod =
        cookingProgress > 0.9 ? Math.sin((cookingProgress - 0.9) * Math.PI * 10) * 0.05 : 0;

      torsoPitch += 0.22 + breath * 0.016;
      torsoYaw += Math.sin(elapsedSeconds * 0.7) * 0.02;
      headPitch = 0.11 + breath * 0.018 + endNod;
      headYaw = Math.sin(elapsedSeconds * 0.8) * 0.05;

      rightShoulderX = -0.78 + turnOsc * 0.045;
      rightShoulderY = 0.26;
      rightShoulderZ = -0.06 + turnCos * 0.03;
      rightElbowX = -0.62 - turnOsc * 0.05;

      leftShoulderX = -0.88 - turnOsc * 0.045;
      leftShoulderY = -0.38;
      leftShoulderZ = 0.06 - turnCos * 0.03;
      leftElbowX = -0.52 + turnOsc * 0.05;
    }

    const blend = 14;
    this.pelvis.position.y = THREE.MathUtils.damp(this.pelvis.position.y, pelvisY, blend, deltaSeconds);
    this.pelvis.rotation.x = THREE.MathUtils.damp(this.pelvis.rotation.x, pelvisPitch, blend, deltaSeconds);
    this.pelvis.rotation.z = THREE.MathUtils.damp(this.pelvis.rotation.z, pelvisRoll, blend, deltaSeconds);

    this.torsoPivot.rotation.x = THREE.MathUtils.damp(this.torsoPivot.rotation.x, torsoPitch, blend, deltaSeconds);
    this.torsoPivot.rotation.y = THREE.MathUtils.damp(this.torsoPivot.rotation.y, torsoYaw, blend, deltaSeconds);

    this.headPivot.rotation.x = THREE.MathUtils.damp(this.headPivot.rotation.x, headPitch, blend, deltaSeconds);
    this.headPivot.rotation.y = THREE.MathUtils.damp(this.headPivot.rotation.y, headYaw, 10, deltaSeconds);

    this.leftHipPivot.rotation.x = THREE.MathUtils.damp(this.leftHipPivot.rotation.x, leftHipX, blend, deltaSeconds);
    this.rightHipPivot.rotation.x = THREE.MathUtils.damp(this.rightHipPivot.rotation.x, rightHipX, blend, deltaSeconds);
    this.leftKneePivot.rotation.x = THREE.MathUtils.damp(this.leftKneePivot.rotation.x, leftKneeX, blend, deltaSeconds);
    this.rightKneePivot.rotation.x = THREE.MathUtils.damp(this.rightKneePivot.rotation.x, rightKneeX, blend, deltaSeconds);

    if (state === 'swim' || state === 'swim_sprint') {
      this.leftShoulderPivot.rotation.x = dampAngleRad(
        this.leftShoulderPivot.rotation.x,
        leftShoulderX,
        18,
        deltaSeconds,
      );
      this.rightShoulderPivot.rotation.x = dampAngleRad(
        this.rightShoulderPivot.rotation.x,
        rightShoulderX,
        18,
        deltaSeconds,
      );
    } else {
      this.leftShoulderPivot.rotation.x = dampAngleRad(
        this.leftShoulderPivot.rotation.x,
        leftShoulderX,
        blend,
        deltaSeconds,
      );
      this.rightShoulderPivot.rotation.x = dampAngleRad(
        this.rightShoulderPivot.rotation.x,
        rightShoulderX,
        blend,
        deltaSeconds,
      );
    }
    this.leftShoulderPivot.rotation.y = THREE.MathUtils.damp(this.leftShoulderPivot.rotation.y, leftShoulderY, blend, deltaSeconds);
    this.rightShoulderPivot.rotation.y = THREE.MathUtils.damp(this.rightShoulderPivot.rotation.y, rightShoulderY, blend, deltaSeconds);
    this.leftShoulderPivot.rotation.z = THREE.MathUtils.damp(this.leftShoulderPivot.rotation.z, leftShoulderZ, blend, deltaSeconds);
    this.rightShoulderPivot.rotation.z = THREE.MathUtils.damp(this.rightShoulderPivot.rotation.z, rightShoulderZ, blend, deltaSeconds);

    this.leftElbowPivot.rotation.x = THREE.MathUtils.damp(this.leftElbowPivot.rotation.x, leftElbowX, blend, deltaSeconds);
    this.rightElbowPivot.rotation.x = THREE.MathUtils.damp(this.rightElbowPivot.rotation.x, rightElbowX, blend, deltaSeconds);
  }

  public dispose(): void {
    if (this.glbAsset) {
      this.glbAsset.dispose();
      this.glbAsset = null;
    }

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

  private updateGlbAnimation(deltaSeconds: number, state: SurvivorAnimState): void {
    const asset = this.glbAsset;
    if (!asset || !asset.mixer) {
      return;
    }

    if (state !== this.activeGlbState) {
      this.activeGlbState = state;
      const nextAction =
        this.glbActionsByState[state] ??
        this.glbActionsByState.idle ??
        asset.actions.values().next().value ??
        null;

      if (nextAction && nextAction !== this.activeGlbAction) {
        nextAction.reset();
        nextAction.enabled = true;
        nextAction.play();
        if (this.activeGlbAction) {
          this.activeGlbAction.crossFadeTo(nextAction, 0.2, false);
        }
        this.activeGlbAction = nextAction;
      }
    }

    asset.mixer.update(deltaSeconds);
  }

  private buildArm(
    shoulderPivot: THREE.Group,
    elbowPivot: THREE.Group,
    offsetX: number,
    sleeveMat: THREE.Material,
    skinMat: THREE.Material,
    strapMat: THREE.Material,
    hasWatch: boolean,
  ): void {
    shoulderPivot.position.set(offsetX, 0.415, 0);
    this.torsoPivot.add(shoulderPivot);

    const shoulderGeo = this.trackGeo(new THREE.SphereGeometry(0.06, 10, 8));
    const shoulder = this.createShadowMesh(shoulderGeo, sleeveMat);
    shoulderPivot.add(shoulder);

    const upperArmGeo = this.trackGeo(new THREE.CylinderGeometry(0.056, 0.045, 0.24, 10));
    const upperArm = this.createShadowMesh(upperArmGeo, sleeveMat);
    upperArm.position.y = -0.125;
    shoulderPivot.add(upperArm);

    const cuffGeo = this.trackGeo(new THREE.TorusGeometry(0.046, 0.011, 6, 12));
    cuffGeo.rotateX(Math.PI / 2);
    const cuff = this.createShadowMesh(cuffGeo, sleeveMat);
    cuff.position.y = -0.224;
    shoulderPivot.add(cuff);

    elbowPivot.position.set(0, -0.25, 0);
    shoulderPivot.add(elbowPivot);

    const elbowGeo = this.trackGeo(new THREE.SphereGeometry(0.042, 8, 6));
    const elbow = this.createShadowMesh(elbowGeo, skinMat);
    elbowPivot.add(elbow);

    const forearmGeo = this.trackGeo(new THREE.CylinderGeometry(0.042, 0.032, 0.215, 10));
    const forearm = this.createShadowMesh(forearmGeo, skinMat);
    forearm.position.y = -0.11;
    elbowPivot.add(forearm);

    if (hasWatch) {
      const watchGeo = this.trackGeo(new THREE.CylinderGeometry(0.036, 0.035, 0.022, 10));
      const watch = this.createShadowMesh(watchGeo, strapMat);
      watch.position.y = -0.195;
      elbowPivot.add(watch);
    }

    const handGeo = this.trackGeo(new THREE.CapsuleGeometry(0.032, 0.042, 5, 10));
    const hand = this.createShadowMesh(handGeo, skinMat);
    hand.position.set(0, -0.246, 0.004);
    hand.scale.set(0.92, 1.0, 0.65);
    elbowPivot.add(hand);

    const thumbSide = offsetX > 0 ? -1 : 1;
    const thumbGeo = this.trackGeo(new THREE.CapsuleGeometry(0.012, 0.024, 4, 8));
    const thumb = this.createShadowMesh(thumbGeo, skinMat);
    thumb.position.set(thumbSide * 0.024, -0.236, 0.022);
    thumb.rotation.set(0.35, 0, thumbSide * -0.45);
    elbowPivot.add(thumb);
  }

  private buildLeg(
    hipPivot: THREE.Group,
    kneePivot: THREE.Group,
    offsetX: number,
    pantsMat: THREE.Material,
    pocketMat: THREE.Material,
    bootMat: THREE.Material,
    soleMat: THREE.Material,
  ): void {
    hipPivot.position.set(offsetX, -0.02, 0);
    this.pelvis.add(hipPivot);

    const hipJointGeo = this.trackGeo(new THREE.SphereGeometry(0.072, 10, 8));
    const hipJoint = this.createShadowMesh(hipJointGeo, pantsMat);
    hipPivot.add(hipJoint);

    const thighGeo = this.trackGeo(new THREE.CylinderGeometry(0.072, 0.056, 0.37, 12));
    const thigh = this.createShadowMesh(thighGeo, pantsMat);
    thigh.position.y = -0.185;
    hipPivot.add(thigh);

    // Side cargo trouser pocket
    const cargoGeo = this.trackGeo(new THREE.CapsuleGeometry(0.034, 0.068, 4, 8));
    const cargo = this.createShadowMesh(cargoGeo, pocketMat);
    cargo.position.set(offsetX > 0 ? 0.058 : -0.058, -0.18, 0.005);
    cargo.scale.set(0.55, 1.0, 1.15);
    hipPivot.add(cargo);

    kneePivot.position.set(0, -0.37, 0);
    hipPivot.add(kneePivot);

    const kneeGeo = this.trackGeo(new THREE.SphereGeometry(0.055, 10, 8));
    const knee = this.createShadowMesh(kneeGeo, pantsMat);
    kneePivot.add(knee);

    const shinGeo = this.trackGeo(new THREE.CylinderGeometry(0.055, 0.043, 0.35, 12));
    const shin = this.createShadowMesh(shinGeo, pantsMat);
    shin.position.y = -0.175;
    kneePivot.add(shin);

    const bootAnkleGeo = this.trackGeo(new THREE.CylinderGeometry(0.051, 0.049, 0.1, 10));
    const bootAnkle = this.createShadowMesh(bootAnkleGeo, bootMat);
    bootAnkle.position.y = -0.37;
    kneePivot.add(bootAnkle);

    const bootFootGeo = this.trackGeo(new THREE.CapsuleGeometry(0.044, 0.102, 6, 10));
    bootFootGeo.rotateX(Math.PI / 2);
    const bootFoot = this.createShadowMesh(bootFootGeo, bootMat);
    bootFoot.position.set(0, -0.432, 0.042);
    bootFoot.scale.set(1.1, 0.85, 1.0);
    kneePivot.add(bootFoot);

    const bootSoleGeo = this.trackGeo(new THREE.CapsuleGeometry(0.046, 0.108, 5, 10));
    bootSoleGeo.rotateX(Math.PI / 2);
    const bootSole = this.createShadowMesh(bootSoleGeo, soleMat);
    bootSole.position.set(0, -0.462, 0.042);
    bootSole.scale.set(1.14, 0.52, 1.0);
    kneePivot.add(bootSole);
  }

  private createShadowMesh(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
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
