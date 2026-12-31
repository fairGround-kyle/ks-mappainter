import rawColors from '../../palette.json';
import { rgb2lab } from './color';

/** Block height relative to its northern neighbour; it decides which shade the map shows. */
export type Placement = '▼' | '■' | '▲';

export interface Shade {
  place: Placement;
  r: number; g: number; b: number;
  hex: string;
  L: number; A: number; B: number;
}
export interface MapColor { id: number; name: string; blocks: string[]; shades: Shade[] }
export interface PaletteEntry extends Shade { colorId: number }

export const SHADES: readonly { key: Placement; mul: number }[] = [
  { key: '▼', mul: 180 }, { key: '■', mul: 220 }, { key: '▲', mul: 255 },
];
export const PLACE_NAME: Record<Placement, string> = { '▲': 'raised', '■': 'flat', '▼': 'lowered' };

export function deriveShades(rgb: readonly number[]): Shade[] {
  return SHADES.map(s => {
    const r = Math.floor(rgb[0] * s.mul / 255), g = Math.floor(rgb[1] * s.mul / 255), b = Math.floor(rgb[2] * s.mul / 255);
    const hex = '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase();
    const [L, A, B] = rgb2lab(r, g, b);
    return { place: s.key, r, g, b, hex, L, A, B };
  });
}

export const COLORS: readonly MapColor[] = rawColors.map(c => ({
  id: c.id, name: c.name, blocks: c.blocks.slice(), shades: deriveShades(c.rgb),
}));
export const colorById: ReadonlyMap<number, MapColor> = new Map(COLORS.map(c => [c.id, c]));

/** Flat palette: one entry per colour × shade. `baseIdx` values index into this. */
export const PALETTE: readonly PaletteEntry[] = COLORS.flatMap(c => c.shades.map(s => ({ colorId: c.id, ...s })));
