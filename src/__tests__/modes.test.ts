import { describe, expect, it } from 'vitest';
import { seeded } from '../combat/geometry.ts';
import { Unit } from '../combat/unit.ts';
import { World } from '../combat/world.ts';
import { DEFAULT_LOADOUT, type Loadout } from '../mech/parts.ts';
import { Battle, BOSS_EVERY, RIVALS, RIVAL_IDS, waveAt } from '../modes/battle.ts';
import { bossPhase, weightedPick } from '../modes/boss.ts';
import { goliath, GoliathBrain, goliathTiming } from '../modes/goliath.ts';
import { nextRivalPhase, RivalBrain, type Situation } from '../modes/rival.ts';
import { arenaRank, loadoutHash, parseLoadoutHash, parseSave, record } from '../modes/save.ts';

const DT = 1 / 60;
const calm: Situation = {
  distance: 50, range: 50, armor: 1, kits: 3, stagger: 0, targetBroken: false, elapsed: 5,
};

describe('rival phases', () => {
  it('closes in from afar and does not flicker at the border', () => {
    expect(nextRivalPhase('duel', { ...calm, distance: 90 })).toBe('approach');
    expect(nextRivalPhase('approach', { ...calm, distance: 65 })).toBe('approach');
    expect(nextRivalPhase('duel', { ...calm, distance: 65 })).toBe('duel');
  });
  it('evades when it is about to break, then fights on', () => {
    expect(nextRivalPhase('duel', { ...calm, stagger: 80 })).toBe('evade');
    expect(nextRivalPhase('evade', { ...calm, elapsed: 0.5 })).toBe('evade');
    expect(nextRivalPhase('evade', { ...calm, stagger: 80 })).toBe('duel');
  });
  it('presses a broken target even when it is hurt itself', () => {
    expect(nextRivalPhase('duel', { ...calm, targetBroken: true, armor: 0.1 })).toBe('press');
  });
  it('recovers only while it has kits', () => {
    expect(nextRivalPhase('duel', { ...calm, armor: 0.2 })).toBe('recover');
    expect(nextRivalPhase('duel', { ...calm, armor: 0.2, kits: 0 })).toBe('duel');
  });
});

describe('GOLIATH-09', () => {
  it('enters its second phase at half armor and never leaves it', () => {
    expect(bossPhase(0.51, 1)).toBe(1);
    expect(bossPhase(0.5, 1)).toBe(2);
    expect(bossPhase(1, 2)).toBe(2);
    expect(goliathTiming('sweep', 2).windup).toBeLessThan(goliathTiming('sweep', 1).windup);
  });

  it('never repeats an attack', () => {
    const random = seeded(3);
    const weights = { a: 4, b: 1, c: 0.01 };
    let last = weightedPick(weights, null, random());
    for (let i = 0; i < 300; i++) {
      const next = weightedPick(weights, last, random());
      expect(next).not.toBe(last);
      last = next;
    }
  });

  function raid() {
    const world = new World(seeded(2));
    const mech = world.add(Unit.mech('A', 0, DEFAULT_LOADOUT), 0, -50);
    const unit = world.add(goliath(), 0, 20);
    return { world, mech, unit, brain: new GoliathBrain(unit) };
  }

  it('warns before every attack', () => {
    const { world, mech, unit, brain } = raid();
    let warned = false;
    let attacks = 0;
    for (let i = 0; i < 60 * 40; i++) {
      mech.ap = mech.stats.armor;
      const seen = world.events.length;
      brain.think(world, DT);
      if (brain.warning) warned = true;
      const fresh = world.events.slice(seen);
      if (brain.beams.length || fresh.some((e) => e.type === 'ring' || e.type === 'missile' || e.type === 'shot')) {
        expect(warned).toBe(true);
      }
      if (brain.action === 'stalk') {
        if (warned) attacks++;
        warned = false;
      }
      world.step(DT);
    }
    expect(attacks).toBeGreaterThan(6);
    expect(unit.alive).toBe(true);
  });

  it('cannot be hurt while it changes phase, and can afterwards', () => {
    const { world, mech, unit, brain } = raid();
    unit.ap = unit.stats.armor * 0.49;
    brain.think(world, DT);
    expect(brain.phase).toBe(2);
    expect(brain.action).toBe('overdrive');
    expect(world.hurt(unit, mech, 500, 0, unit.pos)).toBe(false);
    for (let i = 0; i < 60 * 3; i++) brain.think(world, DT);
    expect(world.hurt(unit, mech, 500, 0, unit.pos)).toBe(true);
  });

  it('drops its attack when its stance breaks', () => {
    const { world, mech, unit, brain } = raid();
    while (brain.action === 'stalk') brain.think(world, DT);
    world.hurt(unit, mech, 1, 1e6, unit.pos);
    brain.think(world, DT);
    expect(brain.action).toBe('down');
  });

  it('sends a shockwave that a jump clears', () => {
    for (const [height, hurt] of [[0, true], [9, false]] as const) {
      const { world, mech, unit } = raid();
      mech.pos.y = height;
      mech.intent.jump = height > 0;
      world.rings.push({ owner: unit, pos: unit.pos.clone(), radius: 40, speed: 54, hit: new Set() });
      for (let i = 0; i < 60; i++) world.step(DT);
      expect(mech.ap < mech.stats.armor).toBe(hurt);
    }
  });
});

describe('battles', () => {
  it.each(RIVAL_IDS)('%s fights back with its own build', (rival) => {
    const b = new Battle({ mode: 'duel', rival, loadout: DEFAULT_LOADOUT, random: seeded(4) });
    const enemy = b.player.target!;
    expect(enemy.loadout).toBe(RIVALS[rival].loadout);
    for (let i = 0; i < 60 * 60 && !b.finished; i++) b.step(DT);
    expect(b.result).toBe('loss');
    expect(enemy.pos.length()).toBeLessThan(125);
  });

  it('can be won by a pilot that flies like the rivals do', () => {
    const b = new Battle({ mode: 'duel', rival: 'bastion', loadout: DEFAULT_LOADOUT, random: seeded(6) });
    const pilot = new RivalBrain(b.player, { range: 55, reaction: 0.2, evasion: 0.6, wobble: 1, aggression: 1 }, b.world.random);
    for (let i = 0; i < 60 * 180 && !b.finished; i++) {
      if (b.player.alive) pilot.think(b.world, DT);
      b.step(DT);
    }
    expect(b.result).toBe('win');
    expect(b.finished).toBe(true);
    expect(b.breaks).toBeGreaterThan(0);
    expect(b.dealt).toBeGreaterThan(10000);
  });

  it('goes around all targets with Tab', () => {
    const b = new Battle({ mode: 'gauntlet', loadout: DEFAULT_LOADOUT, random: seeded(7) });
    const all = b.world.enemiesOf(b.player);
    const seen = new Set(all.map(() => {
      b.cycleTarget();
      return b.player.target;
    }));
    expect(seen.size).toBe(all.length);
  });

  it('brings new waves, drops a repair kit and sends the boss every fifth wave', () => {
    const b = new Battle({ mode: 'gauntlet', loadout: DEFAULT_LOADOUT, random: seeded(8) });
    let kits = 0;
    while (b.wave < BOSS_EVERY) {
      for (const e of b.world.enemiesOf(b.player)) {
        b.world.hurt(e, b.player, 1e7, 0, e.pos);
        b.step(DT);
        kits = Math.max(kits, b.world.pickups.length);
      }
      b.player.ap = b.player.stats.armor;
      b.step(DT);
    }
    expect(kits).toBeGreaterThan(0);
    expect(b.player.target?.kind ?? b.world.enemiesOf(b.player)[0]!.kind).toBe('boss');
    expect(b.score).toBeGreaterThan(0);
  });

  it('makes waves harder without end', () => {
    for (let n = 1; n < 40; n++) {
      if (waveAt(n).boss || waveAt(n + 1).boss) continue;
      expect(waveAt(n + 1).armor).toBeGreaterThanOrEqual(waveAt(n).armor);
      expect(waveAt(n + 1).count).toBeGreaterThanOrEqual(waveAt(n).count);
    }
  });
});

describe('save', () => {
  it.each([null, '', 'no json', 'null', '[]', '3', '{"loadout":7,"duels":"x","gauntlet":null}', '{"loadout":{"frame":"tank"}}'])(
    'falls back to the defaults on %s', (text) => {
      expect(parseSave(text)).toEqual(parseSave(null));
    },
  );

  it('survives a round trip', () => {
    const save = parseSave(null);
    save.loadout = { frame: 'colossus', left: 'blade', right: 'laser', podLeft: 'aegis', podRight: 'ion', paint: 'moss', accent: 'violet' };
    save.muted = true;
    save.duels.viper = 31.5;
    save.raids = { goliath: 80, seraph: 95.5 };
    save.gauntlet = { score: 9000, wave: 4 };
    expect(parseSave(JSON.stringify(save))).toEqual(save);
  });

  it('keeps only the best time and ranks by rivals beaten', () => {
    const save = parseSave(null);
    const b = new Battle({ mode: 'duel', rival: 'spectre', loadout: DEFAULT_LOADOUT });
    b.time = 50;
    expect(record(save, b)).toBe(false);
    b.result = 'win';
    expect(arenaRank(save)).toBe('Unranked');
    expect(record(save, b)).toBe(true);
    b.time = 60;
    expect(record(save, b)).toBe(false);
    expect(save.duels.spectre).toBe(50);
    expect(arenaRank(save)).toBe('Rank C');
  });

  it('keeps the boss time that version 1 stored', () => {
    expect(parseSave('{"raid":71.5}').raids).toEqual({ goliath: 71.5 });
    expect(parseSave('{"raid":71.5,"raids":{"goliath":60}}').raids).toEqual({ goliath: 60 });
  });

  it('keeps one best time for each boss', () => {
    const save = parseSave(null);
    for (const [boss, time] of [['goliath', 90], ['seraph', 120]] as const) {
      const b = new Battle({ mode: 'raid', boss, loadout: DEFAULT_LOADOUT });
      b.time = time;
      b.result = 'win';
      expect(record(save, b)).toBe(true);
    }
    expect(save.raids).toEqual({ goliath: 90, seraph: 120 });
  });
});

describe('shared links', () => {
  const mech: Loadout = {
    frame: 'valkyrie', left: 'blade', right: 'laser', podLeft: 'ion', podRight: 'aegis', paint: 'cobalt', accent: 'amber',
  };
  it('carry every part', () => {
    expect(loadoutHash(mech)).toBe('#m=valkyrie.blade.laser.ion.aegis.cobalt.amber');
    expect(parseLoadoutHash(loadoutHash(mech))).toEqual(mech);
  });
  it('fall back to the default for parts they do not know', () => {
    expect(parseLoadoutHash('#m=valkyrie.sword.laser')).toEqual({ ...DEFAULT_LOADOUT, frame: 'valkyrie', right: 'laser' });
  });
  it.each(['', '#', '#m=', '#m=x.y.z', '#other', '#m=constructor.__proto__'])('ignore %s', (hash) => {
    expect(parseLoadoutHash(hash)).toBeNull();
  });
});
