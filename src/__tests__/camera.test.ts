import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { seeded } from '../combat/geometry.ts';
import { Unit } from '../combat/unit.ts';
import { ARENA_RADIUS, World } from '../combat/world.ts';
import { DEFAULT_LOADOUT, FRAME_IDS, FRAMES, type FrameId } from '../mech/parts.ts';
import { CameraRig } from '../render/camera.ts';

const PITCHES = [-0.4, -0.08, 0.1, 0.35];

/** Settled view of a mech at a place, looking along `yaw`. */
function view(frame: FrameId, x: number, z: number, yaw: number, pitch: number) {
  const world = new World(seeded(1));
  const mech = world.add(Unit.mech('A', 0, { ...DEFAULT_LOADOUT, frame }), x, z);
  const rig = new CameraRig();
  rig.camera.aspect = 16 / 9;
  rig.steady = true;
  rig.reset(mech);
  rig.yaw = yaw;
  rig.pitch = pitch;
  for (let i = 0; i < 60; i++) rig.update(mech, i / 60, 1 / 60);
  rig.camera.updateMatrixWorld();
  const { height, radius } = FRAMES[frame];
  const right = new Vector3(1, 0, 0).applyQuaternion(rig.camera.quaternion);
  const edge = (side: number) => mech.pos.clone().setY(height * 0.5).addScaledVector(right, side * radius).project(rig.camera).x;
  const top = mech.pos.clone().setY(height).project(rig.camera).y;
  const chest = mech.pos.clone().setY(height * 0.7).project(rig.camera);
  return {
    covers: edge(-1) < 0 && edge(1) > 0 && top > 0,
    seen: chest.z < 1 && Math.abs(chest.x) < 0.9 && Math.abs(chest.y) < 0.9,
    distance: rig.camera.position.distanceTo(mech.pos.clone().setY(height * 0.6)),
  };
}

describe('camera', () => {
  const r = ARENA_RADIUS - 4;
  it.each(FRAME_IDS)('shows a %s backed against the wall and keeps the crosshair free', (frame) => {
    for (const pitch of PITCHES) {
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        for (const turn of [-0.8, 0, 0.8]) {
          const { covers, seen, distance } = view(frame, Math.sin(a) * r, Math.cos(a) * r, a + Math.PI + turn, pitch);
          expect({ pitch, turn, covers, seen }).toEqual({ pitch, turn, covers: false, seen: true });
          expect(distance).toBeGreaterThan(FRAMES[frame].height);
        }
      }
    }
  });

  it('keeps the mech in the picture while it boosts around pillars', () => {
    const random = seeded(9);
    const world = new World(random);
    const mech = world.add(Unit.mech('A', 0, DEFAULT_LOADOUT), 0, -62);
    const rig = new CameraRig();
    rig.steady = true;
    rig.camera.aspect = 16 / 9;
    rig.reset(mech);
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
      rig.update(mech, i / 60, 1 / 60);
      rig.camera.updateMatrixWorld();
      const chest = mech.pos.clone().setY(mech.pos.y + mech.body.height * 0.7).project(rig.camera);
      if (chest.z > 1 || Math.abs(chest.x) > 1 || Math.abs(chest.y) > 1) unseen++;
    }
    // Hard looks up at the wall take it out for a moment.
    expect(unseen / (60 * 240)).toBeLessThan(0.02);
  });
});
