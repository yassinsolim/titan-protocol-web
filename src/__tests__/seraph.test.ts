import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { seeded } from '../combat/geometry.ts';
import { Unit } from '../combat/unit.ts';
import { ARENA_RADIUS, World } from '../combat/world.ts';
import { DEFAULT_LOADOUT } from '../mech/parts.ts';
import { Battle } from '../modes/battle.ts';
import { RivalBrain } from '../modes/rival.ts';
import { FUNNEL_AIM, FUNNELS, seraph, SeraphBrain } from '../modes/seraph.ts';

const DT = 1 / 60;

function raid(seed = 2) {
  const world = new World(seeded(seed));
  const mech = world.add(Unit.mech('A', 0, DEFAULT_LOADOUT), 0, -50);
  const unit = world.add(seraph(), 0, 20);
  const brain = new SeraphBrain(unit);
  brain.deploy(world);
  const step = () => {
    mech.ap = mech.stats.armor;
    brain.think(world, DT);
    world.step(DT);
  };
  /** Steps until the boss announces an attack. */
  const until = (action: string) => {
    for (let i = 0; i < 60 * 120 && brain.action !== action; i++) step();
    expect(brain.action).toBe(action);
  };
  return { world, mech, unit, brain, step, until };
}

describe('SERAPH-X', () => {
  it('stays in the air and inside the arena', () => {
    const { unit, brain, step } = raid();
    // The model is chosen by this before the first step.
    expect(unit.grounded).toBe(false);
    for (let i = 0; i < 60 * 60; i++) {
      step();
      expect(Math.hypot(unit.pos.x, unit.pos.z)).toBeLessThan(ARENA_RADIUS);
      if (brain.action !== 'wings') expect(unit.pos.y).toBeGreaterThan(1);
      expect(unit.grounded).toBe(false);
    }
  });

  it('warns for most of a second before it dives', () => {
    const { brain, step, until } = raid();
    until('wings');
    expect(brain.guides().filter((l) => l.from.y < 2)).toHaveLength(2);
    let warned = 0;
    for (; brain.warning; step()) warned += DT;
    expect(warned).toBeGreaterThan(0.75);
  });

  it('cuts a mech that stands still, and misses one that boosts aside late', () => {
    const cuts = (dodge: boolean) => {
      let hits = 0;
      for (let seed = 1; seed <= 12; seed++) {
        const { world, mech, unit, brain, step, until } = raid(seed);
        until('wings');
        let boosts = 0;
        const from = world.events.length;
        while (brain.action === 'wings') {
          const ahead = Math.hypot(mech.pos.x - unit.pos.x, mech.pos.z - unit.pos.z);
          if (dodge && !brain.warning && ahead < 32 && boosts === 0) {
            boosts++;
            mech.intent.moveX = unit.vel.z;
            mech.intent.moveZ = -unit.vel.x;
            mech.intent.dash = true;
          }
          step();
        }
        if (world.events.slice(from).some((e) => e.type === 'hit' && e.unit === mech && e.source === unit && e.damage > 900)) hits++;
      }
      return hits;
    };
    expect(cuts(false)).toBeGreaterThanOrEqual(10);
    expect(cuts(true)).toBeLessThanOrEqual(3);
  });

  it('has funnels that hold still and aim before they fire', () => {
    const { world, brain, step } = raid();
    const aimed = new Map<Unit, number>();
    let shots = 0;
    for (let i = 0; i < 60 * 40; i++) {
      const seen = world.events.length;
      step();
      for (const e of world.events.slice(seen)) {
        if (e.type !== 'shot' || e.weapon !== 'funnel') continue;
        shots++;
        expect(aimed.get(e.unit)).toBeGreaterThan(FUNNEL_AIM.total - 0.1);
      }
      for (const f of brain.funnels) aimed.set(f.unit, f.state === 'aim' ? (aimed.get(f.unit) ?? 0) + DT : 0);
    }
    expect(shots).toBeGreaterThan(8);
  });

  it('loses funnels to gunfire, silences them and replaces them', () => {
    const { world, mech, brain, step } = raid();
    expect(brain.funnels).toHaveLength(FUNNELS);
    step();
    for (const f of brain.funnels) world.hurt(f.unit, mech, 5000, 0, f.unit.pos);
    expect(brain.funnels.some((f) => f.unit.alive)).toBe(false);
    const from = world.events.length;
    for (let i = 0; i < 60 * 10; i++) step();
    expect(world.events.slice(from).some((e) => e.type === 'shot' && e.weapon === 'funnel')).toBe(false);
    for (let i = 0; i < 60 * 6; i++) step();
    expect(brain.funnels.every((f) => f.unit.alive)).toBe(true);
  });

  it('goes into overdrive at half armor and then dives twice', () => {
    const { world, mech, unit, brain, step, until } = raid();
    unit.ap = unit.stats.armor * 0.5;
    step();
    expect(brain.action).toBe('overdrive');
    expect(world.hurt(unit, mech, 500, 0, unit.pos)).toBe(false);
    until('wings');
    let dives = 0;
    let low = false;
    for (; brain.action === 'wings'; step()) {
      if (unit.pos.y < 4 && !low) dives++;
      low = unit.pos.y < 4;
    }
    expect(dives).toBe(2);
  });

  it('drops to where blades reach while its stance is broken', () => {
    const { world, mech, unit, brain, step } = raid();
    for (let i = 0; i < 30; i++) step();
    world.hurt(unit, mech, 1, 1e6, unit.pos);
    for (let i = 0; i < 90; i++) step();
    expect(brain.action).toBe('down');
    expect(unit.pos.y).toBeLessThan(6);
  });

  it('takes its funnels with it, and the raid is won without hunting them', () => {
    const b = new Battle({ mode: 'raid', boss: 'seraph', loadout: DEFAULT_LOADOUT, random: seeded(3) });
    const boss = b.player.target!;
    expect(boss.name).toBe('SERAPH-X');
    b.step(DT);
    boss.ap = 1;
    const shot = boss.centre(new Vector3());
    b.world.fireProjectile(b.player, 'cannon', shot.setZ(shot.z - 8), new Vector3(0, 0, 200), {
      damage: 500, impact: 0, splash: 0, siege: 0, radius: 1, life: 1,
    });
    for (let i = 0; i < 6; i++) b.step(DT);
    expect(b.result).toBe('win');
    expect(b.kills).toBe(1);
    expect(b.world.enemiesOf(b.player)).toHaveLength(0);
  });

  it('can be beaten by a pilot with human limits', () => {
    let wins = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const b = new Battle({ mode: 'raid', boss: 'seraph', loadout: DEFAULT_LOADOUT, random: seeded(seed * 7919) });
      const pilot = new RivalBrain(b.player, { range: 55, reaction: 0.2, evasion: 0.6, wobble: 1, aggression: 1 }, b.world.random);
      for (let i = 0; i < 60 * 300 && !b.result; i++) {
        pilot.think(b.world, DT);
        b.step(DT);
      }
      if (b.result === 'win') wins++;
    }
    expect(wins).toBeGreaterThanOrEqual(6);
  });
});
