import type { FirebaseConfig } from '../config';
import { toNames, toPeers } from './presence-tree';
import type { CloudAdapter, CloudHost, Unsubscribe } from './types';

const SDK = 'https://www.gstatic.com/firebasejs/10.12.0/';

/** Connect to Firebase. The SDK is fetched from the CDN, and only when a config is present. */
export async function connectFirebase(config: FirebaseConfig, host: CloudHost): Promise<CloudAdapter> {
  const [{ initializeApp }, authMod, db] = await Promise.all([
    import(/* @vite-ignore */ SDK + 'firebase-app.js'),
    import(/* @vite-ignore */ SDK + 'firebase-auth.js'),
    import(/* @vite-ignore */ SDK + 'firebase-database.js'),
  ]);
  const { getAuth, onAuthStateChanged, signInAnonymously, signOut, signInWithPopup, signInWithRedirect,
    getRedirectResult, GithubAuthProvider, getAdditionalUserInfo } = authMod;
  const app = initializeApp(config);
  const auth = getAuth(app); const rtdb = db.getDatabase(app);
  const ghProvider = () => { const p = new GithubAuthProvider(); p.addScope('public_repo'); return p; };
  function captureGhCred(res: unknown) {
    if (!res) return;
    host.onGitHubCredential({
      token: GithubAuthProvider.credentialFromResult(res)?.accessToken,
      login: getAdditionalUserInfo(res)?.username,
    });
  }
  try { captureGhCred(await getRedirectResult(auth)); } catch (e) { console.warn('redirect result', e); }

  // workspaces live in Realtime Database (Firestore is in legacy Datastore mode on this project)
  const wsRef = (id: string) => db.ref(rtdb, 'workspaces/' + id);
  let presRef: unknown = null;
  let stopPresence: Unsubscribe | null = null;

  return {
    store: {
      async list() {
        const s = await db.get(db.ref(rtdb, 'workspaces')); const v = s.val() || {};
        return Object.keys(v).map(id => ({ id, name: (v[id] && v[id].name) || 'Untitled', imagePath: (v[id] && v[id].imagePath) || '' }));
      },
      async load(id) { const s = await db.get(wsRef(id)); return s.exists() ? s.val() : null; },
      async save(id, doc) { await db.set(wsRef(id), doc); },
      async remove(id) { await db.remove(wsRef(id)); },
      subscribe(id, cb) { return db.onValue(wsRef(id), (snap: any) => cb(snap.exists() ? snap.val() : null)); },
    },
    live: {
      join(id, onPeers) {
        if (!id) return;
        let isFirst = true;
        stopPresence = db.onValue(db.ref(rtdb, 'presence/' + id), (snap: any) => {
          const me = host.identity();
          const first = isFirst; isFirst = false;
          onPeers(toPeers(snap.val() || {}, me.uid, me.sessionId), first);
        });
        const me = host.identity();
        if (me.signedIn) { // any signed-in user (incl. guests) broadcasts presence
          presRef = db.ref(rtdb, 'presence/' + id + '/' + me.uid + '/' + me.sessionId); // per-session, under my own uid (rules: auth.uid===$uid)
          try { db.onDisconnect(presRef).remove(); } catch { /* best effort */ }
          this.update();
        }
      },
      leave() {
        if (stopPresence) { stopPresence(); stopPresence = null; }
        if (presRef) { db.remove(presRef).catch(() => {}); presRef = null; }
      },
      update() {
        if (!presRef) return;
        db.set(presRef, { ...host.presence(), ts: Date.now() }).catch(() => {});
      },
      async peek(id) {
        try { return toNames((await db.get(db.ref(rtdb, 'presence/' + id))).val() || {}); } catch { return []; }
      },
    },
    auth: {
      onChange(cb) { onAuthStateChanged(auth, cb); },
      async signInGitHub() { captureGhCred(await signInWithPopup(auth, ghProvider())); },
      signInGitHubRedirect() { return signInWithRedirect(auth, ghProvider()); },
      signInGuest() { return signInAnonymously(auth); },
      signOut() { return signOut(auth); },
    },
  };
}
