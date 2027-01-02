import { project, toWorkspaceDocument } from '../state/project-settings';
import { canWrite, session } from '../state/session';
import { localStore } from '../storage/local-store';
import type { WorkspaceDocument, WorkspaceStore } from '../storage/types';
import { setWsStatus } from '../ui/status';

/** The active store: the cloud once connected, else this browser. */
export const store = (): WorkspaceStore => session.cloud?.store ?? localStore;

export const captureWorkspace = (name?: string): WorkspaceDocument =>
  toWorkspaceDocument(project, name || session.wsNames[session.wsId] || 'Untitled', session.wsOwner);

let saveTimer: number | undefined;
/** Project settings changed: save the open workspace shortly (debounced). */
export function touchWorkspace(): void {
  if (session.applying || !session.wsId || !canWrite()) return;
  const id = session.wsId;
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(async () => {
    if (session.wsId !== id || !canWrite()) return; // closed, deleted or made view-only meanwhile
    try { await store().save(id, captureWorkspace()); setWsStatus('Saved ✓'); }
    catch (e: any) { setWsStatus('Save failed: ' + e.message); }
  }, 600);
}
