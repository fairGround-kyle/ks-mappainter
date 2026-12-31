import { expect, it } from 'vitest';
import { dither } from '../src/engine/dither';
import { fitRect, guessMaps } from '../src/engine/fit';
import { createMatcher } from '../src/engine/matcher';
import { enabledColors } from '../src/engine/materials';
import { SAMPLE_PRESET } from '../src/state/project-settings';
import { sampleImage, sha256 } from './fixtures';

it('keeps the original sample settings: 12×6 maps, zoom 8, nearest-match, world origin -26176/6208', () => {
  const img = sampleImage();
  expect([guessMaps(img.width), guessMaps(img.height)]).toEqual([12, 6]);
  expect(SAMPLE_PRESET).toEqual({
    project: { fit: 'stretch', algo: 'none', startX: -26176, startY: 6208 },
    ui: { zoom: 8, panX: 0, panY: 0 },
  });
});

it('reproduces the sample pixel for pixel', () => {
  const img = sampleImage(), W = 12 * 128, H = 6 * 128;
  // 1:1, so the canvas draw is the identity and the PNG's own pixels are the engine's input
  expect(fitRect(img.width, img.height, W, H, SAMPLE_PRESET.project.fit)).toEqual({ dx: 0, dy: 0, dw: img.width, dh: img.height });
  const out = dither(img.data, W, H, SAMPLE_PRESET.project.algo, createMatcher(enabledColors({})));
  expect(Buffer.compare(Buffer.from(out.rgba.buffer), img.data)).toBe(0);
  // palette indices (which carry ▲/■/▼) as produced by the pre-modularization index.html (bb1727e)
  expect(sha256(out.index)).toBe('d070e0cceada89764d24a952a1695a0d78976d838ac3072c74b51358c568c45a');
});
