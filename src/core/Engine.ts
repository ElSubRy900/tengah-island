import * as THREE from 'three';
import { PostProcessingPipeline } from './PostProcessing';

export type FxMode = '120hz' | 'ultra' | 'bloom';

export interface WorldScene {
  init(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    renderer?: THREE.WebGLRenderer,
  ): void;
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
const FPS_SAMPLE_INTERVAL_MS = 333;
const FX_MODE_ORDER: readonly FxMode[] = ['120hz', 'ultra', 'bloom'];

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

  private fxMode: FxMode = '120hz';
  private viewportWidth = 1;
  private viewportHeight = 1;

  private fpsFrameCount = 0;
  private fpsWindowStartMs = 0;

  private readonly boundHandleResize = (): void => {
    this.handleResize();
  };

  private readonly boundHandleVisibilityChange = (): void => {
    const now = performance.now();
    this.lastFrameTimeMs = now;
    this.fpsWindowStartMs = now;
    this.fpsFrameCount = 0;
  };

  constructor(options: EngineOptions) {
    this.container = options.container;
    this.world = options.world;
    this.onFps = options.onFps;

    const width = Math.max(1, this.container.clientWidth || window.innerWidth || 1);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight || 1);
    const aspect = width / height;
    this.viewportWidth = width;
    this.viewportHeight = height;

    const pixelRatio = this.computeBasePixelRatio(width, this.fxMode);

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
    this.renderer.shadowMap.autoUpdate = true;

    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(
      this.computeFov(aspect),
      aspect,
      0.12,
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
    this.postProcessing.setEnabled(false);

    this.world.init(this.scene, this.camera, this.renderer);
    this.handleResize();

    this.resizeObserver = new ResizeObserver(this.boundHandleResize);
    this.resizeObserver.observe(this.container);
    window.addEventListener('resize', this.boundHandleResize, { passive: true });
    window.addEventListener('orientationchange', this.boundHandleResize, { passive: true });
    window.visualViewport?.addEventListener('resize', this.boundHandleResize, { passive: true });
    document.addEventListener('visibilitychange', this.boundHandleVisibilityChange, {
      passive: true,
    });
  }

  public getFxMode(): FxMode {
    return this.fxMode;
  }

  public setFxMode(mode: FxMode): void {
    this.fxMode = mode;
    this.postProcessing.setEnabled(mode === 'bloom');

    const targetDpr = this.computeBasePixelRatio(this.viewportWidth, mode);
    this.applyPixelRatio(targetDpr, mode === 'bloom');
  }

  public cycleFxMode(): FxMode {
    const idx = FX_MODE_ORDER.indexOf(this.fxMode);
    const next = FX_MODE_ORDER[(idx + 1) % FX_MODE_ORDER.length];
    this.setFxMode(next);
    return next;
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
    document.removeEventListener('visibilitychange', this.boundHandleVisibilityChange);

    this.world.dispose();
    this.postProcessing.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private computeBasePixelRatio(width: number, mode: FxMode): number {
    const deviceDpr = window.devicePixelRatio || 1;
    if (mode === '120hz') {
      return width > 900 ? Math.min(deviceDpr, 1.15) : Math.min(deviceDpr, 1.2);
    }
    if (mode === 'ultra') {
      return width > 900 ? Math.min(deviceDpr, 1.5) : Math.min(deviceDpr, 2.0);
    }
    return width > 900 ? Math.min(deviceDpr, 1.5) : Math.min(deviceDpr, 2.0);
  }

  private applyPixelRatio(pixelRatio: number, syncPostProcessing: boolean): void {
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(this.viewportWidth, this.viewportHeight, false);

    if (syncPostProcessing || this.fxMode === 'bloom') {
      this.postProcessing.setSize(this.viewportWidth, this.viewportHeight, pixelRatio);
    }

    const aspect = this.viewportWidth / this.viewportHeight;
    this.world.onResize?.(aspect, pixelRatio);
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
    this.viewportWidth = width;
    this.viewportHeight = height;

    const pixelRatio = this.computeBasePixelRatio(width, this.fxMode);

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
