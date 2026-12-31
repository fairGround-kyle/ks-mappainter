import { session } from './session';
import { DEFAULT_COLOR, ui } from './ui-settings';

export function userName(): string {
  const n = (ui.displayName || '').trim();
  if (n && n !== 'github user') return n;
  if (session.role === 'github' && session.ghLogin && session.ghLogin !== 'github user') return session.ghLogin;
  return n || 'Anonymous';
}
export const userColor = () => ui.cursorColor || DEFAULT_COLOR;
