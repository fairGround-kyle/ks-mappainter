import { $, $button, $input, closest } from '../dom';
import { ADMIN_LOGIN } from '../config';
import { accountLabel, ownerKey, session, signInChoices } from '../state/session';
import { ui } from '../state/ui-settings';
import { flushProfile } from '../workspace/profile-sync';
import { renderColorGrid } from './profile';

export function canDeleteCurrent(): boolean {
  const { cloud, role, wsOwner, ghLogin, isAdmin } = session;
  // Only the Firebase backend (no profile store) knows its admin by GitHub login.
  return !cloud || (role === 'writer' && (wsOwner === '' || ownerKey() === wsOwner || isAdmin
    || (!cloud.profile && ghLogin.toLowerCase() === ADMIN_LOGIN)));
}

/** Enable/disable workspace controls per role. */
export function applyRoleUI(): void {
  $button('wsSaveAs').disabled = !!(session.cloud && (session.role === 'guest' || session.role === 'viewer')) || !session.wsId;
  $button('wsDelete').disabled = !canDeleteCurrent();
}

/** Why this viewer cannot write, and what would change that. Fixed text only: it is used as HTML. */
function viewOnlyHelp(): string {
  const toWrite = ' To create, edit and publish, ';
  if (session.provider === 'github') {
    return 'This account is view-only, because your GitHub account is not on the editor list.' + toWrite
      + 'sign out and sign in with Google if an admin has added your email address, or ask an admin to add your GitHub ID.';
  }
  return session.viewOnlyReason === 'unverified_email'
    ? 'This account is view-only, because its email address is not verified.' + toWrite + 'verify it, then sign in again.'
    : 'This account is view-only, because its email address is not on the editor list.' + toWrite + 'ask an admin to add it.';
}

/** The sign-in / account panel adapts to the current role; opened from the badge. */
export function updateAuthOverlay(): void {
  const { role } = session;
  const google = !!session.cloud?.auth.signInGoogle, ways = signInChoices();
  const t = $('authTitle'), m = $('authMsg'), gh = $('authGithub'), guest = $('authGuest'), so = $('authSignout'), cl = $('authClose');
  $('authErr').textContent = ''; $('authProfile').style.display = role ? 'block' : 'none';
  $('acctMc').style.display = role === 'writer' ? 'flex' : 'none'; // "I'm in Minecraft" only for writers
  $('authGoogle').style.display = google && role !== 'writer' && role !== 'viewer' ? '' : 'none';
  $input('ingame').checked = ui.inGame; renderColorGrid();
  if (role === 'writer') {
    t.textContent = 'Account';
    m.innerHTML = 'Signed in with ' + (session.provider === 'google' ? 'Google' : 'GitHub') + ' as <b></b> — full read/write.';
    m.querySelector('b')!.textContent = accountLabel(); // a name is text, never markup
    gh.style.display = 'none'; guest.style.display = 'none'; so.style.display = ''; cl.style.display = '';
  } else if (role === 'viewer') {
    t.textContent = 'View-only account';
    m.innerHTML = 'Signed in with ' + (session.provider === 'google' ? 'Google' : 'GitHub') + ' as <b></b>. ' + viewOnlyHelp();
    m.querySelector('b')!.textContent = accountLabel();
    gh.style.display = 'none'; guest.style.display = 'none'; so.style.display = ''; cl.style.display = ''; cl.textContent = 'Close';
  } else if (role === 'guest') {
    t.textContent = 'Viewing as guest';
    m.textContent = `Guests are read-only. Sign in with ${ways} to create, edit, and publish.`;
    gh.style.display = ''; gh.textContent = 'Sign in with GitHub'; guest.style.display = 'none'; so.style.display = 'none';
    cl.style.display = ''; cl.textContent = 'Stay as guest';
  } else {
    t.textContent = 'Join this workspace';
    m.textContent = `Sign in with ${ways} to create & edit shared workspaces and publish images. Or continue as a guest to view in read-only mode.`;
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

/** Sign in with a popup, or by redirect when the popup cannot be used. */
async function signIn(provider: 'GitHub' | 'Google') {
  const err = $('authErr'); err.textContent = '';
  const auth = session.cloud?.auth;
  if (!auth) { err.textContent = 'Cloud not ready yet — try again in a moment.'; return; }
  try {
    await auth[`signIn${provider}`]!();
  } catch (e: any) {
    const code = e.code || e.message || '';
    if (/popup-blocked|popup-closed|cancelled-popup|operation-not-supported/.test(code)) {
      try { await auth[`signIn${provider}Redirect`]!(); } // navigates away & back
      catch (e2: any) { err.textContent = 'Sign-in failed: ' + (e2.code || e2.message); }
      return;
    }
    err.textContent = /unauthorized-domain/.test(code)
      ? 'This site isn’t authorized. In Firebase → Authentication → Settings → Authorized domains, add: ' + location.hostname
      : 'Sign-in failed: ' + code;
    console.error(provider + ' sign-in', e);
  }
}

export function initAccount(): void {
  const overlay = $('authOverlay');
  $('conn').onclick = e => { e.stopPropagation(); if (overlay.classList.contains('show')) overlay.classList.remove('show'); else openAuthOverlay(); };
  $('authClose').onclick = () => overlay.classList.remove('show');
  // Send waiting settings while the sign-in that may write them still exists.
  $('authSignout').onclick = async () => { await flushProfile(); await session.cloud?.auth.signOut(); };
  overlay.addEventListener('click', e => e.stopPropagation()); // keep clicks inside from closing it
  document.addEventListener('click', e => { if (!closest(e, '#authOverlay,#conn')) overlay.classList.remove('show'); });
  $('authGithub').onclick = () => signIn('GitHub');
  $('authGoogle').onclick = () => signIn('Google');
  $('authGuest').onclick = () => session.cloud?.auth.signInGuest();
}
