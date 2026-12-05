import * as THREE from 'three';

export type SurvivorAnimState = 'idle' | 'walk' | 'sprint' | 'jump';

export class SurvivorMesh {
  public readonly root = new THREE.Group();
  public readonly torchMount = new THREE.Group();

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

  constructor() {
    this.root.name = 'SurvivorCharacter';

    const skinMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd9a882,
        roughness: 0.78,
      }),
    );

    const hairMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x261d19,
        roughness: 0.88,
      }),
    );

    const shirtMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd9ccb4,
        roughness: 0.86,
      }),
    );

    const vestMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x4b5f48,
        roughness: 0.88,
      }),
    );

    const pantsMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x454e56,
        roughness: 0.9,
      }),
    );

    const bootMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b2a20,
        roughness: 0.92,
      }),
    );

    const packMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x7a5738,
        roughness: 0.9,
      }),
    );

    const bedrollMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x5c735a,
        roughness: 0.88,
      }),
    );

    const canteenMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x8d9599,
        roughness: 0.5,
        metalness: 0.35,
      }),
    );

    const eyeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1d1715,
        roughness: 0.6,
      }),
    );

    // Pelvis (center of mass at y = 0.88)
    this.pelvis.position.set(0, 0.88, 0);
    this.root.add(this.pelvis);

    const pelvisGeo = this.trackGeo(new THREE.BoxGeometry(0.29, 0.14, 0.2));
    const pelvisMesh = this.createShadowMesh(pelvisGeo, pantsMat);
    this.pelvis.add(pelvisMesh);

    // Torso pivot
    this.torsoPivot.position.set(0, 0.04, 0);
    this.pelvis.add(this.torsoPivot);

    const waistGeo = this.trackGeo(new THREE.BoxGeometry(0.28, 0.18, 0.19));
    const waist = this.createShadowMesh(waistGeo, shirtMat);
    waist.position.y = 0.1;
    this.torsoPivot.add(waist);

    const chestGeo = this.trackGeo(new THREE.BoxGeometry(0.34, 0.32, 0.22));
    const chest = this.createShadowMesh(chestGeo, vestMat);
    chest.position.y = 0.34;
    this.torsoPivot.add(chest);

    const strapGeo = this.trackGeo(new THREE.BoxGeometry(0.055, 0.34, 0.24));
    for (const side of [-1, 1] as const) {
      const strap = this.createShadowMesh(strapGeo, packMat);
      strap.position.set(side * 0.1, 0.34, 0);
      this.torsoPivot.add(strap);
    }

    // Chest/shoulder strap flashlight mount
    this.torchMount.name = 'SurvivorTorchMount';
    this.torchMount.position.set(-0.145, 0.39, 0.135);
    this.torsoPivot.add(this.torchMount);

    // Rugged Survival Backpack on -Z
    const packGeo = this.trackGeo(new THREE.BoxGeometry(0.28, 0.38, 0.18));
    const pack = this.createShadowMesh(packGeo, packMat);
    pack.position.set(0, 0.31, -0.19);
    this.torsoPivot.add(pack);

    const flapGeo = this.trackGeo(new THREE.BoxGeometry(0.3, 0.09, 0.2));
    const flap = this.createShadowMesh(flapGeo, packMat);
    flap.position.set(0, 0.48, -0.19);
    this.torsoPivot.add(flap);

    const bedrollGeo = this.trackGeo(new THREE.CylinderGeometry(0.065, 0.065, 0.32, 8));
    bedrollGeo.rotateZ(Math.PI / 2);
    const bedroll = this.createShadowMesh(bedrollGeo, bedrollMat);
    bedroll.position.set(0, 0.56, -0.19);
    this.torsoPivot.add(bedroll);

    const canteenGeo = this.trackGeo(new THREE.CylinderGeometry(0.04, 0.04, 0.14, 8));
    const canteen = this.createShadowMesh(canteenGeo, canteenMat);
    canteen.position.set(-0.17, 0.24, -0.18);
    this.torsoPivot.add(canteen);

    // Head pivot (local +Z face)
    this.headPivot.position.set(0, 0.54, 0);
    this.torsoPivot.add(this.headPivot);

    const neckGeo = this.trackGeo(new THREE.CylinderGeometry(0.055, 0.065, 0.1, 8));
    const neck = this.createShadowMesh(neckGeo, skinMat);
    neck.position.y = 0.03;
    this.headPivot.add(neck);

    const headGeo = this.trackGeo(new THREE.BoxGeometry(0.22, 0.24, 0.22));
    const head = this.createShadowMesh(headGeo, skinMat);
    head.position.y = 0.18;
    this.headPivot.add(head);

    const hairTopGeo = this.trackGeo(new THREE.BoxGeometry(0.238, 0.09, 0.238));
    const hairTop = this.createShadowMesh(hairTopGeo, hairMat);
    hairTop.position.set(0, 0.275, -0.01);
    this.headPivot.add(hairTop);

    const hairBackGeo = this.trackGeo(new THREE.BoxGeometry(0.234, 0.16, 0.09));
    const hairBack = this.createShadowMesh(hairBackGeo, hairMat);
    hairBack.position.set(0, 0.19, -0.085);
    this.headPivot.add(hairBack);

    const eyeGeo = this.trackGeo(new THREE.BoxGeometry(0.03, 0.025, 0.02));
    for (const side of [-1, 1] as const) {
      const eye = this.createShadowMesh(eyeGeo, eyeMat);
      eye.position.set(side * 0.05, 0.195, 0.11);
      this.headPivot.add(eye);
    }

    // Arms
    this.buildArm(
      this.leftShoulderPivot,
      this.leftElbowPivot,
      0.225,
      shirtMat,
      skinMat,
    );
    this.buildArm(
      this.rightShoulderPivot,
      this.rightElbowPivot,
      -0.225,
      shirtMat,
      skinMat,
    );

    // Legs
    this.buildLeg(
      this.leftHipPivot,
      this.leftKneePivot,
      0.105,
      pantsMat,
      bootMat,
    );
    this.buildLeg(
      this.rightHipPivot,
      this.rightKneePivot,
      -0.105,
      pantsMat,
      bootMat,
    );
  }

  public updateAnimation(
    deltaSeconds: number,
    elapsedSeconds: number,
    state: SurvivorAnimState,
    horizontalSpeed: number,
    verticalVelocity: number,
    justLanded: boolean,
  ): void {
    if (justLanded) {
      this.landSquashTimer = 0.16;
    } else if (this.landSquashTimer > 0) {
      this.landSquashTimer = Math.max(0, this.landSquashTimer - deltaSeconds);
    }

    let pelvisY = 0.88;
    let pelvisPitch = 0;
    let torsoPitch = 0;
    let torsoYaw = 0;
    let headPitch = 0;
    let headYaw = 0;

    let leftHipX = 0;
    let rightHipX = 0;
    let leftKneeX = 0;
    let rightKneeX = 0;

    let leftShoulderX = 0;
    let rightShoulderX = 0;
    let leftShoulderZ = 0.08;
    let rightShoulderZ = -0.08;
    let leftElbowX = -0.14;
    let rightElbowX = -0.14;

    if (state === 'idle') {
      const breath = Math.sin(elapsedSeconds * 2.1);
      pelvisY = 0.88 + breath * 0.008;
      torsoPitch = 0.02 + breath * 0.015;
      headYaw = Math.sin(elapsedSeconds * 0.65) * 0.08;
      headPitch = Math.sin(elapsedSeconds * 1.05) * 0.025;
      leftShoulderX = 0.03 + breath * 0.02;
      rightShoulderX = 0.03 + breath * 0.02;
      leftShoulderZ = 0.09;
      rightShoulderZ = -0.09;
      leftElbowX = -0.18;
      rightElbowX = -0.18;
    } else if (state === 'walk' || state === 'sprint') {
      const isSprint = state === 'sprint';
      const cycleRate = isSprint
        ? Math.max(9.0, horizontalSpeed * 1.55)
        : Math.max(6.0, horizontalSpeed * 1.85);
      this.stridePhase += deltaSeconds * cycleRate;

      const s = Math.sin(this.stridePhase);
      const c = Math.cos(this.stridePhase);
      const doubleBob = Math.abs(Math.sin(this.stridePhase));

      const legAmp = isSprint ? 0.78 : 0.50;
      const armAmp = isSprint ? 0.86 : 0.44;

      pelvisY = (isSprint ? 0.85 : 0.87) + doubleBob * (isSprint ? 0.065 : 0.035);
      pelvisPitch = isSprint ? 0.06 : 0.02;
      torsoPitch = isSprint ? 0.26 : 0.08;
      torsoYaw = -s * (isSprint ? 0.14 : 0.07);
      headPitch = isSprint ? -0.16 : -0.04;

      // Negative rotation.x swings limb forward (+Z)
      leftHipX = -s * legAmp;
      rightHipX = s * legAmp;

      // Positive rotation.x bends knee backward
      leftKneeX = Math.max(0.08, -c * (isSprint ? 0.92 : 0.55) + 0.16);
      rightKneeX = Math.max(0.08, c * (isSprint ? 0.92 : 0.55) + 0.16);

      // Counter-swing arms
      leftShoulderX = s * armAmp;
      rightShoulderX = -s * armAmp;
      leftShoulderZ = isSprint ? 0.14 : 0.09;
      rightShoulderZ = isSprint ? -0.14 : -0.09;

      // Negative rotation.x bends elbow forward
      leftElbowX = isSprint
        ? -0.95 + Math.max(0, -s) * 0.25
        : -0.34 - Math.max(0, -s) * 0.22;
      rightElbowX = isSprint
        ? -0.95 + Math.max(0, s) * 0.25
        : -0.34 - Math.max(0, s) * 0.22;
    } else {
      // Airborne / Jump pose
      const rising = verticalVelocity > 0.8;
      pelvisY = 0.89;
      torsoPitch = rising ? 0.12 : 0.18;
      headPitch = rising ? -0.08 : 0.06;

      leftHipX = rising ? -0.48 : -0.34;
      rightHipX = rising ? 0.34 : -0.18;
      leftKneeX = rising ? 0.65 : 0.55;
      rightKneeX = rising ? 0.28 : 0.42;

      leftShoulderX = rising ? -0.75 : -0.45;
      rightShoulderX = rising ? 0.42 : -0.38;
      leftShoulderZ = 0.26;
      rightShoulderZ = -0.26;
      leftElbowX = -0.58;
      rightElbowX = -0.52;
    }

    // Subtle touchdown crouch cushion
    if (this.landSquashTimer > 0) {
      const squashT = Math.sin((this.landSquashTimer / 0.16) * Math.PI);
      pelvisY -= squashT * 0.09;
      torsoPitch += squashT * 0.12;
      leftKneeX += squashT * 0.25;
      rightKneeX += squashT * 0.25;
    }

    const blend = 14;
    this.pelvis.position.y = THREE.MathUtils.damp(this.pelvis.position.y, pelvisY, blend, deltaSeconds);
    this.pelvis.rotation.x = THREE.MathUtils.damp(this.pelvis.rotation.x, pelvisPitch, blend, deltaSeconds);

    this.torsoPivot.rotation.x = THREE.MathUtils.damp(this.torsoPivot.rotation.x, torsoPitch, blend, deltaSeconds);
    this.torsoPivot.rotation.y = THREE.MathUtils.damp(this.torsoPivot.rotation.y, torsoYaw, blend, deltaSeconds);

    this.headPivot.rotation.x = THREE.MathUtils.damp(this.headPivot.rotation.x, headPitch, blend, deltaSeconds);
    this.headPivot.rotation.y = THREE.MathUtils.damp(this.headPivot.rotation.y, headYaw, 10, deltaSeconds);

    this.leftHipPivot.rotation.x = THREE.MathUtils.damp(this.leftHipPivot.rotation.x, leftHipX, blend, deltaSeconds);
    this.rightHipPivot.rotation.x = THREE.MathUtils.damp(this.rightHipPivot.rotation.x, rightHipX, blend, deltaSeconds);
    this.leftKneePivot.rotation.x = THREE.MathUtils.damp(this.leftKneePivot.rotation.x, leftKneeX, blend, deltaSeconds);
    this.rightKneePivot.rotation.x = THREE.MathUtils.damp(this.rightKneePivot.rotation.x, rightKneeX, blend, deltaSeconds);

    this.leftShoulderPivot.rotation.x = THREE.MathUtils.damp(this.leftShoulderPivot.rotation.x, leftShoulderX, blend, deltaSeconds);
    this.rightShoulderPivot.rotation.x = THREE.MathUtils.damp(this.rightShoulderPivot.rotation.x, rightShoulderX, blend, deltaSeconds);
    this.leftShoulderPivot.rotation.z = THREE.MathUtils.damp(this.leftShoulderPivot.rotation.z, leftShoulderZ, blend, deltaSeconds);
    this.rightShoulderPivot.rotation.z = THREE.MathUtils.damp(this.rightShoulderPivot.rotation.z, rightShoulderZ, blend, deltaSeconds);

    this.leftElbowPivot.rotation.x = THREE.MathUtils.damp(this.leftElbowPivot.rotation.x, leftElbowX, blend, deltaSeconds);
    this.rightElbowPivot.rotation.x = THREE.MathUtils.damp(this.rightElbowPivot.rotation.x, rightElbowX, blend, deltaSeconds);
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

  private buildArm(
    shoulderPivot: THREE.Group,
    elbowPivot: THREE.Group,
    offsetX: number,
    sleeveMat: THREE.Material,
    skinMat: THREE.Material,
  ): void {
    shoulderPivot.position.set(offsetX, 0.46, 0);
    this.torsoPivot.add(shoulderPivot);

    const upperArmGeo = this.trackGeo(new THREE.BoxGeometry(0.1, 0.27, 0.1));
    const upperArm = this.createShadowMesh(upperArmGeo, sleeveMat);
    upperArm.position.y = -0.135;
    shoulderPivot.add(upperArm);

    elbowPivot.position.set(0, -0.27, 0);
    shoulderPivot.add(elbowPivot);

    const forearmGeo = this.trackGeo(new THREE.BoxGeometry(0.088, 0.24, 0.088));
    const forearm = this.createShadowMesh(forearmGeo, skinMat);
    forearm.position.y = -0.12;
    elbowPivot.add(forearm);

    const handGeo = this.trackGeo(new THREE.BoxGeometry(0.08, 0.085, 0.085));
    const hand = this.createShadowMesh(handGeo, skinMat);
    hand.position.y = -0.26;
    elbowPivot.add(hand);
  }

  private buildLeg(
    hipPivot: THREE.Group,
    kneePivot: THREE.Group,
    offsetX: number,
    pantsMat: THREE.Material,
    bootMat: THREE.Material,
  ): void {
    hipPivot.position.set(offsetX, -0.02, 0);
    this.pelvis.add(hipPivot);

    const thighGeo = this.trackGeo(new THREE.BoxGeometry(0.13, 0.4, 0.14));
    const thigh = this.createShadowMesh(thighGeo, pantsMat);
    thigh.position.y = -0.2;
    hipPivot.add(thigh);

    kneePivot.position.set(0, -0.4, 0);
    hipPivot.add(kneePivot);

    const shinGeo = this.trackGeo(new THREE.BoxGeometry(0.115, 0.36, 0.12));
    const shin = this.createShadowMesh(shinGeo, pantsMat);
    shin.position.y = -0.18;
    kneePivot.add(shin);

    const bootGeo = this.trackGeo(new THREE.BoxGeometry(0.125, 0.12, 0.2));
    const boot = this.createShadowMesh(bootGeo, bootMat);
    boot.position.set(0, -0.4, 0.03);
    kneePivot.add(boot);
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
