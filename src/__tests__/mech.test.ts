import { describe, expect, it } from 'vitest';
import { Weapon } from '../combat/weapon.ts';
import { DEFAULT_LOADOUT, FRAMES, FRAME_IDS, LEFT_ARMS, PODS, POD_IDS, RIGHT_ARMS, WEAPONS, type Loadout, type WeaponId } from '../mech/parts.ts';
import { mechStats, sustainedDps } from '../mech/stats.ts';

const build = (change: Partial<Loadout>): Loadout => ({ ...DEFAULT_LOADOUT, ...change });

describe('mech stats', () => {
  it('adds up weight, armor and energy load over all parts', () => {
    const s = mechStats(build({ frame: 'valkyrie', left: 'blade', right: 'laser', podLeft: 'ion', podRight: 'aegis' }));
    expect(s.weight).toBeCloseTo(28 + 3.5 + 6 + 4 + 6);
    expect(s.armor).toBe(7200 + 120 + 200 + 100 + 340);
    expect(s.load).toBe(70 + 120 + 95 + 80);
    expect(s.energy).toBe(1120 - s.load);
  });

  it('counts the same pod twice', () => {
    const one = mechStats(build({ podRight: 'ion' }));
    const two = mechStats(build({ podLeft: 'ion', podRight: 'ion' }));
    expect(two.load - one.load).toBe(PODS.ion.draw - PODS.missiles.draw);
  });

  it('makes a heavier load slower and harder to stagger on the same frame', () => {
    const light = mechStats(build({ left: 'blade', right: 'rifle' }));
    const heavy = mechStats(build({ left: 'railgun', right: 'bazooka' }));
    expect(heavy.speed).toBeLessThan(light.speed);
    expect(heavy.stability).toBeGreaterThan(light.stability);
  });

  it('orders the frames by armor, speed and stability', () => {
    const [light, medium, heavy] = FRAME_IDS.map((frame) => mechStats(build({ frame })));
    expect(light!.armor < medium!.armor && medium!.armor < heavy!.armor).toBe(true);
    expect(light!.speed > medium!.speed && medium!.speed > heavy!.speed).toBe(true);
    expect(light!.stability < medium!.stability && medium!.stability < heavy!.stability).toBe(true);
  });

  it('leaves every build enough energy for two quick boosts', () => {
    for (const frame of FRAME_IDS) for (const left of LEFT_ARMS) for (const right of RIGHT_ARMS) {
      for (const podLeft of POD_IDS) for (const podRight of POD_IDS) {
        const s = mechStats(build({ frame, left, right, podLeft, podRight }));
        expect(s.energy).toBeGreaterThan(FRAMES[frame].dashCost * 2);
      }
    }
  });
});

/** Holds the trigger and returns the times of the shots. */
function shots(id: WeaponId, seconds: number, dt = 1 / 240): number[] {
  const weapon = new Weapon(WEAPONS[id]);
  const times: number[] = [];
  for (let i = 1; i <= seconds / dt; i++) for (let n = weapon.update(dt, true); n > 0; n--) times.push(i * dt);
  return times;
}

describe('weapons', () => {
  it('spaces shots by the interval', () => {
    const [a, b] = shots('bazooka', 3);
    expect(b! - a!).toBeCloseTo(WEAPONS.bazooka.interval, 1);
  });

  it('keeps its rate of fire when frames are longer than the interval', () => {
    const slow = shots('gatling', 5, 1 / 10).length;
    const fast = shots('gatling', 5).length;
    expect(Math.abs(slow - fast)).toBeLessThanOrEqual(3);
  });

  it('spins the gatling up before the first round', () => {
    expect(shots('gatling', 1)[0]).toBeCloseTo(WEAPONS.gatling.windup, 1);
  });

  it('empties the magazine, reloads and fires again', () => {
    const { magazine, reload } = WEAPONS.rifle;
    const times = shots('rifle', 9);
    expect(times[magazine]! - times[magazine - 1]!).toBeCloseTo(reload, 1);
  });

  it('does not fire during a reload', () => {
    const w = new Weapon(WEAPONS.blade);
    expect(w.update(0.01, true)).toBe(1);
    expect(w.fill).toBeLessThan(0.05);
    expect(w.update(1, true)).toBe(0);
    w.update(1, false);
    expect(w.rounds).toBe(1);
    expect(w.fill).toBe(1);
  });

  it('finishes a railgun charge after the trigger is let go', () => {
    const w = new Weapon(WEAPONS.railgun);
    w.update(0.05, true);
    let fired = 0;
    for (let i = 0; i < 20; i++) fired += w.update(0.05, false);
    expect(fired).toBe(1);
  });

  it.each(Object.keys(WEAPONS) as WeaponId[])('%s deals the sustained damage the garage shows', (id) => {
    const spec = WEAPONS[id];
    const expected = sustainedDps(spec);
    const cycle = (spec.magazine * spec.damage) / expected;
    const measured = (shots(id, cycle * 10).length * spec.damage) / (cycle * 10);
    expect(measured / expected).toBeGreaterThan(0.9);
    expect(measured / expected).toBeLessThan(1.12);
  });
});
