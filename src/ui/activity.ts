import { IDLE_MS } from '../config';
import { session } from '../state/session';
import { broadcastSel } from '../workspace/presence';
import { renderPeerList } from './peers';

let idleTimer: number | undefined;
/** The user touched the map: come back from idle and restart the idle countdown. */
export function noteActivity(): void {
  if (session.idle) setIdle(false); // returned from idle -> show my column again
  clearTimeout(idleTimer);
  idleTimer = window.setTimeout(() => setIdle(true), IDLE_MS);
}
function setIdle(idle: boolean) { session.idle = idle; broadcastSel(); renderPeerList(); }
