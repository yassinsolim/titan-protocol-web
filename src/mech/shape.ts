import {
  BufferGeometry, CylinderGeometry, Euler, Float32BufferAttribute, Group, Matrix4, Mesh, Quaternion, Vector3,
  type Material,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** A rectangle with cut corners at height `y`; shapes are lofted through a stack of them. */
export interface Section {
  y: number;
  w: number;
  d: number;
  /** Corner cut. */
  c?: number;
  x?: number;
  z?: number;
}

const UV_SCALE = 0.12;

function outline(s: Section): [number, number][] {
  const c = s.c ?? Math.min(s.w, s.d) * 0.18;
  const w = s.w / 2;
  const d = s.d / 2;
  const x = s.x ?? 0;
  const z = s.z ?? 0;
  return [
    [w, -d + c], [w, d - c], [w - c, d], [-w + c, d], [-w, d - c], [-w, -d + c], [-w + c, -d], [w - c, -d],
  ].map(([px, pz]) => [px! + x, pz! + z]);
}

/** Flat-shaded solid through the sections, from the lowest to the highest. */
export function loft(sections: Section[]): BufferGeometry {
  const v: number[] = [];
  const outlines = sections.map(outline);
  const at = (s: number, i: number) => v.push(outlines[s]![i % 8]![0], sections[s]!.y, outlines[s]![i % 8]![1]);
  for (let s = 0; s + 1 < sections.length; s++) {
    for (let i = 0; i < 8; i++) {
      at(s, i); at(s + 1, i + 1); at(s, i + 1);
      at(s, i); at(s + 1, i); at(s + 1, i + 1);
    }
  }
  const last = sections.length - 1;
  for (let i = 1; i < 7; i++) {
    at(0, 0); at(0, i); at(0, i + 1);
    at(last, 0); at(last, i + 1); at(last, i);
  }
  return finish(new BufferGeometry().setAttribute('position', new Float32BufferAttribute(v, 3)));
}

/** Flat normals, and texture coordinates projected from the nearest side. */
function finish(g: BufferGeometry): BufferGeometry {
  g.computeVertexNormals();
  const p = g.getAttribute('position');
  const n = g.getAttribute('normal');
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const nx = Math.abs(n.getX(i));
    const ny = Math.abs(n.getY(i));
    const nz = Math.abs(n.getZ(i));
    const flat = ny > nx && ny > nz;
    uv[i * 2] = (nx >= ny && nx >= nz ? p.getZ(i) : p.getX(i)) * UV_SCALE;
    uv[i * 2 + 1] = (flat ? p.getZ(i) : p.getY(i)) * UV_SCALE;
  }
  return g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
}

/** A plate with bevelled edges, centred on the origin. `top` narrows or widens its upper end. */
export function plate(w: number, h: number, d: number, top: [number, number] = [1, 1], bevel = Math.min(w, h, d) * 0.16): BufferGeometry {
  const [tw, td] = top;
  const b = Math.min(bevel, h * 0.45);
  return loft([
    { y: -h / 2, w: w - 2 * b, d: d - 2 * b },
    { y: -h / 2 + b, w, d },
    { y: h / 2 - b, w: w * tw, d: d * td },
    { y: h / 2, w: w * tw - 2 * b * tw, d: d * td - 2 * b * td },
  ]);
}

/** Cylinder along Z. */
export function tube(front: number, back: number, length: number, sides = 12): BufferGeometry {
  return finish(new CylinderGeometry(front, back, length, sides).rotateX(Math.PI / 2).toNonIndexed());
}

/** Cylinder along X, for joints. */
export function axle(radius: number, length: number, sides = 14): BufferGeometry {
  return finish(new CylinderGeometry(radius, radius, length, sides).rotateZ(Math.PI / 2).toNonIndexed());
}

/** Collects shapes and merges them into one mesh per material, so that a moving part costs few draw calls. */
export class Assembly<M extends string> {
  private readonly shapes = new Map<M, BufferGeometry[]>();

  add(material: M, shape: BufferGeometry, pos: [number, number, number] = [0, 0, 0], rot: [number, number, number] = [0, 0, 0]): this {
    const m = new Matrix4().compose(new Vector3(...pos), new Quaternion().setFromEuler(new Euler(...rot)), new Vector3(1, 1, 1));
    const list = this.shapes.get(material) ?? [];
    list.push(shape.applyMatrix4(m));
    this.shapes.set(material, list);
    return this;
  }

  /** Adds a shape and its mirror image on the other side. */
  pair(material: M, shape: () => BufferGeometry, [x, y, z]: [number, number, number], [rx, ry, rz]: [number, number, number] = [0, 0, 0]): this {
    return this.add(material, shape(), [x, y, z], [rx, ry, rz]).add(material, shape(), [-x, y, z], [rx, -ry, -rz]);
  }

  build(materials: Record<M, Material>): Group {
    const group = new Group();
    for (const [key, list] of this.shapes) {
      const mesh = new Mesh(mergeGeometries(list), materials[key]);
      mesh.castShadow = mesh.receiveShadow = true;
      for (const g of list) g.dispose();
      group.add(mesh);
    }
    return group;
  }
}

/**
 * Two-bone leg in its own plane: angles that put the ankle at (y, z) below the hip.
 * `bend` +1 puts the knee behind, -1 in front.
 */
export function solveLeg(upper: number, lower: number, y: number, z: number, bend: 1 | -1): { hip: number; knee: number; foot: number } {
  const reach = Math.min(Math.hypot(y, z), (upper + lower) * 0.999);
  const toward = Math.atan2(-z, -y);
  const cos = (upper * upper + reach * reach - lower * lower) / (2 * upper * reach);
  const hip = toward + bend * Math.acos(Math.max(-1, Math.min(1, cos)));
  const kneeY = -Math.cos(hip) * upper;
  const kneeZ = -Math.sin(hip) * upper;
  const ankleY = -Math.cos(toward) * reach;
  const ankleZ = -Math.sin(toward) * reach;
  const shin = Math.atan2(-(ankleZ - kneeZ), -(ankleY - kneeY));
  return { hip, knee: shin - hip, foot: -shin };
}
