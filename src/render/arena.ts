import {
  BackSide, BoxGeometry, CircleGeometry, Color, CylinderGeometry, DirectionalLight, DynamicDrawUsage, Fog, Group, HemisphereLight,
  InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, PMREMGenerator, Scene, ShaderMaterial,
  SphereGeometry, Vector3, Vector4, type Camera, type WebGLRenderer,
} from 'three';
import { seeded } from '../combat/geometry.ts';
import { PANELS, type Pillar } from '../combat/pillar.ts';
import type { Unit } from '../combat/unit.ts';
import { ARENA_RADIUS } from '../combat/world.ts';
import { Assembly, loft, plate } from '../mech/shape.ts';
import { floorMarkings, type Surface } from './textures.ts';

const SUN = new Vector3(-0.72, 0.36, 0.6).normalize();
const HAZE = 0x8d8278;

const SKY = {
  vertex: 'varying vec3 vDir; void main(){ vDir=position; vec4 p=projectionMatrix*mat4(mat3(modelViewMatrix))*vec4(position,1.); gl_Position=p.xyww; }',
  fragment: `varying vec3 vDir; uniform vec3 sun;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1)))*43758.5); }
    float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
      return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
    float fbm(vec2 p){ float s=0., a=.5; for(int i=0;i<5;i++){ s+=a*noise(p); p=p*2.03+7.; a*=.5; } return s; }
    void main(){
      vec3 d = normalize(vDir);
      float toward = max(dot(d, sun), 0.);
      float h = max(d.y, 0.);
      vec3 horizon = mix(vec3(.25,.27,.30), vec3(.95,.52,.24), pow(toward, 2.5));
      vec3 sky = mix(horizon, vec3(.045,.085,.14), pow(h, .48));
      vec2 uv = d.xz / (h + .14);
      float band = smoothstep(.42, .78, fbm(uv * vec2(.9, 1.7)));
      vec3 cloud = mix(vec3(.13,.15,.18), vec3(1.25,.62,.3), pow(toward, 1.6));
      sky = mix(sky, cloud, band * .75 * smoothstep(.02, .2, h));
      sky += vec3(1.,.66,.36) * (pow(toward, 900.) * 9. + pow(toward, 28.) * .45);
      gl_FragColor = vec4(sky, 1.);
    }`,
};

/** Dissolves what stands between the camera and the mech: a dithered tube along the line of sight. */
const SEE_THROUGH = `
  float along = dot(-vViewPosition, subject.xyz) / max(dot(subject.xyz, subject.xyz), 1e-4);
  float aside = distance(-vViewPosition, subject.xyz * clamp(along, 0., 1.));
  float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
  if (along < .95 && smoothstep(subject.w, subject.w * 1.35, aside) <= grain) discard;
`;

/** Cuts away the stands between a camera outside the arena and the mech. */
const CUTAWAY = 'if (1. / gl_FragCoord.w < cut) discard;';

const hidden = new Matrix4().makeScale(0, 0, 0);

/** The colosseum: floor, stands, cover and light. */
export class Arena {
  readonly scene = new Scene();
  readonly sun = new DirectionalLight(0xffb27a, 4.2);
  private readonly panels: InstancedMesh[] = [];
  private readonly cores: Mesh[] = [];
  private readonly stumps: Mesh[] = [];
  private readonly pillars: readonly Pillar[];
  private readonly at = new Vector3();
  /** Centre of the player's mech as the camera sees it, and the radius to keep clear around it. */
  private readonly subject = { value: new Vector4() };
  /** Depth up to which the stands are left out of the picture. */
  private readonly cut = { value: 0 };

  constructor(renderer: WebGLRenderer, metal: Surface, ground: Surface, pillars: readonly Pillar[]) {
    const { scene, sun } = this;
    this.pillars = pillars;
    const sky = new Mesh(new SphereGeometry(900, 48, 24), new ShaderMaterial({
      vertexShader: SKY.vertex, fragmentShader: SKY.fragment, side: BackSide, depthWrite: false, uniforms: { sun: { value: SUN } },
    }));
    sky.frustumCulled = false;
    const mirror = new Scene();
    mirror.add(sky.clone());
    const pmrem = new PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(mirror, 0.02, 0.1, 1000).texture;
    pmrem.dispose();
    scene.environmentIntensity = 0.9;
    scene.add(sky);
    scene.fog = new Fog(HAZE, 120, 720);

    sun.position.copy(SUN).multiplyScalar(160);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.12;
    Object.assign(sun.shadow.camera, { left: -62, right: 62, top: 62, bottom: -62, near: 20, far: 340 });
    scene.add(sun, sun.target, new HemisphereLight(0x8fa3b8, 0x4a3a2c, 0.9));
    const rim = new DirectionalLight(0x7fb0ff, 0.9);
    rim.position.set(60, 50, -80);
    scene.add(rim);

    this.buildFloor(ground);
    this.buildStands(metal, ground);
    this.buildPillars(metal, ground);
  }

  /** Keeps the shadow map around the fight. */
  follow(at: Vector3): void {
    // Whole steps stop the shadow edges from crawling as the map moves.
    const step = 2;
    this.sun.target.position.set(Math.round(at.x / step) * step, 0, Math.round(at.z / step) * step);
    this.sun.position.copy(this.sun.target.position).addScaledVector(SUN, 160);
  }

  /** Lets the camera see a mech through the pillars in front of it. */
  reveal(camera: Camera, unit: Unit): void {
    camera.updateMatrixWorld();
    const { x, y, z } = unit.centre(this.at).applyMatrix4(camera.matrixWorldInverse);
    this.subject.value.set(x, y, z, unit.body.height * 0.55);
    const outside = Math.hypot(camera.position.x, camera.position.z) > ARENA_RADIUS - 1;
    this.cut.value = outside ? -z : 0;
  }

  private buildFloor(ground: Surface): void {
    // Reaches under the stands, where the view is when they are cut away.
    const size = ARENA_RADIUS * 2.2;
    const tiles = (11 * size) / (ARENA_RADIUS + 6);
    const disc = new CircleGeometry(size, 96).rotateX(-Math.PI / 2);
    const uv = disc.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * tiles, uv.getY(i) * tiles);
    const floor = new Mesh(disc, new MeshStandardMaterial({
      color: 0x86827c, metalness: 0.05, roughness: 0.92, ...ground,
    }));
    floor.receiveShadow = true;
    const marks = new Mesh(new CircleGeometry(ARENA_RADIUS, 96).rotateX(-Math.PI / 2), new MeshStandardMaterial({
      map: floorMarkings(ARENA_RADIUS), transparent: true, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    }));
    marks.receiveShadow = true;
    marks.position.y = 0.01;
    this.scene.add(floor, marks);
  }

  private buildStands(metal: Surface, ground: Surface): void {
    const skins = {
      wall: new MeshStandardMaterial({ color: 0x77716a, roughness: 1, ...ground }),
      steel: new MeshStandardMaterial({ color: 0x3a3f44, metalness: 0.6, roughness: 0.9, ...metal }),
      hazard: new MeshStandardMaterial({ color: 0xc05a1c, metalness: 0.2, roughness: 1, ...metal }),
      lamp: new MeshBasicMaterial({ color: new Color(1, 0.62, 0.28).multiplyScalar(5) }),
      strip: new MeshBasicMaterial({ color: new Color(1, 0.42, 0.12).multiplyScalar(2.2) }),
    };
    for (const skin of Object.values(skins)) {
      skin.onBeforeCompile = (shader) => {
        shader.uniforms.cut = this.cut;
        shader.fragmentShader = `uniform float cut;\n${shader.fragmentShader}`
          .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n${CUTAWAY}`);
      };
    }
    const ring = new Group();
    const count = 40;
    const width = (2 * Math.PI * (ARENA_RADIUS + 4)) / count + 0.6;
    const parts = new Assembly<keyof typeof skins>();
    const spot = new Object3D();
    const shared = [
      ['wall', loft([{ y: 0, w: width, d: 7, c: 0.1, z: 4 }, { y: 13, w: width + 1, d: 5, c: 0.1, z: 6 }])],
      ['steel', plate(width, 1, 1.4), 0, 13.4, 3.9],
      ['strip', plate(width * 0.72, 0.22, 0.2), 0, 11.6, 3.15],
      ['hazard', plate(2.2, 14, 2.4, [0.7, 0.8]), width / 2, 6.6, 2.2],
      ['wall', loft([{ y: 13, w: width + 1.5, d: 15, c: 0.1, z: 15 }, { y: 19, w: width + 2, d: 14, c: 0.1, z: 16 }])],
      ['wall', loft([{ y: 19, w: width + 3.5, d: 13, c: 0.1, z: 24 }, { y: 27, w: width + 4, d: 12, c: 0.1, z: 25 }])],
      ['steel', plate(width + 4, 1.2, 2), 0, 27.5, 19.5],
      ['wall', loft([{ y: 27, w: width + 5.5, d: 12, c: 0.1, z: 33 }, { y: 37, w: width + 6, d: 10, c: 0.1, z: 35 }])],
      ['strip', plate(width * 0.5, 0.3, 0.2), 0, 24.6, 18.2],
    ] as const;
    for (let i = 0; i < count; i++) {
      spot.rotation.y = (i / count) * Math.PI * 2;
      spot.position.set(Math.sin(spot.rotation.y), 0, Math.cos(spot.rotation.y)).multiplyScalar(ARENA_RADIUS);
      spot.updateMatrix();
      for (const [skin, shape, x = 0, y = 0, z = 0] of shared) {
        parts.add(skin, shape.clone().translate(x, y, z).applyMatrix4(spot.matrix));
      }
    }
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.2;
      spot.rotation.y = a;
      spot.position.set(Math.sin(a), 0, Math.cos(a)).multiplyScalar(ARENA_RADIUS + 30);
      spot.updateMatrix();
      const put = (skin: keyof typeof skins, shape: ReturnType<typeof plate>, y: number, z: number, tilt = 0) => parts.add(
        skin, shape.rotateX(tilt).translate(0, y, z).applyMatrix4(spot.matrix),
      );
      put('steel', plate(3.4, 52, 3.4, [0.5, 0.5]), 50, 0);
      put('steel', plate(17, 8, 1.6), 78, -2, 0.42);
      for (let j = 0; j < 10; j++) {
        parts.add('lamp', plate(2.6, 2.6, 0.4).translate(((j % 5) - 2) * 3.2, (j < 5 ? -1 : 1) * 1.8, -1)
          .rotateX(0.42).translate(0, 78, -2).applyMatrix4(spot.matrix));
      }
    }
    ring.add(parts.build(skins));
    for (const mesh of ring.children[0]!.children) mesh.castShadow = false;
    this.scene.add(ring);

    // Towers of the works beyond the stands.
    const random = seeded(5);
    const towers = new InstancedMesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial({ color: 0x3c4146, roughness: 1 }), 70);
    for (let i = 0; i < 70; i++) {
      const a = random() * Math.PI * 2;
      const r = 300 + random() * 260;
      const h = 50 + random() ** 2 * 190;
      spot.position.set(Math.sin(a) * r, h / 2 - 5, Math.cos(a) * r);
      spot.rotation.set(0, random() * 3, 0);
      spot.scale.set(14 + random() * 34, h, 14 + random() * 34);
      spot.updateMatrix();
      towers.setMatrixAt(i, spot.matrix);
    }
    towers.computeBoundingSphere();
    this.scene.add(towers);
  }

  private buildPillars(metal: Surface, ground: Surface): void {
    const spot = new Object3D();
    const core = new MeshStandardMaterial({ color: 0x4b3a30, metalness: 0.5, roughness: 1, ...metal });
    const skins = {
      concrete: new MeshStandardMaterial({ color: 0x9c958a, roughness: 1, ...ground }),
      steel: new MeshStandardMaterial({ color: 0x5f6b72, metalness: 0.65, roughness: 0.95, ...metal }),
    };
    for (const skin of [core, skins.concrete, skins.steel]) {
      skin.onBeforeCompile = (shader) => {
        shader.uniforms.subject = this.subject;
        shader.fragmentShader = `uniform vec4 subject;\n${shader.fragmentShader}`
          .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n${SEE_THROUGH}`);
      };
    }
    for (const p of this.pillars) {
      const inner = new Mesh(new CylinderGeometry(p.radius * 0.72, p.radius * 0.8, p.height - 0.4, 10), core);
      inner.position.set(p.x, p.height / 2 - 0.2, p.z);
      inner.castShadow = inner.receiveShadow = true;
      const stump = new Mesh(new CylinderGeometry(p.radius * 0.7, p.radius * 1.15, 1.5, 9), skins[p.material]);
      stump.position.set(p.x, 0.5, p.z);
      stump.castShadow = stump.receiveShadow = true;
      this.cores.push(inner);
      this.stumps.push(stump);
      this.scene.add(inner, stump);
      // Eight faces by four storeys.
      const side = 2 * p.radius * Math.tan(Math.PI / 8);
      const mesh = new InstancedMesh(plate(side * 0.99, p.height / 4 - 0.12, p.radius * 0.3, [1, 1], 0.18), skins[p.material], PANELS);
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.castShadow = mesh.receiveShadow = true;
      for (let i = 0; i < PANELS; i++) {
        this.panelMatrix(p, i, spot);
        mesh.setMatrixAt(i, spot.matrix);
      }
      mesh.computeBoundingSphere();
      this.panels.push(mesh);
      this.scene.add(mesh);
    }
  }

  private panelMatrix(p: Pillar, i: number, out: Object3D): void {
    const a = ((i % 8) / 8) * Math.PI * 2;
    const r = p.radius * 0.84;
    out.position.set(p.x + Math.sin(a) * r, (Math.floor(i / 8) + 0.5) * (p.height / 4), p.z + Math.cos(a) * r);
    out.rotation.set(0, a, 0);
    out.scale.setScalar(1);
    out.updateMatrix();
  }

  /** Takes the panels nearest to the hit off a pillar and returns where they were. */
  strip(index: number, count: number, at: Vector3): Vector3[] {
    const p = this.pillars[index]!;
    const mesh = this.panels[index]!;
    const spot = new Object3D();
    const m = new Matrix4();
    const standing: { i: number; d: number; pos: Vector3 }[] = [];
    for (let i = 0; i < PANELS; i++) {
      mesh.getMatrixAt(i, m);
      if (m.elements[5] === 0) continue;
      this.panelMatrix(p, i, spot);
      standing.push({ i, d: spot.position.distanceToSquared(at), pos: spot.position.clone() });
    }
    standing.sort((a, b) => a.d - b.d);
    const gone = standing.slice(0, count);
    for (const { i } of gone) mesh.setMatrixAt(i, hidden);
    mesh.instanceMatrix.needsUpdate = true;
    return gone.map((g) => g.pos);
  }

  /** Brings a pillar down and returns where its remaining panels were. */
  fell(index: number): Vector3[] {
    this.cores[index]!.visible = false;
    return this.strip(index, PANELS, this.cores[index]!.position);
  }

  /** Puts every pillar back up. */
  reset(): void {
    const spot = new Object3D();
    this.pillars.forEach((p, n) => {
      this.cores[n]!.visible = true;
      for (let i = 0; i < PANELS; i++) {
        this.panelMatrix(p, i, spot);
        this.panels[n]!.setMatrixAt(i, spot.matrix);
      }
      this.panels[n]!.instanceMatrix.needsUpdate = true;
    });
  }
}
