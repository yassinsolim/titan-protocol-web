export const BREAK_SECONDS = 2.4;
export const DIRECT_HIT = 2;
const HOLD_SECONDS = 1.3;
const DECAY_PER_SECOND = 20;

/** Impact builds up to 100%; then the mech is stunned and takes direct hits until it recovers. */
export class Stagger {
  /** 0 to 100. */
  value = 0;
  /** Seconds of stun left. */
  broken = 0;
  private hold = 0;

  /** Returns true when this impact breaks the target's stance. */
  add(impact: number, stability: number): boolean {
    if (this.broken > 0) return false;
    this.hold = HOLD_SECONDS;
    this.value = Math.min(100, this.value + (impact / stability) * 100);
    if (this.value < 100) return false;
    this.broken = BREAK_SECONDS;
    return true;
  }

  update(dt: number): void {
    if (this.broken > 0) {
      this.broken = Math.max(0, this.broken - dt);
      if (this.broken === 0) this.value = 0;
      return;
    }
    // The part of this step after the hold ran out is spent decaying.
    const decaying = Math.max(0, dt - this.hold);
    this.hold = Math.max(0, this.hold - dt);
    this.value = Math.max(0, this.value - DECAY_PER_SECOND * decaying);
  }

  get multiplier(): number {
    return this.broken > 0 ? DIRECT_HIT : 1;
  }
}
