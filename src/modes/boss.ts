import type { Vector3 } from 'three';
import type { Unit } from '../combat/unit.ts';
import type { World } from '../combat/world.ts';

export interface Timing {
  /** Warning before the attack, in seconds. */
  windup: number;
  active: number;
  /** Seconds of plain movement afterwards. */
  rest: number;
}

export interface Line {
  from: Vector3;
  to: Vector3;
  width: number;
}

const OVERDRIVE_SECONDS = 2.4;
export const OVERDRIVE_BELOW = 0.5;

export function bossPhase(armor: number, phase: 1 | 2): 1 | 2 {
  return phase === 2 || armor <= OVERDRIVE_BELOW ? 2 : 1;
}

/** Never the same attack twice in a row; `roll` from 0 to 1 chooses among the others by weight. */
export function weightedPick<A extends string>(weights: Record<A, number>, last: A | null, roll: number): A {
  const options = (Object.keys(weights) as A[]).filter((a) => a !== last);
  let left = roll * options.reduce((sum, a) => sum + weights[a], 0);
  for (const a of options) {
    left -= weights[a];
    if (left < 0) return a;
  }
  return options[options.length - 1]!;
}

/** What all bosses share: announced attacks, a second phase at half armor, and going down when the stance breaks. */
export abstract class BossBrain<A extends string = string> {
  phase: 1 | 2 = 1;
  action: A | 'stalk' | 'overdrive' | 'down' = 'stalk';
  /** Seconds in the current action. */
  clock = 0;
  timing: Timing = { windup: 0, active: 0, rest: 2.2 };
  /** Beams as fired in the last step, for drawing. */
  readonly beams: Line[] = [];
  protected readonly unit: Unit;
  protected last: A | null = null;
  /** Shots, rings or passes of the current attack so far. */
  protected done = 0;

  constructor(unit: Unit) {
    this.unit = unit;
  }

  /** True during the warning before an attack. */
  get warning(): boolean {
    return this.attacking && this.clock < this.timing.windup;
  }

  protected get attacking(): boolean {
    return this.action !== 'stalk' && this.action !== 'overdrive' && this.action !== 'down';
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
    if (this.action === 'overdrive') {
      if (this.clock < OVERDRIVE_SECONDS) return;
      u.invulnerable = false;
      this.stalk(0.3);
    }
    const distance = Math.hypot(t.pos.x - u.pos.x, t.pos.z - u.pos.z);
    if (this.action === 'stalk') {
      this.roam(world, t, distance, dt);
      if (this.clock >= this.timing.rest) this.begin(world, this.pick(distance, world.random()), t, distance);
      return;
    }
    const attack = this.action as A;
    if (this.clock < this.timing.windup) this.windUp(world, attack, t, dt);
    else if (this.clock >= this.timing.windup + this.timing.active) this.stalk(this.timing.rest);
    else this.strike(world, attack, this.clock - this.timing.windup, t, dt);
  }

  private enter(action: this['action'], timing: Timing): void {
    this.action = action;
    this.timing = timing;
    this.clock = 0;
    this.done = 0;
  }

  private stalk(rest: number): void {
    this.enter('stalk', { windup: 0, active: 0, rest });
  }

  private begin(world: World, attack: A, t: Unit, distance: number): void {
    this.last = attack;
    this.enter(attack, this.timingOf(attack));
    this.prepare(world, attack, t, distance);
    world.events.push({ type: 'telegraph', unit: this.unit, action: attack, seconds: this.timing.windup });
  }

  /** Thin lines that show where an announced attack will pass. */
  abstract guides(): Line[];
  protected abstract timingOf(attack: A): Timing;
  protected abstract pick(distance: number, roll: number): A;
  /** Movement between attacks. */
  protected abstract roam(world: World, t: Unit, distance: number, dt: number): void;
  protected abstract prepare(world: World, attack: A, t: Unit, distance: number): void;
  protected abstract windUp(world: World, attack: A, t: Unit, dt: number): void;
  protected abstract strike(world: World, attack: A, time: number, t: Unit, dt: number): void;
}
