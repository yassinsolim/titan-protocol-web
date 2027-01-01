import { Color, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial } from 'three';
import type { Unit } from '../combat/unit.ts';
import type { BossBrain } from '../modes/boss.ts';
import { SeraphBrain, WING_HEIGHT, WING_SPAN } from '../modes/seraph.ts';
import type { Surface } from '../render/textures.ts';
import { Assembly, axle, loft, plate, tube } from './shape.ts';

type Skin = 'white' | 'crimson' | 'dark' | 'steel' | 'glow';
const part = () => new Assembly<Skin>();

const BLADE_ROOT = 2.4;

function makeSkins(surface: Surface) {
  const armor = (color: number, metalness: number, roughness: number) => new MeshStandardMaterial({
    color, metalness, roughness, map: surface.map, normalMap: surface.normalMap, roughnessMap: surface.roughnessMap,
  });
  return {
    white: armor(0xe9e7e2, 0.2, 0.8), crimson: armor(0xa8141f, 0.35, 0.8), dark: armor(0x24272c, 0.5, 0.9),
    steel: armor(0x7b8087, 0.9, 0.65), glow: new MeshBasicMaterial(),
  };
}

function discard(root: Group, materials: Iterable<{ dispose(): void }>): void {
  root.removeFromParent();
  root.traverse((o) => {
    if (o instanceof Mesh) o.geometry.dispose();
  });
  for (const m of materials) m.dispose();
}

/** SERAPH-X: a slim mech that hangs in the air from four swept wings, with two long heat blades. */
export class SeraphModel {
  readonly root = new Group();
  private readonly body = new Group();
  private readonly wings: Group[] = [];
  private readonly blades: Group[] = [];
  private readonly skins: ReturnType<typeof makeSkins>;
  private readonly heat = new MeshBasicMaterial();
  private overdrive = 0;
  private limp = 0;
  private lean = 0;
  private bank = 0;
  private recoil = 0;

  constructor(surface: Surface) {
    const skins = (this.skins = makeSkins(surface));
    this.root.add(this.body);
    this.body.add(part()
      // Waist, chest and collar.
      .add('dark', loft([{ y: 4.6, w: 1.6, d: 1.5 }, { y: 6.6, w: 1.3, d: 1.2 }]))
      .add('white', loft([
        { y: 6.3, w: 2.0, d: 2.0, z: 0.2 }, { y: 7.7, w: 3.7, d: 3.3, z: 0.5 }, { y: 9.1, w: 4.3, d: 3.1, z: 0.2 }, { y: 9.8, w: 2.6, d: 2, z: -0.1 },
      ]))
      .add('crimson', plate(1.5, 2.5, 0.8, [1.5, 1]), [0, 8.1, 2.05], [0.18, 0, 0])
      .add('glow', plate(0.5, 0.9, 0.3), [0, 8.2, 2.5], [0.18, 0, 0])
      .pair('crimson', () => plate(1.3, 0.5, 2.6), [1.5, 9.7, 0.1], [0, 0, -0.25])
      // Head with a tall crest.
      .add('white', loft([{ y: 10.1, w: 1.0, d: 1.2, z: 0.3 }, { y: 10.9, w: 1.35, d: 1.7, z: 0.35 }, { y: 11.7, w: 0.8, d: 1.2, z: 0.05 }]))
      .add('glow', plate(1.12, 0.17, 0.3), [0, 10.95, 1.14])
      .add('crimson', plate(0.22, 2.1, 1.0, [0.6, 0.4]), [0, 12.2, -0.2], [-0.45, 0, 0])
      .pair('white', () => plate(0.16, 1.7, 0.5, [0.7, 0.3]), [0.66, 11.9, 0], [-0.5, 0, -0.4])
      // Shoulders and arms that end in cannons.
      .pair('steel', () => axle(0.65, 1.6), [2.7, 8.9, 0])
      .pair('white', () => loft([{ y: -1.3, w: 1.5, d: 2.0 }, { y: 0.2, w: 2.5, d: 2.9 }, { y: 1.3, w: 1.5, d: 1.9 }]), [3.7, 9, 0], [0, 0, -0.28])
      .pair('crimson', () => plate(0.4, 2.3, 2.2, [1, 0.6]), [4.9, 9.2, 0], [0, 0, -0.28])
      .pair('dark', () => plate(0.9, 2.6, 1), [4.2, 7.2, 0.2], [-0.2, 0, 0.1])
      .pair('white', () => plate(1.5, 1.6, 3.8, [0.8, 0.9]), [4.7, 6.1, 1.9])
      .pair('steel', () => tube(0.4, 0.5, 2.2, 12), [4.7, 6.1, 4.4])
      .pair('glow', () => tube(0.28, 0.28, 0.2, 12), [4.7, 6.1, 5.55])
      // Hips, skirt and long legs that trail.
      .add('white', loft([{ y: 3.7, w: 1.5, d: 1.5 }, { y: 4.9, w: 2.7, d: 2.2 }]))
      .pair('crimson', () => plate(0.5, 2.4, 2.1, [1, 0.7]), [1.7, 4.0, -0.1], [0.1, 0, 0.35])
      .pair('dark', () => plate(0.9, 2.8, 1.1), [1.0, 3.0, -0.2], [0.3, 0, 0.08])
      .pair('white', () => loft([
        { y: -3.9, w: 0.35, d: 0.7, z: -0.6 }, { y: -2, w: 1.0, d: 1.2, z: -0.3 }, { y: 0.3, w: 1.5, d: 1.9 }, { y: 1.3, w: 0.8, d: 0.9, z: 0.5 },
      ]), [1.15, 1.9, -0.8], [0.42, 0, 0.04])
      .pair('crimson', () => plate(0.9, 1.1, 0.5, [0.8, 1]), [1.15, 2.3, 0.3], [0.3, 0, 0])
      // Thruster pack.
      .add('dark', plate(3, 2.8, 1.8, [1.2, 0.9]), [0, 8.3, -2])
      .pair('steel', () => tube(0.75, 0.5, 1.7, 14), [1, 7.2, -3.1], [-0.5, 0, 0])
      .pair('glow', () => tube(0.42, 0.42, 0.2, 14), [1, 6.75, -3.9], [-0.5, 0, 0])
      .build(skins));

    for (const side of [1, -1] as const) {
      for (const upper of [true, false]) {
        const long = upper ? 10.5 : 7.5;
        const feathers = part().add('steel', axle(0.5, 1.2), [0.3, 0, 0]);
        // Three plates fanned out from one root, each behind the one before.
        for (let i = 0; i < 3; i++) {
          const length = long * (1 - i * 0.2);
          const turn = -0.16 * i;
          feathers
            .add(i === 1 ? 'crimson' : 'white', plate(0.28, length, 1.9, [0.7, 0.3]), [0, length / 2, -i * 1.15], [turn, 0, 0])
            .add('glow', plate(0.1, length * 0.55, 0.16), [0.17, length * 0.45, -i * 1.15 + 0.1], [turn, 0, 0]);
        }
        const wing = feathers.build(skins);
        wing.position.set(side * 1.3, upper ? 9.2 : 7.4, -2.4);
        wing.userData = { side, out: upper ? 0.95 : 1.95 };
        this.wings.push(wing);
        this.body.add(wing);
      }
      const reach = WING_SPAN - BLADE_ROOT;
      const blade = new Assembly<'heat'>()
        .add('heat', plate(0.45, reach, 1.5, [0.5, 0.25]), [0, BLADE_ROOT + reach / 2, 0])
        .build({ heat: this.heat });
      blade.traverse((o) => {
        o.castShadow = o.receiveShadow = false;
      });
      // The blade points along its own Y, so it lies flat first and then turns around the mech.
      const turn = new Group();
      blade.rotation.set(0, 0, (-side * Math.PI) / 2);
      turn.add(blade);
      turn.position.y = WING_HEIGHT;
      turn.userData = { side };
      this.blades.push(turn);
      this.root.add(turn);
    }
  }

  kick(): void {
    this.recoil = 1;
  }

  update(u: Unit, brain: BossBrain | null, time: number, dt: number): void {
    const ease = (rate: number) => 1 - Math.exp(-rate * dt);
    const seraph = brain instanceof SeraphBrain ? brain : null;
    const limp = !u.alive ? 1.6 : u.stunned ? 1 : 0;
    this.limp += (limp - this.limp) * ease(u.alive ? 6 : 1.5);
    this.overdrive += ((brain?.phase === 2 ? 1 : 0) - this.overdrive) * ease(1.6);
    this.recoil *= Math.exp(-10 * dt);
    // Leans into where it flies.
    const vx = u.vel.x + u.burst.x;
    const vz = u.vel.z + u.burst.z;
    const ahead = vx * Math.sin(u.yaw) + vz * Math.cos(u.yaw);
    const aside = vx * Math.cos(u.yaw) - vz * Math.sin(u.yaw);
    const clamp = (v: number, most: number) => Math.max(-most, Math.min(most, v));
    this.lean += (clamp(ahead * 0.011, 1) - this.lean) * ease(7);
    this.bank += (clamp(aside * 0.009, 0.75) - this.bank) * ease(8);

    this.root.position.copy(u.pos);
    this.root.rotation.y = u.yaw;
    const shake = brain?.action === 'overdrive' || (u.stunned && u.alive) ? 0.14 : 0;
    // Turns around the chest, not the feet.
    this.body.position.set(Math.sin(time * 61) * shake, 7.5, Math.cos(time * 53) * shake - this.recoil * 0.5);
    this.body.rotation.set(this.lean + this.limp * 0.55, 0, -this.bank + this.limp * 0.3);
    for (const o of this.body.children) if (!this.wings.includes(o as Group)) o.position.y = -7.5;

    const blades = seraph?.blades ?? 0;
    const beat = Math.sin(time * 2.1) * 0.05;
    for (const wing of this.wings) {
      const { side, out } = wing.userData as { side: number; out: number };
      const upper = out < 1.5;
      wing.position.y = (upper ? 9.2 : 7.4) - 7.5;
      const spread = out + (upper ? 1 : -1) * (this.limp * 0.5 + blades * 0.3 - this.overdrive * 0.18) + beat;
      wing.rotation.set(-0.35 - blades * 0.45 - Math.abs(this.lean) * 0.3, 0, -side * spread, 'ZYX');
    }
    for (const blade of this.blades) {
      const { side } = blade.userData as { side: number };
      blade.visible = blades > 0.03;
      blade.scale.setScalar(Math.max(0.01, blades));
      blade.rotation.y = -side * (seraph?.swing ?? 0);
    }

    const pulse = !u.alive ? 0.03 : u.stunned ? 0.25 + Math.abs(Math.sin(time * 33)) : 1;
    const { glow } = this.skins;
    glow.color.setRGB(1, 0.16 - this.overdrive * 0.08, 0.12 - this.overdrive * 0.06)
      .multiplyScalar(pulse * (3 + this.overdrive * (3.5 + Math.sin(time * 9) * 1.5)));
    this.heat.color.setRGB(6.5, 1.5, 0.7).multiplyScalar(0.8 + 0.2 * Math.sin(time * 47));
  }

  dispose(): void {
    discard(this.root, [...Object.values(this.skins), this.heat]);
  }
}

/** One of the laser funnels: a dart with a lens that lights up while it aims. */
export class FunnelModel {
  readonly root = new Group();
  private readonly skins: ReturnType<typeof makeSkins>;
  private readonly cold = new Color(1.6, 0.2, 0.15);
  private recoil = 0;

  constructor(surface: Surface) {
    this.skins = makeSkins(surface);
    const body = part()
      .add('white', plate(0.9, 3.4, 1.1, [0.55, 0.6]), [0, 0, 0], [Math.PI / 2, 0, 0])
      .add('dark', tube(0.34, 0.42, 1.1, 10), [0, 0, 1.9])
      .add('glow', tube(0.27, 0.27, 0.15, 10), [0, 0, 2.5])
      .pair('crimson', () => plate(0.16, 2.5, 1.2, [0.8, 0.35]), [0.95, 0.35, -0.6], [-0.7, 0, -0.95])
      .pair('white', () => plate(0.16, 1.7, 0.9, [0.8, 0.35]), [0.7, -0.45, -0.7], [-0.7, 0, -2.2])
      .add('glow', plate(0.5, 0.3, 0.15), [0, 0, -1.75])
      .build(this.skins);
    this.root.add(body);
  }

  kick(): void {
    this.recoil = 1;
  }

  update(u: Unit, _time: number, dt: number): void {
    this.recoil *= Math.exp(-8 * dt);
    this.root.visible = u.alive || u.wreck < 0.25;
    u.centre(this.root.position);
    this.root.rotation.set(-u.pitch, u.yaw, 0, 'YXZ');
    this.root.translateZ(-this.recoil * 1.4);
    this.skins.glow.color.copy(this.cold).multiplyScalar(1 + u.glare * 5);
  }

  dispose(): void {
    discard(this.root, Object.values(this.skins));
  }
}
