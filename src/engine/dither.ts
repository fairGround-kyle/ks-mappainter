import type { Matcher } from './matcher';
import { PALETTE } from './palette';

export type DitherAlgo = 'fs' | 'ordered' | 'none';

export interface DitherResult {
  /** W*H palette indices, -1 where the source is transparent. */
  index: Int16Array;
  /** W*H RGBA pixels of the matched palette colours. */
  rgba: Uint8ClampedArray<ArrayBuffer>;
}

const BAYER4 = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];
const clamp = (v: number) => v < 0 ? 0 : v > 255 ? 255 : v;

/** Map RGBA pixels onto the palette. Pure and deterministic; `src` is not modified. */
export function dither(src: Uint8ClampedArray | Uint8Array, W: number, H: number, algo: DitherAlgo, nearest: Matcher): DitherResult {
  const N = W * H;
  const R = new Float32Array(N), G = new Float32Array(N), B = new Float32Array(N), A = new Uint8Array(N);
  for (let i = 0; i < N; i++) { R[i] = src[i * 4]; G[i] = src[i * 4 + 1]; B[i] = src[i * 4 + 2]; A[i] = src[i * 4 + 3]; }

  const index = new Int16Array(N).fill(-1);
  const o = new Uint8ClampedArray(N * 4);

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (A[i] < 128) { o[i * 4 + 3] = 0; continue; }
      let r = R[i], g = G[i], b = B[i];
      if (algo === 'ordered') {
        const t = (BAYER4[y & 3][x & 3] / 16 - 0.5) * 36;
        r = clamp(r + t); g = clamp(g + t); b = clamp(b + t);
      } else { r = clamp(r); g = clamp(g); b = clamp(b); }
      const pi = nearest(r | 0, g | 0, b | 0);
      index[i] = pi; const pe = PALETTE[pi];
      o[i * 4] = pe.r; o[i * 4 + 1] = pe.g; o[i * 4 + 2] = pe.b; o[i * 4 + 3] = 255;
      if (algo === 'fs') {
        const er = R[i] - pe.r, eg = G[i] - pe.g, eb = B[i] - pe.b;
        if (x + 1 < W && A[i + 1] >= 128) { R[i + 1] += er * 7 / 16; G[i + 1] += eg * 7 / 16; B[i + 1] += eb * 7 / 16; }
        if (y + 1 < H) {
          const j = i + W;
          if (x > 0 && A[j - 1] >= 128) { R[j - 1] += er * 3 / 16; G[j - 1] += eg * 3 / 16; B[j - 1] += eb * 3 / 16; }
          if (A[j] >= 128) { R[j] += er * 5 / 16; G[j] += eg * 5 / 16; B[j] += eb * 5 / 16; }
          if (x + 1 < W && A[j + 1] >= 128) { R[j + 1] += er * 1 / 16; G[j + 1] += eg * 1 / 16; B[j + 1] += eb * 1 / 16; }
        }
      }
    }
  }
  return { index, rgba: o };
}
