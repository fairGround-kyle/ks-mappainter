import { $, mini, miniCv } from '../dom';
import { project } from '../state/project-settings';
import { ui } from '../state/ui-settings';
import { updateShop } from '../ui/shopping-list';
import { touchWorkspace } from '../workspace/autosave';
import { raster } from './raster';
import { scheduleRender } from './render';

export function drawMini(): void {
  const { W, H, baseIdx } = raster, { mapsW, mapsH, done, skip } = project;
  mini.style.display = (ui.showMini && baseIdx) ? 'block' : 'none';
  if (!baseIdx) return;
  const maxS = 160, scale = Math.min(maxS / W, maxS / H);
  const cw = Math.max(1, Math.round(W * scale)), ch = Math.max(1, Math.round(H * scale));
  miniCv.width = cw; miniCv.height = ch;
  const m = miniCv.getContext('2d')!;
  m.imageSmoothingEnabled = false; m.drawImage(raster.base, 0, 0, cw, ch);
  // map grid + skip/done overlay
  const mw = cw / mapsW, mh = ch / mapsH;
  for (let my = 0; my < mapsH; my++) for (let mx = 0; mx < mapsW; mx++) {
    const k = mx + ',' + my;
    if (done.has(k)) {
      m.fillStyle = 'rgba(40,150,80,.45)'; m.fillRect(mx * mw, my * mh, mw, mh);
      m.strokeStyle = 'rgba(120,230,150,.95)'; m.lineWidth = Math.max(1, mw * 0.08); m.beginPath();
      m.moveTo(mx * mw + mw * 0.28, my * mh + mh * 0.52); m.lineTo(mx * mw + mw * 0.44, my * mh + mh * 0.70); m.lineTo(mx * mw + mw * 0.74, my * mh + mh * 0.32); m.stroke();
    } else if (skip.has(k)) {
      m.fillStyle = 'rgba(10,10,12,.7)'; m.fillRect(mx * mw, my * mh, mw, mh);
      m.strokeStyle = 'rgba(255,90,90,.8)'; m.lineWidth = 1; m.beginPath();
      m.moveTo(mx * mw, my * mh); m.lineTo((mx + 1) * mw, (my + 1) * mh); m.stroke();
    }
  }
  m.strokeStyle = 'rgba(79,157,255,.7)'; m.lineWidth = 1;
  for (let x = 0; x <= mapsW; x++) { m.beginPath(); m.moveTo(x * mw, 0); m.lineTo(x * mw, ch); m.stroke(); }
  for (let y = 0; y <= mapsH; y++) { m.beginPath(); m.moveTo(0, y * mh); m.lineTo(cw, y * mh); m.stroke(); }
  $('miniCap').textContent = `${done.size}/${mapsW * mapsH} done · ${skip.size} skipped — click: ✓ → ✗ → clear`;
}

export function initMinimap(): void {
  miniCv.addEventListener('click', e => {
    const { mapsW, mapsH, done, skip } = project;
    const r = miniCv.getBoundingClientRect();
    const mx = Math.floor((e.clientX - r.left) / (r.width / mapsW));
    const my = Math.floor((e.clientY - r.top) / (r.height / mapsH));
    if (mx < 0 || my < 0 || mx >= mapsW || my >= mapsH) return;
    const k = mx + ',' + my;
    // cycle: clear -> done -> skip -> clear
    if (done.has(k)) { done.delete(k); skip.add(k); }
    else if (skip.has(k)) { skip.delete(k); }
    else { done.add(k); }
    drawMini(); updateShop(); scheduleRender(); touchWorkspace();
  });
}
