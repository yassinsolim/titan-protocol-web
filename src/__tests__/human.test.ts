import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { angleBetween, seeded } from '../combat/geometry.ts';
import { DEFAULT_LOADOUT, FRAME_IDS, type FrameId } from '../mech/parts.ts';
import { fittsTime, HumanAim, REACTION, reactionTime } from '../modes/aim.ts';
import { Battle, RIVAL_IDS, RIVALS } from '../modes/battle.ts';
import { RivalBrain } from '../modes/rival.ts';

const DT = 1 / 60;
const EYE = new Vector3(0, 6, 0);

describe('human limits', () => {
  it('reacts in 170 to 260 ms, never twice the same', () => {
    const random = seeded(5);
    for (const id of RIVAL_IDS) {
      const times = Array.from({ length: 400 }, () => reactionTime(RIVALS[id].pilot.reaction, random));
      expect(Math.min(...times)).toBeGreaterThanOrEqual(REACTION.least);
      expect(Math.max(...times)).toBeLessThanOrEqual(REACTION.most);
      expect(new Set(times).size).toBeGreaterThan(200);
    }
  });

  it('takes longer for far and for small targets', () => {
    expect(fittsTime(1, 0.1)).toBeGreaterThan(fittsTime(0.3, 0.1));
    expect(fittsTime(0.3, 0.05)).toBeGreaterThan(fittsTime(0.3, 0.2));
  });

  /** A target at 50 m that stands still and then boosts sideways for a moment; returns the aim's error over time. */
  function boost(reaction: number, seed: number) {
    const aim = new HumanAim(reaction, seeded(seed));
    const pos = new Vector3(0, 6, 50);
    const vel = new Vector3();
    const still = aim;
    const trace: { t: number; yaw: number; off: number }[] = [];
    for (let i = -60; i < 90; i++) {
      const t = i * DT;
      vel.x = t >= 0 && t < 0.3 ? 110 : 0;
      pos.addScaledVector(vel, DT);
      still.update(EYE, pos, vel, 4, DT);
      if (i >= 0) trace.push({ t, yaw: aim.yaw, off: angleBetween(Math.atan2(pos.x, pos.z), aim.yaw) });
    }
    return trace;
  }

  it('does not move before its reaction time is over', () => {
    for (const reaction of [0.185, 0.21, 0.245]) {
      const moved = boost(reaction, 1).find((s) => Math.abs(s.yaw) > 0.002)!;
      expect(moved.t).toBeGreaterThanOrEqual(reaction - DT);
      expect(moved.t).toBeLessThan(reaction + 0.1);
    }
  });

  it('swings past a target that boosts, then settles on it', () => {
    let over = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const trace = boost(0.2, seed);
      if (Math.max(...trace.map((s) => s.off)) > 0.03) over++;
      expect(Math.abs(trace.at(-1)!.off)).toBeLessThan(0.03);
    }
    expect(over).toBeGreaterThanOrEqual(15);
  });

  it('does not follow a target it cannot see', () => {
    const aim = new HumanAim(0.2, seeded(1));
    const pos = new Vector3(0, 6, 50);
    for (let i = 0; i < 60; i++) aim.update(EYE, pos, new Vector3(), 4, DT);
    for (let i = 0; i < 60; i++) aim.update(EYE, null, new Vector3(60, 0, 0), 4, DT);
    expect(Math.abs(aim.yaw)).toBeLessThan(0.01);
  });
});

describe('cover', () => {
  it('holds fire for a reaction time when a target steps out', () => {
    const waits: number[] = [];
    for (let seed = 1; seed <= 20; seed++) {
      const b = new Battle({ mode: 'duel', rival: 'bastion', loadout: DEFAULT_LOADOUT, random: seeded(seed) });
      const rival = b.player.target!;
      const eye = new Vector3();
      const at = new Vector3();
      const visible = () => b.world.clear(rival.centre(eye), b.player.centre(at));
      const pilot = new RivalBrain(b.player, { range: 55, reaction: 0.2, evasion: 0.6, wobble: 1, aggression: 1 }, b.world.random);
      let hidden = 0;
      let since = Infinity;
      for (let i = 0; i < 60 * 40 && !b.result; i++) {
        pilot.think(b.world, DT);
        const clear = visible();
        since = clear ? (hidden > 20 ? 0 : since + DT) : Infinity;
        hidden = clear ? 0 : hidden + 1;
        b.step(DT);
        // What was seen from before the step decides; the trigger is the answer.
        if (rival.intent.right && Number.isFinite(since)) {
          waits.push(since);
          since = Infinity;
        }
      }
    }
    expect(waits.length).toBeGreaterThan(20);
    expect(Math.min(...waits)).toBeGreaterThan(REACTION.least - 3 * DT);
  });
});

describe('punishing a broken stance', () => {
  it('notices it one reaction later and then spends everything', () => {
    const b = new Battle({ mode: 'duel', rival: 'spectre', loadout: DEFAULT_LOADOUT, random: seeded(4) });
    const rival = b.player.target!;
    const brain = b.brains.get(rival) as RivalBrain;
    for (let i = 0; i < 60 * 6; i++) b.step(DT);
    b.player.ap = b.player.stats.armor;
    b.world.hurt(b.player, rival, 1, 1e6, b.player.pos);
    expect(b.player.stunned).toBe(true);
    let waited = 0;
    while (brain.phase !== 'press' && waited < 1) {
      b.step(DT);
      waited += DT;
    }
    expect(waited).toBeGreaterThanOrEqual(REACTION.least - DT);
    expect(waited).toBeLessThanOrEqual(REACTION.most + 2 * DT);
  });
});

describe('frame balance', () => {
  const FIGHTS = 50;
  const winRate = (frame: FrameId, boss: 'goliath' | 'seraph') => {
    let wins = 0;
    for (let seed = 1; seed <= FIGHTS; seed++) {
      const b = new Battle({ mode: 'raid', boss, loadout: { ...DEFAULT_LOADOUT, frame }, random: seeded(seed * 7919) });
      const pilot = new RivalBrain(b.player, { range: 55, reaction: 0.2, evasion: 0.6, wobble: 1, aggression: 1 }, b.world.random);
      for (let i = 0; i < 60 * 300 && !b.result; i++) {
        pilot.think(b.world, DT);
        b.step(DT);
      }
      if (b.result === 'win') wins++;
    }
    return wins / FIGHTS;
  };
  it.each(['goliath', 'seraph'] as const)('lets every frame beat %s, the light one included', (boss) => {
    for (const frame of FRAME_IDS) expect(winRate(frame, boss), frame).toBeGreaterThanOrEqual(0.65);
  }, 120_000);
});
