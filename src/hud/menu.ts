import { ACCENT_IDS, ACCENTS, accentColor, FRAMES, FRAME_IDS, LEFT_ARMS, PAINTS, PAINT_IDS, PODS, POD_IDS, RIGHT_ARMS, WEAPONS, type Loadout } from '../mech/parts.ts';
import { mechStats, sustainedDps, type MechStats } from '../mech/stats.ts';
import { BOSS_IDS, BOSSES, RIVALS, RIVAL_IDS, type Battle, type BossId, type ModeId, type RivalId } from '../modes/battle.ts';
import { arenaRank, loadoutHash, type Save } from '../modes/save.ts';

export const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

export function clock(seconds: number): string {
  const tenths = Math.floor(seconds * 10);
  return `${Math.floor(tenths / 600)}:${String(Math.floor(tenths / 10) % 60).padStart(2, '0')}.${tenths % 10}`;
}

/** What a sortie button starts. */
export interface Sortie {
  mode: ModeId;
  rival?: RivalId;
  boss?: BossId;
}

const css = (color: number) => `#${color.toString(16).padStart(6, '0')}`;

interface Option {
  id: string;
  short: string;
  name: string;
  note: string;
}

const weapons = (ids: readonly (keyof typeof WEAPONS)[], short: string[]): Option[] => ids.map((id, i) => ({
  id, short: short[i]!, name: WEAPONS[id].name, note: `${WEAPONS[id].note}. ${Math.round(sustainedDps(WEAPONS[id]))} damage/s`,
}));
const pods: Option[] = POD_IDS.map((id, i) => ({
  id, short: ['Missiles', 'Ion cannon', 'Shield'][i]!, name: PODS[id].name, note: PODS[id].note,
}));

const GROUPS: { slot: Exclude<keyof Loadout, 'paint' | 'accent'>; label: string; options: Option[] }[] = [
  { slot: 'frame', label: 'Frame', options: FRAME_IDS.map((id) => ({ id, short: FRAMES[id].name.split(' ')[0]!, name: FRAMES[id].name, note: FRAMES[id].note })) },
  { slot: 'left', label: 'Left arm', options: weapons(LEFT_ARMS, ['Gatling', 'Railgun', 'Blade']) },
  { slot: 'right', label: 'Right arm', options: weapons(RIGHT_ARMS, ['Rifle', 'Bazooka', 'Laser']) },
  { slot: 'podLeft', label: 'Left pod (Q)', options: pods },
  { slot: 'podRight', label: 'Right pod (E)', options: pods },
];

const STATS: { key: keyof MechStats; label: string; most: number; show: (v: number) => number; less?: boolean }[] = [
  { key: 'armor', label: 'Armor (AP)', most: 14000, show: Math.round },
  { key: 'energy', label: 'Energy', most: 1350, show: Math.round },
  { key: 'speed', label: 'Boost km/h', most: 66, show: (v) => Math.round(v * 3.6) },
  { key: 'weight', label: 'Weight t', most: 100, show: (v) => Math.round(v * 10) / 10, less: true },
  { key: 'stability', label: 'Stability', most: 2000, show: Math.round },
];

/** The garage panel and the list of sorties. */
export class Menu {
  private readonly save: Save;
  private readonly onChange: () => void;
  /** Bring the names in the garage up to date with the save. */
  private readonly names: (() => void)[] = [];

  constructor(save: Save, on: { change: () => void; sortie: (sortie: Sortie) => void }) {
    this.save = save;
    this.onChange = on.change;
    for (const group of GROUPS) $('parts').append(this.group(group));
    $('parts').append(this.paints(), this.accents());
    for (const s of STATS) {
      const row = element('div');
      const bar = element('span', '', 'bar');
      bar.id = `stat-${s.key}-bar`;
      const value = element('dd');
      value.id = `stat-${s.key}`;
      const change = element('dd', '', 'change');
      change.id = `stat-${s.key}-change`;
      row.append(element('dt', s.label), bar, value, change);
      $('stats').append(row);
    }
    $('sorties').addEventListener('click', (e) => {
      const button = (e.target as HTMLElement).closest<HTMLElement>('[data-mode]');
      if (button) on.sortie(button.dataset as unknown as Sortie);
    });
    $('share').addEventListener('click', () => void this.share());
    this.refresh();
  }

  /** Copies the address with this mech in it. */
  private async share(): Promise<void> {
    history.replaceState(null, '', loadoutHash(this.save.loadout));
    const button = $('share');
    try {
      await navigator.clipboard.writeText(location.href);
      button.textContent = 'Link copied';
    } catch {
      button.textContent = 'Copy it from the address bar';
    }
    setTimeout(() => (button.textContent = 'Share this mech'), 2200);
  }

  private group({ slot, label, options }: (typeof GROUPS)[number]): HTMLElement {
    const box = element('fieldset');
    const legend = element('legend', label);
    const name = element('b');
    legend.append(name);
    const note = element('p', '', 'note');
    const row = element('div', '', 'options');
    const describe = (o: Option) => {
      name.textContent = o.name;
      note.textContent = o.note;
    };
    const settle = () => {
      describe(options.find((o) => o.id === this.save.loadout[slot])!);
      this.preview(this.save.loadout);
    };
    for (const o of options) {
      const b = element('button', o.short);
      b.type = 'button';
      b.dataset.slot = slot;
      b.dataset.part = o.id;
      const look = () => {
        describe(o);
        this.preview({ ...this.save.loadout, [slot]: o.id });
      };
      b.addEventListener('pointerenter', look);
      b.addEventListener('focus', look);
      b.addEventListener('pointerleave', settle);
      b.addEventListener('blur', settle);
      b.addEventListener('click', () => {
        this.save.loadout = { ...this.save.loadout, [slot]: o.id };
        settle();
        this.changed();
      });
      row.append(b);
    }
    this.names.push(() => describe(options.find((o) => o.id === this.save.loadout[slot])!));
    box.append(legend, row, note);
    return box;
  }

  private paints(): HTMLElement {
    return this.swatches('paint', 'Paint', PAINT_IDS, PAINTS, (id) => [PAINTS[id].main, accentColor(id, this.save.loadout.accent)]);
  }

  private accents(): HTMLElement {
    return this.swatches('accent', 'Accent', ACCENT_IDS, ACCENTS, (id) => {
      const color = accentColor(this.save.loadout.paint, id);
      return [color, color];
    });
  }

  /** A row of colour buttons; `colors` gives the two tones of each. */
  private swatches<S extends 'paint' | 'accent'>(
    slot: S, label: string, ids: readonly Loadout[S][], specs: Record<Loadout[S], { name: string }>, colors: (id: Loadout[S]) => [number, number],
  ): HTMLElement {
    const box = element('fieldset');
    const legend = element('legend', label);
    const name = element('b');
    legend.append(name);
    const row = element('div', '', 'options paint');
    const buttons = ids.map((id) => {
      const b = element('button');
      b.type = 'button';
      b.ariaLabel = b.title = specs[id].name;
      b.dataset.slot = slot;
      b.dataset.part = id;
      b.addEventListener('click', () => {
        this.save.loadout = { ...this.save.loadout, [slot]: id };
        this.changed();
      });
      row.append(b);
      return b;
    });
    this.names.push(() => {
      name.textContent = specs[this.save.loadout[slot]].name;
      buttons.forEach((b, i) => {
        const [main, trim] = colors(ids[i]!);
        b.style.setProperty('--main', css(main));
        b.style.setProperty('--trim', css(trim));
      });
    });
    box.append(legend, row);
    return box;
  }

  private changed(): void {
    this.refresh();
    this.onChange();
  }

  /** Shows what the stats would become, next to what they are now. */
  private preview(loadout: Loadout): void {
    const now = mechStats(this.save.loadout);
    const then = mechStats(loadout);
    for (const s of STATS) {
      const change = Math.round((s.show(then[s.key]) - s.show(now[s.key])) * 10) / 10;
      const node = $(`stat-${s.key}-change`);
      node.textContent = change === 0 ? '' : `${change > 0 ? '+' : '−'}${Math.abs(change)}`;
      node.className = `change ${change > 0 !== !!s.less ? 'up' : 'down'}`;
    }
  }

  /** Brings buttons, stats and records up to date with the save. */
  refresh(): void {
    const { save } = this;
    for (const update of this.names) update();
    for (const b of $('parts').querySelectorAll<HTMLElement>('[data-slot]')) {
      b.ariaPressed = String(save.loadout[b.dataset.slot as keyof Loadout] === b.dataset.part);
    }
    const stats = mechStats(save.loadout);
    for (const s of STATS) {
      $(`stat-${s.key}`).textContent = String(s.show(stats[s.key]));
      $(`stat-${s.key}-bar`).style.setProperty('--fill', Math.min(1, stats[s.key] / s.most).toFixed(3));
    }
    const list = $('sorties');
    list.replaceChildren();
    const block = (title: string, side: string) => {
      const box = element('div');
      const h = element('h2', title);
      h.append(element('span', side));
      box.append(h);
      list.append(box);
      return box;
    };
    const sortie = (mode: ModeId, name: string, side: string, note: string, foe: Omit<Sortie, 'mode'> = {}) => {
      const b = element('button', '', `sortie${mode === 'raid' ? ' boss' : ''}`);
      b.type = 'button';
      Object.assign(b.dataset, { mode, ...foe });
      b.append(element('strong', name), element('span', side), element('small', note));
      return b;
    };
    const duels = block('Ranked duels', arenaRank(save));
    for (const id of RIVAL_IDS) {
      const r = RIVALS[id];
      const best = save.duels[id];
      duels.append(sortie('duel', r.name, best === undefined ? r.title : `Beaten ${clock(best)}`, r.note, { rival: id }));
    }
    const raids = block('Boss raids', '');
    for (const id of BOSS_IDS) {
      const best = save.raids[id];
      raids.append(sortie('raid', BOSSES[id].name, best === undefined ? '' : `Beaten ${clock(best)}`, BOSSES[id].note, { boss: id }));
    }
    const g = save.gauntlet;
    block('Endless gauntlet', g.score > 0 ? `Wave ${g.wave}` : '')
      .append(sortie('gauntlet', 'Start at wave 1', g.score > 0 ? g.score.toLocaleString('en-US') : '', 'Every wave is stronger. Repair kits drop along the way.'));
  }
}

export function showResults(battle: Battle, best: boolean): void {
  const won = battle.result === 'win';
  const enemy = battle.mode === 'duel' ? RIVALS[battle.rival].name : BOSSES[battle.bossId].name;
  $('result-title').textContent = battle.mode === 'gauntlet' ? `Wave ${battle.wave}` : won ? 'Victory' : 'Mech lost';
  $('result-note').textContent = battle.mode === 'gauntlet'
    ? (best ? 'New high score.' : 'Your mech was destroyed.')
    : won ? `${enemy} is down.${best ? ' New best time.' : ''}` : `${enemy} is still standing.`;
  const rows: [string, string][] = [
    ...(battle.mode === 'gauntlet' ? [['Score', battle.score.toLocaleString('en-US')], ['Kills', String(battle.kills)]] as [string, string][] : []),
    ['Time', clock(battle.time)],
    ['Damage', Math.round(battle.dealt).toLocaleString('en-US')],
    ['Stagger breaks', String(battle.breaks)],
  ];
  $('result-stats').replaceChildren(...rows.map(([name, value]) => {
    const row = element('div');
    row.append(element('dt', name), element('dd', value));
    return row;
  }));
}
