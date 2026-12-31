import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiClient, type ApiClient } from '../src/storage/api-adapter';
import type { StoredWorkspace, WorkspaceDocument } from '../src/storage/types';

const IMAGE = '0198c0de-0000-7000-8000-000000000001';
const doc: WorkspaceDocument = {
  name: 'Sunset', owner: 'alex', updatedAt: 1, imagePath: `${IMAGE}/sunset.png`, mapsW: 12, mapsH: 6, fit: 'cover', algo: 'ordered',
  startX: 16, startY: -32, colSize: 1.3, prefs: { 1: { excl: ['Grass Block'] } }, done: ['0,0'], skip: ['2,3'],
};

/** A small stand-in for mappainter-api, with its revision rules. */
class FakeApi {
  rows = new Map<string, any>();
  requests: { method: string; path: string; headers: Record<string, string>; body: any }[] = [];
  uid = 'alex';

  fetch = async (input: any, init: any = {}): Promise<Response> => {
    const path = String(input), { method, headers } = init;
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
    this.requests.push({ method, path, headers, body });
    await Promise.resolve();
    const reply = (status: number, value?: unknown) => new Response(value === undefined ? null : JSON.stringify(value), { status });
    if (path === '/api/images') return reply(200, { images: [{ id: IMAGE, filename: 'sunset.png' }] });
    if (path.startsWith('/api/images?')) return reply(201, { image: { id: IMAGE, filename: 'My_Map.png' } });
    if (path === '/api/workspaces' && method === 'GET') return reply(200, { workspaces: [...this.rows.values()] });
    const id = method === 'POST' ? body.id : path.split('/').pop()!;
    const row = this.rows.get(id);
    if (method === 'POST') return reply(201, { workspace: this.put(id, body) });
    if (!row) return reply(404, { error: 'not_found', message: 'There is no such workspace.' });
    if (method === 'DELETE') { this.rows.delete(id); return reply(204); }
    if (method === 'PUT') {
      if (headers['If-Match'] !== `"${row.revision}"`) return reply(409, { error: 'stale_revision', message: 'stale', workspace: row });
      return reply(200, { workspace: this.put(id, body) });
    }
    return reply(200, { workspace: row });
  };
  put(id: string, body: any) {
    const old = this.rows.get(id);
    const row = {
      ...body, id, imageName: body.imageId && 'sunset.png', revision: (old?.revision ?? 0) + 1,
      ownerUid: old ? old.ownerUid : this.uid, updatedAt: '2026-12-31T00:00:00.000Z', createdAt: '2026-12-31T00:00:00.000Z',
    };
    this.rows.set(id, row);
    return row;
  }
}

let api: FakeApi, client: ApiClient;
const connect = (over = {}) => createApiClient({
  baseUrl: '', getToken: async () => 'id-token', identity: () => ({ uid: 'alex', login: 'Alex' }), fetch: api.fetch, ...over,
});
beforeEach(() => { api = new FakeApi(); client = connect(); });

describe('workspace store', () => {
  it('creates, then updates against the last revision it saw', async () => {
    const id = client.store.newId!();
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    await client.store.save(id, doc);
    await Promise.all([client.store.save(id, { ...doc, name: 'A' }), client.store.save(id, { ...doc, name: 'B' })]); // autosaves may overlap
    expect(api.requests.map(r => [r.method, r.headers['If-Match']])).toEqual([['POST', undefined], ['PUT', '"1"'], ['PUT', '"2"']]);
    expect(api.rows.get(id)).toMatchObject({ name: 'B', revision: 3, imageId: IMAGE });
    expect(api.requests[0].headers.Authorization).toBe('Bearer id-token');
    const { owner: _o, updatedAt: _u, imagePath: _p, ...shared } = doc;
    expect(api.requests[0].body).toEqual({ ...shared, id, imageId: IMAGE });
  });

  it('reads back the document it saved', async () => {
    await client.store.save('w', doc);
    expect(await client.store.load('w')).toMatchObject({ ...doc, owner: 'Alex', updatedAt: Date.parse('2026-12-31') });
    expect(await client.store.list()).toEqual([{ id: 'w', name: 'Sunset', imagePath: doc.imagePath }]);
    expect(await connect({ identity: () => ({ uid: 'sam', login: 'Sam' }) }).store.load('w')).toMatchObject({ owner: 'another user' });
    expect(await client.store.load('gone')).toBeNull();
  });

  it("shows a collaborator's version instead of overwriting it when a save is stale", async () => {
    await client.store.save('w', doc);
    const seen: (StoredWorkspace | null)[] = [];
    const stop = client.store.subscribe('w', d => seen.push(d));
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    await connect().store.load('w');
    api.put('w', { ...api.rows.get('w'), name: 'By Sam' });

    await expect(client.store.save('w', { ...doc, name: 'Mine' })).rejects.toThrow(/someone else changed/);
    expect(api.rows.get('w').name).toBe('By Sam');
    expect(seen[1]).toMatchObject({ name: 'By Sam' });
    await client.store.save('w', { ...doc, name: 'Mine again' }); // now based on theirs
    expect(api.rows.get('w')).toMatchObject({ name: 'Mine again', revision: 3 });

    await client.store.refresh('w');
    expect(seen).toHaveLength(3);
    stop();
    await client.store.refresh('w');
    expect(seen).toHaveLength(3);
  });

  it('removes, and reports refusals', async () => {
    await client.store.save('w', doc);
    await client.store.remove('w');
    await expect(client.store.remove('w')).rejects.toMatchObject({ status: 404, message: 'There is no such workspace.' });
  });
});

it('image paths carry the id for the API and the file name for people', async () => {
  const [image] = await client.images.list();
  expect(image).toEqual({ path: `${IMAGE}/sunset.png`, name: 'sunset.png' });
  expect(client.images.url(image.path)).toBe(`/api/images/${IMAGE}/blob`);
  expect(await client.images.upload(new Blob(['x']), 'My Map.png')).toEqual({ path: `${IMAGE}/My_Map.png`, name: 'My_Map.png' });
  expect(api.requests.at(-1)!.path).toBe('/api/images?filename=My%20Map.png');
});

it('converts the teleport height of a profile', async () => {
  const fetch = vi.fn(async (_url: any, _init?: any) => new Response(JSON.stringify({ profile: { displayName: 'Alex', cursorColor: null, tpY: 80, bookmarks: {}, views: {} } })));
  const { profile } = connect({ fetch });
  const mine = await profile.load();
  expect(mine).toEqual({ displayName: 'Alex', cursorColor: null, teleportY: '80', bookmarks: {}, views: {} });
  await profile.save({ ...mine, teleportY: '-12' });
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ displayName: 'Alex', cursorColor: null, tpY: -12, bookmarks: {}, views: {} });
});

it.each([
  ['', '80', null, 80], ['   ', '-64', null, -64], [' Alex ', null, 'Alex', null],
  [null, '80abc', null, null], [null, '80.9', null, null], [null, '', null, null], [null, '10001', null, null], [null, '-10000', null, -10000],
])('saves the name %j and height %j as %j and %j', async (displayName, teleportY, savedName, savedY) => {
  const fetch = vi.fn(async (_url: any, _init?: any) => new Response('{}'));
  await connect({ fetch }).profile.save({ displayName, teleportY, cursorColor: null, bookmarks: {}, views: {} });
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ displayName: savedName, tpY: savedY });
});

it('sends no Authorization header when signed out', async () => {
  await connect({ getToken: async () => null }).images.list();
  expect(api.requests[0].headers).toEqual({});
});
