import { Vector3 } from 'three';

export const CELLS = 8;
const CLIMB_SECONDS = 0.38;
const TURN_RATE = 3.1;
const CRUISE = 105;
const LAUNCH = 48;
const PASS_RANGE = 14;
/** A quick boost shakes off every missile closer than this, in metres. */
export const SHAKE_RANGE = 40;

/** Flight state a missile carries on top of its position and velocity. */
export interface Guidance {
  age: number;
  /** False once the missile has flown past its target or was shaken off. */
  tracking: boolean;
  closest: number;
}

export function newGuidance(): Guidance {
  return { age: 0, tracking: true, closest: Infinity };
}

/** Launch velocity of one cell: up and back out of the pod, fanned out so that the salvo spreads. */
export function launchVelocity(yaw: number, cell: number, out: Vector3): Vector3 {
  const fan = ((cell % CELLS) / (CELLS - 1) - 0.5) * 2;
  const back = cell % 2 === 0 ? 0.1 : 0.35;
  out.set(
    Math.cos(yaw) * fan * 0.75 - Math.sin(yaw) * back,
    1,
    -Math.sin(yaw) * fan * 0.75 - Math.cos(yaw) * back,
  );
  return out.normalize().multiplyScalar(LAUNCH);
}

const want = new Vector3();
const axis = new Vector3();

/** Climbs first, then turns toward the target at a limited rate, so a quick dash can shake it off. */
export function steer(pos: Vector3, vel: Vector3, g: Guidance, target: Vector3 | null, dt: number): void {
  g.age += dt;
  const speed = vel.length();
  const faster = Math.min(CRUISE, speed + (g.age < CLIMB_SECONDS ? 30 : 190) * dt);
  vel.multiplyScalar(faster / speed);
  if (!target || !g.tracking || g.age < CLIMB_SECONDS) return;
  want.copy(target).sub(pos);
  const distance = want.length();
  if (distance > g.closest + 1 && g.closest < PASS_RANGE) {
    g.tracking = false;
    return;
  }
  g.closest = Math.min(g.closest, distance);
  const angle = vel.angleTo(want);
  if (angle < 1e-4) return;
  axis.crossVectors(vel, want);
  if (axis.lengthSq() < 1e-8) axis.set(1, 0, 0);
  // Missiles turn harder late in flight, which keeps them from circling the target.
  const rate = TURN_RATE * (1 + Math.min(1.2, g.age * 0.5));
  vel.applyAxisAngle(axis.normalize(), Math.min(angle, rate * dt));
}
