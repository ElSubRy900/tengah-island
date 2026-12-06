import * as THREE from 'three';

const TORCH_COLOR_FULL = new THREE.Color(0xfff1d4);
const TORCH_COLOR_LOW = new THREE.Color(0xffd9a0);

export class SurvivorTorch {
  public readonly mountGroup: THREE.Group;
  public readonly fpViewGroup: THREE.Group;

  private readonly spotLight: THREE.SpotLight;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly barrelMat: THREE.MeshStandardMaterial;
  private readonly collarMat: THREE.MeshStandardMaterial;
  private readonly bezelMat: THREE.MeshStandardMaterial;
  private readonly lensMat: THREE.MeshStandardMaterial;

  private readonly originWorld = new THREE.Vector3();
  private readonly aimDir = new THREE.Vector3(0, 0, 1);
  private readonly targetWorld = new THREE.Vector3();
  private readonly fpCamForward = new THREE.Vector3();
  private readonly fpCamRight = new THREE.Vector3();
  private readonly fpCamUp = new THREE.Vector3();
  private readonly fpLocalEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly fpLocalQuat = new THREE.Quaternion();

  private enabledValue = false;
  private powerLevel = 0;
  private fpEquipBlend = 0;

  constructor(mountParent: THREE.Group) {
    this.mountGroup = new THREE.Group();
    this.mountGroup.name = 'SurvivorHandheldTorchRig';
    mountParent.add(this.mountGroup);

    this.fpViewGroup = new THREE.Group();
    this.fpViewGroup.name = 'FirstPersonHandheldTorchRig';
    this.fpViewGroup.visible = false;

    this.barrelMat = new THREE.MeshStandardMaterial({
      color: 0x22272e,
      roughness: 0.42,
      metalness: 0.68,
    });

    this.collarMat = new THREE.MeshStandardMaterial({
      color: 0xa87d3e,
      roughness: 0.36,
      metalness: 0.62,
    });

    this.bezelMat = new THREE.MeshStandardMaterial({
      color: 0x454c54,
      roughness: 0.32,
      metalness: 0.78,
    });

    this.lensMat = new THREE.MeshStandardMaterial({
      color: 0xfff3d8,
      emissive: 0xffe4ad,
      emissiveIntensity: 0.05,
      roughness: 0.16,
    });

    // Knurled anodized aluminum grip barrel held inside right hand (aligned along +Z)
    const barrelGeo = this.trackGeo(new THREE.CylinderGeometry(0.021, 0.019, 0.155, 24));
    barrelGeo.rotateX(Math.PI / 2);
    const barrelMesh = new THREE.Mesh(barrelGeo, this.barrelMat);
    barrelMesh.position.z = 0.015;
    barrelMesh.castShadow = true;
    this.mountGroup.add(barrelMesh);

    const tailGeo = this.trackGeo(new THREE.CylinderGeometry(0.021, 0.018, 0.024, 24));
    tailGeo.rotateX(Math.PI / 2);
    const tailMesh = new THREE.Mesh(tailGeo, this.bezelMat);
    tailMesh.position.z = -0.072;
    this.mountGroup.add(tailMesh);

    const collarGeo = this.trackGeo(new THREE.CylinderGeometry(0.024, 0.024, 0.02, 24));
    collarGeo.rotateX(Math.PI / 2);
    const collarMesh = new THREE.Mesh(collarGeo, this.collarMat);
    collarMesh.position.z = 0.078;
    this.mountGroup.add(collarMesh);

    const headGeo = this.trackGeo(new THREE.CylinderGeometry(0.032, 0.023, 0.046, 24));
    headGeo.rotateX(Math.PI / 2);
    const headMesh = new THREE.Mesh(headGeo, this.bezelMat);
    headMesh.position.z = 0.11;
    headMesh.castShadow = true;
    this.mountGroup.add(headMesh);

    const lensGeo = this.trackGeo(new THREE.CylinderGeometry(0.028, 0.028, 0.012, 24));
    lensGeo.rotateX(Math.PI / 2);
    const lensMesh = new THREE.Mesh(lensGeo, this.lensMat);
    lensMesh.position.z = 0.134;
    this.mountGroup.add(lensMesh);

    // First-person lower-right handheld torch viewmodel (reuses shared geometries & materials)
    const fpBarrelMesh = new THREE.Mesh(barrelGeo, this.barrelMat);
    fpBarrelMesh.position.z = 0.015;
    const fpTailMesh = new THREE.Mesh(tailGeo, this.bezelMat);
    fpTailMesh.position.z = -0.072;
    const fpCollarMesh = new THREE.Mesh(collarGeo, this.collarMat);
    fpCollarMesh.position.z = 0.078;
    const fpHeadMesh = new THREE.Mesh(headGeo, this.bezelMat);
    fpHeadMesh.position.z = 0.11;
    const fpLensMesh = new THREE.Mesh(lensGeo, this.lensMat);
    fpLensMesh.position.z = 0.134;
    this.fpViewGroup.add(fpBarrelMesh, fpTailMesh, fpCollarMesh, fpHeadMesh, fpLensMesh);

    // Single real-time SpotLight kept permanently visible (toggled via intensity to avoid shader recompiles)
    this.spotLight = new THREE.SpotLight(0xfff1d4, 0, 38, Math.PI / 4.8, 0.68, 1.55);
    this.spotLight.visible = true;
    this.spotLight.castShadow = false;
    this.spotLight.name = 'SurvivorTorchSpotLight';
  }

  public get isEnabled(): boolean {
    return this.enabledValue;
  }

  public setEnabled(enabled: boolean): void {
    this.enabledValue = enabled;
  }

  public setHandheldVisible(visible: boolean): void {
    this.mountGroup.visible = visible;
  }

  public setFirstPersonMeshVisible(visible: boolean): void {
    if (!visible) {
      this.fpViewGroup.visible = false;
      this.fpEquipBlend = 0;
    }
  }

  public forceZeroBeam(): void {
    this.powerLevel = 0;
    this.fpEquipBlend = 0;
    this.fpViewGroup.visible = false;
    this.spotLight.intensity = 0;
    this.lensMat.emissiveIntensity = 0.05;
  }

  public toggle(): boolean {
    this.enabledValue = !this.enabledValue;
    return this.enabledValue;
  }

  public attachToScene(scene: THREE.Scene): void {
    scene.add(this.spotLight);
    scene.add(this.spotLight.target);
    scene.add(this.fpViewGroup);
  }

  public update(
    deltaSeconds: number,
    playerYaw: number,
    cameraYaw: number,
    cameraPitch: number,
    nightFactor: number,
    batteryLevel = 1,
    steadyOriginOverride?: THREE.Vector3,
  ): void {
    const dt = Math.min(deltaSeconds, 0.05);
    const targetPower = this.enabledValue ? 1 : 0;
    this.powerLevel = THREE.MathUtils.damp(this.powerLevel, targetPower, 16, dt);
    this.fpViewGroup.visible = false;

    // Camera look yaw in character orientation space (cameraYaw=0 looks along -Z)
    const camLookYaw = Math.atan2(-Math.sin(cameraYaw), -Math.cos(cameraYaw));
    let yawDiff = camLookYaw - playerYaw;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
    const clampedYawDiff = THREE.MathUtils.clamp(yawDiff, -0.88, 0.88);

    const aimYaw = playerYaw + clampedYawDiff;
    const aimPitch = THREE.MathUtils.clamp(-cameraPitch * 0.55 - 0.04, -0.45, 0.32);

    if (steadyOriginOverride) {
      this.originWorld.copy(steadyOriginOverride);
    } else {
      this.mountGroup.rotation.set(0, 0, 0);
      this.mountGroup.updateWorldMatrix(true, false);
      this.originWorld.set(0, 0, 0.145).applyMatrix4(this.mountGroup.matrixWorld);
    }

    const cosPitch = Math.cos(aimPitch);
    this.aimDir.set(
      Math.sin(aimYaw) * cosPitch,
      Math.sin(aimPitch),
      Math.cos(aimYaw) * cosPitch,
    ).normalize();

    this.spotLight.distance = 38;
    this.spotLight.angle = Math.PI / 4.8;

    // Offset SpotLight slightly forward along aimDir so the beam illuminates cleanly ahead of the hand
    this.spotLight.position.copy(this.originWorld).addScaledVector(this.aimDir, 0.34);
    this.targetWorld.copy(this.spotLight.position).addScaledVector(this.aimDir, 12.0);
    this.spotLight.target.position.copy(this.targetWorld);
    this.spotLight.target.updateMatrixWorld();

    const bat = THREE.MathUtils.clamp(batteryLevel, 0, 1);
    const lowBlend = bat > 0.15 ? 1.0 : THREE.MathUtils.clamp(bat / 0.15, 0, 1);
    const beamScale = THREE.MathUtils.lerp(0.34, 1.0, lowBlend);

    this.spotLight.color.copy(TORCH_COLOR_LOW).lerp(TORCH_COLOR_FULL, lowBlend);
    this.spotLight.intensity =
      this.powerLevel > 0.005 ? this.powerLevel * beamScale * (22.0 + 18.0 * nightFactor) : 0;
    this.lensMat.emissiveIntensity = THREE.MathUtils.lerp(
      0.05,
      THREE.MathUtils.lerp(1.25, 3.2, lowBlend),
      this.powerLevel,
    );
  }

  public updateFirstPerson(
    deltaSeconds: number,
    elapsedSeconds: number,
    camera: THREE.PerspectiveCamera,
    nightFactor: number,
    batteryLevel: number,
    showHandheldMesh: boolean,
    horizSpeed: number,
    isSprinting: boolean,
  ): void {
    const dt = Math.min(deltaSeconds, 0.05);
    const targetPower = this.enabledValue ? 1 : 0;
    this.powerLevel = THREE.MathUtils.damp(this.powerLevel, targetPower, 16, dt);

    // Derive exact world basis directly from camera quaternion so beam tracks yaw + full vertical pitch
    this.fpCamForward.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
    this.fpCamRight.set(1, 0, 0).applyQuaternion(camera.quaternion).normalize();
    this.fpCamUp.set(0, 1, 0).applyQuaternion(camera.quaternion).normalize();

    this.originWorld
      .copy(camera.position)
      .addScaledVector(this.fpCamRight, 0.14)
      .addScaledVector(this.fpCamUp, -0.14)
      .addScaledVector(this.fpCamForward, 0.22);

    this.spotLight.distance = 42;
    this.spotLight.angle = Math.PI / 4.6;
    this.spotLight.position.copy(this.originWorld).addScaledVector(this.fpCamForward, 0.24);
    this.targetWorld.copy(this.spotLight.position).addScaledVector(this.fpCamForward, 14.0);
    this.spotLight.target.position.copy(this.targetWorld);
    this.spotLight.target.updateMatrixWorld();

    const bat = THREE.MathUtils.clamp(batteryLevel, 0, 1);
    const lowBlend = bat > 0.15 ? 1.0 : THREE.MathUtils.clamp(bat / 0.15, 0, 1);
    const beamScale = THREE.MathUtils.lerp(0.34, 1.0, lowBlend);

    this.spotLight.color.copy(TORCH_COLOR_LOW).lerp(TORCH_COLOR_FULL, lowBlend);
    this.spotLight.intensity =
      this.powerLevel > 0.005 ? this.powerLevel * beamScale * (22.0 + 18.0 * nightFactor) : 0;
    this.lensMat.emissiveIntensity = THREE.MathUtils.lerp(
      0.05,
      THREE.MathUtils.lerp(1.25, 3.2, lowBlend),
      this.powerLevel,
    );

    // Subtle 1st-person handheld flashlight viewmodel in lower-right view corner when Torch is ON
    const targetEquip = this.enabledValue && showHandheldMesh ? 1 : 0;
    this.fpEquipBlend = THREE.MathUtils.damp(this.fpEquipBlend, targetEquip, 14, dt);
    if (this.fpEquipBlend < 0.015) {
      this.fpViewGroup.visible = false;
      return;
    }

    this.fpViewGroup.visible = true;
    const depth = 0.38;
    const halfH = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)) * depth;
    const halfW = halfH * camera.aspect;
    const baseX = THREE.MathUtils.clamp(halfW * 0.56, 0.068, 0.24);
    const baseY = -THREE.MathUtils.clamp(halfH * 0.64, 0.115, 0.195);

    let swayX = 0;
    let swayY = 0;
    if (horizSpeed > 0.35) {
      const swayFreq = isSprinting ? 9.5 : 6.4;
      const swayAmp = isSprinting ? 0.014 : 0.009;
      swayX = Math.cos(elapsedSeconds * swayFreq) * swayAmp * 0.7;
      swayY = Math.sin(elapsedSeconds * swayFreq * 2.0) * swayAmp * 0.6;
    } else {
      swayY = Math.sin(elapsedSeconds * 1.9) * 0.0025;
    }

    const lowerDrop = (1 - this.fpEquipBlend) * 0.12;
    this.fpViewGroup.position
      .copy(camera.position)
      .addScaledVector(this.fpCamRight, baseX + swayX)
      .addScaledVector(this.fpCamUp, baseY + swayY - lowerDrop)
      .addScaledVector(this.fpCamForward, depth);

    this.fpLocalEuler.set(0.06 - lowerDrop * 2.2, Math.PI + 0.14, -0.06, 'YXZ');
    this.fpLocalQuat.setFromEuler(this.fpLocalEuler);
    this.fpViewGroup.quaternion.copy(camera.quaternion).multiply(this.fpLocalQuat);
    this.fpViewGroup.scale.setScalar(1.06);
  }

  public updateFromExternalMount(
    deltaSeconds: number,
    originWorld: THREE.Vector3,
    forwardDirWorld: THREE.Vector3,
    nightFactor: number,
    batteryLevel = 1,
  ): number {
    const dt = Math.min(deltaSeconds, 0.05);
    const targetPower = this.enabledValue ? 1 : 0;
    this.powerLevel = THREE.MathUtils.damp(this.powerLevel, targetPower, 16, dt);
    this.fpViewGroup.visible = false;

    this.aimDir.copy(forwardDirWorld).normalize();
    this.spotLight.distance = 68;
    this.spotLight.angle = Math.PI / 4.2;
    this.spotLight.position.copy(originWorld).addScaledVector(this.aimDir, 0.28);
    this.targetWorld.copy(this.spotLight.position).addScaledVector(this.aimDir, 24.0);
    this.spotLight.target.position.copy(this.targetWorld);
    this.spotLight.target.updateMatrixWorld();

    const bat = THREE.MathUtils.clamp(batteryLevel, 0, 1);
    const lowBlend = bat > 0.15 ? 1.0 : THREE.MathUtils.clamp(bat / 0.15, 0, 1);
    const beamScale = THREE.MathUtils.lerp(0.45, 1.0, lowBlend);

    this.spotLight.color.copy(TORCH_COLOR_LOW).lerp(TORCH_COLOR_FULL, lowBlend);
    this.spotLight.intensity =
      this.powerLevel > 0.005 ? this.powerLevel * beamScale * (28.0 + 24.0 * nightFactor) : 0;
    this.lensMat.emissiveIntensity = 0.05;
    return this.powerLevel;
  }

  public dispose(): void {
    this.mountGroup.removeFromParent();
    this.fpViewGroup.removeFromParent();
    this.spotLight.removeFromParent();
    this.spotLight.target.removeFromParent();

    for (let i = 0; i < this.geometries.length; i += 1) {
      this.geometries[i].dispose();
    }
    this.geometries.length = 0;
    this.barrelMat.dispose();
    this.collarMat.dispose();
    this.bezelMat.dispose();
    this.lensMat.dispose();
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.geometries.push(geo);
    return geo;
  }
}
