import {
  DEFAULT_LOADOUT, FRAME_IDS, LEFT_ARMS, PAINT_IDS, POD_IDS, RIGHT_ARMS, type Loadout,
} from '../mech/parts.ts';
import { RIVAL_IDS, type Battle, type RivalId } from './battle.ts';

export interface Save {
  loadout: Loadout;
  muted: boolean;
  /** Best winning time in seconds per rival. */
  duels: Partial<Record<RivalId, number>>;
  raid: number | null;
  gauntlet: { score: number; wave: number };
}

const KEY = 'titan-protocol';

/** Shape of a stored save before its values are checked. */
interface Stored {
  loadout?: Partial<Record<keyof Loadout, unknown>> | null;
  muted?: unknown;
  duels?: Partial<Record<RivalId, unknown>> | null;
  raid?: unknown;
  gauntlet?: { score?: unknown; wave?: unknown } | null;
}

const seconds = (v: unknown): number | null => (typeof v === 'number' && v > 0 && Number.isFinite(v) ? v : null);

/** Reads a stored save; anything missing or unknown falls back to its default. */
export function parseSave(text: string | null): Save {
  let data: Stored | null = null;
  try {
    data = JSON.parse(text ?? 'null') as Stored | null;
  } catch {
    // A damaged save is treated like no save.
  }
  const parts = data?.loadout;
  const one = <T extends string>(options: readonly T[], value: unknown, fallback: T): T => options.find((o) => o === value) ?? fallback;
  const d = DEFAULT_LOADOUT;
  const duels: Save['duels'] = {};
  for (const id of RIVAL_IDS) {
    const time = seconds(data?.duels?.[id]);
    if (time !== null) duels[id] = time;
  }
  return {
    loadout: {
      frame: one(FRAME_IDS, parts?.frame, d.frame),
      left: one(LEFT_ARMS, parts?.left, d.left),
      right: one(RIGHT_ARMS, parts?.right, d.right),
      podLeft: one(POD_IDS, parts?.podLeft, d.podLeft),
      podRight: one(POD_IDS, parts?.podRight, d.podRight),
      paint: one(PAINT_IDS, parts?.paint, d.paint),
    },
    muted: data?.muted === true,
    duels,
    raid: seconds(data?.raid),
    gauntlet: { score: seconds(data?.gauntlet?.score) ?? 0, wave: seconds(data?.gauntlet?.wave) ?? 0 },
  };
}

/** Enters a finished sortie into the records. Returns true when it set a new one. */
export function record(save: Save, battle: Battle): boolean {
  if (battle.mode === 'gauntlet') {
    if (battle.score <= save.gauntlet.score) return false;
    save.gauntlet = { score: battle.score, wave: battle.wave };
    return true;
  }
  if (battle.result !== 'win') return false;
  const best = battle.mode === 'raid' ? save.raid : (save.duels[battle.rival] ?? null);
  if (best !== null && battle.time >= best) return false;
  if (battle.mode === 'raid') save.raid = battle.time;
  else save.duels[battle.rival] = battle.time;
  return true;
}

const RANKS = ['Unranked', 'Rank C', 'Rank B', 'Rank A'];

/** Arena rank: one step for each rival beaten. */
export function arenaRank(save: Save): string {
  return RANKS[Object.keys(save.duels).length]!;
}

export function loadSave(): Save {
  try {
    return parseSave(localStorage.getItem(KEY));
  } catch {
    return parseSave(null);
  }
}

export function storeSave(save: Save): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(save));
  } catch {
    // Storage can be blocked or full; the game still works without it.
  }
}
