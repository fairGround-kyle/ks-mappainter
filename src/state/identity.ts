import { accountLabel, session } from './session';
import { DEFAULT_COLOR, ui } from './ui-settings';

export function userName(): string {
  const n = (ui.displayName || '').trim();
  if (n && n !== 'github user') return n;
  const account = accountLabel();
  if (session.role === 'writer' && account && account !== 'github user') return account;
  return n || 'Anonymous';
}
export const userColor = () => ui.cursorColor || DEFAULT_COLOR;
