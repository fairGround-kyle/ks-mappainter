import { main, popup } from '../dom';
import { chosenBlock, colorExcluded, colorOrder } from '../engine/materials';
import { colorById, PALETTE, PLACE_NAME } from '../engine/palette';
import { project } from '../state/project-settings';
import { chunkId, raster } from '../viewport/raster';

export const hidePopup = () => { popup.style.display = 'none'; };

/** Tooltip for the block under the cursor. */
export function showPopup(e: MouseEvent, bx: number, by: number): void {
  const pi = raster.baseIdx![by * raster.W + bx]; if (pi < 0) { hidePopup(); return; }
  const p = PALETTE[pi];
  const cid = p.colorId, c = colorById.get(cid)!, block = chosenBlock(cid, project.prefs) || '(disabled)';
  const gx = bx + project.startX, gy = by + project.startY;
  const cx = chunkId(gx), cy = chunkId(gy);
  popup.innerHTML =
    `<div><span class="glyph" style="color:${p.hex}">${p.place}</span><b>${block}</b></div>` +
    `<div class="k">${c.name} · ${PLACE_NAME[p.place]}</div>` +
    `<div class="k">block (${bx}, ${by}) · world [${gx}, ${gy}]</div>` +
    `<div class="k">chunk (${cx}, ${cy}) · in-chunk [${gx - cx * 16}, ${gy - cy * 16}]</div>` +
    altsHtml(cid);
  popup.style.borderColor = p.hex;
  const r = main.getBoundingClientRect();
  let lx = e.clientX - r.left + 14, ly = e.clientY - r.top + 14;
  popup.style.display = 'block';
  if (lx + popup.offsetWidth > r.width) lx = e.clientX - r.left - popup.offsetWidth - 14;
  if (ly + popup.offsetHeight > r.height) ly = e.clientY - r.top - popup.offsetHeight - 14;
  popup.style.left = lx + 'px'; popup.style.top = ly + 'px';
}

function altsHtml(cid: number): string {
  const c = colorById.get(cid)!; const excl = colorExcluded(c, project.prefs); const chosen = chosenBlock(cid, project.prefs);
  const others = colorOrder(c, project.prefs).filter(b => b !== chosen);
  if (!others.length) return '';
  const items = others.map(b => excl.has(b) ? `<s class="k">${b}</s>` : b).join(', ');
  return `<div style="margin-top:5px"><span class="k">alts:</span> ${items}</div>`;
}
