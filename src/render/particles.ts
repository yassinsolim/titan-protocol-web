import {
  CustomBlending, DynamicDrawUsage, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute, Mesh, OneFactor,
  OneMinusSrcAlphaFactor, PlaneGeometry, ShaderMaterial, type Vector3,
} from 'three';

const CAPACITY = 6000;
const STRIDE = 20;

export interface Puff {
  /** Linear colour; values above 1 glow. */
  color: readonly [number, number, number];
  life: number;
  from: number;
  to: number;
  drag?: number;
  gravity?: number;
  /** Seconds of travel a spark is drawn out to. */
  stretch?: number;
  smoke?: boolean;
}

/**
 * Sparks and smoke in one draw call. A particle is written once, when it appears; the shader works out
 * where it is from its age. Premultiplied colours let glowing and opaque ones share the blending.
 */
export class Particles {
  readonly mesh: Mesh;
  private readonly data = new Float32Array(CAPACITY * STRIDE);
  private readonly buffer = new InstancedInterleavedBuffer(this.data, STRIDE);
  private readonly material: ShaderMaterial;
  private next = 0;
  private time = 0;

  constructor() {
    this.buffer.setUsage(DynamicDrawUsage);
    const g = new InstancedBufferGeometry();
    const quad = new PlaneGeometry(2, 2);
    g.index = quad.index;
    g.setAttribute('position', quad.getAttribute('position'));
    ['a0', 'a1', 'a2', 'a3', 'a4'].forEach((name, i) => g.setAttribute(name, new InterleavedBufferAttribute(this.buffer, 4, i * 4)));
    g.instanceCount = CAPACITY;
    for (let i = 0; i < CAPACITY; i++) this.data[i * STRIDE + 3] = -1e6;
    this.material = new ShaderMaterial({
      transparent: true, depthWrite: false, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor,
      uniforms: { time: { value: 0 } },
      vertexShader: `
        attribute vec4 a0, a1, a2, a3, a4; uniform float time;
        varying vec2 vUv; varying vec4 vColor; varying vec3 vInfo;
        void main(){
          float t = time - a0.w;
          float life = a1.w;
          if (t < 0. || t > life) { gl_Position = vec4(2., 2., 2., 1.); return; }
          float k = max(a3.z, .001);
          float fade = exp(-k * t);
          vec3 p = a0.xyz + a1.xyz * (1. - fade) / k;
          p.y -= .5 * a3.w * t * t;
          p.y = max(p.y, .15);
          vec3 v = a1.xyz * fade; v.y -= a3.w * t;
          float age = t / life;
          float size = mix(a3.x, a3.y, 1. - (1. - age) * (1. - age));
          vec4 view = viewMatrix * vec4(p, 1.);
          vec2 corner = position.xy;
          if (a4.x > 0.) {
            vec2 along = (viewMatrix * vec4(v, 0.)).xy;
            float len = length(along);
            along = len > .01 ? along / len : vec2(1., 0.);
            view.xy += along * corner.x * (size + len * a4.x) + vec2(-along.y, along.x) * corner.y * size;
          } else {
            float a = a4.y + t * a4.w;
            view.xy += mat2(cos(a), sin(a), -sin(a), cos(a)) * corner * size;
          }
          vUv = corner; vColor = a2; vInfo = vec3(age, a4.z, a4.y);
          gl_Position = projectionMatrix * view;
        }`,
      fragmentShader: `
        varying vec2 vUv; varying vec4 vColor; varying vec3 vInfo;
        float hash(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1)))*43758.5); }
        float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
          return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
        void main(){
          float r = length(vUv);
          if (r > 1.) discard;
          float a;
          if (vInfo.y > .5) {
            vec2 q = vUv * 2.2 + vInfo.z * 7.;
            float n = noise(q) * .6 + noise(q * 2.3) * .4;
            a = (1. - smoothstep(.25, 1., r + (n - .5) * .8)) * (1. - vInfo.x) * (1. - vInfo.x) * .62;
          } else {
            a = (1. - r) * (1. - r) * (1. - vInfo.x * vInfo.x);
          }
          gl_FragColor = vec4(vColor.rgb * a, a * vColor.a);
        }`,
    });
    this.mesh = new Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, p: Puff): void {
    const i = this.next;
    this.next = (i + 1) % CAPACITY;
    const d = this.data;
    const o = i * STRIDE;
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = z;
    d[o + 3] = this.time;
    d[o + 4] = vx;
    d[o + 5] = vy;
    d[o + 6] = vz;
    d[o + 7] = p.life * (0.75 + Math.random() * 0.5);
    d[o + 8] = p.color[0];
    d[o + 9] = p.color[1];
    d[o + 10] = p.color[2];
    d[o + 11] = p.smoke ? 1 : 0;
    d[o + 12] = p.from;
    d[o + 13] = p.to;
    d[o + 14] = p.drag ?? 0;
    d[o + 15] = p.gravity ?? 0;
    d[o + 16] = p.stretch ?? 0;
    d[o + 17] = Math.random() * 6.28;
    d[o + 18] = p.smoke ? 1 : 0;
    d[o + 19] = (Math.random() - 0.5) * 1.2;
    this.buffer.addUpdateRange(o, STRIDE);
  }

  /** Throws `count` particles out in all directions. */
  burst(at: Vector3, count: number, speed: number, p: Puff, up = 0): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const y = Math.random() * 2 - 1;
      const r = Math.sqrt(1 - y * y);
      const s = speed * (0.3 + Math.random() * 0.7);
      this.emit(at.x, at.y, at.z, Math.cos(a) * r * s, y * s + up, Math.sin(a) * r * s, p);
    }
  }

  update(time: number): void {
    this.time = time;
    this.material.uniforms.time!.value = time;
    // One merged range is cheaper to upload than hundreds of small ones.
    const { updateRanges } = this.buffer;
    if (updateRanges.length > 0) {
      let first = Infinity;
      let end = 0;
      for (const r of updateRanges) {
        first = Math.min(first, r.start);
        end = Math.max(end, r.start + r.count);
      }
      this.buffer.clearUpdateRanges();
      this.buffer.addUpdateRange(first, end - first);
      this.buffer.needsUpdate = true;
    }
  }

  clear(): void {
    for (let i = 0; i < CAPACITY; i++) this.data[i * STRIDE + 3] = -1e6;
    this.buffer.clearUpdateRanges();
    this.buffer.addUpdateRange(0, this.data.length);
    this.buffer.needsUpdate = true;
  }
}
