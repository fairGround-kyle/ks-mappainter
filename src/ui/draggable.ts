/** Let `handle` drag `el` around the window. */
export function makeDraggable(el: HTMLElement, handle: HTMLElement): void {
  handle.addEventListener('pointerdown', e => {
    if ((e.target as Element).closest('button,input,select,textarea,.x')) return;
    const r = el.getBoundingClientRect();
    el.style.position = 'fixed'; el.style.margin = '0';
    el.style.left = r.left + 'px'; el.style.top = r.top + 'px';
    el.style.right = 'auto'; el.style.bottom = 'auto';
    const ox = e.clientX - r.left, oy = e.clientY - r.top;
    handle.setPointerCapture(e.pointerId);
    const mv = (ev: PointerEvent) => {
      const nx = Math.max(0, Math.min(window.innerWidth - Math.min(el.offsetWidth, 80), ev.clientX - ox));
      const ny = Math.max(0, Math.min(window.innerHeight - 30, ev.clientY - oy));
      el.style.left = nx + 'px'; el.style.top = ny + 'px';
    };
    const up = () => { handle.releasePointerCapture(e.pointerId); handle.removeEventListener('pointermove', mv); handle.removeEventListener('pointerup', up); };
    handle.addEventListener('pointermove', mv); handle.addEventListener('pointerup', up);
  });
}
