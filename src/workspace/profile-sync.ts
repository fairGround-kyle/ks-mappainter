/*
 * Connects the profile sync to the app. Every function here does nothing unless the cloud adapter
 * has a profile store and a writer is signed in, so Firebase and local modes never change.
 */
import { $input } from '../dom';
import { createProfileSync, type ProfileSync } from '../state/profile-sync';
import { session } from '../state/session';
import { loadView, setCursorColor, setDisplayName, setTeleportY, storeView, ui, type Column } from '../state/ui-settings';
import type { LoadedProfile } from '../storage/types';
import { updateBmBtn } from '../ui/column-menus';
import { renderColorGrid } from '../ui/profile';
import { setWsStatus } from '../ui/status';
import { scheduleRender } from '../viewport/render';

let sync: ProfileSync | null = null;

const COLOR = /^#[0-9a-f]{6}$/i;

/** Show the stored profile here, and keep it as this browser's fallback. */
function apply(p: LoadedProfile) {
  if (p.displayName) { setDisplayName(ui, p.displayName); $input('wsName').value = p.displayName; }
  if (p.cursorColor && p.cursorColor !== ui.cursorColor) {
    setCursorColor(ui, p.cursorColor, false); $input('wsColor').value = p.cursorColor;
  }
  if (p.teleportY !== null) setTeleportY(ui, p.teleportY);
  for (const [id, view] of Object.entries(p.views)) storeView(id, view);
  ui.bookmark = p.bookmarks[session.wsId] ?? ui.bookmark;
  updateBmBtn(); renderColorGrid(); scheduleRender(); session.cloud?.live.update();
}

/** Send what only this browser has, so a first sign-in carries it to the others. */
function seed(s: ProfileSync, p: LoadedProfile) {
  if (!p.displayName && ui.displayName) s.edit('displayName', ui.displayName);
  if (!p.cursorColor && COLOR.test(ui.cursorColor)) s.edit('cursorColor', ui.cursorColor);
  if (p.teleportY === null && ui.teleportY !== null) s.edit('teleportY', ui.teleportY);
  const id = session.wsId;
  if (!id) return;
  const view = loadView(id);
  if (!p.views[id] && view) s.edit('view:' + id, view);
  if (!p.bookmarks[id] && ui.bookmark) s.edit('bookmark:' + id, ui.bookmark);
}

/** Load the profile of the person who just signed in. */
export async function startProfileSync(uid: string): Promise<void> {
  stopProfileSync();
  const store = session.cloud?.profile;
  if (!store) return;
  const s = sync = createProfileSync({
    store, storageKey: 'mcmp_profile_pending_' + uid,
    onError: e => { console.warn('profile sync', e); setWsStatus('Your settings are saved in this browser only for now.'); },
  });
  try {
    const profile = await s.load();
    if (sync !== s) return; // signed out meanwhile
    session.isAdmin = !!profile.isAdmin;
    apply(profile); seed(s, profile);
  } catch (e) {
    console.warn('load profile', e); // the next change tries again
    setWsStatus('Could not load your saved settings.');
  }
}

/** Drop the sync without sending: its owner is no longer signed in. */
export function stopProfileSync(): void { sync?.stop(); sync = null; }
export const flushProfile = (): Promise<void> => sync?.flush() ?? Promise.resolve();

export function noteProfile(field: 'displayName' | 'cursorColor' | 'teleportY', value: string): void {
  sync?.edit(field, value);
}
export function noteView(wsId: string): void {
  sync?.edit('view:' + wsId, { zoom: ui.zoom, panX: ui.panX, panY: ui.panY, sel: ui.selected });
}
export function noteBookmark(wsId: string, column: Column | null): void {
  if (wsId) sync?.edit('bookmark:' + wsId, column && { ...column });
}
export function restoreBookmark(wsId: string): void {
  const column = sync?.bookmark(wsId);
  if (column === undefined) return;
  ui.bookmark = column && { ...column };
  updateBmBtn();
}
export function forgetWorkspace(wsId: string): void {
  sync?.edit('view:' + wsId, null);
  sync?.edit('bookmark:' + wsId, null);
}
