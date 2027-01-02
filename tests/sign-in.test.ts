/* The app's sign-in and profile wiring, with a stand-in for the page, Firebase and the API. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from './fixtures';

const env = await vi.hoisted(async () => (await import('./fixtures')).createPage());
vi.mock('../src/dom', () => env.dom);
vi.mock('../src/viewport/process-image', () => ({ processImage() {} })); // needs a real canvas
vi.mock('../src/viewport/minimap', () => ({ drawMini() {} })); // so does this

const firebase = vi.hoisted(() => ({
  listener: null as null | ((u: any) => unknown),
  user: null as any,
  config: undefined as unknown,
  popups: [] as string[], redirects: [] as string[], scopes: [] as unknown[],
}));
vi.mock('firebase/app', () => ({ initializeApp: (config: unknown) => { firebase.config = config; return {}; } }));
vi.mock('firebase/database', () => ({}));
vi.mock('firebase/auth', () => {
  class GoogleAuthProvider { id = 'google.com'; addScope(s: string) { firebase.scopes.push(s); } }
  class GithubAuthProvider { id = 'github.com'; addScope(s: string) { firebase.scopes.push(s); } }
  return {
    GoogleAuthProvider, GithubAuthProvider,
    getAuth: () => ({ get currentUser() { return firebase.user; } }),
    onAuthStateChanged: (_a: unknown, cb: (u: any) => unknown) => { firebase.listener = cb; },
    signInWithPopup: async (_a: unknown, p: any) => { firebase.popups.push(p.id); return { p }; },
    signInWithRedirect: async (_a: unknown, p: any) => { firebase.redirects.push(p.id); },
    getRedirectResult: async () => ({ providerId: 'google.com' }),
    getAdditionalUserInfo: (res: any) => ({ providerId: res.providerId ?? res.p.id, username: 'should-not-be-used' }),
    signInAnonymously: async () => {}, signOut: async () => {},
  };
});

/** Stands in for live-presence.ts, which has its own tests: records what the app asks of it. */
const live = vi.hoisted(() => ({ calls: [] as string[], onPeers: null as any, options: null as any }));
vi.mock('../src/storage/live-presence', () => ({
  createLivePresence(options: any) {
    live.options = options;
    return {
      join(id: string, onPeers: unknown) { live.calls.push(`join ${id} ${options.host.identity().canJoinLive}`); live.onPeers = onPeers; },
      leave() { live.calls.push('leave'); },
      update() {}, peek: async () => [],
    };
  },
}));

const api = vi.hoisted(() => ({
  /** Whether the signed-in person is on the editor list. */
  canWrite: true,
  /** Why not, when they are not. */
  reason: undefined as string | undefined,
  /** Holds back the answer about access. */
  accessGate: null as null | Promise<void>,
  isAdmin: false,
  offline: false,
  /** Profiles by uid. */
  profiles: {} as Record<string, any>,
  workspace: null as any,
  requests: [] as string[],
  blank: () => ({ displayName: null, cursorColor: null, tpY: null, bookmarks: {}, views: {} }) as any,
}));
const fakeFetch = async (path: string, init: any) => {
  const uid = firebase.user?.uid;
  api.requests.push(`${init.method} ${path} ${uid}`);
  if (path === '/api/workspaces') return Response.json({ workspaces: [] });
  if (path.startsWith('/api/workspaces/')) return Response.json({ workspace: api.workspace });
  if (api.offline) throw new Error('offline');
  if (path === '/api/me') {
    const answer = { signedIn: true, isGuest: false, canWrite: api.canWrite, isAdmin: api.isAdmin, role: null, ...(!api.canWrite && { reason: api.reason }) };
    await api.accessGate;
    return Response.json(answer);
  }
  if (!api.canWrite) return Response.json({ error: 'not_allowed', message: 'no' }, { status: 403 });
  const exists = uid in api.profiles;
  const profile = exists ? api.profiles[uid] : api.blank();
  if (init.method !== 'GET') api.profiles[uid] = profile;
  if (init.method === 'PATCH') {
    const { bookmarks, views, ...fields } = JSON.parse(init.body);
    Object.assign(profile, fields);
    for (const [map, changes] of Object.entries({ bookmarks, views })) Object.assign(profile[map], changes);
  }
  return Response.json({ profile: structuredClone(profile), exists, isAdmin: api.isAdmin });
};

const storage = new MemoryStorage();
vi.stubGlobal('localStorage', storage);
vi.stubGlobal('sessionStorage', new MemoryStorage());
vi.stubGlobal('window', { setTimeout, clearTimeout });
vi.stubGlobal('location', { hostname: 'localhost', pathname: '/' });
vi.stubGlobal('document', { addEventListener() {}, visibilityState: 'visible', createElement: env.element });
vi.stubGlobal('requestAnimationFrame', () => 0);
vi.stubGlobal('fetch', fakeFetch);

const { initCloud } = await import('../src/workspace/cloud');
const { canWrite, session, ownerKey, signInChoices } = await import('../src/state/session');
const { ui } = await import('../src/state/ui-settings');
const { applyRoleUI, canDeleteCurrent, initAccount, updateAuthOverlay } = await import('../src/ui/account');
const { flushProfile, noteProfile, noteView } = await import('../src/workspace/profile-sync');
const { loadFile, openWorkspace } = await import('../src/workspace/workspaces');
const { currentPresence } = await import('../src/workspace/presence');

const firebaseUser = (provider: string | null, uid = 'sam', name: string | null = 'Sam <Smith>') => ({
  uid, displayName: name, isAnonymous: !provider, providerData: provider ? [{ providerId: provider }] : [],
  getIdTokenResult: async () => ({ signInProvider: provider }),
  getIdToken: async () => 'token',
});
async function signInAs(user: ReturnType<typeof firebaseUser> | null) {
  api.requests.length = 0;
  firebase.user = user;
  await firebase.listener!(user);
  await new Promise(r => setTimeout(r, 0));
}

beforeAll(async () => {
  storage.setItem('mcmp_gh_login', 'old-github-login');
  storage.setItem('mcmp_username', 'old-github-login');
  api.profiles.sam = {
    displayName: 'Stored Sam', cursorColor: '#51cf66', tpY: 90, bookmarks: {},
    views: { w1: { zoom: 12, panX: -1, panY: -2, sel: null } },
  };
  storage.setItem('mcmp_gh_token', 'left by an old version');
  await initCloud();
  initAccount();
});

it('uses the sandbox project and its own database, and drops a GitHub token an old version left', () => {
  expect(firebase.config).toMatchObject({ projectId: 'fairground-labs', databaseURL: 'https://fg-labs-mappainter.firebaseio.com' });
  expect(live.options.config.firebase).toBe(firebase.config);
  expect(storage.getItem('mcmp_gh_token')).toBeNull();
});

const WORKSPACE = {
  id: 'w9', name: 'Mine', imageId: null, imageName: null, ownerUid: 'sam', revision: 1, updatedAt: '2026-12-31T00:00:00Z',
  mapsW: 1, mapsH: 1, fit: 'contain', algo: 'fs', startX: 0, startY: 0, colSize: 1, prefs: {}, done: [], skip: [],
};

describe('sign-in against mappainter-api', () => {
  it('asks nothing about a profile for a guest or a signed-out visitor', async () => {
    for (const user of [null, firebaseUser(null)]) {
      await signInAs(user);
      expect(api.requests.filter(r => r.includes('profile'))).toEqual([]);
    }
    updateAuthOverlay();
    expect(env.$('authGoogle').style.display).toBe('');
    expect(env.$('authMsg').textContent).toContain('Sign in with Google or GitHub');
  });

  it('calls a Google user by their Google name, not a GitHub login left in this browser', async () => {
    await signInAs(firebaseUser('google.com'));
    expect(session).toMatchObject({ role: 'writer', provider: 'google', ghLogin: '' });
    expect(ownerKey()).toBe('uid:sam');
    updateAuthOverlay();
    expect(env.$('authMsg').innerHTML).toContain('Signed in with Google');
    expect(env.$('authMsg').innerHTML).not.toContain('GitHub');
    expect(env.$('authMsg').querySelector('b').textContent).toBe('Sam <Smith>');
    expect(env.$('connLabel').textContent).toBe('Sam <Smith>');
    expect(env.$('authGoogle').style.display).toBe('none');
    expect(currentPresence()).toMatchObject({ login: '', name: 'Stored Sam' });
  });

  it('brings the stored profile into this browser, and saves a change', async () => {
    expect(ui).toMatchObject({ displayName: 'Stored Sam', cursorColor: '#51cf66', teleportY: '90' });
    expect(storage.getItem('mcmp_username')).toBe('Stored Sam');
    expect(storage.getItem('mcmp_tpY')).toBe('90');
    expect(JSON.parse(storage.getItem('mcmp_view_w1')!)).toMatchObject({ zoom: 12 });

    noteProfile('teleportY', '64');
    await flushProfile();
    expect(api.profiles.sam).toMatchObject({ tpY: 64, displayName: 'Stored Sam' });
    expect(api.profiles.sam).not.toHaveProperty('isAdmin');
  });

  it('lets the owner or an ADMIN_UIDS user delete', async () => {
    const can = (wsOwner: string) => { session.wsOwner = wsOwner; return canDeleteCurrent(); };
    expect([can('uid:sam'), can('nobody'), can('another user')]).toEqual([true, false, false]);
    session.ghLogin = 'fairground-co'; // once an admin by name; only the API decides now
    expect(can('nobody')).toBe(false);
    session.ghLogin = '';
    for (const provider of ['google.com', 'github.com']) {
      api.isAdmin = true;
      await signInAs(null);
      await signInAs(firebaseUser(provider, 'boss'));
      expect([can('nobody'), can('another user')], provider).toEqual([true, true]);
    }
    api.isAdmin = false;
    await signInAs(firebaseUser(null));
    expect(can('nobody')).toBe(false);
  });

  it("does not carry one account's settings into the next", async () => {
    await signInAs(firebaseUser('google.com', 'sam'));
    expect(ui).toMatchObject({ displayName: 'Stored Sam', teleportY: '64' });
    await signInAs(null);
    await signInAs(firebaseUser('google.com', 'new', 'Nia'));
    await flushProfile();
    expect(api.profiles.new).toBeUndefined(); // nothing of Sam's was uploaded
    expect(ui).toMatchObject({ displayName: 'Nia', teleportY: null, bookmark: null });
    expect(ui.cursorColor).not.toBe('#51cf66');
    expect(storage.getItem('mcmp_view_w1')).toBeNull();
    expect(storage.getItem('mcmp_local_uid')).toBe('new');
  });

  it('keeps a cleared setting cleared', async () => {
    noteProfile('teleportY', '7');
    await flushProfile();
    expect(api.profiles.new.tpY).toBe(7);
    storage.setItem('mcmp_tpY', '7');
    storage.setItem('mcmp_view_gone', '{"zoom":3}');
    api.profiles.new.tpY = null; // cleared in another browser
    await signInAs(firebaseUser('google.com', 'new', 'Nia'));
    await flushProfile();
    expect([ui.teleportY, storage.getItem('mcmp_tpY'), storage.getItem('mcmp_view_gone')]).toEqual([null, null, null]);
    expect(api.profiles.new.tpY).toBeNull();
  });

  /** As before anyone ever signed in here, with settings of its own. */
  async function beforeAnySignIn() {
    await signInAs(null);
    storage.removeItem('mcmp_local_uid');
    ui.teleportY = '33'; ui.displayName = 'Before';
    storage.setItem('mcmp_view_w2', '{"zoom":5,"panX":0,"panY":0,"sel":null}');
  }

  it('does not bring old settings back onto a profile that was cleared', async () => {
    await beforeAnySignIn();
    api.profiles.new = api.blank(); // written once, then emptied
    await signInAs(firebaseUser('google.com', 'new', 'Nia'));
    await flushProfile();
    expect(api.profiles.new).toEqual(api.blank());
    expect([ui.teleportY, storage.getItem('mcmp_view_w2')]).toEqual([null, null]);
  });

  it("carries this browser's settings to the first account ever to sign in", async () => {
    await beforeAnySignIn();
    delete api.profiles.new;
    await signInAs(firebaseUser('google.com', 'new', 'Nia'));
    await flushProfile();
    expect(api.profiles.new).toMatchObject({ displayName: 'Before', tpY: 33, views: { w2: { zoom: 5 } } });
  });

  it('clears the last account even when another tab has already recorded the new one', async () => {
    storage.setItem('mcmp_local_uid', 'sam'); // the other tab switched first
    ui.bookmark = { x: 1, y: 2 };
    await signInAs(firebaseUser('google.com', 'blank', 'Blake'));
    await flushProfile();
    expect(ui).toMatchObject({ displayName: 'Blake', teleportY: null, bookmark: null });
    expect(api.profiles.blank).toBeUndefined();
  });

  it("saves no view after a switch until the new account's profile has been read", async () => {
    const patches = () => api.requests.filter(r => r.startsWith('PATCH'));
    const lookAround = async () => {
      api.requests.length = 0;
      noteView('w1');
      await flushProfile();
      return patches().length;
    };
    api.offline = true;
    await signInAs(firebaseUser('google.com', 'sam'));
    api.offline = false;
    expect(await lookAround()).toBe(0);
    api.offline = true; // the same account again, still unread
    await signInAs(firebaseUser('google.com', 'sam'));
    api.offline = false;
    expect(await lookAround()).toBe(0);
    expect(api.profiles.sam.views.w1).toMatchObject({ zoom: 12 });
    await signInAs(firebaseUser('google.com', 'sam'));
    ui.zoom = 3;
    expect(await lookAround()).toBe(1);
  });

  it('drops a waiting save as soon as the user changes', async () => {
    noteProfile('displayName', 'Unsent');
    api.requests.length = 0;
    const next = firebaseUser('google.com', 'new');
    firebase.user = next;
    const arriving = firebase.listener!(next); // the provider is still being looked up
    await flushProfile();
    expect(api.requests.filter(r => !r.includes('/api/me'))).toEqual([]);
    await arriving;
    await new Promise(r => setTimeout(r, 0));
    expect(api.profiles.sam.displayName).toBe('Stored Sam');
    expect(api.profiles.new.displayName).toBe('Before');
  });

  it('learns that an open workspace is its own on signing in', async () => {
    api.workspace = WORKSPACE;
    await signInAs(firebaseUser(null, 'guest'));
    await openWorkspace('w9');
    await new Promise(r => setTimeout(r, 0));
    expect(session.wsOwner).toBe('another user');
    await signInAs(firebaseUser('google.com', 'sam'));
    await new Promise(r => setTimeout(r, 0));
    expect(session.wsOwner).toBe('uid:sam');
    expect(canDeleteCurrent()).toBe(true);
    session.wsId = '';
  });

  describe('someone not on the editor list', () => {
    const errors = vi.spyOn(console, 'warn');
    beforeAll(async () => {
      errors.mockClear();
      api.canWrite = false; api.reason = 'not_listed';
      await signInAs(null);
      await signInAs(firebaseUser('google.com', 'stranger', 'Stray <b>'));
    });
    afterAll(() => { api.canWrite = true; errors.mockRestore(); session.wsId = ''; session.wsOwner = ''; });

    it('is read-only, and nothing about a profile is asked or reported', async () => {
      expect(session).toMatchObject({ role: 'viewer', provider: 'google', isAdmin: false });
      expect(canWrite()).toBe(false);
      noteProfile('teleportY', '5');
      await flushProfile();
      expect(api.requests).toEqual(['GET /api/me stranger', 'GET /api/workspaces stranger']);
      expect(errors).not.toHaveBeenCalled();
    });

    it('cannot save as, delete or upload', async () => {
      session.wsId = 'w9'; session.wsOwner = ''; // an unowned workspace is deletable by any writer
      applyRoleUI();
      expect([env.$('wsSaveAs').disabled, env.$('wsDelete').disabled]).toEqual([true, true]);
      api.requests.length = 0;
      vi.stubGlobal('Image', class { width = 1; height = 1; onload?: () => void; set src(_: string) { loaded = this.onload!(); } });
      let loaded: unknown;
      URL.createObjectURL = () => 'blob:x';
      loadFile(new File(['x'], 'x.png', { type: 'image/png' }));
      await loaded;
      expect(api.requests).toEqual([]);
      expect(env.$('wsStatus').textContent).toContain('sign in with an account on the editor list');
      expect(signInChoices()).toBe('an account on the editor list');
    });

    it('is told why without having to open the panel, and can close it', () => {
      expect(env.$('authOverlay').classList.contains('show')).toBe(true);
      expect(env.$('connLabel').textContent).toBe('Stray <b> · view-only');
      expect(env.$('conn').title).toContain('view-only');
      env.$('authClose').onclick();
      expect(env.$('authOverlay').classList.contains('show')).toBe(false);
    });

    it('is told why, and can sign out', () => {
      updateAuthOverlay();
      expect(env.$('authTitle').textContent).toBe('View-only account');
      expect(env.$('authMsg').innerHTML).toContain('email address is not on the editor list');
      expect(env.$('authMsg').innerHTML).not.toMatch(/verif|GitHub/);
      expect(env.$('authMsg').innerHTML).not.toContain('Stray');
      expect(env.$('authMsg').querySelector('b').textContent).toBe('Stray <b>');
      expect(['authGoogle', 'authGithub', 'authGuest', 'authSignout'].map(id => env.$(id).style.display)).toEqual(['none', 'none', 'none', '']);
    });

    it('is told what to do for how they signed in', async () => {
      const told = async (provider: string, reason: string | undefined) => {
        api.reason = reason;
        await signInAs(null);
        expect(session.viewOnlyReason).toBeNull();
        await signInAs(firebaseUser(provider, 'stranger', 'Stray <b>'));
        return env.$('authMsg').innerHTML;
      };
      for (const reason of ['unverified_email', 'not_listed', undefined]) {
        const github = await told('github.com', reason);
        expect(github).toContain('sign in with Google');
        expect(github).toContain('ask an admin to add your GitHub ID');
        expect(env.$('authOverlay').classList.contains('show')).toBe(true);
        expect(env.$('connLabel').textContent).toBe('old-github-login · view-only');
      }
      expect(await told('google.com', 'unverified_email')).toContain('its email address is not verified');
      for (const reason of ['not_listed', undefined, 'something new']) {
        expect(await told('google.com', reason)).not.toContain('verif');
      }
      expect(session.viewOnlyReason).toBeNull(); // a reason this build does not know
    });

    it('can write after an admin adds them and they sign in again', async () => {
      api.canWrite = true;
      await signInAs(firebaseUser('google.com', 'stranger', 'Stray <b>'));
      expect(session.role).toBe('writer');
      expect(env.$('authOverlay').classList.contains('show')).toBe(false);
      expect(env.$('connLabel').textContent).toBe('Stray <b>');
      expect(api.requests).toContain('GET /api/profile stranger');
      delete api.profiles.stranger;
    });
  });

  it('gives nobody the last person’s access while it is still being checked', async () => {
    api.isAdmin = true;
    await signInAs(firebaseUser('google.com', 'boss'));
    expect([canWrite(), session.isAdmin]).toEqual([true, true]);
    api.isAdmin = false;
    let open!: () => void;
    api.accessGate = new Promise(r => { open = r; });
    const next = firebaseUser('google.com', 'sam');
    firebase.user = next;
    const arriving = firebase.listener!(next);
    expect([canWrite(), session.isAdmin]).toEqual([false, false]);
    open(); api.accessGate = null;
    await arriving;
    await new Promise(r => setTimeout(r, 0));
    expect([canWrite(), session.isAdmin]).toEqual([true, false]);
  });

  it('offers Google with no extra scope, and redirects when the popup is blocked', async () => {
    const click = env.$('authGoogle').onclick;
    await click();
    expect(firebase.popups).toEqual(['google.com']);
    session.cloud!.auth.signInGoogle = async () => { throw Object.assign(new Error(), { code: 'auth/popup-blocked' }); };
    await click();
    expect(firebase.redirects).toEqual(['google.com']);
    expect(firebase.scopes).toEqual([]);
    expect(storage.getItem('mcmp_gh_login')).toBe('old-github-login'); // never replaced by a Google result
  });

  it('keeps the GitHub wording and login for GitHub users', async () => {
    await signInAs(null);
    await signInAs(firebaseUser('github.com', 'alex', 'Alex'));
    updateAuthOverlay();
    expect(session).toMatchObject({ provider: 'github', ghLogin: 'old-github-login' });
    expect(env.$('authMsg').innerHTML).toContain('Signed in with GitHub');
    expect(ownerKey()).toBe('old-github-login');
  });
});

describe('the live session follows who is signed in', () => {
  const ID = '0b7e3c1a-9d2f-4e6a-8c5b-1f2a3d4e5f60';
  const peers = { 'kit|c1': { name: 'Kit' } };
  const calls = async (act: () => unknown) => { live.calls.length = 0; await act(); return live.calls; };
  const workspace = { ...WORKSPACE, id: ID };
  beforeAll(async () => {
    api.workspace = workspace;
    await signInAs(null);
    await openWorkspace(ID);
  });
  afterAll(() => { session.wsId = ''; });

  it('joins as a guest, again as an editor, and leaves on signing out', async () => {
    expect(await calls(() => signInAs(firebaseUser(null, 'guest')))).toEqual([`join ${ID} true`]);
    live.onPeers(peers, true);
    expect(env.$('connLabel').textContent).toBe('Guest');
    expect(await calls(() => signInAs(firebaseUser('google.com', 'sam')))).toEqual([`join ${ID} true`]);
    live.onPeers(peers, true);
    expect(env.$('conn').title).toContain('Live · 2 online');
    expect(await calls(() => signInAs(null))).toEqual(['leave']);
    expect(session.peers).toEqual({});
    expect(env.$('peerStack').innerHTML).toBe('');
    expect(env.$('conn').title).not.toContain('Live');
  });

  it('leaves for someone who may only view', async () => {
    api.canWrite = false;
    expect(await calls(() => signInAs(firebaseUser('google.com', 'stranger')))).toEqual(['leave']);
    api.canWrite = true;
  });

  it('turns an editor who was removed into a viewer, and says so', async () => {
    await signInAs(firebaseUser('google.com', 'sam'));
    live.onPeers(peers, true);
    env.$('authOverlay').classList.remove('show');
    noteProfile('teleportY', '12');
    api.requests.length = 0;
    expect(await calls(() => live.options.host.onAccessRemoved())).toEqual(['leave']);
    await flushProfile();
    expect(api.requests).toEqual([]); // the waiting profile save was dropped
    expect(session).toMatchObject({ role: 'viewer', isAdmin: false, peers: {}, wsId: ID });
    expect(canWrite()).toBe(false);
    expect([env.$('wsSaveAs').disabled, env.$('wsDelete').disabled]).toEqual([true, true]);
    expect(env.$('authOverlay').classList.contains('show')).toBe(true);
    expect(env.$('authTitle').textContent).toBe('View-only account');
    expect(env.$('authMsg').innerHTML).toContain('This account is now view-only, because it is not on the editor list.');
    expect(env.$('connLabel').textContent).toContain('view-only');
  });
});
