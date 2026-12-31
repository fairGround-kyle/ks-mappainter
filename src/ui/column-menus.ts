import { $, closest } from '../dom';
import { userColor } from '../state/identity';
import { project } from '../state/project-settings';
import { session } from '../state/session';
import { setTeleportY, ui } from '../state/ui-settings';
import { centerOn } from '../viewport/navigation';
import { scheduleRender } from '../viewport/render';
import { broadcastSel } from '../workspace/presence';
import { noteBookmark, noteProfile } from '../workspace/profile-sync';
import { renderColumn } from './column-list';
import { setWsStatus } from './status';

/* ---- corner pop-up menus on the column pad: bookmark, teleport ---- */
function closeMenus() { document.querySelectorAll('.popmenu.show').forEach(m => m.classList.remove('show')); }
function showMenu(menu: HTMLElement, btn: HTMLElement) {
  closeMenus(); menu.classList.add('show');
  const r = btn.getBoundingClientRect(), mw = menu.offsetWidth, mh = menu.offsetHeight;
  let left = r.left, top = r.bottom + 4;
  if (left + mw > window.innerWidth - 6) left = window.innerWidth - 6 - mw;
  if (top + mh > window.innerHeight - 6) top = r.top - 4 - mh;
  menu.style.left = Math.max(6, left) + 'px'; menu.style.top = Math.max(6, top) + 'px';
}

export function updateBmBtn(): void {
  const btn = $('bmBtn'), on = !!ui.bookmark, c = userColor();
  btn.classList.toggle('active', on);
  btn.style.background = on ? c : ''; btn.style.borderColor = on ? c : '';
  btn.title = on ? 'Bookmarked — menu' : 'Bookmark column';
}

function initBookmark() {
  const menu = $('bmMenu');
  $('bmBtn').onclick = e => {
    e.stopPropagation();
    menu.querySelector<HTMLButtonElement>('[data-bm=set]')!.disabled = !ui.selected;
    menu.querySelector<HTMLButtonElement>('[data-bm=return]')!.disabled = !ui.bookmark;
    menu.querySelector<HTMLButtonElement>('[data-bm=clear]')!.disabled = !ui.bookmark;
    showMenu(menu, $('bmBtn'));
  };
  menu.addEventListener('click', e => {
    const b = closest<HTMLButtonElement>(e, 'button'); if (!b || b.disabled) return;
    if (b.dataset.bm === 'set') { if (ui.selected) { ui.bookmark = { ...ui.selected }; noteBookmark(session.wsId, ui.bookmark); setWsStatus('Column bookmarked.'); } }
    else if (b.dataset.bm === 'return') { if (ui.bookmark) { ui.selected = { ...ui.bookmark }; centerOn(ui.bookmark.x + 0.5, ui.bookmark.y + 8); renderColumn(); broadcastSel(); } }
    else if (b.dataset.bm === 'clear') { ui.bookmark = null; noteBookmark(session.wsId, null); setWsStatus('Bookmark cleared.'); }
    closeMenus(); updateBmBtn(); scheduleRender();
  });
}

function saveY(y: string) { setTeleportY(ui, y); noteProfile('teleportY', y); }

function askY(def: string): string | null {
  const v = prompt('Y level (elevation) for /tp:', def); if (v === null) return null;
  const n = parseInt(v, 10); return String(isNaN(n) ? def : n);
}
function copyText(t: string) {
  const ok = () => setWsStatus('Copied: ' + t);
  if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(t).then(ok, () => fallbackCopy(t, ok)); }
  else fallbackCopy(t, ok);
}
function fallbackCopy(t: string, ok: () => void) {
  const ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); ok(); } catch { setWsStatus('Copy manually: ' + t); }
  ta.remove();
}
function initTeleport() {
  $('tpBtn').onclick = e => { e.stopPropagation(); showMenu($('tpMenu'), $('tpBtn')); };
  $('tpMenu').addEventListener('click', e => {
    const b = closest(e, 'button'); if (!b) return; closeMenus();
    if (b.dataset.tp === 'sety') { const y = askY(ui.teleportY || '75'); if (y !== null) { saveY(y); setWsStatus('Y level set to ' + y + '.'); } return; }
    if (b.dataset.tp === 'copy') {
      if (!ui.selected) { setWsStatus('Select a column first.'); return; }
      if (ui.teleportY == null) { const y = askY('75'); if (y === null) return; saveY(y); }
      const wx = ui.selected.x + project.startX, wz = ui.selected.y + project.startY;
      copyText(`/tp ${wx} ${ui.teleportY} ${wz}`);
    }
  });
}

export function initColumnMenus(): void {
  document.addEventListener('click', e => { if (!closest(e, '.popmenu,#bmBtn,#tpBtn')) closeMenus(); });
  initBookmark();
  initTeleport();
}
