import { $ } from '../dom';
import { applyWorkspaceDocument, project, savePrefs } from '../state/project-settings';
import { canWrite, ownerKey, session, signInChoices } from '../state/session';
import { loadView, ui } from '../state/ui-settings';
import type { StoredWorkspace, Unsubscribe } from '../storage/types';
import { applyRoleUI, canDeleteCurrent } from '../ui/account';
import { applyColSize, renderColumn } from '../ui/column-list';
import { updateConn } from '../ui/connection';
import { syncProjectInputs } from '../ui/controls';
import { handlePeers, renderPeerList } from '../ui/peers';
import { renderPrefs, updatePrefStat } from '../ui/preferences';
import { setWsStatus, updateWsTitle } from '../ui/status';
import { drawMini } from '../viewport/minimap';
import { processImage } from '../viewport/process-image';
import { captureWorkspace, store } from './autosave';
import { isLoadingImage, loadFromSource, loadRepoImage, publishImage } from './images';
import { forgetWorkspace, noteBookmark, restoreBookmark } from './profile-sync';

const LAST_WS_KEY = 'mcmp_last_ws';

let unsubscribeWs: Unsubscribe | null = null;
function detach() {
  if (unsubscribeWs) { unsubscribeWs(); unsubscribeWs = null; }
  if (session.cloud) { session.cloud.live.leave(); session.peers = {}; renderPeerList(); }
}

/** Let go of the open workspace. What is on screen stays, as unsaved work. */
function closeWorkspace() {
  detach();
  session.wsId = ''; session.wsOwner = ''; session.pendingView = null;
  localStorage.removeItem(LAST_WS_KEY); updateWsTitle(''); applyRoleUI(); updateConn();
}

/** Show a saved or remotely changed document. Touches shared project settings only. Null: it was deleted. */
function applyWorkspace(w: StoredWorkspace | null) {
  if (!w) {
    closeWorkspace();
    setWsStatus('This workspace was deleted.');
    void refreshWsList();
    return;
  }
  session.applying = true;
  applyWorkspaceDocument(project, w);
  session.wsOwner = w.owner || '';
  syncProjectInputs(); updateWsTitle(w.name);
  savePrefs(project.prefs); applyColSize(); renderPrefs(); updatePrefStat();
  processImage(); drawMini(); renderColumn(); applyRoleUI();
  session.applying = false;
  // load the workspace's shared image (if any, and not already loaded)
  if (w.imagePath && w.imagePath !== project.imagePath && !isLoadingImage(w.imagePath)) loadRepoImage(w.imagePath, 'keep');
}

export async function refreshWsList(): Promise<void> {
  try { session.wsList = await store().list(); } catch { session.wsList = []; }
  session.wsList.sort((a, b) => a.name.localeCompare(b.name));
  session.wsNames = Object.fromEntries(session.wsList.map(w => [w.id, w.name]));
}

/** Create + persist a workspace immediately (no Save button; changes autosave after). */
async function createWorkspace(defaultName: string) {
  if (!canWrite()) { setWsStatus(`Sign in with ${signInChoices()} to save.`); return; }
  const typed = prompt('Name this workspace:', defaultName); if (typed === null) return;
  const name = typed.trim() || defaultName, { cloud } = session;
  detach(); // from the workspace this may be a copy of, before its updates could land in the new one
  const id = store().newId?.() ?? 'ws_' + Math.random().toString(36).slice(2, 9);
  session.wsId = id; session.wsOwner = cloud ? ownerKey() : '';
  noteBookmark(id, ui.bookmark); // a copy keeps it
  localStorage.setItem(LAST_WS_KEY, id);
  await store().save(id, captureWorkspace(name));
  await refreshWsList(); updateWsTitle(name); applyRoleUI();
  if (cloud) { unsubscribeWs = cloud.store.subscribe(id, applyWorkspace); cloud.live.join(id, handlePeers); }
  setWsStatus('Created — changes save automatically.'); updateConn();
}

function newWorkspaceFromCurrentImage() {
  const def = (session.imageName || 'Map').replace(/\.\w+$/, '') || 'Untitled';
  if (!canWrite()) { setWsStatus(`Loaded locally — sign in with ${signInChoices()} to save & share.`); return; }
  // warn (don't block) if this exact image already has a workspace — steer toward joining it
  const dups = project.imagePath ? session.wsList.filter(w => w.imagePath === project.imagePath) : [];
  if (dups.length) {
    const names = dups.map(w => '“' + w.name + '”').join(', ');
    const msg = 'This image already has a workspace (' + names + ').\n\n'
      + 'OK  = create a separate new workspace anyway\n'
      + 'Cancel = open the existing one instead';
    if (!confirm(msg)) { openWorkspace(dups[0].id); return; }
  }
  createWorkspace(def);
}

/** Loading a local file starts a new workspace: the open one is let go first. */
export function loadFile(file: File | undefined): void {
  if (!file || !file.type.startsWith('image/')) return;
  closeWorkspace();
  project.imagePath = ''; session.imageName = file.name;
  const img = new Image();
  img.onload = async () => {
    loadFromSource(img, 'new');
    // Signed-in users: publish the file to the shared library, then create the workspace
    if (session.cloud && session.role === 'writer') { setWsStatus('Uploading to shared library…'); await publishImage(file, file.name); }
    newWorkspaceFromCurrentImage();
  };
  img.src = URL.createObjectURL(file);
}
/** So does picking an image from the shared library. */
export function loadSharedImage(path: string): void {
  closeWorkspace();
  loadRepoImage(path, 'new', newWorkspaceFromCurrentImage);
}

export async function openWorkspace(id: string): Promise<void> {
  detach();
  session.wsId = id;
  localStorage.setItem(LAST_WS_KEY, id);
  session.pendingView = loadView(id); // remembered zoom/pan/column
  restoreBookmark(id);
  const { cloud } = session;
  if (cloud) {
    unsubscribeWs = cloud.store.subscribe(id, applyWorkspace);
    cloud.live.join(id, handlePeers);
  } else {
    applyWorkspace(await store().load(id));
  }
  updateConn();
}

/** Reopen the last workspace if it still exists. */
export function reopenLastWorkspace(): void {
  const last = localStorage.getItem(LAST_WS_KEY);
  if (last && !session.wsId && session.wsNames[last]) openWorkspace(last);
}

async function deleteCurrentWorkspace() {
  if (!session.wsId) { setWsStatus('Open a workspace first.'); return; }
  if (!canDeleteCurrent()) { setWsStatus('Only the creator (' + (session.wsOwner || '?') + ') or an admin can delete this.'); return; }
  const nm = session.wsNames[session.wsId] || '';
  const typed = prompt('This permanently deletes “' + nm + '” for everyone.\nType the workspace name to confirm:');
  if (typed === null) return;
  if (typed.trim() !== nm) { setWsStatus('Name didn’t match — not deleted.'); return; }
  const id = session.wsId;
  await store().remove(id);
  forgetWorkspace(id);
  if (session.wsId === id) closeWorkspace();
  await refreshWsList(); setWsStatus('Deleted “' + nm + '”.');
}

export function initWorkspaceControls(): void {
  $('wsSaveAs').onclick = () => {
    if (!session.wsId) { setWsStatus('Open a workspace first.'); return; }
    createWorkspace((session.wsNames[session.wsId] || 'Workspace') + ' copy'); // duplicate current state under a new name
  };
  $('wsDelete').onclick = deleteCurrentWorkspace;
}
