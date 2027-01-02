/* Live presence and live refresh: the real @fairground-co/live session and presence, with stand-ins for the API, Firebase and the page. */
import '@fairground-co/live/presence'; // loaded before the page stand-in exists: its UI parts look for a real one
import type { LiveSession, PresenceTransport, SessionAuth } from '@fairground-co/live/presence';
import { PRESENCE_COLORS as CAT_COLORS } from '@fairground-co/live/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Peers, Presence, WorkspaceDocument } from '../src/storage/types';
import { FakeApi, IMAGE, MemoryStorage } from './fixtures';

const env = await vi.hoisted(async () => (await import('./fixtures')).createPage());
vi.mock('../src/dom', () => env.dom);
const processImage = vi.hoisted(() => vi.fn());
vi.mock('../src/viewport/process-image', () => ({ processImage })); // needs a real canvas
vi.mock('../src/viewport/minimap', () => ({ drawMini() {} })); // so does this
const rtdb = vi.hoisted(() => ({ paths: [] as string[], emit: null as any }));
vi.mock('firebase/database', () => ({
  getDatabase: (app: any) => app.options.databaseURL,
  ref: (database: string, path: string) => `${database}/${path}`,
  onValue: (path: string, next: (s: any) => void) => { rtdb.paths.push(path); rtdb.emit = (v: unknown) => next({ val: () => v }); return () => {}; },
}));

vi.stubGlobal('localStorage', new MemoryStorage());
vi.stubGlobal('window', { setTimeout, clearTimeout, addEventListener() {}, removeEventListener() {} });
vi.stubGlobal('document', { addEventListener() {}, createElement: env.element });
vi.stubGlobal('requestAnimationFrame', () => 0);

const { DEFAULT_API_CONFIG } = await import('../src/config');
const { createLivePresence, toPresenceUser } = await import('../src/storage/live-presence');
const { createApiClient } = await import('../src/storage/api-adapter');
const { hexToPresenceColor, PRESENCE_COLORS, presenceColorToHex } = await import('../src/state/presence-colors');
const { session } = await import('../src/state/session');
const { project } = await import('../src/state/project-settings');
const { ui } = await import('../src/state/ui-settings');
const { handlePeers, renderPeerList } = await import('../src/ui/peers');
const { avatarUrl, drawPeerBadge } = await import('../src/viewport/peer-badge');
const { raster } = await import('../src/viewport/raster');
const { touchWorkspace } = await import('../src/workspace/autosave');
const { initWorkspaceControls, loadFile, loadSharedImage, openWorkspace } = await import('../src/workspace/workspaces');

const ID = '0b7e3c1a-9d2f-4e6a-8c5b-1f2a3d4e5f60', OTHER = '1b7e3c1a-9d2f-4e6a-8c5b-1f2a3d4e5f60';
const IMAGE2 = IMAGE.replace(/1$/, '2');
const settle = () => new Promise(r => setTimeout(r, 5));

/** The Realtime Database's side of one presence connection. */
class FakeTransport implements PresenceTransport {
  static all: FakeTransport[] = [];
  static get last() { return FakeTransport.all.at(-1)!; }
  handlers!: Parameters<PresenceTransport['open']>[0];
  entry: any = null;
  left = false;
  readonly connId = `own-${FakeTransport.all.push(this)}`;
  constructor(readonly session: LiveSession) {}
  open(handlers: FakeTransport['handlers']) { this.handlers = handlers; handlers.up(); }
  listen() {}
  async enter(entry: unknown) { this.entry = entry; }
  async change(fields: Record<string, unknown>) {
    this.entry = { ...this.entry, ...fields };
    for (const k in fields) if (fields[k] === null) delete this.entry[k];
  }
  async leave() { this.left = true; }
  /** Everyone here, this connection included, as the listener reports it. */
  send(others: Record<string, Record<string, object>>) {
    const stamp = { v: 1, mode: 'w', state: 'active', since: 1, seen: 1 };
    const tree: Record<string, any> = { me: { [this.connId]: { ...this.entry, ...stamp } } };
    for (const uid in others) for (const conn in others[uid]) (tree[uid] ??= {})[conn] = { ...stamp, ...others[uid][conn] };
    this.handlers.entries(tree);
  }
}

const me = { uid: 'me', login: 'uid:me', canJoinLive: true };
let mine: Presence, api: FakeApi, sessionStatus: number, sessionGate: Promise<void> | null;
let calls: { path: string; authorization: string | undefined }[], watches: { id: string; emit(v: unknown): void; deny(): void; stopped: boolean }[];
let onAccessRemoved: ReturnType<typeof vi.fn<() => void>>;

function connect(over: Partial<Parameters<typeof createLivePresence>[0]> = {}) {
  const client = createApiClient({ baseUrl: '', getToken: async () => 'id-token', identity: () => me, fetch: api.fetch });
  const auth = (): SessionAuth => ({ app: null, signIn: async () => 'me', dispose: async () => {} });
  const live = createLivePresence({
    config: DEFAULT_API_CONFIG, store: client.store, getToken: async () => 'id-token',
    host: { identity: () => me, presence: () => mine, onGitHubLogin() {}, onAccessRemoved },
    auth: auth(), transport: s => new FakeTransport(s),
    fetch: async (path, init) => {
      calls.push({ path: String(path), authorization: (init!.headers as Record<string, string>).Authorization });
      await sessionGate;
      return sessionStatus === 200 ? Response.json({ token: 't', mode: 'w' }) : new Response('{}', { status: sessionStatus });
    },
    watchRevision(_session, id, emit, deny) {
      const watch = { id, emit, deny, stopped: false };
      watches.push(watch);
      return () => { watch.stopped = true; };
    },
    ...over,
  });
  return { live, store: client.store };
}
const doc: WorkspaceDocument = {
  name: 'Sunset', owner: '', updatedAt: 1, imagePath: '', mapsW: 2, mapsH: 3, fit: 'cover', algo: 'ordered',
  startX: 16, startY: -32, colSize: 1.3, prefs: {}, done: ['0,0'], skip: [],
};

beforeEach(() => {
  mine = { name: 'Alex', login: '', color: '#51cf66', x: null, y: null, idle: false, ingame: false };
  me.canJoinLive = true;
  api = new FakeApi(); calls = []; watches = []; sessionStatus = 200; sessionGate = null;
  FakeTransport.all = [];
  onAccessRemoved = vi.fn();
});

describe('colours', () => {
  it('map to cat-1 … cat-12 and back without loss', () => {
    expect(PRESENCE_COLORS.map(hexToPresenceColor)).toEqual([...CAT_COLORS]);
    expect(CAT_COLORS.map(presenceColorToHex)).toEqual(PRESENCE_COLORS);
    expect(hexToPresenceColor('#FF5D5D')).toBe('cat-1');
  });
  it('fall back to one the database accepts', () => {
    expect(hexToPresenceColor('#4f9dff')).toBe('cat-8'); // the app's default, and the nearest to it
    for (const bad of ['', 'red', '#fff', '"><b>']) expect(hexToPresenceColor(bad)).toBe('cat-1');
    for (const bad of ['cat-0', 'cat-13', 'cat-', 'red', '__proto__']) expect(presenceColorToHex(bad as any)).toBe(PRESENCE_COLORS[0]);
  });
});

it('sends a picture only when there is a secure one', () => {
  const avatar = (login: string, photo?: string | null) => toPresenceUser({ ...mine, login }, photo).avatar;
  expect(avatar('octocat', 'https://p/x')).toBe('https://github.com/octocat.png?size=48');
  expect(avatar('', 'https://p/x')).toBe('https://p/x');
  expect(avatar('Octo Cat', 'https://p/x')).toBe('https://p/x'); // a display name, not a login
  for (const photo of ['http://p/x', 'javascript:alert(1)', '', null, undefined]) expect(toPresenceUser(mine, photo)).not.toHaveProperty('avatar');
});

describe('joining', () => {
  const join = async (live = connect().live, id = ID) => {
    const seen: [Peers, boolean][] = [];
    live.join(id, (peers, first) => seen.push([peers, first]));
    await settle();
    return { live, seen };
  };

  it('asks the API for a session as the signed-in person, and announces them', async () => {
    Object.assign(mine, { x: 48, y: 16, ingame: true });
    const { live } = await join(connect({ photoUrl: () => 'https://p/alex' }).live);
    expect(calls).toEqual([{ path: `/api/live/workspace/${ID}/session`, authorization: 'Bearer id-token' }]);
    expect(FakeTransport.last.entry).toMatchObject({ name: 'Alex', color: 'cat-5', avatar: 'https://p/alex', cur: { s: 'column', x: 48, y: 16 }, sel: 'ingame', state: 'active' });
    Object.assign(mine, { name: 'Al', color: '#e8590c', x: null, y: null, ingame: false, idle: true });
    live.update();
    await vi.waitFor(() => expect(FakeTransport.last.entry).toMatchObject({ name: 'Al', color: 'cat-12', state: 'idle' }));
    expect(FakeTransport.last.entry).not.toHaveProperty('cur');
    expect(FakeTransport.last.entry).not.toHaveProperty('sel');
    live.leave();
  });

  it('asks for nothing when the API would refuse, or for an id that is no live document', async () => {
    me.canJoinLive = false;
    await join();
    me.canJoinLive = true;
    await join(undefined, 'ws_ge500b6');
    expect(calls).toEqual([]);
  });

  it('reports each tab as its own peer, this one left out', async () => {
    const { live, seen } = await join();
    FakeTransport.last.send({
      me: { tab2: { name: 'Alex', color: 'cat-5', cur: { s: 'column', x: 1, y: 2 } } },
      sam: {
        a: { name: 'Sam', color: 'cat-1', avatar: 'https://p/sam', sel: 'ingame', cur: { s: 'column', x: 0, y: 0 } },
        b: { name: 'Sam', color: 'cat-2', state: 'idle', cur: { s: 'elsewhere', x: 9, y: 9 } },
      },
    });
    const blank = { login: '', avatar: undefined, idle: false, ingame: false, x: null, y: null };
    expect(seen).toEqual([[{
      'me|tab2': { ...blank, name: 'Alex', color: '#51cf66', x: 1, y: 2 },
      'sam|a': { ...blank, name: 'Sam', color: '#ff5d5d', avatar: 'https://p/sam', ingame: true, x: 0, y: 0 },
      'sam|b': { ...blank, name: 'Sam', color: '#ffa94d', idle: true },
    }, true]]);
    live.leave();
  });

  it('calls only the first list of people the baseline, and says nothing before it or on leaving', async () => {
    const { live, seen } = await join();
    expect(seen).toEqual([]); // connected, but nobody has been reported yet
    FakeTransport.last.send({});
    FakeTransport.last.send({ sam: { a: { name: 'Sam', color: 'cat-1' } } });
    FakeTransport.last.handlers.down();
    FakeTransport.last.handlers.up();
    await settle();
    live.leave();
    await settle();
    expect(seen.map(([peers, first]) => [Object.keys(peers), first])).toEqual([[[], true], [['sam|a'], false]]);
    expect(FakeTransport.last.left).toBe(true);
    expect(FakeTransport.last.session.ended).toBe('left');
    expect(watches.map(w => w.stopped)).toEqual([true]);
  });

  it('ignores a join that was overtaken by another', async () => {
    let open!: () => void;
    sessionGate = new Promise(r => { open = r; });
    const { live, seen } = await join();
    sessionGate = null;
    const second = await join(live, OTHER);
    open();
    await settle();
    expect(FakeTransport.all.map(t => t.session.id)).toEqual([OTHER]);
    expect(watches.map(w => w.id)).toEqual([OTHER]);
    FakeTransport.last.send({});
    expect([seen.length, second.seen.length]).toEqual([0, 1]);
    live.leave();
  });

  it('knows nobody in a workspace it has not joined', async () => {
    expect(await connect().live.peek(ID)).toEqual([]);
  });

  it('ends cleanly when access is removed', async () => {
    const { live, seen } = await join();
    FakeTransport.last.send({ sam: { a: { name: 'Sam', color: 'cat-1' } } });
    sessionStatus = 403;
    watches[0].deny();
    await settle();
    expect(onAccessRemoved).toHaveBeenCalledOnce();
    expect(seen.at(-1)).toEqual([{}, true]); // gone, without a notice for each person
    expect(seen).toHaveLength(2);
    expect([watches.length, watches[0].stopped, FakeTransport.last.left]).toEqual([1, true, true]);
    live.update(); // nothing left to send to
  });

  it('watches the workspace’s own entry in the app’s own database', async () => {
    const app = { options: DEFAULT_API_CONFIG.firebase } as any;
    const { live } = await join(connect({ watchRevision: undefined, auth: { app, signIn: async () => 'me', dispose: async () => {} } }).live);
    expect(rtdb.paths).toEqual([`https://fg-labs-mappainter.firebaseio.com/workspaceRev/${ID}`]);
    live.leave();
  });
});

describe('the revision ping', () => {
  async function watched() {
    const { live, store } = connect();
    api.put(ID, { ...doc, imageId: null });
    await store.load(ID);
    const refresh = vi.spyOn(store, 'refresh');
    live.join(ID, () => {});
    await settle();
    return { live, refresh, emit: (v: unknown) => watches.at(-1)!.emit(v) };
  }

  it('fetches again on every change after the first value, in either direction, and on a delete', async () => {
    const { live, refresh, emit } = await watched();
    emit(1);
    expect(refresh).not.toHaveBeenCalled();
    emit(1);
    expect(refresh).not.toHaveBeenCalled();
    for (const value of [2, 7, 3, null]) emit(value);
    expect(refresh.mock.calls).toEqual(Array(4).fill([ID]));
    live.leave();
  });

  it('takes a workspace with no entry yet as it is', async () => {
    const { live, refresh, emit } = await watched();
    emit(null);
    expect(refresh).not.toHaveBeenCalled();
    emit(2);
    expect(refresh).toHaveBeenCalledOnce();
    live.leave();
  });

  it('does not miss a save made between loading the workspace and listening', async () => {
    const { live, refresh, emit } = await watched();
    emit(2); // this tab loaded revision 1
    expect(refresh).toHaveBeenCalledOnce();
    live.leave();
  });

  it('listens again after a refusal, and still notices what changed meanwhile', async () => {
    const { live, refresh, emit } = await watched();
    emit(1);
    watches[0].deny();
    await settle();
    expect(watches).toHaveLength(2);
    emit(1);
    expect(refresh).not.toHaveBeenCalled();
    emit(2);
    expect(refresh).toHaveBeenCalledOnce();
    live.leave();
  });
});

/** Images that load when a test says so. */
function stubImages(): any[] {
  const images: any[] = [];
  vi.stubGlobal('Image', class { width = 128; height = 128; constructor() { images.push(this); } });
  return images;
}

describe('in the app', () => {
  const errors = vi.spyOn(console, 'warn');
  let cloud: ReturnType<typeof connect>;
  const upload = vi.fn();
  async function open({ imageId = null as string | null, view = null as object | null } = {}) {
    cloud = connect();
    Object.assign(session, {
      cloud: { ...cloud, images: { url: (path: string) => `/blob/${path}`, upload } }, role: 'writer', wsId: '', peers: {}, srcImage: null,
    });
    project.imagePath = '';
    api.put(ID, { ...doc, imageId });
    localStorage.setItem('mcmp_view_' + ID, JSON.stringify(view));
    await openWorkspace(ID);
    await settle();
    watches[0].emit(1);
    processImage.mockClear();
  }
  afterEach(() => { cloud.live.leave(); session.cloud = null; session.role = null; session.wsId = ''; });

  it("shows a collaborator's save and leaves this person's own view alone", async () => {
    await open();
    const own = { zoom: 20, panX: -5, panY: -7, selected: { x: 3, y: 16 }, sidebarCollapsed: true, displayName: 'Alex', cursorColor: '#51cf66', inGame: true };
    Object.assign(ui, structuredClone(own));
    api.put(ID, { ...api.rows.get(ID), name: 'By Sam', mapsW: 5, done: ['1,1'] });
    watches[0].emit(2);
    await settle();
    expect(project).toMatchObject({ mapsW: 5, done: new Set(['1,1']) });
    expect(env.$('wsTitle').innerHTML).toContain('By Sam');
    expect(processImage).toHaveBeenCalledOnce();
    expect(ui).toMatchObject(own);
    expect(FakeTransport.all).toHaveLength(1); // still the same session
  });

  it('loads the image once when a save arrives while it is on its way, and keeps the remembered view', async () => {
    const images = stubImages();
    await open({ imageId: IMAGE, view: { zoom: 11, panX: 1, panY: 2, sel: null } });
    api.put(ID, { ...api.rows.get(ID), name: 'By Sam' });
    watches[0].emit(2);
    await settle();
    expect(images).toHaveLength(1);
    images[0].onload();
    await settle();
    expect(ui).toMatchObject({ zoom: 11, panX: 1, panY: 2 });
    expect(project.imagePath).toBe(`${IMAGE}/sunset.png`);
  });

  describe('the view', () => {
    const own = { zoom: 20, panX: -5, panY: -7, selected: { x: 3, y: 16 } };
    /** Another image for the open workspace, saved by someone else, all the way to the screen. */
    async function changeImage(images: any[]) {
      api.put(ID, { ...api.rows.get(ID), imageId: IMAGE2 });
      watches.at(-1)!.emit(9);
      await settle();
      expect(images.at(-1).src).toBe(`/blob/${IMAGE2}/sunset.png`);
      images.at(-1).onload();
      await settle();
      expect(project.imagePath).toBe(`${IMAGE2}/sunset.png`);
    }
    beforeEach(() => {
      env.dom.view.getBoundingClientRect = () => ({ width: 500, height: 500 });
      Object.assign(raster, { W: 128, H: 128, baseIdx: new Int16Array(128 * 128).fill(-1) });
    });
    afterEach(() => { raster.baseIdx = null; });

    it.each([
      ['fitted', null, { zoom: 3, panX: 58, panY: 58 }],
      ['as remembered', { zoom: 11, panX: 1, panY: 2, sel: null }, { zoom: 11, panX: 1, panY: 2 }],
    ])('is %s for the first image, and left alone when a collaborator changes the image', async (_how, view, first) => {
      const images = stubImages();
      await open({ imageId: IMAGE, view });
      images[0].onload();
      await settle();
      expect(ui).toMatchObject(first);
      Object.assign(ui, structuredClone(own));
      await changeImage(images);
      expect(ui).toMatchObject(own);
    });

    it('is restored when the image is already on screen, and not again later', async () => {
      const images = stubImages();
      await open({ imageId: IMAGE });
      images[0].onload();
      await settle();
      localStorage.setItem('mcmp_view_' + ID, JSON.stringify({ zoom: 11, panX: 1, panY: 2, sel: null }));
      await openWorkspace(ID);
      await settle();
      expect(images).toHaveLength(1);
      expect(ui).toMatchObject({ zoom: 11, panX: 1, panY: 2 });
      Object.assign(ui, structuredClone(own));
      await changeImage(images);
      expect(ui).toMatchObject(own);
    });
  });

  describe('an image that arrives too late', () => {
    it.each([['loads', 'onload'], ['fails', 'onerror']])('changes nothing in the workspace opened since, if it %s', async (_how, event) => {
      const images = stubImages();
      await open({ imageId: IMAGE });
      api.put(OTHER, { ...doc, name: 'Other', imageId: null });
      await openWorkspace(OTHER);
      await settle();
      env.$('wsStatus').textContent = '';
      images[0][event]();
      expect([session.wsId, project.imagePath, session.srcImage, env.$('wsStatus').textContent]).toEqual([OTHER, '', null, '']);

      await openWorkspace(ID); // and it is asked for again when it is needed again
      await settle();
      expect(images).toHaveLength(2);
      images[0][event]();
      expect(session.srcImage).toBeNull();
      images[1].onload();
      expect(session.srcImage).toBe(images[1]);
    });

    it('does not start a workspace, once another was opened', async () => {
      const images = stubImages(), prompt = vi.fn(() => null);
      vi.stubGlobal('prompt', prompt);
      await open();
      loadSharedImage(`${IMAGE}/sunset.png`);
      expect(session.wsId).toBe('');
      await openWorkspace(ID);
      await settle();
      images[0].onload();
      expect(prompt).not.toHaveBeenCalled();
      expect(project).toMatchObject({ imagePath: '', done: new Set(['0,0']) });
    });

    it('is not shown after the workspace was deleted, or after its change was taken back', async () => {
      const images = stubImages();
      await open({ imageId: IMAGE });
      images[0].onload();
      for (const imageId of [IMAGE2, IMAGE]) {
        api.put(ID, { ...api.rows.get(ID), imageId });
        watches[0].emit(imageId);
        await settle();
      }
      images[1].onload();
      expect([project.imagePath, session.srcImage]).toEqual([`${IMAGE}/sunset.png`, images[0]]);

      api.put(ID, { ...api.rows.get(ID), imageId: IMAGE2 });
      watches[0].emit(8);
      await settle();
      api.rows.delete(ID);
      watches[0].emit(null);
      await settle();
      expect([images.length, session.wsId]).toEqual([3, '']);
      images[2].onload();
      expect([project.imagePath, session.srcImage]).toEqual([`${IMAGE}/sunset.png`, images[0]]);
    });

    it('is left out of the workspace opened while a file was loading or uploading', async () => {
      const images = stubImages(), prompt = vi.fn(() => null);
      vi.stubGlobal('prompt', prompt);
      const file = new File(['x'], 'mine.png', { type: 'image/png' });
      await open();
      loadFile(file);
      await openWorkspace(ID);
      await settle();
      await images[0].onload();
      expect(upload).not.toHaveBeenCalled();
      expect(session.srcImage).toBeNull();

      let uploaded!: (image: object) => void;
      upload.mockReturnValueOnce(new Promise(r => { uploaded = r; }));
      loadFile(file);
      const loaded = images[1].onload();
      await openWorkspace(ID);
      await settle();
      uploaded({ path: `${IMAGE}/mine.png`, name: 'mine.png' });
      await loaded;
      expect(prompt).not.toHaveBeenCalled();
      expect([session.wsId, project.imagePath]).toEqual([ID, '']);
    });
  });

  describe('a save that is still waiting', () => {
    const AUTOSAVE = 650;
    const wait = () => new Promise(r => setTimeout(r, AUTOSAVE));
    const writes = () => api.requests.map(r => r.method).filter(m => m !== 'GET');
    async function editThenDelete() {
      vi.stubGlobal('prompt', () => 'Sunset');
      initWorkspaceControls();
      await open();
      Object.assign(session, { isAdmin: true, wsNames: { [ID]: 'Sunset' } });
      project.mapsW = 7;
      touchWorkspace();
    }
    afterEach(() => { session.isAdmin = false; });

    it('does not run while its workspace is being deleted', async () => {
      await editThenDelete();
      let proceed!: () => void;
      const gate = new Promise<void>(r => { proceed = r; }), { remove } = cloud.store;
      const save = vi.spyOn(session.cloud!.store, 'save');
      session.cloud!.store.remove = async id => { await gate; await remove(id); };
      const deleting = env.$('wsDelete').onclick();
      await wait();
      expect(save).not.toHaveBeenCalled();
      proceed();
      await deleting;
      expect([writes(), api.rows.size, session.wsId]).toEqual([['DELETE'], 0, '']);
      expect(env.$('wsStatus').textContent).toBe('Deleted “Sunset”.');
    });

    it('still runs when the workspace could not be deleted', async () => {
      await editThenDelete();
      session.cloud!.store.remove = async () => { throw new Error('offline'); };
      await env.$('wsDelete').onclick();
      expect(env.$('wsStatus').textContent).toBe('Delete failed: offline');
      await wait();
      expect(api.rows.get(ID)).toMatchObject({ mapsW: 7, revision: 2 });
    });

    it.each([
      ['closed', () => loadSharedImage(`${IMAGE}/sunset.png`)],
      ['left for another', () => openWorkspace(OTHER)],
    ])('is dropped when its workspace is %s, even if it is opened again at once', async (_how, leave) => {
      stubImages();
      await open();
      touchWorkspace();
      await leave();
      await openWorkspace(ID);
      await wait();
      expect(writes()).toEqual([]);
    });
  });

  it('does not draw its own save again', async () => {
    await open();
    await session.cloud!.store.save(ID, { ...doc, name: 'Mine' });
    watches[0].emit(2);
    await settle();
    expect(api.requests.at(-1)!.method).toBe('GET');
    expect(processImage).not.toHaveBeenCalled();
  });

  it.each([
    ['its entry goes', () => watches[0].emit(null)],
    ['the API has no session for it any more', () => { sessionStatus = 404; watches[0].deny(); }],
  ])('lets go of a workspace someone deleted: %s', async (_how, notice) => {
    await open();
    FakeTransport.last.send({ sam: { a: { name: 'Sam', color: 'cat-1' } } });
    expect(Object.keys(session.peers)).toEqual(['sam|a']);
    expect([session.wsId, localStorage.getItem('mcmp_last_ws')]).toEqual([ID, ID]);
    api.rows.delete(ID);
    notice();
    await settle();
    expect(session).toMatchObject({ wsId: '', wsOwner: '', peers: {}, wsList: [] });
    expect(localStorage.getItem('mcmp_last_ws')).toBeNull();
    expect(env.$('wsStatus').textContent).toBe('This workspace was deleted.');
    expect(env.$('wsTitle').innerHTML).toContain('untitled');
    expect(env.$('wsSaveAs').disabled).toBe(true);
    expect([watches[0].stopped, FakeTransport.last.left]).toEqual([true, true]);
    expect(project.mapsW).toBe(2); // what was on screen stays
    expect(errors).not.toHaveBeenCalled();
  });
});

describe('drawing peers', () => {
  const evil = `<img src=x onerror="alert('1')">&`;
  const draw = (peers: Peers) => { session.peers = peers; renderPeerList(); return env.$('peerStack').innerHTML + env.$('peerPop').innerHTML; };

  it('never lets what a peer sent become markup', () => {
    const html = draw({
      [`${evil}|c`]: { name: evil, color: evil, avatar: `https://p/"${evil}`, x: 3, y: 0 },
      'b|c': { name: evil, color: '#fff' },
    });
    expect(html).not.toContain('<img src=x');
    expect(html.match(/<img/g)).toHaveLength(2); // the first peer's picture, in both places
    // Take out every tag with its quoted attributes: what is left is text, with nothing to open another.
    expect(html.replace(/<\/?[a-z]+(?: [a-z-]+="[^"<>]*")*>/g, '')).not.toMatch(/[<>"]/);
    expect(html).toContain('data-uid="&#60;img src=x onerror=&#34;alert(&#39;1&#39;)&#34;&#62;&#38;|c"');
  });

  it('shows a secure picture, else the GitHub one, else an initial', () => {
    expect(avatarUrl({ avatar: 'https://p/x', login: 'sam' })).toBe('https://p/x');
    expect(avatarUrl({ avatar: 'javascript:alert(1)', login: 'sam/../x' })).toBe('https://github.com/sam%2F..%2Fx.png?size=48');
    expect(avatarUrl({ avatar: 'http://p/x' })).toBeNull();
    expect(draw({ a: { name: ' zoë', avatar: 'http://p/x' } })).toContain('>Z</span>');
    expect(draw({ a: {} })).toContain('>?</span>');
  });

  it('draws the whole first character of a name on the map', () => {
    const drawn: string[] = [];
    const ctx: any = { fillText: (text: string) => drawn.push(text) };
    for (const method of ['save', 'restore', 'beginPath', 'arc', 'fill', 'stroke']) ctx[method] = () => {};
    for (const name of [' zoë', '😀 Al', '  ', undefined]) drawPeerBadge(ctx, 0, 0, 8, { name }, () => {});
    expect(drawn).toEqual(['Z', '😀', '?', '?']);
  });

  it('marks who is idle or in Minecraft, and announces only people who come or go later', () => {
    const toast = vi.spyOn(env.$('toasts'), 'appendChild');
    handlePeers({ a: { name: 'Ann', idle: true }, b: { name: 'Bo', ingame: true, x: 48, y: 0 } }, true);
    expect(toast).not.toHaveBeenCalled();
    expect(env.$('peerStack').innerHTML).toMatch(/peerav idle.*🟩/);
    expect(env.$('peerPop').innerHTML).toMatch(/Ann<.*idle.*Bo 🟩.*col 48/);
    handlePeers({ b: { name: 'Bo' }, c: { name: '<Cy>' } }, false);
    expect(toast.mock.calls.map(([el]: any) => el.textContent)).toEqual(['<Cy> joined the map painter', 'Ann left the map painter']);
  });
});

