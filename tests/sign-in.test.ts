/* The app's sign-in and profile wiring, with a stand-in for the page, Firebase and the API. */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from './fixtures';

const env = vi.hoisted(() => {
  const elements = new Map<string, any>();
  const element = (): any => {
    const children = new Map<string, any>();
    return {
      style: { setProperty() {} }, classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      value: '', textContent: '', innerHTML: '', disabled: false, checked: false,
      getContext: () => ({}), addEventListener() {}, removeAttribute() {}, appendChild() {},
      querySelector: (s: string) => children.get(s) ?? children.set(s, element()).get(s),
    };
  };
  const $ = (id: string) => elements.get(id) ?? elements.set(id, element()).get(id);
  return { $, element, elements };
});
vi.mock('../src/dom', () => ({
  $: env.$, $input: env.$, $button: env.$, $img: env.$, view: env.element(), main: env.element(), collist: env.element(), closest: () => null,
}));

const firebase = vi.hoisted(() => ({
  listener: null as null | ((u: any) => unknown),
  popups: [] as string[], redirects: [] as string[], scopes: [] as unknown[],
}));
vi.mock('https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js', () => ({ initializeApp: () => ({}) }));
vi.mock('https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js', () => {
  class GoogleAuthProvider { id = 'google.com'; addScope(s: string) { firebase.scopes.push(s); } }
  class GithubAuthProvider { id = 'github.com'; addScope(s: string) { firebase.scopes.push(s); } }
  return {
    GoogleAuthProvider, GithubAuthProvider,
    getAuth: () => ({ currentUser: { getIdToken: async () => 'token' } }),
    onAuthStateChanged: (_a: unknown, cb: (u: any) => unknown) => { firebase.listener = cb; },
    signInWithPopup: async (_a: unknown, p: any) => { firebase.popups.push(p.id); return { p }; },
    signInWithRedirect: async (_a: unknown, p: any) => { firebase.redirects.push(p.id); },
    getRedirectResult: async () => ({ providerId: 'google.com' }),
    getAdditionalUserInfo: (res: any) => ({ providerId: res.providerId ?? res.p.id, username: 'should-not-be-used' }),
    signInAnonymously: async () => {}, signOut: async () => {},
  };
});

const api = vi.hoisted(() => ({
  isAdmin: false,
  profile: { displayName: 'Stored Sam', cursorColor: '#51cf66', tpY: 90, bookmarks: {}, views: { w1: { zoom: 12, panX: -1, panY: -2, sel: null } } } as any,
  requests: [] as string[],
}));
const fakeFetch = async (path: string, init: any) => {
  api.requests.push(`${init.method} ${path}`);
  if (path === '/api/workspaces') return Response.json({ workspaces: [] });
  if (init.method === 'PUT') { api.profile = JSON.parse(init.body); return Response.json({ profile: api.profile }); }
  return Response.json({ profile: api.profile, isAdmin: api.isAdmin });
};

const storage = new MemoryStorage();
vi.stubGlobal('localStorage', storage);
vi.stubGlobal('window', { __MCMP_API__: { baseUrl: '', firebase: {} } });
vi.stubGlobal('location', { hostname: 'localhost', pathname: '/' });
vi.stubGlobal('document', { addEventListener() {}, visibilityState: 'visible', createElement: env.element });
vi.stubGlobal('requestAnimationFrame', () => 0);
vi.stubGlobal('fetch', fakeFetch);

const { initCloud } = await import('../src/workspace/cloud');
const { session, ownerKey } = await import('../src/state/session');
const { ui } = await import('../src/state/ui-settings');
const { canDeleteCurrent, initAccount, updateAuthOverlay } = await import('../src/ui/account');
const { flushProfile, noteProfile } = await import('../src/workspace/profile-sync');
const { currentPresence } = await import('../src/workspace/presence');

const firebaseUser = (provider: string | null, uid = 'sam', name: string | null = 'Sam <Smith>') => ({
  uid, displayName: name, isAnonymous: !provider, providerData: provider ? [{ providerId: provider }] : [],
  getIdTokenResult: async () => ({ signInProvider: provider }),
});
async function signInAs(user: ReturnType<typeof firebaseUser> | null) {
  api.requests.length = 0;
  await firebase.listener!(user);
  await new Promise(r => setTimeout(r, 0));
}

beforeAll(async () => {
  storage.setItem('mcmp_gh_login', 'old-github-login');
  storage.setItem('mcmp_username', 'old-github-login');
  await initCloud();
  initAccount();
});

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
    expect(api.profile).toMatchObject({ tpY: 64, displayName: 'Stored Sam' });
    expect(api.profile).not.toHaveProperty('isAdmin');
  });

  it('lets the owner or an ADMIN_UIDS user delete', async () => {
    const can = (wsOwner: string) => { session.wsOwner = wsOwner; return canDeleteCurrent(); };
    expect([can('uid:sam'), can('nobody'), can('another user')]).toEqual([true, false, false]);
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

  it('gives a new account the values only this browser has', async () => {
    api.profile = { displayName: null, cursorColor: null, tpY: null, bookmarks: {}, views: {} };
    await signInAs(null);
    await signInAs(firebaseUser('google.com', 'new'));
    await flushProfile();
    expect(api.profile).toMatchObject({ displayName: 'Stored Sam', cursorColor: '#51cf66', tpY: 64 });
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

it('offers no Google button, and loads no profile, without the API adapter (Firebase mode)', async () => {
  session.cloud = { auth: {} } as any;
  session.role = null;
  updateAuthOverlay();
  expect(env.$('authGoogle').style.display).toBe('none');
  expect(env.$('authMsg').textContent).toBe('Sign in with GitHub to create & edit shared workspaces and publish images. Or continue as a guest to view in read-only mode.');
});
