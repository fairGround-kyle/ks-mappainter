import { $, $img } from '../dom';
import { API_CONFIG } from '../config';
import { accountLabel, session } from '../state/session';

/** Connection + identity badge in the header, and the LED on the column pad. */
export function updateConn(): void {
  const { cloud, connState, role, ghLogin } = session;
  const el = $('conn');
  let cls: string, txt: string, tip: string;
  if (!API_CONFIG) { cls = 'local'; txt = 'Local only'; tip = 'No cloud configured — workspaces save to this browser only; no live collaboration.'; }
  else if (connState === 'connecting') { cls = 'connecting'; txt = 'Connecting…'; tip = 'Connecting to the cloud…'; }
  else if (connState === 'error' || !cloud) { cls = 'err'; txt = 'Cloud offline'; tip = 'Could not reach the cloud — working locally. Your changes are NOT shared.'; }
  else if (session.wsId && (role === 'writer' || role === 'guest')) { const n = Object.keys(session.peers).length; cls = 'live'; txt = n ? `Live · ${n + 1} online` : 'Live · just you'; tip = 'Connected to the shared workspace; edits and highlighted columns sync live.'; }
  else if (session.wsId) { cls = 'ready'; txt = 'Cloud ready'; tip = 'Showing the shared workspace as it was when you opened it. Reload to see later changes.'; }
  else { cls = 'ready'; txt = 'Cloud ready'; tip = role === 'viewer' ? 'Connected to the cloud. Open a workspace to view it.' : 'Connected to the cloud. Open or save a workspace to start collaborating.'; }
  if (role === 'viewer') tip += ' This account is view-only.';
  // identity in the badge: avatar + name when signed in, else status text
  el.className = 'conn ' + cls + (role === 'writer' && ghLogin ? ' id' : ''); // 'id' shows an avatar
  const name = accountLabel();
  $('connLabel').textContent = role === 'writer' ? name
    : role === 'viewer' ? (name ? name + ' · view-only' : 'View-only')
    : role === 'guest' ? 'Guest' : txt;
  const av = $img('myAvatar');
  if (role === 'writer' && ghLogin) av.src = 'https://github.com/' + encodeURIComponent(ghLogin) + '.png?size=36';
  else av.removeAttribute('src');
  el.style.cursor = cloud ? 'pointer' : 'default';
  el.title = cloud ? (txt + ' — ' + tip + ' · Click to manage sign-in.') : tip;
  $('hubLed').className = 'led ' + cls;
  $('hub').title = txt + ' — ' + tip;
}
