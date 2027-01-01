import type { Intent } from '../combat/unit.ts';

export type Action =
  | 'left' | 'right' | 'podLeft' | 'podRight' | 'dash' | 'jump' | 'repair' | 'target' | 'photo' | 'pause' | 'mute' | 'save'
  | 'up' | 'down';

const KEYS: Record<string, Action> = {
  KeyQ: 'podLeft', KeyE: 'podRight', ShiftLeft: 'dash', ShiftRight: 'dash', Space: 'jump', KeyR: 'repair', Tab: 'target',
  KeyP: 'photo', Escape: 'pause', KeyM: 'mute', KeyF: 'save',
};

/** Buttons of the standard gamepad mapping. */
const PAD: Record<number, Action> = {
  0: 'jump', 1: 'dash', 2: 'repair', 3: 'target', 4: 'podLeft', 5: 'podRight', 6: 'left', 7: 'right',
  8: 'photo', 9: 'pause', 12: 'up', 13: 'down',
};

const DEAD_ZONE = 0.16;
const MOUSE_SPEED = 0.0021;
const PAD_SPEED = 2.9;
const TOUCH_SPEED = 0.0062;

/** Removes the dead zone and keeps the remaining range smooth from 0 to 1. */
export function stick(x: number, y: number): [number, number] {
  const length = Math.hypot(x, y);
  if (length < DEAD_ZONE) return [0, 0];
  const scale = Math.min(1, (length - DEAD_ZONE) / (1 - DEAD_ZONE)) / length;
  return [x * scale, y * scale];
}

/** Keyboard, mouse, gamepad and touch, all turned into the same actions. */
export class Input {
  /** Look movement since the last frame, in radians. */
  lookX = 0;
  lookY = 0;
  wheel = 0;
  /** True while a fight or photo mode is running; otherwise keys belong to the page. */
  active = false;
  private readonly held = new Map<string, Action>();
  private readonly pressed = new Set<Action>();
  private readonly keys = new Set<string>();
  private readonly padDown = new Set<number>();
  private padMove: [number, number] = [0, 0];
  private touchMove: [number, number] = [0, 0];

  constructor(canvas: HTMLCanvasElement, touch: HTMLElement) {
    addEventListener('keydown', (e) => {
      const action = KEYS[e.code];
      if (!this.active && action !== 'mute') return;
      if (action === 'target' || action === 'jump' || e.code.startsWith('Arrow')) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(e.code);
      if (action) this.press(e.code, action);
    });
    addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      this.held.delete(e.code);
    });
    addEventListener('blur', () => this.release());
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('mousedown', (e) => {
      if (!this.active) return;
      if (e.button === 0) this.press('mouse0', 'left');
      if (e.button === 2) this.press('mouse2', 'right');
    });
    addEventListener('mouseup', (e) => this.held.delete(`mouse${e.button}`));
    addEventListener('mousemove', (e) => {
      if (!this.active) return;
      this.lookX += e.movementX * MOUSE_SPEED;
      this.lookY += e.movementY * MOUSE_SPEED;
    });
    addEventListener('wheel', (e) => {
      if (this.active) this.wheel += Math.sign(e.deltaY);
    }, { passive: true });
    this.bindTouch(canvas, touch);
  }

  private press(source: string, action: Action): void {
    if (this.held.has(source)) return;
    this.held.set(source, action);
    this.pressed.add(action);
  }

  private bindTouch(canvas: HTMLCanvasElement, touch: HTMLElement): void {
    for (const button of touch.querySelectorAll<HTMLElement>('[data-action]')) {
      const action = button.dataset.action as Action;
      button.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        button.setPointerCapture(e.pointerId);
        this.press(`touch-${action}`, action);
      });
      const end = () => this.held.delete(`touch-${action}`);
      button.addEventListener('pointerup', end);
      button.addEventListener('pointercancel', end);
    }
    const pad = touch.querySelector<HTMLElement>('.stick')!;
    const knob = pad.firstElementChild as HTMLElement;
    const move = (e: PointerEvent) => {
      const box = pad.getBoundingClientRect();
      const r = box.width / 2;
      let x = (e.clientX - box.left - r) / r;
      let y = (e.clientY - box.top - r) / r;
      const length = Math.max(1, Math.hypot(x, y));
      x /= length;
      y /= length;
      this.touchMove = stick(x, y);
      knob.style.transform = `translate(${x * r * 0.6}px, ${y * r * 0.6}px)`;
    };
    pad.addEventListener('pointerdown', (e) => {
      pad.setPointerCapture(e.pointerId);
      move(e);
    });
    pad.addEventListener('pointermove', (e) => {
      if (pad.hasPointerCapture(e.pointerId)) move(e);
    });
    const centre = () => {
      this.touchMove = [0, 0];
      knob.style.transform = '';
    };
    pad.addEventListener('pointerup', centre);
    pad.addEventListener('pointercancel', centre);

    let finger = -1;
    let lastX = 0;
    let lastY = 0;
    canvas.addEventListener('pointerdown', (e) => {
      if (!this.active || e.pointerType !== 'touch' || finger >= 0) return;
      // Otherwise a tap would also arrive as a mouse click and fire.
      e.preventDefault();
      finger = e.pointerId;
      lastX = e.clientX;
      lastY = e.clientY;
    });
    addEventListener('pointermove', (e) => {
      if (e.pointerId !== finger) return;
      this.lookX += (e.clientX - lastX) * TOUCH_SPEED;
      this.lookY += (e.clientY - lastY) * TOUCH_SPEED;
      lastX = e.clientX;
      lastY = e.clientY;
    });
    const lift = (e: PointerEvent) => {
      if (e.pointerId === finger) finger = -1;
    };
    addEventListener('pointerup', lift);
    addEventListener('pointercancel', lift);
  }

  /** Reads the gamepad. Call once per frame, before anything else. */
  poll(dt: number): void {
    const pad = navigator.getGamepads?.().find((p) => p?.connected && p.mapping === 'standard');
    this.padMove = [0, 0];
    if (!pad) {
      if (this.padDown.size > 0) {
        for (const i of this.padDown) this.held.delete(`pad${i}`);
        this.padDown.clear();
      }
      return;
    }
    pad.buttons.forEach((b, i) => {
      const action = PAD[i];
      if (!action) return;
      const down = b.pressed || b.value > 0.4;
      if (down && !this.padDown.has(i)) {
        this.padDown.add(i);
        this.press(`pad${i}`, action);
      } else if (!down && this.padDown.delete(i)) {
        this.held.delete(`pad${i}`);
      }
    });
    this.padMove = stick(pad.axes[0] ?? 0, pad.axes[1] ?? 0);
    const [lx, ly] = stick(pad.axes[2] ?? 0, pad.axes[3] ?? 0);
    // Squared response: fine aim near the centre, fast turns at the edge.
    this.lookX += lx * Math.abs(lx) * PAD_SPEED * dt;
    this.lookY += ly * Math.abs(ly) * PAD_SPEED * 0.7 * dt;
  }

  /** True once for each press. */
  take(action: Action): boolean {
    return this.pressed.delete(action);
  }

  holds(action: Action): boolean {
    for (const a of this.held.values()) if (a === action) return true;
    return false;
  }

  /** Sideways (right is positive) and forward, each -1 to 1. */
  get move(): [number, number] {
    const axis = (plus: string[], minus: string[]) => Number(plus.some((k) => this.keys.has(k))) - Number(minus.some((k) => this.keys.has(k)));
    const x = axis(['KeyD', 'ArrowRight'], ['KeyA', 'ArrowLeft']) + this.padMove[0] + this.touchMove[0];
    const y = axis(['KeyW', 'ArrowUp'], ['KeyS', 'ArrowDown']) - this.padMove[1] - this.touchMove[1];
    return [Math.max(-1, Math.min(1, x)), Math.max(-1, Math.min(1, y))];
  }

  /** Writes the pilot's wishes; a tap shorter than a frame still counts. */
  drive(intent: Intent, yaw: number): void {
    const [side, ahead] = this.move;
    intent.moveX = Math.sin(yaw) * ahead - Math.cos(yaw) * side;
    intent.moveZ = Math.cos(yaw) * ahead + Math.sin(yaw) * side;
    const on = (action: Action) => this.take(action) || this.holds(action);
    intent.left = on('left');
    intent.right = on('right');
    intent.podLeft = on('podLeft');
    intent.podRight = on('podRight');
    intent.jump = on('jump');
    intent.repair = this.take('repair');
    intent.dash = this.take('dash');
  }

  endFrame(): void {
    this.lookX = this.lookY = this.wheel = 0;
  }

  release(): void {
    this.held.clear();
    this.keys.clear();
    this.pressed.clear();
  }
}
