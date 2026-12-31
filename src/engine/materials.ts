import { COLORS, colorById, type MapColor } from './palette';

/** Per map colour: the block priority order and the blocks the project can't use. */
export interface MaterialPref { order?: string[]; excl?: string[] }
export type MaterialPrefs = Record<string, MaterialPref>;

export function colorOrder(c: MapColor, prefs: MaterialPrefs): string[] {
  const pr = prefs[c.id];
  if (!pr || !pr.order) return c.blocks.slice();
  const set = new Set(c.blocks);
  const ord = pr.order.filter(b => set.has(b));
  for (const b of c.blocks) if (!ord.includes(b)) ord.push(b);
  return ord;
}

export function colorExcluded(c: MapColor, prefs: MaterialPrefs): Set<string> {
  const pr = prefs[c.id];
  return new Set(pr && pr.excl ? pr.excl : []);
}

/** The top non-excluded block for a colour, or null when the colour is fully excluded. */
export function chosenBlock(cid: number, prefs: MaterialPrefs): string | null {
  const c = colorById.get(cid); if (!c) return null;
  const excl = colorExcluded(c, prefs);
  for (const b of colorOrder(c, prefs)) if (!excl.has(b)) return b;
  return null;
}

export function enabledColors(prefs: MaterialPrefs): Set<number> {
  return new Set(COLORS.filter(c => chosenBlock(c.id, prefs) !== null).map(c => c.id));
}
