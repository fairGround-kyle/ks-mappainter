import { $, $input, collist } from '../dom';
import { chosenBlock } from '../engine/materials';
import { colorById, PALETTE } from '../engine/palette';
import { project } from '../state/project-settings';
import { ui } from '../state/ui-settings';
import { centerOn, keepSelectionInView } from '../viewport/navigation';
import { chunkId, raster } from '../viewport/raster';
import { scheduleRender } from '../viewport/render';
import { touchWorkspace } from '../workspace/autosave';
import { broadcastSel } from '../workspace/presence';
import { noteActivity } from './activity';
import { makeDraggable } from './draggable';

export function selectColumn(bx: number, by: number): void {
  const yTop = Math.floor((by + project.startY) / 16) * 16 - project.startY;
  ui.selected = { x: bx, y: yTop < 0 ? 0 : yTop };
  noteActivity();
  renderColumn(); scheduleRender(); broadcastSel();
}

export function renderColumn(): void {
  const { baseIdx, W, H } = raster;
  if (!ui.selected || !baseIdx) { collist.style.display = 'none'; return; }
  const { x, y } = ui.selected;
  const gx = x + project.startX, cx = chunkId(gx), cy = chunkId(y + project.startY);
  $('chTitle').textContent = 'Column';
  $('chDash').innerHTML =
    `<span class="lab">Chunk Col X</span><input class="val" id="dashCol" type="text" inputmode="numeric" value="${cx}">` +
    `<span class="lab">Chunk Row Z</span><input class="val" id="dashRow" type="text" inputmode="numeric" value="${cy}">` +
    `<span class="lab">Sect Col X</span><input class="val" id="dashSec" type="text" inputmode="numeric" value="${gx - cx * 16}">`;
  let html = '<div class="rhead"><span class="i">Z</span><span>block</span></div>';
  for (let r = 0; r < 16; r++) {
    const yy = y + r; if (yy >= H) break;
    const pi = baseIdx[yy * W + x];
    if (pi < 0) { html += `<div class="r"><span class="i">${r}</span><span class="g"></span><span class="k">—</span></div>`; continue; }
    const p = PALETTE[pi]; const block = chosenBlock(p.colorId, project.prefs) || colorById.get(p.colorId)!.name;
    const col = p.place === '▲' ? 'var(--up)' : 'var(--txt)';
    html += `<div class="r"><span class="i">${r}</span><span class="sw" style="background:${p.hex}"></span>` +
      `<span class="g" style="color:${p.hex}">${p.place}</span>` +
      `<span style="color:${col}">${block}</span></div>`;
  }
  $('chRows').innerHTML = html;
  collist.style.display = 'block';
}

export function applyColSize(): void { collist.style.setProperty('--cs', project.colSize.toFixed(2)); }

function navColumn(dir: string | undefined) {
  if (!ui.selected) return;
  let { x, y } = ui.selected;
  if (dir === 'left') x -= 1; else if (dir === 'right') x += 1;
  else if (dir === 'up') y -= 16; else if (dir === 'down') y += 16;
  if (x < 0 || x >= raster.W || y < 0 || y >= raster.H) return;
  ui.selected = { x, y };
  noteActivity();
  keepSelectionInView(); // move like a cursor; only pan when it would leave the safe area
  renderColumn(); scheduleRender(); broadcastSel();
}

/* editable dashboard: Chunk Col X / Chunk Row Z / Sect Col X */
// within range -> keep; wrong sign but magnitude valid (map is all one sign) -> flip; else null
function signFix(v: number, min: number, max: number) { if (v >= min && v <= max) return v; if (-v >= min && -v <= max) return -v; return null; }
function rejectEdit() {
  const d = $('chDash'); d.classList.add('reject'); setTimeout(() => d.classList.remove('reject'), 700);
  renderColumn();
}
function applyDashEdit() {
  if (!ui.selected) return;
  const { startX, startY } = project, { W, H } = raster;
  const col = parseInt($input('dashCol').value, 10), row = parseInt($input('dashRow').value, 10);
  const sc = Math.abs(parseInt($input('dashSec').value, 10)); // section index is always 0–15
  if (isNaN(col) || isNaN(row) || isNaN(sc)) return rejectEdit();
  const cc = signFix(col, chunkId(startX), chunkId(startX + W - 1));
  const cr = signFix(row, chunkId(startY), chunkId(startY + H - 1));
  if (cc === null || cr === null || sc > 15) return rejectEdit();
  const bx = cc * 16 + sc - startX, yTop = cr * 16 - startY;
  if (bx < 0 || bx >= W || yTop < 0 || yTop >= H) return rejectEdit();
  ui.selected = { x: bx, y: yTop }; noteActivity();
  centerOn(bx + 0.5, yTop + 8); renderColumn(); scheduleRender(); broadcastSel();
}
// defer past the browser's focus caret placement
const selectAllSoon = (el: HTMLInputElement) => { setTimeout(() => { try { el.select(); } catch { /* gone */ } }, 0); };

export function initColumnList(): void {
  $('chClose').addEventListener('click', () => { ui.selected = null; collist.style.display = 'none'; scheduleRender(); broadcastSel(); });
  collist.querySelectorAll<HTMLElement>('[data-nav]').forEach(btn => btn.addEventListener('click', () => navColumn(btn.dataset.nav)));

  const dash = $('chDash');
  dash.addEventListener('change', applyDashEdit);
  dash.addEventListener('focusin', e => { const t = e.target as HTMLInputElement; if (t.classList.contains('val')) selectAllSoon(t); });
  dash.addEventListener('keydown', e => {
    const t = e.target as HTMLInputElement;
    if (e.key !== 'Enter' || !t.classList.contains('val')) return;
    e.preventDefault();
    const order = ['dashCol', 'dashRow', 'dashSec'], nextId = order[order.indexOf(t.id) + 1];
    applyDashEdit(); // commit (rebuilds the inputs)
    const next = nextId && $input(nextId);
    if (next) { next.focus(); selectAllSoon(next); } else $input(t.id)?.blur();
  });

  $('colPlus').onclick = () => { project.colSize = Math.min(3, +(project.colSize + 0.15).toFixed(2)); applyColSize(); touchWorkspace(); };
  $('colMinus').onclick = () => { project.colSize = Math.max(0.6, +(project.colSize - 0.15).toFixed(2)); applyColSize(); touchWorkspace(); };
  makeDraggable(collist, $('colHead'));

  window.addEventListener('keydown', e => {
    if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement!.tagName)) return;
    if (!ui.selected) return;
    const map: Record<string, string> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
    if (map[e.key]) { e.preventDefault(); navColumn(map[e.key]); }
  });
}
