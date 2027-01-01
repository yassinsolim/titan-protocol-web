import { Vector3 } from 'three';
import { FRAMES, PODS, WEAPONS, type Loadout, type PodId, type WeaponSpec } from '../mech/parts.ts';
import { mechStats, type MechStats } from '../mech/stats.ts';
import type { Guidance } from './missile.ts';
import { Stagger } from './stagger.ts';
import { Weapon } from './weapon.ts';

/** What a pilot, human or not, asks of a mech. */
export interface Intent {
  /** Direction in the world, length up to 1. */
  moveX: number;
  moveZ: number;
  jump: boolean;
  /** Asks for one quick boost; cleared once it has been handled. */
  dash: boolean;
  left: boolean;
  right: boolean;
  podLeft: boolean;
  podRight: boolean;
  repair: boolean;
  aim: Vector3;
  /** Velocity of the thing aimed at, so that slow projectiles can lead it. */
  aimVelocity: Vector3;
}

export interface Pod {
  id: PodId;
  /** Seconds until it can be used again. */
  cooldown: number;
  /** +1 on the mech's left shoulder, -1 on the right. */
  side: 1 | -1;
}

export interface Salvo {
  left: number;
  wait: number;
  side: 1 | -1;
}

/** Mechs fly by intent; a brain moves bosses and their drones. */
export type UnitKind = 'mech' | 'boss' | 'drone';

interface Body {
  radius: number;
  height: number;
  muzzle: { x: number; y: number; z: number };
  dashSpeed: number;
  dashCost: number;
  /** Seconds after a quick boost in which shots pass through. */
  evade: number;
}

export const MAX_KITS = 3;
export const KIT_REPAIR = 0.4;

export class Unit {
  readonly name: string;
  readonly team: number;
  readonly kind: UnitKind;
  readonly loadout: Loadout | null;
  readonly stats: MechStats;
  readonly body: Body;
  readonly left: Weapon | null;
  readonly right: Weapon | null;
  readonly pods: Pod[];
  /** Scales all damage this unit deals. */
  readonly power: number;
  readonly pos = new Vector3();
  readonly vel = new Vector3();
  /** Extra velocity from a quick boost or a blade lunge; fades by itself. */
  readonly burst = new Vector3();
  readonly stagger = new Stagger();
  readonly salvos: Salvo[] = [];
  readonly intent: Intent = {
    moveX: 0, moveZ: 0, jump: false, dash: false, left: false, right: false,
    podLeft: false, podRight: false, repair: false, aim: new Vector3(0, 6, 1), aimVelocity: new Vector3(),
  };
  target: Unit | null = null;
  ap: number;
  energy: number;
  /** Seconds without energy recovery. */
  energyDelay = 0;
  kits = MAX_KITS;
  kitWait = 0;
  /** Heading of the torso. */
  yaw = 0;
  pitch = 0;
  /** Heading of the legs. */
  legYaw = 0;
  grounded = true;
  jetting = false;
  /** Walk cycle, one unit per pair of steps. */
  stride = 0;
  /** Seconds of dodge window left. */
  evading = 0;
  /** Seconds since the last quick boost. */
  sinceDash = 10;
  lunge = 0;
  /** Seconds since the last blade cut. */
  sinceSlash = 10;
  shield = 0;
  shieldTime = 0;
  invulnerable = false;
  /** How bright the lens of a drone is, 0 to 1: it is about to fire. */
  glare = 0;
  alive = true;
  /** Seconds since it was destroyed. */
  wreck = 0;

  private constructor(o: {
    name: string; team: number; kind: UnitKind; loadout: Loadout | null; stats: MechStats; body: Body;
    armorScale: number; power: number;
  }) {
    this.name = o.name;
    this.team = o.team;
    this.kind = o.kind;
    this.loadout = o.loadout;
    this.stats = { ...o.stats, armor: Math.round(o.stats.armor * o.armorScale) };
    this.body = o.body;
    this.power = o.power;
    this.left = o.loadout && new Weapon(WEAPONS[o.loadout.left]);
    this.right = o.loadout && new Weapon(WEAPONS[o.loadout.right]);
    this.pods = o.loadout
      ? [{ id: o.loadout.podLeft, cooldown: 0, side: 1 }, { id: o.loadout.podRight, cooldown: 0, side: -1 }]
      : [];
    this.ap = this.stats.armor;
    this.energy = this.stats.energy;
  }

  static mech(name: string, team: number, loadout: Loadout, armorScale = 1, power = 1): Unit {
    return new Unit({
      name, team, kind: 'mech', loadout, stats: mechStats(loadout), body: FRAMES[loadout.frame], armorScale, power,
    });
  }

  static boss(name: string, team: number, stats: MechStats, body: Body, armorScale = 1): Unit {
    return new Unit({ name, team, kind: 'boss', loadout: null, stats, body, armorScale, power: 1 });
  }

  /** A small flying gun. It belongs to a boss, which steers it. */
  static drone(name: string, team: number, armor: number): Unit {
    return new Unit({
      name, team, kind: 'drone', loadout: null, armorScale: 1, power: 1,
      stats: { armor, energy: 1, regen: 0, speed: 0, weight: 2, stability: Infinity, load: 0 },
      body: { radius: 1.5, height: 2.4, muzzle: { x: 0, y: 1.2, z: 1.5 }, dashSpeed: 0, dashCost: 0, evade: 0 },
    });
  }

  get stunned(): boolean {
    return this.stagger.broken > 0;
  }

  /** The point others aim at. */
  centre(out: Vector3): Vector3 {
    return out.set(this.pos.x, this.pos.y + this.body.height * 0.58, this.pos.z);
  }

  /** World position of an arm muzzle: side +1 is the mech's left. */
  muzzle(side: 1 | -1, out: Vector3): Vector3 {
    const { x, y, z } = this.body.muzzle;
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    return out.set(
      this.pos.x + cos * side * x + sin * z,
      this.pos.y + y + Math.sin(this.pitch) * z,
      this.pos.z - sin * side * x + cos * z,
    );
  }

  podReady(index: 0 | 1): boolean {
    return this.pods[index]?.cooldown === 0;
  }

  podFill(index: 0 | 1): number {
    const pod = this.pods[index];
    return pod ? 1 - pod.cooldown / PODS[pod.id].cooldown : 0;
  }
}

export interface Projectile {
  kind: 'slug' | 'pulse' | 'shell' | 'cannon' | 'missile';
  owner: Unit;
  pos: Vector3;
  vel: Vector3;
  damage: number;
  impact: number;
  splash: number;
  siege: number;
  radius: number;
  life: number;
  guidance: Guidance | null;
  target: Unit | null;
}

/** An orbital strike: it follows its target, locks, and then burns the spot. */
export interface Strike {
  owner: Unit;
  target: Unit | null;
  pos: Vector3;
  age: number;
  tick: number;
}

/** A shockwave running outward along the ground. */
export interface Ring {
  owner: Unit;
  pos: Vector3;
  radius: number;
  speed: number;
  hit: Set<Unit>;
}

export type Shot = WeaponSpec['id'] | 'cannon' | 'funnel';

/** Things that happened in a step, for the effects, the sound and the score. */
export type WorldEvent =
  | { type: 'shot'; unit: Unit; weapon: Shot; side: 1 | -1; from: Vector3; to: Vector3 }
  | { type: 'missile'; unit: Unit; at: Vector3 }
  | { type: 'hit'; unit: Unit; source: Unit; damage: number; direct: boolean; at: Vector3; shielded: boolean }
  | { type: 'evade'; unit: Unit }
  | { type: 'impact'; at: Vector3 }
  | { type: 'blast'; at: Vector3; radius: number }
  | { type: 'break'; unit: Unit; source: Unit }
  | { type: 'dash'; unit: Unit; dir: Vector3 }
  | { type: 'jump'; unit: Unit }
  | { type: 'land'; unit: Unit }
  | { type: 'step'; unit: Unit }
  | { type: 'slash'; unit: Unit }
  | { type: 'shield'; unit: Unit; up: boolean }
  | { type: 'mark'; at: Vector3 }
  | { type: 'ion'; at: Vector3 }
  | { type: 'repair'; unit: Unit }
  | { type: 'chip'; pillar: number; panels: number; at: Vector3 }
  | { type: 'shatter'; pillar: number }
  | { type: 'telegraph'; unit: Unit; action: string; seconds: number }
  | { type: 'ring'; at: Vector3 }
  | { type: 'overdrive'; unit: Unit }
  | { type: 'pickup'; at: Vector3 }
  | { type: 'death'; unit: Unit; source: Unit }
  | { type: 'collapse'; unit: Unit };
