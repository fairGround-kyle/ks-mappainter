import { rgb2lab } from './color';
import { PALETTE } from './palette';

export type Matcher = (r: number, g: number, b: number) => number;

/**
 * Nearest palette index by squared CIELAB distance, among the enabled colours only.
 * Returns -1 when nothing is enabled. Each matcher memoizes its own lookups.
 */
export function createMatcher(enabled: ReadonlySet<number>): Matcher {
  const cache = new Map<number, number>();
  return (r, g, b) => {
    const key = ((r << 16) | (g << 8) | b) >>> 0;
    const c = cache.get(key);
    if (c !== undefined) return c;
    const [L, A, B] = rgb2lab(r, g, b);
    let best = -1, bd = Infinity;
    for (let i = 0; i < PALETTE.length; i++) {
      const p = PALETTE[i];
      if (!enabled.has(p.colorId)) continue;
      const dl = L - p.L, da = A - p.A, db = B - p.B;
      const d = dl * dl + da * da + db * db;
      if (d < bd) { bd = d; best = i; }
    }
    cache.set(key, best);
    return best;
  };
}
