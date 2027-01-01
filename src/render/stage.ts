import { ACESFilmicToneMapping, HalfFloatType, PCFShadowMap, PerspectiveCamera, Scene, Vector2, WebGLRenderer, WebGLRenderTarget, type Camera } from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

const SCALES = [1, 0.8, 0.65, 0.5];
const SLOW = 52;

/** Renderer with bloom, which lowers its resolution when the machine cannot keep up. */
export class Stage {
  readonly renderer: WebGLRenderer;
  /** Frames per second over the last half second. */
  fps = 60;
  private readonly composer: EffectComposer;
  private readonly pass: RenderPass;
  private readonly bloom: UnrealBloomPass;
  private frames = 0;
  private window = 0;
  private slow = 0;
  private level = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.composer = new EffectComposer(this.renderer, new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4 }));
    this.pass = new RenderPass(new Scene(), new PerspectiveCamera());
    this.bloom = new UnrealBloomPass(new Vector2(1, 1), 0.42, 0.55, 1);
    this.composer.addPass(this.pass);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
  }

  show(scene: Scene, camera: Camera): void {
    this.pass.scene = scene;
    this.pass.camera = camera;
  }

  resize(): void {
    const ratio = Math.min(devicePixelRatio, 2) * SCALES[this.level]!;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(innerWidth, innerHeight, false);
    this.composer.setPixelRatio(ratio);
    this.composer.setSize(innerWidth, innerHeight);
  }

  /** Compiles the materials of a scene, hidden objects included, so that their first use does not stutter. */
  warm(scene: Scene, camera: Camera): void {
    // Materials drawn into the composer's target need other programs than those drawn to the screen.
    this.renderer.setRenderTarget(this.composer.renderTarget1);
    this.renderer.compile(scene, camera);
    this.renderer.setRenderTarget(null);
  }

  render(): void {
    this.composer.render();
  }

  /** Counts a frame that took `seconds` and adapts the resolution after two slow seconds in a row. */
  measure(seconds: number): void {
    this.frames++;
    this.window += seconds;
    if (this.window < 0.5) return;
    this.fps = Math.round(this.frames / this.window);
    this.slow = this.fps < SLOW ? this.slow + this.window : 0;
    this.frames = this.window = 0;
    if (this.slow < 2 || this.level === SCALES.length - 1) return;
    this.level++;
    this.slow = 0;
    this.resize();
  }
}
