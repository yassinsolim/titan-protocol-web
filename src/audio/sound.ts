import type { Camera, Vector3 } from 'three';
import { Vector3 as V3 } from 'three';
import type { Unit, WorldEvent } from '../combat/unit.ts';

interface Tone {
  type?: OscillatorType;
  from: number;
  to?: number;
  time: number;
  gain: number;
  delay?: number;
}

interface Noise {
  filter: BiquadFilterType;
  from: number;
  to?: number;
  q?: number;
  time: number;
  gain: number;
  attack?: number;
  delay?: number;
}

const MAX_VOICES = 42;
const MUSIC_BEAT = 60 / 132 / 4;
const BASS = [0, 0, 12, 0, 0, 7, 0, 10, 0, 0, 12, 0, 3, 3, 5, 7];
const ROOTS = [41.2, 41.2, 49, 36.7];

/** All sound is synthesised here: oscillators and filtered noise, placed in space. */
export class Sound {
  muted: boolean;
  private context: AudioContext | null = null;
  private master!: GainNode;
  private effects!: GainNode;
  private music!: GainNode;
  private noise!: AudioBuffer;
  private jet!: { gain: GainNode; filter: BiquadFilterNode };
  private spin!: { gain: GainNode; motor: OscillatorNode };
  private charge!: { gain: GainNode; tone: OscillatorNode };
  private hum!: GainNode;
  private voices = 0;
  private readonly last = new Map<string, number>();
  private beat = 0;
  private nextBeat = 0;
  private drive = 0;

  constructor(muted: boolean) {
    this.muted = muted;
  }

  /** Browsers only allow sound after a key or button press, so this is called from one. */
  start(): void {
    // Browsers keep audio silent, and complain, until the first click or key.
    if (!navigator.userActivation?.hasBeenActive) return;
    if (this.context) {
      void this.context.resume();
      return;
    }
    const c = (this.context = new AudioContext());
    const limiter = new DynamicsCompressorNode(c, { threshold: -14, knee: 8, ratio: 12, attack: 0.002, release: 0.16 });
    this.master = new GainNode(c, { gain: this.muted ? 0 : 0.8 });
    this.master.connect(limiter).connect(c.destination);
    this.effects = new GainNode(c, { gain: 0.9 });
    this.effects.connect(this.master);
    this.music = new GainNode(c, { gain: 0 });
    this.music.connect(this.master);
    this.noise = new AudioBuffer({ length: c.sampleRate * 2, sampleRate: c.sampleRate });
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    const jetFilter = new BiquadFilterNode(c, { type: 'bandpass', frequency: 320, Q: 0.7 });
    const jetGain = new GainNode(c, { gain: 0 });
    const jetNoise = new AudioBufferSourceNode(c, { buffer: this.noise, loop: true });
    jetNoise.connect(jetFilter).connect(jetGain).connect(this.effects);
    jetNoise.start();
    this.jet = { gain: jetGain, filter: jetFilter };

    const loop = (type: OscillatorType, cutoff: number) => {
      const tone = new OscillatorNode(c, { type, frequency: 60 });
      const gain = new GainNode(c, { gain: 0 });
      tone.connect(new BiquadFilterNode(c, { type: 'lowpass', frequency: cutoff })).connect(gain).connect(this.effects);
      tone.start();
      return { tone, gain };
    };
    const motor = loop('sawtooth', 900);
    this.spin = { gain: motor.gain, motor: motor.tone };
    this.charge = loop('square', 2600);
    const hum = loop('sawtooth', 700);
    hum.tone.frequency.value = 92;
    this.hum = hum.gain;
  }

  toggle(): boolean {
    this.muted = !this.muted;
    if (this.context) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.8, this.context.currentTime, 0.03);
    return this.muted;
  }

  suspend(): void {
    void this.context?.suspend();
  }

  /** A panner at the given place, or the plain output for the player's own sounds. */
  private place(at: Vector3 | null): AudioNode {
    if (!at) return this.effects;
    const p = new PannerNode(this.context!, {
      panningModel: 'equalpower', distanceModel: 'inverse', refDistance: 26, rolloffFactor: 1.1,
      positionX: at.x, positionY: at.y, positionZ: at.z,
    });
    p.connect(this.effects);
    return p;
  }

  /** Limits how often one kind of sound starts, and how many play at once. */
  private allow(kind: string, gap: number): boolean {
    const c = this.context;
    if (!c || c.state !== 'running' || this.voices > MAX_VOICES) return false;
    const now = c.currentTime;
    if (now - (this.last.get(kind) ?? -1) < gap) return false;
    this.last.set(kind, now);
    return true;
  }

  private track(source: AudioScheduledSourceNode, out: AudioNode): void {
    this.voices++;
    source.onended = () => {
      this.voices--;
      if (out instanceof PannerNode) out.disconnect();
    };
  }

  private tone(out: AudioNode, t: Tone): void {
    const c = this.context!;
    const at = c.currentTime + (t.delay ?? 0);
    const osc = new OscillatorNode(c, { type: t.type ?? 'sine', frequency: t.from });
    osc.frequency.setValueAtTime(t.from, at);
    if (t.to) osc.frequency.exponentialRampToValueAtTime(t.to, at + t.time);
    const gain = new GainNode(c, { gain: 0 });
    gain.gain.setValueAtTime(t.gain, at);
    gain.gain.exponentialRampToValueAtTime(0.0004, at + t.time);
    osc.connect(gain).connect(out);
    osc.start(at);
    osc.stop(at + t.time);
    this.track(osc, out);
  }

  private hiss(out: AudioNode, n: Noise): void {
    const c = this.context!;
    const at = c.currentTime + (n.delay ?? 0);
    const source = new AudioBufferSourceNode(c, { buffer: this.noise, loop: true });
    const filter = new BiquadFilterNode(c, { type: n.filter, frequency: n.from, Q: n.q ?? 0.8 });
    filter.frequency.setValueAtTime(n.from, at);
    if (n.to) filter.frequency.exponentialRampToValueAtTime(n.to, at + n.time);
    const gain = new GainNode(c, { gain: 0 });
    const attack = n.attack ?? 0.002;
    gain.gain.setValueAtTime(0.0004, at);
    gain.gain.exponentialRampToValueAtTime(n.gain, at + attack);
    gain.gain.exponentialRampToValueAtTime(0.0004, at + n.time);
    source.connect(filter).connect(gain).connect(out);
    source.start(at, Math.random() * 1.5);
    source.stop(at + n.time);
    this.track(source, out);
  }

  private boom(out: AudioNode, size: number): void {
    this.hiss(out, { filter: 'lowpass', from: 1900, to: 70, time: 0.5 + size * 0.7, gain: 0.55 + size * 0.35 });
    this.tone(out, { from: 110, to: 26, time: 0.4 + size * 0.6, gain: 0.6 + size * 0.3 });
    this.hiss(out, { filter: 'highpass', from: 2400, time: 0.06, gain: 0.3 });
  }

  /** One event of the fight. */
  play(e: WorldEvent, player: Unit): void {
    if (!this.context) return;
    const own = 'unit' in e && e.unit === player;
    const at = (v: Vector3) => this.place(own ? null : v);
    switch (e.type) {
      case 'shot':
        this.shot(e.weapon, own, e.from);
        break;
      case 'missile':
        if (!this.allow('missile', 0.035)) break;
        {
          const out = at(e.at);
          this.hiss(out, { filter: 'bandpass', from: 700, to: 3200, time: 0.34, gain: 0.34, q: 1.4 });
          this.tone(out, { type: 'triangle', from: 320, to: 110, time: 0.07, gain: 0.3 });
        }
        break;
      case 'hit':
        if (e.damage > 250 && this.allow('heavy-hit', 0.06)) {
          const out = at(e.at);
          this.tone(out, { type: 'square', from: e.direct ? 210 : 150, to: 44, time: 0.22, gain: 0.22 });
          this.hiss(out, { filter: 'bandpass', from: 2600, to: 500, time: 0.2, gain: 0.4, q: 2 });
        } else if (this.allow(own ? 'own-hit' : 'hit', 0.055)) {
          this.hiss(at(e.at), { filter: 'bandpass', from: 2200 + Math.random() * 1500, time: 0.045, gain: own ? 0.2 : 0.16, q: 5 });
        }
        break;
      case 'blast':
        if (this.allow('blast', 0.045)) this.boom(this.place(e.at), Math.min(1, e.radius / 14));
        break;
      case 'collapse':
        if (this.allow('collapse', 0.1)) this.boom(this.place(e.unit.pos), e.unit.kind === 'boss' ? 3.2 : e.unit.kind === 'drone' ? 0.6 : 1.4);
        break;
      case 'break': {
        if (!this.allow('break', 0.1)) break;
        const out = this.place(null);
        const notes = own ? [420, 330, 420, 330] : [988, 1319, 1976];
        notes.forEach((f, i) => this.tone(out, { type: 'square', from: f, time: 0.13, gain: 0.13, delay: i * 0.085 }));
        this.hiss(at(e.unit.pos), { filter: 'highpass', from: 1800, to: 5200, time: 0.55, gain: 0.3 });
        this.tone(out, { from: 75, to: 30, time: 0.5, gain: 0.55 });
        break;
      }
      case 'dash': {
        const out = at(e.unit.pos);
        this.hiss(out, { filter: 'bandpass', from: 2400, to: 260, time: 0.42, gain: 0.75, q: 0.6, attack: 0.012 });
        this.tone(out, { from: 130, to: 40, time: 0.25, gain: 0.4 });
        break;
      }
      case 'evade':
        if (own && this.allow('evade', 0.25)) this.tone(this.place(null), { type: 'triangle', from: 1400, to: 2600, time: 0.09, gain: 0.1 });
        break;
      case 'step':
        if (!this.allow(own ? 'own-step' : 'step', 0.12)) break;
        {
          const out = at(e.unit.pos);
          this.tone(out, { from: 92, to: 34, time: 0.15, gain: own ? 0.3 : 0.5 });
          this.hiss(out, { filter: 'bandpass', from: 950, to: 420, time: 0.09, gain: 0.1, q: 3 });
          // The servo lifts the other leg.
          this.tone(out, { type: 'sawtooth', from: 190, to: 300, time: 0.1, gain: 0.022, delay: 0.07 });
        }
        break;
      case 'land': {
        const out = at(e.unit.pos);
        this.tone(out, { from: 84, to: 28, time: 0.34, gain: 0.7 });
        this.hiss(out, { filter: 'lowpass', from: 900, to: 160, time: 0.3, gain: 0.4 });
        break;
      }
      case 'slash': {
        const out = at(e.unit.pos);
        this.hiss(out, { filter: 'bandpass', from: 600, to: 4200, time: 0.24, gain: 0.7, q: 1.2, attack: 0.03 });
        this.tone(out, { type: 'sawtooth', from: 160, to: 620, time: 0.22, gain: 0.16 });
        break;
      }
      case 'shield': {
        const out = at(e.unit.pos);
        this.tone(out, { type: 'triangle', from: e.up ? 220 : 660, to: e.up ? 880 : 130, time: 0.34, gain: 0.25 });
        break;
      }
      case 'mark':
        [0, 0.16, 0.32, 0.48].forEach((delay) => this.tone(this.place(null), { type: 'square', from: 1760, time: 0.05, gain: 0.05, delay }));
        break;
      case 'ion': {
        const out = this.place(e.at);
        this.hiss(out, { filter: 'bandpass', from: 380, to: 1900, time: 0.8, gain: 0.95, q: 0.6, attack: 0.02 });
        this.tone(out, { type: 'sawtooth', from: 58, to: 41, time: 0.8, gain: 0.45 });
        this.boom(out, 1.2);
        break;
      }
      case 'repair':
      case 'pickup':
        [523, 659, 784].forEach((f, i) => this.tone(at(e.type === 'pickup' ? e.at : e.unit.pos), { type: 'triangle', from: f, time: 0.2, gain: 0.16, delay: i * 0.07 }));
        break;
      case 'chip':
        if (this.allow('chip', 0.06)) this.hiss(this.place(e.at), { filter: 'lowpass', from: 2600, to: 350, time: 0.25, gain: 0.35 });
        break;
      case 'shatter':
        this.hiss(this.place(null), { filter: 'lowpass', from: 2200, to: 90, time: 1.5, gain: 0.6 });
        break;
      case 'telegraph':
        [0, 0.2, 0.4].forEach((delay) => this.tone(this.place(null), { type: 'sawtooth', from: 330, to: 300, time: 0.14, gain: 0.1, delay }));
        break;
      case 'ring':
        this.boom(this.place(e.at), 2);
        break;
      case 'overdrive': {
        const out = this.place(e.unit.pos);
        this.tone(out, { type: 'sawtooth', from: 46, to: 190, time: 2.1, gain: 0.55 });
        this.hiss(out, { filter: 'bandpass', from: 300, to: 2600, time: 2.1, gain: 0.5, attack: 0.8 });
        break;
      }
    }
  }

  private shot(weapon: string, own: boolean, from: Vector3): void {
    const gap = weapon === 'laser' ? 0.09 : weapon === 'gatling' ? 0.05 : 0.02;
    if (!this.allow(`${weapon}${own}`, gap)) return;
    const out = this.place(own ? null : from);
    switch (weapon) {
      case 'gatling':
        this.hiss(out, { filter: 'bandpass', from: 1500 + Math.random() * 350, to: 480, time: 0.06, gain: 0.5, q: 0.8 });
        this.tone(out, { type: 'square', from: 170, to: 62, time: 0.045, gain: 0.15 });
        break;
      case 'rifle':
        this.tone(out, { type: 'sawtooth', from: 980, to: 190, time: 0.09, gain: 0.17 });
        this.hiss(out, { filter: 'highpass', from: 2100, time: 0.05, gain: 0.2 });
        break;
      case 'bazooka':
      case 'cannon':
        this.tone(out, { from: 145, to: 34, time: 0.34, gain: 0.75 });
        this.hiss(out, { filter: 'lowpass', from: 2700, to: 180, time: 0.42, gain: 0.65 });
        break;
      case 'laser':
        this.tone(out, { type: 'sawtooth', from: 640 + Math.random() * 30, to: 590, time: 0.12, gain: 0.07 });
        this.hiss(out, { filter: 'bandpass', from: 3600, time: 0.12, gain: 0.1, q: 3 });
        break;
      case 'funnel':
        this.tone(out, { type: 'sawtooth', from: 1750, to: 240, time: 0.2, gain: 0.22 });
        this.hiss(out, { filter: 'bandpass', from: 4400, to: 1200, time: 0.18, gain: 0.3, q: 2 });
        break;
      case 'railgun':
        this.hiss(out, { filter: 'highpass', from: 3600, to: 700, time: 0.13, gain: 1 });
        this.tone(out, { type: 'sawtooth', from: 2700, to: 70, time: 0.28, gain: 0.4 });
        this.tone(out, { from: 88, to: 27, time: 0.6, gain: 0.7 });
        this.hiss(out, { filter: 'bandpass', from: 5200, to: 900, time: 0.9, gain: 0.12, q: 4, delay: 0.05 });
        break;
    }
  }

  /** Loops that follow the player's mech, the listener, and the music. `heat` is 0 to 1. */
  update(player: Unit | null, camera: Camera, heat: number): void {
    const c = this.context;
    if (!c || c.state !== 'running') return;
    const now = c.currentTime;
    const follow = (p: AudioParam, value: number, time = 0.05) => p.setTargetAtTime(value, now, time);
    const flying = player?.alive ?? false;
    const pace = flying ? Math.hypot(player!.vel.x, player!.vel.z) / player!.stats.speed : 0;
    follow(this.jet.gain.gain, flying ? (player!.jetting ? 0.5 : pace * 0.15) : 0, 0.07);
    follow(this.jet.filter.frequency, flying && player!.jetting ? 620 : 300, 0.1);
    const left = flying ? player!.left : null;
    const wound = left ? left.charge / (left.spec.windup || 1) : 0;
    const gatling = left?.spec.id === 'gatling';
    follow(this.spin.gain.gain, gatling ? wound * 0.11 : 0, 0.04);
    follow(this.spin.motor.frequency, 50 + wound * 190, 0.06);
    follow(this.charge.gain.gain, !gatling && wound > 0 ? 0.03 + wound * 0.05 : 0, 0.02);
    follow(this.charge.tone.frequency, 180 + wound * 1100, 0.02);
    follow(this.hum.gain, flying && left?.spec.id === 'blade' ? (player!.lunge > 0 ? 0.24 : 0.028) : 0, 0.04);

    const { listener } = c;
    const facing = camera.getWorldDirection(new V3());
    if (listener.positionX) {
      follow(listener.positionX, camera.position.x);
      follow(listener.positionY, camera.position.y);
      follow(listener.positionZ, camera.position.z);
      follow(listener.forwardX, facing.x);
      follow(listener.forwardY, facing.y);
      follow(listener.forwardZ, facing.z);
    } else {
      listener.setPosition(camera.position.x, camera.position.y, camera.position.z);
      listener.setOrientation(facing.x, facing.y, facing.z, 0, 1, 0);
    }
    this.drive += (heat - this.drive) * 0.01;
    follow(this.music.gain, player ? 0.32 + this.drive * 0.2 : 0.13, 0.5);
    this.sequence(now, player !== null);
  }

  /** Writes the next few steps of the bass and drum pattern ahead of time. */
  private sequence(now: number, fighting: boolean): void {
    if (this.nextBeat < now) this.nextBeat = now + 0.05;
    while (this.nextBeat < now + 0.16) {
      const i = this.beat++;
      const step = i % 16;
      const delay = this.nextBeat - now;
      const root = ROOTS[Math.floor(i / 32) % ROOTS.length]!;
      if (fighting || step % 4 === 0) {
        this.tone(this.music, {
          type: 'sawtooth', from: root * 2 ** (BASS[step]! / 12), time: fighting ? MUSIC_BEAT * 1.5 : 1.2, gain: 0.2, delay,
        });
      }
      if (fighting) {
        if (step % 4 === 0) this.tone(this.music, { from: 130, to: 40, time: 0.2, gain: 0.75, delay });
        if (step % 8 === 4) this.hiss(this.music, { filter: 'bandpass', from: 1900, time: 0.15, gain: 0.34, delay });
        if (step % 2 === 0 || this.drive > 0.5) this.hiss(this.music, { filter: 'highpass', from: 7500, time: 0.035, gain: 0.1, delay });
      }
      this.nextBeat += MUSIC_BEAT;
    }
  }
}
