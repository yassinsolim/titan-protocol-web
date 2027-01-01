import { Vector3 } from 'three';
import { hitCylinder, turnToward } from '../combat/geometry.ts';
import { Unit } from '../combat/unit.ts';
import { ARENA_RADIUS, type World } from '../combat/world.ts';
import { BossBrain, weightedPick, type Line, type Timing } from './boss.ts';

export type SeraphAttack = 'wings' | 'volley' | 'barrage';

/** One dive with the wing-blades out, and the turn before the next one in overdrive. */
const DIVE = 0.85;
const TURN = 0.5;
/** Seconds before a dive in which its line no longer follows the target. */
const COMMIT = 0.18;

const TIMINGS: Record<SeraphAttack, Timing> = {
  wings: { windup: 1.1, active: DIVE, rest: 1.5 },
  volley: { windup: 0.7, active: 2, rest: 1.2 },
  barrage: { windup: 0.6, active: 1.5, rest: 1.4 },
};

export function seraphTiming(attack: SeraphAttack, phase: 1 | 2): Timing {
  const t = TIMINGS[attack];
  return phase === 1 ? t : {
    windup: t.windup * 0.75, active: attack === 'wings' ? DIVE * 2 + TURN : t.active, rest: t.rest * 0.5,
  };
}

const HOVER = 22;
/** Keeps the hover inside the outer ring of pillars, which are taller than it flies. */
const ROAM_RADIUS = 70;
const RANGE = 46;
export const WING_SPAN = 18;
export const WING_HEIGHT = 5;
/** Angle the blades swing through in one dive. */
const SWING = 1.3;
const WING = { damage: 1050, impact: 460, siege: 1.5 };

export const FUNNELS = 4;
const FUNNEL = { armor: 850, damage: 250, impact: 95, reach: 200 };
/** Seconds until a destroyed funnel is replaced. */
const REPLACE = 13;
/** A funnel holds its aim this long before it fires, and no longer follows the target near the end. */
export const FUNNEL_AIM = { total: 0.8, locked: 0.28 };

export interface Funnel {
  unit: Unit;
  state: 'orbit' | 'hunt' | 'aim';
  /** Seconds left in the state; for a destroyed funnel, until its replacement. */
  wait: number;
  /** Where the shot will go. */
  readonly aim: Vector3;
}

export function seraph(armorScale = 1): Unit {
  return Unit.boss('SERAPH-X', 1, {
    armor: 54000, energy: 1, regen: 0, speed: 34, weight: 88, stability: 4400, load: 0,
  }, { radius: 5.5, height: 13, muzzle: { x: 6.5, y: 7, z: 4 }, dashSpeed: 130, dashCost: 0, evade: 0 }, armorScale);
}

const from = new Vector3();
const to = new Vector3();
const dir = new Vector3();

/** SERAPH-X: flies, dives with two thermal wing-blades and lets four laser funnels hunt on their own. */
export class SeraphBrain extends BossBrain<SeraphAttack> {
  readonly funnels: Funnel[] = [];
  /** How far the wing-blades are out, 0 to 1. */
  blades = 0;
  /** How far the blades have swung forward, in radians. */
  swing = 0;
  private time = 0;
  private strafe: 1 | -1 = 1;
  private dashWait = 1.5;
  private readonly start = new Vector3();
  private readonly end = new Vector3();
  /** Share of the dive at which it passes the target. */
  private low = 0.5;
  private readonly cut = new Set<Unit | number>();

  constructor(unit: Unit) {
    super(unit);
    unit.pos.y = HOVER;
    unit.grounded = false;
  }

  /** Puts the funnels into the world, docked behind the wings. */
  deploy(world: World): void {
    for (let i = 0; i < FUNNELS; i++) {
      const unit = world.add(Unit.drone(`FUNNEL ${i + 1}`, this.unit.team, FUNNEL.armor), 0, 0);
      const funnel: Funnel = { unit, state: 'orbit', wait: 0, aim: new Vector3() };
      this.funnels.push(funnel);
      this.dock(funnel, 2 + i * 0.9);
    }
  }

  override think(world: World, dt: number): void {
    this.time += dt;
    const u = this.unit;
    const phase = this.phase;
    from.copy(u.pos);
    super.think(world, dt);
    if (this.phase !== phase) {
      for (const [i, f] of this.funnels.entries()) if (!f.unit.alive) this.dock(f, 2.6 + i * 0.4);
    }
    if (this.action !== 'wings') {
      const fallen = this.action === 'down';
      if (fallen || this.action === 'overdrive') this.drift(0, 0, 3, dt);
      u.burst.multiplyScalar(Math.exp(-5.5 * dt));
      u.pos.x += (u.vel.x + u.burst.x) * dt;
      u.pos.z += (u.vel.z + u.burst.z) * dt;
      // A broken stance drops it to where blades reach.
      const height = fallen ? 3 : HOVER + Math.sin(this.time * 1.7) * 1.2;
      u.vel.y = (height - u.pos.y) * (fallen ? 3.2 : 2.4);
      u.pos.y += u.vel.y * dt;
      this.stayInside(dt);
    }
    const out = this.action === 'wings' ? 1 : 0;
    this.blades += (out - this.blades) * (1 - Math.exp(-7 * dt));
    u.lunge = this.action === 'wings' && !this.warning ? 0.2 : 0;
    for (const [i, f] of this.funnels.entries()) this.fly(world, f, i, dt);
  }

  protected timingOf(attack: SeraphAttack): Timing {
    return seraphTiming(attack, this.phase);
  }

  protected pick(distance: number, roll: number): SeraphAttack {
    const armed = this.funnels.some((f) => f.unit.alive);
    return weightedPick({ wings: distance < 70 ? 4 : 2, volley: armed ? 3 : 0.01, barrage: 3 }, this.last, roll);
  }

  protected roam(world: World, t: Unit, distance: number, dt: number): void {
    const u = this.unit;
    this.face(t, 3 * dt);
    const nx = (t.pos.x - u.pos.x) / (distance || 1);
    const nz = (t.pos.z - u.pos.z) / (distance || 1);
    const radial = Math.max(-1, Math.min(1, (distance - RANGE) / 15));
    const speed = u.stats.speed * (this.phase === 2 ? 1.3 : 1);
    this.drift((nx * radial - nz * this.strafe * 0.9) * speed, (nz * radial + nx * this.strafe * 0.9) * speed, 3, dt);
    this.dashWait -= dt;
    if (this.dashWait > 0) return;
    this.dashWait = (this.phase === 2 ? 0.8 : 1.5) + world.random() * 1.2;
    if (world.random() < 0.6) this.strafe = this.strafe === 1 ? -1 : 1;
    dir.set(nx * radial * 0.5 - nz * this.strafe, 0, nz * radial * 0.5 + nx * this.strafe).normalize();
    u.burst.copy(dir).multiplyScalar(u.body.dashSpeed);
    u.sinceDash = 0;
    world.events.push({ type: 'dash', unit: u, dir: dir.clone() });
  }

  protected prepare(_world: World, attack: SeraphAttack, t: Unit): void {
    if (attack === 'wings') {
      this.line(t);
      this.swing = -this.low * SWING;
    }
    if (attack !== 'volley') return;
    for (const f of this.funnels) {
      if (!f.unit.alive || f.state === 'aim') continue;
      f.state = 'hunt';
      f.wait = this.timing.windup + this.funnels.indexOf(f) * 0.16;
    }
  }

  protected windUp(_world: World, attack: SeraphAttack, t: Unit, dt: number): void {
    const u = this.unit;
    this.face(t, 5 * dt);
    this.drift(0, 0, 4, dt);
    u.vel.y = 0;
    u.burst.set(0, 0, 0);
    if (attack !== 'wings') return;
    u.pos.addScaledVector(u.vel, dt);
    this.stayInside(dt);
    if (this.timing.windup - this.clock > COMMIT) this.line(t);
  }

  protected strike(world: World, attack: SeraphAttack, time: number, t: Unit, dt: number): void {
    if (attack === 'wings') this.wings(world, time, t, dt);
    else if (attack === 'barrage') this.barrage(world, time, t, dt);
    else this.roam(world, t, Math.hypot(t.pos.x - this.unit.pos.x, t.pos.z - this.unit.pos.z), dt);
  }

  private face(t: Unit, step: number): void {
    const u = this.unit;
    u.yaw = u.legYaw = turnToward(u.yaw, Math.atan2(t.pos.x - u.pos.x, t.pos.z - u.pos.z), step);
  }

  private drift(x: number, z: number, rate: number, dt: number): void {
    const { vel } = this.unit;
    const ease = 1 - Math.exp(-rate * dt);
    vel.x += (x - vel.x) * ease;
    vel.z += (z - vel.z) * ease;
  }

  private stayInside(dt: number): void {
    const { pos } = this.unit;
    const out = Math.hypot(pos.x, pos.z);
    // Eases back after a dive that ended farther out.
    if (out > ROAM_RADIUS) {
      const k = Math.max(ROAM_RADIUS, out - 54 * dt) / out;
      pos.x *= k;
      pos.z *= k;
    }
  }

  /** Lays the dive through where the target is heading, and on past it. */
  private line(t: Unit): void {
    const { pos } = this.unit;
    this.start.copy(pos);
    to.copy(t.pos).addScaledVector(t.vel, 0.3).setY(0);
    dir.copy(to).sub(pos).setY(0);
    const distance = Math.max(1, dir.length());
    dir.multiplyScalar(1 / distance);
    this.end.copy(to);
    for (let past = 40; past > 4; past -= 4) {
      this.end.copy(to).addScaledVector(dir, past);
      if (Math.hypot(this.end.x, this.end.z) < ARENA_RADIUS - 18) break;
    }
    this.end.clampLength(0, ARENA_RADIUS - 10);
    this.end.y = HOVER;
    this.low = Math.min(0.95, distance / Math.max(1, Math.hypot(this.end.x - pos.x, this.end.z - pos.z)));
  }

  private wings(world: World, time: number, t: Unit, dt: number): void {
    const u = this.unit;
    const local = time - this.done * (DIVE + TURN);
    if (local > DIVE) {
      // Turns around for the second pass.
      this.face(t, 7 * dt);
      u.vel.multiplyScalar(Math.exp(-5 * dt));
      this.start.copy(u.pos);
      if (local < DIVE + TURN - COMMIT) this.line(t);
      this.swing += (-this.low * SWING - this.swing) * (1 - Math.exp(-9 * dt));
      if (local >= DIVE + TURN) {
        this.done++;
        this.cut.clear();
      }
      return;
    }
    if (time <= dt) this.cut.clear();
    const s = local / DIVE;
    from.copy(u.pos);
    const bend = (s - this.low) / (s < this.low ? this.low : Math.max(0.05, 1 - this.low));
    u.pos.lerpVectors(this.start, this.end, s);
    u.pos.y = 1.2 + (this.start.y - 1.2) * bend * bend;
    u.vel.copy(u.pos).sub(from).divideScalar(dt);
    u.yaw = u.legYaw = Math.atan2(this.end.x - this.start.x, this.end.z - this.start.z);
    const [left, right] = this.tips(s);
    u.centre(from);
    from.y = u.pos.y + WING_HEIGHT;
    for (const tip of [left, right]) {
      for (const e of world.units) {
        if (!e.alive || e.team === u.team || this.cut.has(e)) continue;
        if (hitCylinder(from, tip, e.pos.x, e.pos.z, e.body.radius + 1.6, e.pos.y, e.pos.y + e.body.height) < 0) continue;
        this.cut.add(e);
        world.hurt(e, u, WING.damage, WING.impact, e.centre(new Vector3()));
      }
      for (const [i, p] of world.pillars.entries()) {
        if (!p.standing || this.cut.has(i) || hitCylinder(from, tip, p.x, p.z, p.radius, 0, p.height) < 0) continue;
        this.cut.add(i);
        world.hurtPillar(i, WING.damage * WING.siege, tip);
      }
    }
  }

  /** Ends of the two blades; they swing forward through the dive. */
  tips(share: number): [Vector3, Vector3] {
    const u = this.unit;
    this.swing = (share - this.low) * SWING;
    return ([1, -1] as const).map((side) => {
      const heading = u.yaw + side * (Math.PI / 2 - this.swing);
      return new Vector3(u.pos.x + Math.sin(heading) * WING_SPAN, u.pos.y + WING_HEIGHT, u.pos.z + Math.cos(heading) * WING_SPAN);
    }) as [Vector3, Vector3];
  }

  private barrage(world: World, time: number, t: Unit, dt: number): void {
    const u = this.unit;
    this.roam(world, t, Math.hypot(t.pos.x - u.pos.x, t.pos.z - u.pos.z), dt);
    const due = Math.floor(time * (this.phase === 2 ? 12 : 8)) + 1;
    while (this.done < due) {
      const side = this.done % 2 ? 1 : -1;
      u.muzzle(side, from);
      t.centre(to).addScaledVector(t.vel, (from.distanceTo(to) / 165) * (0.5 + world.random() * 0.7));
      dir.copy(to).sub(from).normalize();
      world.fireProjectile(u, 'cannon', from, dir.multiplyScalar(165), {
        damage: 150, impact: 70, splash: 3.5, siege: 1, radius: 0.9, life: 2,
      });
      world.events.push({ type: 'shot', unit: u, weapon: 'cannon', side, from: from.clone(), to: from.clone() });
      this.done++;
    }
  }

  guides(): Line[] {
    const lines: Line[] = [];
    for (const f of this.funnels) {
      if (!f.unit.alive || f.state !== 'aim') continue;
      lines.push({ from: f.unit.centre(new Vector3()), to: f.aim.clone(), width: 0.08 + 0.24 * (1 - f.wait / FUNNEL_AIM.total) });
    }
    if (this.action !== 'wings') return lines;
    const local = this.clock - this.timing.windup - this.done * (DIVE + TURN);
    if (!this.warning && local <= DIVE) return lines;
    // The strip on the ground that the blades will cross.
    dir.copy(this.end).sub(this.start).setY(0).normalize();
    for (const side of [1, -1]) {
      const x = dir.z * side * WING_SPAN;
      const z = -dir.x * side * WING_SPAN;
      lines.push({
        from: new Vector3(this.start.x + x, 0.6, this.start.z + z), to: new Vector3(this.end.x + x, 0.6, this.end.z + z), width: 0.45,
      });
    }
    return lines;
  }

  private dock(f: Funnel, wait: number): void {
    const { unit } = f;
    unit.alive = true;
    unit.ap = unit.stats.armor;
    unit.wreck = 0;
    unit.vel.set(0, 0, 0);
    this.unit.centre(unit.pos);
    f.state = 'orbit';
    f.wait = wait;
  }

  /** Each funnel circles the boss, flies out to the target, holds still to aim, fires and comes back. */
  private fly(world: World, f: Funnel, i: number, dt: number): void {
    const { unit } = f;
    f.wait -= dt;
    if (!unit.alive) {
      if (unit.wreck < 0.1) f.wait = REPLACE;
      if (f.wait <= 0) this.dock(f, 1.5);
      return;
    }
    const t = this.unit.target;
    const idle = this.action === 'down' || this.action === 'overdrive' || !t?.alive;
    if (idle && f.state !== 'orbit') {
      f.state = 'orbit';
      f.wait = 1 + i * 0.5;
    }
    const angle = this.time * 1.5 + (i * Math.PI * 2) / FUNNELS;
    if (f.state === 'aim') {
      unit.vel.multiplyScalar(Math.exp(-9 * dt));
      if (f.wait > FUNNEL_AIM.locked) this.track(f, t!, world);
      if (f.wait <= 0) {
        this.shoot(world, f);
        f.state = 'orbit';
        f.wait = (this.phase === 2 ? 1.6 : 3) + world.random() * 1.6;
      }
    } else {
      const around = f.state === 'hunt' ? t! : this.unit;
      const reach = f.state === 'hunt' ? 25 : 12;
      to.set(around.pos.x + Math.sin(angle) * reach, around.pos.y + (f.state === 'hunt' ? 15 : 6), around.pos.z + Math.cos(angle) * reach);
      to.sub(unit.pos).multiplyScalar(4);
      unit.vel.lerp(to.clampLength(0, 85), 1 - Math.exp(-6 * dt));
      if (f.wait <= 0 && !idle) {
        if (f.state === 'orbit') {
          f.state = 'hunt';
          f.wait = 0.9 + world.random() * 0.6;
        } else {
          f.state = 'aim';
          f.wait = FUNNEL_AIM.total;
          this.track(f, t!, world);
        }
      }
    }
    unit.pos.addScaledVector(unit.vel, dt);
    unit.pos.y = Math.max(2, unit.pos.y);
    unit.glare = f.state === 'aim' ? 1 - f.wait / FUNNEL_AIM.total : 0;
    unit.pitch = f.state === 'aim' ? Math.atan2(f.aim.y - unit.pos.y, Math.hypot(f.aim.x - unit.pos.x, f.aim.z - unit.pos.z)) : 0;
    unit.yaw = f.state === 'aim' ? Math.atan2(f.aim.x - unit.pos.x, f.aim.z - unit.pos.z) : turnToward(unit.yaw, angle + Math.PI, 8 * dt);
  }

  /** Aims at where the target will be if it keeps moving as it does now. */
  private track(f: Funnel, t: Unit, world: World): void {
    f.unit.centre(from);
    t.centre(f.aim).addScaledVector(t.vel, f.wait);
    dir.copy(f.aim).sub(from).normalize();
    f.aim.copy(from).addScaledVector(dir, dir.y < -1e-3 ? Math.min(FUNNEL.reach, from.y / -dir.y) : FUNNEL.reach);
    const block = world.firstHit(from, f.aim, f.unit.team, 0.3);
    if (block?.unit === null) f.aim.lerpVectors(from, f.aim, block.t);
  }

  private shoot(world: World, f: Funnel): void {
    f.unit.centre(from);
    to.copy(f.aim);
    world.burn(f.unit, from, to, FUNNEL.damage, FUNNEL.impact, 1);
    world.events.push({ type: 'shot', unit: f.unit, weapon: 'funnel', side: 1, from: from.clone(), to: to.clone() });
  }
}
