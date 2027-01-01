import {
  ACCENT_IDS, DEFAULT_LOADOUT, FRAME_IDS, LEFT_ARMS, PAINT_IDS, POD_IDS, RIGHT_ARMS, type Loadout,
} from '../mech/parts.ts';
import { BOSS_IDS, RIVAL_IDS, type Battle, type BossId, type RivalId } from './battle.ts';

export interface Save {
  loadout: Loadout;
  muted: boolean;
  /** Best winning time in seconds per rival. */
  duels: Partial<Record<RivalId, number>>;
  /** Best winning time in seconds per boss. */
  raids: Partial<Record<BossId, number>>;
  gauntlet: { score: number; wave: number };
}

const KEY = 'titan-protocol';

/** Shape of a stored save before its values are checked. */
interface Stored {
  loadout?: Partial<Record<keyof Loadout, unknown>> | null;
  muted?: unknown;
  duels?: Partial<Record<RivalId, unknown>> | null;
  raids?: Partial<Record<BossId, unknown>> | null;
  /** GOLIATH-09 time as version 1 stored it. */
  raid?: unknown;
  gauntlet?: { score?: unknown; wave?: unknown } | null;
}

const seconds = (v: unknown): number | null => (typeof v === 'number' && v > 0 && Number.isFinite(v) ? v : null);

const one = <T extends string>(options: readonly T[], value: unknown, fallback: T): T => options.find((o) => o === value) ?? fallback;

/** Keeps the parts that exist and takes the default for the rest. */
function checkLoadout(parts: Stored['loadout']): Loadout {
  const d = DEFAULT_LOADOUT;
  return {
    frame: one(FRAME_IDS, parts?.frame, d.frame),
    left: one(LEFT_ARMS, parts?.left, d.left),
    right: one(RIGHT_ARMS, parts?.right, d.right),
    podLeft: one(POD_IDS, parts?.podLeft, d.podLeft),
    podRight: one(POD_IDS, parts?.podRight, d.podRight),
    paint: one(PAINT_IDS, parts?.paint, d.paint),
    accent: one(ACCENT_IDS, parts?.accent, d.accent),
  };
}

function bestTimes<T extends string>(ids: readonly T[], stored: Partial<Record<T, unknown>> | null | undefined): Partial<Record<T, number>> {
  const times: Partial<Record<T, number>> = {};
  for (const id of ids) {
    const time = seconds(stored?.[id]);
    if (time !== null) times[id] = time;
  }
  return times;
}

const LINK = '#m=';
const SLOTS = ['frame', 'left', 'right', 'podLeft', 'podRight', 'paint', 'accent'] as const satisfies readonly (keyof Loadout)[];

/** Address fragment that carries a whole mech, for example `#m=valkyrie.blade.laser.ion.aegis.cobalt.amber`. */
export function loadoutHash(loadout: Loadout): string {
  return LINK + SLOTS.map((slot) => loadout[slot]).join('.');
}

/** The mech in an address fragment, or null when it carries none. */
export function parseLoadoutHash(hash: string): Loadout | null {
  if (!hash.startsWith(LINK)) return null;
  const parts = hash.slice(LINK.length).split('.');
  const loadout = checkLoadout(Object.fromEntries(SLOTS.map((slot, i) => [slot, parts[i]])));
  // A link without a single known part is damaged, not a request for the default mech.
  return SLOTS.some((slot, i) => loadout[slot] === parts[i]) ? loadout : null;
}

/** Reads a stored save; anything missing or unknown falls back to its default. */
export function parseSave(text: string | null): Save {
  let data: Stored | null = null;
  try {
    data = JSON.parse(text ?? 'null') as Stored | null;
  } catch {
    // A damaged save is treated like no save.
  }
  const raids = bestTimes(BOSS_IDS, data?.raids);
  const old = seconds(data?.raid);
  if (old !== null) raids.goliath ??= old;
  return {
    loadout: checkLoadout(data?.loadout),
    muted: data?.muted === true,
    duels: bestTimes(RIVAL_IDS, data?.duels),
    raids,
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
  const best = battle.mode === 'raid' ? save.raids[battle.bossId] : save.duels[battle.rival];
  if (best !== undefined && battle.time >= best) return false;
  if (battle.mode === 'raid') save.raids[battle.bossId] = battle.time;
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
