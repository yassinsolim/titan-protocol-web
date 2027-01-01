import type { Vector3 } from 'three';

/**
 * Where the segment a→b enters an upright cylinder, as a fraction of its length; -1 when it misses.
 * A segment that starts inside enters at 0.
 */
export function hitCylinder(
  a: Vector3, b: Vector3, x: number, z: number, radius: number, bottom: number, top: number,
): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const ox = a.x - x;
  const oz = a.z - z;
  let enter = 0;
  let leave = 1;
  const qa = dx * dx + dz * dz;
  const qc = ox * ox + oz * oz - radius * radius;
  if (qa < 1e-9) {
    if (qc > 0) return -1;
  } else {
    const qb = ox * dx + oz * dz;
    const disc = qb * qb - qa * qc;
    if (disc < 0) return -1;
    const root = Math.sqrt(disc);
    enter = Math.max(enter, (-qb - root) / qa);
    leave = Math.min(leave, (-qb + root) / qa);
  }
  if (Math.abs(dy) < 1e-9) {
    if (a.y < bottom || a.y > top) return -1;
  } else {
    const t1 = (bottom - a.y) / dy;
    const t2 = (top - a.y) / dy;
    enter = Math.max(enter, Math.min(t1, t2));
    leave = Math.min(leave, Math.max(t1, t2));
  }
  return enter <= leave ? enter : -1;
}

/** Distance from a point to an upright cylinder, 0 inside it. */
export function distanceToCylinder(
  p: Vector3, x: number, z: number, radius: number, bottom: number, top: number,
): number {
  const side = Math.max(0, Math.hypot(p.x - x, p.z - z) - radius);
  const up = Math.max(0, bottom - p.y, p.y - top);
  return Math.hypot(side, up);
}

/** Signed shortest turn from one heading to another. */
export function angleBetween(from: number, to: number): number {
  const d = (to - from) % (2 * Math.PI);
  return d > Math.PI ? d - 2 * Math.PI : d < -Math.PI ? d + 2 * Math.PI : d;
}

export function turnToward(from: number, to: number, step: number): number {
  const d = angleBetween(from, to);
  return Math.abs(d) <= step ? to : from + Math.sign(d) * step;
}

/** Small seeded generator, so battles can be replayed in tests. */
export function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
