import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

export interface PostProcessingOptions {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  width: number;
  height: number;
  pixelRatio: number;
}

export class PostProcessingPipeline {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;

  private readonly renderTarget: THREE.WebGLRenderTarget;
  private readonly composer: EffectComposer;
  private readonly renderPass: RenderPass;
  private readonly bloomPass: UnrealBloomPass;
  private readonly outputPass: OutputPass;

  private enabledValue = false;

  constructor(options: PostProcessingOptions) {
    this.renderer = options.renderer;
    this.scene = options.scene;
    this.camera = options.camera;

    const safeW = Math.max(32, options.width);
    const safeH = Math.max(32, options.height);
    const bloomPixelRatio = this.computeBloomPixelRatio(options.pixelRatio);

    this.renderTarget = new THREE.WebGLRenderTarget(
      Math.max(32, Math.floor(safeW * bloomPixelRatio)),
      Math.max(32, Math.floor(safeH * bloomPixelRatio)),
      {
        type: THREE.HalfFloatType,
        samples: 0,
      },
    );
    this.renderTarget.texture.name = 'TengahComposerTarget';

    this.composer = new EffectComposer(this.renderer, this.renderTarget);
    this.composer.setPixelRatio(bloomPixelRatio);
    this.composer.setSize(safeW, safeH);

    this.renderPass = new RenderPass(this.scene, this.camera);
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(safeW, safeH),
      0.34,
      0.42,
      0.82,
    );
    this.outputPass = new OutputPass();

    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.outputPass);
  }

  public setEnabled(enabled: boolean): void {
    this.enabledValue = enabled;
  }

  public isEnabled(): boolean {
    return this.enabledValue;
  }

  public setSize(width: number, height: number, pixelRatio: number): void {
    const safeW = Math.max(32, width);
    const safeH = Math.max(32, height);
    const bloomPixelRatio = this.computeBloomPixelRatio(pixelRatio);
    this.composer.setPixelRatio(bloomPixelRatio);
    this.composer.setSize(safeW, safeH);
  }

  public render(): void {
    if (this.enabledValue) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  public dispose(): void {
    this.renderPass.dispose();
    this.bloomPass.dispose();
    this.outputPass.dispose();
    this.composer.dispose();
    this.renderTarget.dispose();
  }

  private computeBloomPixelRatio(rendererPixelRatio: number): number {
    return Math.min(rendererPixelRatio * 0.5, 1.0);
  }
}
