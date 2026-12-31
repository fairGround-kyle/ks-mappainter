import { describe, expect, it } from 'vitest';
import { rgb2lab } from '../src/engine/color';
import { dither, type DitherAlgo } from '../src/engine/dither';
import { fitRect } from '../src/engine/fit';
import { createMatcher } from '../src/engine/matcher';
import { chosenBlock, colorOrder, enabledColors } from '../src/engine/materials';
import { colorById, COLORS, deriveShades, PALETTE } from '../src/engine/palette';
import { gradient, sha256 } from './fixtures';

const all = enabledColors({});

describe('palette shades', () => {
  it('derives lowered/flat/raised as floor(rgb × 180|220|255 / 255)', () => {
    expect(deriveShades([127, 178, 56]).map(s => [s.place, s.r, s.g, s.b, s.hex])).toEqual([
      ['▼', 89, 125, 39, '#597D27'],
      ['■', 109, 153, 48, '#6D9930'],
      ['▲', 127, 178, 56, '#7FB238'],
    ]);
  });
  it('gives every one of the 61 colours three palette entries, in order', () => {
    expect(COLORS).toHaveLength(61);
    expect(PALETTE).toHaveLength(183);
    expect(PALETTE.map(p => p.colorId)).toEqual(COLORS.flatMap(c => [c.id, c.id, c.id]));
  });
});

describe('CIELAB matching', () => {
  it('converts the reference colours', () => {
    const near = (rgb: [number, number, number], lab: number[]) =>
      rgb2lab(...rgb).forEach((v, i) => expect(Math.abs(v - lab[i])).toBeLessThan(0.1));
    near([255, 255, 255], [100, 0, 0]);
    near([0, 0, 0], [0, 0, 0]);
    near([255, 0, 0], [53.2, 80.1, 67.2]);
  });
  it('matches every palette colour to an entry of exactly that colour', () => {
    const nearest = createMatcher(all);
    for (const p of PALETTE) expect(PALETTE[nearest(p.r, p.g, p.b)].hex).toBe(p.hex);
  });
  it('picks the smallest Lab distance, not the smallest RGB distance', () => {
    const lab = (i: number, c: number[]) => (PALETTE[i].L - c[0]) ** 2 + (PALETTE[i].A - c[1]) ** 2 + (PALETTE[i].B - c[2]) ** 2;
    const rgb = (i: number, c: number[]) => (PALETTE[i].r - c[0]) ** 2 + (PALETTE[i].g - c[1]) ** 2 + (PALETTE[i].b - c[2]) ** 2;
    const argmin = (f: (i: number) => number) => PALETTE.reduce((best, _, i) => f(i) < f(best) ? i : best, 0);
    const nearest = createMatcher(all);
    let differs = 0;
    for (let r = 0; r < 256; r += 51) for (let g = 0; g < 256; g += 51) for (let b = 0; b < 256; b += 51) {
      const target = rgb2lab(r, g, b), got = nearest(r, g, b);
      expect(got).toBe(argmin(i => lab(i, target)));
      if (got !== argmin(i => rgb(i, [r, g, b]))) differs++;
    }
    expect(differs).toBeGreaterThan(0);
  });
  it('never uses a colour whose blocks are all excluded', () => {
    const prefs = { 1: { excl: colorById.get(1)!.blocks } };
    expect(chosenBlock(1, prefs)).toBeNull();
    const hit = createMatcher(enabledColors(prefs))(127, 178, 56);
    expect(PALETTE[hit].colorId).not.toBe(1);
  });
  it('uses the top non-excluded block in priority order', () => {
    const order = ['Slime Block'];
    expect(colorOrder(colorById.get(1)!, { 1: { order } })).toEqual(['Slime Block', 'Grass Block']);
    expect(chosenBlock(1, { 1: { order } })).toBe('Slime Block');
    expect(chosenBlock(1, { 1: { order, excl: ['Slime Block'] } })).toBe('Grass Block');
  });
});

describe('dithering', () => {
  // [algo, index hash, rgba hash] that the pre-modularization index.html (bb1727e) produced for gradient()
  const ORIGINAL: [DitherAlgo, string, string][] = [
    ['none', '354408998ec2ac2904406ccfe28a3f1f7bdf8dd3dfa394d5b8d7cf915c1fbcaf', '3cf9bc777e57d99ef9305bad72e2e6dae380c759a89b26461947361ade884bf9'],
    ['fs', 'c8d851b995e6c3928ffae24c6fc2adc4b9b4e24f4f44c3414090f2e5ae7f9667', '8dcdcc93c7bb040dc4e1d23de8ad01b9701cd5970d9af0aa61f90c233df7ffdb'],
    ['ordered', 'e824e21ff27eb71a30cab40df7f8efa4f6640ea6482d35372eed9d4b8cb2d036', '0018ef9166125206b09b03f65b2c32a7c3cf1b19db43acd9e7667df0717cb969'],
  ];
  it.each(ORIGINAL)('%s: repeats exactly and equals the original engine', (algo, index, rgba) => {
    const src = gradient(), before = sha256(src);
    for (let run = 0; run < 2; run++) {
      const out = dither(src, 128, 128, algo, createMatcher(all));
      expect([sha256(out.index), sha256(out.rgba)]).toEqual([index, rgba]);
    }
    expect(sha256(src)).toBe(before);
  });
  it('leaves transparent pixels empty', () => {
    const { index, rgba } = dither(gradient(), 128, 128, 'fs', createMatcher(all));
    expect(index[0]).toBe(-1);
    expect([...rgba.slice(0, 4)]).toEqual([0, 0, 0, 0]);
  });
});

describe('fitRect', () => {
  it('contains, covers and stretches', () => {
    expect(fitRect(200, 100, 128, 128, 'contain')).toEqual({ dx: 0, dy: 32, dw: 128, dh: 64 });
    expect(fitRect(200, 100, 128, 128, 'cover')).toEqual({ dx: -64, dy: 0, dw: 256, dh: 128 });
    expect(fitRect(200, 100, 128, 128, 'stretch')).toEqual({ dx: 0, dy: 0, dw: 128, dh: 128 });
  });
});
