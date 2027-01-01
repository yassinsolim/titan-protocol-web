/** Cladding panels on a pillar; they fall off one by one as it takes damage. */
export const PANELS = 32;

export type PillarMaterial = 'concrete' | 'steel';

const HIT_POINTS: Record<PillarMaterial, number> = { concrete: 3200, steel: 5200 };

export class Pillar {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly height: number;
  readonly material: PillarMaterial;
  readonly maxHp: number;
  hp: number;

  constructor(x: number, z: number, radius: number, height: number, material: PillarMaterial) {
    this.x = x;
    this.z = z;
    this.radius = radius;
    this.height = height;
    this.material = material;
    this.maxHp = HIT_POINTS[material];
    this.hp = this.maxHp;
  }

  get standing(): boolean {
    return this.hp > 0;
  }

  get panelsLost(): number {
    return Math.floor((1 - this.hp / this.maxHp) * PANELS);
  }

  /** Returns how many panels this damage knocks off. */
  damage(amount: number): number {
    const before = this.panelsLost;
    this.hp = Math.max(0, this.hp - amount);
    return this.panelsLost - before;
  }
}

/** Two staggered rings of cover around an open centre. */
export function arenaPillars(): Pillar[] {
  const pillars: Pillar[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3;
    pillars.push(new Pillar(Math.sin(a) * 44, Math.cos(a) * 44, 3.6, 20, 'concrete'));
  }
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    pillars.push(new Pillar(Math.sin(a) * 84, Math.cos(a) * 84, 4.4, 26, i % 2 ? 'concrete' : 'steel'));
  }
  return pillars;
}
