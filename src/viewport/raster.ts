import { PALETTE } from '../engine/palette';
import { ui } from '../state/ui-settings';

/** The dithered map at 1px per block, plus the highlight overlay drawn over it. */
export const raster = {
  W: 128, H: 128,
  /** W*H palette indices, -1 = empty; null = nothing to show. */
  baseIdx: null as Int16Array | null,
  base: document.createElement('canvas'),
  tint: document.createElement('canvas'),
};

export const inBounds = (bx: number, by: number) => bx >= 0 && by >= 0 && bx < raster.W && by < raster.H;
export const chunkId = (g: number) => Math.floor(g / 16);

/** Repaint the raised/flat/lowered highlight overlay. */
export function buildTint(): void {
  const { W, H, baseIdx } = raster;
  const tc = raster.tint.getContext('2d')!;
  tc.clearRect(0, 0, W, H);
  if (!baseIdx || !(ui.hlUp || ui.hlFlat || ui.hlDown)) return;
  const im = tc.createImageData(W, H), o = im.data;
  for (let i = 0; i < baseIdx.length; i++) {
    const pi = baseIdx[i]; if (pi < 0) continue;
    const pl = PALETTE[pi].place;
    if ((ui.hlUp && pl === '▲') || (ui.hlFlat && pl === '■') || (ui.hlDown && pl === '▼')) {
      o[i * 4] = 255; o[i * 4 + 1] = 40; o[i * 4 + 2] = 40; o[i * 4 + 3] = 150;
    }
  }
  tc.putImageData(im, 0, 0);
}
