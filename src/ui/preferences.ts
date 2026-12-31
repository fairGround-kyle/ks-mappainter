import { $, $input, closest } from '../dom';
import { chosenBlock, colorExcluded, colorOrder, enabledColors, type MaterialPref } from '../engine/materials';
import { colorById, COLORS } from '../engine/palette';
import { project, savePrefs } from '../state/project-settings';
import { processImage } from '../viewport/process-image';
import { scheduleRender } from '../viewport/render';
import { touchWorkspace } from '../workspace/autosave';
import { renderColumn } from './column-list';
import { makeDraggable } from './draggable';
import { updateShop } from './shopping-list';

/* ===== block preferences modal ===== */
const openColors = new Set<number>();
/** Colours enabled as of the last refresh, to tell whether an edit needs a re-dither. */
let enabled = new Set<number>();

export function updatePrefStat(): void {
  enabled = enabledColors(project.prefs);
  $('prefStat').innerHTML = `<b>${enabled.size}</b> / ${COLORS.length} colours enabled`;
}

export function renderPrefs(): void {
  const q = ($input('prefSearch').value || '').toLowerCase();
  let html = '';
  for (const c of COLORS) {
    const hay = (c.name + ' ' + c.blocks.join(' ')).toLowerCase();
    if (q && !hay.includes(q)) continue;
    const order = colorOrder(c, project.prefs), excl = colorExcluded(c, project.prefs), chosen = chosenBlock(c.id, project.prefs);
    html += `<div class="cclr ${chosen ? '' : 'off'} ${openColors.has(c.id) ? 'open' : ''}" data-cid="${c.id}">` +
      `<div class="ch" data-toggle="${c.id}">` +
        `<span class="shades">${c.shades.map(s => `<span style="background:${s.hex}"></span>`).join('')}</span>` +
        `<span class="name">${c.name}</span>` +
        `<span class="pref ${chosen ? '' : 'none'}">${chosen ? ('▶ ' + chosen) : 'disabled'}</span>` +
        `<span class="meta">${order.length - excl.size}/${order.length} usable</span>` +
      `</div><div class="blocks">` +
        `<div class="crow"><button data-act="reset" data-cid="${c.id}">Reset</button>` +
          `<button data-act="enable" data-cid="${c.id}">Include all</button>` +
          `<button data-act="disable" data-cid="${c.id}">Exclude all</button></div>` +
        order.map((b, i) => {
          const ex = excl.has(b);
          return `<div class="brow ${ex ? 'excl' : ''}" draggable="true" data-cid="${c.id}" data-b="${b}">` +
            `<span class="grip" title="Drag to reorder">⠿</span><span class="rank">${i + 1}</span>` +
            `<span class="bn">${b}</span>` +
            (b === chosen ? `<span class="tag">USING</span>` : '') +
            `<button data-ex data-cid="${c.id}" data-b="${b}">${ex ? 'include' : 'exclude'}</button></div>`;
        }).join('') +
      `</div></div>`;
  }
  $('prefList').innerHTML = html || '<div class="hint" style="padding:20px">No colours match.</div>';
}

function prefsChanged() {
  savePrefs(project.prefs);
  const before = enabled;
  updatePrefStat(); renderPrefs();
  const setChanged = before.size !== enabled.size || [...enabled].some(id => !before.has(id));
  if (setChanged) processImage(); // re-dither: available colours changed
  else { updateShop(); renderColumn(); scheduleRender(); }
  touchWorkspace();
}
function editPref(cid: number, patch: MaterialPref) {
  project.prefs[cid] = { ...project.prefs[cid], ...patch }; prefsChanged();
}
function reorderBlock(cid: number, block: string, target: string, after: boolean) {
  if (block === target) return;
  const order = colorOrder(colorById.get(cid)!, project.prefs);
  const from = order.indexOf(block); if (from < 0) return;
  order.splice(from, 1);
  let ti = order.indexOf(target); if (ti < 0) ti = order.length;
  order.splice(after ? ti + 1 : ti, 0, block);
  editPref(cid, { order });
}
function toggleExcl(cid: number, b: string) {
  const excl = colorExcluded(colorById.get(cid)!, project.prefs);
  if (!excl.delete(b)) excl.add(b);
  editPref(cid, { excl: [...excl] });
}

export function initPreferences(): void {
  const overlay = $('overlay'), modal = $('modal'), list = $('prefList');
  $('prefsBtn').onclick = () => { renderPrefs(); overlay.classList.add('show'); };
  $('prefClose').onclick = () => overlay.classList.remove('show');
  overlay.onclick = e => { if (e.target === overlay) overlay.classList.remove('show'); };
  $('prefCollapse').onclick = () => {
    const collapsed = modal.classList.toggle('collapsed');
    overlay.classList.toggle('collapsed', collapsed);
    $('prefCollapse').textContent = collapsed ? '▸' : '▾';
    $('prefCollapse').title = collapsed ? 'Expand' : 'Collapse';
  };
  makeDraggable(modal, document.querySelector<HTMLElement>('.mhead')!);
  $('prefSearch').oninput = renderPrefs;
  $('prefResetAll').onclick = () => { if (confirm('Reset ALL block preferences to defaults?')) { project.prefs = {}; openColors.clear(); prefsChanged(); } };
  list.addEventListener('click', e => {
    const t = closest(e, 'button, .ch'); if (!t) return;
    if (t.classList.contains('ch')) {
      const cid = +t.dataset.toggle!;
      if (t.closest('.cclr')!.classList.toggle('open')) openColors.add(cid); else openColors.delete(cid);
      return;
    }
    const cid = +t.dataset.cid!;
    if (t.hasAttribute('data-ex')) toggleExcl(cid, t.dataset.b!);
    else if (t.dataset.act === 'reset') { delete project.prefs[cid]; prefsChanged(); }
    else if (t.dataset.act === 'enable') editPref(cid, { excl: [] });
    else if (t.dataset.act === 'disable') editPref(cid, { excl: colorById.get(cid)!.blocks.slice() });
  });
  initReorder(list);
}

/* drag-and-drop reordering of block rows, within one colour */
function initReorder(list: HTMLElement) {
  let drag: { row: HTMLElement; cid: number; block: string } | null = null;
  const clearDropMarks = () => list.querySelectorAll('.dropbefore,.dropafter').forEach(el => el.classList.remove('dropbefore', 'dropafter'));
  const isAfter = (e: DragEvent, row: HTMLElement) => { const r = row.getBoundingClientRect(); return (e.clientY - r.top) > r.height / 2; };
  list.addEventListener('dragstart', e => {
    const row = closest(e, '.brow'); if (!row) return;
    if (closest(e, 'button')) { e.preventDefault(); return; } // let buttons click normally
    drag = { row, cid: +row.dataset.cid!, block: row.dataset.b! };
    row.classList.add('dragging');
    e.dataTransfer!.effectAllowed = 'move';
    try { e.dataTransfer!.setData('text/plain', drag.block); } catch { /* unsupported */ }
  });
  list.addEventListener('dragend', () => { drag?.row.classList.remove('dragging'); clearDropMarks(); drag = null; });
  list.addEventListener('dragover', e => {
    if (!drag) return;
    const row = closest(e, '.brow');
    if (!row || +row.dataset.cid! !== drag.cid || row === drag.row) { clearDropMarks(); return; }
    e.preventDefault(); e.dataTransfer!.dropEffect = 'move';
    clearDropMarks(); row.classList.add(isAfter(e, row) ? 'dropafter' : 'dropbefore');
  });
  list.addEventListener('drop', e => {
    if (!drag) return;
    const row = closest(e, '.brow');
    if (!row || +row.dataset.cid! !== drag.cid) { clearDropMarks(); return; }
    e.preventDefault();
    const { cid, block } = drag, after = isAfter(e, row);
    drag = null; clearDropMarks();
    reorderBlock(cid, block, row.dataset.b!, after);
  });
}
