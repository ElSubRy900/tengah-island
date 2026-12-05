import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';

function resolvePublicPath(pathOrUrl: string): string {
  if (/^(?:https?:)?\/\//i.test(pathOrUrl) || pathOrUrl.startsWith('data:')) {
    return pathOrUrl;
  }
  const base = import.meta.env.BASE_URL || '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const trimmedPath = pathOrUrl.replace(/^\/+/, '');
  return `${normalizedBase}${trimmedPath}`;
}

export class EnvironmentHdri {
  private sceneRef: THREE.Scene | null = null;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private disposed = false;
  private loadStarted = false;
  private hasLoadedEnv = false;
  private currentIntensity = 0.95;
  private lastAppliedIntensity = -1;

  public load(
    scene: THREE.Scene,
    renderer: THREE.WebGLRenderer,
    hdrPath = 'hdr/island_env_1k.hdr',
  ): void {
    if (this.disposed || this.loadStarted) {
      return;
    }
    this.loadStarted = true;
    this.sceneRef = scene;

    void this.loadAsyncInternal(scene, renderer, hdrPath);
  }

  public setIntensity(intensity: number): void {
    const clamped = Math.max(0.04, Math.min(2.5, intensity));
    this.currentIntensity = clamped;

    if (!this.sceneRef || !this.hasLoadedEnv) {
      return;
    }
    if (Math.abs(clamped - this.lastAppliedIntensity) <= 0.002) {
      return;
    }
    this.lastAppliedIntensity = clamped;
    this.sceneRef.environmentIntensity = clamped;
  }

  public dispose(): void {
    this.disposed = true;
    if (
      this.sceneRef &&
      this.envRenderTarget &&
      this.sceneRef.environment === this.envRenderTarget.texture
    ) {
      this.sceneRef.environment = null;
    }
    if (this.envRenderTarget) {
      this.envRenderTarget.dispose();
      this.envRenderTarget = null;
    }
    this.sceneRef = null;
    this.hasLoadedEnv = false;
  }

  private async loadAsyncInternal(
    scene: THREE.Scene,
    renderer: THREE.WebGLRenderer,
    hdrPath: string,
  ): Promise<void> {
    const url = resolvePublicPath(hdrPath);
    const loader = new HDRLoader();

    try {
      const hdrTexture = await loader.loadAsync(url);
      if (this.disposed) {
        hdrTexture.dispose();
        return;
      }

      const pmrem = new THREE.PMREMGenerator(renderer);
      pmrem.compileEquirectangularShader();
      const rt = pmrem.fromEquirectangular(hdrTexture);
      hdrTexture.dispose();
      pmrem.dispose();

      if (this.disposed) {
        rt.dispose();
        return;
      }

      this.applyRenderTarget(scene, rt);
    } catch (error) {
      if (this.disposed) {
        return;
      }
      console.warn(
        `[EnvironmentHdri] Could not load HDRI "${hdrPath}", generating procedural PMREM fallback.`,
        error,
      );
      this.buildProceduralFallback(scene, renderer);
    }
  }

  private buildProceduralFallback(
    scene: THREE.Scene,
    renderer: THREE.WebGLRenderer,
  ): void {
    const fallbackScene = new THREE.Scene();
    const domeGeo = new THREE.SphereGeometry(20, 24, 16);
    const domeMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          float h = clamp(vDir.y, -1.0, 1.0);
          vec3 sky = mix(vec3(0.95, 0.62, 0.34), vec3(0.14, 0.24, 0.44), smoothstep(0.0, 0.72, max(h, 0.0)));
          vec3 ground = mix(vec3(0.16, 0.22, 0.26), vec3(0.45, 0.34, 0.25), smoothstep(-0.6, 0.0, h));
          vec3 col = h >= 0.0 ? sky : ground;
          float sunGlow = pow(max(dot(vDir, normalize(vec3(-0.62, 0.22, -0.75))), 0.0), 14.0);
          col += vec3(1.8, 1.25, 0.65) * sunGlow;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const domeMesh = new THREE.Mesh(domeGeo, domeMat);
    fallbackScene.add(domeMesh);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const rt = pmrem.fromScene(fallbackScene, 0.04);

    domeMesh.removeFromParent();
    domeGeo.dispose();
    domeMat.dispose();
    pmrem.dispose();

    if (this.disposed) {
      rt.dispose();
      return;
    }

    this.applyRenderTarget(scene, rt);
  }

  private applyRenderTarget(
    scene: THREE.Scene,
    rt: THREE.WebGLRenderTarget,
  ): void {
    if (this.envRenderTarget) {
      this.envRenderTarget.dispose();
    }
    this.envRenderTarget = rt;
    this.hasLoadedEnv = true;
    scene.environment = rt.texture;
    scene.environmentIntensity = this.currentIntensity;
    this.lastAppliedIntensity = this.currentIntensity;
  }
}
