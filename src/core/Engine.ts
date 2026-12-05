import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export interface WorldScene {
  init(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void;
  update(deltaSeconds: number, elapsedSeconds: number): void;
  dispose(): void;
}

export interface EngineOptions {
  container: HTMLElement;
  world: WorldScene;
  onFps?: (fps: number) => void;
}

const MIN_CAMERA_HEIGHT = 1.8;
const MAX_DELTA_SECONDS = 0.1;
const FPS_SAMPLE_INTERVAL_MS = 250;

export class Engine {
  private readonly container: HTMLElement;
  private readonly world: WorldScene;
  private readonly onFps?: (fps: number) => void;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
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

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
      stencil: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();

    const width = this.container.clientWidth || window.innerWidth || 1;
    const height = this.container.clientHeight || window.innerHeight || 1;
    const aspect = width / height;

    this.camera = new THREE.PerspectiveCamera(this.computeFov(aspect), aspect, 0.5, 450);
    this.camera.position.set(27, 13.5, 34);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, 4.2, 0);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.enablePan = false;
    this.controls.rotateSpeed = 0.65;
    this.controls.zoomSpeed = 0.85;
    this.controls.minDistance = 14;
    this.controls.maxDistance = 76;
    this.controls.minPolarAngle = 0.22;
    this.controls.maxPolarAngle = Math.PI * 0.47;
    this.controls.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_PAN,
    };
    this.controls.update();

    this.world.init(this.scene, this.camera);
    this.handleResize();

    this.resizeObserver = new ResizeObserver(this.boundHandleResize);
    this.resizeObserver.observe(this.container);
    window.addEventListener('resize', this.boundHandleResize, { passive: true });
    window.addEventListener('orientationchange', this.boundHandleResize, { passive: true });
    window.visualViewport?.addEventListener('resize', this.boundHandleResize, { passive: true });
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
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private computeFov(aspect: number): number {
    if (aspect < 0.72) {
      return 58;
    }
    if (aspect < 1.0) {
      return 52;
    }
    return 46;
  }

  private handleResize(): void {
    if (this.isDisposed) {
      return;
    }

    const width = Math.max(1, this.container.clientWidth || window.innerWidth);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight);
    const aspect = width / height;

    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);

    this.camera.aspect = aspect;
    this.camera.fov = this.computeFov(aspect);
    this.camera.updateProjectionMatrix();
  }

  private readonly animate = (nowMs: number): void => {
    if (this.isDisposed) {
      return;
    }

    const rawDelta = (nowMs - this.lastFrameTimeMs) / 1000;
    this.lastFrameTimeMs = nowMs;

    const deltaSeconds = Math.min(Math.max(rawDelta, 0), MAX_DELTA_SECONDS);
    this.elapsedSeconds += deltaSeconds;

    this.controls.update();
    if (this.camera.position.y < MIN_CAMERA_HEIGHT) {
      this.camera.position.y = MIN_CAMERA_HEIGHT;
    }

    this.world.update(deltaSeconds, this.elapsedSeconds);
    this.renderer.render(this.scene, this.camera);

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
