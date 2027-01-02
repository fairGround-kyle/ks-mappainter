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
 *  - keep:   the open workspace's image; keep its settings and restore the remembered view
 */
export type LoadMode = 'new' | 'sample' | 'keep';

export function loadFromSource(img: HTMLImageElement, mode: LoadMode): void {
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
  } else if (mode === 'keep' && session.pendingView) {
    applySavedView(ui, session.pendingView); session.pendingView = null; // restore remembered view
    setZoom(ui.zoom); renderColumn(); scheduleRender();
  } else {
    setTimeout(fitToScreen, 0);
  }
}

/* ---- shared image library: the cloud adapter's. Local mode has none. ---- */
export const listRepoImages = async (): Promise<SharedImage[]> => session.cloud?.images.list() ?? [];

/** The shared image on its way, so that a workspace update which arrives meanwhile does not load it twice. */
let loading = '';
export const isLoadingImage = (path: string) => loading === path;

export function loadRepoImage(path: string, mode: LoadMode, onLoaded?: () => void): void {
  const failed = () => setWsStatus('Could not load shared image: ' + path);
  const url = session.cloud?.images.url(path);
  if (!url) { failed(); return; }
  const done = () => { if (loading === path) loading = ''; };
  const img = new Image(); img.crossOrigin = 'anonymous';
  img.onload = () => {
    done();
    project.imagePath = path; session.imageName = path.split('/').pop()!;
    loadFromSource(img, mode);
    onLoaded?.();
  };
  img.onerror = () => { done(); failed(); };
  loading = path;
  img.src = url;
}

/** Add the just-loaded local image to the shared library, as the signed-in user. */
export async function publishImage(blob: Blob, fileName: string): Promise<void> {
  if (!session.cloud) return;
  try {
    const { path, name } = await session.cloud.images.upload(blob, fileName);
    project.imagePath = path; session.imageName = name;
    $('srcInfo').textContent = `Image: ${name}`;
  } catch (e: any) { setWsStatus('Publish failed: ' + e.message); }
}
