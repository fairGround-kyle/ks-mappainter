import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryBlobStore } from '../src/blobs.ts';
import { ALEX, createMigratedDatabase, GUEST, PNG, project, SAM, startApp, type ScratchDatabase } from './support.ts';

let db: ScratchDatabase;
let app: Awaited<ReturnType<typeof startApp>>;
const onWorkspaceUpdated = vi.fn<(id: string, revision: number) => Promise<void>>();

beforeAll(async () => {
  db = await createMigratedDatabase();
  app = await startApp({ pool: db.apiPool, onWorkspaceUpdated, adminUids: new Set(['boss']) });
});
afterAll(async () => { await app?.close(); await db?.drop(); });
beforeEach(() => { onWorkspaceUpdated.mockReset().mockResolvedValue(); app.errors.length = 0; });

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
  it('lets guests and signed-out visitors read but not write', async () => {
    const { id } = await create();
    const { body: { image } } = await app.call('POST', '/api/images?filename=a.png', { as: ALEX, body: PNG });
    // A custom token is what a live session, or another app in the shared user pool, signs in with.
    for (const [as, status] of [[undefined, 401], [GUEST, 403], ['custom:alex', 403], ['microsoft.com:alex', 403]] as const) {
      for (const path of ['/api/workspaces', `/api/workspaces/${id}`, '/api/images', `/api/images/${image.id}/blob`]) {
        expect((await app.call('GET', path, { as })).status).toBe(200);
      }
      expect((await app.call('POST', '/api/workspaces', { as, body: project })).status).toBe(status);
      expect((await app.call('PUT', `/api/workspaces/${id}`, { as, body: project, headers: { 'If-Match': '"1"' } })).status).toBe(status);
      expect((await app.call('DELETE', `/api/workspaces/${id}`, { as })).status).toBe(status);
      expect((await app.call('POST', '/api/images', { as, body: PNG })).status).toBe(status);
      expect((await app.call('GET', '/api/profile', { as })).status).toBe(status);
      expect((await app.call('PUT', '/api/profile', { as, body: {} })).status).toBe(status);
    }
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
    const broken = Object.assign(Object.create(db.apiPool), { connect: () => Promise.reject(new Error('no database')) });
    const other = await startApp({ pool: broken, blobs });
    expect((await other.call('POST', '/api/images', { as: ALEX, body: PNG })).status).toBe(500);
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
    expect((await app.call('GET', '/api/profile', { as: 'google.com:boss' })).body.isAdmin).toBe(true);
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
});

it('answers unknown paths and methods', async () => {
  expect((await app.call('GET', '/nope')).status).toBe(404);
  expect((await app.call('PATCH', '/api/workspaces')).status).toBe(405);
  expect((await app.call('GET', '/api/version')).body).toMatchObject({ app: 'mappainter', commit: 'dev' });
});
