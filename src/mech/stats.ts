import { FRAMES, PODS, REFERENCE_LOAD, WEAPONS, type Loadout, type WeaponSpec } from './parts.ts';

export interface MechStats {
  armor: number;
  energy: number;
  /** Energy per second. */
  regen: number;
  /** Metres per second. */
  speed: number;
  /** Tonnes. */
  weight: number;
  /** Impact needed to fill the stagger meter. */
  stability: number;
  /** Energy the parts keep for themselves. */
  load: number;
}

const REGEN_PER_CAPACITY = 0.42;
const STABILITY_PER_TONNE = 6;

export function mechStats(loadout: Loadout): MechStats {
  const frame = FRAMES[loadout.frame];
  const parts = [WEAPONS[loadout.left], WEAPONS[loadout.right], PODS[loadout.podLeft], PODS[loadout.podRight]];
  let carried = 0;
  let load = 0;
  let armor = frame.armor;
  for (const part of parts) {
    carried += part.weight;
    load += part.draw;
    armor += part.plating;
  }
  const weight = frame.weight + carried;
  const energy = frame.energy - load;
  return {
    armor,
    energy,
    regen: energy * REGEN_PER_CAPACITY,
    speed: frame.boost * Math.sqrt((frame.weight + REFERENCE_LOAD) / weight),
    weight,
    stability: frame.stability + carried * STABILITY_PER_TONNE,
    load,
  };
}

/** Damage per second over a whole magazine, including its windups and reload. */
export function sustainedDps(w: WeaponSpec): number {
  const between = w.charged ? w.interval + w.windup : w.interval;
  return (w.magazine * w.damage) / (w.windup + (w.magazine - 1) * between + w.reload);
}
