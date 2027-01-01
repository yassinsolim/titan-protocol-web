import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { angleBetween, hitCylinder, seeded } from '../combat/geometry.ts';
import { launchVelocity, newGuidance, steer } from '../combat/missile.ts';
import { PANELS, Pillar } from '../combat/pillar.ts';
import { BREAK_SECONDS, Stagger } from '../combat/stagger.ts';
import { Unit, type WorldEvent } from '../combat/unit.ts';
import { ARENA_RADIUS, World } from '../combat/world.ts';
import { DEFAULT_LOADOUT, FRAME_IDS, type Loadout } from '../mech/parts.ts';

const DT = 1 / 60;

/** Two mechs facing each other over open ground. */
function duel(change: Partial<Loadout> = {}, gap = 40, other: Partial<Loadout> = {}) {
  const world = new World(seeded(1));
  const a = world.add(Unit.mech('A', 0, { ...DEFAULT_LOADOUT, ...change }), 0, -gap / 2);
  const b = world.add(Unit.mech('B', 1, { ...DEFAULT_LOADOUT, ...other }), 0, gap / 2);
  a.target = b;
  b.target = a;
  b.centre(a.intent.aim);
  a.centre(b.intent.aim);
  return { world, a, b };
}
function run(world: World, seconds: number, each?: () => void): WorldEvent[] {
  for (let t = 0; t < seconds; t += DT) {
    each?.();
    world.step(DT);
  }
  return world.events;
}
const count = (events: WorldEvent[], type: WorldEvent['type']) => events.filter((e) => e.type === type).length;

describe('stagger', () => {
  it('fills by impact over stability and breaks at 100%', () => {
    const s = new Stagger();
    expect(s.add(500, 1000)).toBe(false);
    expect(s.value).toBe(50);
    expect(s.multiplier).toBe(1);
    expect(s.add(500, 1000)).toBe(true);
    expect(s.multiplier).toBe(2);
  });

  it('holds for a moment, then decays to zero', () => {
    const s = new Stagger();
    s.add(500, 1000);
    s.update(1);
    expect(s.value).toBe(50);
    s.update(1.3);
    expect(s.value).toBeCloseTo(30);
    s.update(10);
    expect(s.value).toBe(0);
  });

  it('cannot break again until it has recovered from zero', () => {
    const s = new Stagger();
    s.add(1000, 1000);
    expect(s.add(1000, 1000)).toBe(false);
    s.update(BREAK_SECONDS);
    expect([s.value, s.broken, s.multiplier]).toEqual([0, 0, 1]);
    expect(s.add(1000, 1000)).toBe(true);
  });
});

describe('damage', () => {
  it('doubles on a broken target', () => {
    const { world, a, b } = duel();
    world.hurt(b, a, 100, 0, b.pos);
    b.stagger.add(1e6, 1);
    world.hurt(b, a, 100, 0, b.pos);
    const hits = world.events.filter((e) => e.type === 'hit');
    expect(hits.map((e) => [e.damage, e.direct])).toEqual([[100, false], [200, true]]);
  });

  it('is soaked up by the shield, and the rest goes through', () => {
    const { world, a, b } = duel();
    b.shield = 300;
    b.shieldTime = 5;
    world.hurt(b, a, 500, 0, b.pos);
    expect(b.shield).toBe(0);
    expect(b.stats.armor - b.ap).toBe(200);
  });

  it('kills once, and never below zero armor', () => {
    const { world, a, b } = duel();
    expect(world.hurt(b, a, 1e6, 0, b.pos)).toBe(true);
    expect(world.hurt(b, a, 1e6, 0, b.pos)).toBe(false);
    expect(b.ap).toBe(0);
    expect(count(world.events, 'death')).toBe(1);
  });
});

describe('movement', () => {
  it('boosts away, pays for it, and lets shots through for a moment', () => {
    const { world, a, b } = duel();
    a.intent.dash = true;
    a.intent.moveX = 1;
    world.step(DT);
    expect(a.energy).toBe(a.stats.energy - a.body.dashCost);
    expect(world.hurt(a, b, 100, 0, a.pos)).toBe(false);
    run(world, 0.3);
    expect(a.pos.x).toBeGreaterThan(15);
    expect(world.hurt(a, b, 100, 0, a.pos)).toBe(true);
  });

  it('does not boost without the energy', () => {
    const { world, a } = duel();
    a.energy = a.body.dashCost - 20;
    a.energyDelay = 5;
    a.intent.dash = true;
    world.step(DT);
    expect(count(world.events, 'dash')).toBe(0);
  });

  it('climbs until the energy is gone, lands, and recovers it', () => {
    const { world, a } = duel();
    a.intent.jump = true;
    let top = 0;
    run(world, 6, () => (top = Math.max(top, a.pos.y)));
    expect(top).toBeGreaterThan(30);
    a.intent.jump = false;
    run(world, 8);
    expect(a.grounded).toBe(true);
    expect(a.energy).toBe(a.stats.energy);
  });

  it('stays inside the arena and out of the pillars', () => {
    const { world, a } = duel();
    const random = seeded(5);
    let n = 0;
    run(world, 40, () => {
      if (n++ % 30 === 0) {
        a.intent.moveX = random() * 2 - 1;
        a.intent.moveZ = random() * 2 - 1;
        a.intent.dash = true;
      }
      expect(Math.hypot(a.pos.x, a.pos.z)).toBeLessThanOrEqual(ARENA_RADIUS);
      for (const p of world.pillars) {
        if (a.pos.y < p.height - 3) expect(Math.hypot(a.pos.x - p.x, a.pos.z - p.z)).toBeGreaterThan(p.radius);
      }
    });
  });
});

describe('weapons in the world', () => {
  it.each(['gatling', 'railgun', 'blade'] as const)('left arm: %s hits a mech in front', (left) => {
    const { world, a, b } = duel({ left });
    run(world, 2, () => (a.intent.left = true));
    expect(b.ap).toBeLessThan(b.stats.armor);
  });

  it.each(['rifle', 'bazooka', 'laser'] as const)('right arm: %s hits a mech in front', (right) => {
    const { world, a, b } = duel({ right });
    run(world, 2, () => (a.intent.right = true));
    expect(b.ap).toBeLessThan(b.stats.armor);
  });

  it('leads a moving target', () => {
    const { world, a, b } = duel({ right: 'rifle' }, 60);
    run(world, 3, () => {
      b.intent.moveX = 1;
      a.intent.right = true;
      b.centre(a.intent.aim);
      a.intent.aimVelocity.copy(b.vel);
    });
    expect(b.stats.armor - b.ap).toBeGreaterThan(84 * 8);
  });

  it('lets the railgun pierce a pillar while the laser stops at it', () => {
    for (const [side, part, through] of [['left', 'railgun', true], ['right', 'laser', false]] as const) {
      const { world, a, b } = duel({ [side]: part });
      world.pillars.splice(0, world.pillars.length, new Pillar(0, 0, 3, 20, 'steel'));
      run(world, 0.6, () => (a.intent[side] = true));
      expect(b.ap < b.stats.armor).toBe(through);
      expect(world.pillars[0]!.hp).toBeLessThan(world.pillars[0]!.maxHp);
    }
  });

  it('calls the ion strike down on its target', () => {
    const { world, a, b } = duel({ podLeft: 'ion' });
    a.intent.podLeft = true;
    run(world, 2.2);
    expect(count(world.events, 'ion')).toBe(1);
    expect(b.stats.armor - b.ap).toBeGreaterThan(1000);
  });

  it('repairs with a kit, but not at full armor', () => {
    const { world, a } = duel();
    a.intent.repair = true;
    world.step(DT);
    expect(a.kits).toBe(3);
    a.ap = 1000;
    world.step(DT);
    expect(a.kits).toBe(2);
    expect(a.ap).toBeCloseTo(1000 + a.stats.armor * 0.4);
  });
});

describe('missiles', () => {
  it('climb first and fan out', () => {
    const first = launchVelocity(0, 0, new Vector3());
    const last = launchVelocity(0, 7, new Vector3());
    expect(first.y).toBeGreaterThan(30);
    expect(first.x * last.x).toBeLessThan(0);
  });

  it('turn no faster than their limit', () => {
    const vel = new Vector3(0, 0, 100);
    const g = { ...newGuidance(), age: 1 };
    const before = vel.clone();
    steer(new Vector3(), vel, g, new Vector3(0, 0, -100), DT);
    expect(vel.angleTo(before)).toBeGreaterThan(0.01);
    expect(vel.angleTo(before)).toBeLessThan(0.15);
  });

  it('arc over and hit a standing target with the whole salvo', () => {
    const { world, a, b } = duel({}, 76);
    world.pillars.length = 0;
    a.intent.podLeft = true;
    let top = 0;
    run(world, 5, () => {
      for (const p of world.projectiles) top = Math.max(top, p.pos.y);
    });
    expect(top).toBeGreaterThan(b.body.height * 2);
    expect(count(world.events, 'missile')).toBe(8);
    expect(count(world.events, 'hit')).toBe(8);
    expect(world.projectiles).toHaveLength(0);
  });

  it.each(FRAME_IDS)('lose a %s that boosts away as they arrive', (frame) => {
    const { world, a, b } = duel({}, 76, { frame });
    world.pillars.length = 0;
    a.intent.podLeft = true;
    run(world, 5, () => {
      if (!world.projectiles.some((p) => p.pos.distanceTo(b.pos) < 24)) return;
      b.intent.moveX = 1;
      b.intent.dash = true;
    });
    expect(count(world.events, 'hit')).toBeLessThan(4);
  });

  it('explode against cover', () => {
    const { world, a, b } = duel();
    const wall = new Pillar(0, 12, 6, 60, 'steel');
    world.pillars.splice(0, world.pillars.length, wall);
    a.intent.podLeft = true;
    run(world, 4);
    expect(wall.hp).toBeLessThan(wall.maxHp);
    expect(b.stats.armor - b.ap).toBeLessThan(165 * 8);
  });
});

describe('pillars', () => {
  it('shed every panel exactly once on the way down', () => {
    const p = new Pillar(0, 0, 3, 20, 'concrete');
    let panels = 0;
    while (p.standing) panels += p.damage(70);
    expect(panels).toBe(PANELS);
    expect(p.damage(100)).toBe(0);
    expect(p.hp).toBe(0);
  });

  it('give way to the bazooka sooner than to the rifle', () => {
    const left = (['bazooka', 'rifle'] as const).map((right) => {
      const { world, a } = duel({ right });
      world.pillars.splice(0, world.pillars.length, new Pillar(0, 0, 3, 20, 'concrete'));
      run(world, 2.5, () => (a.intent.right = true));
      return world.pillars[0]!.hp;
    });
    expect(left[0]).toBe(0);
    expect(left[1]).toBeGreaterThan(1000);
  });

  it('stop blocking once they have fallen', () => {
    const { world, a, b } = duel();
    world.pillars.splice(0, world.pillars.length, new Pillar(0, 0, 3, 20, 'concrete'));
    const [from, to] = [a.centre(new Vector3()), b.centre(new Vector3())];
    expect(world.clear(from, to)).toBe(false);
    world.hurtPillar(0, 1e5, from);
    expect(world.clear(from, to)).toBe(true);
    expect(count(world.events, 'shatter')).toBe(1);
  });
});

describe('geometry', () => {
  it('finds where a segment enters a cylinder', () => {
    const at = (a: number[], b: number[]) => hitCylinder(new Vector3(...a), new Vector3(...b), 0, 0, 2, 0, 10);
    expect(at([-10, 5, 0], [10, 5, 0])).toBeCloseTo(0.4);
    expect(at([-10, 11, 0], [10, 11, 0])).toBe(-1);
    expect(at([0, 20, 0], [0, 0, 0])).toBeCloseTo(0.5);
    expect(at([0, 5, 0], [10, 5, 0])).toBe(0);
    expect(at([-10, 5, 0], [-5, 5, 0])).toBe(-1);
  });

  it('turns the short way around', () => {
    expect(angleBetween(3, -3)).toBeCloseTo(2 * Math.PI - 6);
    expect(angleBetween(0.1, 4 * Math.PI)).toBeCloseTo(-0.1);
  });
});
