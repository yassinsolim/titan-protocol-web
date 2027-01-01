import {
  CircleGeometry, Color, Fog, Group, HemisphereLight, Mesh, MeshBasicMaterial, MeshStandardMaterial, PerspectiveCamera, PointLight,
  Scene, SpotLight, type Texture,
} from 'three';
import { Unit } from '../combat/unit.ts';
import type { Surface } from '../render/textures.ts';
import { MechModel } from './model.ts';
import { FRAMES, type Loadout } from './parts.ts';
import { Assembly, loft, plate, tube } from './shape.ts';

/** The bay where the mech is built, on a slowly turning platform. */
export class Hangar {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(34, 1, 0.5, 400);
  private model: MechModel | null = null;
  private unit: Unit | null = null;
  private readonly platform = new Group();
  private readonly surface: Surface;
  /** Turns only by hand. */
  private readonly still: boolean;
  private angle = 0.55;
  private push = 0;
  /** Drops to 0 after a change and eases back to 1: the mech settles onto the platform. */
  private settle = 1;

  constructor(surface: Surface, ground: Surface, environment: Texture | null, still: boolean) {
    const { scene } = this;
    this.surface = surface;
    this.still = still;
    scene.background = new Color(0x0d0f11);
    scene.fog = new Fog(0x0d0f11, 34, 110);
    scene.environment = environment;
    scene.environmentIntensity = 0.4;

    const floorShape = new CircleGeometry(90, 48).rotateX(-Math.PI / 2);
    const uv = floorShape.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 9, uv.getY(i) * 9);
    const floor = new Mesh(floorShape, new MeshStandardMaterial({ color: 0x5c5a56, metalness: 0.1, roughness: 0.7, ...ground }));
    floor.receiveShadow = true;
    floor.position.y = -0.9;
    scene.add(floor);

    const skins = {
      steel: new MeshStandardMaterial({ color: 0x4b5157, metalness: 0.7, roughness: 0.85, ...surface }),
      wall: new MeshStandardMaterial({ color: 0x3d4145, metalness: 0.4, roughness: 1, ...surface }),
      hazard: new MeshStandardMaterial({ color: 0xc4601d, metalness: 0.2, roughness: 1, ...surface }),
      lamp: new MeshBasicMaterial({ color: new Color(1, 0.86, 0.68).multiplyScalar(3.2) }),
      strip: new MeshBasicMaterial({ color: new Color(1, 0.4, 0.1).multiplyScalar(2) }),
    };
    this.platform.add(new Assembly<keyof typeof skins>()
      .add('steel', loft([{ y: -0.9, w: 15, d: 15, c: 4.4 }, { y: -0.2, w: 14, d: 14, c: 4.1 }, { y: 0, w: 13.4, d: 13.4, c: 3.9 }]))
      .pair('hazard', () => plate(0.5, 0.06, 9), [5.9, 0.02, 0])
      .build(skins));
    scene.add(this.platform);

    const bay = new Assembly<keyof typeof skins>();
    for (const side of [1, -1]) {
      for (let i = 0; i < 4; i++) {
        const z = -24 + i * 14;
        bay.add('steel', plate(2.2, 30, 2.6, [0.8, 1]), [side * 24, 14, z])
          .add('hazard', plate(2.5, 2.4, 2.9), [side * 24, 1, z])
          .add('strip', plate(0.25, 9, 0.3), [side * 22.8, 13, z])
          .add('steel', plate(11, 0.5, 6), [side * 18, 11.6, z]);
      }
      bay.add('wall', plate(2, 32, 90), [side * 27, 14, -4])
        .add('steel', plate(0.25, 1.3, 54), [side * 12.8, 12.6, -3])
        // Arms that hold the mech by its shoulders.
        .add('steel', tube(0.7, 0.7, 7, 10), [side * 12.5, 8.4, -5], [0, (side * Math.PI) / 2.6, 0])
        .add('hazard', plate(1.6, 1.8, 3.2), [side * 10, 8.4, -4.4], [0, side * 1.1, 0]);
    }
    bay.add('wall', plate(56, 34, 2), [0, 15, -33]);
    for (let i = 0; i < 6; i++) bay.add('steel', plate(8.2, 24, 1, [1, 1]), [-21.5 + i * 8.6, 11.5, -31.6]);
    bay.add('hazard', plate(53, 1.2, 1.2), [0, 24.4, -31]);
    for (let i = 0; i < 3; i++) {
      bay.add('steel', plate(50, 1.2, 1.2), [0, 27, -20 + i * 16]).pair('lamp', () => plate(9, 0.3, 1), [8, 26, -20 + i * 16]);
    }
    const built = bay.build(skins);
    for (const mesh of built.children) mesh.castShadow = false;
    scene.add(built);

    const key = new SpotLight(0xffe2bf, 2600, 70, 0.55, 0.5, 1.8);
    key.position.set(14, 25, 19);
    key.target.position.set(0, 5, 0);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0005;
    key.shadow.normalBias = 0.05;
    const rim = new SpotLight(0x86b8ff, 2400, 70, 0.6, 0.6, 1.8);
    rim.position.set(-16, 17, -18);
    rim.target.position.set(0, 6, 0);
    const warm = new PointLight(0xff7a30, 420, 50, 1.7);
    warm.position.set(-15, 5, 11);
    scene.add(key, key.target, rim, rim.target, warm, new HemisphereLight(0x9fb0c2, 0x4b3a2a, 0.6));
  }

  /** Rebuilds the mech on the platform from its parts. */
  fit(loadout: Loadout): void {
    this.model?.dispose();
    this.unit = Unit.mech('', 0, loadout);
    this.model = new MechModel(loadout, FRAMES[loadout.frame].muzzle, this.surface);
    this.platform.add(this.model.root);
    this.settle = 0;
  }

  /** Turns the platform by hand. */
  drag(dx: number): void {
    this.push = Math.max(-5, Math.min(5, this.push + dx * 0.02));
  }

  update(time: number, dt: number): void {
    const { camera } = this;
    this.push *= Math.exp(-3 * dt);
    this.angle += ((this.still ? 0 : 0.16) + this.push) * dt;
    this.platform.rotation.y = this.angle;
    this.settle = Math.min(1, this.settle + dt * 3.2);
    if (this.unit && this.model) {
      this.unit.pos.y = (1 - this.settle) ** 2 * 0.9;
      this.unit.pitch = this.still ? 0 : Math.sin(time * 0.6) * 0.04;
      this.model.update(this.unit, time, dt);
    }
    // The panels cover the sides, so the view is shifted to centre the mech between them.
    const wide = innerWidth > innerHeight;
    const distance = wide ? 31 : 46;
    camera.position.set(this.still ? 0 : Math.sin(time * 0.11) * 1.4, 5.4, distance);
    camera.lookAt(0, wide ? 5.2 : -3, 0);
    camera.aspect = innerWidth / innerHeight;
    if (wide) camera.setViewOffset(innerWidth, innerHeight, innerWidth * 0.025, 0, innerWidth, innerHeight);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
  }
}
