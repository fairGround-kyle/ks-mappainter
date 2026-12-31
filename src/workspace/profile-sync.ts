/*
 * Connects the profile sync to the app. Every function here does nothing unless the cloud adapter
 * has a profile store and a writer is signed in, so Firebase and local modes never change.
 */
import { $input } from '../dom';
import { createProfileSync, type ProfileSync } from '../state/profile-sync';
import { session } from '../state/session';
import {
  applySavedView, clearTeleportY, clearViews, loadView, setCursorColor, setDisplayName, setTeleportY, storeView, ui, viewIds,
  type Column,
} from '../state/ui-settings';
import type { LoadedProfile } from '../storage/types';
import { renderColumn } from '../ui/column-list';
import { updateBmBtn } from '../ui/column-menus';
import { pickUnusedColor, renderColorGrid } from '../ui/profile';
import { setWsStatus } from '../ui/status';
import { fitToScreen, setZoom } from '../viewport/navigation';
import { scheduleRender } from '../viewport/render';

let sync: ProfileSync | null = null;
/**
 * The view on screen is not yet this account's: it is the last one's, or the defaults put in its
 * place. It must not be saved until this account's profile has been read.
 */
let holdViews = false;
/** Who this tab last showed. Kept after sign-out, as another tab may already have changed OWNER_KEY. */
let tabUid: string | null = null;

const COLOR = /^#[0-9a-f]{6}$/i;
/** Whose settings this browser's `localStorage` holds. */
const OWNER_KEY = 'mcmp_local_uid';
/** Set while this browser's settings from before any sign-in still wait to be carried over. */
const MIGRATE_KEY = 'mcmp_local_migrate';

function refresh() {
  $input('wsName').value = ui.displayName; $input('wsColor').value = ui.cursorColor;
  updateBmBtn(); renderColorGrid(); renderColumn(); scheduleRender(); session.cloud?.live.update();
}

/** Put back the defaults, so that nothing of the last account carries over to the next. */
function clearLocal() {
  setDisplayName(ui, ''); setCursorColor(ui, pickUnusedColor(), true); clearTeleportY(ui); clearViews();
  ui.bookmark = null; ui.selected = null;
  refresh();
}

/** Show the stored profile here. It is the truth: what it lacks is cleared. */
function apply(p: LoadedProfile, switched: boolean) {
  setDisplayName(ui, p.displayName ?? '');
  if (p.cursorColor && p.cursorColor !== ui.cursorColor) setCursorColor(ui, p.cursorColor, false);
  if (p.teleportY === null) clearTeleportY(ui); else setTeleportY(ui, p.teleportY);
  clearViews();
  for (const [id, view] of Object.entries(p.views)) storeView(id, view);
  const id = session.wsId;
  if (id) {
    ui.bookmark = p.bookmarks[id] ?? null;
    if (switched) { // the workspace on screen still shows the last account's view
      if (p.views[id]) { applySavedView(ui, p.views[id]); setZoom(ui.zoom); } else fitToScreen();
    }
  }
  refresh();
}

/** Carry what only this browser has to a profile that has never been written. */
function migrate(s: ProfileSync) {
  if (ui.displayName && ui.displayName !== 'github user') s.edit('displayName', ui.displayName);
  if (COLOR.test(ui.cursorColor)) s.edit('cursorColor', ui.cursorColor);
  if (ui.teleportY !== null) s.edit('teleportY', ui.teleportY);
  for (const id of viewIds()) {
    const view = loadView(id);
    if (view) s.edit('view:' + id, view);
  }
  if (session.wsId && ui.bookmark) s.edit('bookmark:' + session.wsId, ui.bookmark);
}

/** Load the profile of the person who just signed in. */
export async function startProfileSync(uid: string): Promise<void> {
  stopProfileSync();
  const store = session.cloud?.profile;
  if (!store) return;
  const last = localStorage.getItem(OWNER_KEY);
  const switched = (tabUid !== null && tabUid !== uid) || (last !== null && last !== uid);
  tabUid = uid;
  if (last === null && !switched) localStorage.setItem(MIGRATE_KEY, uid); // kept in case this load fails
  else if (switched) localStorage.removeItem(MIGRATE_KEY);
  localStorage.setItem(OWNER_KEY, uid);
  if (switched) clearLocal();
  holdViews ||= switched; // still held if this account's profile has not been read yet
  const s = sync = createProfileSync({
    store, uid,
    onError: e => { console.warn('profile sync', e); setWsStatus('Your settings are saved in this browser only for now.'); },
  });
  try {
    const { profile, untouched } = await s.load();
    if (sync !== s) return; // signed out meanwhile
    session.isAdmin = !!profile.isAdmin;
    const first = localStorage.getItem(MIGRATE_KEY) === uid;
    localStorage.removeItem(MIGRATE_KEY);
    if (first && untouched) migrate(s); else apply(profile, holdViews);
    holdViews = false;
  } catch (e) {
    console.warn('load profile', e);
    if (sync === s) setWsStatus('Could not load your saved settings.');
  }
}

/** Drop the sync without sending: its owner is no longer signed in. */
export function stopProfileSync(): void { sync?.stop(); sync = null; }
export const flushProfile = (): Promise<void> => sync?.flush() ?? Promise.resolve();

export function noteProfile(field: 'displayName' | 'cursorColor' | 'teleportY', value: string): void {
  sync?.edit(field, value);
}
export function noteView(wsId: string): void {
  if (holdViews) return;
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
