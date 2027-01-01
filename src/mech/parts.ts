export type FrameId = 'valkyrie' | 'vanguard' | 'colossus';
export type LeftArmId = 'gatling' | 'railgun' | 'blade';
export type RightArmId = 'rifle' | 'bazooka' | 'laser';
export type WeaponId = LeftArmId | RightArmId;
export type PodId = 'missiles' | 'ion' | 'aegis';
export type PaintId = 'bone' | 'signal' | 'cobalt' | 'moss' | 'oxide';
export type AccentId = 'stock' | 'crimson' | 'amber' | 'teal' | 'violet' | 'chalk' | 'carbon';

interface Part {
  name: string;
  note: string;
  /** Tonnes. Slows the mech, but makes it harder to stagger. */
  weight: number;
  /** Energy the part keeps for itself, taken out of the frame's capacity. */
  draw: number;
  /** Armor points the part's housing adds. */
  plating: number;
}

export interface FrameSpec {
  name: string;
  note: string;
  weight: number;
  armor: number;
  energy: number;
  /** Metres per second when carrying REFERENCE_LOAD tonnes. */
  boost: number;
  stability: number;
  dashSpeed: number;
  dashCost: number;
  /** Seconds after a quick boost in which shots pass through. */
  evade: number;
  /** Share of the energy capacity that comes back per second. */
  recharge: number;
  radius: number;
  height: number;
  /** Arm muzzle, relative to the feet: sideways, up, forward. */
  muzzle: { x: number; y: number; z: number };
}

export interface WeaponSpec extends Part {
  id: WeaponId;
  kind: 'bullet' | 'shell' | 'rail' | 'beam' | 'blade';
  damage: number;
  impact: number;
  /** Seconds between shots. */
  interval: number;
  magazine: number;
  reload: number;
  /** Seconds the trigger is held before the first shot. */
  windup: number;
  /** The windup finishes by itself once started, and is needed again for every shot. */
  charged: boolean;
  /** Metres per second; Infinity for weapons that hit at once. */
  speed: number;
  /** Largest random deviation, in radians. */
  spread: number;
  /** Blast radius in metres, 0 for none. */
  splash: number;
  /** Damage multiplier against pillars. */
  siege: number;
}

export interface PodSpec extends Part {
  id: PodId;
  cooldown: number;
}

export const REFERENCE_LOAD = 18;

export const FRAMES: Record<FrameId, FrameSpec> = {
  valkyrie: {
    name: 'Valkyrie Light', note: 'Thin armor, cheap dashes that slip past shots longest',
    weight: 28, armor: 7200, energy: 1120, boost: 62, stability: 820,
    dashSpeed: 150, dashCost: 130, evade: 0.34, recharge: 0.56, radius: 2.7, height: 9.6, muzzle: { x: 3.0, y: 6.3, z: 4.4 },
  },
  vanguard: {
    name: 'Vanguard Medium', note: 'Biped with no weak side',
    weight: 42, armor: 9400, energy: 1260, boost: 53, stability: 1180,
    dashSpeed: 130, dashCost: 190, evade: 0.24, recharge: 0.42, radius: 3.1, height: 10.6, muzzle: { x: 3.5, y: 6.9, z: 4.6 },
  },
  colossus: {
    name: 'Colossus Heavy', note: 'Most armor, slow to stagger, twin main thrusters',
    weight: 66, armor: 12800, energy: 1400, boost: 43, stability: 1780,
    dashSpeed: 112, dashCost: 240, evade: 0.24, recharge: 0.42, radius: 3.9, height: 11.6, muzzle: { x: 4.5, y: 7.2, z: 5.0 },
  },
};

const bullet = { windup: 0, charged: false, splash: 0, siege: 0.6 };

export const WEAPONS: Record<WeaponId, WeaponSpec> = {
  gatling: {
    ...bullet, id: 'gatling', name: 'M-60 Rotary Gatling', note: 'Spins up, then builds stagger fast',
    weight: 7.5, draw: 30, plating: 260, kind: 'bullet', damage: 32, impact: 21, interval: 1 / 18,
    magazine: 150, reload: 2.8, windup: 0.3, speed: 380, spread: 0.014,
  },
  railgun: {
    id: 'railgun', name: 'HV-9 Electromagnetic Railgun', note: 'Charged shot through everything in line',
    weight: 9, draw: 105, plating: 180, kind: 'rail', damage: 1150, impact: 620, interval: 1.5,
    magazine: 3, reload: 3.4, windup: 0.4, charged: true, speed: Infinity, spread: 0, splash: 0, siege: 1,
  },
  blade: {
    id: 'blade', name: 'Arc Plasma Blade', note: 'Lunges at the target and cuts',
    weight: 3.5, draw: 70, plating: 120, kind: 'blade', damage: 1400, impact: 680, interval: 1.9,
    magazine: 1, reload: 1.9, windup: 0, charged: false, speed: Infinity, spread: 0, splash: 0, siege: 1,
  },
  rifle: {
    ...bullet, id: 'rifle', name: 'Pulse Assault Rifle', note: 'Steady and accurate at any range',
    weight: 4.5, draw: 45, plating: 160, kind: 'bullet', damage: 84, impact: 44, interval: 1 / 6.5,
    magazine: 32, reload: 1.7, speed: 320, spread: 0.007,
  },
  bazooka: {
    id: 'bazooka', name: 'M-204 Heavy Bazooka', note: 'Slow shell, wide blast, breaks cover',
    weight: 8.5, draw: 20, plating: 300, kind: 'shell', damage: 960, impact: 560, interval: 1.9,
    magazine: 3, reload: 3.6, windup: 0, charged: false, speed: 185, spread: 0, splash: 10, siege: 2,
  },
  laser: {
    id: 'laser', name: 'Twin Thermal Laser', note: 'Continuous beams, melts pillars',
    weight: 6, draw: 120, plating: 200, kind: 'beam', damage: 21, impact: 8.5, interval: 1 / 30,
    magazine: 75, reload: 2.6, windup: 0, charged: false, speed: Infinity, spread: 0, splash: 0, siege: 1.6,
  },
};

export const PODS: Record<PodId, PodSpec> = {
  missiles: {
    id: 'missiles', name: '8-Cell Micro-Missiles', note: 'Eight missiles climb, arc over and home in',
    weight: 5, draw: 35, plating: 150, cooldown: 6.5,
  },
  ion: {
    id: 'ion', name: 'Orbital Ion Cannon', note: 'Marks the target, then strikes from above',
    weight: 4, draw: 95, plating: 100, cooldown: 14,
  },
  aegis: {
    id: 'aegis', name: 'Aegis Reactive Pulse Shield', note: 'Takes 2,800 damage for up to five seconds',
    weight: 6, draw: 80, plating: 340, cooldown: 16,
  },
};

export const LEFT_ARMS: LeftArmId[] = ['gatling', 'railgun', 'blade'];
export const RIGHT_ARMS: RightArmId[] = ['rifle', 'bazooka', 'laser'];
export const POD_IDS: PodId[] = ['missiles', 'ion', 'aegis'];
export const FRAME_IDS: FrameId[] = ['valkyrie', 'vanguard', 'colossus'];

export const PAINTS: Record<PaintId, { name: string; main: number; trim: number; glow: number }> = {
  bone: { name: 'Bone', main: 0xd9d2c0, trim: 0x3a4148, glow: 0x66e0ff },
  signal: { name: 'Signal', main: 0xd8531c, trim: 0x23272b, glow: 0xffc663 },
  cobalt: { name: 'Cobalt', main: 0x2b55a8, trim: 0xcfd3d6, glow: 0x8fffd0 },
  moss: { name: 'Moss', main: 0x5d6b42, trim: 0x25291f, glow: 0xffe08a },
  oxide: { name: 'Oxide', main: 0x7c2622, trim: 0x17191c, glow: 0xff5a48 },
};
export const PAINT_IDS = Object.keys(PAINTS) as PaintId[];

/** Second colour of the livery; null keeps the one that comes with the paint. */
export const ACCENTS: Record<AccentId, { name: string; color: number | null }> = {
  stock: { name: 'Stock', color: null },
  crimson: { name: 'Crimson', color: 0xb3202c },
  amber: { name: 'Amber', color: 0xe0a21c },
  teal: { name: 'Teal', color: 0x12807a },
  violet: { name: 'Violet', color: 0x5f3aa0 },
  chalk: { name: 'Chalk', color: 0xe8e6df },
  carbon: { name: 'Carbon', color: 0x121416 },
};
export const ACCENT_IDS = Object.keys(ACCENTS) as AccentId[];

export function accentColor(paint: PaintId, accent: AccentId): number {
  return ACCENTS[accent].color ?? PAINTS[paint].trim;
}

export interface Loadout {
  frame: FrameId;
  left: LeftArmId;
  right: RightArmId;
  podLeft: PodId;
  podRight: PodId;
  paint: PaintId;
  accent: AccentId;
}

export const DEFAULT_LOADOUT: Loadout = {
  frame: 'vanguard', left: 'gatling', right: 'bazooka', podLeft: 'missiles', podRight: 'missiles', paint: 'bone', accent: 'stock',
};
