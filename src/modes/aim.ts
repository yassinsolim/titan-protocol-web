import { Vector3 } from 'three';
import { angleBetween } from '../combat/geometry.ts';

/** Limits of the reaction to something new, in seconds. */
export const REACTION = { least: 0.17, most: 0.26 };

/** One reaction time: spread around the pilot's own, and never outside what people manage. */
export function reactionTime(typical: number, random: () => number): number {
  const spread = (random() + random() + random()) / 1.5 - 1;
  return Math.min(REACTION.most, Math.max(REACTION.least, typical * (1 + spread * 0.22)));
}

/** Seconds a hand needs to move the aim by `distance` onto something `width` wide (Fitts's law), both in radians. */
export function fittsTime(distance: number, width: number): number {
  return 0.07 + 0.07 * Math.log2(distance / width + 1);
}

interface Sight {
  time: number;
  pos: Vector3;
  vel: Vector3;
}

/** Errors above this many target widths are fixed with one quick movement, smaller ones by tracking. */
const FLICK = 1.1;
/** Share of the target's angular speed that tracking keeps up with. */
const PURSUIT = 0.92;

/** Seconds for which a target that went out of sight is still expected to keep moving. */
const MEMORY = 0.5;

const toward = new Vector3();

/**
 * Aims the way a hand does. It knows the target only as it was one reaction time ago and guesses where it is now from its
 * speed then. So a sudden quick boost is first missed, then chased with a fast movement that lands past the target.
 */
export class HumanAim {
  yaw = 0;
  pitch = 0;
  /** What the pilot believes about the target. */
  readonly pos = new Vector3();
  readonly vel = new Vector3();
  private readonly seen: Sight[] = [];
  private time = 0;
  private flick: { yaw: number; pitch: number; byYaw: number; byPitch: number; age: number; time: number } | null = null;
  private lastYaw = 0;
  private lastPitch = 0;
  private readonly reaction: number;
  private readonly random: () => number;

  constructor(reaction: number, random: () => number) {
    this.reaction = reaction;
    this.random = random;
  }

  get flicking(): boolean {
    return this.flick !== null;
  }

  /** `pos` is null while the target is out of sight; `width` is its size in metres. */
  update(eye: Vector3, pos: Vector3 | null, vel: Vector3, width: number, dt: number): void {
    this.time += dt;
    if (pos || this.seen.length === 0) this.seen.push({ time: this.time, pos: (pos ?? eye).clone(), vel: vel.clone() });
    const then = this.time - this.reaction;
    while (this.seen.length > 1 && this.seen[1]!.time <= then + 1e-6) this.seen.shift();
    const old = this.seen[0]!;
    const first = this.pos.lengthSq() === 0;
    this.vel.copy(old.vel);
    this.pos.copy(old.pos).addScaledVector(old.vel, Math.min(this.time - old.time, this.reaction + MEMORY));

    toward.copy(this.pos).sub(eye);
    const distance = Math.max(1, toward.length());
    const yaw = Math.atan2(toward.x, toward.z);
    const pitch = Math.asin(toward.y / distance);
    if (first) {
      this.yaw = this.lastYaw = yaw;
      this.pitch = this.lastPitch = pitch;
      return;
    }
    const spinYaw = angleBetween(this.lastYaw, yaw);
    const spinPitch = pitch - this.lastPitch;
    this.lastYaw = yaw;
    this.lastPitch = pitch;
    const size = Math.max(0.03, width / distance);
    const offYaw = angleBetween(this.yaw, yaw);
    const offPitch = pitch - this.pitch;
    const off = Math.hypot(offYaw, offPitch);
    if (this.flick) {
      this.runFlick(this.flick, dt);
      return;
    }
    if (off > size * FLICK) {
      // Large movements land a little long, and never in the same place twice.
      const gain = 1 + Math.min(0.12, off * 0.25) * (0.3 + 1.2 * this.random());
      this.flick = {
        yaw: this.yaw, pitch: this.pitch, byYaw: offYaw * gain, byPitch: offPitch * gain, age: 0, time: fittsTime(off, size),
      };
      this.runFlick(this.flick, dt);
      return;
    }
    const pull = 1 - Math.exp(-5 * dt);
    // The step in what is seen when a boost starts or ends is not motion to follow.
    const follow = Math.hypot(spinYaw, spinPitch) < size ? PURSUIT : 0;
    this.yaw += spinYaw * follow + offYaw * pull;
    this.pitch += spinPitch * follow + offPitch * pull;
  }

  /** A single smooth movement: slow, fast, slow. */
  private runFlick(f: NonNullable<HumanAim['flick']>, dt: number): void {
    f.age += dt;
    const s = Math.min(1, f.age / f.time);
    const share = s * s * s * (10 - 15 * s + 6 * s * s);
    this.yaw = f.yaw + f.byYaw * share;
    this.pitch = f.pitch + f.byPitch * share;
    if (s === 1) this.flick = null;
  }

  /** Point at the believed distance along the aim. */
  point(eye: Vector3, out: Vector3): Vector3 {
    const distance = eye.distanceTo(this.pos);
    return out.set(Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch))
      .multiplyScalar(distance).add(eye);
  }
}
