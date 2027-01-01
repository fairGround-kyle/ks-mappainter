/* The app's own client (src/storage/api-adapter.ts at the repo root) against the real API. */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { ADMIN, ALEX, createMigratedDatabase, PNG, SAM, startApp, STRANGER, viaGitHub, type ScratchDatabase } from './support.ts';

let db: ScratchDatabase;
let app: Awaited<ReturnType<typeof startApp>>;
beforeAll(async () => { db = await createMigratedDatabase(); app = await startApp({ pool: db.apiPool }); });
afterAll(async () => { await app?.close(); await db?.drop(); });

// Loaded by name: it is browser code, which this package's compiler settings do not cover.
const adapter = new URL('../../src/storage/api-adapter.ts', import.meta.url).href;
async function client(token: string) {
  const { createApiClient } = await import(adapter);
  const uid = token.split(':')[1]!;
  return createApiClient({ baseUrl: app.base, getToken: async () => token, identity: () => ({ uid, login: uid }) });
}

it('saves, shares, conflicts and deletes', async () => {
  const [alex, sam] = [await client(ALEX), await client(SAM)];
  const image = await alex.images.upload(new Blob([new Uint8Array(PNG)]), 'My Map.png');
  expect(image.path).toMatch(/\/My_Map\.png$/);
  expect(await sam.images.list()).toEqual([image]);
  expect((await fetch(sam.images.url(image.path))).status).toBe(200);

  const id = alex.store.newId();
  const doc = {
    name: 'Sunset', owner: 'alex', updatedAt: 1, imagePath: image.path, mapsW: 1, mapsH: 2, fit: 'contain', algo: 'fs',
    startX: -26176, startY: 6208, colSize: 1, prefs: { 1: { order: ['Slime Block'] } }, done: ['0,0'], skip: [],
  };
  await alex.store.save(id, doc);
  expect(await sam.store.list()).toEqual([{ id, name: 'Sunset', imagePath: image.path }]);
  expect(await sam.store.load(id)).toMatchObject({ ...doc, owner: 'another user', updatedAt: expect.any(Number) });

  await sam.store.save(id, { ...doc, name: 'By Sam' });
  await expect(alex.store.save(id, { ...doc, name: 'By Alex' })).rejects.toMatchObject({ status: 409 });
  expect(await alex.store.load(id)).toMatchObject({ name: 'By Sam', owner: 'alex' });

  await expect(sam.store.remove(id)).rejects.toMatchObject({ status: 403 });
  await alex.store.remove(id);
  expect(await sam.store.load(id)).toBeNull();
});

it('keeps a profile for its own user', async () => {
  const [alex, sam] = [await client(ALEX), await client(SAM)];
  const mine = { displayName: 'Alex', cursorColor: '#51cf66', teleportY: '80', bookmarks: { ws_1: { x: 1, y: 2 } }, views: { ws_1: { zoom: 8, panX: 0, panY: 0, sel: null } } };
  await alex.profile.save(mine);
  expect(await alex.profile.load()).toEqual({ ...mine, exists: true });
  expect((await sam.profile.load()).displayName).toBeNull();
  await alex.profile.save({ ...mine, displayName: '', teleportY: '80abc' }); // what a cleared name looks like in the app
  expect(await alex.profile.load()).toEqual({ ...mine, displayName: null, teleportY: null, exists: true });
});

it('says what its user may do', async () => {
  expect(await (await client(ALEX)).access()).toEqual({ canWrite: true, isAdmin: false });
  expect(await (await client(ADMIN)).access()).toEqual({ canWrite: true, isAdmin: true });
  expect(await (await client(STRANGER)).access()).toEqual({ canWrite: false, isAdmin: false, reason: 'not_listed' });
  expect(await (await client(viaGitHub('stranger', 42))).access()).toEqual({ canWrite: false, isAdmin: false, reason: 'unverified_email' });
});
