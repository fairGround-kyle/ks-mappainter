import { userColor, userName } from '../state/identity';
import { session } from '../state/session';
import { ui } from '../state/ui-settings';
import type { Presence } from '../storage/types';

/** What this session tells the others. Idle clears the column. */
export function currentPresence(): Presence {
  const s = session.idle ? null : ui.selected;
  return {
    name: userName(), login: session.role === 'writer' ? session.ghLogin : '', color: userColor(),
    x: s ? s.x : null, y: s ? s.y : null, idle: session.idle, ingame: ui.inGame,
  };
}

/** Re-broadcast my highlighted column and status (any signed-in user, incl. guests). */
export function broadcastSel(): void { if (session.role) session.cloud?.live.update(); }
