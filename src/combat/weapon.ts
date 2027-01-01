import type { WeaponSpec } from '../mech/parts.ts';

/** Trigger, magazine and reload of one arm weapon. */
export class Weapon {
  readonly spec: WeaponSpec;
  rounds: number;
  /** Seconds left on the reload, 0 when loaded. */
  reloading = 0;
  /** Seconds of windup done so far. */
  charge = 0;
  private wait = 0;

  constructor(spec: WeaponSpec) {
    this.spec = spec;
    this.rounds = spec.magazine;
  }

  /** Advances the weapon and returns how many shots leave the barrel in this step. */
  update(dt: number, trigger: boolean): number {
    const { spec } = this;
    if (this.reloading > 0) {
      this.charge = Math.max(0, this.charge - dt);
      this.reloading -= dt;
      if (this.reloading > 0) return 0;
      this.reloading = 0;
      this.rounds = spec.magazine;
      this.wait = 0;
      return 0;
    }
    this.wait -= dt;
    const pulling = trigger || (spec.charged && this.charge > 0);
    if (!pulling) {
      this.wait = Math.max(0, this.wait);
      this.charge = Math.max(0, this.charge - dt);
      return 0;
    }
    if (spec.windup > 0 && (!spec.charged || this.wait <= 0)) {
      this.charge = Math.min(spec.windup, this.charge + dt);
    }
    if (this.charge < spec.windup) {
      this.wait = Math.max(0, this.wait);
      return 0;
    }
    let shots = 0;
    while (this.wait <= 0 && this.rounds > 0) {
      shots++;
      this.rounds--;
      this.wait += spec.interval;
      if (spec.charged) {
        this.charge = 0;
        break;
      }
    }
    if (this.rounds === 0) this.reloading = spec.reload;
    return shots;
  }

  /** 0 to 1: how full the magazine is, or how far the reload has come. */
  get fill(): number {
    return this.reloading > 0 ? 1 - this.reloading / this.spec.reload : this.rounds / this.spec.magazine;
  }
}
