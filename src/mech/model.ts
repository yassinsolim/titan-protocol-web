import {
  AdditiveBlending, Color, ConeGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, ShaderMaterial,
  type Material, type Object3D,
} from 'three';
import type { Unit } from '../combat/unit.ts';
import type { Surface } from '../render/textures.ts';
import { accentColor, PAINTS, type FrameId, type Loadout, type PodId, type WeaponId } from './parts.ts';
import { Assembly, axle, loft, plate, solveLeg, tube } from './shape.ts';

type Skin = 'paint' | 'trim' | 'steel' | 'glow';
type Skins = Record<Skin, Material>;
/** One mech's own materials; the glow changes with its state. */
interface MechSkins extends Skins {
  glow: MeshBasicMaterial;
}
const part = () => new Assembly<Skin>();

interface Shape {
  hipY: number;
  hipX: number;
  upper: number;
  lower: number;
  ankle: number;
  bend: 1 | -1;
  /** Scale of the armor on the legs. */
  bulk: number;
}

const SHAPES: Record<FrameId, Shape> = {
  valkyrie: { hipY: 4.5, hipX: 1.05, upper: 2.4, lower: 2.7, ankle: 0.55, bend: 1, bulk: 0.78 },
  vanguard: { hipY: 4.9, hipX: 1.3, upper: 2.4, lower: 2.5, ankle: 0.62, bend: -1, bulk: 1 },
  colossus: { hipY: 4.9, hipX: 1.95, upper: 2.3, lower: 2.4, ankle: 0.75, bend: -1, bulk: 1.45 },
};

const FLAME = {
  vertex: `varying vec2 vUv; varying vec3 vN, vV;
    void main(){ vUv=uv; vec4 p=modelViewMatrix*vec4(position,1.); vN=normalMatrix*normal; vV=-p.xyz; gl_Position=projectionMatrix*p; }`,
  fragment: `varying vec2 vUv; varying vec3 vN, vV; uniform vec3 color; uniform float power; uniform float time;
    void main(){
      float along = clamp(1. - vUv.y, 0., 1.);
      // Thin at the silhouette and at the nozzle, so that the cone reads as gas.
      float soft = pow(min(1., abs(dot(normalize(vN), normalize(vV)))), 2.) * (1. - smoothstep(.86, 1., along));
      float flicker = .8 + .2*sin(time*90. + along*9.);
      float a = pow(along, 1.6) * flicker * power * soft;
      vec3 c = mix(color, vec3(1.), pow(along, 5.) * .8);
      gl_FragColor = vec4(c * a * 2.6, a);
    }`,
};

function paints(loadout: Loadout, surface: Surface): MechSkins {
  const p = PAINTS[loadout.paint];
  const armor = (color: number, metalness: number, roughness: number) => new MeshStandardMaterial({
    color, metalness, roughness, map: surface.map, normalMap: surface.normalMap, roughnessMap: surface.roughnessMap,
  });
  return {
    paint: armor(p.main, 0.25, 0.95),
    trim: armor(accentColor(loadout.paint, loadout.accent), 0.45, 0.9),
    steel: armor(0x6a6f74, 0.9, 0.75),
    glow: new MeshBasicMaterial({ color: new Color(p.glow).multiplyScalar(2.6) }),
  };
}

function thigh(s: Shape): Assembly<Skin> {
  const b = s.bulk;
  return part()
    .add('steel', axle(0.52 * b, 1.3 * b))
    .add('steel', plate(0.5 * b, s.upper, 0.62 * b), [0, -s.upper / 2, 0])
    .add('paint', loft([
      { y: -s.upper * 0.86, w: 0.8 * b, d: 0.9 * b }, { y: -s.upper * 0.35, w: 1.15 * b, d: 1.3 * b, z: 0.1 * b },
      { y: 0.15, w: 1.0 * b, d: 1.15 * b, z: 0.08 * b }, { y: 0.4, w: 0.6 * b, d: 0.7 * b },
    ]))
    .add('trim', plate(0.2 * b, s.upper * 0.55, 0.9 * b), [0.62 * b, -s.upper * 0.4, 0.05]);
}

function shin(s: Shape): Assembly<Skin> {
  const b = s.bulk;
  const l = s.lower;
  return part()
    .add('steel', axle(0.45 * b, 1.15 * b))
    .add('steel', plate(0.42 * b, l, 0.5 * b), [0, -l / 2, 0])
    .add('steel', tube(0.11 * b, 0.11 * b, l * 0.7, 8), [0.28 * b, -l * 0.5, -0.42 * b], [Math.PI / 2, 0, 0])
    .add('steel', tube(0.11 * b, 0.11 * b, l * 0.7, 8), [-0.28 * b, -l * 0.5, -0.42 * b], [Math.PI / 2, 0, 0])
    .add('paint', loft([
      { y: -l * 0.95, w: 1.05 * b, d: 0.95 * b, z: 0.14 * b }, { y: -l * 0.5, w: 1.25 * b, d: 1.15 * b, z: 0.18 * b },
      { y: -l * 0.08, w: 0.85 * b, d: 0.75 * b, z: 0.34 * b }, { y: l * 0.14, w: 0.5 * b, d: 0.4 * b, z: 0.46 * b },
    ]))
    .add('trim', plate(0.7 * b, l * 0.32, 0.22 * b), [0, -l * 0.42, 0.78 * b], [0.06, 0, 0])
    .add('glow', plate(0.1 * b, l * 0.3, 0.08), [0.5 * b, -l * 0.5, -0.45 * b]);
}

function foot(s: Shape): Assembly<Skin> {
  const b = s.bulk;
  const a = s.ankle;
  const f = part()
    .add('steel', axle(0.34 * b, 0.95 * b))
    .add('paint', loft([
      { y: -a * 0.72, w: 1.25 * b, d: 1.7 * b, z: 0.2 * b }, { y: -a * 0.25, w: 1.1 * b, d: 1.3 * b, z: 0.12 * b },
      { y: a * 0.35, w: 0.6 * b, d: 0.6 * b },
    ]));
  f.pair('trim', () => loft([
    { y: -a, w: 0.5 * b, d: 1.5 * b, z: 0.5 * b, c: 0.1 }, { y: -a * 0.6, w: 0.48 * b, d: 1.35 * b, z: 0.4 * b, c: 0.1 },
    { y: -a * 0.2, w: 0.4 * b, d: 0.5 * b, z: 0.1, c: 0.08 },
  ]), [0.36 * b, 0, 0.45 * b], [0, 0.16, 0]);
  return f.add('trim', plate(0.55 * b, a * 0.6, 0.8 * b), [0, -a * 0.7, -0.75 * b]);
}

function pelvis(s: Shape): Assembly<Skin> {
  const b = s.bulk;
  return part()
    .add('steel', axle(0.5 * b, s.hipX * 2 + 0.4))
    .add('trim', loft([
      { y: -0.75, w: 0.7 * b, d: 0.8 * b }, { y: -0.1, w: s.hipX * 1.5, d: 1.5 * b }, { y: 0.55, w: s.hipX * 1.35, d: 1.3 * b },
    ]))
    .add('paint', plate(0.7 * b, 1.15, 0.3, [1.3, 1]), [0, -0.35, 0.78 * b], [-0.18, 0, 0])
    .pair('paint', () => plate(0.75 * b, 1.2, 0.24, [1.15, 1]), [s.hipX * 0.95, -0.15, 0.95 * b], [-0.26, 0.12, 0])
    .add('steel', plate(0.9 * b, 0.9, 0.9 * b), [0, 0.8, 0]);
}

function chest(frame: FrameId): Assembly<Skin> {
  const t = part();
  if (frame === 'valkyrie') {
    return t
      .add('paint', loft([
        { y: 0, w: 1.0, d: 1.1 }, { y: 0.7, w: 1.7, d: 2.0, z: 0.2 }, { y: 1.7, w: 2.5, d: 2.5, z: 0.35 },
        { y: 2.35, w: 1.9, d: 1.6, z: -0.05 }, { y: 2.6, w: 1.1, d: 0.9, z: -0.2 },
      ]))
      .add('trim', loft([{ y: 0.75, w: 0.7, d: 0.9, z: 1.15 }, { y: 1.35, w: 0.95, d: 1.0, z: 1.45 }, { y: 1.75, w: 0.5, d: 0.6, z: 1.2 }]))
      .pair('paint', () => plate(0.35, 1.0, 2.1, [0.6, 0.7]), [1.25, 1.75, -0.35], [0.1, 0, 0.35])
      .pair('glow', () => plate(0.34, 0.09, 0.1), [0.62, 1.25, 1.52], [0, 0.35, 0.25])
      .pair('trim', () => loft([{ y: 0, w: 0.16, d: 1.0 }, { y: 2.4, w: 0.1, d: 0.35, z: -0.9 }]), [0.75, 1.9, -1.5], [-0.5, 0, -0.38]);
  }
  if (frame === 'vanguard') {
    return t
      .add('paint', loft([
        { y: 0, w: 1.5, d: 1.5 }, { y: 0.8, w: 2.3, d: 2.1, z: 0.1 }, { y: 1.9, w: 3.2, d: 2.5, z: 0.22 },
        { y: 2.7, w: 2.7, d: 1.9, z: 0 }, { y: 3.0, w: 1.7, d: 1.2, z: -0.1 },
      ]))
      .pair('trim', () => plate(1.1, 0.85, 0.5, [0.85, 1]), [0.78, 1.8, 1.32], [-0.2, 0.22, 0])
      .add('steel', plate(0.55, 1.3, 0.5), [0, 1.35, 1.3], [-0.15, 0, 0])
      .add('glow', plate(0.22, 0.42, 0.1), [0, 1.62, 1.58])
      .pair('steel', () => tube(0.2, 0.24, 0.35, 10), [0.78, 1.0, 1.15])
      .pair('paint', () => plate(0.55, 0.42, 1.9), [1.1, 2.9, -0.15], [0.05, 0, -0.16]);
  }
  return t
    .add('paint', loft([
      { y: 0, w: 2.4, d: 2.2 }, { y: 0.7, w: 3.6, d: 3.0, z: 0.1 }, { y: 2.1, w: 4.4, d: 3.4, z: 0.25 },
      { y: 3.0, w: 3.8, d: 2.7, z: 0 }, { y: 3.35, w: 2.5, d: 1.7, z: -0.2 },
    ]))
    .add('trim', plate(2.3, 1.05, 0.6, [0.8, 1]), [0, 1.2, 1.75], [-0.16, 0, 0])
    .pair('trim', () => plate(1.05, 1.15, 0.5), [1.4, 2.25, 1.75], [-0.3, 0.26, 0])
    .pair('steel', () => tube(0.26, 0.3, 0.5, 10), [1.45, 1.05, 1.6])
    .pair('glow', () => plate(0.62, 0.11, 0.1), [1.4, 2.3, 2.06], [-0.3, 0.26, 0])
    .pair('paint', () => plate(0.8, 0.9, 2.5), [1.75, 3.25, -0.15]);
}

function head(frame: FrameId): Assembly<Skin> {
  if (frame === 'valkyrie') {
    return part()
      .add('steel', plate(0.45, 0.5, 0.45), [0, 0, 0])
      .add('paint', loft([{ y: 0.1, w: 0.6, d: 1.1, z: 0.2 }, { y: 0.55, w: 0.85, d: 1.5, z: 0.15 }, { y: 0.95, w: 0.4, d: 0.9, z: -0.2 }]))
      .add('glow', plate(0.62, 0.13, 0.2), [0, 0.5, 0.86])
      .pair('trim', () => plate(0.07, 1.15, 0.26, [0.6, 0.5]), [0.46, 0.95, -0.35], [-0.6, 0, -0.18]);
  }
  if (frame === 'vanguard') {
    return part()
      .add('steel', plate(0.6, 0.5, 0.6), [0, 0, 0])
      .add('paint', loft([{ y: 0.1, w: 0.85, d: 1.0, z: 0.1 }, { y: 0.6, w: 1.05, d: 1.25, z: 0.08 }, { y: 1.05, w: 0.7, d: 0.85, z: -0.1 }]))
      .add('trim', plate(0.72, 0.3, 0.3), [0, 0.25, 0.6])
      .add('glow', plate(0.82, 0.16, 0.16), [0, 0.6, 0.68])
      .add('trim', plate(0.14, 0.34, 0.9), [0, 1.12, -0.1])
      .add('steel', tube(0.035, 0.035, 1.5, 6), [0.58, 1.3, -0.3], [Math.PI / 2 - 0.25, 0, 0]);
  }
  return part()
    .add('paint', loft([{ y: -0.1, w: 1.5, d: 1.3, z: 0.1 }, { y: 0.4, w: 1.6, d: 1.45, z: 0.12 }, { y: 0.75, w: 1.0, d: 0.9, z: -0.05 }]))
    .add('steel', plate(1.1, 0.34, 0.2), [0, 0.22, 0.82])
    .add('glow', tube(0.15, 0.15, 0.14, 12), [0.26, 0.24, 0.93])
    .add('glow', tube(0.09, 0.09, 0.14, 10), [-0.14, 0.24, 0.93])
    .add('glow', tube(0.09, 0.09, 0.14, 10), [-0.38, 0.24, 0.93]);
}

function shoulder(frame: FrameId): Assembly<Skin> {
  const b = frame === 'valkyrie' ? 0.78 : frame === 'vanguard' ? 1 : 1.4;
  return part()
    .add('steel', axle(0.45 * b, 1.0 * b))
    .add('paint', loft([
      { y: -0.75 * b, w: 1.0 * b, d: 1.35 * b, x: 0.35 * b }, { y: 0.05, w: 1.35 * b, d: 1.8 * b, x: 0.22 * b },
      { y: 0.7 * b, w: 1.1 * b, d: 1.5 * b, x: 0.05 }, { y: 0.9 * b, w: 0.6 * b, d: 0.9 * b },
    ]))
    .add('trim', plate(0.16, 0.8 * b, 1.1 * b), [0.94 * b, -0.15 * b, 0], [0, 0, 0.12]);
}

/** Upper arm hanging from the shoulder, ending at the elbow. */
function upperArm(b: number, length: number): Assembly<Skin> {
  return part()
    .add('steel', plate(0.45 * b, length, 0.5 * b), [0, -length / 2, 0])
    .add('paint', plate(0.72 * b, length * 0.6, 0.78 * b, [0.9, 0.9]), [0.04, -length * 0.5, 0])
    .add('steel', axle(0.36 * b, 0.85 * b), [0, -length, 0]);
}

/** Weapon from the elbow at the origin to the muzzle at z = length. `spin` turns around the barrel. */
function weapon(id: WeaponId, length: number): { body: Assembly<Skin>; spin?: Assembly<Skin>; spinAt?: number } {
  const body = part().add('paint', plate(0.85, 0.8, 1.7), [0, 0, 0.5]);
  const L = length;
  switch (id) {
    case 'gatling': {
      const spin = part().add('steel', tube(0.16, 0.16, L - 1.6, 8));
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        spin.add('steel', tube(0.1, 0.1, L - 1.5, 7), [Math.cos(a) * 0.31, Math.sin(a) * 0.31, 0]);
      }
      spin.add('trim', tube(0.48, 0.48, 0.2), [0, 0, (L - 1.6) * 0.32]).add('trim', tube(0.48, 0.48, 0.2), [0, 0, -(L - 1.6) * 0.2]);
      body.add('trim', tube(0.55, 0.6, 1.0), [0, 0, 1.3])
        .add('trim', tube(0.72, 0.72, 0.8, 14), [0, -0.75, 0.55], [0, Math.PI / 2, 0])
        .add('steel', plate(0.3, 0.6, 0.5), [0, 0.6, 1.0]);
      return { body, spin, spinAt: 1.5 + (L - 1.6) / 2 };
    }
    case 'railgun':
      body.add('trim', plate(0.85, 1.15, 2.1, [0.8, 0.9]), [0, 0.05, 0.9])
        .add('steel', plate(0.5, 0.24, L - 0.6), [0, 0.34, L / 2 + 0.55])
        .add('steel', plate(0.5, 0.24, L - 0.6), [0, -0.3, L / 2 + 0.55])
        .add('paint', plate(0.62, 0.3, L * 0.55), [0, 0.6, L * 0.5]);
      for (let i = 0; i < 4; i++) body.add('glow', plate(0.3, 0.34, 0.14), [0, 0.02, 1.9 + i * ((L - 1.6) / 4)]);
      return { body };
    case 'blade':
      body.add('trim', plate(0.6, 0.55, 2.0, [0.7, 0.9]), [0.1, 0.1, 1.5])
        .add('steel', tube(0.24, 0.3, 0.6, 10), [0.1, 0.1, 2.65])
        .add('glow', tube(0.16, 0.16, 0.14, 10), [0.1, 0.1, 2.98])
        .pair('steel', () => plate(0.12, 0.5, 0.9, [1, 0.6]), [0.38, 0.1, 2.3]);
      return { body };
    case 'rifle':
      body.add('trim', plate(0.6, 0.85, 2.3, [0.85, 0.94]), [0, 0.05, 1.5])
        .add('steel', tube(0.13, 0.17, L - 2.4, 10), [0, 0.15, L / 2 + 1.1])
        .add('steel', tube(0.22, 0.22, 0.5, 10), [0, 0.15, L - 0.25])
        .add('paint', plate(0.34, 0.95, 0.55), [0, -0.7, 1.35], [0.16, 0, 0])
        .add('glow', plate(0.64, 0.08, 0.9), [0, 0.3, 1.8]);
      return { body };
    case 'bazooka':
      body.add('trim', tube(0.58, 0.58, L - 0.2, 14), [0, 0.35, L / 2 - 0.1])
        .add('steel', tube(0.74, 0.66, 0.7, 14), [0, 0.35, L - 0.3])
        .add('steel', tube(0.5, 0.78, 0.7, 14), [0, 0.35, -0.5])
        .add('paint', plate(0.9, 0.5, 1.5), [0, 0.95, 1.2])
        .add('glow', plate(0.5, 0.07, 0.07), [0, 1.0, 1.97]);
      return { body };
    case 'laser':
      body.add('trim', plate(1.25, 0.75, 1.9, [0.85, 0.9]), [0, 0.1, 1.2])
        .pair('steel', () => tube(0.24, 0.3, L - 2.0, 12), [0.34, 0.1, L / 2 + 1.0 - 0.1])
        .pair('glow', () => tube(0.17, 0.17, 0.12, 12), [0.34, 0.1, L - 0.05])
        .pair('paint', () => plate(0.12, 0.7, 1.2, [1, 0.7]), [0.68, 0.1, 2.0]);
      return { body };
  }
}

function pod(id: PodId): Assembly<Skin> {
  if (id === 'missiles') {
    const p = part().add('paint', plate(1.3, 1.25, 1.9), [0, 0.5, 0], [-0.5, 0, 0]).add('steel', plate(0.5, 0.8, 0.6), [0, -0.2, 0]);
    for (let i = 0; i < 8; i++) {
      const x = ((i % 4) - 1.5) * 0.27;
      const y = i < 4 ? 0.16 : -0.16;
      // The cells sit on the tilted front face.
      p.add('trim', tube(0.115, 0.115, 0.16, 8), [x, 0.5 + y * 1.5 * Math.cos(0.5) + 0.96 * Math.sin(0.5), 0.96 * Math.cos(0.5) - y * 1.5 * Math.sin(0.5)], [-0.5, 0, 0]);
    }
    return p.add('glow', plate(0.9, 0.07, 0.07), [0, 1.32, 0.15], [-0.5, 0, 0]);
  }
  if (id === 'ion') {
    return part()
      .add('steel', plate(0.5, 1.0, 0.6))
      .add('paint', plate(0.8, 0.8, 1.2), [0, 0.7, -0.1])
      .add('trim', loft([{ y: 0, w: 0.3, d: 0.3 }, { y: 0.35, w: 1.5, d: 1.5 }, { y: 0.45, w: 1.65, d: 1.65 }]), [0, 1.2, -0.1], [-0.35, 0, 0])
      .add('glow', plate(0.24, 0.6, 0.24), [0, 1.85, -0.3], [-0.35, 0, 0])
      .add('steel', tube(0.04, 0.04, 1.8, 6), [0.5, 1.9, -0.6], [Math.PI / 2 - 0.1, 0, 0]);
  }
  return part()
    .add('steel', plate(0.5, 0.9, 0.6))
    .add('paint', loft([{ y: 0.3, w: 1.3, d: 0.7, c: 0.3 }, { y: 1.0, w: 1.6, d: 0.9, c: 0.4 }, { y: 1.7, w: 1.1, d: 0.6, c: 0.3 }]))
    .pair('trim', () => plate(0.14, 1.5, 0.8, [1, 0.6]), [0.9, 1.1, -0.05], [0, 0, -0.22])
    .add('glow', tube(0.36, 0.36, 0.1, 6), [0, 1.02, 0.46]);
}

interface Leg {
  hip: Object3D;
  knee: Object3D;
  foot: Object3D;
}

interface Arm {
  pivot: Object3D;
  gun: Object3D;
  spin: Object3D | null;
  recoil: number;
  length: number;
}

const RECOIL: Record<WeaponId, number> = { gatling: 0.16, railgun: 1.5, blade: 0, rifle: 0.35, bazooka: 1.25, laser: 0.03 };

/** The articulated mech. It reads a unit's state and never changes it. */
export class MechModel {
  readonly root = new Group();
  private readonly skins: MechSkins;
  private readonly hips = new Group();
  private readonly torso = new Group();
  private readonly headNode: Object3D;
  private readonly legs: Leg[] = [];
  private readonly arms: [Arm, Arm];
  private readonly flames: Mesh[] = [];
  private readonly flameMaterial: ShaderMaterial;
  private readonly blade: Mesh | null = null;
  private readonly shape: Shape;
  private air = 0;
  private slide = 0;
  private thrust = 0;
  private leanX = 0;
  private leanZ = 0;
  private squat = 0;
  private spinRate = 0;
  private slump = 0;

  constructor(loadout: Loadout, muzzle: { x: number; y: number; z: number }, surface: Surface) {
    const { frame } = loadout;
    const shape = SHAPES[frame];
    this.shape = shape;
    const skins = (this.skins = paints(loadout, surface));
    this.root.add(this.hips, this.torso);
    this.hips.add(pelvis(shape).build(skins));
    for (const side of [1, -1]) {
      const hip = thigh(shape).build(skins);
      const knee = shin(shape).build(skins);
      const ankle = foot(shape).build(skins);
      hip.position.x = side * shape.hipX;
      hip.scale.x = side;
      knee.position.y = -shape.upper;
      ankle.position.y = -shape.lower;
      hip.add(knee);
      knee.add(ankle);
      this.hips.add(hip);
      this.legs.push({ hip, knee, foot: ankle });
    }

    const waist = shape.hipY + 1;
    const top = frame === 'valkyrie' ? 2.45 : frame === 'vanguard' ? 2.95 : 3.3;
    this.torso.add(chest(frame).build(skins));
    this.headNode = head(frame).build(skins);
    this.headNode.position.set(0, top, frame === 'colossus' ? 0.55 : 0.25);
    this.torso.add(this.headNode);

    const shoulderY = frame === 'valkyrie' ? 1.9 : frame === 'vanguard' ? 2.2 : 2.3;
    const elbowY = muzzle.y - waist;
    const bulk = frame === 'valkyrie' ? 0.8 : frame === 'vanguard' ? 1 : 1.35;
    const arms = ([[1, loadout.left], [-1, loadout.right]] as const).map(([side, id]): Arm => {
      const pad = shoulder(frame).build(skins);
      pad.position.set(side * (muzzle.x - 0.55 * bulk), shoulderY, 0);
      pad.scale.x = side;
      const upper = upperArm(bulk, shoulderY - elbowY).build(skins);
      upper.position.set(side * muzzle.x, shoulderY, 0);
      const pivot = new Group();
      pivot.position.set(side * muzzle.x, elbowY, 0);
      const gun = new Group();
      const built = weapon(id, muzzle.z);
      gun.add(built.body.build(skins));
      let spin: Object3D | null = null;
      if (built.spin) {
        spin = built.spin.build(skins);
        spin.position.z = built.spinAt!;
        gun.add(spin);
      }
      pivot.add(gun);
      this.torso.add(pad, upper, pivot);
      return { pivot, gun, spin, recoil: 0, length: RECOIL[id] };
    });
    this.arms = [arms[0]!, arms[1]!];

    for (const [side, id] of [[1, loadout.podLeft], [-1, loadout.podRight]] as const) {
      const p = pod(id).build(skins);
      p.position.set(side * (frame === 'valkyrie' ? 1.15 : frame === 'vanguard' ? 1.6 : 2.25), top + 0.25, -0.85);
      p.scale.setScalar(frame === 'valkyrie' ? 0.85 : frame === 'vanguard' ? 1 : 1.2);
      this.torso.add(p);
    }

    this.flameMaterial = new ShaderMaterial({
      vertexShader: FLAME.vertex, fragmentShader: FLAME.fragment, transparent: true, depthWrite: false,
      blending: AdditiveBlending, side: DoubleSide,
      uniforms: { color: { value: new Color(PAINTS[loadout.paint].glow) }, power: { value: 0 }, time: { value: 0 } },
    });
    this.addThrusters(frame);

    if (loadout.left === 'blade') {
      const glow = new MeshBasicMaterial({
        color: new Color(PAINTS[loadout.paint].glow).multiplyScalar(4), transparent: true, opacity: 0.9,
        blending: AdditiveBlending, depthWrite: false,
      });
      this.blade = new Mesh(loft([
        { y: 0, w: 0.5, d: 0.14, c: 0.05 }, { y: 1, w: 1.1, d: 0.16, c: 0.05 }, { y: 7.5, w: 0.7, d: 0.1, c: 0.03 }, { y: 9, w: 0.05, d: 0.03, c: 0.01 },
      ]).rotateX(Math.PI / 2), glow);
      this.blade.position.set(0.1, 0.1, 3);
      this.blade.scale.z = 0.001;
      this.arms[0].gun.add(this.blade);
    }
    this.torso.position.y = waist;
  }

  private addThrusters(frame: FrameId): void {
    const big = frame === 'colossus' ? 1.5 : frame === 'vanguard' ? 1.1 : 1;
    const y = frame === 'colossus' ? 1.7 : 1.45;
    const z = frame === 'colossus' ? -2.1 : -1.7;
    const x = frame === 'colossus' ? 1.15 : 0.65;
    const pack = part()
      .add('trim', plate(x * 2 + 0.9, 1.6 * big, 1.1, [0.85, 0.8]), [0, y + 0.1, z + 0.55])
      .pair('steel', () => tube(0.34 * big, 0.5 * big, 0.9, 12), [x, y - 0.25, z - 0.1], [-0.5, 0, 0])
      .pair('glow', () => tube(0.26 * big, 0.26 * big, 0.1, 12), [x, y - 0.44, z - 0.4], [-0.5, 0, 0]);
    this.torso.add(pack.build(this.skins));
    const cone = new ConeGeometry(0.42 * big, 4.2 * big, 12, 1, true).translate(0, 2.1 * big, 0);
    for (const side of [1, -1]) {
      const flame = new Mesh(cone, this.flameMaterial);
      flame.position.set(side * x, y - 0.45, z - 0.45);
      // Down and back.
      flame.rotation.x = Math.PI + 0.95;
      this.torso.add(flame);
      this.flames.push(flame);
    }
  }

  /** Kicks an arm back; side +1 is the left arm. */
  kick(side: 1 | -1): void {
    const arm = this.arms[side === 1 ? 0 : 1];
    arm.recoil = Math.min(1, arm.recoil + (arm.length < 0.4 ? 0.6 : 1));
  }

  update(u: Unit, time: number, dt: number): void {
    const s = this.shape;
    const ease = (rate: number) => 1 - Math.exp(-rate * dt);
    const pace = Math.min(1.2, Math.hypot(u.vel.x, u.vel.z) / u.stats.speed);
    const dashing = u.sinceDash < 0.38 || u.lunge > 0;
    this.air += ((u.grounded ? 0 : 1) - this.air) * ease(9);
    this.slide += ((dashing && u.grounded ? 1 : 0) - this.slide) * ease(dashing ? 22 : 7);
    const thrust = dashing ? 1.9 : u.jetting ? 1.35 : pace > 0.5 ? 0.55 : 0.06;
    this.thrust += (thrust - this.thrust) * ease(thrust > this.thrust ? 30 : 7);
    this.slump += (((u.stunned || !u.alive) ? 1 : 0) - this.slump) * ease(8);

    this.root.position.copy(u.pos);
    this.hips.rotation.y = u.legYaw;

    // Speed along and across the legs' heading.
    const sin = Math.sin(u.legYaw);
    const cos = Math.cos(u.legYaw);
    const forward = (u.vel.x * sin + u.vel.z * cos) / u.stats.speed;
    const grip = (1 - this.air) * (1 - this.slide);
    const bob = Math.abs(Math.sin(u.stride * Math.PI * 2)) * 0.3 * pace * grip;
    this.squat += ((u.grounded ? 0 : -0.15) + this.slide * -0.75 - this.slump * 1.1 - this.squat) * ease(14);
    const hipY = s.hipY + this.squat - bob;
    this.hips.position.y = hipY;
    const swing = Math.max(-1, Math.min(1, forward)) * s.upper * 1.05;
    for (let i = 0; i < 2; i++) {
      const leg = this.legs[i]!;
      const p = (u.stride + i * 0.5) % 1;
      let z: number;
      let lift = 0;
      if (p < 0.55) z = swing * (1 - (p / 0.55) * 2);
      else {
        const q = (p - 0.55) / 0.45;
        z = swing * (q * 2 - 1);
        lift = Math.sin(q * Math.PI) * s.upper * 0.62 * Math.min(1, pace * 1.3);
      }
      const brace = i === 0 ? s.upper * 0.75 : -s.upper * 0.8;
      z = z * grip + this.slide * brace * (1 - this.air) + this.air * (i === 0 ? -0.5 : -1.5);
      const y = -(hipY - s.ankle) + lift * grip + this.air * (i === 0 ? 1.25 : 0.55);
      const { hip, knee, foot: flat } = solveLeg(s.upper, s.lower, y, z, s.bend);
      leg.hip.rotation.x = hip;
      leg.knee.rotation.x = knee;
      leg.foot.rotation.x = flat + this.air * 0.55 + (lift / s.upper) * 0.5 * grip;
    }

    // The torso leans into the movement as seen from its own heading.
    const ts = Math.sin(u.yaw);
    const tc = Math.cos(u.yaw);
    const vx = (u.vel.x + u.burst.x * 0.6) / u.stats.speed;
    const vz = (u.vel.z + u.burst.z * 0.6) / u.stats.speed;
    this.leanX += ((vx * ts + vz * tc) * 0.16 - this.leanX) * ease(9);
    this.leanZ += (-(vx * tc - vz * ts) * 0.13 - this.leanZ) * ease(9);
    this.torso.position.y = hipY + 1;
    this.torso.rotation.set(
      this.leanX + this.slump * 0.42, u.yaw + Math.sin(u.stride * Math.PI * 2) * 0.05 * grip * pace,
      this.leanZ + (u.stunned ? Math.sin(time * 47) * 0.02 : 0), 'YXZ',
    );
    this.headNode.rotation.x = -u.pitch * 0.6;

    this.arms.forEach((arm, i) => {
      arm.recoil *= Math.exp(-(arm.length < 0.4 ? 22 : 7) * dt);
      arm.pivot.rotation.x = -u.pitch - this.torso.rotation.x + this.slump * 0.9 - arm.recoil * arm.length * 0.09;
      arm.gun.position.z = -arm.recoil * arm.length * 0.7;
      if (i === 0 && this.blade) this.swing(u, arm);
    });
    const gatling = this.arms[0].spin;
    if (gatling && u.left) {
      this.spinRate += ((u.left.charge / (u.left.spec.windup || 1)) * 32 - this.spinRate) * ease(7);
      gatling.rotation.z += this.spinRate * dt;
    }

    const visible = u.alive && this.thrust > 0.1;
    for (const f of this.flames) {
      f.visible = visible;
      f.scale.set(0.8 + this.thrust * 0.25, 0.25 + this.thrust * 0.75, 0.8 + this.thrust * 0.25);
    }
    this.flameMaterial.uniforms.power!.value = Math.min(1.5, this.thrust);
    this.flameMaterial.uniforms.time!.value = time;
    this.skins.glow.color.set(PAINTS[u.loadout!.paint].glow)
      .multiplyScalar(!u.alive ? 0.03 : u.stunned ? 0.4 + 2.4 * Math.abs(Math.sin(time * 31)) : 2.6);
  }

  /** Extends the blade and sweeps it across the body. */
  private swing(u: Unit, arm: Arm): void {
    const cut = Math.min(1, u.sinceSlash / 0.3);
    const out = u.lunge > 0 ? 1 : u.sinceSlash < 0.42 ? 1 - Math.max(0, (u.sinceSlash - 0.25) / 0.17) : 0;
    this.blade!.visible = out > 0.01;
    this.blade!.scale.z = Math.max(0.001, out);
    arm.pivot.rotation.y = u.lunge > 0 ? 1.05 : out > 0 ? 1.05 - 2.5 * (1 - (1 - cut) ** 3) : 0;
  }

  dispose(): void {
    this.root.removeFromParent();
    this.root.traverse((o) => {
      if (o instanceof Mesh) o.geometry.dispose();
    });
    for (const m of Object.values(this.skins)) m.dispose();
    this.flameMaterial.dispose();
  }
}
