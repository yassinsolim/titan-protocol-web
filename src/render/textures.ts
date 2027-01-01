import { CanvasTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat, SRGBColorSpace, type Texture } from 'three';
import { seeded } from '../combat/geometry.ts';

export interface Surface {
  map: Texture;
  normalMap: Texture;
  /** Green channel holds roughness, as three.js expects. */
  roughnessMap: Texture;
}

/** Tiling value noise with `cells` cells over the unit square. */
function tilingNoise(cells: number, random: () => number): (u: number, v: number) => number {
  const grid = Float32Array.from({ length: cells * cells }, random);
  return (u, v) => {
    const x = u * cells;
    const y = v * cells;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const left = x0 % cells;
    const right = (x0 + 1) % cells;
    const upper = (y0 % cells) * cells;
    const lower = ((y0 + 1) % cells) * cells;
    const a = grid[upper + left]! + (grid[upper + right]! - grid[upper + left]!) * sx;
    const b = grid[lower + left]! + (grid[lower + right]! - grid[lower + left]!) * sx;
    return a + (b - a) * sy;
  };
}

function octaves(cells: number, count: number, random: () => number): (u: number, v: number) => number {
  const layers = Array.from({ length: count }, (_, i) => tilingNoise(cells * 2 ** i, random));
  return (u, v) => {
    let sum = 0;
    let share = 0.5;
    for (const layer of layers) {
      sum += layer(u, v) * share;
      share /= 2;
    }
    return sum / (1 - 2 ** -count);
  };
}

interface Sample {
  height: number;
  shade: number;
  rough: number;
}

function bake(size: number, strength: number, sample: (u: number, v: number, out: Sample) => void): Surface {
  const heights = new Float32Array(size * size);
  const color = new Uint8Array(size * size * 4);
  const rough = new Uint8Array(size * size * 4);
  const normal = new Uint8Array(size * size * 4);
  const s: Sample = { height: 0, shade: 1, rough: 0.5 };
  for (let y = 0, i = 0; y < size; y++) {
    for (let x = 0; x < size; x++, i++) {
      sample(x / size, y / size, s);
      heights[i] = s.height;
      const c = Math.max(0, Math.min(255, s.shade * 255));
      color.set([c, c, c, 255], i * 4);
      rough.set([0, Math.max(0, Math.min(255, s.rough * 255)), 0, 255], i * 4);
    }
  }
  for (let y = 0, i = 0; y < size; y++) {
    const up = ((y + size - 1) % size) * size;
    const down = ((y + 1) % size) * size;
    for (let x = 0; x < size; x++, i++) {
      const row = y * size;
      const nx = (heights[row + ((x + size - 1) % size)]! - heights[row + ((x + 1) % size)]!) * strength;
      const ny = (heights[up + x]! - heights[down + x]!) * strength;
      const n = 127.5 / Math.hypot(nx, ny, 1);
      normal.set([nx * n + 127.5, ny * n + 127.5, n + 127.5, 255], i * 4);
    }
  }
  const texture = (data: Uint8Array<ArrayBuffer>, srgb: boolean): Texture => {
    const t = new DataTexture(data, size, size, RGBAFormat);
    t.wrapS = t.wrapT = RepeatWrapping;
    t.magFilter = LinearFilter;
    t.minFilter = LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    if (srgb) t.colorSpace = SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  };
  return { map: texture(color, true), normalMap: texture(normal, false), roughnessMap: texture(rough, false) };
}

/** Painted armor: panel seams, rivets, chipped edges and streaks. */
export function plating(): Surface {
  const random = seeded(11);
  const grime = octaves(5, 5, random);
  const fine = octaves(32, 3, random);
  const seamsU = [0, 0.42];
  const seamsV = [0, 0.36, 0.7];
  const near = (seams: number[], t: number) => Math.min(...seams.map((c) => Math.min(Math.abs(t - c), 1 - Math.abs(t - c))));
  return bake(512, 2.6, (u, v, out) => {
    const seam = Math.min(near(seamsU, u), near(seamsV, v));
    const groove = seam < 0.0036 ? 1 : 0;
    const rivet = Math.hypot(((u * 16) % 1) - 0.5, ((v * 16) % 1) - 0.5) < 0.17 && seam > 0.012 && seam < 0.042 ? 1 : 0;
    const dirt = grime(u, v);
    const grain = fine(u, v);
    const chip = seam < 0.016 && grain > 0.62 ? 1 : 0;
    out.height = (groove ? 0 : 0.6) + rivet * 0.22 - chip * 0.08 + grain * 0.07;
    out.shade = 0.93 - groove * 0.3 - chip * 0.18 - Math.max(0, dirt - 0.5) * 0.7 + (grain - 0.5) * 0.1;
    out.rough = 0.42 + dirt * 0.38 + groove * 0.3 - chip * 0.2;
  });
}

/** Poured concrete in slabs, stained and cracked. */
export function concrete(): Surface {
  const random = seeded(29);
  const stain = octaves(3, 6, random);
  const crack = octaves(6, 4, random);
  const grit = octaves(64, 2, random);
  return bake(1024, 4, (u, v, out) => {
    const edge = Math.min(Math.abs(((u * 2) % 1) - 0.5), Math.abs(((v * 2) % 1) - 0.5));
    const joint = edge < 0.006 ? 1 : 0;
    const split = Math.abs(crack(u, v) - 0.5) < 0.0035 && stain(u, v) > 0.5 ? 1 : 0;
    const s = stain(u, v);
    const g = grit(u, v);
    out.height = (joint ? 0 : 0.5) - split * 0.25 + g * 0.16 + s * 0.2;
    out.shade = 0.5 + s * 0.38 + (g - 0.5) * 0.16 - joint * 0.3 - split * 0.25;
    // Darker patches are damp and shine.
    out.rough = 0.5 + s * 0.55;
  });
}

/** Painted markings of the arena floor, with the paint worn by traffic. */
export function floorMarkings(radius: number): CanvasTexture {
  const size = 2048;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const c = canvas.getContext('2d')!;
  const k = size / (radius * 2);
  c.translate(size / 2, size / 2);
  const ring = (r: number, width: number, color: string, dash: number[] = []) => {
    c.beginPath();
    c.setLineDash(dash.map((d) => d * k));
    c.arc(0, 0, r * k, 0, Math.PI * 2);
    c.lineWidth = width * k;
    c.strokeStyle = color;
    c.stroke();
  };
  const bone = 'rgba(214,206,186,0.72)';
  const amber = 'rgba(226,128,34,0.85)';
  ring(18, 0.9, bone);
  ring(22, 0.35, bone);
  ring(64, 0.7, bone, [9, 5]);
  ring(radius - 15, 2.4, amber, [4, 3]);
  ring(radius - 12.6, 0.4, bone);
  c.setLineDash([]);
  for (let i = 0; i < 12; i++) {
    c.save();
    c.rotate((i / 12) * Math.PI * 2);
    c.fillStyle = bone;
    c.fillRect(-0.3 * k, -(radius - 19) * k, 0.6 * k, 7 * k);
    c.font = `700 ${8 * k}px "Saira Variable", sans-serif`;
    c.textAlign = 'center';
    c.fillText(String(i * 30).padStart(3, '0'), 0, -(radius - 34) * k);
    c.restore();
  }
  for (let i = 0; i < 4; i++) {
    c.save();
    c.rotate((i / 4) * Math.PI * 2 + Math.PI / 4);
    c.fillStyle = amber;
    for (let j = 0; j < 3; j++) {
      c.beginPath();
      const y = (26 + j * 4) * k;
      c.moveTo(-3 * k, y);
      c.lineTo(0, y + 2.6 * k);
      c.lineTo(3 * k, y);
      c.lineTo(3 * k, y + 1.6 * k);
      c.lineTo(0, y + 4.2 * k);
      c.lineTo(-3 * k, y + 1.6 * k);
      c.fill();
    }
    c.restore();
  }
  // Scrape the paint off in streaks.
  const random = seeded(7);
  c.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 2600; i++) {
    const a = random() * Math.PI * 2;
    const r = Math.sqrt(random()) * radius * k;
    c.save();
    c.translate(Math.cos(a) * r, Math.sin(a) * r);
    c.rotate(random() * Math.PI);
    c.fillStyle = `rgba(0,0,0,${0.2 + random() * 0.5})`;
    c.fillRect(0, 0, random() * 40, 0.6 + random() * 2.4);
    c.restore();
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}
