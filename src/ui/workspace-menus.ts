import { $, $input, closest, main } from '../dom';
import { session } from '../state/session';
import { listRepoImages } from '../workspace/images';
import { loadFile, loadSharedImage, openWorkspace } from '../workspace/workspaces';
import { escapeLt } from './status';

/* title-bar workspace switcher */
function openWsMenu() {
  const m = $('wsMenu'), { wsList, wsId, cloud } = session;
  m.innerHTML = wsList.map(w =>
    `<button data-ws="${w.id}">${w.id === wsId ? '✓ ' : '\u2003'}${escapeLt(w.name || 'Untitled')}<span class="wscount" data-c="${w.id}"></span></button>`).join('')
    + (wsList.length ? '<div class="sep"></div>' : '')
    + `<button data-ws="__new__"><i>New workspace from image…</i></button>`;
  const r = $('wsTitle').getBoundingClientRect();
  m.style.left = Math.max(6, r.left) + 'px'; m.style.top = (r.bottom + 4) + 'px'; m.classList.add('show');
  // show who's currently in each workspace so people can join the same one
  if (cloud) wsList.forEach(w => cloud.live.peek(w.id).then(names => {
    const el = m.querySelector('.wscount[data-c="' + w.id + '"]');
    if (el && names.length) el.textContent = ' · 🟢 ' + names.slice(0, 3).join(', ') + (names.length > 3 ? (' +' + (names.length - 3)) : '');
  }));
}

/* "New from image" menu: upload a file, or pick a shared repo image */
async function openChooseMenu(anchor: HTMLElement) {
  const m = $('chooseMenu');
  const head = '<button data-upload="1">⬆ Upload a file…</button><div class="sep"></div>';
  const hint = (t: string) => `<div class="hint" style="padding:6px 10px">${t}</div>`;
  m.innerHTML = head + hint('Loading shared images…');
  try {
    const items = await listRepoImages();
    m.innerHTML = head + (items.length
      ? items.map(f => `<button data-path="${f.path}">🖼 ${f.name}</button>`).join('')
      : hint('No shared images yet.'));
  } catch { m.innerHTML = head + hint('List unavailable.'); }
  const r = anchor.getBoundingClientRect();
  m.style.left = Math.max(6, Math.min(window.innerWidth - 220, r.left)) + 'px'; m.style.top = (r.bottom + 4) + 'px';
  m.classList.add('show');
}

export function initWorkspaceMenus(): void {
  const wsTitle = $('wsTitle'), wsMenu = $('wsMenu'), chooseMenu = $('chooseMenu'), fileInput = $input('fileInput');
  wsTitle.onclick = e => { e.stopPropagation(); if (wsMenu.classList.contains('show')) { wsMenu.classList.remove('show'); return; } openWsMenu(); };
  wsMenu.addEventListener('click', e => {
    e.stopPropagation();
    const b = closest(e, 'button[data-ws]'); if (!b) return;
    wsMenu.classList.remove('show');
    if (b.dataset.ws === '__new__') openChooseMenu(wsTitle);
    else openWorkspace(b.dataset.ws!);
  });
  document.addEventListener('click', e => { if (!closest(e, '#wsMenu,#wsTitle')) wsMenu.classList.remove('show'); });

  chooseMenu.addEventListener('click', e => {
    e.stopPropagation();
    if (closest(e, 'button[data-upload]')) { chooseMenu.classList.remove('show'); fileInput.click(); return; }
    const b = closest(e, 'button[data-path]'); if (!b) return;
    chooseMenu.classList.remove('show');
    loadSharedImage(b.dataset.path!);
  });
  document.addEventListener('click', e => { if (!closest(e, '#chooseMenu')) chooseMenu.classList.remove('show'); });

  fileInput.onchange = () => loadFile(fileInput.files![0]);
  (['dragenter', 'dragover'] as const).forEach(ev => main.addEventListener(ev, e => { e.preventDefault(); main.classList.add('dragover'); }));
  (['dragleave', 'drop'] as const).forEach(ev => main.addEventListener(ev, e => {
    e.preventDefault();
    if (ev === 'dragleave' && e.relatedTarget && main.contains(e.relatedTarget as Node)) return;
    main.classList.remove('dragover');
  }));
  main.addEventListener('drop', e => loadFile(e.dataTransfer!.files[0]));
}
