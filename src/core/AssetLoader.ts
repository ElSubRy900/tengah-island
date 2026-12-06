import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export interface ModelManifest {
  civilianGlb?: string | null;
  survivorGlb: string | null;
  survivorScale?: number;
  survivorYOffset?: number;
  survivorYawOffset?: number;
}

export interface LoadedGlbAsset {
  scene: THREE.Group;
  animations: THREE.AnimationClip[];
  mixer: THREE.AnimationMixer | null;
  actions: Map<string, THREE.AnimationAction>;
  dispose: () => void;
}

export interface SurvivorManifestLoadResult {
  asset: LoadedGlbAsset;
  manifest: ModelManifest;
}

export interface SurvivorCharacterBundle {
  civilianAsset: LoadedGlbAsset | null;
  explorerAsset: LoadedGlbAsset | null;
  manifest: ModelManifest;
}

const DEFAULT_MANIFEST: ModelManifest = {
  civilianGlb: null,
  survivorGlb: null,
};

function resolvePublicPath(pathOrUrl: string): string {
  if (/^(?:https?:)?\/\//i.test(pathOrUrl) || pathOrUrl.startsWith('data:')) {
    return pathOrUrl;
  }
  const base = import.meta.env.BASE_URL || '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const trimmedPath = pathOrUrl.replace(/^(?:\.\/|\/)+/, '');
  return `${normalizedBase}${trimmedPath}`;
}

function disposeMaterialAndTextures(material: THREE.Material): void {
  const matRecord = material as unknown as Record<string, unknown>;
  const texKeys = [
    'map',
    'normalMap',
    'bumpMap',
    'roughnessMap',
    'metalnessMap',
    'emissiveMap',
    'aoMap',
    'alphaMap',
  ];

  for (let i = 0; i < texKeys.length; i += 1) {
    const candidate = matRecord[texKeys[i]];
    if (candidate instanceof THREE.Texture) {
      candidate.dispose();
    }
  }

  material.dispose();
}

export class AssetLoader {
  private readonly gltfLoader = new GLTFLoader();
  private disposed = false;

  public async loadManifest(
    manifestPath = 'models/manifest.json',
  ): Promise<ModelManifest> {
    if (this.disposed) {
      return { ...DEFAULT_MANIFEST };
    }

    const url = resolvePublicPath(manifestPath);
    try {
      const response = await fetch(url, { cache: 'no-cache' });
      if (!response.ok) {
        return { ...DEFAULT_MANIFEST };
      }

      const raw: unknown = await response.json();
      if (!raw || typeof raw !== 'object') {
        return { ...DEFAULT_MANIFEST };
      }

      const record = raw as Record<string, unknown>;
      const civilianGlb =
        typeof record.civilianGlb === 'string' && record.civilianGlb.trim().length > 0
          ? record.civilianGlb.trim()
          : null;
      const survivorGlb =
        typeof record.survivorGlb === 'string' && record.survivorGlb.trim().length > 0
          ? record.survivorGlb.trim()
          : null;

      return {
        civilianGlb,
        survivorGlb,
        survivorScale:
          typeof record.survivorScale === 'number' && Number.isFinite(record.survivorScale)
            ? record.survivorScale
            : undefined,
        survivorYOffset:
          typeof record.survivorYOffset === 'number' && Number.isFinite(record.survivorYOffset)
            ? record.survivorYOffset
            : undefined,
        survivorYawOffset:
          typeof record.survivorYawOffset === 'number' && Number.isFinite(record.survivorYawOffset)
            ? record.survivorYawOffset
            : undefined,
      };
    } catch {
      return { ...DEFAULT_MANIFEST };
    }
  }

  public async loadGlb(pathOrUrl: string): Promise<LoadedGlbAsset> {
    const url = resolvePublicPath(pathOrUrl);
    const gltf = await this.gltfLoader.loadAsync(url);

    const rootGroup = gltf.scene;
    rootGroup.traverse((child) => {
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
          }
        }
      }
    });

    const animations = gltf.animations ?? [];
    const actions = new Map<string, THREE.AnimationAction>();
    const mixer = animations.length > 0 ? new THREE.AnimationMixer(rootGroup) : null;

    if (mixer) {
      for (let i = 0; i < animations.length; i += 1) {
        const clip = animations[i];
        const action = mixer.clipAction(clip);
        actions.set(clip.name, action);
        actions.set(clip.name.toLowerCase(), action);
      }
    }

    const asset: LoadedGlbAsset = {
      scene: rootGroup,
      animations,
      mixer,
      actions,
      dispose: (): void => {
        for (const action of actions.values()) {
          action.stop();
        }
        actions.clear();
        if (mixer) {
          mixer.stopAllAction();
          mixer.uncacheRoot(rootGroup);
        }
        rootGroup.removeFromParent();

        const disposedGeos = new Set<THREE.BufferGeometry>();
        const disposedMats = new Set<THREE.Material>();
        rootGroup.traverse((child) => {
          if (child instanceof THREE.Mesh) {
            if (child.geometry && !disposedGeos.has(child.geometry)) {
              disposedGeos.add(child.geometry);
              child.geometry.dispose();
            }
            const mats = Array.isArray(child.material) ? child.material : [child.material];
            for (let m = 0; m < mats.length; m += 1) {
              const mat = mats[m];
              if (mat && !disposedMats.has(mat)) {
                disposedMats.add(mat);
                disposeMaterialAndTextures(mat);
              }
            }
          }
        });
      },
    };

    if (this.disposed) {
      asset.dispose();
      throw new Error('AssetLoader was disposed while loading GLB asset.');
    }

    return asset;
  }

  public async loadManifestSurvivor(): Promise<SurvivorManifestLoadResult | null> {
    const manifest = await this.loadManifest();
    if (this.disposed || !manifest.survivorGlb) {
      return null;
    }

    try {
      const asset = await this.loadGlb(manifest.survivorGlb);
      if (this.disposed) {
        asset.dispose();
        return null;
      }
      return { asset, manifest };
    } catch (error) {
      console.warn(
        `[AssetLoader] Failed to load survivor GLB "${manifest.survivorGlb}", keeping procedural explorer.`,
        error,
      );
      return null;
    }
  }

  public async loadManifestCharacters(): Promise<SurvivorCharacterBundle | null> {
    const manifest = await this.loadManifest();
    if (this.disposed || (!manifest.civilianGlb && !manifest.survivorGlb)) {
      return null;
    }

    const loadOptional = async (
      path: string | null | undefined,
      label: string,
    ): Promise<LoadedGlbAsset | null> => {
      if (!path) {
        return null;
      }
      try {
        return await this.loadGlb(path);
      } catch (error) {
        console.warn(`[AssetLoader] Failed to load ${label} GLB "${path}".`, error);
        return null;
      }
    };

    const [civilianAsset, explorerAsset] = await Promise.all([
      loadOptional(manifest.civilianGlb, 'civilian'),
      loadOptional(manifest.survivorGlb, 'explorer'),
    ]);

    if (this.disposed) {
      civilianAsset?.dispose();
      explorerAsset?.dispose();
      return null;
    }

    if (!civilianAsset && !explorerAsset) {
      return null;
    }

    return { civilianAsset, explorerAsset, manifest };
  }

  public dispose(): void {
    this.disposed = true;
  }
}
