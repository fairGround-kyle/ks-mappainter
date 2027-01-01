import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryBlobStore } from '../src/blobs.ts';
import { publishWorkspaceRevision, removeWorkspaceRevision, type RevisionDatabase } from '../src/live.ts';
import { ADMIN, ALEX, createMigratedDatabase, GUEST, PNG, project, SAM, startApp, STRANGER, viaGitHub, type ScratchDatabase } from './support.ts';

let db: ScratchDatabase;
let app: Awaited<ReturnType<typeof startApp>>;
const onWorkspaceCreated = vi.fn<(id: string, revision: number) => Promise<void>>();
const onWorkspaceUpdated = vi.fn<(id: string, revision: number) => Promise<void>>();
const onWorkspaceDeleted = vi.fn<(id: string) => Promise<void>>();

beforeAll(async () => {
  db = await createMigratedDatabase();
  app = await startApp({ pool: db.apiPool, onWorkspaceCreated, onWorkspaceUpdated, onWorkspaceDeleted, adminUids: new Set(['boss']) });
});
afterAll(async () => { await app?.close(); await db?.drop(); });
beforeEach(() => {
  onWorkspaceCreated.mockReset().mockResolvedValue();
  onWorkspaceUpdated.mockReset().mockResolvedValue();
  onWorkspaceDeleted.mockReset().mockResolvedValue();
  app.errors.length = 0;
});

const create = async (as = ALEX, body: object = project) => (await app.call('POST', '/api/workspaces', { as, body })).body.workspace;
const put = (id: string, revision: number | null, body: object = project, as = ALEX) =>
  app.call('PUT', `/api/workspaces/${id}`, { as, body, headers: revision === null ? {} : { 'If-Match': `"${revision}"` } });

describe('workspaces', () => {
  it('stores every project setting and gives the creator ownership', async () => {
    const id = randomUUID();
    const made = await app.call('POST', '/api/workspaces', { as: ALEX, body: { ...project, id } });
    expect(made.status).toBe(201);
    expect(made.headers.get('etag')).toBe('"1"');
    expect(made.body.workspace).toMatchObject({ ...project, id, revision: 1, ownerUid: 'alex', imageName: null });
    expect((await app.call('GET', `/api/workspaces/${id}`)).body).toEqual(made.body);
    expect((await app.call('GET', '/api/workspaces')).body.workspaces).toContainEqual(expect.objectContaining({ id, name: 'Sunset', revision: 1 }));
    expect((await app.call('POST', '/api/workspaces', { as: ALEX, body: { ...project, id } })).status).toBe(409);
  });

  it('answers 409 with the current workspace when the revision is stale, and changes nothing', async () => {
    const { id } = await create();
    expect(await put(id, 1, { ...project, name: 'By Sam' }, SAM)).toMatchObject({ status: 200, body: { workspace: { revision: 2, ownerUid: 'alex' } } });
    const stale = await put(id, 1, { ...project, name: 'By Alex' });
    expect(stale).toMatchObject({ status: 409, body: { error: 'stale_revision', workspace: { name: 'By Sam', revision: 2 } } });
    expect((await app.call('PUT', `/api/workspaces/${id}`, { as: ALEX, body: { ...project, revision: 1 } })).status).toBe(409);
    expect((await app.call('GET', `/api/workspaces/${id}`)).body.workspace).toMatchObject({ name: 'By Sam', revision: 2 });
    expect(onWorkspaceUpdated.mock.calls).toEqual([[id, 2]]);
  });

  it('lets exactly one of many simultaneous writes through', async () => {
    const { id } = await create();
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => put(id, 1, { ...project, name: `Writer ${i}` })));
    expect(results.map((r) => r.status).sort()).toEqual([200, ...Array(7).fill(409)]);
    expect((await app.call('GET', `/api/workspaces/${id}`)).body.workspace.revision).toBe(2);
  });

  it('needs one well-formed revision', async () => {
    const { id } = await create();
    expect((await put(id, null)).status).toBe(428);
    expect((await app.call('PUT', `/api/workspaces/${id}`, { as: ALEX, body: project, headers: { 'If-Match': '*' } })).status).toBe(400);
    expect((await put(id, 1, { ...project, revision: 2 })).status).toBe(400);
    for (const tooLarge of [2_147_483_648, 3_000_000_000]) { // does not fit the integer column
      expect((await put(id, tooLarge)).status).toBe(400);
      expect((await put(id, null, { ...project, revision: tooLarge })).status).toBe(422);
      expect((await app.call('DELETE', `/api/workspaces/${id}`, { as: ALEX, headers: { 'If-Match': `"${tooLarge}"` } })).status).toBe(400);
    }
    expect((await put(id, 2_147_483_647)).status).toBe(409);
    expect((await app.call('PUT', `/api/workspaces/${id}`, { as: ALEX, body: project, headers: { 'If-Match': 'W/"1"' } })).status).toBe(200);
    expect((await put(randomUUID(), 1)).status).toBe(404);
  });

  it('keeps an update whose hook fails, and logs the failure', async () => {
    const { id } = await create();
    onWorkspaceUpdated.mockRejectedValueOnce(new Error('RTDB is down'));
    expect((await put(id, 1)).status).toBe(200);
    expect(app.errors).toHaveLength(1);
  });

  it('reports a committed delete, and keeps it when the hook fails', async () => {
    const { id } = await create();
    expect((await app.call('DELETE', `/api/workspaces/${id}`, { as: SAM })).status).toBe(403);
    expect(onWorkspaceDeleted).not.toHaveBeenCalled();
    onWorkspaceDeleted.mockRejectedValueOnce(new Error('RTDB is down'));
    expect((await app.call('DELETE', `/api/workspaces/${id}`, { as: ALEX })).status).toBe(204);
    expect(onWorkspaceDeleted.mock.calls).toEqual([[id]]);
    expect(app.errors).toHaveLength(1);
    expect((await app.call('GET', `/api/workspaces/${id}`)).status).toBe(404);
  });

  it('reports a create, and keeps it when the hook fails', async () => {
    onWorkspaceCreated.mockRejectedValueOnce(new Error('RTDB is down'));
    const made = await app.call('POST', '/api/workspaces', { as: ALEX, body: project });
    expect(made.status).toBe(201);
    expect(onWorkspaceCreated.mock.calls).toEqual([[made.body.workspace.id, 1]]);
    expect(app.errors).toHaveLength(1);
  });

  it('still announces a workspace made again after its delete hook failed', async () => {
    let stored: number | null = null;
    const database: RevisionDatabase = {
      ref: () => ({
        transaction: async (update) => { stored = update(stored); },
        remove: async () => { throw new Error('RTDB is down'); },
      }),
    };
    const publish = (id: string, revision: number) => publishWorkspaceRevision(database, id, revision);
    onWorkspaceCreated.mockImplementation(publish);
    onWorkspaceUpdated.mockImplementation(publish);
    onWorkspaceDeleted.mockImplementation((id) => removeWorkspaceRevision(database, id));
    const { id } = await create();
    await put(id, 1);
    await put(id, 2);
    expect(stored).toBe(3);
    expect((await app.call('DELETE', `/api/workspaces/${id}`, { as: ALEX })).status).toBe(204);
    await create(ALEX, { ...project, id });
    expect(stored).toBe(4);
    await put(id, 1);
    expect(stored).toBe(5);
  });

  it('runs the hooks of one workspace in order', async () => {
    const { id } = await create();
    const events: string[] = [];
    let finishUpdate!: () => void;
    onWorkspaceUpdated.mockImplementationOnce(async () => {
      events.push('update started');
      await new Promise<void>((resolve) => { finishUpdate = resolve; });
      events.push('update finished');
    });
    onWorkspaceDeleted.mockImplementationOnce(async () => { events.push('delete'); });
    const updating = put(id, 1);
    await vi.waitFor(() => expect(events).toEqual(['update started']));
    const deleting = app.call('DELETE', `/api/workspaces/${id}`, { as: ALEX });
    await vi.waitFor(async () => expect((await app.call('GET', `/api/workspaces/${id}`)).status).toBe(404));
    await new Promise((resolve) => setTimeout(resolve, 50)); // room for a hook that did not wait
    expect(events).toEqual(['update started']);
    const other = await create(); // another workspace does not wait
    expect((await put(other.id, 1)).status).toBe(200);
    finishUpdate();
    expect((await updating).status).toBe(200);
    expect((await deleting).status).toBe(204);
    expect(events).toEqual(['update started', 'update finished', 'delete']);
  });

  it('refuses UI settings, bad values and an image that does not exist', async () => {
    const { id } = await create();
    for (const bad of [{ zoom: 8 }, { ownerUid: 'sam' }, { mapsW: 33 }, { fit: 'zoomed' }, { name: ' ' }, { done: ['1;2'] }, { startX: 1.5 }]) {
      expect((await put(id, 1, { ...project, ...bad })).status, JSON.stringify(bad)).toBe(422);
    }
    expect(await put(id, 1, { ...project, imageId: randomUUID() })).toMatchObject({ status: 422, body: { error: 'missing_reference' } });
    expect((await app.call('POST', '/api/workspaces', { as: ALEX, body: { ...project, id: 'ws_abc1234' } })).status).toBe(422);
    expect((await app.call('PUT', `/api/workspaces/${id}`, { as: ALEX, body: Buffer.from('{') })).status).toBe(400);
  });

  it('refuses characters PostgreSQL cannot store', async () => {
    const { id } = await create();
    for (const bad of ['a\0b', 'a\ud800b']) {
      for (const over of [{ name: bad }, { prefs: { 1: { order: [bad] } } }, { prefs: { 1: { excl: [bad] } } }, { prefs: { [bad]: {} } }, { done: [bad] }]) {
        expect((await put(id, 1, { ...project, ...over })).status, JSON.stringify(over)).toBe(422);
      }
      const profile = { displayName: null, cursorColor: null, tpY: null, bookmarks: {}, views: {} };
      for (const over of [{ displayName: bad }, { bookmarks: { [bad]: { x: 0, y: 0 } } }, { views: { [bad]: {} } }]) {
        expect((await app.call('PUT', '/api/profile', { as: ALEX, body: { ...profile, ...over } })).status, JSON.stringify(over)).toBe(422);
      }
    }
    expect((await app.call('POST', '/api/images?filename=a%00b.png', { as: ALEX, body: PNG })).body.image.filename).toBe('a_b.png');
    expect(app.errors).toEqual([]);
  });

  it('are deleted only by the owner or an admin', async () => {
    const [mine, other] = [await create(), await create()];
    expect((await app.call('DELETE', `/api/workspaces/${mine.id}`, { as: SAM })).status).toBe(403);
    expect((await app.call('DELETE', `/api/workspaces/${mine.id}`, { as: ALEX, headers: { 'If-Match': '"9"' } })).status).toBe(409);
    expect((await app.call('DELETE', `/api/workspaces/${mine.id}`, { as: ALEX })).status).toBe(204);
    expect((await app.call('GET', `/api/workspaces/${mine.id}`)).status).toBe(404);
    expect((await app.call('DELETE', `/api/workspaces/${other.id}`, { as: 'google.com:boss' })).status).toBe(204);
  });
});

describe('sign-in', () => {
  it('lets everyone read, and only people on the allowlist write', async () => {
    const { id } = await create();
    const { body: { image } } = await app.call('POST', '/api/images?filename=a.png', { as: ALEX, body: PNG });
    // A custom token is what a live session, or another app in the shared user pool, signs in with.
    for (const [as, status, error] of [
      [undefined, 401, 'sign_in_required'], [GUEST, 403, 'read_only'], [STRANGER, 403, 'not_allowed'], ['github.com:stranger', 403, 'not_allowed'],
      ['google.com:alex:::unverified', 403, 'not_allowed'], ['github.com:alex:::unverified', 403, 'not_allowed'],
      ['custom:alex', 403, 'not_allowed'], ['microsoft.com:alex', 403, 'not_allowed'],
      ['custom:boss', 403, 'not_allowed'], // ADMIN_UIDS needs one of the two providers as well
    ] as const) {
      for (const path of ['/api/workspaces', `/api/workspaces/${id}`, '/api/images', `/api/images/${image.id}/blob`]) {
        expect((await app.call('GET', path, { as })).status).toBe(200);
      }
      expect(await app.call('POST', '/api/workspaces', { as, body: project }), as).toMatchObject({ status, body: { error } });
      expect((await app.call('PUT', `/api/workspaces/${id}`, { as, body: project, headers: { 'If-Match': '"1"' } })).status).toBe(status);
      expect((await app.call('DELETE', `/api/workspaces/${id}`, { as })).status).toBe(status);
      expect((await app.call('POST', '/api/images', { as, body: PNG })).status).toBe(status);
      expect((await app.call('GET', '/api/profile', { as })).status).toBe(status);
      expect((await app.call('PUT', '/api/profile', { as, body: {} })).status).toBe(status);
      expect((await app.call('PATCH', '/api/profile', { as, body: {} })).status).toBe(status);
    }
  });

  it('matches the allowlist by address in any case, whatever the uid', async () => {
    const as = 'github.com:alex-elsewhere::Alex@Example.COM';
    expect((await app.call('POST', '/api/workspaces', { as, body: project })).body.workspace.ownerUid).toBe('alex-elsewhere');
  });

  it('tells the app what its user may do', async () => {
    const me = async (as?: string) => (await app.call('GET', '/api/me', { as })).body;
    const nothing = { canWrite: false, isAdmin: false, role: null };
    expect(await me()).toEqual({ signedIn: false, isGuest: false, ...nothing });
    expect(await me(GUEST)).toEqual({ signedIn: true, isGuest: true, ...nothing });
    for (const [as, reason] of [
      [STRANGER, 'not_listed'], ['custom:alex', 'not_listed'], ['google.com:alex:::unverified', 'unverified_email'], [viaGitHub('alex', 404), 'unverified_email'],
    ] as const) expect(await me(as), as).toEqual({ signedIn: true, isGuest: false, ...nothing, reason });
    expect(await me(ALEX)).toEqual({ signedIn: true, isGuest: false, canWrite: true, isAdmin: false, role: 'editor' });
    for (const as of [ADMIN, 'google.com:boss', 'github.com:boss:::unverified']) {
      expect(await me(as), as).toEqual({ signedIn: true, isGuest: false, canWrite: true, isAdmin: true, role: 'admin' });
    }
    expect((await app.call('GET', '/api/me', { as: 'forged' })).status).toBe(401);
  });

  it('refuses a bad token rather than treating it as a guest, and does not blame it for an outage', async () => {
    expect((await app.call('GET', '/api/workspaces', { as: 'forged' })).status).toBe(401);
    expect((await app.call('GET', '/api/workspaces', { as: 'google.com:alex:tenant1' })).status).toBe(401);
    expect((await app.call('GET', '/api/workspaces', { headers: { Authorization: 'Basic abc' } })).status).toBe(401);
    expect((await app.call('GET', '/api/workspaces', { as: 'outage' })).status).toBe(503);
  });
});

describe('images', () => {
  it('stores the bytes in the blob store and serves them back', async () => {
    const made = await app.call('POST', `/api/images?filename=${encodeURIComponent('../a "b"<img>.png')}`, { as: SAM, body: PNG, headers: { 'Content-Type': 'text/html' } });
    expect(made.status).toBe(201);
    const { image } = made.body;
    expect(image).toMatchObject({ filename: 'a_b_img_.png', contentType: 'image/png', width: 1, height: 1, uploaderUid: 'sam' });
    expect(image).not.toHaveProperty('objectKey');
    const blob = await app.call('GET', `/api/images/${image.id}/blob`);
    expect(blob.body.equals(PNG)).toBe(true);
    expect(blob.headers.get('content-type')).toBe('image/png');
    expect(blob.headers.get('cache-control')).toContain('immutable');
    expect((await app.call('GET', '/api/images')).body.images).toContainEqual(image);

    const workspace = await create(ALEX, { ...project, imageId: image.id });
    expect(workspace).toMatchObject({ imageId: image.id, imageName: 'a_b_img_.png' });
  });

  it('refuses what is not a plain image, or is too large', async () => {
    const before = app.blobs.objects.size;
    expect((await app.call('POST', '/api/images', { as: ALEX, body: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>') })).status).toBe(415);
    expect((await app.call('POST', '/api/images', { as: ALEX, body: Buffer.from('hello') })).status).toBe(415);
    expect((await app.call('GET', '/api/images/nope/blob')).status).toBe(404);
    expect(app.blobs.objects.size).toBe(before);
  });

  it('leaves no object behind when the row cannot be written', async () => {
    const blobs = createMemoryBlobStore();
    let connections = 0;
    const broken = Object.assign(Object.create(db.apiPool), {
      // The first is to look up who is asking.
      connect: () => (connections++ ? Promise.reject(new Error('no database')) : db.apiPool.connect()),
    });
    const other = await startApp({ pool: broken, blobs });
    expect((await other.call('POST', '/api/images', { as: ALEX, body: PNG })).status).toBe(500);
    expect(connections).toBe(2);
    expect(blobs.objects.size).toBe(0);
    await other.close();
  });
});

describe('profiles', () => {
  const mine = {
    displayName: 'Alex', cursorColor: '#51cf66', tpY: 80,
    bookmarks: { ws_1: { x: 9, y: 0 } }, views: { ws_1: { zoom: 20, panX: -5, panY: -7.5, sel: { x: 3, y: 16 } } },
  };

  it('belong to the caller: no request can read or write someone else’s', async () => {
    expect((await app.call('GET', '/api/profile', { as: ALEX })).body.profile).toEqual({ displayName: null, cursorColor: null, tpY: null, bookmarks: {}, views: {} });
    expect((await app.call('PUT', '/api/profile', { as: ALEX, body: mine })).body.profile).toEqual(mine);
    expect((await app.call('PUT', '/api/profile', { as: SAM, body: { ...mine, displayName: 'Sam' } })).status).toBe(200);
    expect((await app.call('PUT', '/api/profile', { as: SAM, body: { ...mine, uid: 'alex' } })).status).toBe(422);
    expect((await app.call('PUT', '/api/profile?uid=alex', { as: SAM, body: { ...mine, displayName: 'Sam 2' } })).status).toBe(200);
    expect((await app.call('GET', '/api/profile/alex', { as: SAM })).status).toBe(404);
    expect((await app.call('GET', '/api/profile', { as: ALEX })).body.profile).toEqual(mine);
    expect((await app.call('GET', '/api/profile?uid=alex', { as: SAM })).body.profile.displayName).toBe('Sam 2');
  });

  it('patch only what is named, and keep every write made at once', async () => {
    const patch = async (body: unknown) => app.call('PATCH', '/api/profile', { as: 'github.com:racer', body });
    const at = (x: number) => ({ x, y: 0 });
    // The first writes of a new person race to create the row.
    const writes = await Promise.all([
      patch({ displayName: 'Alex' }), patch({ tpY: 80 }),
      ...Array.from({ length: 8 }, (_, i) => patch({ bookmarks: { [`ws_${i}`]: at(i) } })),
      patch({ views: { ws_1: { zoom: 4 } } }),
    ]);
    expect(writes.map((r) => r.status)).toEqual(Array(11).fill(200));
    const { body } = await patch({ bookmarks: { ws_0: null }, cursorColor: '#51CF66', tpY: null });
    expect(body.profile).toMatchObject({ displayName: 'Alex', cursorColor: '#51cf66', tpY: null, views: { ws_1: { zoom: 4 } } });
    expect(Object.keys(body.profile.bookmarks).sort()).toEqual(Array.from({ length: 7 }, (_, i) => `ws_${i + 1}`));
    expect((await app.call('GET', '/api/profile', { as: 'google.com:other' })).body.profile.displayName).toBeNull();
  });

  it('keep at most 500 entries, the patched ones among them', async () => {
    const many = (from: number, n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`ws_${from + i}`, { x: 0, y: 0 }]));
    await app.call('PATCH', '/api/profile', { as: 'github.com:hoarder', body: { bookmarks: many(0, 500) } });
    const { bookmarks } = (await app.call('PATCH', '/api/profile', { as: 'github.com:hoarder', body: { bookmarks: many(500, 2) } })).body.profile;
    expect(Object.keys(bookmarks)).toHaveLength(500);
    expect(bookmarks).toHaveProperty('ws_501');
  });

  it('refuse a patch from a guest, or with something unknown in it', async () => {
    expect((await app.call('PATCH', '/api/profile', { as: GUEST, body: {} })).status).toBe(403);
    expect((await app.call('PATCH', '/api/profile', { body: {} })).status).toBe(401);
    expect((await app.call('PATCH', '/api/profile', { as: ALEX, body: { uid: 'sam' } })).status).toBe(422);
  });

  it('say whether one was ever written, even after everything in it is cleared', async () => {
    const as = 'google.com:fresh';
    const read = async () => (await app.call('GET', '/api/profile', { as })).body;
    expect((await read()).exists).toBe(false);
    await app.call('PATCH', '/api/profile', { as, body: { tpY: 80 } });
    await app.call('PATCH', '/api/profile', { as, body: { tpY: null } });
    expect(await read()).toMatchObject({ exists: true, profile: { displayName: null, cursorColor: null, tpY: null, bookmarks: {}, views: {} } });
  });

  it('tell only an admin that they are one', async () => {
    for (const as of [ADMIN, 'google.com:boss']) expect((await app.call('GET', '/api/profile', { as })).body.isAdmin).toBe(true);
    expect((await app.call('GET', '/api/profile', { as: ALEX })).body.isAdmin).toBe(false);
  });

  it('treat a blank name as not set', async () => {
    for (const displayName of ['', '   ']) {
      expect((await app.call('PUT', '/api/profile', { as: ALEX, body: { ...mine, displayName } })).body.profile).toEqual({ ...mine, displayName: null });
    }
  });

  it('do not change when a collaborator saves the workspace', async () => {
    await app.call('PUT', '/api/profile', { as: ALEX, body: mine });
    const { id } = await create();
    await put(id, 1, { ...project, name: 'By Sam' }, SAM);
    expect((await app.call('GET', '/api/profile', { as: ALEX })).body.profile).toEqual(mine);
  });
});

describe('live sessions', () => {
  const session = (id: string, as?: string, kind = 'workspace') => app.call('POST', `/api/live/${kind}/${id}/session`, { as });

  it('mint a write claim for writers and a read claim for guests', async () => {
    const { id } = await create();
    const before = Date.now();
    const { status, body } = await session(id, ALEX);
    expect(status).toBe(200);
    expect(body).toMatchObject({ docId: `workspace_${id}`, mode: 'w' });
    const { uid, claims: { lv } } = JSON.parse(body.token);
    expect(uid).toBe('alex');
    expect(lv).toEqual({ a: 'mappainter', d: `workspace_${id}`, m: 'w', i: expect.any(Number), x: lv.i + 3_600_000 });
    expect(lv.i).toBeGreaterThanOrEqual(before);
    expect(body.expiresAt).toBe(lv.x);
    expect((await session(id, GUEST)).body.mode).toBe('r');
  });

  it('are refused without sign-in, and for anything that is not a workspace', async () => {
    const { id } = await create();
    expect((await session(id)).status).toBe(401);
    expect((await session(randomUUID(), ALEX)).status).toBe(404);
    expect((await session(id, ALEX, 'plan')).status).toBe(404);
    expect((await session('ws_abc', ALEX)).status).toBe(404);
  });

  it('tell a workspace that is gone (404) from a person who may not open it (403)', async () => {
    const { id } = await create();
    for (const as of [STRANGER, 'google.com:alex:::unverified', 'custom:alex', 'microsoft.com:alex']) {
      expect(await session(id, as), as).toMatchObject({ status: 403, body: { error: 'access_removed' } });
      expect(await session(randomUUID(), as), as).toMatchObject({ status: 404, body: { error: 'not_found' } });
    }
    expect((await session(randomUUID(), GUEST)).status).toBe(404);
    expect((await session(id, ADMIN)).body.mode).toBe('w');
  });

  it('read the permission after fixing the claim’s time, so a removal in between outdates it', async () => {
    const { id } = await create();
    const seen: number[] = [];
    const slow = Object.assign(Object.create(db.apiPool), { connect: async () => { seen.push(Date.now()); return db.apiPool.connect(); } });
    const other = await startApp({ pool: slow });
    const { body } = await other.call('POST', `/api/live/workspace/${id}/session`, { as: ALEX });
    await other.close();
    expect(seen).toHaveLength(2); // the workspace, then the allowlist
    expect(JSON.parse(body.token).claims.lv.i).toBeLessThanOrEqual(seen[0]!);
  });
});

describe('the editor allowlist', () => {
  const editor = (method: string, email: string, body?: object, as = ADMIN, to = app) => to.call(method, `/api/editors/${encodeURIComponent(email)}`, { as, body });
  const uidOf = async (email: string) => (await db.admin.query('SELECT uid FROM allowed_editors WHERE principal = $1', [email])).rows[0]?.uid;

  it('is seen and changed only by an admin', async () => {
    for (const [as, status, error] of [[undefined, 401, 'sign_in_required'], [GUEST, 403, 'read_only'], [STRANGER, 403, 'not_allowed'], [ALEX, 403, 'not_admin']] as const) {
      expect(await app.call('GET', '/api/editors', { as })).toMatchObject({ status, body: { error } });
      expect((await app.call('PUT', '/api/editors/stranger@example.com', { as, body: { role: 'admin' } })).status).toBe(status);
      expect((await app.call('DELETE', '/api/editors/sam@example.com', { as })).status).toBe(status);
    }
    expect(await uidOf('stranger@example.com')).toBeUndefined();
    expect((await app.call('GET', '/api/editors', { as: 'google.com:boss' })).body.editors).toContainEqual(expect.objectContaining({ principal: 'sam@example.com', role: 'editor' }));
  });

  it('adds, changes and removes someone, with effect on their next request', async () => {
    const pat = 'google.com:pat';
    const canWrite = async () => (await app.call('GET', '/api/me', { as: pat })).body.canWrite;
    expect(await canWrite()).toBe(false);
    expect(await editor('PUT', 'Pat@Example.com', { role: 'editor', note: ' Builder ' }))
      .toMatchObject({ status: 201, body: { editor: { principal: 'pat@example.com', role: 'editor', note: 'Builder', uid: null } } });
    expect(await canWrite()).toBe(true);
    expect(await uidOf('pat@example.com')).toBe('pat');
    expect(await editor('PUT', 'pat@example.com', { role: 'admin' })).toMatchObject({ status: 200, body: { editor: { role: 'admin', note: 'Builder', uid: 'pat' } } });
    expect((await app.call('GET', '/api/editors', { as: pat })).status).toBe(200);
    expect((await editor('PUT', 'pat@example.com', { role: 'editor', note: null })).body.editor).toMatchObject({ role: 'editor', note: null });
    expect(await editor('DELETE', 'pat@example.com')).toMatchObject({ status: 200, body: { editor: { principal: 'pat@example.com' }, liveSessions: 'until_expiry' } });
    expect(await canWrite()).toBe(false);
    expect((await app.call('POST', '/api/workspaces', { as: pat, body: project })).status).toBe(403);
    expect((await editor('DELETE', 'pat@example.com')).status).toBe(404);
  });

  it('refuses what is not an address, or not a known role', async () => {
    for (const bad of ['pat', '@', 'a b@example.com', 'p\u212A@example.com', 'github:', 'github:octocat', 'github:0', 'github:042', 'github:-4', 'github:4\0', `github:1${'0'.repeat(20)}`, 'gitlab:42', '42']) {
      expect(await editor('PUT', bad, { role: 'editor' }), bad).toMatchObject({ status: 422, body: { error: 'invalid_principal' } });
    }
    expect((await app.call('DELETE', '/api/editors/%E0%A4%A', { as: ADMIN })).status).toBe(422);
    for (const bad of [{}, { role: 'owner' }, { role: 'editor', uid: 'x' }]) expect((await editor('PUT', 'pat@example.com', bad)).status).toBe(422);
  });

  it('keeps an admin from shutting themselves out, and always keeps one admin', async () => {
    expect(await editor('DELETE', 'root@example.com')).toMatchObject({ status: 409, body: { error: 'own_access' } });
    expect(await editor('PUT', 'root@example.com', { role: 'editor' })).toMatchObject({ status: 409, body: { error: 'own_access' } });
    expect((await editor('PUT', 'root@example.com', { role: 'admin', note: 'me' })).status).toBe(200);
    // The break-glass admin is not on the list, so could otherwise empty it.
    expect(await editor('DELETE', 'root@example.com', undefined, 'google.com:boss')).toMatchObject({ status: 409, body: { error: 'last_admin' } });
    expect(await editor('PUT', 'root@example.com', { role: 'editor' }, 'google.com:boss')).toMatchObject({ status: 409, body: { error: 'last_admin' } });
  });

  it('lets only one of two admins removing each other succeed', async () => {
    for (let i = 0; i < 5; i++) {
      expect((await editor('PUT', 'kim@example.com', { role: 'admin' })).status).toBeLessThan(300);
      await db.admin.query("INSERT INTO allowed_editors (principal, role) VALUES ('root@example.com', 'admin') ON CONFLICT DO NOTHING");
      await Promise.all([editor('DELETE', 'root@example.com', undefined, 'google.com:kim'), editor('DELETE', 'kim@example.com')]);
      const { rows } = await db.admin.query("SELECT principal FROM allowed_editors WHERE role = 'admin'");
      expect(rows).toHaveLength(1);
      await db.admin.query("INSERT INTO allowed_editors (principal, role) VALUES ('root@example.com', 'admin') ON CONFLICT DO NOTHING");
      await db.admin.query("DELETE FROM allowed_editors WHERE principal = 'kim@example.com'");
    }
  });

  describe('by GitHub user id', () => {
    const HUB = 'github:251620625', hub = viaGitHub('hub', 251620625);
    const remove = (...principals: string[]) => db.admin.query('DELETE FROM allowed_editors WHERE principal = ANY($1)', [principals]);
    afterEach(() => remove(HUB, 'github:7', 'hub@example.com', 'pat@example.com'));

    it('lets in someone whose address GitHub did not verify, as an editor and as an admin', async () => {
      const { id } = await create();
      const session = () => app.call('POST', `/api/live/workspace/${id}/session`, { as: hub });
      expect(await app.call('POST', '/api/workspaces', { as: hub, body: project }))
        .toMatchObject({ status: 403, body: { error: 'not_allowed', message: expect.stringContaining(HUB) } });
      expect((await session()).status).toBe(403);

      expect(await editor('PUT', 'GitHub:251620625', { role: 'editor' })).toMatchObject({ status: 201, body: { editor: { principal: HUB, uid: null } } });
      expect((await app.call('POST', '/api/workspaces', { as: hub, body: project })).status).toBe(201);
      expect((await session()).body.mode).toBe('w');
      expect(await uidOf(HUB)).toBe('hub');
      expect((await app.call('GET', '/api/editors', { as: hub })).status).toBe(403);

      // The colon may come unescaped too.
      expect((await app.call('PUT', `/api/editors/${HUB}`, { as: ADMIN, body: { role: 'admin' } })).status).toBe(200);
      expect((await app.call('GET', '/api/editors', { as: hub })).body.editors).toContainEqual(expect.objectContaining({ principal: HUB, role: 'admin' }));
    });

    it('lets in nobody else', async () => {
      await editor('PUT', HUB, { role: 'editor' });
      for (const as of [
        viaGitHub('hub', 25162062), viaGitHub('hub', 2516206250), 'github.com:hub:::unverified',
        // The id is linked to the account, but this sign-in was with something else.
        'google.com:hub:::unverified:251620625', 'google.com:hub::::251620625', 'custom:hub::::251620625', 'microsoft.com:hub::::251620625', 'anonymous:hub::::251620625',
      ]) expect((await app.call('POST', '/api/workspaces', { as, body: project })).status, as).toBe(403);
      expect((await app.call('POST', '/api/workspaces', { as: 'github.com:hub:tenant1::unverified:251620625', body: project })).status).toBe(401);
      expect(await uidOf(HUB)).toBeNull();
    });

    it('gives the higher role when both the address and the id are listed, and marks both', async () => {
      const both = 'github.com:hub::::251620625';
      for (const [byEmail, byId] of [['editor', 'admin'], ['admin', 'editor']] as const) {
        await editor('PUT', 'hub@example.com', { role: byEmail });
        await editor('PUT', HUB, { role: byId });
        expect((await app.call('GET', '/api/me', { as: both })).body).toMatchObject({ role: 'admin', isAdmin: true });
        expect([await uidOf('hub@example.com'), await uidOf(HUB)]).toEqual(['hub', 'hub']);
        await remove(HUB, 'hub@example.com');
      }
    });

    it('keeps an admin of either kind from shutting themselves out, and always keeps one', async () => {
      await editor('PUT', HUB, { role: 'admin' });
      expect(await editor('DELETE', HUB, undefined, hub)).toMatchObject({ status: 409, body: { error: 'own_access' } });
      expect(await editor('PUT', HUB, { role: 'editor' }, hub)).toMatchObject({ status: 409, body: { error: 'own_access' } });
      try {
        expect((await editor('DELETE', 'root@example.com', undefined, hub)).status).toBe(200);
        expect(await editor('DELETE', HUB, undefined, 'google.com:boss')).toMatchObject({ status: 409, body: { error: 'last_admin' } });
        expect(await editor('PUT', HUB, { role: 'editor' }, 'google.com:boss')).toMatchObject({ status: 409, body: { error: 'last_admin' } });
      } finally {
        await db.admin.query("INSERT INTO allowed_editors (principal, role) VALUES ('root@example.com', 'admin') ON CONFLICT DO NOTHING");
      }
    });

    it('lets only one of two admins of different kinds removing each other succeed', async () => {
      for (let i = 0; i < 5; i++) {
        await editor('PUT', HUB, { role: 'admin' });
        await Promise.all([editor('DELETE', 'root@example.com', undefined, hub), editor('DELETE', HUB)]);
        expect((await db.admin.query("SELECT principal FROM allowed_editors WHERE role = 'admin'")).rows).toHaveLength(1);
        await db.admin.query("INSERT INTO allowed_editors (principal, role) VALUES ('root@example.com', 'admin') ON CONFLICT DO NOTHING");
      }
    });

    it('never deadlocks a sign-in that marks two entries against changes to them', async () => {
      const both = 'github.com:hub::::251620625';
      for (let i = 0; i < 10; i++) {
        // An editor that sorts after the admin it is changed with, and one that sorts before.
        const [admin, plain] = i % 2 ? [HUB, 'hub@example.com'] : ['hub@example.com', HUB];
        await editor('PUT', admin, { role: 'admin' });
        await editor('PUT', plain, { role: 'editor' });
        await db.admin.query('UPDATE allowed_editors SET uid = NULL');
        const replies = await Promise.all([
          app.call('GET', '/api/me', { as: both }), editor('PUT', plain, { role: 'editor', note: 'x' }), app.call('GET', '/api/me', { as: both }),
        ]);
        expect(replies.map((r) => r.status)).toEqual([200, 200, 200]);
      }
      expect(app.errors).toEqual([]);
    });
  });

  describe('ending live sessions', () => {
    it('gives up on a database that does not answer, and keeps the removal', async () => {
      const hung = await startApp({ pool: db.apiPool, revocationDb: { ref: () => ({ transaction: () => new Promise(() => {}) }) } });
      try {
        await editor('PUT', 'pat@example.com', { role: 'editor' }, ADMIN, hung);
        await hung.call('GET', '/api/me', { as: 'google.com:pat' });
        expect(await editor('DELETE', 'pat@example.com', undefined, ADMIN, hung)).toMatchObject({ status: 200, body: { liveSessions: 'until_expiry' } });
        expect(hung.errors).toHaveLength(1);
      } finally {
        await hung.close();
      }
    }, 10_000);

    const revoked: { path: string; stillListed: number }[] = [];
    let failing = false;
    let live: Awaited<ReturnType<typeof startApp>>;
    beforeAll(async () => {
      live = await startApp({
        pool: db.apiPool,
        revocationDb: {
          ref: (path) => ({
            async transaction() {
              if (failing) throw new Error('RTDB is down');
              // Another connection sees only what has been committed.
              const { rows } = await db.admin.query("SELECT 1 FROM allowed_editors WHERE principal = 'pat@example.com'");
              revoked.push({ path, stillListed: rows.length });
            },
          }),
        },
      });
    });
    afterAll(() => live?.close());
    beforeEach(async () => { revoked.length = 0; failing = false; await editor('PUT', 'pat@example.com', { role: 'editor' }, ADMIN, live); });

    it('happens after the removal commits', async () => {
      const { id } = await create();
      expect((await live.call('POST', `/api/live/workspace/${id}/session`, { as: 'google.com:pat' })).body.mode).toBe('w');
      expect((await editor('DELETE', 'pat@example.com', undefined, ADMIN, live)).body.liveSessions).toBe('ended');
      expect(revoked).toEqual([{ path: 'liveRevoked/mappainter/pat', stillListed: 0 }]);
      expect(await live.call('POST', `/api/live/workspace/${id}/session`, { as: 'google.com:pat' })).toMatchObject({ status: 403, body: { error: 'access_removed' } });
    });

    it('happens for someone listed by GitHub user id', async () => {
      const { id } = await create();
      const join = () => live.call('POST', `/api/live/workspace/${id}/session`, { as: viaGitHub('hub', 7) });
      await editor('PUT', 'github:7', { role: 'editor' }, ADMIN, live);
      expect((await join()).body.mode).toBe('w');
      expect((await editor('DELETE', 'github:7', undefined, ADMIN, live)).body).toMatchObject({ editor: { principal: 'github:7', uid: 'hub' }, liveSessions: 'ended' });
      expect(revoked).toMatchObject([{ path: 'liveRevoked/mappainter/hub' }]);
      expect((await join()).status).toBe(403);
    });

    it('is not needed for someone who never came, nor after a refusal', async () => {
      expect((await editor('DELETE', 'pat@example.com', undefined, ADMIN, live)).body.liveSessions).toBe('none');
      expect((await editor('DELETE', 'pat@example.com', undefined, ADMIN, live)).status).toBe(404);
      expect((await editor('DELETE', 'root@example.com', undefined, ADMIN, live)).status).toBe(409);
      expect(revoked).toEqual([]);
    });

    it('may fail without undoing the removal, and says so', async () => {
      await live.call('GET', '/api/me', { as: 'google.com:pat' });
      failing = true;
      expect(await editor('DELETE', 'pat@example.com', undefined, ADMIN, live)).toMatchObject({ status: 200, body: { liveSessions: 'until_expiry' } });
      expect(live.errors).toHaveLength(1);
      expect((await live.call('GET', '/api/me', { as: 'google.com:pat' })).body.canWrite).toBe(false);
    });
  });
});

it('answers unknown paths and methods', async () => {
  expect((await app.call('GET', '/nope')).status).toBe(404);
  expect((await app.call('PATCH', '/api/workspaces')).status).toBe(405);
  expect((await app.call('GET', '/api/version')).body).toMatchObject({ app: 'mappainter', commit: 'dev' });
});
