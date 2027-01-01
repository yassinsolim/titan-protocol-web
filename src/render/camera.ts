import { PerspectiveCamera, Vector3 } from 'three';
import { angleBetween, hitCylinder } from '../combat/geometry.ts';
import type { Unit } from '../combat/unit.ts';
import { ARENA_RADIUS, type World } from '../combat/world.ts';

const MAX_PITCH = 1.1;
/** Seconds the camera leaves the view alone after the pilot moved it. */
const HANDS_OFF = 0.35;
/** Cosine of the cone in which weapons track the target by themselves. */
const LOCK_CONE = Math.cos(0.5);

const aim = new Vector3();
const eye = new Vector3();
const pivot = new Vector3();
const forward = new Vector3();
const body = new Vector3();

/** Shortest way the arena wall may push the camera to its pivot. */
const CLOSEST = 5;
/** The same for pillars, in mech heights. Any closer and the mech would leave the picture. */
const PILLAR_CLOSEST = 1.05;
/** Room the camera keeps to pillars. */
const CLEARANCE = 0.8;
/** How far the view rises and moves over the shoulder when it has no room behind, in mech heights. */
const RISE = 0.62;
const ASIDE = 0.34;
const SHOULDER = 2.6;
/** Above the arena wall the view may back out over its ledge, as far as the stands. */
const WALL_TOP = 15;
const LEDGE = 4;

/** Third-person camera: free look, pulled gently toward the locked target. */
export class CameraRig {
  readonly camera = new PerspectiveCamera(62, 1, 0.3, 1400);
  yaw = 0;
  pitch = -0.1;
  /** True while the target is inside the lock cone. */
  locked = false;
  steady = false;
  private sinceLook = 1;
  private trauma = 0;
  /** Last target, which the view stays on while its wreck burns. */
  private watched: Unit | null = null;
  private kick = 0;
  private distance = 19;
  /** 0 with room behind the mech, 1 with its back to a wall. */
  private cramped = 0;
  private readonly smooth = new Vector3();

  reset(player: Unit): void {
    this.yaw = player.yaw;
    this.pitch = -0.08;
    this.trauma = this.kick = 0;
    this.watched = null;
    this.smooth.copy(player.pos);
    this.cramped = 0;
  }

  look(dx: number, dy: number): void {
    if (dx === 0 && dy === 0) return;
    this.sinceLook = 0;
    this.yaw -= dx;
    this.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, this.pitch - dy));
  }

  shake(amount: number): void {
    if (!this.steady) this.trauma = Math.min(1, this.trauma + amount);
  }

  /** Widens the view for a moment, for the quick boost. */
  punch(): void {
    if (!this.steady) this.kick = 1;
  }

  /** Turns the view toward the target and writes where the weapons should point. */
  aimAt(player: Unit, dt: number): void {
    this.sinceLook += dt;
    const t = player.target ?? this.watched;
    this.watched = t;
    forward.set(Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch));
    eye.copy(player.pos).y += player.body.height * 0.8;
    this.locked = false;
    if (t) {
      t.centre(aim).sub(eye);
      const flat = Math.hypot(aim.x, aim.z);
      const wantYaw = Math.atan2(aim.x, aim.z);
      const wantPitch = Math.atan2(aim.y, flat) * 0.75 - 0.06;
      if (this.sinceLook > HANDS_OFF) {
        const pull = 1 - Math.exp(-6.5 * dt);
        this.yaw += angleBetween(this.yaw, wantYaw) * pull;
        this.pitch += (wantPitch - this.pitch) * pull;
      }
      this.locked = t.alive && aim.normalize().dot(forward) > LOCK_CONE;
    }
    const { intent } = player;
    if (this.locked) {
      t!.centre(intent.aim);
      intent.aimVelocity.copy(t!.vel).add(t!.burst);
    } else {
      intent.aim.copy(eye).addScaledVector(forward, 140);
      if (intent.aim.y < 0) intent.aim.copy(eye).addScaledVector(forward, eye.y / -forward.y);
      intent.aimVelocity.set(0, 0, 0);
    }
  }

  update(player: Unit, world: World, time: number, dt: number): void {
    const { camera } = this;
    this.smooth.lerp(player.pos, 1 - Math.exp(-14 * dt));
    const h = player.body.height;
    const rx = -Math.cos(this.yaw);
    const rz = Math.sin(this.yaw);
    // Higher when looking down, or the mech would cover what it fights.
    const above = h * (0.98 + 0.55 * Math.max(0, -this.pitch));
    const place = (share: number) => {
      const aside = SHOULDER + h * ASIDE * share;
      pivot.set(this.smooth.x + rx * aside, this.smooth.y + above + h * RISE * share, this.smooth.z + rz * aside);
    };
    forward.set(Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch));
    const want = h * 1.75 + this.kick * 2.5;
    place(0);
    const squeeze = Math.min(1, Math.max(0, 1.25 * (1 - this.room(world, want, h) / want)));
    // Rises quickly when the mech backs into something, and sinks slowly enough not to bob between pillars.
    this.cramped += (squeeze - this.cramped) * (1 - Math.exp(-(squeeze > this.cramped ? 9 : 3) * dt));
    place(this.cramped);
    body.copy(this.smooth).setY(pivot.y);
    // The smoothed position cuts corners that the mech went around.
    this.leavePillars(world, body);
    for (const p of world.pillars) {
      // The pivot itself must not end up inside a pillar beside the mech.
      const t = p.standing ? hitCylinder(body, pivot, p.x, p.z, p.radius + CLEARANCE, 0, p.height + CLEARANCE) : -1;
      if (t >= 0) pivot.lerpVectors(body, pivot, t);
    }
    const room = this.room(world, want, h);
    // Comes in at once when something is in the way, and drifts back out.
    this.distance = Math.min(room, this.distance + (room - this.distance) * (1 - Math.exp(-4 * dt)));
    camera.position.copy(pivot).addScaledVector(forward, -this.distance);
    camera.position.y = Math.max(0.9, camera.position.y);
    this.leavePillars(world, camera.position);

    this.trauma = Math.max(0, this.trauma - 1.7 * dt);
    this.kick *= Math.exp(-5 * dt);
    const s = this.trauma * this.trauma;
    camera.position.x += Math.sin(time * 71) * s * 0.7;
    camera.position.y += Math.sin(time * 83 + 2) * s * 0.7;
    camera.rotation.set(this.pitch, this.yaw + Math.PI, Math.sin(time * 64 + 4) * s * 0.03, 'YXZ');
    camera.fov = 62 + this.kick * 13;
    camera.updateProjectionMatrix();
  }

  /** Free way behind the pivot, up to `want`. */
  private room(world: World, want: number, height: number): number {
    eye.copy(pivot).addScaledVector(forward, -want);
    let free = want;
    const out = Math.hypot(eye.x, eye.z);
    const limit = ARENA_RADIUS + (eye.y < WALL_TOP ? -1 : LEDGE);
    if (out > limit) free = Math.min(free, want - (out - limit) * 1.1);
    free = Math.max(CLOSEST, free);
    const closest = Math.min(free, height * PILLAR_CLOSEST);
    for (const p of world.pillars) {
      if (!p.standing) continue;
      const t = hitCylinder(pivot, eye, p.x, p.z, p.radius + CLEARANCE, 0, p.height + CLEARANCE);
      if (t >= 0) free = Math.min(free, Math.max(closest, t * want));
    }
    return free;
  }

  /** Moves a point that is inside a pillar out through its nearest side. */
  private leavePillars(world: World, at: Vector3): void {
    for (const p of world.pillars) {
      if (!p.standing || at.y > p.height + CLEARANCE) continue;
      const gap = Math.hypot(at.x - p.x, at.z - p.z);
      const least = p.radius + CLEARANCE;
      if (gap >= least) continue;
      at.x = p.x + ((at.x - p.x) * least) / (gap || 1);
      at.z = p.z + ((at.z - p.z) * least) / (gap || 1);
    }
  }
}
