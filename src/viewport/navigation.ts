import { $input, collist, view } from '../dom';
import { ui } from '../state/ui-settings';
import { raster } from './raster';
import { scheduleRender } from './render';

/** Set the zoom level, keeping the slider in step. */
export function setZoom(z: number): void { ui.zoom = z; $input('zoom').value = String(z); }

export function fitToScreen(): void {
  if (!raster.baseIdx) return;
  const r = view.getBoundingClientRect();
  const pad = 40;
  setZoom(Math.max(1, Math.min(32, Math.floor(Math.min((r.width - pad) / raster.W, (r.height - pad) / raster.H)))));
  ui.panX = (r.width - raster.W * ui.zoom) / 2;
  ui.panY = (r.height - raster.H * ui.zoom) / 2;
  scheduleRender();
}

export function centerOn(bx: number, by: number): void {
  const r = view.getBoundingClientRect();
  ui.panX = r.width / 2 - bx * ui.zoom;
  ui.panY = r.height / 2 - by * ui.zoom;
}

/**
 * Pan only enough to keep the selected column inside the viewport and clear of the
 * column-list popup (plus its ~shadow margin); otherwise leave the map put.
 */
export function keepSelectionInView(): void {
  if (!ui.selected) return;
  const r = view.getBoundingClientRect(), vw = r.width, vh = r.height, z = ui.zoom, M = 26;
  const colH = Math.min(16, raster.H - ui.selected.y);
  const L = ui.panX + ui.selected.x * z - M, R = ui.panX + (ui.selected.x + 1) * z + M;
  const T = ui.panY + ui.selected.y * z - M, B = ui.panY + (ui.selected.y + colH) * z + M;
  let dx = 0, dy = 0;
  if (L < 0) dx = -L; else if (R > vw) dx = vw - R;
  if (T < 0) dy = -T; else if (B > vh) dy = vh - B;
  // avoid hiding behind the column-list popup (expanded by the shadow margin)
  if (getComputedStyle(collist).display !== 'none') {
    const cr = collist.getBoundingClientRect();
    const oL = cr.left - r.left - M, oR = cr.right - r.left + M, oT = cr.top - r.top - M, oB = cr.bottom - r.top + M;
    const sL = L + dx, sR = R + dx, sT = T + dy, sB = B + dy;
    if (sR > oL && sL < oR && sB > oT && sT < oB) { // selection would sit under the popup
      const pushLeft = oL - sR, pushRight = oR - sL; // shift to clear one side, staying on-screen
      const canLeft = (sL + pushLeft) >= 0, canRight = (sR + pushRight) <= vw;
      if (canLeft && (!canRight || Math.abs(pushLeft) <= Math.abs(pushRight))) dx += pushLeft;
      else if (canRight) dx += pushRight; // else popup too wide to clear — leave it
    }
  }
  ui.panX += dx; ui.panY += dy; // render() then clamps to map bounds
}
