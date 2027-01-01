import { Vector3 } from 'three';
import { hitCylinder } from '../combat/geometry.ts';
import type { Unit } from '../combat/unit.ts';
import { ARENA_RADIUS, ION, RING, type World } from '../combat/world.ts';
import { HumanAim, reactionTime } from './aim.ts';

export interface Pilot {
  /** Distance the pilot likes to fight at, in metres. */
  range: number;
  /** Typical seconds before the pilot reacts to something new; each reaction differs a little. */
  reaction: number;
  /** Chance to dodge a shot the pilot has seen coming. */
  evasion: number;
  /** Unsteadiness of the hand in metres at the target. */
  wobble: number;
  /** Share of the time spent firing. */
  aggression: number;
}

export type RivalPhase = 'approach' | 'duel' | 'evade' | 'press' | 'recover';

export interface Situation {
  distance: number;
  range: number;
  /** Armor left, 0 to 1. */
  armor: number;
  kits: number;
  /** The pilot's own stagger, 0 to 100. */
  stagger: number;
  /** The pilot has noticed that the target's stance is broken. */
  targetBroken: boolean;
  /** Seconds in the current phase. */
  elapsed: number;
}

const RECOVER_BELOW = 0.35;
const RECOVER_SECONDS = 1.1;
const EVADE_SECONDS = 1.6;

export function nextRivalPhase(phase: RivalPhase, s: Situation): RivalPhase {
  if (phase === 'recover' && s.elapsed < RECOVER_SECONDS) return 'recover';
  if (s.targetBroken) return 'press';
  if (s.armor < RECOVER_BELOW && s.kits > 0) return 'recover';
  if (phase === 'evade' && s.elapsed < EVADE_SECONDS) return 'evade';
  if (s.stagger > 68 && phase !== 'evade') return 'evade';
  // Different limits for entering and leaving keep the pilot from flickering between two phases.
  if (s.distance > s.range * (phase === 'approach' ? 1.15 : 1.6)) return 'approach';
  return 'duel';
}

const centre = new Vector3();
const eye = new Vector3();
const ahead = new Vector3();
const motion = new Vector3();

/** Fastest motion that shots are led by; nobody leads a quick boost by its full speed. */
const MAX_LEAD = 45;
/** Target stagger above which heavy shots and pods are worth spending to break it. */
const NEAR_BREAK = 55;

/** Flies a mech the way a person would: late, a little off target, never still, and quick to punish a broken stance. */
export class RivalBrain {
  phase: RivalPhase = 'approach';
  private readonly unit: Unit;
  private readonly pilot: Pilot;
  readonly aim: HumanAim;
  /** Seconds the target's stance has been broken, and when the pilot notices. */
  private brokenFor = 0;
  private noticeAt = 0;
  /** Seconds the target has been out of cover, and when the pilot has taken that in. */
  private clearFor = 0;
  private seesAt = 0;
  private elapsed = 0;
  private strafe: 1 | -1 = 1;
  private strafeLeft = 0;
  private burstLeft = 0;
  private pauseLeft = 0.6;
  private hopLeft = 0;
  private dodgeIn = -1;
  private alertLeft = 0;
  private wobbleTime = 0;
  private podWait = 2;

  constructor(unit: Unit, pilot: Pilot, random: () => number) {
    this.unit = unit;
    this.pilot = pilot;
    this.aim = new HumanAim(pilot.reaction, random);
  }

  think(world: World, dt: number): void {
    const { unit: u, pilot } = this;
    const { intent } = u;
    intent.left = intent.right = intent.podLeft = intent.podRight = intent.repair = intent.jump = false;
    intent.moveX = intent.moveZ = 0;
    if (!u.target?.alive) u.target = world.nearestEnemy(u);
    const t = u.target;
    if (!t) return;

    u.centre(eye);
    const clear = world.clear(eye, t.centre(centre));
    this.lookAt(t, clear, dt);
    // From here on the pilot goes by what it believes, not by where the target is.
    const dx = this.aim.pos.x - u.pos.x;
    const dz = this.aim.pos.z - u.pos.z;
    const distance = Math.hypot(dx, dz);
    this.elapsed += dt;
    const next = nextRivalPhase(this.phase, {
      distance, range: pilot.range, armor: u.ap / u.stats.armor, kits: u.kits,
      stagger: u.stagger.value, targetBroken: this.noticesBreak(world, t, dt), elapsed: this.elapsed,
    });
    if (next !== this.phase) {
      this.phase = next;
      this.elapsed = 0;
      // Whatever is ready goes into the opening.
      if (next === 'press') this.podWait = Math.min(this.podWait, 0.15);
    }

    this.steer(world, dx / (distance || 1), dz / (distance || 1), distance, dt);
    this.avoid(world, dt);
    this.attack(world, t, distance, this.noticesTarget(world, clear, dt), dt);
    if (this.phase === 'recover' && this.elapsed > pilot.reaction) intent.repair = true;
  }

  /** A target that comes out of cover is not shot at before the pilot can have seen it. */
  private noticesTarget(world: World, clear: boolean, dt: number): boolean {
    if (!clear) {
      this.clearFor = 0;
      return false;
    }
    if (this.clearFor === 0) this.seesAt = reactionTime(this.pilot.reaction, world.random);
    this.clearFor += dt;
    return this.clearFor >= this.seesAt;
  }

  private noticesBreak(world: World, t: Unit, dt: number): boolean {
    if (!t.stunned) {
      this.brokenFor = 0;
      return false;
    }
    if (this.brokenFor === 0) this.noticeAt = reactionTime(this.pilot.reaction, world.random);
    this.brokenFor += dt;
    return this.brokenFor >= this.noticeAt;
  }

  private lookAt(t: Unit, clear: boolean, dt: number): void {
    const { aim, pilot, unit: u } = this;
    eye.copy(u.pos).setY(u.pos.y + u.body.muzzle.y);
    aim.update(eye, clear ? t.centre(centre) : null, motion.copy(t.vel).add(t.burst), t.body.radius + 1, dt);
    aim.point(eye, u.intent.aim);
    this.wobbleTime += dt;
    const w = this.wobbleTime;
    u.intent.aim.x += (Math.sin(w * 1.9) + 0.4 * Math.sin(w * 7.3)) * pilot.wobble;
    u.intent.aim.y += Math.sin(w * 2.7 + 1) * pilot.wobble * 0.5;
    u.intent.aim.z += (Math.cos(w * 1.5) + 0.4 * Math.cos(w * 6.1)) * pilot.wobble;
    u.intent.aimVelocity.copy(aim.vel).multiplyScalar(0.9).clampLength(0, MAX_LEAD);
  }

  private steer(world: World, nx: number, nz: number, distance: number, dt: number): void {
    const { unit: u, pilot, phase } = this;
    const { intent } = u;
    this.strafeLeft -= dt;
    if (this.strafeLeft <= 0) {
      this.strafe = world.random() < 0.5 ? 1 : -1;
      this.strafeLeft = 0.9 + world.random() * 1.8;
      if (world.random() < 0.35) this.hopLeft = 0.25 + world.random() * 0.5;
    }
    const wanted = phase === 'press' ? pilot.range * 0.45 : phase === 'recover' ? pilot.range * 1.8 : pilot.range;
    const radial = Math.max(-1, Math.min(1, (distance - wanted) / 18));
    const sideways = phase === 'press' ? 0.35 : phase === 'evade' ? 1.3 : 0.9;
    let mx = nx * radial - nz * this.strafe * sideways;
    let mz = nz * radial + nx * this.strafe * sideways;

    const out = Math.hypot(u.pos.x, u.pos.z);
    const edge = Math.max(0, (out - (ARENA_RADIUS - 28)) / 20);
    if (edge > 0) {
      mx -= (u.pos.x / out) * edge * 1.6;
      mz -= (u.pos.z / out) * edge * 1.6;
    }
    eye.copy(u.pos).setY(u.pos.y + 1);
    ahead.set(eye.x + mx * 16, eye.y, eye.z + mz * 16);
    for (const p of world.pillars) {
      if (!p.standing || u.pos.y > p.height) continue;
      if (hitCylinder(eye, ahead, p.x, p.z, p.radius + u.body.radius, 0, p.height) < 0) continue;
      // Go around the side the pillar is not on.
      const side = (p.x - u.pos.x) * mz - (p.z - u.pos.z) * mx > 0 ? -1 : 1;
      mx += mz * side * 1.4;
      mz -= mx * side * 1.4;
      break;
    }
    intent.moveX = mx;
    intent.moveZ = mz;
    this.hopLeft -= dt;
    intent.jump = this.hopLeft > 0 && u.energy > u.stats.energy * 0.35;
    if (phase === 'approach' && distance > pilot.range * 2 && u.energy > u.stats.energy * 0.8) intent.dash = true;
    // Boosts in while the target cannot answer.
    if (phase === 'press' && distance > wanted + 22 && u.sinceDash > 0.7 && u.energy > u.stats.energy * 0.4) intent.dash = true;
  }

  /** Sees danger, needs its reaction time, and then sometimes dodges it. */
  private avoid(world: World, dt: number): void {
    const { unit: u, pilot } = this;
    const { intent } = u;
    this.alertLeft -= dt;
    if (this.dodgeIn >= 0) {
      this.dodgeIn -= dt;
      if (this.dodgeIn < 0) intent.dash = true;
    } else if (this.alertLeft <= 0 && this.threatened(world)) {
      // A frame with cheap boosts can afford to dodge more of what comes.
      const boosts = u.energy / u.body.dashCost;
      this.alertLeft = boosts > 4 ? 0.5 : 0.9;
      if (world.random() < pilot.evasion) this.dodgeIn = reactionTime(pilot.reaction, world.random);
    }
    const ring = world.rings.some((r) => r.owner.team !== u.team
      && Math.hypot(u.pos.x - r.pos.x, u.pos.z - r.pos.z) - r.radius < r.speed * 0.42
      && Math.hypot(u.pos.x - r.pos.x, u.pos.z - r.pos.z) > r.radius - RING.band);
    if (ring) intent.jump = true;
    for (const s of world.strikes) {
      if (s.owner.team === u.team || s.age > ION.end) continue;
      if (s.age > ION.lock && Math.hypot(u.pos.x - s.pos.x, u.pos.z - s.pos.z) < ION.radius + 8) intent.dash = true;
    }
  }

  private threatened(world: World): boolean {
    const u = this.unit;
    u.centre(centre);
    for (const p of world.projectiles) {
      if (p.owner.team === u.team || p.damage < 120) continue;
      ahead.copy(p.pos).addScaledVector(p.vel, this.pilot.reaction + 0.25);
      if (hitCylinder(p.pos, ahead, u.pos.x, u.pos.z, u.body.radius + 5, u.pos.y - 4, u.pos.y + u.body.height + 4) >= 0) {
        return true;
      }
    }
    const t = u.target;
    return !!t && (t.lunge > 0 || (t.left?.spec.charged === true && t.left.charge > 0.05));
  }

  private attack(world: World, t: Unit, distance: number, sees: boolean, dt: number): void {
    const { unit: u, pilot, phase } = this;
    const { intent } = u;
    this.podWait -= dt;
    if (this.burstLeft > 0) this.burstLeft -= dt;
    else {
      this.pauseLeft -= dt;
      if (this.pauseLeft <= 0) {
        this.burstLeft = 0.6 + world.random() * 2.2 * pilot.aggression;
        this.pauseLeft = (1.3 - pilot.aggression) * (0.4 + world.random());
      }
    }
    const firing = phase === 'press' || (this.burstLeft > 0 && phase !== 'recover');
    if (firing && sees) {
      const left = u.left!.spec;
      const right = u.right!.spec;
      // The big single hits are kept for a target that is open or nearly so.
      const opening = phase === 'press' || t.stagger.value > NEAR_BREAK || this.elapsed > 2.5;
      intent.left = left.kind === 'blade' ? distance < 46 && opening : left.charged ? opening : true;
      intent.right = right.kind !== 'shell' || opening;
    }
    if (this.podWait > 0 || phase === 'recover') return;
    u.pods.forEach((pod, i) => {
      if (pod.cooldown > 0 || this.podWait > 0) return;
      const use = pod.id === 'aegis' ? u.stagger.value > 40 || phase === 'evade' : phase === 'press' || sees || pod.id === 'missiles';
      if (!use) return;
      intent[i === 0 ? 'podLeft' : 'podRight'] = true;
      this.podWait = phase === 'press' ? 0.3 : 1.2 + world.random() * 2.5;
    });
  }
}
