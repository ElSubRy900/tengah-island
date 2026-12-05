import * as THREE from 'three';
import { PostProcessingPipeline } from './PostProcessing';

export interface WorldScene {
  init(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void;
  update(deltaSeconds: number, elapsedSeconds: number): void;
  onResize?(aspect: number, pixelRatio: number): void;
  dispose(): void;
}

export interface EngineOptions {
  container: HTMLElement;
  world: WorldScene;
  onFps?: (fps: number) => void;
}

const MAX_DELTA_SECONDS = 0.1;
const FPS_SAMPLE_INTERVAL_MS = 250;

export class Engine {
  private readonly container: HTMLElement;
  private readonly world: WorldScene;
  private readonly onFps?: (fps: number) => void;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly postProcessing: PostProcessingPipeline;
  private readonly resizeObserver: ResizeObserver;

  private animationFrameId: number | null = null;
  private isDisposed = false;
  private lastFrameTimeMs = 0;
  private elapsedSeconds = 0;

  private fpsFrameCount = 0;
  private fpsWindowStartMs = 0;

  private readonly boundHandleResize = (): void => {
    this.handleResize();
  };

  constructor(options: EngineOptions) {
    this.container = options.container;
    this.world = options.world;
    this.onFps = options.onFps;

    const width = Math.max(1, this.container.clientWidth || window.innerWidth || 1);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight || 1);
    const aspect = width / height;
    const pixelRatio = this.computePixelRatio(width);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
      stencil: false,
    });
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(
      this.computeFov(aspect),
      aspect,
      0.35,
      1850,
    );

    this.postProcessing = new PostProcessingPipeline({
      renderer: this.renderer,
      scene: this.scene,
      camera: this.camera,
      width,
      height,
      pixelRatio,
    });

    this.world.init(this.scene, this.camera);
    this.handleResize();

    this.resizeObserver = new ResizeObserver(this.boundHandleResize);
    this.resizeObserver.observe(this.container);
    window.addEventListener('resize', this.boundHandleResize, { passive: true });
    window.addEventListener('orientationchange', this.boundHandleResize, { passive: true });
    window.visualViewport?.addEventListener('resize', this.boundHandleResize, { passive: true });
  }

  public setBloomEnabled(enabled: boolean): void {
    this.postProcessing.setEnabled(enabled);
  }

  public isBloomEnabled(): boolean {
    return this.postProcessing.isEnabled();
  }

  public start(): void {
    if (this.isDisposed || this.animationFrameId !== null) {
      return;
    }

    const now = performance.now();
    this.lastFrameTimeMs = now;
    this.fpsWindowStartMs = now;
    this.fpsFrameCount = 0;

    this.animationFrameId = requestAnimationFrame(this.animate);
  }

  public stop(): void {
    if (this.animationFrameId !== null) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }
  }

  public dispose(): void {
    if (this.isDisposed) {
      return;
    }
    this.isDisposed = true;
    this.stop();

    this.resizeObserver.disconnect();
    window.removeEventListener('resize', this.boundHandleResize);
    window.removeEventListener('orientationchange', this.boundHandleResize);
    window.visualViewport?.removeEventListener('resize', this.boundHandleResize);

    this.world.dispose();
    this.postProcessing.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private computePixelRatio(width: number): number {
    const dpr = window.devicePixelRatio || 1;
    return width > 900 ? Math.min(dpr, 1.5) : Math.min(dpr, 2);
  }

  private computeFov(aspect: number): number {
    if (aspect < 0.72) {
      return 62;
    }
    if (aspect < 1.0) {
      return 55;
    }
    return 48;
  }

  private handleResize(): void {
    if (this.isDisposed) {
      return;
    }

    const width = Math.max(1, this.container.clientWidth || window.innerWidth);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight);
    const aspect = width / height;
    const pixelRatio = this.computePixelRatio(width);

    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height, false);
    this.postProcessing.setSize(width, height, pixelRatio);

    this.camera.aspect = aspect;
    this.camera.fov = this.computeFov(aspect);
    this.camera.updateProjectionMatrix();

    this.world.onResize?.(aspect, pixelRatio);
  }

  private readonly animate = (nowMs: number): void => {
    if (this.isDisposed) {
      return;
    }

    const rawDelta = (nowMs - this.lastFrameTimeMs) / 1000;
    this.lastFrameTimeMs = nowMs;

    const deltaSeconds = Math.min(Math.max(rawDelta, 0), MAX_DELTA_SECONDS);
    this.elapsedSeconds += deltaSeconds;

    this.world.update(deltaSeconds, this.elapsedSeconds);
    this.postProcessing.render();

    this.fpsFrameCount += 1;
    const fpsWindowMs = nowMs - this.fpsWindowStartMs;
    if (fpsWindowMs >= FPS_SAMPLE_INTERVAL_MS) {
      const fps = Math.round((this.fpsFrameCount * 1000) / fpsWindowMs);
      this.onFps?.(fps);
      this.fpsFrameCount = 0;
      this.fpsWindowStartMs = nowMs;
    }

    this.animationFrameId = requestAnimationFrame(this.animate);
  };
}
