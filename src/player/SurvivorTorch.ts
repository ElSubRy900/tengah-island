import * as THREE from 'three';

const CONE_VERTEX_SHADER = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vAxial;

void main() {
  vAxial = clamp(position.z / 10.0, 0.0, 1.0);
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const CONE_FRAGMENT_SHADER = /* glsl */ `
uniform float uOpacity;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vAxial;

void main() {
  if (uOpacity <= 0.005) {
    discard;
  }

  vec3 viewDir = normalize(cameraPosition - vWorldPos);
  vec3 normalDir = normalize(vWorldNormal);
  float edgeSoft = pow(abs(dot(normalDir, viewDir)), 1.65);
  float axialFade = smoothstep(0.0, 0.09, vAxial) * pow(1.0 - vAxial, 1.85);
  float intensity = edgeSoft * axialFade * uOpacity;

  vec3 beamColor = vec3(1.0, 0.93, 0.78) * 1.15;
  gl_FragColor = vec4(beamColor, intensity);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export class SurvivorTorch {
  public readonly mountGroup: THREE.Group;

  private readonly spotLight: THREE.SpotLight;
  private readonly coneMesh: THREE.Mesh;
  private readonly coneMaterial: THREE.ShaderMaterial;
  private readonly barrelGeo: THREE.BufferGeometry;
  private readonly lensGeo: THREE.BufferGeometry;
  private readonly coneGeo: THREE.BufferGeometry;
  private readonly barrelMat: THREE.MeshStandardMaterial;
  private readonly lensMat: THREE.MeshStandardMaterial;

  private readonly opacityUniform = { value: 0 };
  private readonly originWorld = new THREE.Vector3();
  private readonly aimDir = new THREE.Vector3(0, 0, 1);
  private readonly targetWorld = new THREE.Vector3();
  private readonly aimEuler = new THREE.Euler(0, 0, 0, 'YXZ');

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

    // Single real-time SpotLight for the survivor (castShadow=false to sustain 60 FPS on mobile)
    this.spotLight = new THREE.SpotLight(0xfff1d4, 0, 34, Math.PI / 5.2, 0.62, 1.65);
    this.spotLight.castShadow = false;
    this.spotLight.name = 'SurvivorTorchSpotLight';

    // Volumetric scatter cone expanding from lens tip along +Z
    this.coneGeo = new THREE.ConeGeometry(2.15, 10.0, 20, 1, true);
    this.coneGeo.translate(0, -5.0, 0);
    this.coneGeo.rotateX(-Math.PI / 2);

    this.coneMaterial = new THREE.ShaderMaterial({
      vertexShader: CONE_VERTEX_SHADER,
      fragmentShader: CONE_FRAGMENT_SHADER,
      uniforms: {
        uOpacity: this.opacityUniform,
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      fog: false,
    });

    this.coneMesh = new THREE.Mesh(this.coneGeo, this.coneMaterial);
    this.coneMesh.name = 'SurvivorTorchVolumetricCone';
    this.coneMesh.visible = false;
    this.coneMesh.frustumCulled = false;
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
    scene.add(this.coneMesh);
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

    this.spotLight.position.copy(this.originWorld);
    this.targetWorld.copy(this.originWorld).addScaledVector(this.aimDir, 12.0);
    this.spotLight.target.position.copy(this.targetWorld);
    this.spotLight.target.updateMatrixWorld();

    const active = this.powerLevel > 0.01;
    this.spotLight.visible = active;
    this.spotLight.intensity = this.powerLevel * (18.0 + 14.0 * nightFactor);
    this.lensMat.emissiveIntensity = THREE.MathUtils.lerp(0.05, 3.2, this.powerLevel);

    this.coneMesh.visible = active;
    if (active) {
      this.coneMesh.position.copy(this.originWorld);
      this.aimEuler.set(-aimPitch, aimYaw, 0, 'YXZ');
      this.coneMesh.quaternion.setFromEuler(this.aimEuler);
      this.opacityUniform.value = (0.04 + 0.125 * nightFactor) * this.powerLevel;
    } else {
      this.opacityUniform.value = 0;
    }
  }

  public dispose(): void {
    this.mountGroup.removeFromParent();
    this.spotLight.removeFromParent();
    this.spotLight.target.removeFromParent();
    this.coneMesh.removeFromParent();

    this.barrelGeo.dispose();
    this.lensGeo.dispose();
    this.coneGeo.dispose();
    this.barrelMat.dispose();
    this.lensMat.dispose();
    this.coneMaterial.dispose();
  }
}
