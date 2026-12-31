import { $, $input, $select, view } from '../dom';
import type { DitherAlgo } from '../engine/dither';
import type { FitMode } from '../engine/fit';
import { project } from '../state/project-settings';
import { ui } from '../state/ui-settings';
import { drawMini } from '../viewport/minimap';
import { fitToScreen } from '../viewport/navigation';
import { processImage } from '../viewport/process-image';
import { buildTint, chunkId, raster } from '../viewport/raster';
import { scheduleRender } from '../viewport/render';
import { touchWorkspace } from '../workspace/autosave';
import { renderColumn } from './column-list';

/** Show the project's settings in the sidebar inputs. */
export function syncProjectInputs(): void {
  $input('mapsW').value = String(project.mapsW); $input('mapsH').value = String(project.mapsH);
  $select('fit').value = project.fit; $select('algo').value = project.algo;
  $input('startX').value = String(project.startX); $input('startY').value = String(project.startY);
  updateChunk();
}

export function updateChunk(): void {
  $('chunkInfo').innerHTML = `Top-left chunk: <b>(${chunkId(project.startX)}, ${chunkId(project.startY)})</b>`;
}

function initProjectControls() {
  for (const key of ['mapsW', 'mapsH'] as const) $(key).onchange = () => {
    const v = parseInt($input(key).value, 10);
    project[key] = isNaN(v) ? 1 : Math.max(1, Math.min(32, v));
    $input(key).value = String(project[key]);
    processImage(); fitToScreen(); touchWorkspace();
  };
  $('fit').onchange = () => { project.fit = $select('fit').value as FitMode; processImage(); touchWorkspace(); };
  $('algo').onchange = () => { project.algo = $select('algo').value as DitherAlgo; processImage(); touchWorkspace(); };
  $('startX').onchange = $('startY').onchange = () => {
    project.startX = parseInt($input('startX').value, 10) || 0; project.startY = parseInt($input('startY').value, 10) || 0;
    updateChunk(); renderColumn(); touchWorkspace();
  };
}

function initDisplayControls() {
  $('fitView').onclick = fitToScreen;
  $('zoom').oninput = () => {
    const r = view.getBoundingClientRect();
    const cx = (r.width / 2 - ui.panX) / ui.zoom, cy = (r.height / 2 - ui.panY) / ui.zoom;
    ui.zoom = parseInt($input('zoom').value, 10);
    ui.panX = r.width / 2 - cx * ui.zoom; ui.panY = r.height / 2 - cy * ui.zoom;
    scheduleRender();
  };
  const bindToggle = (key: 'hlUp' | 'hlFlat' | 'hlDown' | 'showSym' | 'showMini', after: () => void) => {
    $(key).onchange = () => { ui[key] = $input(key).checked; after(); };
  };
  const retint = () => { buildTint(); scheduleRender(); };
  bindToggle('hlUp', retint);
  bindToggle('hlFlat', retint);
  bindToggle('hlDown', retint);
  bindToggle('showSym', scheduleRender);
  bindToggle('showMini', drawMini);
}

function initLayout() {
  document.querySelectorAll<HTMLElement>('.sec[data-sec] > .head, .subsec > .subhead')
    .forEach(h => { h.onclick = () => h.parentElement!.classList.toggle('collapsed'); });
  $('sidebarToggle').onclick = () => {
    ui.sidebarCollapsed = !ui.sidebarCollapsed;
    document.querySelector('.app')!.classList.toggle('sidebar-collapsed', ui.sidebarCollapsed);
    scheduleRender();
  };
}

function initExport() {
  const download = (canvas: HTMLCanvasElement, name: string) => canvas.toBlob(b => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(b!); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
  $('expPng').onclick = () => { if (raster.baseIdx) download(raster.base, 'mcmap-dithered.png'); };
  $('expView').onclick = () => { if (raster.baseIdx) download(view, 'mcmap-view.png'); };
}

export function initControls(): void {
  initProjectControls(); initDisplayControls(); initLayout(); initExport();
}
