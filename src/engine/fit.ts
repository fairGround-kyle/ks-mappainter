export type FitMode = 'contain' | 'cover' | 'stretch';

/** Where to draw an sw×sh source inside a dw×dh destination. */
export function fitRect(sw: number, sh: number, dw: number, dh: number, mode: FitMode) {
  if (mode === 'stretch') return { dx: 0, dy: 0, dw, dh };
  const sr = sw / sh, dr = dw / dh; let w: number, h: number;
  if (mode === 'cover') { if (sr > dr) { h = dh; w = dh * sr; } else { w = dw; h = dw / sr; } }
  else { if (sr > dr) { w = dw; h = dw / sr; } else { h = dh; w = dh * sr; } } // contain
  return { dx: (dw - w) / 2, dy: (dh - h) / 2, dw: w, dh: h };
}

/** Snap a source size to whole 128×128 maps, 1–32 each way (exact for multiples of 128). */
export const guessMaps = (px: number) => Math.max(1, Math.min(32, Math.round(px / 128)));
