import { Vector3 } from 'three';
import { PODS, type WeaponSpec } from '../mech/parts.ts';
import { angleBetween, distanceToCylinder, hitCylinder, turnToward } from './geometry.ts';
import { CELLS, launchVelocity, newGuidance, SHAKE_RANGE, steer } from './missile.ts';
import { arenaPillars, type Pillar } from './pillar.ts';
import {
  KIT_REPAIR, type Pod, type Projectile, type Ring, type Strike, type Unit, type WorldEvent,
} from './unit.ts';

export const ARENA_RADIUS = 125;
const CEILING = 62;
const GRAVITY = 46;
const DASH_WAIT = 0.5;
const JET_SPEED = 27;
/** Share of the energy capacity the jump-jets burn per second. */
const JET_COST = 0.3;
const LUNGE_SECONDS = 0.42;
const LUNGE_SPEED = 165;
const LUNGE_RANGE = 60;
const CUT_RANGE = 13;
const MAX_STEP = 1 / 50;
const RAIL_RANGE = 280;
const AEGIS = { damage: 2800, seconds: 5 };
const MISSILE = { damage: 165, impact: 92, splash: 4 };
export const ION = { lock: 1, fire: 1.25, end: 1.95, radius: 9, damage: 260, impact: 110, tick: 0.1 };
export const RING = { damage: 950, impact: 480, reach: 130, band: 3, height: 2.5 };

const from = new Vector3();
const dir = new Vector3();
const to = new Vector3();
const point = new Vector3();

export interface RayHit {
  /** Fraction of the segment. */
  t: number;
  unit: Unit | null;
  /** Index of the pillar, or -1. */
  pillar: number;
}

/** The whole battle: units, projectiles and cover. It knows nothing about drawing or sound. */
export class World {
  readonly units: Unit[] = [];
  readonly projectiles: Projectile[] = [];
  readonly strikes: Strike[] = [];
  readonly rings: Ring[] = [];
  readonly pickups: Vector3[] = [];
  readonly pillars: Pillar[] = arenaPillars();
  readonly events: WorldEvent[] = [];
  readonly random: () => number;
  time = 0;

  constructor(random: () => number = Math.random) {
    this.random = random;
  }

  add(unit: Unit, x: number, z: number): Unit {
    unit.pos.set(x, 0, z);
    unit.yaw = unit.legYaw = Math.atan2(-x, -z);
    unit.intent.aim.set(0, unit.body.height / 2, 0);
    this.units.push(unit);
    return unit;
  }

  step(dt: number): void {
    const steps = Math.max(1, Math.ceil(dt / MAX_STEP - 1e-9));
    for (let i = 0; i < steps; i++) this.advance(dt / steps);
  }

  private advance(dt: number): void {
    this.time += dt;
    for (const u of this.units) {
      if (!u.alive) {
        this.fall(u, dt);
        continue;
      }
      this.recover(u, dt);
      if (u.kind === 'mech') {
        this.turn(u, dt);
        this.move(u, dt);
        this.shoot(u, dt);
      }
      this.launchSalvos(u, dt);
    }
    this.separate();
    this.flyProjectiles(dt);
    this.burnStrikes(dt);
    this.spreadRings(dt);
  }

  enemiesOf(unit: Unit): Unit[] {
    return this.units.filter((u) => u.alive && u.team !== unit.team);
  }

  /** Nearest mech or boss; funnels are only aimed at on purpose. */
  nearestEnemy(unit: Unit): Unit | null {
    let best: Unit | null = null;
    let least = Infinity;
    for (const u of this.units) {
      if (!u.alive || u.team === unit.team || u.kind === 'drone') continue;
      const d = u.pos.distanceToSquared(unit.pos);
      if (d < least) {
        least = d;
        best = u;
      }
    }
    return best;
  }

  /** True when no standing pillar blocks the segment. */
  clear(a: Vector3, b: Vector3): boolean {
    return this.pillars.every((p) => !p.standing || hitCylinder(a, b, p.x, p.z, p.radius, 0, p.height) < 0);
  }

  /** First unit of another team, or standing pillar, on the segment. */
  firstHit(a: Vector3, b: Vector3, team: number, radius = 0): RayHit | null {
    let hit: RayHit | null = null;
    for (const u of this.units) {
      if (!u.alive || u.team === team) continue;
      const t = hitCylinder(a, b, u.pos.x, u.pos.z, u.body.radius + radius, u.pos.y, u.pos.y + u.body.height);
      if (t >= 0 && (!hit || t < hit.t)) hit = { t, unit: u, pillar: -1 };
    }
    for (let i = 0; i < this.pillars.length; i++) {
      const p = this.pillars[i]!;
      if (!p.standing) continue;
      const t = hitCylinder(a, b, p.x, p.z, p.radius, 0, p.height);
      if (t >= 0 && (!hit || t < hit.t)) hit = { t, unit: null, pillar: i };
    }
    return hit;
  }

  /** Returns false when the target slipped through with a quick boost. */
  hurt(target: Unit, source: Unit, damage: number, impact: number, at: Vector3): boolean {
    if (!target.alive || target.invulnerable) return false;
    if (target.evading > 0) {
      this.events.push({ type: 'evade', unit: target });
      return false;
    }
    const direct = target.stunned;
    let dealt = damage * source.power * target.stagger.multiplier;
    const shielded = target.shield > 0;
    if (shielded) {
      const absorbed = Math.min(target.shield, dealt);
      target.shield -= absorbed;
      dealt -= absorbed;
      impact *= 0.25;
      if (target.shield <= 0) this.dropShield(target);
    }
    target.ap = Math.max(0, target.ap - dealt);
    this.events.push({ type: 'hit', unit: target, source, damage: dealt, direct, at: at.clone(), shielded });
    if (target.ap === 0) {
      target.alive = false;
      target.shield = 0;
      target.salvos.length = 0;
      this.events.push({ type: 'death', unit: target, source });
    } else if (target.stagger.add(impact * source.power, target.stats.stability)) {
      target.lunge = 0;
      target.salvos.length = 0;
      this.events.push({ type: 'break', unit: target, source });
    }
    return true;
  }

  hurtPillar(index: number, amount: number, at: Vector3): void {
    const pillar = this.pillars[index]!;
    if (!pillar.standing) return;
    const panels = pillar.damage(amount);
    if (!pillar.standing) this.events.push({ type: 'shatter', pillar: index });
    else if (panels > 0) this.events.push({ type: 'chip', pillar: index, panels, at: at.clone() });
  }

  blast(at: Vector3, radius: number, damage: number, impact: number, siege: number, source: Unit): void {
    this.events.push({ type: 'blast', at: at.clone(), radius });
    for (const u of this.units) {
      if (!u.alive || u.team === source.team) continue;
      const d = distanceToCylinder(at, u.pos.x, u.pos.z, u.body.radius, u.pos.y, u.pos.y + u.body.height);
      if (d > radius) continue;
      const share = 1 - 0.6 * (d / radius);
      this.hurt(u, source, damage * share, impact * share, u.centre(point));
    }
    for (let i = 0; i < this.pillars.length; i++) {
      const p = this.pillars[i]!;
      if (p.standing && distanceToCylinder(at, p.x, p.z, p.radius, 0, p.height) <= radius) {
        this.hurtPillar(i, damage * siege, at);
      }
    }
  }

  fireProjectile(
    owner: Unit, kind: Projectile['kind'], pos: Vector3, vel: Vector3,
    o: { damage: number; impact: number; splash?: number; siege?: number; radius?: number; life?: number; target?: Unit | null },
  ): void {
    this.projectiles.push({
      owner, kind, pos: pos.clone(), vel: vel.clone(), damage: o.damage, impact: o.impact,
      splash: o.splash ?? 0, siege: o.siege ?? 1, radius: o.radius ?? 0.5, life: o.life ?? 1.6,
      guidance: kind === 'missile' ? newGuidance() : null, target: o.target ?? null,
    });
  }

  launchMissile(owner: Unit, pos: Vector3, cell: number, target: Unit | null): void {
    this.fireProjectile(owner, 'missile', pos, launchVelocity(owner.yaw, cell, dir), {
      ...MISSILE, radius: 0.8, life: 5.5, target,
    });
    this.events.push({ type: 'missile', unit: owner, at: pos.clone() });
  }

  private recover(u: Unit, dt: number): void {
    u.stagger.update(dt);
    u.evading = Math.max(0, u.evading - dt);
    u.sinceDash += dt;
    u.sinceSlash += dt;
    u.kitWait = Math.max(0, u.kitWait - dt);
    for (const pod of u.pods) pod.cooldown = Math.max(0, pod.cooldown - dt);
    if (u.shield > 0) {
      u.shieldTime -= dt;
      if (u.shieldTime <= 0) this.dropShield(u);
    }
    u.energyDelay -= dt;
    if (u.energyDelay <= 0) u.energy = Math.min(u.stats.energy, u.energy + u.stats.regen * dt);
  }

  private dropShield(u: Unit): void {
    u.shield = 0;
    this.events.push({ type: 'shield', unit: u, up: false });
  }

  private turn(u: Unit, dt: number): void {
    if (u.stunned) return;
    const { aim } = u.intent;
    const dx = aim.x - u.pos.x;
    const dz = aim.z - u.pos.z;
    const flat = Math.hypot(dx, dz);
    if (flat > 0.5) u.yaw = turnToward(u.yaw, Math.atan2(dx, dz), 9 * dt);
    const pitch = Math.atan2(aim.y - (u.pos.y + u.body.muzzle.y), Math.max(flat, 4));
    u.pitch += (Math.max(-0.9, Math.min(0.9, pitch)) - u.pitch) * Math.min(1, 14 * dt);
  }

  /** Spends energy; running dry delays the recovery. */
  private spend(u: Unit, amount: number, delay: number): void {
    u.energy = Math.max(0, u.energy - amount);
    u.energyDelay = Math.max(u.energyDelay, u.energy === 0 ? 1.1 : delay);
  }

  private move(u: Unit, dt: number): void {
    const { intent } = u;
    const free = !u.stunned;
    let mx = free ? intent.moveX : 0;
    let mz = free ? intent.moveZ : 0;
    const length = Math.hypot(mx, mz);
    if (length > 1) {
      mx /= length;
      mz /= length;
    }
    const { speed } = u.stats;
    const grip = 1 - Math.exp(-(u.grounded ? 8 : 4) * dt);
    u.vel.x += (mx * speed - u.vel.x) * grip;
    u.vel.z += (mz * speed - u.vel.z) * grip;

    if (intent.dash) {
      intent.dash = false;
      if (free && u.sinceDash >= DASH_WAIT && u.energy >= u.body.dashCost) {
        if (length > 0.1) dir.set(mx / Math.min(1, length), 0, mz / Math.min(1, length));
        else dir.set(Math.sin(u.yaw), 0, Math.cos(u.yaw));
        u.burst.copy(dir).multiplyScalar(u.body.dashSpeed);
        u.sinceDash = 0;
        u.evading = u.body.evade;
        this.spend(u, u.body.dashCost, 0.45);
        this.events.push({ type: 'dash', unit: u, dir: dir.clone() });
      }
    }
    if (u.lunge > 0) this.runLunge(u, dt);
    else u.burst.multiplyScalar(Math.exp(-5.5 * dt));

    u.jetting = free && intent.jump && u.energy > 0;
    if (u.jetting) {
      if (u.grounded) {
        u.vel.y = 15;
        u.grounded = false;
        this.events.push({ type: 'jump', unit: u });
      }
      u.vel.y = Math.min(JET_SPEED, u.vel.y + 75 * dt);
      this.spend(u, u.stats.energy * JET_COST * dt, 0.35);
    } else if (!u.grounded && u.lunge <= 0) {
      u.vel.y = Math.max(-55, u.vel.y - GRAVITY * dt);
    }

    u.pos.x += (u.vel.x + u.burst.x) * dt;
    u.pos.y += (u.vel.y + u.burst.y) * dt;
    u.pos.z += (u.vel.z + u.burst.z) * dt;
    this.collide(u);

    const pace = Math.hypot(u.vel.x, u.vel.z);
    if (pace > 1) u.legYaw = this.legHeading(u, dt);
    else u.legYaw = turnToward(u.legYaw, u.yaw, 3 * dt);
    if (u.grounded && pace > 4 && u.sinceDash > 0.35) {
      const before = Math.floor(u.stride * 2);
      u.stride += dt * (0.7 + 1.1 * (pace / speed)) * (9.6 / u.body.height);
      if (Math.floor(u.stride * 2) !== before) this.events.push({ type: 'step', unit: u });
    }
  }

  /** Legs follow the movement, but walk backward rather than turn away from the torso. */
  private legHeading(u: Unit, dt: number): number {
    let heading = Math.atan2(u.vel.x, u.vel.z);
    if (Math.abs(angleBetween(u.yaw, heading)) > Math.PI * 0.6) heading += Math.PI;
    return turnToward(u.legYaw, heading, 7 * dt);
  }

  private collide(u: Unit): void {
    const r = u.body.radius;
    let floor = 0;
    for (const p of this.pillars) {
      if (!p.standing || u.pos.y >= p.height + 0.01) continue;
      const dx = u.pos.x - p.x;
      const dz = u.pos.z - p.z;
      const d = Math.hypot(dx, dz);
      const reach = p.radius + r;
      if (d >= reach) continue;
      if (u.pos.y > p.height - 2.5 && u.vel.y <= 0) {
        floor = p.height;
        continue;
      }
      const nx = d > 1e-4 ? dx / d : 1;
      const nz = d > 1e-4 ? dz / d : 0;
      u.pos.x = p.x + nx * reach;
      u.pos.z = p.z + nz * reach;
    }
    const out = Math.hypot(u.pos.x, u.pos.z);
    const limit = ARENA_RADIUS - r;
    if (out > limit) {
      u.pos.x *= limit / out;
      u.pos.z *= limit / out;
    }
    if (u.pos.y > CEILING) {
      u.pos.y = CEILING;
      u.vel.y = Math.min(0, u.vel.y);
    }
    if (u.pos.y <= floor && !u.jetting) {
      if (!u.grounded && u.vel.y < -12) this.events.push({ type: 'land', unit: u });
      u.grounded = true;
      u.pos.y = floor;
      u.vel.y = 0;
    } else {
      u.grounded = false;
    }
  }

  private separate(): void {
    for (const a of this.units) {
      if (!a.alive || a.kind !== 'mech') continue;
      for (const b of this.units) {
        if (a === b || !b.alive || b.kind === 'drone') continue;
        // A diving boss cuts through instead of pushing mechs along.
        if (b.kind === 'boss' && b.lunge > 0) continue;
        if (a.pos.y > b.pos.y + b.body.height || b.pos.y > a.pos.y + a.body.height) continue;
        const dx = a.pos.x - b.pos.x;
        const dz = a.pos.z - b.pos.z;
        const d = Math.hypot(dx, dz);
        const overlap = a.body.radius + b.body.radius - d;
        if (overlap <= 0 || d < 1e-4) continue;
        const share = (b.kind === 'boss' ? 1 : 0.5) * overlap / d;
        a.pos.x += dx * share;
        a.pos.z += dz * share;
      }
    }
  }

  private shoot(u: Unit, dt: number): void {
    const { intent } = u;
    const free = !u.stunned;
    if (intent.repair && free) this.repair(u);
    for (const side of [1, -1] as const) {
      const weapon = side === 1 ? u.left! : u.right!;
      const shots = free ? weapon.update(dt, side === 1 ? intent.left : intent.right) : 0;
      for (let i = 0; i < shots; i++) this.fire(u, weapon.spec, side);
    }
    if (free && intent.podLeft) this.usePod(u, u.pods[0]!);
    if (free && intent.podRight) this.usePod(u, u.pods[1]!);
  }

  private repair(u: Unit): void {
    if (u.kits === 0 || u.kitWait > 0 || u.ap >= u.stats.armor) return;
    u.kits--;
    u.kitWait = 1;
    u.ap = Math.min(u.stats.armor, u.ap + u.stats.armor * KIT_REPAIR);
    this.events.push({ type: 'repair', unit: u });
  }

  private usePod(u: Unit, pod: Pod): void {
    if (pod.cooldown > 0) return;
    pod.cooldown = PODS[pod.id].cooldown;
    if (pod.id === 'missiles') {
      u.salvos.push({ left: CELLS, wait: 0, side: pod.side });
    } else if (pod.id === 'aegis') {
      u.shield = AEGIS.damage;
      u.shieldTime = AEGIS.seconds;
      this.events.push({ type: 'shield', unit: u, up: true });
    } else {
      const pos = (u.target?.alive ? u.target.pos : u.intent.aim).clone().setY(0);
      this.strikes.push({ owner: u, target: u.target, pos, age: 0, tick: 0 });
      this.events.push({ type: 'mark', at: pos.clone() });
    }
  }

  private launchSalvos(u: Unit, dt: number): void {
    for (let i = u.salvos.length - 1; i >= 0; i--) {
      const salvo = u.salvos[i]!;
      salvo.wait -= dt;
      while (salvo.wait <= 0 && salvo.left > 0) {
        u.muzzle(salvo.side, from);
        from.x -= Math.sin(u.yaw) * u.body.muzzle.z;
        from.z -= Math.cos(u.yaw) * u.body.muzzle.z;
        from.y = u.pos.y + u.body.height * 0.95;
        this.launchMissile(u, from, salvo.left - 1, u.target);
        salvo.left--;
        salvo.wait += 0.055;
      }
      if (salvo.left === 0) u.salvos.splice(i, 1);
    }
  }

  /** Direction from a muzzle to where the aimed-at thing will be. */
  aimDirection(u: Unit, muzzle: Vector3, speed: number, out: Vector3): Vector3 {
    out.copy(u.intent.aim);
    if (Number.isFinite(speed)) {
      out.addScaledVector(u.intent.aimVelocity, muzzle.distanceTo(u.intent.aim) / speed);
    }
    return out.sub(muzzle).normalize();
  }

  private fire(u: Unit, spec: WeaponSpec, side: 1 | -1): void {
    u.muzzle(side, from);
    this.aimDirection(u, from, spec.speed, dir);
    if (spec.kind === 'blade') {
      u.lunge = LUNGE_SECONDS;
      u.burst.copy(dir).multiplyScalar(LUNGE_SPEED);
      return;
    }
    if (spec.spread > 0) {
      dir.x += (this.random() - 0.5) * 2 * spec.spread;
      dir.y += (this.random() - 0.5) * 2 * spec.spread;
      dir.z += (this.random() - 0.5) * 2 * spec.spread;
      dir.normalize();
    }
    if (spec.kind === 'rail' || spec.kind === 'beam') {
      to.copy(from).addScaledVector(dir, RAIL_RANGE);
      if (dir.y < -1e-4) {
        const ground = -from.y / dir.y;
        if (ground < RAIL_RANGE) to.copy(from).addScaledVector(dir, ground);
      }
      if (spec.kind === 'rail') this.pierce(u, spec, from, to);
      else this.burn(u, from, to, spec.damage, spec.impact, spec.siege);
    } else {
      this.fireProjectile(u, spec.kind === 'shell' ? 'shell' : spec.id === 'gatling' ? 'slug' : 'pulse', from,
        dir.multiplyScalar(spec.speed), { ...spec, radius: spec.kind === 'shell' ? 1 : 0.4 });
      to.copy(from);
    }
    this.events.push({ type: 'shot', unit: u, weapon: spec.id, side, from: from.clone(), to: to.clone() });
  }

  private pierce(u: Unit, spec: WeaponSpec, a: Vector3, b: Vector3): void {
    for (const e of this.units) {
      if (!e.alive || e.team === u.team) continue;
      const t = hitCylinder(a, b, e.pos.x, e.pos.z, e.body.radius + 0.4, e.pos.y, e.pos.y + e.body.height);
      if (t >= 0) this.hurt(e, u, spec.damage, spec.impact, point.lerpVectors(a, b, t));
    }
    for (let i = 0; i < this.pillars.length; i++) {
      const p = this.pillars[i]!;
      const t = p.standing ? hitCylinder(a, b, p.x, p.z, p.radius, 0, p.height) : -1;
      if (t >= 0) this.hurtPillar(i, spec.damage * spec.siege, point.lerpVectors(a, b, t));
    }
  }

  /** A beam that stops at the first thing it meets; moves `b` to where it ends. */
  burn(u: Unit, a: Vector3, b: Vector3, damage: number, impact: number, siege: number): void {
    const hit = this.firstHit(a, b, u.team, 0.3);
    if (!hit) return;
    b.lerpVectors(a, b, hit.t);
    if (hit.unit) this.hurt(hit.unit, u, damage, impact, b);
    else this.hurtPillar(hit.pillar, damage * siege, b);
  }

  private runLunge(u: Unit, dt: number): void {
    u.lunge -= dt;
    const t = u.target;
    let reached = false;
    if (t?.alive) {
      t.centre(to);
      u.centre(from);
      const gap = from.distanceTo(to) - t.body.radius - u.body.radius;
      reached = gap < CUT_RANGE * 0.45;
      if (from.distanceTo(to) < LUNGE_RANGE + t.body.radius) {
        u.burst.copy(to).sub(from).normalize().multiplyScalar(LUNGE_SPEED);
      }
    }
    if (reached || u.lunge <= 0) {
      u.lunge = 0;
      u.burst.multiplyScalar(0.15);
      u.vel.y = Math.max(u.vel.y, 0);
      this.cut(u);
    }
  }

  private cut(u: Unit): void {
    const { damage, impact, siege } = u.left!.spec;
    u.sinceSlash = 0;
    this.events.push({ type: 'slash', unit: u });
    u.centre(from);
    for (const e of this.units) {
      if (!e.alive || e.team === u.team) continue;
      const d = distanceToCylinder(from, e.pos.x, e.pos.z, e.body.radius, e.pos.y, e.pos.y + e.body.height);
      const bearing = Math.atan2(e.pos.x - u.pos.x, e.pos.z - u.pos.z);
      if (d <= CUT_RANGE && Math.abs(angleBetween(u.yaw, bearing)) < 1.2) {
        this.hurt(e, u, damage, impact, e.centre(point));
      }
    }
    for (let i = 0; i < this.pillars.length; i++) {
      const p = this.pillars[i]!;
      if (p.standing && distanceToCylinder(from, p.x, p.z, p.radius, 0, p.height) < CUT_RANGE * 0.6) {
        this.hurtPillar(i, damage * siege, from);
      }
    }
  }

  private flyProjectiles(dt: number): void {
    const list = this.projectiles;
    for (let i = list.length - 1; i >= 0; i--) {
      if (this.flies(list[i]!, dt)) continue;
      list[i] = list[list.length - 1]!;
      list.pop();
    }
  }

  /** Moves one projectile; returns false when it is spent. */
  private flies(p: Projectile, dt: number): boolean {
    p.life -= dt;
    if (p.guidance) {
      const target = p.target?.alive ? p.target.centre(to) : null;
      if (target && p.target!.evading > 0 && p.pos.distanceTo(target) < SHAKE_RANGE) p.guidance.tracking = false;
      steer(p.pos, p.vel, p.guidance, target, dt);
    }
    from.copy(p.pos);
    p.pos.addScaledVector(p.vel, dt);
    const hit = this.firstHit(from, p.pos, p.owner.team, p.radius);
    if (hit) {
      // Rounds pass through a mech that is inside its dodge window.
      if (hit.unit && hit.unit.evading > 0) {
        this.events.push({ type: 'evade', unit: hit.unit });
        if (p.guidance) p.guidance.tracking = false;
        return p.life > 0;
      }
      p.pos.lerpVectors(from, p.pos, hit.t);
      if (p.splash > 0) {
        this.blast(p.pos, p.splash, p.damage, p.impact, p.siege, p.owner);
      } else {
        if (hit.unit) this.hurt(hit.unit, p.owner, p.damage, p.impact, p.pos);
        else this.hurtPillar(hit.pillar, p.damage * p.siege, p.pos);
        this.events.push({ type: 'impact', at: p.pos.clone() });
      }
      return false;
    }
    const ground = p.pos.y <= 0;
    if (ground || Math.hypot(p.pos.x, p.pos.z) > ARENA_RADIUS + 2) {
      if (ground && from.y > p.pos.y) p.pos.lerpVectors(from, p.pos, Math.max(0, from.y / (from.y - p.pos.y)));
      if (p.splash > 0) this.blast(p.pos, p.splash, p.damage, p.impact, p.siege, p.owner);
      else if (p.pos.y < 30) this.events.push({ type: 'impact', at: p.pos.clone() });
      return false;
    }
    if (p.life > 0) return true;
    if (p.splash > 0) this.blast(p.pos, p.splash, p.damage, p.impact, p.siege, p.owner);
    return false;
  }

  private burnStrikes(dt: number): void {
    for (let i = this.strikes.length - 1; i >= 0; i--) {
      const s = this.strikes[i]!;
      const before = s.age;
      s.age += dt;
      if (s.age < ION.lock && s.target?.alive) {
        to.copy(s.target.pos).setY(0).sub(s.pos);
        const gap = to.length();
        if (gap > 1e-3) s.pos.addScaledVector(to, Math.min(1, (58 * dt) / gap));
      }
      if (before < ION.fire && s.age >= ION.fire) this.events.push({ type: 'ion', at: s.pos.clone() });
      if (s.age >= ION.fire) {
        s.tick -= dt;
        while (s.tick <= 0) {
          s.tick += ION.tick;
          this.strikeTick(s);
        }
      }
      if (s.age >= ION.end) this.strikes.splice(i, 1);
    }
  }

  private strikeTick(s: Strike): void {
    for (const u of this.units) {
      if (!u.alive || u.team === s.owner.team) continue;
      if (Math.hypot(u.pos.x - s.pos.x, u.pos.z - s.pos.z) > ION.radius + u.body.radius) continue;
      this.hurt(u, s.owner, ION.damage, ION.impact, u.centre(point));
    }
    for (let i = 0; i < this.pillars.length; i++) {
      const p = this.pillars[i]!;
      if (p.standing && Math.hypot(p.x - s.pos.x, p.z - s.pos.z) < ION.radius + p.radius) {
        this.hurtPillar(i, ION.damage * 2, point.set(p.x, p.height, p.z));
      }
    }
  }

  private spreadRings(dt: number): void {
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const ring = this.rings[i]!;
      ring.radius += ring.speed * dt;
      for (const u of this.units) {
        if (!u.alive || u.team === ring.owner.team || ring.hit.has(u)) continue;
        const d = Math.hypot(u.pos.x - ring.pos.x, u.pos.z - ring.pos.z);
        if (Math.abs(d - ring.radius) > RING.band || u.pos.y > RING.height) continue;
        ring.hit.add(u);
        this.hurt(u, ring.owner, RING.damage, RING.impact, u.centre(point));
      }
      if (ring.radius > RING.reach) this.rings.splice(i, 1);
    }
  }

  private fall(u: Unit, dt: number): void {
    const before = u.wreck;
    u.wreck += dt;
    const end = u.kind === 'boss' ? 3.4 : u.kind === 'drone' ? 0.25 : 0.9;
    if (before < end && u.wreck >= end) this.events.push({ type: 'collapse', unit: u });
    const pop = u.kind === 'boss' ? 0.28 : 0.3;
    if (u.wreck < end && Math.floor(before / pop) !== Math.floor(u.wreck / pop)) {
      const r = u.body.radius * 1.4;
      point.set(
        u.pos.x + (this.random() - 0.5) * 2 * r,
        u.pos.y + this.random() * u.body.height,
        u.pos.z + (this.random() - 0.5) * 2 * r,
      );
      this.events.push({ type: 'blast', at: point.clone(), radius: u.body.radius * 0.9 });
    }
    if (u.kind !== 'drone' && u.pos.y > 0) {
      // A flying boss goes down slowly, so that its end can be watched.
      u.vel.y -= (u.kind === 'boss' ? 12 : GRAVITY) * dt;
      u.pos.y = Math.max(0, u.pos.y + u.vel.y * dt);
    }
    u.vel.x *= Math.exp(-3 * dt);
    u.vel.z *= Math.exp(-3 * dt);
    u.pos.x += u.vel.x * dt;
    u.pos.z += u.vel.z * dt;
    const out = Math.hypot(u.pos.x, u.pos.z);
    const limit = ARENA_RADIUS - u.body.radius;
    if (out > limit) {
      u.pos.x *= limit / out;
      u.pos.z *= limit / out;
    }
  }
}
