import { $ } from '../dom';
import { chosenBlock } from '../engine/materials';
import { colorById, PALETTE } from '../engine/palette';
import { project } from '../state/project-settings';
import { raster } from '../viewport/raster';

/** Blocks needed per colour, most first, leaving out skipped maps. */
export function updateShop(): void {
  const box = $('shop'), { baseIdx, W } = raster;
  if (!baseIdx) { box.innerHTML = '<div class="hint">Load an image.</div>'; return; }
  const counts = new Map<number, number>(); let total = 0; // keyed by colorId
  for (let i = 0; i < baseIdx.length; i++) {
    const pi = baseIdx[i]; if (pi < 0) continue;
    const x = i % W, y = (i / W) | 0;
    if (project.skip.has(((x / 128) | 0) + ',' + ((y / 128) | 0))) continue;
    const cid = PALETTE[pi].colorId;
    counts.set(cid, (counts.get(cid) || 0) + 1); total++;
  }
  const arr = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  if (!arr.length) { box.innerHTML = '<div class="hint">All maps skipped.</div>'; return; }
  let html = '';
  for (const [cid, n] of arr) {
    const c = colorById.get(cid)!; const block = chosenBlock(cid, project.prefs) || c.name;
    html += `<div class="item"><span class="sw" style="background:${c.shades[1].hex}"></span>` +
      `<span class="n">${block}<br><span class="k" style="font-size:10px">${c.name}</span></span>` +
      `<span class="c">${n.toLocaleString()}</span></div>`;
  }
  const stacks = Math.ceil(total / 64);
  html += `<div class="tot"><b>${total.toLocaleString()}</b> blocks · ~${stacks.toLocaleString()} stacks · ${arr.length} colours</div>`;
  box.innerHTML = html;
}
