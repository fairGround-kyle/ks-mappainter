import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiClient, type ApiClient } from '../src/storage/api-adapter';
import type { StoredWorkspace, WorkspaceDocument } from '../src/storage/types';
import { FakeApi, IMAGE } from './fixtures';

const doc: WorkspaceDocument = {
  name: 'Sunset', owner: 'alex', updatedAt: 1, imagePath: `${IMAGE}/sunset.png`, mapsW: 12, mapsH: 6, fit: 'cover', algo: 'ordered',
  startX: 16, startY: -32, colSize: 1.3, prefs: { 1: { excl: ['Grass Block'] } }, done: ['0,0'], skip: ['2,3'],
};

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

    api.put('w', { ...api.rows.get('w'), name: 'By Sam again' });
    await client.store.refresh('w');
    expect(seen).toHaveLength(3);
    stop();
    api.put('w', { ...api.rows.get('w'), name: 'And again' });
    await client.store.refresh('w');
    expect(seen).toHaveLength(3);
  });

  it('passes on only what this tab has not shown or saved', async () => {
    const me = { uid: 'guest', login: '' };
    client = connect({ identity: () => me });
    api.put('w', { ...doc, imageId: IMAGE });
    const seen: (StoredWorkspace | null)[] = [];
    client.store.subscribe('w', d => seen.push(d));
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    await client.store.refresh('w');
    await client.store.save('w', { ...doc, name: 'Mine' });
    await client.store.refresh('w'); // the ping for that save
    expect(seen).toHaveLength(1);

    Object.assign(me, { uid: 'alex', login: 'Alex' }); // signed in: the same workspace, but now one's own
    await client.store.refresh('w');
    expect(seen.map(d => d?.owner)).toEqual(['another user', 'Alex']);
    api.put('w', { ...api.rows.get('w'), done: ['5,5'] });
    await client.store.refresh('w');
    expect(seen[2]).toMatchObject({ name: 'Mine', done: ['5,5'] });

    api.rows.delete('w');
    await Promise.all([client.store.refresh('w'), client.store.refresh('w')]);
    expect(seen.slice(3)).toEqual([null]);
  });

  it('does not bring back a workspace someone deleted', async () => {
    await client.store.save('w', doc);
    api.rows.delete('w');
    const refreshing = client.store.refresh('w');
    await expect(client.store.save('w', { ...doc, name: 'Late' })).rejects.toMatchObject({ status: 404 });
    await refreshing;
    expect(api.rows.size).toBe(0);
  });

  it('does not bring back a workspace this tab deleted', async () => {
    await client.store.save('w', doc);
    const removing = client.store.remove('w');
    await expect(client.store.save('w', { ...doc, name: 'Late' })).rejects.toMatchObject({ status: 404 });
    await removing;
    expect(api.requests.map(r => r.method)).toEqual(['POST', 'DELETE']);
    expect(api.rows.size).toBe(0);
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
