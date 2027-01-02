import type { UserCredential } from 'firebase/auth';
import type { ApiConfig } from '../config';
import type {
  Access, AuthUser, CloudAdapter, CloudHost, ImageLibrary, LiveWorkspaceStore, LoadedProfile, ProfilePatch, ProfileStore, SharedImage, StoredWorkspace, UserProfile, WorkspaceDocument,
} from './types';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** A refusal from `mappainter-api`. */
export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly body: any = {}) { super(message); }
}

/** A workspace as the API sends it. */
type ApiWorkspace = Omit<WorkspaceDocument, 'owner' | 'imagePath' | 'updatedAt'>
  & { id: string; imageId: string | null; imageName: string | null; ownerUid: string | null; revision: number; updatedAt: string };

export interface ApiClientOptions {
  baseUrl: string;
  /** The signed-in user's Firebase ID token, or null. */
  getToken(): Promise<string | null>;
  /** Who is signed in, to recognise their own workspaces. */
  identity(): { uid: string; login: string };
  /** The uid `getToken` would answer for now. */
  currentUid?(): string | undefined;
  fetch?: typeof fetch;
}

export interface ApiClient {
  store: LiveWorkspaceStore;
  images: ImageLibrary;
  profile: ProfileStore;
  /** Whether the signed-in person is on the editor list. The API checks every write itself. */
  access(uid?: string): Promise<Access>;
}

/** `<image id>/<file name>`: the id finds the image, the name is for people. */
const imagePath = (id: string | null, name: string | null) => (id ? `${id}/${name ?? 'image'}` : '');
function imageIdOf(path: string): string | null {
  const id = path.split('/')[0];
  return UUID.test(id) ? id : null;
}

/** A whole number the API accepts, or null. Never part of what was typed. */
function toHeight(text: string | null): number | null {
  const y = /^-?\d+$/.test(text ?? '') ? Number(text) : NaN;
  return Math.abs(y) <= 10_000 ? y : null;
}

/** The `/api/*` client. It has no DOM or Firebase in it, so it can be tested alone. */
export function createApiClient({ baseUrl, getToken, identity, currentUid, fetch: send = (...args) => fetch(...args) }: ApiClientOptions): ApiClient {
  /** With `uid`, the request is for that person only, and is not sent once someone else is signed in. */
  async function call(method: string, path: string, { json, blob, revision, uid }: { json?: unknown; blob?: Blob; revision?: number; uid?: string | undefined } = {}): Promise<any> {
    const stillThem = () => {
      if (uid !== undefined && currentUid && currentUid() !== uid) throw new Error('The signed-in user changed.');
    };
    stillThem();
    const headers: Record<string, string> = {};
    const token = await getToken();
    stillThem();
    if (token) headers.Authorization = `Bearer ${token}`;
    if (json !== undefined) headers['Content-Type'] = 'application/json';
    if (revision !== undefined) headers['If-Match'] = `"${revision}"`;
    const res = await send(baseUrl + path, { method, headers, body: blob ?? (json === undefined ? undefined : JSON.stringify(json)) });
    const body = res.status === 204 ? {} : await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(res.status, body.error ?? '', body.message ?? `HTTP ${res.status}`, body);
    return body;
  }

  /** The revision each open workspace was last seen at; saves are based on it. */
  const revisions = new Map<string, number>();
  /** Opened here, and since deleted, by this tab or someone else. A save that was already waiting must not bring it back. */
  const deleted = new Set<string>();
  /** What this tab last showed or saved of each workspace, as JSON. `refresh` passes on only what differs. */
  const shown = new Map<string, string>();
  const subscribers = new Map<string, Set<(doc: StoredWorkspace | null) => void>>();
  const queues = new Map<string, Promise<unknown>>();

  /** One request at a time per workspace, or this tab's own saves would make each other stale. */
  function inTurn<T>(id: string, task: () => Promise<T>): Promise<T> {
    const run = (queues.get(id) ?? Promise.resolve()).then(task, task);
    queues.set(id, run);
    const done = () => { if (queues.get(id) === run) queues.delete(id); };
    run.then(done, done);
    return run;
  }

  const workspacePath = (id: string) => `/api/workspaces/${encodeURIComponent(id)}`;

  function toStored(w: ApiWorkspace): StoredWorkspace {
    const { id: _id, imageId, imageName, ownerUid, revision: _revision, updatedAt, ...shared } = w;
    const me = identity();
    // The app compares `owner` with the signed-in login to offer deletion. The API decides by uid.
    const owner = ownerUid === null ? 'nobody' : ownerUid === me.uid ? me.login : 'another user';
    return { ...shared, owner, imagePath: imagePath(imageId, imageName), updatedAt: Date.parse(updatedAt) };
  }

  async function load(id: string): Promise<StoredWorkspace | null> {
    try {
      const { workspace } = await call('GET', workspacePath(id));
      revisions.set(id, workspace.revision);
      return toStored(workspace);
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 404)) throw e;
      if (revisions.delete(id)) deleted.add(id);
      return null;
    }
  }
  const noteShown = (id: string, doc: StoredWorkspace | null) => shown.set(id, JSON.stringify(doc));
  function publish(id: string, doc: StoredWorkspace | null) {
    noteShown(id, doc);
    subscribers.get(id)?.forEach(cb => cb(doc));
  }

  return {
    store: {
      newId: () => crypto.randomUUID(), // also the live document's id, which must be a lowercase UUID

      async list() {
        const { workspaces } = await call('GET', '/api/workspaces');
        return workspaces.map((w: ApiWorkspace) => ({ id: w.id, name: w.name, imagePath: imagePath(w.imageId, w.imageName) }));
      },

      load: id => inTurn(id, () => load(id)),

      save: (id, doc) => inTurn(id, async () => {
        if (deleted.has(id)) throw new ApiError(404, 'not_found', 'this workspace was deleted.');
        // The API sets the owner and the time itself.
        const { owner: _owner, updatedAt: _updatedAt, imagePath: path, ...shared } = doc;
        const body = { ...shared, imageId: imageIdOf(path) }, revision = revisions.get(id);
        try {
          const { workspace } = revision === undefined
            ? await call('POST', '/api/workspaces', { json: { ...body, id } })
            : await call('PUT', workspacePath(id), { json: body, revision });
          revisions.set(id, workspace.revision);
          noteShown(id, toStored(workspace)); // so the ping for this save changes nothing here
        } catch (e) {
          if (!(e instanceof ApiError && e.code === 'stale_revision')) throw e;
          // Never write over someone else's change: show theirs, and say so.
          revisions.set(id, e.body.workspace.revision);
          publish(id, toStored(e.body.workspace));
          throw new ApiError(e.status, e.code, 'someone else changed this workspace first, so their version is now shown. Make your last change again.', e.body);
        }
      }),

      remove: id => inTurn(id, async () => { await call('DELETE', workspacePath(id)); revisions.delete(id); deleted.add(id); }),

      /** `cb` runs again after a `refresh` that finds a change, or a stale save. */
      subscribe(id, cb) {
        let active = true;
        const listener = (doc: StoredWorkspace | null) => { if (active) cb(doc); };
        const listeners = subscribers.get(id) ?? new Set();
        subscribers.set(id, listeners.add(listener));
        inTurn(id, async () => {
          const doc = await load(id);
          if (!active) return;
          noteShown(id, doc);
          listener(doc);
        }).catch(e => console.error('open workspace', e));
        return () => {
          active = false; listeners.delete(listener);
          if (!listeners.size && subscribers.get(id) === listeners) subscribers.delete(id);
        };
      },

      refresh: id => inTurn(id, async () => {
        const doc = await load(id);
        if (JSON.stringify(doc) !== shown.get(id)) publish(id, doc);
      }),

      revision: id => revisions.get(id),
    },

    images: {
      async list() {
        const { images } = await call('GET', '/api/images');
        return images.map((i: { id: string; filename: string }): SharedImage => ({ path: imagePath(i.id, i.filename), name: i.filename }));
      },
      async upload(blob, fileName) {
        const { image } = await call('POST', `/api/images?filename=${encodeURIComponent(fileName)}`, { blob });
        return { path: imagePath(image.id, image.filename), name: image.filename };
      },
      url: path => `${baseUrl}/api/images/${encodeURIComponent(path.split('/')[0])}/blob`,
    },

    async access(uid) {
      const { canWrite, isAdmin, reason } = await call('GET', '/api/me', { uid });
      return {
        canWrite: canWrite === true, isAdmin: isAdmin === true,
        ...((reason === 'unverified_email' || reason === 'not_listed') && { reason }),
      };
    },

    profile: {
      async load(uid) { return fromApi(await call('GET', '/api/profile', { uid })); },
      async save(profile: UserProfile, uid?: string) {
        const { displayName, teleportY, isAdmin: _isAdmin, exists: _exists, ...rest } = profile as LoadedProfile;
        await call('PUT', '/api/profile', { uid, json: { ...rest, displayName: toName(displayName), tpY: toHeight(teleportY) } });
      },
      async patch({ displayName, teleportY, ...rest }: ProfilePatch, uid?: string) {
        const json = {
          ...rest,
          ...(displayName !== undefined && { displayName: toName(displayName) }),
          ...(teleportY !== undefined && { tpY: toHeight(teleportY) }),
        };
        return fromApi(await call('PATCH', '/api/profile', { uid, json }));
      },
    },
  };
}

const toName = (name: string | null) => name?.trim() || null;
function fromApi({ profile: { tpY, ...rest }, isAdmin, exists }: any): LoadedProfile {
  return {
    ...rest, teleportY: tpY === null ? null : String(tpY),
    ...(isAdmin === true && { isAdmin }), ...(typeof exists === 'boolean' && { exists }),
  };
}

/** Connect to `mappainter-api`. Firebase is used for sign-in and live presence, and asks GitHub for no scope. */
export async function connectApi(config: ApiConfig, host: CloudHost): Promise<CloudAdapter> {
  // Loaded here, so that `createApiClient` needs no Firebase.
  const [{ initializeApp }, authMod, { createLivePresence }] = await Promise.all([
    import('firebase/app'), import('firebase/auth'), import('./live-presence'),
  ]);
  const { getAuth, onAuthStateChanged, signInAnonymously, signOut, signInWithPopup, signInWithRedirect,
    getRedirectResult, GithubAuthProvider, GoogleAuthProvider, getAdditionalUserInfo } = authMod;
  const auth = getAuth(initializeApp(config.firebase));
  /** The login only: the OAuth token is never read, passed on or stored. */
  const reportLogin = (res: UserCredential | null) => {
    const info = res && getAdditionalUserInfo(res);
    if (info?.username && info.providerId !== 'google.com') host.onGitHubLogin(info.username);
  };
  try { reportLogin(await getRedirectResult(auth)); } catch (e) { console.warn('redirect result', e); }

  const getToken = async () => (await auth.currentUser?.getIdToken()) ?? null;
  const { access, ...client } = createApiClient({
    baseUrl: config.baseUrl,
    getToken,
    identity: host.identity,
    currentUid: () => auth.currentUser?.uid,
  });
  return {
    ...client,
    live: createLivePresence({ config, host, store: client.store, getToken, photoUrl: () => auth.currentUser?.photoURL }),
    auth: {
      onChange(cb) {
        let latest = 0;
        onAuthStateChanged(auth, async u => {
          const turn = ++latest;
          host.onUserChanging?.(u?.uid ?? null);
          const user: AuthUser | null = u && { uid: u.uid, isAnonymous: u.isAnonymous, displayName: u.displayName };
          if (u && user && !user.isAnonymous) {
            // The provider of this session, which is what the API checks.
            const [token, may] = await Promise.all([
              u.getIdTokenResult().catch(() => null),
              // Unanswered is not "no": the API still refuses what this person may not do.
              access(u.uid).catch(e => { console.warn('check access', e); return undefined; }),
            ]);
            user.provider = token?.signInProvider ?? u.providerData[0]?.providerId;
            user.access = may;
          }
          if (turn === latest) cb(user); // a later change may have overtaken this one
        });
      },
      async signInGoogle() { await signInWithPopup(auth, new GoogleAuthProvider()); },
      signInGoogleRedirect() { return signInWithRedirect(auth, new GoogleAuthProvider()); },
      async signInGitHub() { reportLogin(await signInWithPopup(auth, new GithubAuthProvider())); },
      signInGitHubRedirect() { return signInWithRedirect(auth, new GithubAuthProvider()); },
      async signInGuest() { await signInAnonymously(auth); },
      signOut() { return signOut(auth); },
    },
  };
}
