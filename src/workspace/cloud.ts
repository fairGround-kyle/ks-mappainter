import { API_CONFIG, FIREBASE_CONFIG } from '../config';
import { $, $input } from '../dom';
import { session } from '../state/session';
import { setDisplayName, ui } from '../state/ui-settings';
import type { CloudAdapter, CloudHost } from '../storage/types';
import { applyRoleUI, updateAuthOverlay } from '../ui/account';
import { updateConn } from '../ui/connection';
import { setWsStatus } from '../ui/status';
import { currentPresence } from './presence';
import { refreshWsList, reopenLastWorkspace } from './workspaces';

const host: CloudHost = {
  identity: () => ({ uid: session.uid, sessionId: session.sessionId, signedIn: !!session.role, login: session.ghLogin }),
  presence: currentPresence,
  onGitHubCredential({ token, login }) {
    if (token) localStorage.setItem('mcmp_gh_token', token);
    if (login) { session.ghLogin = login; localStorage.setItem('mcmp_gh_login', login); }
  },
};

/** The one place that picks a backend: `mappainter-api` when the page configures it, else Firebase. */
async function connect(): Promise<CloudAdapter> {
  if (API_CONFIG) {
    localStorage.removeItem('mcmp_gh_token'); // left by the Firebase backend; the API never needs one
    const { connectApi } = await import('../storage/api-adapter');
    return connectApi(API_CONFIG, host);
  }
  const { connectFirebase } = await import('../storage/firebase-adapter');
  return connectFirebase(FIREBASE_CONFIG!, host);
}

/** Connect the cloud adapter, or settle into local mode. */
export async function initCloud(): Promise<void> {
  if (!API_CONFIG && !FIREBASE_CONFIG) { setWsStatus('Local only. Add a Firebase config to share & collaborate.'); updateConn(); return; }
  session.connState = 'connecting'; updateConn();
  try {
    const cloud = await connect();
    session.cloud = cloud;
    cloud.auth.onChange(u => {
      if (u) {
        session.uid = u.uid;
        session.role = u.isAnonymous ? 'guest' : 'github';
        if (session.role === 'github') session.ghLogin = session.ghLogin || localStorage.getItem('mcmp_gh_login') || u.displayName || 'github user';
      } else {
        session.role = null; session.uid = 'local';
      }
      onAuthChanged();
    });
    session.connState = 'ok'; updateConn();
  } catch (e: any) {
    session.cloud = null; session.connState = 'error';
    setWsStatus('Cloud unavailable (' + e.message + '); using local.'); updateConn();
  }
}

/** Reacts to sign-in / sign-out (cloud mode only). */
async function onAuthChanged() {
  applyRoleUI(); updateAuthOverlay(); updateConn();
  $('authOverlay').classList.toggle('show', !session.role); // need a choice: GitHub or guest
  if (!session.role) return;
  if (session.role === 'github' && !ui.displayName) { setDisplayName(ui, session.ghLogin); $input('wsName').value = session.ghLogin; }
  await refreshWsList();
  reopenLastWorkspace();
  updateConn();
}
