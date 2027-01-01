import { Color, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, type Object3D } from 'three';
import type { Unit } from '../combat/unit.ts';
import type { BossBrain } from '../modes/boss.ts';
import { EYE_HEIGHT } from '../modes/goliath.ts';
import type { Surface } from '../render/textures.ts';
import { Assembly, axle, loft, plate, solveLeg, tube } from './shape.ts';

type Skin = 'hull' | 'dark' | 'steel' | 'hazard' | 'eye' | 'vent';
const part = () => new Assembly<Skin>();

const HIP_Y = 13;
const HIP_OUT = 5.2;
const UPPER = 8.6;
const LOWER = 14.2;
const ANKLE = 1.3;
/** How far the feet stand from the hips. */
const SPREAD = 9.2;
const TORSO_Y = 13.4;

interface Leg {
  swing: Group;
  hip: Object3D;
  knee: Object3D;
  foot: Object3D;
  phase: number;
  front: boolean;
}

/** GOLIATH-09: a walking gun platform on four legs, with a turret that turns on its own. */
export class GoliathModel {
  readonly root = new Group();
  private readonly base = new Group();
  private readonly turret = new Group();
  private readonly guns = new Group();
  private readonly legs: Leg[] = [];
  private readonly hull: MeshStandardMaterial[];
  private readonly eye = new MeshBasicMaterial();
  private readonly vent = new MeshBasicMaterial();
  private raise = 0;
  private sag = 0;
  private heat = 0;
  private recoil = 0;

  constructor(surface: Surface) {
    const armor = (color: number, metalness: number, roughness: number) => new MeshStandardMaterial({
      color, metalness, roughness, map: surface.map, normalMap: surface.normalMap, roughnessMap: surface.roughnessMap,
    });
    const skins = {
      hull: armor(0x8d8878, 0.3, 1), dark: armor(0x2c3033, 0.5, 0.95), steel: armor(0x6d7276, 0.9, 0.7),
      hazard: armor(0xc8571b, 0.25, 0.95), eye: this.eye, vent: this.vent,
    };
    this.hull = [skins.hull, skins.dark, skins.steel, skins.hazard];
    this.root.add(this.base, this.turret);

    this.base.add(part()
      .add('dark', loft([
        { y: 9.4, w: 6, d: 6, c: 2 }, { y: 10.8, w: 11, d: 11, c: 3.4 }, { y: 13.2, w: 12.4, d: 12.4, c: 3.8 }, { y: 14.2, w: 9, d: 9, c: 2.6 },
      ]))
      .add('hull', loft([{ y: 10.9, w: 11.8, d: 11.8, c: 3.7 }, { y: 12.4, w: 13.2, d: 13.2, c: 4.1 }, { y: 12.9, w: 12.6, d: 12.6, c: 4 }]))
      .add('vent', loft([{ y: 8.9, w: 3.2, d: 3.2 }, { y: 9.45, w: 4.2, d: 4.2 }]))
      .build(skins));

    for (let i = 0; i < 4; i++) {
      const angle = Math.PI / 4 + (i * Math.PI) / 2;
      const swing = new Group();
      swing.rotation.y = angle;
      const hip = part()
        .add('steel', axle(1.5, 3.8))
        .add('dark', plate(1.8, UPPER, 2.1), [0, -UPPER / 2, 0])
        .add('hull', loft([
          { y: -UPPER * 0.95, w: 2.6, d: 2.4 }, { y: -UPPER * 0.45, w: 3.5, d: 3.3, z: 0.3 }, { y: -0.4, w: 3.0, d: 2.8, z: 0.2 },
        ]))
        .add('hazard', plate(3.6, 0.8, 3.4), [0, -UPPER * 0.5, 0.3])
        .build(skins);
      const knee = part()
        .add('steel', axle(1.35, 3.4))
        .add('dark', plate(1.4, LOWER, 1.6), [0, -LOWER / 2, 0])
        .add('hull', loft([
          { y: -LOWER * 0.93, w: 2.0, d: 1.9 }, { y: -LOWER * 0.5, w: 2.9, d: 2.7, z: 0.35 }, { y: -0.8, w: 2.7, d: 2.3, z: 0.6 }, { y: 1.3, w: 1.5, d: 1.1, z: 1.0 },
        ]))
        .pair('steel', () => tube(0.28, 0.28, LOWER * 0.6, 8), [0.75, -LOWER * 0.45, -1.3], [Math.PI / 2, 0, 0])
        .build(skins);
      const foot = part()
        .add('steel', axle(0.9, 2.4))
        .add('dark', loft([{ y: -ANKLE, w: 5.2, d: 5.6, c: 1.6 }, { y: -ANKLE * 0.5, w: 4.8, d: 5.2, c: 1.5 }, { y: 0.5, w: 1.9, d: 2.0 }]))
        .pair('hazard', () => plate(1.0, 0.7, 2.6, [0.8, 0.7]), [1.5, -0.55, 1.7], [0.12, 0.3, 0])
        .build(skins);
      hip.position.set(0, HIP_Y, HIP_OUT);
      knee.position.y = -UPPER;
      foot.position.y = -LOWER;
      knee.add(foot);
      hip.add(knee);
      swing.add(hip);
      this.base.add(swing);
      this.legs.push({ swing, hip, knee, foot, phase: i % 2 ? 0.5 : 0, front: Math.cos(angle) > 0 });
    }

    const eyeY = EYE_HEIGHT - TORSO_Y;
    this.turret.position.y = TORSO_Y;
    this.turret.add(part()
      .add('steel', loft([{ y: 0, w: 7, d: 7, c: 2 }, { y: 1, w: 7, d: 7, c: 2 }]))
      .add('hull', loft([
        { y: 0.9, w: 8.4, d: 10, c: 2.2 }, { y: 3.2, w: 11, d: 13.6, c: 3, z: 0.4 }, { y: 6.4, w: 10.2, d: 11.5, c: 2.8, z: -0.4 },
        { y: 8.4, w: 6.8, d: 7, c: 1.8, z: -1.4 },
      ]))
      .add('dark', loft([{ y: 1.6, w: 4.4, d: 3, z: 6.6 }, { y: 3.6, w: 5.2, d: 3.8, z: 7.1 }, { y: 5.4, w: 3.6, d: 2.4, z: 6.0 }]))
      .add('steel', tube(1.15, 1.3, 1.2, 16), [0, eyeY, 8.6])
      .add('eye', tube(0.85, 0.85, 0.3, 20), [0, eyeY, 9.15])
      .pair('eye', () => plate(1.5, 0.2, 0.2), [2.9, 4.6, 6.8], [0, 0.5, 0.18])
      .pair('hazard', () => plate(0.5, 2.6, 7, [1, 0.8]), [5.6, 4.2, -0.6], [0, 0, 0.12])
      .pair('dark', () => plate(3.6, 3.6, 5.2), [6.6, 8.2, -3.2], [-0.35, 0, -0.1])
      .pair('steel', () => plate(1.6, 2.6, 2.4), [5.4, 6.2, -2.6])
      .pair('vent', () => tube(0.62, 0.62, 0.4, 10), [1.9, 9.6, -3.6], [-1.2, 0, 0])
      .pair('steel', () => tube(0.8, 0.95, 3.2, 12), [1.9, 8.6, -3.4], [-1.2, 0, 0])
      .pair('vent', () => plate(0.3, 1.2, 4), [5.75, 2.5, -1], [0, 0, -0.1])
      .add('vent', plate(4.4, 1.6, 0.3), [0, 3.4, -6.5])
      .build(skins));
    for (const side of [1, -1]) {
      const cells = part();
      for (let i = 0; i < 12; i++) {
        cells.add('hazard', tube(0.34, 0.34, 0.3, 8), [((i % 4) - 1.5) * 0.8, (Math.floor(i / 4) - 1) * 0.95, 0]);
      }
      const rack = cells.build(skins);
      rack.position.set(side * 6.6, 9.1, -0.65);
      rack.rotation.x = -0.35;
      this.turret.add(rack);
    }
    this.guns.add(part()
      .pair('steel', () => axle(1.5, 3), [7.6, 0, 0])
      .pair('hull', () => plate(3, 3.2, 5, [0.85, 0.9]), [9.5, 0, 0.4])
      .pair('dark', () => tube(0.75, 0.9, 7, 14), [9.5, 0.1, 5.4])
      .pair('steel', () => tube(1.0, 1.0, 1.1, 14), [9.5, 0.1, 8.5])
      .pair('hazard', () => plate(3.2, 0.5, 2.2), [9.5, 1.7, 0.2])
      .build(skins));
    this.guns.position.y = 1.2;
    this.turret.add(this.guns);
  }

  kick(): void {
    this.recoil = 1;
  }

  update(u: Unit, brain: BossBrain | null, time: number, dt: number): void {
    const ease = (rate: number) => 1 - Math.exp(-rate * dt);
    const action = brain?.action;
    const winding = brain?.warning ? brain.clock / brain.timing.windup : 0;
    this.raise += ((action === 'stomp' && winding > 0 ? 1 : 0) - this.raise) * ease(winding > 0 ? 7 : 26);
    this.sag += ((!u.alive ? 1.5 : u.stunned ? 1 : 0) - this.sag) * ease(u.alive ? 7 : 1.1);
    this.recoil *= Math.exp(-9 * dt);
    const overdrive = brain?.phase === 2 ? 1 : 0;
    this.heat += (overdrive - this.heat) * ease(1.6);

    this.root.position.copy(u.pos);
    const shake = action === 'overdrive' || (u.stunned && u.alive) ? 0.16 : 0;
    this.root.position.x += Math.sin(time * 61) * shake;
    this.root.position.z += Math.cos(time * 53) * shake;
    const drop = this.sag * 4.2 - this.raise * 0.9;
    this.base.position.y = -drop;
    this.base.rotation.set(-this.raise * 0.1, u.legYaw, 0, 'YXZ');
    for (const leg of this.legs) {
      const p = (u.stride + leg.phase) % 1;
      const step = p < 0.6 ? 1 - (p / 0.6) * 2 : ((p - 0.6) / 0.4) * 2 - 1;
      const lift = p < 0.6 ? 0 : Math.sin(((p - 0.6) / 0.4) * Math.PI) * 2.6;
      const reach = Math.cos(leg.swing.rotation.y) * step * 1.7;
      const up = lift + (leg.front ? this.raise * 7.5 : 0);
      const { hip, knee, foot } = solveLeg(UPPER, LOWER, -(HIP_Y - drop - ANKLE) + up, SPREAD + reach + this.sag * 1.6, -1);
      leg.hip.rotation.x = hip;
      leg.knee.rotation.x = knee;
      leg.foot.rotation.x = foot;
    }
    this.turret.position.y = TORSO_Y - drop + Math.sin(time * 1.3) * 0.12 * (1 - Math.min(1, this.sag));
    this.turret.rotation.set(this.sag * 0.16 - this.raise * 0.12, u.yaw, Math.sin(u.stride * Math.PI * 2) * 0.025, 'YXZ');
    this.guns.position.z = -this.recoil * 1.1;

    const aim = action === 'sweep' ? 1 : 0;
    const pulse = u.alive ? (u.stunned ? 0.25 + Math.abs(Math.sin(time * 33)) : 1) : 0.02;
    this.eye.color.setRGB(1, 0.09, 0.06).multiplyScalar(pulse * (2.6 + aim * winding * 9 + this.heat * 1.5));
    const glow = new Color(1, 0.3, 0.06).lerp(new Color(1, 0.06, 0.04), this.heat);
    this.vent.color.copy(glow).multiplyScalar(pulse * (1.1 + this.heat * (2.6 + Math.sin(time * 9))));
  }

  dispose(): void {
    this.root.removeFromParent();
    this.root.traverse((o) => {
      if (o instanceof Mesh) o.geometry.dispose();
    });
    for (const m of [...this.hull, this.eye, this.vent]) m.dispose();
  }
}
