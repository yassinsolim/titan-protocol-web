import { Vector3, type PerspectiveCamera } from 'three';
import { PODS, type PodSpec } from '../mech/parts.ts';
import { ARENA_RADIUS } from '../combat/world.ts';
import type { Unit, WorldEvent } from '../combat/unit.ts';
import type { Battle } from '../modes/battle.ts';

const BONE = '#ece6d6';
const ORANGE = '#ff8a2a';
const CYAN = '#7fdcf0';
const RED = '#ff4d3a';
const DIM = 'rgba(236,230,214,0.24)';

const WARNINGS: Record<string, string> = {
  sweep: 'Laser sweep: jump', stomp: 'Shockwave: jump', salvo: 'Missiles: dash', cannon: 'Cannons: keep moving',
  wings: 'Wing-blades: boost', volley: 'Funnels: boost or shoot them', barrage: 'Cannons: keep moving',
};

const at = new Vector3();

function byId(id: string): HTMLElement {
  return document.getElementById(id)!;
}

/** Writes to the page only when something changed. */
class Field {
  private readonly node: HTMLElement;
  private value = '';

  constructor(id: string) {
    this.node = byId(id);
  }

  text(value: string): void {
    if (value === this.value) return;
    this.value = value;
    this.node.textContent = value;
  }

  /** Sets a bar, 0 to 1. */
  fill(value: number): void {
    const v = value.toFixed(3);
    if (v === this.value) return;
    this.value = v;
    this.node.style.setProperty('--fill', v);
  }
}

const SLOTS = ['left', 'right', 'pod-left', 'pod-right'] as const;

export class Hud {
  private readonly root = byId('hud');
  private readonly canvas = byId('reticle') as HTMLCanvasElement;
  private readonly context = this.canvas.getContext('2d')!;
  private readonly fields = new Map<string, Field>();
  private readonly banner = byId('banner');
  private readonly warning = byId('warning');
  private readonly targetPanel = byId('target');
  private readonly flash = byId('damage');
  private bannerLeft = 0;
  private warningLeft = 0;
  private hitMark = 0;
  private hitDirect = false;
  private hurt = 0;
  private breakPulse = 0;

  private field(id: string): Field {
    let f = this.fields.get(id);
    if (!f) this.fields.set(id, (f = new Field(id)));
    return f;
  }

  begin(battle: Battle): void {
    this.hurt = this.hitMark = this.breakPulse = this.bannerLeft = this.warningLeft = 0;
    this.banner.classList.remove('on');
    this.warning.classList.remove('on');
    const { player } = battle;
    const names = [player.left!.spec.name, player.right!.spec.name, ...player.pods.map((p): PodSpec => PODS[p.id]).map((p) => p.name)];
    SLOTS.forEach((slot, i) => this.field(`slot-${slot}-name`).text(names[i]!));
    byId('score-block').hidden = battle.mode !== 'gauntlet';
    if (battle.mode === 'gauntlet') this.announce('Wave 1');
    else this.announce(player.target?.name ?? '');
  }

  show(visible: boolean): void {
    this.root.hidden = !visible;
  }

  announce(text: string, tone: '' | 'break' | 'bad' = '', seconds = 1.5): void {
    this.banner.textContent = text;
    this.banner.dataset.tone = tone;
    this.banner.classList.remove('on');
    void this.banner.offsetWidth;
    this.banner.classList.add('on');
    this.bannerLeft = seconds;
  }

  handle(e: WorldEvent, battle: Battle): void {
    const { player } = battle;
    // A stagger break or death cancels the announced attack.
    if ((e.type === 'break' || e.type === 'death') && e.unit.kind === 'boss') this.warningLeft = 0;
    if (e.type === 'hit') {
      if (e.source === player) {
        this.hitMark = 1;
        this.hitDirect = e.direct;
      } else if (e.unit === player) this.hurt = Math.min(1, this.hurt + e.damage / 900);
    } else if (e.type === 'break') {
      if (e.unit === player) this.announce('Staggered', 'bad');
      else {
        this.announce('Stagger break', 'break');
        this.breakPulse = 1;
      }
    } else if (e.type === 'telegraph') {
      this.warning.textContent = WARNINGS[e.action] ?? '';
      this.warning.classList.add('on');
      this.warningLeft = e.seconds + 0.25;
    } else if (e.type === 'overdrive') {
      this.announce('Overdrive', 'bad', 2.2);
    } else if (e.type === 'pickup') {
      this.announce('Repair kit');
    }
  }

  update(battle: Battle, camera: PerspectiveCamera, yaw: number, locked: boolean, fps: number, dt: number): void {
    const { player: p } = battle;
    this.hitMark = Math.max(0, this.hitMark - dt * 7);
    this.hurt = Math.max(0, this.hurt - dt * 1.8);
    this.breakPulse = Math.max(0, this.breakPulse - dt * 1.6);
    this.bannerLeft -= dt;
    if (this.bannerLeft <= 0) this.banner.classList.remove('on');
    this.warningLeft -= dt;
    if (this.warningLeft <= 0) this.warning.classList.remove('on');
    this.flash.style.opacity = this.hurt.toFixed(2);

    this.field('ap').text(String(Math.ceil(p.ap)));
    this.field('ap-bar').fill(p.ap / p.stats.armor);
    this.field('en').text(String(Math.round(p.energy)));
    this.field('en-bar').fill(p.energy / p.stats.energy);
    this.field('stagger').text(p.stunned ? 'Broken' : `${Math.round(p.stagger.value)}%`);
    this.field('stagger-bar').fill(p.stagger.value / 100);
    this.field('kits').text(String(p.kits));
    this.field('speed').text(String(Math.round(Math.hypot(p.vel.x + p.burst.x, p.vel.y, p.vel.z + p.burst.z) * 3.6)));
    this.field('fps').text(String(fps));
    for (const [slot, w] of [['left', p.left!], ['right', p.right!]] as const) {
      this.field(`slot-${slot}-count`).text(w.reloading > 0 ? w.reloading.toFixed(1) : String(w.rounds));
      this.field(`slot-${slot}`).fill(w.fill);
    }
    (['pod-left', 'pod-right'] as const).forEach((slot, i) => {
      const pod = p.pods[i]!;
      this.field(`slot-${slot}-count`).text(pod.cooldown > 0 ? pod.cooldown.toFixed(1) : 'Ready');
      this.field(`slot-${slot}`).fill(p.podFill(i as 0 | 1));
    });
    const t = p.target?.alive ? p.target : null;
    this.targetPanel.style.visibility = t ? '' : 'hidden';
    this.field('target-name').text(t?.name ?? '');
    this.field('target-ap').text(t ? String(Math.ceil(t.ap)) : '0');
    this.field('target-ap-bar').fill(t ? t.ap / t.stats.armor : 0);
    this.field('target-stagger').text(t ? (t.stunned ? 'Direct hits ×2' : `${Math.round(t.stagger.value)}%`) : '0%');
    this.field('target-stagger-bar').fill(t ? t.stagger.value / 100 : 0);
    if (battle.mode === 'gauntlet') {
      this.field('wave').text(String(battle.wave));
      this.field('score').text(battle.score.toLocaleString('en-US'));
    }
    this.draw(battle, camera, yaw, locked, t);
  }

  private draw(battle: Battle, camera: PerspectiveCamera, yaw: number, locked: boolean, t: Unit | null): void {
    const { canvas, context: c } = this;
    const ratio = Math.min(devicePixelRatio, 2);
    const w = innerWidth;
    const h = innerHeight;
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
    }
    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    c.clearRect(0, 0, w, h);
    c.lineCap = 'butt';
    let x = w / 2;
    let y = h * 0.44;
    let seen = false;
    if (t) {
      t.centre(at);
      const distance = at.distanceTo(battle.player.pos);
      at.project(camera);
      seen = at.z < 1 && Math.abs(at.x) < 1 && Math.abs(at.y) < 1;
      if (seen) {
        x = (at.x * 0.5 + 0.5) * w;
        y = (0.5 - at.y * 0.5) * h;
      }
      this.reticle(c, x, y, battle.player, seen ? t : null, locked && seen, distance);
      for (const other of battle.world.enemiesOf(battle.player)) {
        if (other !== t) this.marker(c, other, camera, w, h);
      }
    } else this.reticle(c, x, y, battle.player, null, false, 0);
    if (this.hitMark > 0) {
      c.strokeStyle = this.hitDirect ? RED : '#fff';
      c.globalAlpha = this.hitMark;
      c.lineWidth = this.hitDirect ? 3.5 : 2;
      for (const [sx, sy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]] as const) {
        c.beginPath();
        c.moveTo(x + sx * 9, y + sy * 9);
        c.lineTo(x + sx * 19, y + sy * 19);
        c.stroke();
      }
      c.globalAlpha = 1;
    }
    this.radar(c, battle, yaw, w, h);
  }

  private arc(c: CanvasRenderingContext2D, x: number, y: number, r: number, from: number, to: number, fill: number, color: string, width: number): void {
    c.lineWidth = width;
    c.strokeStyle = DIM;
    c.beginPath();
    c.arc(x, y, r, Math.min(from, to), Math.max(from, to));
    c.stroke();
    if (fill <= 0.002) return;
    const end = from + (to - from) * Math.min(1, fill);
    c.strokeStyle = color;
    c.beginPath();
    c.arc(x, y, r, Math.min(from, end), Math.max(from, end));
    c.stroke();
  }

  /** Outer arcs belong to the enemy (armor above, stagger below it), inner ones to the player's arms and energy. */
  private reticle(c: CanvasRenderingContext2D, x: number, y: number, p: Unit, t: Unit | null, locked: boolean, distance: number): void {
    const u = Math.PI / 180;
    const r = Math.max(58, Math.min(112, innerHeight * 0.1));
    c.save();
    c.shadowColor = 'rgba(0,0,0,0.65)';
    c.shadowBlur = 5;
    if (t) {
      this.arc(c, x, y, r + 11, -158 * u, -22 * u, t.ap / t.stats.armor, BONE, 4);
      const broken = t.stunned;
      const blink = broken && Math.floor(performance.now() / 70) % 2 === 0;
      this.arc(c, x, y, r + 18, -158 * u, -22 * u, broken ? t.stagger.broken / 2.4 : t.stagger.value / 100, blink ? '#fff' : broken ? RED : ORANGE, 7);
      c.fillStyle = BONE;
      c.font = '600 14px "Saira Variable", sans-serif';
      c.textAlign = 'center';
      c.fillText(`${Math.round(distance)} m`, x, y - r - 30);
    }
    this.arc(c, x, y, r, 150 * u, 210 * u, p.left!.fill, p.left!.reloading > 0 ? RED : BONE, 5);
    this.arc(c, x, y, r, 30 * u, -30 * u, p.right!.fill, p.right!.reloading > 0 ? RED : BONE, 5);
    this.arc(c, x, y, r, 138 * u, 42 * u, p.energy / p.stats.energy, p.energy < p.body.dashCost ? RED : CYAN, 5);
    c.font = '600 15px "Saira Variable", sans-serif';
    c.fillStyle = BONE;
    c.textAlign = 'right';
    c.fillText(p.left!.reloading > 0 ? '···' : String(p.left!.rounds), x - r - 9, y + 5);
    c.textAlign = 'left';
    c.fillText(p.right!.reloading > 0 ? '···' : String(p.right!.rounds), x + r + 9, y + 5);
    c.strokeStyle = c.fillStyle = locked ? ORANGE : BONE;
    c.lineWidth = 2;
    const gap = locked ? 7 : 12;
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + (locked ? Math.PI / 4 : 0);
      c.beginPath();
      c.moveTo(x + Math.cos(a) * gap, y + Math.sin(a) * gap);
      c.lineTo(x + Math.cos(a) * (gap + 9), y + Math.sin(a) * (gap + 9));
      c.stroke();
    }
    c.fillRect(x - 1.5, y - 1.5, 3, 3);
    if (this.breakPulse > 0) {
      c.globalAlpha = this.breakPulse;
      c.strokeStyle = ORANGE;
      c.lineWidth = 6 * this.breakPulse;
      c.beginPath();
      c.arc(x, y, r + 20 + (1 - this.breakPulse) * 90, 0, Math.PI * 2);
      c.stroke();
    }
    c.restore();
  }

  private marker(c: CanvasRenderingContext2D, u: Unit, camera: PerspectiveCamera, w: number, h: number): void {
    u.centre(at).project(camera);
    if (at.z >= 1 || Math.abs(at.x) > 1 || Math.abs(at.y) > 1) return;
    const x = (at.x * 0.5 + 0.5) * w;
    const y = (0.5 - at.y * 0.5) * h;
    c.strokeStyle = BONE;
    c.lineWidth = 2;
    c.strokeRect(x - 9, y - 9, 18, 18);
    c.fillStyle = DIM;
    c.fillRect(x - 20, y + 15, 40, 4);
    c.fillStyle = BONE;
    c.fillRect(x - 20, y + 15, 40 * (u.ap / u.stats.armor), 4);
  }

  private radar(c: CanvasRenderingContext2D, battle: Battle, yaw: number, w: number, h: number): void {
    const small = w < 900 || h < 520;
    const r = small ? 44 : 78;
    const x = (small ? 12 : 30) + r;
    const y = (small ? 12 : 30) + r;
    const { player, world } = battle;
    const range = 130;
    c.save();
    c.fillStyle = 'rgba(16,18,20,0.62)';
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fill();
    c.clip();
    const put = (px: number, pz: number): [number, number] => {
      const dx = px - player.pos.x;
      const dz = pz - player.pos.z;
      const ahead = dx * Math.sin(yaw) + dz * Math.cos(yaw);
      const side = -dx * Math.cos(yaw) + dz * Math.sin(yaw);
      return [x + (side / range) * r, y - (ahead / range) * r];
    };
    c.strokeStyle = DIM;
    c.lineWidth = 1;
    const [cx, cy] = put(0, 0);
    c.beginPath();
    c.arc(cx, cy, (ARENA_RADIUS / range) * r, 0, Math.PI * 2);
    c.stroke();
    c.fillStyle = 'rgba(236,230,214,0.38)';
    for (const p of world.pillars) {
      if (!p.standing) continue;
      const [px, py] = put(p.x, p.z);
      c.fillRect(px - 2, py - 2, 4, 4);
    }
    c.fillStyle = RED;
    for (const m of world.projectiles) {
      if (!m.guidance || m.owner.team === player.team) continue;
      const [px, py] = put(m.pos.x, m.pos.z);
      c.fillRect(px - 1, py - 1, 2, 2);
    }
    c.fillStyle = '#6dffa2';
    for (const k of world.pickups) {
      const [px, py] = put(k.x, k.z);
      c.fillRect(px - 1.5, py - 4, 3, 8);
      c.fillRect(px - 4, py - 1.5, 8, 3);
    }
    for (const u of world.enemiesOf(player)) {
      const [px, py] = put(u.pos.x, u.pos.z);
      // Enemies out of range sit on the rim.
      const d = Math.hypot(px - x, py - y);
      const k = d > r - 5 ? (r - 5) / d : 1;
      c.fillStyle = u === player.target ? ORANGE : BONE;
      c.beginPath();
      c.arc(x + (px - x) * k, y + (py - y) * k, u.kind === 'boss' ? 7 : u.kind === 'drone' ? 2.5 : 4, 0, Math.PI * 2);
      c.fill();
    }
    c.fillStyle = CYAN;
    c.beginPath();
    c.moveTo(x, y - 6);
    c.lineTo(x + 4.5, y + 5);
    c.lineTo(x - 4.5, y + 5);
    c.fill();
    c.restore();
    c.strokeStyle = DIM;
    c.lineWidth = 2;
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.stroke();
    c.font = '600 13px "Saira Variable", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (const [name, bearing] of [['N', 0], ['E', -Math.PI / 2], ['S', Math.PI], ['W', Math.PI / 2]] as const) {
      const a = yaw - bearing;
      c.fillStyle = name === 'N' ? ORANGE : BONE;
      c.fillText(name, x + Math.sin(a) * (r - 10), y - Math.cos(a) * (r - 10));
    }
    c.textBaseline = 'alphabetic';
  }
}
