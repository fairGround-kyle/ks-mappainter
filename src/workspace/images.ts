import { REPO } from '../config';
import { $, collist } from '../dom';
import { guessMaps } from '../engine/fit';
import { project, SAMPLE_PRESET } from '../state/project-settings';
import { session } from '../state/session';
import { applySavedView, ui } from '../state/ui-settings';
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

/* ---- shared image library: the cloud adapter's, else the GitHub repo ---- */
const contentsUrl = (path: string) => `https://api.github.com/repos/${REPO.owner}/${REPO.name}/contents/${path}`;
const rawUrl = (path: string) => `https://raw.githubusercontent.com/${REPO.owner}/${REPO.name}/${REPO.branch}/${path}`;

export async function listRepoImages(): Promise<{ path: string; name: string }[]> {
  if (session.cloud?.images) return session.cloud.images.list();
  const r = await fetch(`${contentsUrl(REPO.dir)}?ref=${REPO.branch}`);
  if (r.status === 404) return [];
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const files: { type: string; path: string; name: string }[] = await r.json();
  return files.filter(f => f.type === 'file' && /\.(png|jpe?g|gif|webp|bmp)$/i.test(f.name));
}

export function loadRepoImage(path: string, mode: LoadMode, onLoaded?: () => void): void {
  const img = new Image(); img.crossOrigin = 'anonymous';
  img.onload = () => {
    project.imagePath = path; session.imageName = path.split('/').pop()!;
    loadFromSource(img, mode);
    onLoaded?.();
  };
  img.onerror = () => setWsStatus('Could not load shared image: ' + path);
  img.src = session.cloud?.images?.url(path) ?? rawUrl(path);
}

const blobToB64 = (blob: Blob) => new Promise<string>((res, rej) => {
  const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blob);
});

/** Add the just-loaded local image to the shared library, as the signed-in user. */
export async function publishImage(blob: Blob, fileName: string): Promise<void> {
  const library = session.cloud?.images;
  if (library) {
    try {
      const { path, name } = await library.upload(blob, fileName);
      project.imagePath = path; session.imageName = name;
      $('srcInfo').textContent = `Image: ${name}`;
    } catch (e: any) { setWsStatus('Publish failed: ' + e.message); }
    return;
  }
  const token = (localStorage.getItem('mcmp_gh_token') || '').trim(); // OAuth token from GitHub sign-in
  if (!token) { setWsStatus('Sign in with GitHub to publish.'); return; }
  const name = (fileName || 'image.png').replace(/[^\w.\-]+/g, '_');
  const api = contentsUrl(`${REPO.dir}/${encodeURIComponent(name)}`);
  const headers = { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' };
  setWsStatus('Publishing ' + name + '…');
  try {
    let sha: string | undefined; const g = await fetch(api + '?ref=' + REPO.branch, { headers }); if (g.ok) { sha = (await g.json()).sha; }
    const content = await blobToB64(blob);
    const res = await fetch(api, { method: 'PUT', headers, body: JSON.stringify({ message: 'Add map-art image ' + name, content, branch: REPO.branch, sha }) });
    if (!res.ok) { throw new Error('HTTP ' + res.status + ' ' + (await res.text()).slice(0, 140)); }
    project.imagePath = REPO.dir + '/' + name; session.imageName = name;
    $('srcInfo').textContent = `Image: ${project.imagePath}`;
  } catch (e: any) { setWsStatus('Publish failed: ' + e.message); }
}
