import * as THREE from 'three';
import { PostProcessingPipeline } from './PostProcessing';

export type FxMode = '120hz' | 'ultra' | 'bloom';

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
const FPS_SAMPLE_INTERVAL_MS = 333;
const DRS_CHECK_INTERVAL_MS = 500;
const DRS_MIN_DPR = 0.95;
const DRS_MAX_DPR = 1.5;
const DRS_TARGET_LOW_FPS = 112;
const DRS_TARGET_HIGH_FPS = 117;
const DRS_STEP = 0.05;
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
  private currentPixelRatio = 1;
  private shadowFrameParity = 0;

  private fpsFrameCount = 0;
  private fpsWindowStartMs = 0;

  private drsFrameCount = 0;
  private drsWindowStartMs = 0;
  private drsHighFpsStreak = 0;

  private readonly boundHandleResize = (): void => {
    this.handleResize();
  };

  private readonly boundHandleVisibilityChange = (): void => {
    const now = performance.now();
    this.lastFrameTimeMs = now;
    this.fpsWindowStartMs = now;
    this.fpsFrameCount = 0;
    this.drsWindowStartMs = now;
    this.drsFrameCount = 0;
    this.drsHighFpsStreak = 0;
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
    this.currentPixelRatio = pixelRatio;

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
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;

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
    this.postProcessing.setEnabled(false);

    this.world.init(this.scene, this.camera);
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

    const now = performance.now();
    this.drsFrameCount = 0;
    this.drsHighFpsStreak = 0;
    this.drsWindowStartMs = now;

    const targetDpr = this.computeBasePixelRatio(this.viewportWidth, mode);
    this.applyPixelRatio(targetDpr, mode === 'bloom');
    this.renderer.shadowMap.needsUpdate = true;
  }

  public cycleFxMode(): FxMode {
    const idx = FX_MODE_ORDER.indexOf(this.fxMode);
    const next = FX_MODE_ORDER[(idx + 1) % FX_MODE_ORDER.length];
    this.setFxMode(next);
    return next;
  }

  public requestShadowUpdate(): void {
    this.renderer.shadowMap.needsUpdate = true;
  }

  public start(): void {
    if (this.isDisposed || this.animationFrameId !== null) {
      return;
    }

    const now = performance.now();
    this.lastFrameTimeMs = now;
    this.fpsWindowStartMs = now;
    this.fpsFrameCount = 0;
    this.drsWindowStartMs = now;
    this.drsFrameCount = 0;
    this.drsHighFpsStreak = 0;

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

  private getMaxDrsDpr(): number {
    const deviceDpr = window.devicePixelRatio || 1;
    return Math.min(Math.max(deviceDpr, DRS_MIN_DPR), DRS_MAX_DPR);
  }

  private computeBasePixelRatio(width: number, mode: FxMode): number {
    const deviceDpr = window.devicePixelRatio || 1;
    if (mode === '120hz') {
      const maxDrs = this.getMaxDrsDpr();
      return Math.min(maxDrs, width > 900 ? 1.25 : 1.5);
    }
    if (mode === 'ultra') {
      return width > 900 ? Math.min(deviceDpr, 1.65) : Math.min(deviceDpr, 2.0);
    }
    return width > 900 ? Math.min(deviceDpr, 1.5) : Math.min(deviceDpr, 2.0);
  }

  private applyPixelRatio(pixelRatio: number, syncPostProcessing: boolean): void {
    this.currentPixelRatio = pixelRatio;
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
    this.currentPixelRatio = pixelRatio;

    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height, false);
    this.postProcessing.setSize(width, height, pixelRatio);

    this.camera.aspect = aspect;
    this.camera.fov = this.computeFov(aspect);
    this.camera.updateProjectionMatrix();

    this.renderer.shadowMap.needsUpdate = true;
    this.world.onResize?.(aspect, pixelRatio);
  }

  private evaluateDrs(nowMs: number): void {
    const drsWindowMs = nowMs - this.drsWindowStartMs;
    if (drsWindowMs < DRS_CHECK_INTERVAL_MS) {
      return;
    }

    const frames = this.drsFrameCount;
    this.drsFrameCount = 0;
    this.drsWindowStartMs = nowMs;

    if (drsWindowMs > 1500) {
      this.drsHighFpsStreak = 0;
      return;
    }

    const windowFps = (frames * 1000) / drsWindowMs;
    const maxDrs = this.getMaxDrsDpr();
    let nextDpr = this.currentPixelRatio;

    if (windowFps < DRS_TARGET_LOW_FPS) {
      const stepDown = windowFps < 92 ? DRS_STEP * 2 : DRS_STEP;
      nextDpr = Math.max(DRS_MIN_DPR, this.currentPixelRatio - stepDown);
      nextDpr = Math.round(nextDpr / DRS_STEP) * DRS_STEP;
      this.drsHighFpsStreak = 0;
    } else if (windowFps >= DRS_TARGET_HIGH_FPS) {
      this.drsHighFpsStreak += 1;
      if (this.drsHighFpsStreak >= 2) {
        nextDpr = Math.min(maxDrs, this.currentPixelRatio + DRS_STEP);
        nextDpr = Math.round(nextDpr / DRS_STEP) * DRS_STEP;
        this.drsHighFpsStreak = 0;
      }
    } else {
      this.drsHighFpsStreak = 0;
    }

    nextDpr = THREE.MathUtils.clamp(nextDpr, DRS_MIN_DPR, maxDrs);
    if (Math.abs(nextDpr - this.currentPixelRatio) >= 0.01) {
      this.applyPixelRatio(nextDpr, false);
    }
  }

  private readonly animate = (nowMs: number): void => {
    if (this.isDisposed) {
      return;
    }

    const rawDelta = (nowMs - this.lastFrameTimeMs) / 1000;
    this.lastFrameTimeMs = nowMs;

    const deltaSeconds = Math.min(Math.max(rawDelta, 0), MAX_DELTA_SECONDS);
    this.elapsedSeconds += deltaSeconds;

    if ((this.shadowFrameParity & 1) === 0) {
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.shadowFrameParity += 1;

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

    if (this.fxMode === '120hz') {
      this.drsFrameCount += 1;
      this.evaluateDrs(nowMs);
    }

    this.animationFrameId = requestAnimationFrame(this.animate);
  };
}
