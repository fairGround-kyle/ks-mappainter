import { $, collist } from '../dom';
import { guessMaps } from '../engine/fit';
import { project, SAMPLE_PRESET } from '../state/project-settings';
import { session } from '../state/session';
import { applySavedView, ui } from '../state/ui-settings';
import type { SharedImage } from '../storage/types';
import { renderColumn } from '../ui/column-list';
import { updateBmBtn } from '../ui/column-menus';
import { syncProjectInputs } from '../ui/controls';
import { setWsStatus } from '../ui/status';
import { fitToScreen, setZoom } from '../viewport/navigation';
import { processImage } from '../viewport/process-image';
import { scheduleRender } from '../viewport/render';

/**
 * How to set the project up around a newly loaded image:
 *  - new:    size the map from the image, clear progress, fit to screen
 *  - sample: like new, then the original app's exact settings (SAMPLE_PRESET)
 *  - keep:   the open workspace's image; keep its settings. The first one after opening gets the remembered
 *            view, or is fitted to the screen. A later one leaves the view alone.
 */
export type LoadMode = 'new' | 'sample' | 'keep';

/** Counts image loads, and openings and closings of a workspace. Each makes the loads before it out of date. */
let latest = 0;
/** The shared image on its way, so that a workspace update which arrives meanwhile does not load it twice. */
let loading = '';
export const isLoadingImage = (path: string) => loading === path;
/** Whatever image is on its way must not be shown any more. */
export function cancelImageLoad(): void { latest++; loading = ''; }
/** For asking later whether anything has replaced or cancelled what is loading, or shown, now. */
export function imageTurn(): () => boolean {
  const turn = latest;
  return () => turn === latest;
}

/** Give a workspace that was just opened its remembered view. Returns false if there is none to restore. */
export function restoreView(): boolean {
  const view = session.pendingView;
  session.pendingView = null; session.fitOnOpen = false;
  if (!view) return false;
  applySavedView(ui, view); setZoom(ui.zoom); renderColumn(); scheduleRender();
  return true;
}

export function loadFromSource(img: HTMLImageElement, mode: LoadMode): void {
  cancelImageLoad();
  session.srcImage = img;
  if (mode !== 'keep') {
    project.mapsW = guessMaps(img.width); project.mapsH = guessMaps(img.height);
    project.skip.clear(); project.done.clear();
    ui.selected = null; ui.bookmark = null; updateBmBtn(); collist.style.display = 'none';
    if (mode === 'sample') Object.assign(project, SAMPLE_PRESET.project);
    syncProjectInputs();
  }
  $('srcInfo').textContent = `Source ${img.width}×${img.height}px` + (project.imagePath ? ` · ${project.imagePath}` : '');
  $('drop').classList.add('hide');
  processImage();
  if (mode === 'sample') {
    Object.assign(ui, SAMPLE_PRESET.ui); setZoom(ui.zoom);
    scheduleRender();
  } else {
    const fit = mode === 'new' || session.fitOnOpen;
    if (!restoreView() && fit) setTimeout(fitToScreen, 0);
  }
}

/* ---- shared image library: the cloud adapter's. Local mode has none. ---- */
export const listRepoImages = async (): Promise<SharedImage[]> => session.cloud?.images.list() ?? [];

export function loadRepoImage(path: string, mode: LoadMode, onLoaded?: () => void): void {
  cancelImageLoad();
  const failed = () => setWsStatus('Could not load shared image: ' + path);
  const url = session.cloud?.images.url(path);
  if (!url) { failed(); return; }
  const wanted = imageTurn();
  const img = new Image(); img.crossOrigin = 'anonymous';
  img.onload = () => {
    if (!wanted()) return;
    project.imagePath = path; session.imageName = path.split('/').pop()!;
    loadFromSource(img, mode);
    onLoaded?.();
  };
  img.onerror = () => { if (wanted()) { cancelImageLoad(); failed(); } };
  loading = path;
  img.src = url;
}

/** Add the just-loaded local image to the shared library, as the signed-in user. */
export async function publishImage(blob: Blob, fileName: string): Promise<void> {
  if (!session.cloud) return;
  const stillShown = imageTurn();
  try {
    const { path, name } = await session.cloud.images.upload(blob, fileName);
    if (!stillShown()) return;
    project.imagePath = path; session.imageName = name;
    $('srcInfo').textContent = `Image: ${name}`;
  } catch (e: any) { setWsStatus('Publish failed: ' + e.message); }
}
