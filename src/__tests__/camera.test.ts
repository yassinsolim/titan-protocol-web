import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { seeded } from '../combat/geometry.ts';
import { Unit } from '../combat/unit.ts';
import { ARENA_RADIUS, World } from '../combat/world.ts';
import { DEFAULT_LOADOUT, FRAME_IDS, FRAMES, type FrameId } from '../mech/parts.ts';
import { CameraRig } from '../render/camera.ts';

/** Settled view of a mech at a place, looking along `yaw`. */
function view(frame: FrameId, x: number, z: number, yaw: number) {
  const world = new World(seeded(1));
  const mech = world.add(Unit.mech('A', 0, { ...DEFAULT_LOADOUT, frame }), x, z);
  mech.yaw = yaw;
  const rig = new CameraRig();
  rig.camera.aspect = 16 / 9;
  rig.steady = true;
  rig.reset(mech);
  for (let i = 0; i < 240; i++) rig.update(mech, world, i / 60, 1 / 60);
  rig.camera.updateMatrixWorld();
  const { height, radius } = FRAMES[frame];
  let covers = false;
  // Does any part of the body cover the crosshair, or come closer than the near plane?
  const at = new Vector3();
  const right = new Vector3(1, 0, 0).applyQuaternion(rig.camera.quaternion);
  let left = Infinity;
  let most = -Infinity;
  for (const side of [-1, 1]) {
    at.copy(mech.pos).setY(height * 0.5).addScaledVector(right, side * radius).project(rig.camera);
    left = Math.min(left, at.x);
    most = Math.max(most, at.x);
  }
  const top = at.copy(mech.pos).setY(height).project(rig.camera).y;
  covers = left < 0 && most > 0 && top > 0;
  return { rig, world, mech, covers, distance: rig.camera.position.distanceTo(at.copy(mech.pos).setY(height * 0.6)) };
}

describe('camera', () => {
  const r = ARENA_RADIUS - 4;
  it.each(FRAME_IDS)('keeps the crosshair free with a %s backed against the wall', (frame) => {
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const { covers, distance, rig } = view(frame, Math.sin(a) * r, Math.cos(a) * r, a + Math.PI);
      expect(covers).toBe(false);
      expect(distance).toBeGreaterThan(FRAMES[frame].radius + 1.5);
      expect(Math.hypot(rig.camera.position.x, rig.camera.position.z)).toBeLessThan(ARENA_RADIUS + 5);
    }
  });

  it('never ends up inside a pillar behind the mech', () => {
    const { pillars } = new World(seeded(1));
    for (const p of pillars) {
      const out = p.radius + FRAMES.vanguard.radius + 0.1;
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const { rig, covers } = view('vanguard', p.x + Math.sin(a) * out, p.z + Math.cos(a) * out, a);
        const c = rig.camera.position;
        if (c.y < p.height) expect(Math.hypot(c.x - p.x, c.z - p.z)).toBeGreaterThan(p.radius);
        expect(covers).toBe(false);
      }
    }
  });

  it('stays out of pillars while the mech boosts around them', () => {
    const random = seeded(9);
    const world = new World(random);
    const mech = world.add(Unit.mech('A', 0, DEFAULT_LOADOUT), 0, -62);
    const rig = new CameraRig();
    rig.steady = true;
    rig.camera.aspect = 16 / 9;
    rig.reset(mech);
    let inside = 0;
    let unseen = 0;
    for (let i = 0; i < 60 * 240; i++) {
      if (i % 40 === 0) {
        // Heads for a pillar more often than not, so that it scrapes along them.
        const p = world.pillars[Math.floor(random() * world.pillars.length)]!;
        mech.intent.moveX = p.x - mech.pos.x + (random() - 0.5) * 12;
        mech.intent.moveZ = p.z - mech.pos.z + (random() - 0.5) * 12;
        mech.intent.dash = true;
        mech.intent.jump = random() < 0.2;
      }
      rig.yaw += Math.sin(i / 70) * 0.04;
      rig.pitch = Math.sin(i / 110) * 0.5;
      world.step(1 / 60);
      rig.update(mech, world, i / 60, 1 / 60);
      const c = rig.camera.position;
      if (world.pillars.some((p) => p.standing && c.y < p.height && Math.hypot(c.x - p.x, c.z - p.z) < p.radius)) inside++;
      rig.camera.updateMatrixWorld();
      const chest = mech.pos.clone().setY(mech.pos.y + mech.body.height * 0.7).project(rig.camera);
      if (chest.z > 1 || Math.abs(chest.x) > 1 || Math.abs(chest.y) > 1) unseen++;
    }
    expect(inside).toBe(0);
    // Hard looks up and boosts take it out for a moment.
    expect(unseen / (60 * 240)).toBeLessThan(0.06);
  });

  it('sits at its usual distance in the open', () => {
    const { distance } = view('vanguard', 0, 0, 0.3);
    expect(distance).toBeGreaterThan(15);
  });
});
