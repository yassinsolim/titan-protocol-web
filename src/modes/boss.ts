import { Vector3 } from 'three';
import { angleBetween, turnToward } from '../combat/geometry.ts';
import { Unit } from '../combat/unit.ts';
import type { World } from '../combat/world.ts';

export type BossAction = 'stalk' | 'sweep' | 'stomp' | 'salvo' | 'cannon' | 'overdrive' | 'down';
export type BossAttack = 'sweep' | 'stomp' | 'salvo' | 'cannon';

interface Timing {
  /** Warning before the attack, in seconds. */
  windup: number;
  active: number;
  /** Seconds of walking afterwards. */
  rest: number;
}

const TIMINGS: Record<BossAttack, Timing> = {
  sweep: { windup: 1.15, active: 2.3, rest: 1.1 },
  stomp: { windup: 1.05, active: 0.5, rest: 1.0 },
  salvo: { windup: 0.7, active: 1.3, rest: 1.3 },
  cannon: { windup: 0.5, active: 1.9, rest: 0.8 },
};
const ATTACKS = Object.keys(TIMINGS) as BossAttack[];
const OVERDRIVE_SECONDS = 2.4;
export const OVERDRIVE_BELOW = 0.5;
/** Half the angle a sweeping beam covers. */
export const SWEEP_HALF = 0.95;

export function bossTiming(attack: BossAttack, phase: 1 | 2): Timing {
  const t = TIMINGS[attack];
  return phase === 1 ? t : { windup: t.windup * 0.75, active: t.active * (attack === 'stomp' ? 2 : 1), rest: t.rest * 0.45 };
}

export function bossPhase(armor: number, phase: 1 | 2): 1 | 2 {
  return phase === 2 || armor <= OVERDRIVE_BELOW ? 2 : 1;
}

/** Never the same attack twice in a row, and the one that suits the distance most often. */
export function pickAttack(last: BossAttack | null, distance: number, roll: number): BossAttack {
  const near = distance < 45;
  const weights: Record<BossAttack, number> = {
    sweep: 3, stomp: near ? 5 : 2, salvo: near ? 1 : 3, cannon: near ? 1 : 3,
  };
  const options = ATTACKS.filter((a) => a !== last);
  let left = roll * options.reduce((sum, a) => sum + weights[a], 0);
  for (const a of options) {
    left -= weights[a];
    if (left < 0) return a;
  }
  return options[options.length - 1]!;
}

/** Height of the beam emitter above the ground. */
export const EYE_HEIGHT = 17;

export function goliath(armorScale = 1): Unit {
  return Unit.boss('GOLIATH-09', 1, {
    armor: 68000, energy: 1, regen: 0, speed: 10, weight: 940, stability: 5600, load: 0,
  }, { radius: 9.5, height: 25, muzzle: { x: 9.5, y: 14.5, z: 9 }, dashSpeed: 0, dashCost: 0 }, armorScale);
}

const from = new Vector3();
const to = new Vector3();
const dir = new Vector3();

export class BossBrain {
  phase: 1 | 2 = 1;
  action: BossAction = 'stalk';
  /** Seconds in the current action. */
  clock = 0;
  timing: Timing = { windup: 0, active: 0, rest: 2.2 };
  /** Sweep beams as fired in the last step, for drawing. */
  readonly beams: { from: Vector3; to: Vector3 }[] = [];
  private last: BossAttack | null = null;
  private done = 0;
  private sweepFrom = 0;
  private sweepDown = 0;
  private sweepDirection: 1 | -1 = 1;
  private beamTick = 0;
  private readonly unit: Unit;

  constructor(unit: Unit) {
    this.unit = unit;
  }

  /** True during the warning before an attack. */
  get warning(): boolean {
    return this.action in TIMINGS && this.clock < this.timing.windup;
  }

  think(world: World, dt: number): void {
    const u = this.unit;
    this.beams.length = 0;
    if (!u.target?.alive) u.target = world.nearestEnemy(u);
    if (u.stunned) {
      if (this.action !== 'down') this.enter('down', { windup: 0, active: 0, rest: 0 });
      return;
    }
    if (this.action === 'down') this.stalk(0.6);
    const phase = bossPhase(u.ap / u.stats.armor, this.phase);
    if (phase !== this.phase) {
      this.phase = phase;
      u.invulnerable = true;
      this.enter('overdrive', { windup: 0, active: OVERDRIVE_SECONDS, rest: 0 });
      world.events.push({ type: 'overdrive', unit: u });
    }
    this.clock += dt;
    const t = u.target;
    if (!t) return;
    const distance = Math.hypot(t.pos.x - u.pos.x, t.pos.z - u.pos.z);
    if (this.action === 'overdrive') {
      if (this.clock < OVERDRIVE_SECONDS) return;
      u.invulnerable = false;
      this.stalk(0.3);
    }
    if (this.action === 'stalk') {
      this.walk(t, distance, dt);
      if (this.clock >= this.timing.rest) this.begin(world, pickAttack(this.last, distance, world.random()), t, distance);
      return;
    }
    const attack = this.action as BossAttack;
    if (this.clock < this.timing.windup) {
      if (attack !== 'sweep') this.face(t, dt);
      return;
    }
    if (this.clock >= this.timing.windup + this.timing.active) {
      this.stalk(this.timing.rest);
      return;
    }
    this[attack](world, this.clock - this.timing.windup, t, dt);
  }

  private enter(action: BossAction, timing: Timing): void {
    this.action = action;
    this.timing = timing;
    this.clock = 0;
    this.done = 0;
  }

  private stalk(rest: number): void {
    this.enter('stalk', { windup: 0, active: 0, rest });
  }

  private begin(world: World, attack: BossAttack, t: Unit, distance: number): void {
    this.last = attack;
    this.enter(attack, bossTiming(attack, this.phase));
    if (attack === 'sweep') {
      this.sweepDirection = world.random() < 0.5 ? 1 : -1;
      this.sweepFrom = Math.atan2(t.pos.x - this.unit.pos.x, t.pos.z - this.unit.pos.z);
      // Crosses the target's distance at knee height, so a jump clears it.
      this.sweepDown = (EYE_HEIGHT - 3.5) / Math.max(20, distance);
      this.beamTick = 0;
    }
    world.events.push({ type: 'telegraph', unit: this.unit, action: attack, seconds: this.timing.windup });
  }

  private face(t: Unit, dt: number): void {
    const u = this.unit;
    u.yaw = turnToward(u.yaw, Math.atan2(t.pos.x - u.pos.x, t.pos.z - u.pos.z), (this.phase === 2 ? 1.5 : 1) * dt);
  }

  private walk(t: Unit, distance: number, dt: number): void {
    const u = this.unit;
    this.face(t, dt);
    u.legYaw = turnToward(u.legYaw, u.yaw, 0.7 * dt);
    if (distance < 30) return;
    const pace = this.phase === 2 ? 16 : 10;
    u.pos.x += Math.sin(u.legYaw) * pace * dt;
    u.pos.z += Math.cos(u.legYaw) * pace * dt;
    u.stride += dt * pace * 0.055;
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
      this.beams.push({ from: from.clone(), to: to.clone() });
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
