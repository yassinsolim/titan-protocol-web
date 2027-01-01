import {
  AdditiveBlending, BoxGeometry, CircleGeometry, Color, CylinderGeometry, DoubleSide, DynamicDrawUsage, FrontSide, Group,
  IcosahedronGeometry, InstancedMesh, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, PointLight, RingGeometry,
  Scene, ShaderMaterial, Vector3,
} from 'three';
import type { Projectile, Unit, WorldEvent } from '../combat/unit.ts';
import { ION, type World } from '../combat/world.ts';
import { PAINTS } from '../mech/parts.ts';
import type { BossBrain } from '../modes/boss.ts';
import { Particles, type Puff } from './particles.ts';

type Rgb = readonly [number, number, number];

const CYAN: Rgb = [0.5, 3.2, 5];
const CRIMSON: Rgb = [7, 0.35, 0.25];
const ORANGE: Rgb = [6, 2.2, 0.5];

const SPARK: Puff = { color: [7, 3.4, 1], life: 0.35, from: 0.07, to: 0.02, drag: 2, gravity: 30, stretch: 0.03 };
const FIRE: Puff = { color: [5, 1.7, 0.35], life: 0.4, from: 1.2, to: 3, drag: 4 };
const SMOKE: Puff = { color: [0.1, 0.09, 0.085], life: 1.5, from: 1.2, to: 4.6, drag: 2.2, gravity: -2.5, smoke: true };
const DUST: Puff = { color: [0.34, 0.29, 0.24], life: 0.9, from: 0.7, to: 3, drag: 3, gravity: -1, smoke: true };
const TRAIL: Puff = { color: [0.42, 0.41, 0.4], life: 0.85, from: 0.28, to: 1.05, drag: 2, smoke: true };
const ARC: Puff = { color: [1.6, 3.4, 7], life: 0.3, from: 0.08, to: 0.02, drag: 3, gravity: 14, stretch: 0.035 };
const HEAL: Puff = { color: [0.5, 4, 1.7], life: 0.8, from: 0.22, to: 0.05, drag: 1 };

const ROUND: Record<Projectile['kind'], { color: Rgb; width: number; length: number }> = {
  slug: { color: [7, 4, 1.3], width: 0.16, length: 5 },
  pulse: { color: [1.2, 4.5, 6], width: 0.28, length: 3.6 },
  shell: { color: [6, 2.6, 0.8], width: 0.55, length: 2.4 },
  cannon: { color: [7, 1, 0.5], width: 0.6, length: 4.2 },
  missile: { color: [2.2, 1.9, 1.6], width: 0.24, length: 1.3 },
};

const MAX_ROUNDS = 640;
const MAX_BEAMS = 160;
const MAX_RUBBLE = 320;
const MAX_SCORCH = 48;
const LIGHTS = 4;

interface Beam {
  from: Vector3;
  to: Vector3;
  color: Rgb;
  width: number;
  age: number;
  life: number;
}

interface Chunk {
  pos: Vector3;
  vel: Vector3;
  spin: Vector3;
  turn: Vector3;
  size: Vector3;
}

interface Slash {
  mesh: Mesh<RingGeometry, ShaderMaterial>;
  age: number;
}

const GLOW_BAND = {
  transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending,
  vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
};

const spot = new Object3D();
const point = new Vector3();
const ahead = new Vector3();
const tint = new Color();

function jitter(size: number): number {
  return (Math.random() - 0.5) * 2 * size;
}

/** Everything that flashes, burns, smokes or falls apart. Reads the world and its events, never writes to it. */
export class Effects {
  readonly group = new Group();
  readonly particles = new Particles();
  private readonly rounds: InstancedMesh;
  private readonly beamMesh: InstancedMesh;
  private readonly beams: Beam[] = [];
  private readonly rubble: InstancedMesh;
  private readonly chunks: Chunk[] = [];
  private nextChunk = 0;
  private readonly scorch: InstancedMesh;
  private nextScorch = 0;
  private readonly lights: { light: PointLight; fade: number }[] = [];
  private nextLight = 0;
  private readonly rings: Mesh<CylinderGeometry, ShaderMaterial>[] = [];
  private readonly marks: Group[] = [];
  private readonly columns: Mesh<CylinderGeometry, ShaderMaterial>[] = [];
  private readonly kits: Group[] = [];
  private readonly slashes: Slash[] = [];
  private nextSlash = 0;
  private readonly shields = new Map<Unit, Mesh<IcosahedronGeometry, ShaderMaterial>>();
  private trailTime = 0;

  constructor(scene: Scene, chunkMaterial: MeshStandardMaterial) {
    const glow = () => new MeshBasicMaterial({ color: 0xffffff, blending: AdditiveBlending, transparent: true, depthWrite: false });
    const instanced = (mesh: InstancedMesh): InstancedMesh => {
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.count = 0;
      this.group.add(mesh);
      return mesh;
    };
    this.rounds = instanced(new InstancedMesh(new CylinderGeometry(0.5, 0.2, 1, 6).rotateX(Math.PI / 2), glow(), MAX_ROUNDS));
    this.beamMesh = instanced(new InstancedMesh(new CylinderGeometry(0.5, 0.5, 1, 8, 1, true).rotateX(Math.PI / 2), glow(), MAX_BEAMS));
    for (const m of [this.rounds, this.beamMesh]) m.setColorAt(0, tint.set(1, 1, 1));
    this.rubble = instanced(new InstancedMesh(new BoxGeometry(1, 1, 1), chunkMaterial, MAX_RUBBLE));
    this.rubble.castShadow = true;
    this.scorch = instanced(new InstancedMesh(new CircleGeometry(1, 20).rotateX(-Math.PI / 2), new ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
      vertexShader: 'varying vec2 vUv; void main(){ vUv=uv*2.-1.; gl_Position=projectionMatrix*viewMatrix*modelMatrix*instanceMatrix*vec4(position,1.); }',
      fragmentShader: 'varying vec2 vUv; void main(){ float r=length(vUv); gl_FragColor=vec4(.02,.018,.016, .8*(1.-smoothstep(.2,1.,r))); }',
    }), MAX_SCORCH));
    for (let i = 0; i < LIGHTS; i++) {
      const light = new PointLight(0xffffff, 0, 70, 1.6);
      this.lights.push({ light, fade: 10 });
      this.group.add(light);
    }
    for (let i = 0; i < 4; i++) {
      const ring = new Mesh(new CylinderGeometry(1, 1, 1, 96, 1, true).translate(0, 0.5, 0), new ShaderMaterial({
        ...GLOW_BAND, uniforms: { fade: { value: 1 } },
        fragmentShader: 'varying vec2 vUv; uniform float fade; void main(){ float a=pow(clamp(1.-vUv.y,0.,1.),2.2); float s=.7+.3*sin(vUv.x*500.); gl_FragColor=vec4(vec3(6.,1.5,.4)*a*s*fade,a); }',
      }));
      this.rings.push(ring);
      const mark = new Group();
      const markMaterial = new MeshBasicMaterial({
        color: new Color(...CYAN), transparent: true, opacity: 0.8, blending: AdditiveBlending, depthWrite: false, side: DoubleSide,
      });
      mark.add(new Mesh(new RingGeometry(ION.radius - 0.4, ION.radius, 64).rotateX(-Math.PI / 2), markMaterial));
      for (let j = 0; j < 4; j++) {
        mark.add(new Mesh(new RingGeometry(ION.radius - 3.4, ION.radius - 1.2, 12, 1, (j * Math.PI) / 2, 0.7).rotateX(-Math.PI / 2), markMaterial));
      }
      this.marks.push(mark);
      const column = new Mesh(new CylinderGeometry(1, 1, 260, 32, 1, true).translate(0, 130, 0), new ShaderMaterial({
        ...GLOW_BAND, uniforms: { power: { value: 1 }, time: { value: 0 } },
        fragmentShader: 'varying vec2 vUv; uniform float power, time; void main(){ float f=.75+.25*sin(vUv.y*240.-time*70.); gl_FragColor=vec4(vec3(.7,2.6,4.2)*f*power,1.); }',
      }));
      this.columns.push(column);
      const kit = new Group();
      const kitGlow = new MeshBasicMaterial({ color: new Color(0.4, 3.4, 1.4) });
      kit.add(new Mesh(new BoxGeometry(2.6, 2.6, 2.6), new MeshStandardMaterial({ color: 0xd9d2c0, roughness: 0.6, metalness: 0.3 })));
      kit.add(new Mesh(new BoxGeometry(2.7, 0.55, 1.7), kitGlow), new Mesh(new BoxGeometry(2.7, 1.7, 0.55), kitGlow));
      this.kits.push(kit);
      const slash = new Mesh(new RingGeometry(6, 13, 40, 1, -1.35, 2.7).rotateX(-Math.PI / 2).rotateY(-Math.PI / 2), new ShaderMaterial({
        ...GLOW_BAND, uniforms: { age: { value: 1 }, color: { value: new Color() } },
        vertexShader: 'varying vec2 vPos; void main(){ vPos=position.xz; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
        fragmentShader: `varying vec2 vPos; uniform float age; uniform vec3 color;
          void main(){ float r=clamp((length(vPos)-6.)/7.,0.,1.); float a=atan(vPos.x,vPos.y); float head=mix(1.4,-1.6,min(1.,age*2.4));
            float tail=(1.-smoothstep(head,head+1.9,a))*step(head,a); float s=tail*pow(r,1.6)*(1.-age);
            gl_FragColor=vec4(mix(color,vec3(1.),pow(r,6.))*s*5.,s); }`,
      }));
      this.slashes.push({ mesh: slash, age: 9 });
      this.group.add(ring, mark, column, kit, slash);
      for (const o of [ring, mark, column, kit, slash]) o.visible = false;
    }
    this.group.add(this.particles.mesh);
    scene.add(this.group);
  }

  clear(): void {
    this.beams.length = 0;
    this.chunks.length = 0;
    this.nextChunk = this.nextScorch = 0;
    this.rubble.count = this.scorch.count = 0;
    this.particles.clear();
    for (const s of this.slashes) s.age = 9;
    for (const shield of this.shields.values()) this.drop(shield);
    this.shields.clear();
  }

  private drop(shield: Mesh<IcosahedronGeometry, ShaderMaterial>): void {
    shield.removeFromParent();
    shield.geometry.dispose();
    shield.material.dispose();
  }

  flash(at: Vector3, color: Rgb, power: number, fade = 9): void {
    const l = this.lights[this.nextLight]!;
    this.nextLight = (this.nextLight + 1) % LIGHTS;
    l.light.position.copy(at);
    l.light.color.setRGB(color[0], color[1], color[2]).multiplyScalar(1 / Math.max(...color));
    l.light.intensity = power;
    l.fade = fade;
  }

  beam(from: Vector3, to: Vector3, color: Rgb, width: number, life: number): void {
    if (this.beams.length < MAX_BEAMS) this.beams.push({ from: from.clone(), to: to.clone(), color, width, age: 0, life });
  }

  explode(at: Vector3, radius: number): void {
    const k = Math.min(2.6, radius / 6);
    this.particles.burst(at, Math.round(10 + 10 * k), 16 * k + 6, { ...FIRE, from: 1.1 * k, to: 3.4 * k });
    this.particles.burst(at, Math.round(6 + 8 * k), 9 * k, { ...SMOKE, from: 1.3 * k, to: 5 * k }, 4);
    this.particles.burst(at, Math.round(14 + 16 * k), 44 * Math.sqrt(k), { ...SPARK, life: 0.7, from: 0.1, to: 0.03 }, 10);
    this.particles.emit(at.x, at.y, at.z, 0, 0, 0, { color: [9, 5, 2.4], life: 0.13, from: 2.4 * k, to: 6 * k });
    if (k > 0.5) this.flash(at, ORANGE, 900 * k, 7);
    if (at.y < radius * 0.6 && k > 0.5) {
      spot.position.set(at.x, 0.03 + this.nextScorch * 0.0006, at.z);
      spot.rotation.set(0, 0, 0);
      spot.scale.setScalar(radius * 0.8);
      spot.updateMatrix();
      this.scorch.setMatrixAt(this.nextScorch, spot.matrix);
      this.scorch.instanceMatrix.needsUpdate = true;
      this.nextScorch = (this.nextScorch + 1) % MAX_SCORCH;
      this.scorch.count = Math.max(this.scorch.count, this.nextScorch);
    }
  }

  /** Breaks a panel at each position into flying rubble. */
  crumble(from: Vector3[], centre: Vector3): void {
    for (const at of from) {
      const n = from.length > 12 ? 3 : 4;
      for (let i = 0; i < n; i++) {
        const out = point.copy(at).sub(centre).setY(0).normalize();
        this.chunks[this.nextChunk] = {
          pos: at.clone().add(new Vector3(jitter(1.2), jitter(1.8), jitter(1.2))),
          vel: new Vector3(out.x * 13 + jitter(8), 5 + Math.random() * 12, out.z * 13 + jitter(8)),
          turn: new Vector3(Math.random() * 6, Math.random() * 6, 0),
          spin: new Vector3(jitter(9), jitter(9), jitter(9)),
          size: new Vector3(0.5 + Math.random() * 1.3, 0.4 + Math.random(), 0.3 + Math.random() * 0.8),
        };
        this.nextChunk = (this.nextChunk + 1) % MAX_RUBBLE;
      }
      this.particles.burst(at, 3, 6, { ...DUST, from: 1, to: 5, life: 1.4 }, 2);
    }
  }

  handle(e: WorldEvent): void {
    const { particles } = this;
    switch (e.type) {
      case 'shot':
        this.muzzle(e);
        break;
      case 'missile':
        particles.burst(e.at, 4, 7, { ...TRAIL, to: 1.6 }, 2);
        particles.emit(e.at.x, e.at.y, e.at.z, 0, 4, 0, { color: ORANGE, life: 0.12, from: 0.9, to: 1.6 });
        break;
      case 'hit':
        particles.burst(e.at, e.damage > 300 ? 22 : 3, e.damage > 300 ? 34 : 20, e.shielded ? ARC : e.direct ? { ...SPARK, color: [9, 1.6, 0.5], from: 0.12 } : SPARK, 5);
        break;
      case 'impact':
        particles.burst(e.at, 3, 14, SPARK, 6);
        if (Math.random() < 0.35) particles.burst(e.at, 1, 3, DUST, 2);
        break;
      case 'blast':
        this.explode(e.at, e.radius);
        break;
      case 'break':
        e.unit.centre(point);
        particles.burst(point, 46, 46, { ...ARC, life: 0.55, from: 0.12 }, 4);
        particles.emit(point.x, point.y, point.z, 0, 0, 0, { color: [4, 5.5, 9], life: 0.22, from: 3, to: 15 });
        this.flash(point, [1.6, 3, 7], 1800, 5);
        break;
      case 'dash': {
        const c = this.glowOf(e.unit);
        e.unit.centre(point);
        for (let i = 0; i < 26; i++) {
          const s = 20 + Math.random() * 45;
          particles.emit(point.x - e.dir.x * 2 + jitter(1.2), point.y + jitter(1), point.z - e.dir.z * 2 + jitter(1.2),
            -e.dir.x * s + jitter(8), jitter(8), -e.dir.z * s + jitter(8), { color: c, life: 0.3, from: 0.5, to: 0.05, drag: 3, stretch: 0.03 });
        }
        this.flash(point, c, 700, 9);
        if (e.unit.pos.y < 3) this.ground(e.unit, 9, 15);
        break;
      }
      case 'jump':
        this.ground(e.unit, 10, 15);
        break;
      case 'land':
        this.ground(e.unit, 14, 18);
        break;
      case 'step':
        this.ground(e.unit, 2, 5);
        break;
      case 'slash': {
        const s = this.slashes[this.nextSlash]!;
        this.nextSlash = (this.nextSlash + 1) % this.slashes.length;
        s.age = 0;
        s.mesh.position.copy(e.unit.pos).y += e.unit.body.muzzle.y;
        s.mesh.rotation.set(0.12, e.unit.yaw, -0.22, 'YXZ');
        s.mesh.material.uniforms.color!.value.setRGB(...this.glowOf(e.unit)).multiplyScalar(0.3);
        this.flash(s.mesh.position, this.glowOf(e.unit), 900, 8);
        break;
      }
      case 'ion':
        point.copy(e.at).setY(2);
        particles.burst(point, 50, 52, { ...ARC, life: 0.7, from: 0.16 }, 14);
        particles.burst(point, 18, 26, { ...DUST, to: 7, life: 1.6 }, 6);
        this.flash(point.setY(10), CYAN, 4200, 2.4);
        break;
      case 'repair':
      case 'pickup': {
        const at = e.type === 'repair' ? e.unit.pos : e.at;
        for (let i = 0; i < 30; i++) {
          const a = Math.random() * 6.28;
          particles.emit(at.x + Math.cos(a) * 3.6, at.y + Math.random() * 3, at.z + Math.sin(a) * 3.6, 0, 8 + Math.random() * 9, 0, HEAL);
        }
        break;
      }
      case 'ring':
        point.copy(e.at).setY(1);
        particles.burst(point, 40, 46, { ...DUST, from: 2, to: 8, life: 1.5 }, 3);
        this.flash(point.setY(4), ORANGE, 2600, 4);
        break;
      case 'overdrive':
        e.unit.centre(point);
        particles.burst(point, 70, 48, { ...SMOKE, color: [0.5, 0.08, 0.05], from: 2, to: 10, life: 1.8 }, 8);
        particles.burst(point, 60, 80, { ...SPARK, color: CRIMSON, life: 0.9, from: 0.2 }, 10);
        this.flash(point, CRIMSON, 5000, 1.5);
        break;
      case 'collapse':
        e.unit.centre(point);
        this.explode(point, e.unit.kind === 'boss' ? 38 : e.unit.kind === 'drone' ? 6 : 13);
        if (e.unit.kind === 'boss') {
          particles.burst(point, 90, 80, { ...FIRE, from: 3, to: 9, life: 0.9 });
          particles.burst(point, 130, 130, { ...SPARK, life: 1.6, from: 0.25, to: 0.05 }, 30);
          this.flash(point, ORANGE, 16000, 1.1);
        }
        break;
    }
  }

  private glowOf(u: Unit): Rgb {
    if (!u.loadout) return CRIMSON;
    tint.set(PAINTS[u.loadout.paint].glow);
    return [tint.r * 5, tint.g * 5, tint.b * 5];
  }

  private ground(u: Unit, count: number, speed: number): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * 6.28;
      const s = speed * (0.5 + Math.random() * 0.5);
      this.particles.emit(u.pos.x + Math.cos(a), u.pos.y + 0.4, u.pos.z + Math.sin(a), Math.cos(a) * s, 1 + Math.random() * 2, Math.sin(a) * s, DUST);
    }
  }

  private muzzle(e: Extract<WorldEvent, { type: 'shot' }>): void {
    const { from, to, unit } = e;
    const { particles } = this;
    const fx = Math.sin(unit.yaw);
    const fz = Math.cos(unit.yaw);
    const puff = (color: Rgb, size: number, life = 0.06) => particles.emit(
      from.x + fx * 0.4, from.y, from.z + fz * 0.4, unit.vel.x, 0, unit.vel.z, { color, life, from: size, to: size * 1.5 },
    );
    switch (e.weapon) {
      case 'gatling':
        puff([7, 4, 1.4], 0.75, 0.04);
        particles.emit(from.x - fx * 3, from.y + 0.3, from.z - fz * 3, fz * 7 + unit.vel.x, 5, -fx * 7 + unit.vel.z,
          { color: [1.3, 0.85, 0.3], life: 0.7, from: 0.1, to: 0.08, gravity: 30, stretch: 0.02 });
        break;
      case 'rifle':
        puff([1.2, 4.5, 6], 0.9);
        break;
      case 'bazooka':
      case 'cannon':
        puff(ORANGE, 2.4, 0.1);
        for (let i = 0; i < 8; i++) {
          particles.emit(from.x - fx * 6, from.y, from.z - fz * 6, -fx * 18 + jitter(5), jitter(4), -fz * 18 + jitter(5), { ...SMOKE, life: 0.9, from: 0.6, to: 2.6 });
        }
        this.flash(from, ORANGE, 500, 12);
        break;
      case 'laser': {
        const sx = fz * 0.34;
        const sz = -fx * 0.34;
        for (const s of [1, -1]) {
          ahead.set(from.x + sx * s, from.y, from.z + sz * s);
          this.beam(ahead, point.set(to.x + sx * s, to.y, to.z + sz * s), [7, 1.5, 0.5], 0.34, 0.05);
        }
        particles.burst(to, 2, 16, { ...SPARK, color: [8, 2.4, 0.8] }, 4);
        if (Math.random() < 0.3) this.flash(to, [7, 1.5, 0.5], 160, 12);
        break;
      }
      case 'funnel':
        this.beam(from, to, CRIMSON, 1.1, 0.22);
        this.beam(from, to, [10, 6, 5], 0.4, 0.16);
        puff(CRIMSON, 1.8, 0.12);
        particles.burst(to, 8, 22, { ...SPARK, color: CRIMSON, from: 0.12 }, 6);
        this.flash(to, CRIMSON, 420, 10);
        break;
      case 'railgun': {
        this.beam(from, to, CYAN, 1.5, 0.45);
        this.beam(from, to, [6, 9, 10], 0.5, 0.25);
        const length = from.distanceTo(to);
        for (let d = 0; d < length; d += 2.2) {
          const a = d * 1.1;
          point.lerpVectors(from, to, d / length);
          particles.emit(point.x + Math.cos(a) * fz * 0.8, point.y + Math.sin(a) * 0.8, point.z - Math.cos(a) * fx * 0.8,
            Math.cos(a) * fz * 3, Math.sin(a) * 3, -Math.cos(a) * fx * 3, { color: CYAN, life: 0.55, from: 0.24, to: 0.04 });
        }
        puff([4, 8, 10], 2.6, 0.14);
        this.flash(from, CYAN, 1500, 8);
        break;
      }
    }
  }

  update(world: World, boss: BossBrain | null, time: number, dt: number): void {
    this.particles.update(time);
    this.trailTime += dt;
    const trail = this.trailTime > 0.016;
    if (trail) this.trailTime = 0;
    this.drawRounds(world, trail);
    if (trail) for (const u of world.units) this.exhaust(u);
    if (boss) {
      this.drawSweep(boss);
      this.guide(boss);
    }
    this.drawBeams(dt);
    this.moveRubble(dt);
    for (const l of this.lights) l.light.intensity *= Math.exp(-l.fade * dt);

    this.rings.forEach((mesh, i) => {
      const ring = world.rings[i];
      mesh.visible = !!ring;
      if (!ring) return;
      mesh.position.copy(ring.pos);
      mesh.scale.set(ring.radius, 5, ring.radius);
      mesh.material.uniforms.fade!.value = Math.max(0.2, 1 - ring.radius / 140);
      if (trail) {
        for (let j = 0; j < 5; j++) {
          const a = Math.random() * 6.28;
          this.particles.emit(Math.cos(a) * ring.radius + ring.pos.x, 0.5, Math.sin(a) * ring.radius + ring.pos.z, Math.cos(a) * 16, 5, Math.sin(a) * 16, DUST);
        }
      }
    });
    this.marks.forEach((mark, i) => {
      const s = world.strikes[i];
      const column = this.columns[i]!;
      mark.visible = !!s && s.age < ION.fire;
      column.visible = !!s;
      if (!s) return;
      mark.position.copy(s.pos).y = 0.12;
      mark.rotation.y = s.age * 4;
      const firing = s.age >= ION.fire;
      const end = Math.max(0, (ION.end - s.age) / (ION.end - ION.fire));
      column.position.copy(s.pos);
      const width = firing ? ION.radius * (0.55 + 0.45 * end) : 0.16;
      column.scale.set(width, 1, width);
      column.material.uniforms.power!.value = firing ? Math.sqrt(end) * 1.3 : 0.9;
      column.material.uniforms.time!.value = time;
    });
    this.kits.forEach((kit, i) => {
      const at = world.pickups[i];
      kit.visible = !!at;
      if (at) kit.position.set(at.x, 3 + Math.sin(time * 2.4) * 0.5, at.z);
      kit.rotation.y = time * 1.4;
    });
    for (const s of this.slashes) {
      s.age += dt / 0.34;
      s.mesh.visible = s.age < 1;
      s.mesh.material.uniforms.age!.value = s.age;
    }
    this.drawShields(world, time);
  }

  private drawRounds(world: World, trail: boolean): void {
    const n = Math.min(MAX_ROUNDS, world.projectiles.length);
    for (let i = 0; i < n; i++) {
      const p = world.projectiles[i]!;
      const look = ROUND[p.kind];
      spot.position.copy(p.pos);
      spot.lookAt(ahead.copy(p.pos).add(p.vel));
      spot.scale.set(look.width * 2, look.width * 2, look.length);
      spot.updateMatrix();
      this.rounds.setMatrixAt(i, spot.matrix);
      this.rounds.setColorAt(i, tint.setRGB(...look.color));
      if (trail && p.guidance) {
        const s = p.vel.length();
        point.copy(p.vel).multiplyScalar(1 / s);
        for (const back of [0.6, 1.5]) {
          this.particles.emit(p.pos.x - point.x * back, p.pos.y - point.y * back, p.pos.z - point.z * back,
            -point.x * 3 + jitter(1), -point.y * 3 + jitter(1), -point.z * 3 + jitter(1), TRAIL);
        }
        this.particles.emit(p.pos.x - point.x, p.pos.y - point.y, p.pos.z - point.z, p.vel.x * 0.5, p.vel.y * 0.5, p.vel.z * 0.5,
          { color: ORANGE, life: 0.07, from: 0.55, to: 0.25 });
      } else if (trail && p.kind === 'shell') {
        this.particles.emit(p.pos.x, p.pos.y, p.pos.z, jitter(1), jitter(1), jitter(1), { ...TRAIL, from: 0.5, to: 1.6 });
      }
    }
    this.rounds.count = n;
    this.rounds.instanceMatrix.needsUpdate = true;
    this.rounds.instanceColor!.needsUpdate = true;
  }

  private exhaust(u: Unit): void {
    u.centre(point);
    if (u.stunned && u.alive) {
      const r = u.body.radius * 1.2;
      const h = u.body.height * 0.45;
      const a = new Vector3(point.x + jitter(r), point.y + jitter(h), point.z + jitter(r));
      for (let i = 0; i < 3; i++) {
        const b = a.clone().add(new Vector3(jitter(r * 0.7), jitter(h * 0.6), jitter(r * 0.7)));
        this.beam(a, b, [2.2, 4, 9], 0.16, 0.07);
        a.copy(b);
      }
      if (Math.random() < 0.5) this.particles.burst(a, 2, 16, ARC, 3);
      return;
    }
    if (!u.alive) {
      if (u.kind === 'drone') return;
      if (u.wreck < 9 && Math.random() < 0.5) this.particles.burst(point, 1, 3, { ...SMOKE, life: 2.4, to: u.body.radius * 2 }, 7);
      return;
    }
    if (u.kind === 'drone' || (u.kind === 'boss' && u.grounded)) return;
    const fx = Math.sin(u.yaw);
    const fz = Math.cos(u.yaw);
    const c = this.glowOf(u);
    if (u.sinceDash < 0.3 || u.lunge > 0) {
      for (let i = 0; i < 3; i++) {
        this.particles.emit(point.x - fx * 2 + jitter(1), point.y + jitter(0.8), point.z - fz * 2 + jitter(1),
          u.vel.x * 0.2 + jitter(3), jitter(3), u.vel.z * 0.2 + jitter(3), { color: c, life: 0.28, from: 0.95, to: 0.1 });
      }
    } else if (u.jetting) {
      for (const s of [0.8, -0.8]) {
        this.particles.emit(point.x - fx * 2.2 + fz * s, point.y - 2, point.z - fz * 2.2 - fx * s, u.vel.x * 0.6 - fx * 6, -26, u.vel.z * 0.6 - fz * 6,
          { color: c, life: 0.16, from: 0.5, to: 0.12 });
      }
      if (Math.random() < 0.5) this.particles.emit(point.x - fx * 2, point.y - 3, point.z - fz * 2, jitter(3), -14, jitter(3), TRAIL);
    }
  }

  private drawSweep(boss: BossBrain): void {
    for (const b of boss.beams) {
      this.beam(b.from, b.to, CRIMSON, 2.6, 0);
      this.beam(b.from, b.to, [10, 5, 4.5], 0.9, 0);
      this.particles.burst(b.to, 3, 26, { ...SPARK, color: CRIMSON, from: 0.14 }, 8);
      if (Math.random() < 0.5) this.particles.burst(b.to, 1, 5, { ...FIRE, color: CRIMSON }, 4);
    }
    if (boss.beams[0]) this.flash(boss.beams[0].to, CRIMSON, 900, 14);
  }

  /** Thin lines that show where an announced attack will pass. */
  private guide(boss: BossBrain): void {
    for (const line of boss.guides()) this.beam(line.from, line.to, CRIMSON, line.width, 0);
  }

  private drawBeams(dt: number): void {
    const { beams, beamMesh } = this;
    let n = 0;
    for (const b of beams) {
      const left = b.life > 0 ? 1 - b.age / b.life : 1;
      spot.position.lerpVectors(b.from, b.to, 0.5);
      spot.lookAt(b.to);
      spot.scale.set(b.width * left, b.width * left, b.from.distanceTo(b.to));
      spot.updateMatrix();
      beamMesh.setMatrixAt(n, spot.matrix);
      beamMesh.setColorAt(n, tint.setRGB(...b.color).multiplyScalar(0.4 + 0.6 * left));
      n++;
    }
    beamMesh.count = n;
    beamMesh.instanceMatrix.needsUpdate = true;
    beamMesh.instanceColor!.needsUpdate = true;
    for (let i = beams.length - 1; i >= 0; i--) {
      beams[i]!.age += dt;
      if (beams[i]!.age >= beams[i]!.life) beams.splice(i, 1);
    }
  }

  private moveRubble(dt: number): void {
    const { chunks, rubble } = this;
    let moving = false;
    chunks.forEach((c, i) => {
      const floor = c.size.y * 0.35;
      if (c.pos.y <= floor && c.vel.lengthSq() < 1) return;
      moving = true;
      c.vel.y -= 42 * dt;
      c.pos.addScaledVector(c.vel, dt);
      c.turn.addScaledVector(c.spin, dt);
      if (c.pos.y < floor) {
        c.pos.y = floor;
        c.vel.set(c.vel.x * 0.5, Math.abs(c.vel.y) > 5 ? -c.vel.y * 0.35 : 0, c.vel.z * 0.5);
        c.spin.multiplyScalar(0.4);
      }
      spot.position.copy(c.pos);
      spot.rotation.set(c.turn.x, c.turn.y, c.turn.z);
      spot.scale.copy(c.size);
      spot.updateMatrix();
      rubble.setMatrixAt(i, spot.matrix);
    });
    rubble.count = chunks.length;
    if (moving) rubble.instanceMatrix.needsUpdate = true;
  }

  private drawShields(world: World, time: number): void {
    for (const [unit, mesh] of this.shields) {
      if (unit.shield > 0 && world.units.includes(unit)) continue;
      this.drop(mesh);
      this.shields.delete(unit);
    }
    for (const u of world.units) {
      if (u.shield <= 0) continue;
      let mesh = this.shields.get(u);
      if (!mesh) {
        mesh = new Mesh(new IcosahedronGeometry(u.body.height * 0.72, 4), new ShaderMaterial({
          transparent: true, depthWrite: false, side: FrontSide, blending: AdditiveBlending,
          uniforms: { time: { value: 0 }, left: { value: 1 } },
          vertexShader: 'varying vec3 vN, vV, vP; void main(){ vec4 v=modelViewMatrix*vec4(position,1.); vN=normalMatrix*normal; vV=-v.xyz; vP=position; gl_Position=projectionMatrix*v; }',
          fragmentShader: `varying vec3 vN, vV, vP; uniform float time, left;
            void main(){ float f=pow(max(0.,1.-abs(dot(normalize(vN),normalize(vV)))),2.4);
              vec2 h=vec2(atan(vP.x,vP.z)*7., vP.y*1.5); vec2 g=abs(fract(h+vec2(floor(h.y)*.5,0.))-.5);
              float cell=smoothstep(.43,.5,max(g.x,g.y)); float wave=.6+.4*sin(vP.y*1.4-time*7.);
              gl_FragColor=vec4(vec3(.25,1.5,2.4)*(f*1.5+cell*.22*wave+.03)*left,1.); }`,
        }));
        this.shields.set(u, mesh);
        this.group.add(mesh);
      }
      u.centre(mesh.position);
      mesh.material.uniforms.time!.value = time;
      mesh.material.uniforms.left!.value = 0.35 + 0.65 * Math.min(1, u.shield / 2800);
    }
  }
}

