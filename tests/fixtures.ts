import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';

export const sampleImage = () => PNG.sync.read(readFileSync(new URL('../examples/sunset-dither.png', import.meta.url)));

/** 128×128 RGBA gradient with a transparent corner: off-palette, so error diffusion matters. */
export function gradient(): Uint8ClampedArray {
  const d = new Uint8ClampedArray(128 * 128 * 4);
  for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
    const i = (y * 128 + x) * 4;
    d[i] = x * 2; d[i + 1] = y * 2; d[i + 2] = 255 - x - y; d[i + 3] = x + y < 20 ? 0 : 255;
  }
  return d;
}

export const sha256 = (a: Int16Array | Uint8ClampedArray) =>
  createHash('sha256').update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).digest('hex');

/** Just enough of the Web Storage API for the state modules. */
export class MemoryStorage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
  keys() { return [...this.m.keys()]; }
}
