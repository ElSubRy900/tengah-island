import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

type BirdSpecies = 'stork' | 'flamingo';

interface SpeciesTemplate {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  clip: THREE.AnimationClip | null;
  meshName: string;
  morphInfluences: number[] | undefined;
  morphDict: Record<string, number> | undefined;
  scale: number;
}

interface FlightRouteSpec {
  species: BirdSpecies;
  cx: number;
  cz: number;
  rx: number;
  rz: number;
  baseY: number;
  bobAmp: number;
  bobFreq: number;
  speed: number;
  phase: number;
  timeScale: number;
  animOffset: number;
}

interface ActiveGlbBird {
  route: FlightRouteSpec;
  pivot: THREE.Group;
  mesh: THREE.Mesh;
  mixer: THREE.AnimationMixer | null;
}

const TARGET_WINGSPAN_BY_SPECIES: Record<BirdSpecies, number> = {
  stork: 2.8,
  flamingo: 2.35,
};

const BIRD_ROUTES: readonly FlightRouteSpec[] = [
  {
    species: 'stork',
    cx: 4,
    cz: 92,
    rx: 42,
    rz: 30,
    baseY: 16.5,
    bobAmp: 1.4,
    bobFreq: 0.55,
    speed: 0.19,
    phase: 0.0,
    timeScale: 0.78,
    animOffset: 0.0,
  },
  {
    species: 'stork',
    cx: -6,
    cz: 84,
    rx: 48,
    rz: 34,
    baseY: 19.5,
    bobAmp: 1.5,
    bobFreq: 0.48,
    speed: 0.175,
    phase: 1.1,
    timeScale: 0.84,
    animOffset: 0.42,
  },
  {
    species: 'stork',
    cx: -128,
    cz: -38,
    rx: 44,
    rz: 36,
    baseY: 34.0,
    bobAmp: 1.8,
    bobFreq: 0.42,
    speed: 0.16,
    phase: 2.3,
    timeScale: 0.75,
    animOffset: 0.71,
  },
  {
    species: 'stork',
    cx: 28,
    cz: 10,
    rx: 78,
    rz: 58,
    baseY: 26.0,
    bobAmp: 2.1,
    bobFreq: 0.38,
    speed: 0.115,
    phase: 0.8,
    timeScale: 0.88,
    animOffset: 0.19,
  },
  {
    species: 'flamingo',
    cx: -62,
    cz: 94,
    rx: 46,
    rz: 32,
    baseY: 15.5,
    bobAmp: 1.1,
    bobFreq: 0.62,
    speed: 0.165,
    phase: 0.0,
    timeScale: 0.92,
    animOffset: 0.15,
  },
  {
    species: 'flamingo',
    cx: -60,
    cz: 92,
    rx: 48,
    rz: 33,
    baseY: 16.4,
    bobAmp: 1.15,
    bobFreq: 0.62,
    speed: 0.165,
    phase: 0.26,
    timeScale: 0.9,
    animOffset: 0.56,
  },
];

function resolvePublicPath(pathOrUrl: string): string {
  if (/^(?:https?:)?\/\//i.test(pathOrUrl) || pathOrUrl.startsWith('data:')) {
    return pathOrUrl;
  }
  const base = import.meta.env.BASE_URL || '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const trimmedPath = pathOrUrl.replace(/^\/+/, '');
  return `${normalizedBase}${trimmedPath}`;
}

function disposeMaterial(mat: THREE.Material): void {
  const matRecord = mat as unknown as Record<string, unknown>;
  const texKeys = [
    'map',
    'normalMap',
    'bumpMap',
    'roughnessMap',
    'metalnessMap',
    'emissiveMap',
  ];
  for (let i = 0; i < texKeys.length; i += 1) {
    const candidate = matRecord[texKeys[i]];
    if (candidate instanceof THREE.Texture) {
      candidate.dispose();
    }
  }
  mat.dispose();
}

export class CoastalBirds {
  public readonly group = new THREE.Group();

  private readonly templates = new Map<BirdSpecies, SpeciesTemplate>();
  private readonly activeBirds: ActiveGlbBird[] = [];
  private readonly measureBox = new THREE.Box3();
  private readonly measureSize = new THREE.Vector3();

  private disposed = false;
  private loadStarted = false;
  private loadedGlbFlag = false;
  private onReadyCallback: (() => void) | null = null;

  constructor() {
    this.group.name = 'GlbCoastalBirds';
    this.group.userData.ignoreCameraOcclusion = true;
  }

  public hasLoadedGlb(): boolean {
    return this.loadedGlbFlag;
  }

  public load(onReady?: () => void): void {
    if (this.disposed || this.loadStarted) {
      return;
    }
    this.loadStarted = true;
    this.onReadyCallback = onReady ?? null;

    void this.loadAllSpecies();
  }

  public update(deltaSeconds: number, elapsedSeconds: number): void {
    if (this.disposed || this.activeBirds.length === 0) {
      return;
    }

    const dt = Math.min(Math.max(deltaSeconds, 0), 0.1);
    const birds = this.activeBirds;

    for (let i = 0; i < birds.length; i += 1) {
      const bird = birds[i];
      const r = bird.route;
      const theta = elapsedSeconds * r.speed + r.phase;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      const x = r.cx + cosT * r.rx;
      const z = r.cz + sinT * r.rz;
      const bobAngle = elapsedSeconds * r.bobFreq + r.phase * 1.7;
      const y = r.baseY + Math.sin(bobAngle) * r.bobAmp;

      const vx = -sinT * r.rx * r.speed;
      const vz = cosT * r.rz * r.speed;
      const vy = Math.cos(bobAngle) * r.bobAmp * r.bobFreq;
      const horizSpeed = Math.hypot(vx, vz) || 1;

      bird.pivot.position.set(x, y, z);
      bird.pivot.rotation.y = Math.atan2(vx, vz);
      bird.pivot.rotation.x = THREE.MathUtils.clamp((-vy / horizSpeed) * 0.45, -0.22, 0.22);
      bird.pivot.rotation.z =
        0.13 + 0.06 * Math.sin(elapsedSeconds * 0.4 + r.phase);

      bird.mixer?.update(dt);
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.onReadyCallback = null;

    for (let i = 0; i < this.activeBirds.length; i += 1) {
      const bird = this.activeBirds[i];
      if (bird.mixer) {
        bird.mixer.stopAllAction();
        bird.mixer.uncacheRoot(bird.mesh);
      }
      bird.pivot.removeFromParent();
    }
    this.activeBirds.length = 0;

    for (const tpl of this.templates.values()) {
      tpl.geometry.dispose();
      disposeMaterial(tpl.material);
    }
    this.templates.clear();

    this.group.removeFromParent();
    this.loadedGlbFlag = false;
  }

  private async loadAllSpecies(): Promise<void> {
    const loader = new GLTFLoader();
    const specs: ReadonlyArray<{ species: BirdSpecies; path: string }> = [
      { species: 'stork', path: 'models/Stork.glb' },
      { species: 'flamingo', path: 'models/Flamingo.glb' },
    ];

    const results = await Promise.allSettled(
      specs.map(async (item) => {
        const template = await this.loadSpeciesTemplate(
          loader,
          item.species,
          item.path,
        );
        return { species: item.species, template };
      }),
    );

    if (this.disposed) {
      for (let i = 0; i < results.length; i += 1) {
        const res = results[i];
        if (res.status === 'fulfilled' && res.value.template) {
          res.value.template.geometry.dispose();
          disposeMaterial(res.value.template.material);
        }
      }
      return;
    }

    for (let i = 0; i < results.length; i += 1) {
      const res = results[i];
      if (res.status === 'fulfilled' && res.value.template) {
        this.templates.set(res.value.species, res.value.template);
      } else if (res.status === 'rejected') {
        console.warn(
          `[CoastalBirds] Failed to load "${specs[i].path}", keeping fallback birds where needed.`,
          res.reason,
        );
      }
    }

    if (this.templates.size === 0) {
      return;
    }

    this.spawnBirds();
    if (this.activeBirds.length > 0) {
      this.loadedGlbFlag = true;
      this.onReadyCallback?.();
    }
  }

  private async loadSpeciesTemplate(
    loader: GLTFLoader,
    species: BirdSpecies,
    path: string,
  ): Promise<SpeciesTemplate | null> {
    const url = resolvePublicPath(path);
    const gltf = await loader.loadAsync(url);

    let foundMesh: THREE.Mesh | null = null;
    gltf.scene.traverse((child) => {
      if (!foundMesh && child instanceof THREE.Mesh) {
        foundMesh = child;
      }
    });

    if (!foundMesh) {
      return null;
    }
    const sourceMesh: THREE.Mesh = foundMesh;

    this.measureBox.setFromObject(gltf.scene);
    this.measureBox.getSize(this.measureSize);
    const maxDim = Math.max(
      this.measureSize.x,
      this.measureSize.y,
      this.measureSize.z,
      1e-3,
    );
    const scale = TARGET_WINGSPAN_BY_SPECIES[species] / maxDim;

    const rawMat = Array.isArray(sourceMesh.material)
      ? sourceMesh.material[0]
      : sourceMesh.material;
    if (rawMat instanceof THREE.MeshStandardMaterial) {
      rawMat.side = THREE.DoubleSide;
      rawMat.roughness = 0.72;
      rawMat.metalness = 0.04;
      rawMat.envMapIntensity = 0.85;
      rawMat.needsUpdate = true;
    } else if (rawMat) {
      rawMat.side = THREE.DoubleSide;
    }

    return {
      geometry: sourceMesh.geometry,
      material: rawMat,
      clip: gltf.animations[0] ?? null,
      meshName: sourceMesh.name,
      morphInfluences: sourceMesh.morphTargetInfluences
        ? sourceMesh.morphTargetInfluences.slice()
        : undefined,
      morphDict: sourceMesh.morphTargetDictionary
        ? { ...sourceMesh.morphTargetDictionary }
        : undefined,
      scale,
    };
  }

  private spawnBirds(): void {
    for (let i = 0; i < BIRD_ROUTES.length; i += 1) {
      const route = BIRD_ROUTES[i];
      const tpl =
        this.templates.get(route.species) ??
        this.templates.values().next().value;
      if (!tpl) {
        continue;
      }

      const pivot = new THREE.Group();
      pivot.rotation.order = 'YXZ';

      const mesh = new THREE.Mesh(tpl.geometry, tpl.material);
      mesh.name = tpl.meshName;
      if (tpl.morphInfluences) {
        mesh.morphTargetInfluences = tpl.morphInfluences.slice();
      }
      if (tpl.morphDict) {
        mesh.morphTargetDictionary = tpl.morphDict;
      }
      mesh.scale.setScalar(tpl.scale);
      mesh.castShadow = false;
      mesh.receiveShadow = false;

      pivot.add(mesh);
      this.group.add(pivot);

      let mixer: THREE.AnimationMixer | null = null;
      if (tpl.clip) {
        mixer = new THREE.AnimationMixer(mesh);
        const action = mixer.clipAction(tpl.clip);
        action.timeScale = route.timeScale;
        action.time = route.animOffset * tpl.clip.duration;
        action.play();
      }

      this.activeBirds.push({
        route,
        pivot,
        mesh,
        mixer,
      });
    }
    this.update(0, 0);
  }
}
