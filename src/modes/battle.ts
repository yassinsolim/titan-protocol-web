import { Vector3 } from 'three';
import { MAX_KITS, Unit } from '../combat/unit.ts';
import { World } from '../combat/world.ts';
import { ACCENT_IDS, FRAME_IDS, LEFT_ARMS, PAINT_IDS, POD_IDS, RIGHT_ARMS, type Loadout } from '../mech/parts.ts';
import { BossBrain } from './boss.ts';
import { goliath, GoliathBrain } from './goliath.ts';
import { RivalBrain, type Pilot } from './rival.ts';
import { seraph, SeraphBrain } from './seraph.ts';

export type ModeId = 'duel' | 'raid' | 'gauntlet';
export type BossId = 'goliath' | 'seraph';
export type RivalId = 'viper' | 'bastion' | 'spectre';

export interface Rival {
  name: string;
  title: string;
  note: string;
  loadout: Loadout;
  pilot: Pilot;
  /** Armor against the same mech in the garage. */
  armor: number;
  power: number;
}

export const RIVALS: Record<RivalId, Rival> = {
  viper: {
    name: 'VIPER-01', title: 'Speedster', note: 'Closes in and cuts. Keep your distance and save a dash.',
    loadout: { frame: 'valkyrie', left: 'blade', right: 'rifle', podLeft: 'missiles', podRight: 'missiles', paint: 'signal', accent: 'stock' },
    pilot: { range: 36, reaction: 0.21, evasion: 0.5, wobble: 1.3, aggression: 0.8 }, armor: 1.75, power: 0.5,
  },
  bastion: {
    name: 'BASTION-04', title: 'Heavy cannon', note: 'Slow and thick. Break its stance before the shield comes back.',
    loadout: { frame: 'colossus', left: 'gatling', right: 'bazooka', podLeft: 'missiles', podRight: 'aegis', paint: 'moss', accent: 'amber' },
    pilot: { range: 62, reaction: 0.245, evasion: 0.2, wobble: 1.6, aggression: 0.85 }, armor: 1.3, power: 0.6,
  },
  spectre: {
    name: 'SPECTRE-07', title: 'Ace railgunner', note: 'Dodges what it sees coming. Hit it with things it cannot.',
    loadout: { frame: 'vanguard', left: 'railgun', right: 'laser', podLeft: 'ion', podRight: 'missiles', paint: 'cobalt', accent: 'stock' },
    pilot: { range: 84, reaction: 0.185, evasion: 0.65, wobble: 0.9, aggression: 0.95 }, armor: 1.6, power: 0.6,
  },
};
export const BOSSES: Record<BossId, { name: string; note: string }> = {
  goliath: { name: 'GOLIATH-09', note: 'Four legs, a sweeping laser and a second phase.' },
  seraph: { name: 'SERAPH-X', note: 'Flies, dives with two wing-blades and sends out four laser funnels.' },
};
export const BOSS_IDS = Object.keys(BOSSES) as BossId[];
export const RIVAL_IDS = Object.keys(RIVALS) as RivalId[];

export interface Wave {
  boss: BossId | null;
  count: number;
  /** Armor of each enemy against a full-strength mech. */
  armor: number;
  power: number;
  evasion: number;
}

export const BOSS_EVERY = 5;

export function waveAt(n: number): Wave {
  const boss = n % BOSS_EVERY ? null : BOSS_IDS[(n / BOSS_EVERY - 1) % BOSS_IDS.length]!;
  return {
    boss,
    count: boss ? 1 : Math.min(5, 1 + Math.ceil(n / 2)),
    armor: boss ? 0.35 + n * 0.03 : Math.min(1, 0.2 + n * 0.035),
    power: Math.min(0.8, 0.2 + n * 0.022),
    evasion: Math.min(0.6, 0.08 + n * 0.04),
  };
}

export function killScore(wave: number, boss: boolean): number {
  return (boss ? 5000 : 500) * wave;
}

interface Brain {
  think(world: World, dt: number): void;
}

const START_WAIT = 1.4;
const WAVE_PAUSE = 2.6;
const PICKUP_RANGE = 7;

/** One sortie: the player's mech, the enemies with their pilots, and the rules of the mode. */
export class Battle {
  readonly mode: ModeId;
  readonly rival: RivalId;
  /** Boss of the raid. */
  readonly bossId: BossId;
  readonly world: World;
  readonly player: Unit;
  readonly brains = new Map<Unit, Brain>();
  /** Set as soon as the sortie is decided; the last explosion still plays after that. */
  result: 'win' | 'loss' | null = null;
  private sinceResult = 0;
  /** Gauntlet wave, from 1. */
  wave = 0;
  score = 0;
  dealt = 0;
  breaks = 0;
  kills = 0;
  time = 0;
  private waveWait = 0;
  private waveSize = 0;
  private kitDropped = false;

  constructor(o: { mode: ModeId; rival?: RivalId; boss?: BossId; loadout: Loadout; random?: () => number }) {
    this.mode = o.mode;
    this.rival = o.rival ?? 'viper';
    this.bossId = o.boss ?? 'goliath';
    this.world = new World(o.random);
    this.player = this.world.add(Unit.mech('YOU', 0, o.loadout), 0, -62);
    if (o.mode === 'duel') {
      const r = RIVALS[this.rival];
      this.enlist(Unit.mech(r.name, 1, r.loadout, r.armor, r.power), r.pilot, 0, 62);
    } else if (o.mode === 'raid') {
      this.enlistBoss(this.bossId, 1);
    } else {
      this.startWave();
    }
    this.player.target = this.world.nearestEnemy(this.player);
  }

  /** True when the result has had its moment and the sortie can be left. */
  get finished(): boolean {
    return this.result !== null && this.sinceResult > (this.mode === 'raid' && this.result === 'win' ? 5 : 2.2);
  }

  get boss(): BossBrain | null {
    for (const [unit, brain] of this.brains) if (unit.alive && brain instanceof BossBrain) return brain;
    return null;
  }

  step(dt: number): void {
    const { world, player } = this;
    this.time += this.result ? 0 : dt;
    if (!player.target?.alive) player.target = world.nearestEnemy(player);
    if (this.time > START_WAIT) {
      for (const [unit, brain] of this.brains) if (unit.alive) brain.think(world, dt);
    }
    const seen = world.events.length;
    world.step(dt);
    for (let i = seen; i < world.events.length; i++) {
      const e = world.events[i]!;
      if (e.type === 'hit' && e.source === player) this.dealt += e.damage;
      else if (e.type === 'break' && e.source === player) this.breaks++;
      else if (e.type === 'death' && e.unit !== player && e.unit.kind !== 'drone') this.scoreKill(e.unit);
    }
    this.collect();
    if (this.result) {
      this.sinceResult += dt;
      return;
    }
    if (!player.alive) this.result = 'loss';
    else if (this.mode === 'gauntlet') this.runGauntlet(dt);
    else if (this.standing === 0) this.result = 'win';
  }

  /** Enemies that have to go down; funnels do not count. */
  private get standing(): number {
    return this.world.enemiesOf(this.player).filter((u) => u.kind !== 'drone').length;
  }

  /** Locks the next enemy, going around by bearing. */
  cycleTarget(): void {
    const { player, world } = this;
    const around = world.enemiesOf(player)
      .map((unit) => ({ unit, bearing: Math.atan2(unit.pos.x - player.pos.x, unit.pos.z - player.pos.z) }))
      .sort((a, b) => a.bearing - b.bearing);
    const now = around.findIndex((e) => e.unit === player.target);
    player.target = around[(now + 1) % around.length]?.unit ?? null;
  }

  private enlist(unit: Unit, pilot: Pilot, x: number, z: number): void {
    this.world.add(unit, x, z);
    unit.target = this.player;
    this.brains.set(unit, new RivalBrain(unit, pilot, this.world.random));
  }

  private enlistBoss(id: BossId, armor: number): void {
    const { world } = this;
    const unit = world.add(id === 'goliath' ? goliath(armor) : seraph(armor), 0, 30);
    unit.target = this.player;
    const brain = id === 'goliath' ? new GoliathBrain(unit) : new SeraphBrain(unit);
    if (brain instanceof SeraphBrain) brain.deploy(world);
    this.brains.set(unit, brain);
  }

  private startWave(): void {
    this.wave++;
    this.kitDropped = false;
    const { random } = this.world;
    const w = waveAt(this.wave);
    this.waveSize = w.count;
    this.clearWrecks();
    if (w.boss) {
      this.enlistBoss(w.boss, w.armor);
      return;
    }
    const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
    // They arrive on the far side from the player.
    const facing = Math.atan2(-this.player.pos.x, -this.player.pos.z);
    for (let i = 0; i < w.count; i++) {
      const bearing = facing + (i - (w.count - 1) / 2) * 0.45;
      const loadout: Loadout = {
        frame: pick(FRAME_IDS), left: pick(LEFT_ARMS), right: pick(RIGHT_ARMS),
        podLeft: pick(POD_IDS), podRight: 'missiles', paint: pick(PAINT_IDS.slice(1)), accent: pick(ACCENT_IDS),
      };
      const unit = Unit.mech(`DRIFTER ${this.wave}-${i + 1}`, 1, loadout, w.armor, w.power);
      unit.kits = 0;
      this.enlist(unit, {
        range: 35 + random() * 50, reaction: 0.25, evasion: w.evasion, wobble: 2.2, aggression: 0.6,
      }, Math.sin(bearing) * 98, Math.cos(bearing) * 98);
    }
  }

  private clearWrecks(): void {
    const { units } = this.world;
    for (let i = units.length - 1; i >= 0; i--) {
      const u = units[i]!;
      if (u.alive || u === this.player) continue;
      units.splice(i, 1);
      this.brains.delete(u);
    }
  }

  private scoreKill(unit: Unit): void {
    if (unit.kind === 'boss') {
      // Its funnels fall with it.
      for (const u of this.world.units) {
        if (u.kind !== 'drone' || !u.alive) continue;
        u.alive = false;
        this.world.events.push({ type: 'death', unit: u, source: this.player });
      }
    }
    this.kills++;
    this.score += killScore(Math.max(1, this.wave), unit.kind === 'boss');
  }

  private runGauntlet(dt: number): void {
    const left = this.standing;
    const half = this.waveSize === 1 ? 0 : Math.floor(this.waveSize / 2);
    if (!this.kitDropped && left <= half) {
      this.kitDropped = true;
      const a = this.world.random() * Math.PI * 2;
      this.world.pickups.push(new Vector3(Math.sin(a) * 24, 0, Math.cos(a) * 24));
    }
    if (left > 0) return;
    if (this.waveWait === 0) {
      this.score += this.wave * 1000;
      this.waveWait = WAVE_PAUSE;
    }
    this.waveWait -= dt;
    if (this.waveWait <= 0) {
      this.waveWait = 0;
      this.startWave();
    }
  }

  /** A repair kit refills one charge, or repairs on the spot when all are full. */
  private collect(): void {
    const { player: p, world } = this;
    for (let i = world.pickups.length - 1; i >= 0; i--) {
      const at = world.pickups[i]!;
      if (!p.alive || Math.hypot(at.x - p.pos.x, at.z - p.pos.z) > PICKUP_RANGE || p.pos.y > 8) continue;
      if (p.kits < MAX_KITS) p.kits++;
      else p.ap = Math.min(p.stats.armor, p.ap + p.stats.armor * 0.3);
      world.pickups.splice(i, 1);
      world.events.push({ type: 'pickup', at });
    }
  }
}
