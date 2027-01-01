import { Vector3 } from 'three';
import { angleBetween, turnToward } from '../combat/geometry.ts';
import { Unit } from '../combat/unit.ts';
import type { World } from '../combat/world.ts';
import { BossBrain, weightedPick, type Line, type Timing } from './boss.ts';

export type GoliathAttack = 'sweep' | 'stomp' | 'salvo' | 'cannon';

const TIMINGS: Record<GoliathAttack, Timing> = {
  sweep: { windup: 1.15, active: 2.3, rest: 1.1 },
  stomp: { windup: 1.05, active: 0.5, rest: 1.0 },
  salvo: { windup: 0.7, active: 1.3, rest: 1.3 },
  cannon: { windup: 0.5, active: 1.9, rest: 0.8 },
};
/** Half the angle a sweeping beam covers. */
export const SWEEP_HALF = 0.95;

export function goliathTiming(attack: GoliathAttack, phase: 1 | 2): Timing {
  const t = TIMINGS[attack];
  return phase === 1 ? t : { windup: t.windup * 0.75, active: t.active * (attack === 'stomp' ? 2 : 1), rest: t.rest * 0.45 };
}

/** The attack that suits the distance comes most often. */
export function pickGoliathAttack(last: GoliathAttack | null, distance: number, roll: number): GoliathAttack {
  const near = distance < 45;
  return weightedPick({ sweep: 3, stomp: near ? 5 : 2, salvo: near ? 1 : 3, cannon: near ? 1 : 3 }, last, roll);
}

/** Height of the beam emitter above the ground. */
export const EYE_HEIGHT = 17;

export function goliath(armorScale = 1): Unit {
  return Unit.boss('GOLIATH-09', 1, {
    armor: 68000, energy: 1, regen: 0, speed: 10, weight: 940, stability: 5600, load: 0,
  }, { radius: 9.5, height: 25, muzzle: { x: 9.5, y: 14.5, z: 9 }, dashSpeed: 0, dashCost: 0, evade: 0 }, armorScale);
}

const from = new Vector3();
const to = new Vector3();
const dir = new Vector3();

export class GoliathBrain extends BossBrain<GoliathAttack> {
  private sweepFrom = 0;
  private sweepDown = 0;
  private sweepDirection: 1 | -1 = 1;
  private beamTick = 0;

  protected timingOf(attack: GoliathAttack): Timing {
    return goliathTiming(attack, this.phase);
  }

  protected pick(distance: number, roll: number): GoliathAttack {
    return pickGoliathAttack(this.last, distance, roll);
  }

  protected prepare(world: World, attack: GoliathAttack, t: Unit, distance: number): void {
    if (attack !== 'sweep') return;
    this.sweepDirection = world.random() < 0.5 ? 1 : -1;
    this.sweepFrom = Math.atan2(t.pos.x - this.unit.pos.x, t.pos.z - this.unit.pos.z);
    // Crosses the target's distance at knee height, so a jump clears it.
    this.sweepDown = (EYE_HEIGHT - 3.5) / Math.max(20, distance);
    this.beamTick = 0;
  }

  protected windUp(_world: World, attack: GoliathAttack, t: Unit, dt: number): void {
    if (attack !== 'sweep') this.face(t, dt);
  }

  protected strike(world: World, attack: GoliathAttack, time: number, t: Unit, dt: number): void {
    this[attack](world, time, t, dt);
  }

  private face(t: Unit, dt: number): void {
    const u = this.unit;
    u.yaw = turnToward(u.yaw, Math.atan2(t.pos.x - u.pos.x, t.pos.z - u.pos.z), (this.phase === 2 ? 1.5 : 1) * dt);
  }

  protected roam(_world: World, t: Unit, distance: number, dt: number): void {
    const u = this.unit;
    this.face(t, dt);
    u.legYaw = turnToward(u.legYaw, u.yaw, 0.7 * dt);
    if (distance < 30) return;
    const pace = this.phase === 2 ? 16 : 10;
    u.pos.x += Math.sin(u.legYaw) * pace * dt;
    u.pos.z += Math.cos(u.legYaw) * pace * dt;
    u.stride += dt * pace * 0.055;
  }

  guides(): Line[] {
    if (this.action !== 'sweep' || !this.warning) return [];
    const { pos } = this.unit;
    return this.sweepHeadings(0).map((heading) => {
      const x = Math.sin(heading);
      const z = Math.cos(heading);
      return {
        from: new Vector3(pos.x + x * 9, EYE_HEIGHT, pos.z + z * 9), to: new Vector3(pos.x + x * 130, 2, pos.z + z * 130),
        width: 0.12 + 0.22 * (this.clock / this.timing.windup),
      };
    });
  }

  /** Headings of the sweeping beams at a share of the sweep: a second one crosses the other way in overdrive. */
  sweepHeadings(share: number): number[] {
    const offset = (share * 2 - 1) * SWEEP_HALF * this.sweepDirection;
    return this.phase === 2 ? [this.sweepFrom + offset, this.sweepFrom - offset] : [this.sweepFrom + offset];
  }

  private sweep(world: World, time: number, _t: Unit, dt: number): void {
    const u = this.unit;
    const headings = this.sweepHeadings(time / this.timing.active);
    u.yaw += angleBetween(u.yaw, headings[0]!) * Math.min(1, 6 * dt);
    this.beamTick += dt;
    const hit = this.beamTick >= 0.08;
    if (hit) this.beamTick = 0;
    for (const heading of headings) {
      from.set(u.pos.x + Math.sin(heading) * 9, EYE_HEIGHT, u.pos.z + Math.cos(heading) * 9);
      dir.set(Math.sin(heading), -this.sweepDown, Math.cos(heading));
      to.copy(from).addScaledVector(dir, Math.min(220, EYE_HEIGHT / this.sweepDown));
      if (hit) world.burn(u, from, to, 170, 80, 2);
      else {
        const block = world.firstHit(from, to, u.team, 0.3);
        if (block) to.lerpVectors(from, to, block.t);
      }
      this.beams.push({ from: from.clone(), to: to.clone(), width: 2.6 });
    }
  }

  private stomp(world: World, time: number): void {
    const due = time > 0.55 && this.phase === 2 ? 2 : 1;
    while (this.done < due) {
      this.done++;
      const pos = this.unit.pos.clone();
      world.rings.push({ owner: this.unit, pos, radius: 8, speed: this.phase === 2 ? 66 : 54, hit: new Set() });
      world.events.push({ type: 'ring', at: pos.clone() });
    }
  }

  private salvo(world: World, time: number, t: Unit): void {
    const total = this.phase === 2 ? 20 : 12;
    const due = Math.min(total, Math.floor((time / 1.1) * total) + 1);
    const u = this.unit;
    while (this.done < due) {
      const side = this.done % 2 ? 1 : -1;
      from.set(
        u.pos.x + Math.cos(u.yaw) * side * 7 - Math.sin(u.yaw) * 4, 24,
        u.pos.z - Math.sin(u.yaw) * side * 7 - Math.cos(u.yaw) * 4,
      );
      world.launchMissile(u, from, this.done, t);
      this.done++;
    }
  }

  private cannon(world: World, time: number, t: Unit, dt: number): void {
    const u = this.unit;
    this.face(t, dt);
    const due = Math.floor(time * (this.phase === 2 ? 9 : 6)) + 1;
    while (this.done < due) {
      const side = this.done % 2 ? 1 : -1;
      u.muzzle(side, from);
      t.centre(to).addScaledVector(t.vel, (from.distanceTo(to) / 150) * (0.5 + world.random() * 0.6));
      dir.copy(to).sub(from).normalize();
      world.fireProjectile(u, 'cannon', from, dir.multiplyScalar(150), {
        damage: 170, impact: 90, splash: 4, siege: 2, radius: 1, life: 2,
      });
      world.events.push({ type: 'shot', unit: u, weapon: 'cannon', side, from: from.clone(), to: from.clone() });
      this.done++;
    }
  }
}
