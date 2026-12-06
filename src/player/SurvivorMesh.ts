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

export type CharacterModelMode = 'civilian' | 'explorer' | 'stylized';

export interface GlbAttachOptions {
  scale?: number;
  yOffset?: number;
  yawOffset?: number;
}

interface GlbBoneRig {
  hips: THREE.Object3D | null;
  spine: THREE.Object3D | null;
  spine1: THREE.Object3D | null;
  spine2: THREE.Object3D | null;
  neck: THREE.Object3D | null;
  head: THREE.Object3D | null;
  leftShoulder: THREE.Object3D | null;
  leftArm: THREE.Object3D | null;
  leftForeArm: THREE.Object3D | null;
  leftHand: THREE.Object3D | null;
  rightShoulder: THREE.Object3D | null;
  rightArm: THREE.Object3D | null;
  rightForeArm: THREE.Object3D | null;
  rightHand: THREE.Object3D | null;
  leftUpLeg: THREE.Object3D | null;
  leftLeg: THREE.Object3D | null;
  leftFoot: THREE.Object3D | null;
  rightUpLeg: THREE.Object3D | null;
  rightLeg: THREE.Object3D | null;
  rightFoot: THREE.Object3D | null;
}

interface PreparedGlbRig {
  asset: LoadedGlbAsset;
  mixer: THREE.AnimationMixer;
  bones: GlbBoneRig;
  allBonesByCleanName: Map<string, THREE.Object3D>;
  restLocalQuats: Map<THREE.Object3D, THREE.Quaternion>;
  restLocalPositions: Map<THREE.Object3D, THREE.Vector3>;
  restWorldQuats: Map<THREE.Object3D, THREE.Quaternion>;
  parentRestWorldQuats: Map<THREE.Object3D, THREE.Quaternion>;
  handMountAlignQuat: THREE.Quaternion;
  handPalmOffsetLocal: THREE.Vector3;
  idleAction: THREE.AnimationAction | null;
  walkAction: THREE.AnimationAction | null;
  runAction: THREE.AnimationAction | null;
  idleGroundY: number;
  walkGroundY: number;
  runGroundY: number;
  extraTextures: THREE.Texture[];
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
const GLB_DESIRED_MOUNT_TPOSE_QUAT = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().makeBasis(
    new THREE.Vector3(0, -1, 0),
    new THREE.Vector3(0, 0, 1),
    new THREE.Vector3(-1, 0, 0),
  ),
);

function discoverGlbBones(root: THREE.Object3D): GlbBoneRig {
  const rig: GlbBoneRig = {
    hips: null,
    spine: null,
    spine1: null,
    spine2: null,
    neck: null,
    head: null,
    leftShoulder: null,
    leftArm: null,
    leftForeArm: null,
    leftHand: null,
    rightShoulder: null,
    rightArm: null,
    rightForeArm: null,
    rightHand: null,
    leftUpLeg: null,
    leftLeg: null,
    leftFoot: null,
    rightUpLeg: null,
    rightLeg: null,
    rightFoot: null,
  };

  const exactMap: Record<string, keyof GlbBoneRig> = {
    hips: 'hips',
    spine: 'spine',
    spine1: 'spine1',
    spine2: 'spine2',
    neck: 'neck',
    head: 'head',
    leftshoulder: 'leftShoulder',
    leftarm: 'leftArm',
    leftforearm: 'leftForeArm',
    lefthand: 'leftHand',
    rightshoulder: 'rightShoulder',
    rightarm: 'rightArm',
    rightforearm: 'rightForeArm',
    righthand: 'rightHand',
    leftupleg: 'leftUpLeg',
    leftleg: 'leftLeg',
    leftfoot: 'leftFoot',
    rightupleg: 'rightUpLeg',
    rightleg: 'rightLeg',
    rightfoot: 'rightFoot',
  };

  root.traverse((obj) => {
    if (!obj.name) {
      return;
    }
    const clean = obj.name.toLowerCase().replace(/^mixamorig[:_]?/, '');
    const exactKey = exactMap[clean];
    if (exactKey && !rig[exactKey]) {
      rig[exactKey] = obj;
    }
  });

  const ignoreSubBoneRe = /thumb|index|middle|ring|pinky|toe|end/i;
  root.traverse((obj) => {
    if (!obj.name || ignoreSubBoneRe.test(obj.name)) {
      return;
    }
    const clean = obj.name.toLowerCase().replace(/^mixamorig[:_]?/, '');
    if (!rig.hips && /hip|pelvis/.test(clean)) rig.hips = obj;
    else if (!rig.spine2 && (/spine.*2/.test(clean) || /upper.*chest|chest/.test(clean))) rig.spine2 = obj;
    else if (!rig.spine1 && /spine.*1/.test(clean)) rig.spine1 = obj;
    else if (!rig.spine && /spine/.test(clean)) rig.spine = obj;
    else if (!rig.neck && /neck/.test(clean)) rig.neck = obj;
    else if (!rig.head && /head/.test(clean)) rig.head = obj;
    else if (!rig.leftShoulder && /left.*shoulder|shoulder.*l$/.test(clean)) rig.leftShoulder = obj;
    else if (!rig.leftForeArm && /left.*forearm|forearm.*l$/.test(clean)) rig.leftForeArm = obj;
    else if (!rig.leftHand && /left.*hand|hand.*l$/.test(clean)) rig.leftHand = obj;
    else if (!rig.leftArm && (/left.*(?:upper)?arm|arm.*l$/.test(clean)) && !clean.includes('forearm')) rig.leftArm = obj;
    else if (!rig.rightShoulder && /right.*shoulder|shoulder.*r$/.test(clean)) rig.rightShoulder = obj;
    else if (!rig.rightForeArm && /right.*forearm|forearm.*r$/.test(clean)) rig.rightForeArm = obj;
    else if (!rig.rightHand && /right.*hand|hand.*r$/.test(clean)) rig.rightHand = obj;
    else if (!rig.rightArm && (/right.*(?:upper)?arm|arm.*r$/.test(clean)) && !clean.includes('forearm')) rig.rightArm = obj;
    else if (!rig.leftUpLeg && /left.*(?:up.*leg|thigh)|thigh.*l$/.test(clean)) rig.leftUpLeg = obj;
    else if (!rig.leftLeg && (/left.*leg|shin.*l$/.test(clean)) && !clean.includes('upleg')) rig.leftLeg = obj;
    else if (!rig.leftFoot && /left.*foot|foot.*l$/.test(clean)) rig.leftFoot = obj;
    else if (!rig.rightUpLeg && /right.*(?:up.*leg|thigh)|thigh.*r$/.test(clean)) rig.rightUpLeg = obj;
    else if (!rig.rightLeg && (/right.*leg|shin.*r$/.test(clean)) && !clean.includes('upleg')) rig.rightLeg = obj;
    else if (!rig.rightFoot && /right.*foot|foot.*r$/.test(clean)) rig.rightFoot = obj;
  });

  return rig;
}

function findGlbAction(
  actions: Map<string, THREE.AnimationAction>,
  keywords: readonly string[],
): THREE.AnimationAction | undefined {
  for (let i = 0; i < keywords.length; i += 1) {
    const key = keywords[i];
    const direct = actions.get(key);
    if (direct && !/t[-_]?pose/i.test(direct.getClip().name)) {
      return direct;
    }
  }

  for (const [name, action] of actions.entries()) {
    const lower = name.toLowerCase();
    if (/t[-_]?pose/.test(lower)) {
      continue;
    }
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
  private readonly glbRootGroup = new THREE.Group();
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

  private characterModelMode: CharacterModelMode = 'civilian';
  private civilianRig: PreparedGlbRig | null = null;
  private explorerRig: PreparedGlbRig | null = null;

  private glbWeightIdle = 1;
  private glbWeightWalk = 0;
  private glbWeightRun = 0;

  private glbSeatedBlend = 0;
  private glbBoatSeatedBlend = 0;
  private glbSwimIdleBlend = 0;
  private glbSwimStrokeBlend = 0;
  private glbJumpBlend = 0;
  private glbFishingBlend = 0;
  private glbCookingBlend = 0;

  private readonly tmpEuler = new THREE.Euler();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpQuat2 = new THREE.Quaternion();
  private readonly tmpQuat3 = new THREE.Quaternion();
  private readonly tmpQuat4 = new THREE.Quaternion();
  private readonly tmpVec3 = new THREE.Vector3();
  private readonly tmpVec3B = new THREE.Vector3();
  private readonly tmpBox3 = new THREE.Box3();

  private bodyVisible = true;

  constructor() {
    this.root.name = 'SurvivorCharacter';
    this.proceduralGroup.name = 'SculptedProceduralSurvivor';
    this.glbRootGroup.name = 'GlbSurvivorRoot';
    this.glbRootGroup.visible = false;
    this.root.add(this.proceduralGroup, this.glbRootGroup);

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

  public attachGlbCharacters(
    civilianAsset: LoadedGlbAsset | null,
    explorerAsset: LoadedGlbAsset | null,
    options: GlbAttachOptions = {},
  ): void {
    if (this.torchMount.parent !== this.rightElbowPivot) {
      this.rightElbowPivot.add(this.torchMount);
      this.torchMount.scale.setScalar(1);
      this.torchMount.position.set(0, -0.252, 0.018);
      this.torchMount.rotation.set(Math.PI / 2, 0, 0);
    }

    this.disposePreparedRig(this.civilianRig);
    this.civilianRig = null;
    this.disposePreparedRig(this.explorerRig);
    this.explorerRig = null;

    while (this.glbRootGroup.children.length > 0) {
      this.glbRootGroup.remove(this.glbRootGroup.children[0]);
    }

    this.glbRootGroup.position.set(0, 0, 0);
    this.glbRootGroup.rotation.set(0, 0, 0);

    // Prepare Explorer (Soldier.glb) first so its native Idle/Walk/Run clips can be
    // retargeted onto Civilian (Michelle.glb) using shared Mixamo world rest poses.
    if (explorerAsset) {
      this.explorerRig = this.prepareGlbRig(
        explorerAsset,
        1.75,
        options.yawOffset ?? Math.PI,
        options.scale ?? 1.0,
        options.yOffset ?? 0.0,
        'explorer',
        null,
      );
    }

    if (civilianAsset) {
      this.civilianRig = this.prepareGlbRig(
        civilianAsset,
        1.7,
        0,
        options.scale ?? 1.0,
        options.yOffset ?? 0.0,
        'civilian',
        this.explorerRig,
      );
    }

    this.glbWeightIdle = 1;
    this.glbWeightWalk = 0;
    this.glbWeightRun = 0;
    this.glbSeatedBlend = 0;
    this.glbBoatSeatedBlend = 0;
    this.glbSwimIdleBlend = 0;
    this.glbSwimStrokeBlend = 0;
    this.glbJumpBlend = 0;
    this.glbFishingBlend = 0;
    this.glbCookingBlend = 0;

    this.applyActiveCharacterRig();
  }

  private polishCivilianMaterials(root: THREE.Object3D): void {
    root.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.castShadow = true;
        child.receiveShadow = true;
        if (child instanceof THREE.SkinnedMesh) {
          child.frustumCulled = false;
        }
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (let m = 0; m < mats.length; m += 1) {
          const mat = mats[m];
          if (
            mat instanceof THREE.MeshStandardMaterial ||
            mat instanceof THREE.MeshPhysicalMaterial
          ) {
            mat.envMapIntensity = 0.2;
            mat.metalness = Math.min(mat.metalness, 0.12);
            mat.roughness = Math.max(mat.roughness, 0.72);
            mat.needsUpdate = true;
          }
        }
      }
    });
  }

  private restyleExplorerAsCasual(
    root: THREE.Object3D,
    extraTextures: THREE.Texture[],
  ): void {
    const bootCol = new THREE.Color(0x523929);
    const denimCol = new THREE.Color(0x344d6e);
    const jacketCol = new THREE.Color(0xb88658);
    const hoodCol = new THREE.Color(0x585450);
    const tmpCol = new THREE.Color();
    const desatCache = new Map<THREE.Texture, THREE.Texture>();

    const neutralizeTexture = (orig: THREE.Texture): THREE.Texture => {
      const cached = desatCache.get(orig);
      if (cached) {
        return cached;
      }
      const img = orig.image as
        | HTMLImageElement
        | HTMLCanvasElement
        | ImageBitmap
        | undefined;
      if (typeof document === 'undefined' || !img) {
        return orig;
      }
      const rawW = 'naturalWidth' in img ? img.naturalWidth : img.width;
      const rawH = 'naturalHeight' in img ? img.naturalHeight : img.height;
      if (!rawW || !rawH) {
        return orig;
      }
      const scaleDown = Math.min(1, 512 / Math.max(rawW, rawH));
      const w = Math.max(1, Math.round(rawW * scaleDown));
      const h = Math.max(1, Math.round(rawH * scaleDown));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return orig;
      }
      ctx.drawImage(img as CanvasImageSource, 0, 0, w, h);
      const imageData = ctx.getImageData(0, 0, w, h);
      const px = imageData.data;
      for (let i = 0; i < px.length; i += 4) {
        const lum = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
        const lifted = Math.min(255, Math.round(lum * 1.15 + 32));
        px[i] = lifted;
        px[i + 1] = lifted;
        px[i + 2] = lifted;
      }
      ctx.putImageData(imageData, 0, 0);

      const grayTex = new THREE.CanvasTexture(canvas);
      grayTex.colorSpace = THREE.SRGBColorSpace;
      grayTex.flipY = orig.flipY;
      grayTex.wrapS = orig.wrapS;
      grayTex.wrapT = orig.wrapT;
      grayTex.needsUpdate = true;

      desatCache.set(orig, grayTex);
      extraTextures.push(grayTex);
      orig.dispose();
      return grayTex;
    };

    root.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) {
        return;
      }
      if (/visor/i.test(child.name)) {
        child.visible = false;
        child.castShadow = false;
        child.receiveShadow = false;
        return;
      }

      child.castShadow = true;
      child.receiveShadow = true;
      if (child instanceof THREE.SkinnedMesh) {
        child.frustumCulled = false;
      }

      const posAttr = child.geometry?.getAttribute('position');
      if (posAttr && posAttr.count > 0) {
        const colors = new Float32Array(posAttr.count * 3);
        for (let i = 0; i < posAttr.count; i += 1) {
          const z = posAttr.getZ(i);
          if (z < 19) {
            tmpCol.copy(bootCol);
          } else if (z < 25) {
            tmpCol.copy(bootCol).lerp(denimCol, THREE.MathUtils.smoothstep(z, 19, 25));
          } else if (z < 93) {
            tmpCol.copy(denimCol);
          } else if (z < 99) {
            tmpCol.copy(denimCol).lerp(jacketCol, THREE.MathUtils.smoothstep(z, 93, 99));
          } else if (z < 148) {
            tmpCol.copy(jacketCol);
          } else if (z < 154) {
            tmpCol.copy(jacketCol).lerp(hoodCol, THREE.MathUtils.smoothstep(z, 148, 154));
          } else {
            tmpCol.copy(hoodCol);
          }
          colors[i * 3] = tmpCol.r;
          colors[i * 3 + 1] = tmpCol.g;
          colors[i * 3 + 2] = tmpCol.b;
        }
        child.geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      }

      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (let m = 0; m < mats.length; m += 1) {
        const mat = mats[m];
        if (
          mat instanceof THREE.MeshStandardMaterial ||
          mat instanceof THREE.MeshPhysicalMaterial
        ) {
          if (mat.map) {
            mat.map = neutralizeTexture(mat.map);
          }
          mat.vertexColors = true;
          mat.color.setHex(0xffffff);
          mat.roughness = 0.84;
          mat.metalness = 0.06;
          mat.envMapIntensity = 0.2;
          mat.needsUpdate = true;
        }
      }
    });
  }

  private retargetClipFromSource(
    srcClip: THREE.AnimationClip,
    sourceRig: PreparedGlbRig,
    targetAllBones: Map<string, THREE.Object3D>,
    targetRestWorldQuats: Map<THREE.Object3D, THREE.Quaternion>,
    targetParentRestWorldQuats: Map<THREE.Object3D, THREE.Quaternion>,
  ): THREE.AnimationClip {
    const tracks: THREE.KeyframeTrack[] = [];
    const preQ = new THREE.Quaternion();
    const postQ = new THREE.Quaternion();
    const srcQ = new THREE.Quaternion();
    const outQ = new THREE.Quaternion();
    const prevQ = new THREE.Quaternion();

    for (let t = 0; t < srcClip.tracks.length; t += 1) {
      const track = srcClip.tracks[t];
      const dot = track.name.lastIndexOf('.');
      if (dot <= 0) {
        continue;
      }
      const prop = track.name.slice(dot + 1);
      if (prop !== 'quaternion') {
        continue;
      }

      const rawNode = track.name.slice(0, dot);
      const clean = rawNode.toLowerCase().replace(/^mixamorig[:_]?/, '');
      const srcBone = sourceRig.allBonesByCleanName.get(clean);
      const dstBone = targetAllBones.get(clean);
      if (!srcBone || !dstBone) {
        continue;
      }

      const srcW = sourceRig.restWorldQuats.get(srcBone);
      const srcPW = sourceRig.parentRestWorldQuats.get(srcBone);
      const dstW = targetRestWorldQuats.get(dstBone);
      const dstPW = targetParentRestWorldQuats.get(dstBone);
      if (!srcW || !srcPW || !dstW || !dstPW) {
        continue;
      }

      preQ.copy(dstPW).invert().multiply(srcPW);
      postQ.copy(srcW).invert().multiply(dstW);

      const srcVals = track.values;
      const dstVals = new Float32Array(srcVals.length);
      for (let i = 0; i < srcVals.length; i += 4) {
        srcQ.set(srcVals[i], srcVals[i + 1], srcVals[i + 2], srcVals[i + 3]);
        outQ.copy(preQ).multiply(srcQ).multiply(postQ).normalize();
        if (i > 0 && outQ.dot(prevQ) < 0) {
          outQ.set(-outQ.x, -outQ.y, -outQ.z, -outQ.w);
        }
        prevQ.copy(outQ);
        dstVals[i] = outQ.x;
        dstVals[i + 1] = outQ.y;
        dstVals[i + 2] = outQ.z;
        dstVals[i + 3] = outQ.w;
      }

      tracks.push(
        new THREE.QuaternionKeyframeTrack(
          `${dstBone.name}.quaternion`,
          track.times.slice(),
          dstVals,
        ),
      );
    }

    return new THREE.AnimationClip(srcClip.name, srcClip.duration, tracks);
  }

  private prepareGlbRig(
    asset: LoadedGlbAsset,
    targetHeight: number,
    yawOffset: number,
    scaleMultiplier: number,
    yOffset: number,
    styleKind: 'civilian' | 'explorer',
    sourceClipsRig: PreparedGlbRig | null,
  ): PreparedGlbRig {
    const extraTextures: THREE.Texture[] = [];
    if (styleKind === 'civilian') {
      this.polishCivilianMaterials(asset.scene);
    } else {
      this.restyleExplorerAsCasual(asset.scene, extraTextures);
    }

    // Detached normalization BEFORE parenting to glbRootGroup/this.root so player pier height
    // never shifts Box3.min.y, using precise=true so SkinnedMesh bone transforms apply cleanly.
    asset.scene.removeFromParent();
    asset.scene.position.set(0, 0, 0);
    asset.scene.scale.setScalar(1);
    asset.scene.rotation.set(0, yawOffset, 0);
    asset.scene.updateMatrixWorld(true);
    asset.scene.traverse((child) => {
      if (child instanceof THREE.SkinnedMesh && child.skeleton) {
        child.skeleton.update();
      }
    });

    this.tmpBox3.setFromObject(asset.scene, true);
    this.tmpBox3.getSize(this.tmpVec3);
    let rawHeight =
      Number.isFinite(this.tmpVec3.y) && this.tmpVec3.y > 0.05 ? this.tmpVec3.y : targetHeight;

    let hasCmAncestor = false;
    asset.scene.traverse((child) => {
      if (child !== asset.scene && child.scale.y > 0 && child.scale.y < 0.05) {
        hasCmAncestor = true;
      }
    });
    if (hasCmAncestor && rawHeight > 30) {
      rawHeight *= 0.01;
    }

    let autoScale = targetHeight / rawHeight;
    if (hasCmAncestor && autoScale < 0.05) {
      autoScale *= 100;
    }
    const finalScale = autoScale * scaleMultiplier;
    asset.scene.scale.setScalar(finalScale);
    asset.scene.updateMatrixWorld(true);
    asset.scene.traverse((child) => {
      if (child instanceof THREE.SkinnedMesh && child.skeleton) {
        child.skeleton.update();
      }
    });

    this.tmpBox3.setFromObject(asset.scene, true);
    const groundOffsetY = Number.isFinite(this.tmpBox3.min.y) ? -this.tmpBox3.min.y : 0;
    asset.scene.position.set(0, groundOffsetY + yOffset, 0);
    asset.scene.updateMatrixWorld(true);

    // Discover skeleton bones & snapshot detached canonical REST transforms (+Z forward)
    const bones = discoverGlbBones(asset.scene);
    const allBonesByCleanName = new Map<string, THREE.Object3D>();
    const restLocalQuats = new Map<THREE.Object3D, THREE.Quaternion>();
    const restLocalPositions = new Map<THREE.Object3D, THREE.Vector3>();
    const restWorldQuats = new Map<THREE.Object3D, THREE.Quaternion>();
    const parentRestWorldQuats = new Map<THREE.Object3D, THREE.Quaternion>();

    asset.scene.traverse((obj) => {
      if (!obj.name) {
        return;
      }
      const clean = obj.name.toLowerCase().replace(/^mixamorig[:_]?/, '');
      if (!allBonesByCleanName.has(clean)) {
        allBonesByCleanName.set(clean, obj);
      }
      restLocalQuats.set(obj, obj.quaternion.clone());
      restLocalPositions.set(obj, obj.position.clone());
      const worldQ = new THREE.Quaternion();
      const parentQ = new THREE.Quaternion();
      obj.getWorldQuaternion(worldQ);
      if (obj.parent) {
        obj.parent.getWorldQuaternion(parentQ);
      }
      restWorldQuats.set(obj, worldQ);
      parentRestWorldQuats.set(obj, parentQ);
    });

    const handMountAlignQuat = new THREE.Quaternion();
    const handPalmOffsetLocal = new THREE.Vector3(-0.03, 0.088, 0.014);
    if (bones.rightHand) {
      const rhW = restWorldQuats.get(bones.rightHand);
      if (rhW) {
        handMountAlignQuat.copy(rhW).invert().multiply(GLB_DESIRED_MOUNT_TPOSE_QUAT);
        handPalmOffsetLocal
          .set(-0.088, -0.03, 0.014)
          .applyQuaternion(this.tmpQuat.copy(rhW).invert());
      }
    }

    const mixer = asset.mixer ?? new THREE.AnimationMixer(asset.scene);
    mixer.stopAllAction();

    let idleAction: THREE.AnimationAction | null = null;
    let walkAction: THREE.AnimationAction | null = null;
    let runAction: THREE.AnimationAction | null = null;
    let idleGroundY = 0;
    let walkGroundY = 0;
    let runGroundY = 0;

    if (sourceClipsRig) {
      const findSourceClip = (keywords: readonly string[]): THREE.AnimationClip | null => {
        const clips = sourceClipsRig.asset.animations;
        for (let k = 0; k < keywords.length; k += 1) {
          const kw = keywords[k];
          for (let i = 0; i < clips.length; i += 1) {
            const lower = clips[i].name.toLowerCase();
            if (!/t[-_]?pose/.test(lower) && lower.includes(kw)) {
              return clips[i];
            }
          }
        }
        return null;
      };

      const bindRetargeted = (keywords: readonly string[]): THREE.AnimationAction | null => {
        const srcClip = findSourceClip(keywords);
        if (!srcClip) {
          return null;
        }
        const retargeted = this.retargetClipFromSource(
          srcClip,
          sourceClipsRig,
          allBonesByCleanName,
          restWorldQuats,
          parentRestWorldQuats,
        );
        return mixer.clipAction(retargeted);
      };

      idleAction = bindRetargeted(['idle', 'stand', 'breath']);
      walkAction = bindRetargeted(['walk']);
      runAction = bindRetargeted(['run', 'sprint']);

      const measureClipGroundY = (action: THREE.AnimationAction | null): number => {
        if (!action) {
          return 0;
        }
        const dur = Math.max(0.05, action.getClip().duration);
        action.reset();
        action.enabled = true;
        action.setEffectiveTimeScale(1);
        action.setEffectiveWeight(1);
        action.play();

        let lowestMinY = Infinity;
        for (let k = 0; k < 5; k += 1) {
          mixer.setTime((k / 5) * dur);
          asset.scene.updateMatrixWorld(true);
          asset.scene.traverse((child) => {
            if (child instanceof THREE.SkinnedMesh && child.skeleton) {
              child.skeleton.update();
            }
          });
          this.tmpBox3.setFromObject(asset.scene, true);
          if (Number.isFinite(this.tmpBox3.min.y)) {
            lowestMinY = Math.min(lowestMinY, this.tmpBox3.min.y);
          }
        }
        action.stop();
        return Number.isFinite(lowestMinY) && lowestMinY > 0.002 && lowestMinY < 0.25
          ? -lowestMinY
          : 0;
      };

      idleGroundY = measureClipGroundY(idleAction);
      walkGroundY = measureClipGroundY(walkAction);
      runGroundY = measureClipGroundY(runAction);
    } else {
      let nativeIdle = findGlbAction(asset.actions, ['idle', 'stand', 'breath']) ?? null;
      if (!nativeIdle) {
        for (const action of asset.actions.values()) {
          if (!/t[-_]?pose/i.test(action.getClip().name)) {
            nativeIdle = action;
            break;
          }
        }
      }
      idleAction = nativeIdle;
      walkAction = findGlbAction(asset.actions, ['walk']) ?? null;
      runAction = findGlbAction(asset.actions, ['run', 'sprint']) ?? null;
    }

    const initAction = (action: THREE.AnimationAction | null, initialWeight: number): void => {
      if (!action) {
        return;
      }
      action.reset();
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.enabled = initialWeight > 0;
      action.setEffectiveTimeScale(1);
      action.setEffectiveWeight(initialWeight);
      action.play();
    };
    initAction(idleAction, 1);
    initAction(walkAction, 0);
    initAction(runAction, 0);
    mixer.update(0);

    asset.scene.visible = false;
    this.glbRootGroup.add(asset.scene);
    this.glbRootGroup.updateMatrixWorld(true);

    return {
      asset,
      mixer,
      bones,
      allBonesByCleanName,
      restLocalQuats,
      restLocalPositions,
      restWorldQuats,
      parentRestWorldQuats,
      handMountAlignQuat,
      handPalmOffsetLocal,
      idleAction,
      walkAction,
      runAction,
      idleGroundY,
      walkGroundY,
      runGroundY,
      extraTextures,
    };
  }

  private getActiveGlbRig(): PreparedGlbRig | null {
    if (this.characterModelMode === 'stylized') {
      return null;
    }
    if (this.characterModelMode === 'explorer') {
      return this.explorerRig ?? this.civilianRig;
    }
    return this.civilianRig ?? this.explorerRig;
  }

  public isUsingGlbModel(): boolean {
    return this.getActiveGlbRig() !== null;
  }

  public getCharacterModelMode(): CharacterModelMode {
    return this.characterModelMode;
  }

  public setCharacterModelMode(mode: CharacterModelMode): void {
    this.characterModelMode = mode;
    this.applyActiveCharacterRig();
  }

  public setBodyVisible(visible: boolean): void {
    if (this.bodyVisible === visible) {
      return;
    }
    this.bodyVisible = visible;
    const useGlb = this.isUsingGlbModel();
    this.glbRootGroup.visible = useGlb && visible;
    this.proceduralGroup.visible = !useGlb && visible;
  }

  private applyActiveCharacterRig(): void {
    const activeRig = this.getActiveGlbRig();
    if (this.civilianRig) {
      this.civilianRig.asset.scene.visible = activeRig === this.civilianRig;
    }
    if (this.explorerRig) {
      this.explorerRig.asset.scene.visible = activeRig === this.explorerRig;
    }

    const useGlb = activeRig !== null;
    this.glbRootGroup.visible = useGlb && this.bodyVisible;
    this.proceduralGroup.visible = !useGlb && this.bodyVisible;

    if (activeRig) {
      // Keep handheld props in meter-scaled glbRootGroup (not inside 0.01 Mixamo bones)
      this.glbRootGroup.add(this.torchMount);
      this.torchMount.scale.setScalar(1);
      if (activeRig.bones.rightHand) {
        this.syncGlbHandPropMount(activeRig);
      } else {
        this.torchMount.position.set(-0.22, 1.15, 0.24);
        this.torchMount.rotation.set(0, 0, 0);
      }
    } else {
      this.rightElbowPivot.add(this.torchMount);
      this.torchMount.scale.setScalar(1);
      this.torchMount.position.set(0, -0.252, 0.018);
      this.torchMount.rotation.set(Math.PI / 2, 0, 0);
    }
  }

  private syncGlbHandPropMount(rig: PreparedGlbRig): void {
    const rightHand = rig.bones.rightHand;
    if (!rightHand || this.torchMount.parent !== this.glbRootGroup) {
      return;
    }
    this.root.updateMatrixWorld(true);
    rightHand.getWorldPosition(this.tmpVec3);
    rightHand.getWorldQuaternion(this.tmpQuat);

    // Meter-space palm grip offset along RightHand world orientation
    this.tmpVec3B.copy(rig.handPalmOffsetLocal).applyQuaternion(this.tmpQuat);
    this.tmpVec3.add(this.tmpVec3B);

    this.glbRootGroup.worldToLocal(this.tmpVec3);
    this.torchMount.position.copy(this.tmpVec3);

    this.glbRootGroup.getWorldQuaternion(this.tmpQuat2).invert();
    this.tmpQuat2.multiply(this.tmpQuat).multiply(rig.handMountAlignQuat);
    this.torchMount.quaternion.copy(this.tmpQuat2);
    this.torchMount.scale.setScalar(1);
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

    if (this.isUsingGlbModel()) {
      this.updateGlbAnimation(
        deltaSeconds,
        elapsedSeconds,
        state,
        horizontalSpeed,
        verticalVelocity,
        torchAimYawOffset,
        torchAimPitch,
        steerVisual,
        isFishing,
        fishingPhase,
        fishingPhaseProgress,
        fishingBitePull,
        fishingRelativeYaw,
        isCooking,
        cookingProgress,
      );
      return;
    }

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
    if (this.torchMount.parent !== this.rightElbowPivot) {
      this.rightElbowPivot.add(this.torchMount);
    }

    this.disposePreparedRig(this.civilianRig);
    this.civilianRig = null;
    this.disposePreparedRig(this.explorerRig);
    this.explorerRig = null;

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

  private disposePreparedRig(rig: PreparedGlbRig | null): void {
    if (!rig) {
      return;
    }
    rig.restLocalQuats.clear();
    rig.restLocalPositions.clear();
    rig.restWorldQuats.clear();
    rig.parentRestWorldQuats.clear();
    rig.allBonesByCleanName.clear();
    for (let i = 0; i < rig.extraTextures.length; i += 1) {
      rig.extraTextures[i].dispose();
    }
    rig.extraTextures.length = 0;
    rig.mixer.stopAllAction();
    rig.mixer.uncacheRoot(rig.asset.scene);
    rig.asset.dispose();
  }

  private blendBoneWorldRel(
    rig: PreparedGlbRig,
    bone: THREE.Object3D | null | undefined,
    rx: number,
    ry: number,
    rz: number,
    order: THREE.EulerOrder,
    weight: number,
  ): void {
    if (!bone || weight <= 0.001) {
      return;
    }
    const boneW = rig.restWorldQuats.get(bone);
    const parentW = rig.parentRestWorldQuats.get(bone);
    if (!boneW || !parentW) {
      return;
    }
    this.tmpEuler.set(rx, ry, rz, order);
    this.tmpQuat.setFromEuler(this.tmpEuler);
    this.tmpQuat2.copy(parentW).invert().multiply(this.tmpQuat).multiply(boneW);
    if (weight >= 0.999) {
      bone.quaternion.copy(this.tmpQuat2);
    } else {
      bone.quaternion.slerp(this.tmpQuat2, weight);
    }
  }

  private blendArmWorld(
    rig: PreparedGlbRig,
    isLeft: boolean,
    armFwd: number,
    armDrop: number,
    foreFwd: number,
    foreInward: number,
    weight: number,
  ): void {
    if (weight <= 0.001) {
      return;
    }
    const sign = isLeft ? -1 : 1;
    const shoulder = isLeft ? rig.bones.leftShoulder : rig.bones.rightShoulder;
    const arm = isLeft ? rig.bones.leftArm : rig.bones.rightArm;
    const fore = isLeft ? rig.bones.leftForeArm : rig.bones.rightForeArm;
    const hand = isLeft ? rig.bones.leftHand : rig.bones.rightHand;

    this.blendBoneWorldRel(rig, shoulder, 0, 0, 0, 'XYZ', weight);

    this.tmpEuler.set(-armFwd, 0, sign * armDrop, 'XYZ');
    this.tmpQuat3.setFromEuler(this.tmpEuler);
    if (arm) {
      const armW = rig.restWorldQuats.get(arm);
      const armPW = rig.parentRestWorldQuats.get(arm);
      if (armW && armPW) {
        this.tmpQuat2.copy(armPW).invert().multiply(this.tmpQuat3).multiply(armW);
        if (weight >= 0.999) {
          arm.quaternion.copy(this.tmpQuat2);
        } else {
          arm.quaternion.slerp(this.tmpQuat2, weight);
        }
      }
    }

    if (fore) {
      const foreW = rig.restWorldQuats.get(fore);
      const forePW = rig.parentRestWorldQuats.get(fore);
      if (foreW && forePW) {
        this.tmpEuler.set(-foreFwd, 0, sign * (armDrop + foreInward), 'XYZ');
        this.tmpQuat4.setFromEuler(this.tmpEuler);
        this.tmpQuat.copy(this.tmpQuat3).invert().multiply(this.tmpQuat4);
        this.tmpQuat2.copy(forePW).invert().multiply(this.tmpQuat).multiply(foreW);
        if (weight >= 0.999) {
          fore.quaternion.copy(this.tmpQuat2);
        } else {
          fore.quaternion.slerp(this.tmpQuat2, weight);
        }
      }
    }

    this.blendBoneWorldRel(rig, hand, 0, 0, 0, 'XYZ', weight);
  }

  private resetHipsToRestPosition(rig: PreparedGlbRig, weight: number): void {
    const hips = rig.bones.hips;
    if (!hips || weight <= 0.001) {
      return;
    }
    const restPos = rig.restLocalPositions.get(hips);
    if (!restPos) {
      return;
    }
    hips.position.lerp(restPos, Math.min(1, weight));
  }

  private updateGlbAnimation(
    deltaSeconds: number,
    elapsedSeconds: number,
    state: SurvivorAnimState,
    horizontalSpeed: number,
    verticalVelocity: number,
    torchAimYawOffset: number,
    torchAimPitch: number,
    steerVisual: number,
    isFishing: boolean,
    fishingPhase: FishingAnimPhase,
    fishingPhaseProgress: number,
    fishingBitePull: number,
    fishingRelativeYaw: number,
    isCooking: boolean,
    cookingProgress: number,
  ): void {
    const rig = this.getActiveGlbRig();
    if (!rig) {
      return;
    }
    const bones = rig.bones;

    // 1. Smooth AnimationMixer weight cross-fading (~0.2s) & speed-proportional timeScale
    let targetIdle = 1;
    let targetWalk = 0;
    let targetRun = 0;

    if (state === 'walk') {
      targetIdle = 0;
      targetWalk = 1;
      targetRun = 0;
    } else if (state === 'sprint') {
      targetIdle = 0;
      targetWalk = 0;
      targetRun = 1;
    } else if (state === 'jump') {
      if (horizontalSpeed > 2.5) {
        targetIdle = 0;
        targetWalk = 0;
        targetRun = 1;
      } else {
        targetIdle = 1;
        targetWalk = 0;
        targetRun = 0;
      }
    }

    if (!rig.walkAction && targetWalk > 0) {
      if (rig.runAction) {
        targetRun += targetWalk;
      } else {
        targetIdle += targetWalk;
      }
      targetWalk = 0;
    }
    if (!rig.runAction && targetRun > 0) {
      if (rig.walkAction) {
        targetWalk += targetRun;
      } else {
        targetIdle += targetRun;
      }
      targetRun = 0;
    }

    const maxStep = Math.max(0, deltaSeconds) / 0.2;
    const moveToward = (cur: number, tgt: number): number => {
      const diff = tgt - cur;
      if (Math.abs(diff) <= maxStep) {
        return tgt;
      }
      return cur + Math.sign(diff) * maxStep;
    };

    this.glbWeightIdle = moveToward(this.glbWeightIdle, targetIdle);
    this.glbWeightWalk = moveToward(this.glbWeightWalk, targetWalk);
    this.glbWeightRun = moveToward(this.glbWeightRun, targetRun);

    const weightSum = this.glbWeightIdle + this.glbWeightWalk + this.glbWeightRun;
    if (weightSum > 1e-4) {
      const invSum = 1 / weightSum;
      this.glbWeightIdle *= invSum;
      this.glbWeightWalk *= invSum;
      this.glbWeightRun *= invSum;
    } else {
      this.glbWeightIdle = 1;
      this.glbWeightWalk = 0;
      this.glbWeightRun = 0;
    }

    if (rig.idleAction) {
      rig.idleAction.enabled = this.glbWeightIdle > 0.001;
      rig.idleAction.setEffectiveTimeScale(1.0);
      rig.idleAction.setEffectiveWeight(this.glbWeightIdle);
    }
    if (rig.walkAction) {
      rig.walkAction.enabled = this.glbWeightWalk > 0.001;
      rig.walkAction.setEffectiveTimeScale(
        THREE.MathUtils.clamp(horizontalSpeed / 3.2, 0.55, 1.85),
      );
      rig.walkAction.setEffectiveWeight(this.glbWeightWalk);
    }
    if (rig.runAction) {
      rig.runAction.enabled = this.glbWeightRun > 0.001;
      rig.runAction.setEffectiveTimeScale(
        THREE.MathUtils.clamp(horizontalSpeed / 5.8, 0.75, 1.85),
      );
      rig.runAction.setEffectiveWeight(this.glbWeightRun);
    }

    rig.mixer.update(deltaSeconds);

    // 2. Smooth pose blend scalars for post-mixer Mixamo bone overrides
    this.glbSeatedBlend = THREE.MathUtils.damp(
      this.glbSeatedBlend,
      state === 'seated' ? 1 : 0,
      18,
      deltaSeconds,
    );
    this.glbBoatSeatedBlend = THREE.MathUtils.damp(
      this.glbBoatSeatedBlend,
      state === 'boat_seated' ? 1 : 0,
      18,
      deltaSeconds,
    );
    this.glbSwimIdleBlend = THREE.MathUtils.damp(
      this.glbSwimIdleBlend,
      state === 'swim_idle' ? 1 : 0,
      10,
      deltaSeconds,
    );
    this.glbSwimStrokeBlend = THREE.MathUtils.damp(
      this.glbSwimStrokeBlend,
      state === 'swim' || state === 'swim_sprint' ? 1 : 0,
      10,
      deltaSeconds,
    );
    this.glbJumpBlend = THREE.MathUtils.damp(
      this.glbJumpBlend,
      state === 'jump' ? 1 : 0,
      14,
      deltaSeconds,
    );
    this.glbFishingBlend = THREE.MathUtils.damp(
      this.glbFishingBlend,
      isFishing ? 1 : 0,
      14,
      deltaSeconds,
    );
    this.glbCookingBlend = THREE.MathUtils.damp(
      this.glbCookingBlend,
      isCooking ? 1 : 0,
      14,
      deltaSeconds,
    );

    const locoGroundY =
      rig.idleGroundY * this.glbWeightIdle +
      rig.walkGroundY * this.glbWeightWalk +
      rig.runGroundY * this.glbWeightRun;
    const fullBodyWeight = Math.min(
      1,
      this.glbSeatedBlend +
        this.glbBoatSeatedBlend +
        this.glbSwimIdleBlend +
        this.glbSwimStrokeBlend +
        this.glbJumpBlend,
    );
    let glbRootY = locoGroundY * (1 - fullBodyWeight);
    this.glbRootGroup.rotation.set(0, 0, 0);

    // 3. Full-body post-mixer poses (Seated, Boat/Rover Seated, Swimming, Jump, Land squash)
    if (this.glbSeatedBlend > 0.001) {
      const w = this.glbSeatedBlend;
      const breath = Math.sin(elapsedSeconds * 1.45);
      this.resetHipsToRestPosition(rig, w);
      glbRootY += -0.43 * w;
      this.blendBoneWorldRel(rig, bones.hips, -0.04, 0, 0, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.spine, 0.05 + breath * 0.012, 0, 0, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.spine1, 0.03, 0, 0, 'XYZ', w);
      this.blendBoneWorldRel(
        rig,
        bones.spine2,
        0.02,
        Math.sin(elapsedSeconds * 0.65) * 0.02,
        0,
        'XYZ',
        w,
      );
      this.blendBoneWorldRel(rig, bones.neck, -0.02, 0, 0, 'XYZ', w);
      this.blendBoneWorldRel(
        rig,
        bones.head,
        -0.02 + Math.sin(elapsedSeconds * 1.1) * 0.02,
        Math.sin(elapsedSeconds * 0.48) * 0.08,
        0,
        'XYZ',
        w,
      );

      this.blendBoneWorldRel(rig, bones.leftUpLeg, -1.52, 0, -0.05, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.rightUpLeg, -1.52, 0, 0.05, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.leftLeg, 1.52, 0, 0, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.rightLeg, 1.52, 0, 0, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.leftFoot, 0, 0, 0, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.rightFoot, 0, 0, 0, 'XYZ', w);

      this.blendArmWorld(rig, false, 0.28 + breath * 0.01, 1.36, 1.18, 0.39, w);
      this.blendArmWorld(rig, true, 0.28 + breath * 0.01, 1.36, 1.18, 0.39, w);
    }

    if (this.glbBoatSeatedBlend > 0.001) {
      const w = this.glbBoatSeatedBlend;
      const steer = THREE.MathUtils.clamp(steerVisual, -1, 1);
      this.resetHipsToRestPosition(rig, w);
      glbRootY += -0.46 * w;
      this.blendBoneWorldRel(rig, bones.hips, -0.05, 0, -steer * 0.04, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.spine, 0.06, -steer * 0.04, 0, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.spine1, 0.05, -steer * 0.05, 0, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.spine2, 0.04, -steer * 0.08, 0, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.neck, -0.02, 0, 0, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.head, -0.04, -steer * 0.12, 0, 'XYZ', w);

      this.blendBoneWorldRel(rig, bones.leftUpLeg, -1.35, 0, -0.08, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.rightUpLeg, -1.35, 0, 0.08, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.leftLeg, 1.38, 0, 0, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.rightLeg, 1.38, 0, 0, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.leftFoot, 0.12, 0, 0, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.rightFoot, 0.12, 0, 0, 'XYZ', w);

      this.blendArmWorld(rig, false, 0.86 + steer * 0.12, 1.32, 1.44 + steer * 0.12, 0.22, w);
      this.blendArmWorld(rig, true, 0.86 - steer * 0.12, 1.32, 1.44 - steer * 0.12, 0.22, w);
    }

    if (this.glbSwimIdleBlend > 0.001) {
      const w = this.glbSwimIdleBlend;
      const tread = elapsedSeconds * 3.1;
      const s = Math.sin(tread);
      const c = Math.cos(tread);

      this.resetHipsToRestPosition(rig, w);
      glbRootY += (-0.24 + Math.sin(elapsedSeconds * 2.1) * 0.03) * w;
      this.blendBoneWorldRel(rig, bones.hips, 0.34, 0, s * 0.05, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.spine, 0.06, -s * 0.04, 0, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.spine1, 0.04, 0, 0, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.spine2, 0.04, -s * 0.04, 0, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.neck, -0.18, 0, 0, 'XYZ', w);
      this.blendBoneWorldRel(
        rig,
        bones.head,
        -0.24,
        Math.sin(elapsedSeconds * 0.75) * 0.08,
        0,
        'XYZ',
        w,
      );

      this.blendBoneWorldRel(rig, bones.leftUpLeg, -0.32 + s * 0.34, 0, -0.06, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.leftLeg, 0.52 + Math.max(0, c) * 0.36, 0, 0, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.rightUpLeg, -0.32 - s * 0.34, 0, 0.06, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.rightLeg, 0.52 + Math.max(0, -c) * 0.36, 0, 0, 'XYZ', w);

      this.blendArmWorld(rig, false, 0.52 - c * 0.26, 1.05 - s * 0.16, 1.15 - c * 0.26, 0.18, w);
      this.blendArmWorld(rig, true, 0.52 + c * 0.26, 1.05 + s * 0.16, 1.15 + c * 0.26, 0.18, w);
    }

    if (this.glbSwimStrokeBlend > 0.001) {
      const w = this.glbSwimStrokeBlend;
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

      this.resetHipsToRestPosition(rig, w);
      glbRootY += (-0.05 + Math.abs(rollWave) * 0.025) * w;
      this.blendBoneWorldRel(
        rig,
        bones.hips,
        isFast ? 1.24 : 1.12,
        0,
        rollWave * (isFast ? 0.2 : 0.14),
        'XYZ',
        w,
      );
      this.blendBoneWorldRel(rig, bones.spine, -0.04, -rollWave * 0.08, 0, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.spine1, -0.06, -rollWave * 0.08, 0, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.spine2, -0.14, -rollWave * 0.12, 0, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.neck, -0.32, 0, 0, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.head, -0.58, 0, 0, 'XYZ', w);

      const legAmp = isFast ? 0.36 : 0.26;
      this.blendBoneWorldRel(rig, bones.leftUpLeg, -0.14 + kick * legAmp, 0, -0.04, 'XYZ', w);
      this.blendBoneWorldRel(
        rig,
        bones.leftLeg,
        0.22 + Math.max(0, kickAlt) * (isFast ? 0.32 : 0.22),
        0,
        0,
        'XYZ',
        w,
      );
      this.blendBoneWorldRel(rig, bones.leftFoot, 0.45, 0, 0, 'XYZ', w);

      this.blendBoneWorldRel(rig, bones.rightUpLeg, -0.14 - kick * legAmp, 0, 0.04, 'XYZ', w);
      this.blendBoneWorldRel(
        rig,
        bones.rightLeg,
        0.22 + Math.max(0, -kickAlt) * (isFast ? 0.32 : 0.22),
        0,
        0,
        'XYZ',
        w,
      );
      this.blendBoneWorldRel(rig, bones.rightFoot, 0.45, 0, 0, 'XYZ', w);

      const rBend = 0.35 + Math.abs(Math.sin(phaseR)) * (isFast ? 0.72 : 0.62);
      const lBend = 0.35 + Math.abs(Math.sin(phaseL)) * (isFast ? 0.72 : 0.62);
      this.blendArmWorld(
        rig,
        false,
        -phaseR,
        1.15 - Math.max(0, Math.sin(phaseR)) * 0.25,
        -phaseR + rBend,
        0.12,
        w,
      );
      this.blendArmWorld(
        rig,
        true,
        -phaseL,
        1.15 - Math.max(0, Math.sin(phaseL)) * 0.25,
        -phaseL + lBend,
        0.12,
        w,
      );
    }

    if (this.glbJumpBlend > 0.001) {
      const w = this.glbJumpBlend;
      const rising = verticalVelocity > 0.8;
      this.blendBoneWorldRel(rig, bones.hips, 0.05, 0, 0, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.spine, 0.06, 0, 0, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.spine2, 0.06, 0, 0, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.leftUpLeg, rising ? -0.56 : -0.36, 0, -0.05, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.leftLeg, rising ? 0.76 : 0.56, 0, 0, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.rightUpLeg, rising ? 0.28 : -0.18, 0, 0.05, 'XYZ', w);
      this.blendBoneWorldRel(rig, bones.rightLeg, rising ? 0.36 : 0.44, 0, 0, 'XYZ', w);
      this.blendArmWorld(
        rig,
        true,
        rising ? 0.78 : 0.45,
        1.15,
        rising ? 1.4 : 1.07,
        0.15,
        w,
      );
      this.blendArmWorld(
        rig,
        false,
        rising ? -0.35 : 0.36,
        1.15,
        rising ? 0.2 : 0.91,
        0.15,
        w,
      );
    }

    if (
      this.landSquashTimer > 0 &&
      this.glbSeatedBlend < 0.1 &&
      this.glbBoatSeatedBlend < 0.1 &&
      this.glbSwimIdleBlend < 0.1 &&
      this.glbSwimStrokeBlend < 0.1
    ) {
      const squashT = Math.sin((this.landSquashTimer / 0.16) * Math.PI);
      glbRootY -= squashT * 0.08;
    }

    this.glbRootGroup.position.set(0, glbRootY, 0);

    // 4. Upper-body prop & action overrides (Torch Aim, Interact, Fishing, Cooking)
    if (this.torchRaiseBlend > 0.001) {
      const w = this.torchRaiseBlend;
      const aimYaw = THREE.MathUtils.clamp(torchAimYawOffset, -0.88, 0.88);
      const aimPitch = THREE.MathUtils.clamp(torchAimPitch, -0.45, 0.32);
      const carryBob =
        state === 'walk' || state === 'sprint'
          ? Math.sin(elapsedSeconds * (state === 'sprint' ? 13 : 8.5)) *
            (state === 'sprint' ? 0.045 : 0.025)
          : Math.sin(elapsedSeconds * 2.0) * 0.015;

      this.blendArmWorld(
        rig,
        false,
        0.82 + aimPitch * 0.55 - carryBob,
        1.38 + aimYaw * 0.28,
        1.57 + aimPitch - carryBob * 0.55,
        0.12 + aimYaw * 0.32,
        w,
      );

      if (state === 'idle') {
        this.blendBoneWorldRel(rig, bones.spine2, 0.04, aimYaw * 0.18, 0, 'XYZ', w * 0.6);
        this.blendBoneWorldRel(
          rig,
          bones.head,
          -aimPitch * 0.16,
          aimYaw * 0.24,
          0,
          'XYZ',
          w * 0.6,
        );
      }
    }

    if (
      this.interactReachTimer > 0 &&
      !isFishing &&
      !isCooking &&
      state !== 'seated' &&
      state !== 'boat_seated'
    ) {
      const reach = Math.sin((1 - this.interactReachTimer / 0.34) * Math.PI);
      this.blendArmWorld(rig, false, 1.18, 1.32, 1.52, 0.12, reach);
    }

    if (this.glbFishingBlend > 0.001) {
      const w = this.glbFishingBlend;
      const yawTwist = THREE.MathUtils.clamp(fishingRelativeYaw, -1.05, 1.05);
      const p = THREE.MathUtils.clamp(fishingPhaseProgress, 0, 1);
      const idleBreath = Math.sin(elapsedSeconds * 1.8) * 0.018;

      let rArmX = 0.74;
      let rForeX = 0.68;

      if (fishingPhase === 'casting') {
        if (p < 0.42) {
          const wind = Math.sin((p / 0.42) * Math.PI * 0.5);
          rArmX = THREE.MathUtils.lerp(0.74, 2.08, wind);
          rForeX = THREE.MathUtils.lerp(0.68, 1.12, wind);
        } else {
          const whipT = (p - 0.42) / 0.58;
          const downPass = THREE.MathUtils.smoothstep(whipT, 0, 0.52);
          const settlePass = THREE.MathUtils.smoothstep(whipT, 0.52, 1.0);
          rArmX =
            2.08 * (1 - downPass) + (0.48 * (1 - settlePass) + 0.74 * settlePass) * downPass;
          rForeX =
            1.12 * (1 - downPass) + (0.44 * (1 - settlePass) + 0.68 * settlePass) * downPass;
        }
      } else if (fishingPhase === 'biting') {
        const biteOsc = Math.sin(elapsedSeconds * 24.0) * 0.1;
        rArmX = 0.56 + biteOsc + idleBreath;
        rForeX = 0.62 + biteOsc * 0.55;
      } else if (fishingPhase === 'reeling') {
        const haulLift = Math.sin(p * Math.PI * 0.85);
        rArmX = 0.74 + haulLift * 0.48 + Math.sin(elapsedSeconds * 12.0) * 0.035;
        rForeX = 0.76 + haulLift * 0.26;
      } else {
        const waveNod = Math.sin(elapsedSeconds * 2.4) * 0.026;
        const nibbleDip = fishingBitePull * 0.16;
        rArmX = 0.74 + idleBreath + waveNod - nibbleDip;
        rForeX = 0.68 + waveNod * 0.5 - nibbleDip * 0.4;
      }

      this.blendArmWorld(
        rig,
        false,
        rArmX,
        1.34 + yawTwist * 0.25,
        rArmX + rForeX,
        0.14 + yawTwist * 0.28,
        w,
      );

      if (fishingPhase === 'reeling') {
        const crankAngle = p * Math.PI * 8.0;
        const lArmFwd = 0.64 - Math.sin(crankAngle) * 0.16;
        const lForeBend = 0.88 - Math.cos(crankAngle) * 0.22;
        this.blendArmWorld(
          rig,
          true,
          lArmFwd,
          1.34 - yawTwist * 0.25,
          lArmFwd + lForeBend,
          0.38,
          w,
        );
      } else if (state !== 'seated') {
        const lArmFwd = 0.52 - idleBreath * 0.6;
        const lForeBend = 0.76 + fishingBitePull * 0.12;
        this.blendArmWorld(
          rig,
          true,
          lArmFwd,
          1.32 - yawTwist * 0.25,
          lArmFwd + lForeBend,
          0.34,
          w,
        );
      }

      if (state === 'boat_seated' || state === 'seated') {
        this.blendBoneWorldRel(rig, bones.spine2, 0.04, yawTwist * 0.38, 0, 'XYZ', w);
        this.blendBoneWorldRel(rig, bones.head, -0.03, yawTwist * 0.28, 0, 'XYZ', w);
      } else {
        this.blendBoneWorldRel(rig, bones.spine2, 0.04, yawTwist * 0.26, 0, 'XYZ', w * 0.75);
        this.blendBoneWorldRel(rig, bones.head, -0.02, yawTwist * 0.22, 0, 'XYZ', w * 0.75);
      }
    }

    if (this.glbCookingBlend > 0.001) {
      const w = this.glbCookingBlend;
      const turnOsc = Math.sin(elapsedSeconds * 2.9);
      const turnCos = Math.cos(elapsedSeconds * 2.9);
      const breath = Math.sin(elapsedSeconds * 1.5);
      const endNod =
        cookingProgress > 0.9 ? Math.sin((cookingProgress - 0.9) * Math.PI * 10) * 0.05 : 0;

      this.blendBoneWorldRel(rig, bones.spine, 0.12 + breath * 0.015, 0, 0, 'XYZ', w);
      this.blendBoneWorldRel(
        rig,
        bones.spine2,
        0.1,
        Math.sin(elapsedSeconds * 0.7) * 0.02,
        0,
        'XYZ',
        w,
      );
      this.blendBoneWorldRel(
        rig,
        bones.head,
        0.1 + breath * 0.018 + endNod,
        Math.sin(elapsedSeconds * 0.8) * 0.05,
        0,
        'XYZ',
        w,
      );

      this.blendArmWorld(
        rig,
        false,
        0.84 + turnOsc * 0.045,
        1.34 + turnCos * 0.03,
        1.48 - turnOsc * 0.01,
        0.24,
        w,
      );
      this.blendArmWorld(
        rig,
        true,
        0.76 - turnOsc * 0.045,
        1.34 - turnCos * 0.03,
        1.32 + turnOsc * 0.01,
        0.34,
        w,
      );
    }

    this.syncGlbHandPropMount(rig);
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
