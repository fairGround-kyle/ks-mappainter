import { view } from '../dom';
import { ui } from '../state/ui-settings';
import { noteActivity } from '../ui/activity';
import { hidePopup, showPopup } from '../ui/block-popup';
import { selectColumn } from '../ui/column-list';
import { setZoom } from './navigation';
import { inBounds, raster } from './raster';
import { scheduleRender } from './render';

function screenToBlock(clientX: number, clientY: number) {
  const r = view.getBoundingClientRect();
  return {
    bx: Math.floor((clientX - r.left - ui.panX) / ui.zoom),
    by: Math.floor((clientY - r.top - ui.panY) / ui.zoom),
  };
}

/** Mouse: drag/scroll to pan, ctrl-scroll to zoom, hover to inspect, click to select. */
export function initInteraction(): void {
  let drag: { x0: number; y0: number; px: number; py: number; moved: boolean } | null = null;
  view.addEventListener('mousedown', e => {
    if (e.button !== 0) return;
    drag = { x0: e.clientX, y0: e.clientY, px: ui.panX, py: ui.panY, moved: false };
  });
  ['pointerdown', 'wheel'].forEach(ev => view.addEventListener(ev, noteActivity, { passive: true }));
  window.addEventListener('mousemove', e => {
    if (drag) {
      const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
      if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
      if (drag.moved) { ui.panX = drag.px + dx; ui.panY = drag.py + dy; view.classList.add('panning'); scheduleRender(); hidePopup(); }
      return;
    }
    if (!raster.baseIdx) return;
    const { bx, by } = screenToBlock(e.clientX, e.clientY);
    if (!inBounds(bx, by)) { hidePopup(); return; }
    showPopup(e, bx, by);
  });
  window.addEventListener('mouseup', e => {
    if (!drag) return;
    const wasClick = !drag.moved; drag = null; view.classList.remove('panning');
    if (wasClick && raster.baseIdx) {
      const { bx, by } = screenToBlock(e.clientX, e.clientY);
      if (inBounds(bx, by)) selectColumn(bx, by);
    }
  });
  view.addEventListener('mouseleave', hidePopup);
  view.addEventListener('wheel', e => {
    if (!raster.baseIdx) return;
    e.preventDefault();
    const k = e.deltaMode === 1 ? 16 : (e.deltaMode === 2 ? view.clientHeight : 1);
    if (e.ctrlKey || e.metaKey) {
      // ctrl/⌘ + wheel = zoom toward cursor
      const r = view.getBoundingClientRect();
      const mx = e.clientX - r.left, my = e.clientY - r.top;
      const bx = (mx - ui.panX) / ui.zoom, by = (my - ui.panY) / ui.zoom;
      const nz = Math.max(1, Math.min(32, ui.zoom + (e.deltaY < 0 ? 1 : -1) * Math.max(1, Math.round(ui.zoom * 0.15))));
      if (nz === ui.zoom) return;
      setZoom(nz);
      ui.panX = mx - bx * nz; ui.panY = my - by * nz;
    } else if (e.shiftKey) {
      // shift + wheel = horizontal pan
      ui.panX -= (e.deltaX !== 0 ? e.deltaX : e.deltaY) * k;
    } else {
      // wheel = pan (vertical, plus horizontal on trackpads)
      ui.panX -= e.deltaX * k; ui.panY -= e.deltaY * k;
    }
    scheduleRender();
  }, { passive: false });
}
