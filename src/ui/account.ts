import { $, $button, $input, closest } from '../dom';
import { ADMIN_LOGIN } from '../config';
import { session } from '../state/session';
import { ui } from '../state/ui-settings';
import { renderColorGrid } from './profile';

export function canDeleteCurrent(): boolean {
  const { cloud, role, wsOwner, ghLogin } = session;
  return !cloud || (role === 'github' && (wsOwner === '' || ghLogin === wsOwner || ghLogin.toLowerCase() === ADMIN_LOGIN));
}

/** Enable/disable workspace controls per role. */
export function applyRoleUI(): void {
  $button('wsSaveAs').disabled = !!(session.cloud && session.role === 'guest') || !session.wsId;
  $button('wsDelete').disabled = !canDeleteCurrent();
}

/** The sign-in / account panel adapts to the current role; opened from the badge. */
export function updateAuthOverlay(): void {
  const { role, ghLogin } = session;
  const t = $('authTitle'), m = $('authMsg'), gh = $('authGithub'), guest = $('authGuest'), so = $('authSignout'), cl = $('authClose');
  $('authErr').textContent = ''; $('authProfile').style.display = role ? 'block' : 'none';
  $('acctMc').style.display = role === 'github' ? 'flex' : 'none'; // "I'm in Minecraft" only for GitHub users
  $input('ingame').checked = ui.inGame; renderColorGrid();
  if (role === 'github') {
    t.textContent = 'Account';
    m.innerHTML = 'Signed in with GitHub as <b>' + ghLogin + '</b> — full read/write.';
    gh.style.display = 'none'; guest.style.display = 'none'; so.style.display = ''; cl.style.display = '';
  } else if (role === 'guest') {
    t.textContent = 'Viewing as guest';
    m.textContent = 'Guests are read-only. Sign in with GitHub to create, edit, and publish.';
    gh.style.display = ''; gh.textContent = 'Sign in with GitHub'; guest.style.display = 'none'; so.style.display = 'none';
    cl.style.display = ''; cl.textContent = 'Stay as guest';
  } else {
    t.textContent = 'Join this workspace';
    m.textContent = 'Sign in with GitHub to create & edit shared workspaces and publish images. Or continue as a guest to view in read-only mode.';
    gh.style.display = ''; gh.textContent = 'Sign in with GitHub'; guest.style.display = ''; so.style.display = 'none'; cl.style.display = 'none';
  }
}
function openAuthOverlay() {
  if (!session.cloud) return;
  updateAuthOverlay();
  const o = $('authOverlay'); o.classList.add('show');
  const r = $('conn').getBoundingClientRect();
  o.style.left = Math.max(6, Math.min(window.innerWidth - 306, r.right - 300)) + 'px'; o.style.top = (r.bottom + 6) + 'px';
}

async function signInGitHub() {
  const err = $('authErr'); err.textContent = '';
  const auth = session.cloud?.auth;
  if (!auth) { err.textContent = 'Cloud not ready yet — try again in a moment.'; return; }
  try {
    await auth.signInGitHub();
  } catch (e: any) {
    const code = e.code || e.message || '';
    if (/popup-blocked|popup-closed|cancelled-popup|operation-not-supported/.test(code)) {
      try { await auth.signInGitHubRedirect(); } // navigates away & back
      catch (e2: any) { err.textContent = 'Sign-in failed: ' + (e2.code || e2.message); }
      return;
    }
    err.textContent = /unauthorized-domain/.test(code)
      ? 'This site isn’t authorized. In Firebase → Authentication → Settings → Authorized domains, add: ' + location.hostname
      : 'Sign-in failed: ' + code;
    console.error('github sign-in', e);
  }
}

export function initAccount(): void {
  const overlay = $('authOverlay');
  $('conn').onclick = e => { e.stopPropagation(); if (overlay.classList.contains('show')) overlay.classList.remove('show'); else openAuthOverlay(); };
  $('authClose').onclick = () => overlay.classList.remove('show');
  $('authSignout').onclick = () => session.cloud?.auth.signOut();
  overlay.addEventListener('click', e => e.stopPropagation()); // keep clicks inside from closing it
  document.addEventListener('click', e => { if (!closest(e, '#authOverlay,#conn')) overlay.classList.remove('show'); });
  $('authGithub').onclick = signInGitHub;
  $('authGuest').onclick = () => session.cloud?.auth.signInGuest();
}
