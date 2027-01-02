import { API_CONFIG } from '../config';
import { $, $input } from '../dom';
import { accountLabel, ownerKey, session } from '../state/session';
import { setDisplayName, ui } from '../state/ui-settings';
import type { AuthUser, CloudHost } from '../storage/types';
import { applyRoleUI, updateAuthOverlay } from '../ui/account';
import { updateConn } from '../ui/connection';
import { handlePeers, renderPeerList } from '../ui/peers';
import { setWsStatus } from '../ui/status';
import { currentPresence } from './presence';
import { flushProfile, startProfileSync, stopProfileSync } from './profile-sync';
import { refreshWsList, reopenLastWorkspace } from './workspaces';

const canJoinLive = () => session.role === 'writer' || session.role === 'guest';

const host: CloudHost = {
  identity: () => ({ uid: session.uid, login: ownerKey(), canJoinLive: canJoinLive() }),
  presence: currentPresence,
  // A save still waiting belongs to the last person; drop it before anything else happens.
  onUserChanging(uid) {
    if (uid === session.uid) return;
    stopProfileSync();
    session.role = null; session.isAdmin = false; // until it is known what the next person may do
  },
  onGitHubLogin(login) { session.ghLogin = login; localStorage.setItem('mcmp_gh_login', login); },
  onAccessRemoved() {
    session.role = 'viewer'; session.isAdmin = false; session.viewOnlyReason = 'access_removed';
    stopProfileSync();
    leaveLive();
    applyRoleUI(); updateAuthOverlay(); updateConn();
    $('authOverlay').classList.add('show');
  },
};

function leaveLive() { session.cloud?.live.leave(); session.peers = {}; renderPeerList(); }

/** Connect the cloud adapter, or settle into local mode. The one place that picks a backend. */
export async function initCloud(): Promise<void> {
  localStorage.removeItem('mcmp_gh_token'); // a GitHub token an older version kept; nothing uses one now
  if (!API_CONFIG) { setWsStatus('Local only. No cloud is configured.'); updateConn(); return; }
  session.connState = 'connecting'; updateConn();
  try {
    const { connectApi } = await import('../storage/api-adapter');
    const cloud = await connectApi(API_CONFIG, host);
    session.cloud = cloud;
    cloud.auth.onChange(u => { setUser(u); onAuthChanged(); });
    // A change made just before leaving should not wait for the next visit.
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushProfile(); });
    session.connState = 'ok'; updateConn();
  } catch (e: any) {
    session.cloud = null; session.connState = 'error';
    setWsStatus('Cloud unavailable (' + e.message + '); using local.'); updateConn();
  }
}

function setUser(u: AuthUser | null): void {
  if (u?.uid !== session.uid) stopProfileSync();
  session.isAdmin = !!u?.access?.isAdmin;
  session.viewOnlyReason = u?.access?.reason ?? null;
  if (!u) { session.role = null; session.provider = null; session.uid = 'local'; return; }
  session.uid = u.uid;
  session.role = u.isAnonymous ? 'guest' : u.access && !u.access.canWrite ? 'viewer' : 'writer';
  session.provider = u.isAnonymous ? null : u.provider === 'google.com' ? 'google' : 'github';
  session.accountName = session.provider === 'google' ? u.displayName || 'Google user' : '';
  // A Google user must not take on a GitHub login left in this browser.
  if (session.provider === 'google') session.ghLogin = '';
  if (session.provider === 'github') session.ghLogin = session.ghLogin || localStorage.getItem('mcmp_gh_login') || u.displayName || 'github user';
}

/** Reacts to sign-in / sign-out (cloud mode only). */
async function onAuthChanged() {
  applyRoleUI(); updateAuthOverlay(); updateConn();
  // Open for a choice (sign in or guest), or to say why signing in did not let this person write.
  $('authOverlay').classList.toggle('show', !session.role || session.role === 'viewer');
  if (session.role !== 'writer') stopProfileSync(); // the API refuses profile requests from a guest or viewer
  // Who this is decides whether there is a live session, and of what kind, so start it again.
  if (!canJoinLive()) leaveLive();
  else if (session.wsId) session.cloud?.live.join(session.wsId, handlePeers);
  if (!session.role) return;
  if (session.role === 'writer') {
    const { uid } = session;
    // A name that was only the default for a GitHub account here is not this Google user's.
    if (session.provider === 'google' && ui.displayName && ui.displayName === localStorage.getItem('mcmp_gh_login')) {
      setDisplayName(ui, ''); $input('wsName').value = '';
    }
    await startProfileSync(uid);
    if (session.uid !== uid) return; // someone else signed in while the profile loaded
    if (!ui.displayName) {
      // The name box holds 20 characters; a Google name can be longer.
      const name = session.provider === 'google' ? accountLabel().slice(0, 20) : session.ghLogin;
      setDisplayName(ui, name); $input('wsName').value = name;
    }
    applyRoleUI(); // the profile says whether this is an admin
    // A workspace opened before signing in does not yet know that it is this person's.
    const { cloud, wsId } = session;
    if (cloud && wsId) await cloud.store.refresh(wsId).catch(e => console.warn('refresh workspace', e));
  }
  await refreshWsList();
  reopenLastWorkspace();
  updateConn();
}
