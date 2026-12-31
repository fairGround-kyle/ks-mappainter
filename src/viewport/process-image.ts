import { dither } from '../engine/dither';
import { fitRect } from '../engine/fit';
import { createMatcher } from '../engine/matcher';
import { enabledColors } from '../engine/materials';
import { project } from '../state/project-settings';
import { session } from '../state/session';
import { updateShop } from '../ui/shopping-list';
import { drawMini } from './minimap';
import { buildTint, raster } from './raster';
import { scheduleRender } from './render';

/** Re-dither the source image under the current project settings and refresh everything drawn from it. */
export function processImage(): void {
  const enabled = enabledColors(project.prefs), src = session.srcImage;
  const W = raster.W = project.mapsW * 128, H = raster.H = project.mapsH * 128;
  raster.base.width = W; raster.base.height = H;
  raster.tint.width = W; raster.tint.height = H;

  if (!src || enabled.size === 0) { raster.baseIdx = null; buildTint(); updateShop(); scheduleRender(); return; }

  const tmp = document.createElement('canvas'); tmp.width = W; tmp.height = H;
  const tctx = tmp.getContext('2d', { willReadFrequently: true })!;
  tctx.imageSmoothingEnabled = true; tctx.imageSmoothingQuality = 'high';
  const fr = fitRect(src.width, src.height, W, H, project.fit);
  tctx.drawImage(src, fr.dx, fr.dy, fr.dw, fr.dh);

  const { index, rgba } = dither(tctx.getImageData(0, 0, W, H).data, W, H, project.algo, createMatcher(enabled));
  raster.baseIdx = index;
  raster.base.getContext('2d')!.putImageData(new ImageData(rgba, W, H), 0, 0);
  buildTint(); updateShop(); drawMini(); scheduleRender();
}
