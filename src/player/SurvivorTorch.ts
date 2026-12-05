import * as THREE from 'three';

export class SurvivorTorch {
  public readonly mountGroup: THREE.Group;

  private readonly spotLight: THREE.SpotLight;
  private readonly barrelGeo: THREE.BufferGeometry;
  private readonly lensGeo: THREE.BufferGeometry;
  private readonly barrelMat: THREE.MeshStandardMaterial;
  private readonly lensMat: THREE.MeshStandardMaterial;

  private readonly originWorld = new THREE.Vector3();
  private readonly aimDir = new THREE.Vector3(0, 0, 1);
  private readonly targetWorld = new THREE.Vector3();

  private enabledValue = false;
  private powerLevel = 0;

  constructor(mountParent: THREE.Group) {
    this.mountGroup = new THREE.Group();
    this.mountGroup.name = 'SurvivorTorchRig';
    this.mountGroup.rotation.order = 'YXZ';
    mountParent.add(this.mountGroup);

    this.barrelMat = new THREE.MeshStandardMaterial({
      color: 0x2a2f36,
      roughness: 0.45,
      metalness: 0.65,
    });

    this.lensMat = new THREE.MeshStandardMaterial({
      color: 0xfff3d8,
      emissive: 0xffe4ad,
      emissiveIntensity: 0.05,
      roughness: 0.18,
    });

    this.barrelGeo = new THREE.CylinderGeometry(0.026, 0.023, 0.13, 8);
    this.barrelGeo.rotateX(Math.PI / 2);
    const barrelMesh = new THREE.Mesh(this.barrelGeo, this.barrelMat);
    barrelMesh.position.z = 0.035;
    this.mountGroup.add(barrelMesh);

    this.lensGeo = new THREE.CylinderGeometry(0.024, 0.024, 0.016, 8);
    this.lensGeo.rotateX(Math.PI / 2);
    const lensMesh = new THREE.Mesh(this.lensGeo, this.lensMat);
    lensMesh.position.z = 0.105;
    this.mountGroup.add(lensMesh);

    // Single real-time SpotLight kept permanently visible (toggled via intensity to avoid shader recompiles)
    this.spotLight = new THREE.SpotLight(0xfff1d4, 0, 36, Math.PI / 4.8, 0.68, 1.55);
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

  public toggle(): boolean {
    this.enabledValue = !this.enabledValue;
    return this.enabledValue;
  }

  public attachToScene(scene: THREE.Scene): void {
    scene.add(this.spotLight);
    scene.add(this.spotLight.target);
  }

  public update(
    deltaSeconds: number,
    playerYaw: number,
    cameraYaw: number,
    cameraPitch: number,
    nightFactor: number,
  ): void {
    const dt = Math.min(deltaSeconds, 0.05);
    const targetPower = this.enabledValue ? 1 : 0;
    this.powerLevel = THREE.MathUtils.damp(this.powerLevel, targetPower, 16, dt);

    // Camera look yaw in character orientation space (cameraYaw=0 looks along -Z)
    const camLookYaw = Math.atan2(-Math.sin(cameraYaw), -Math.cos(cameraYaw));
    let yawDiff = camLookYaw - playerYaw;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
    const clampedYawDiff = THREE.MathUtils.clamp(yawDiff, -0.88, 0.88);

    const aimYaw = playerYaw + clampedYawDiff;
    const aimPitch = THREE.MathUtils.clamp(-cameraPitch * 0.55 - 0.04, -0.45, 0.30);

    this.mountGroup.rotation.set(-aimPitch, clampedYawDiff, 0);
    this.mountGroup.updateWorldMatrix(true, false);

    this.originWorld.set(0, 0, 0.11).applyMatrix4(this.mountGroup.matrixWorld);

    const cosPitch = Math.cos(aimPitch);
    this.aimDir.set(
      Math.sin(aimYaw) * cosPitch,
      Math.sin(aimPitch),
      Math.cos(aimYaw) * cosPitch,
    ).normalize();

    // Offset SpotLight slightly forward along aimDir so the beam illuminates the street without clipping torso
    this.spotLight.position.copy(this.originWorld).addScaledVector(this.aimDir, 0.42);
    this.targetWorld.copy(this.spotLight.position).addScaledVector(this.aimDir, 12.0);
    this.spotLight.target.position.copy(this.targetWorld);
    this.spotLight.target.updateMatrixWorld();

    this.spotLight.intensity =
      this.powerLevel > 0.005 ? this.powerLevel * (22.0 + 18.0 * nightFactor) : 0;
    this.lensMat.emissiveIntensity = THREE.MathUtils.lerp(0.05, 3.2, this.powerLevel);
  }

  public dispose(): void {
    this.mountGroup.removeFromParent();
    this.spotLight.removeFromParent();
    this.spotLight.target.removeFromParent();

    this.barrelGeo.dispose();
    this.lensGeo.dispose();
    this.barrelMat.dispose();
    this.lensMat.dispose();
  }
}
