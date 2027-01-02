import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { convertLegacyWorkspace, deterministicUuid, migrate, readPlan } from '../scripts/migrate-mcmappainter.ts';
import { createMemoryBlobStore } from '../src/blobs.ts';
import { isUuid } from '../src/validate.ts';
import { ALEX, createMigratedDatabase, PNG, startApp, type ScratchDatabase } from './support.ts';

const IMAGE = '0198c0de-0000-7000-8000-000000000001';
const imageIds = new Map([['images/Sunset 1.png', IMAGE]]);
const convert = (raw: unknown, key = 'ws_1') => convertLegacyWorkspace(key, raw, imageIds);
/** As the old app saved it. */
const legacy = {
  name: 'Sunset', owner: 'alex', updatedAt: 1_780_000_000_000, imagePath: 'images/Sunset 1.png', mapsW: 12, mapsH: 6, fit: 'stretch', algo: 'none',
  startX: -26176, startY: 6208, colSize: 1.15, prefs: { 1: { order: ['Slime Block'] } }, done: ['0,0', '1,0'], skip: ['2,3'],
};

it('deterministicUuid always gives one key the same id, and no other key that id', () => {
  expect(deterministicUuid('a', 'ws_1')).toBe(deterministicUuid('a', 'ws_1'));
  const ids = [['a', 'ws_1'], ['a', 'ws_2'], ['b', 'ws_1'], ['a\0w', 's_1'], ['aw', 's_1']].map(([n, k]) => deterministicUuid(n!, k!));
  expect(new Set(ids).size).toBe(5);
  for (const id of ids) {
    expect(isUuid(id)).toBe(true);
    expect(id).toMatch(/^.{14}8.{4}[89ab]/);
  }
  // Fixed for good: another value here would copy everything a second time.
  expect(deterministicUuid('mcmappainter/workspace', 'ws_ge500b6')).toMatchInlineSnapshot(`"0fd44c05-7b37-843d-a715-b18751c1b6d5"`);
});

describe('convertLegacyWorkspace', () => {
  it('keeps every project setting, and links the image by id', () => {
    const { owner: _owner, updatedAt: _updatedAt, imagePath: _imagePath, ...settings } = legacy;
    expect(convert(legacy)).toEqual({ ...settings, id: deterministicUuid('mcmappainter/workspace', 'ws_1'), imageId: IMAGE });
  });

  it('reads prefs the old database returned as an array with gaps', () => {
    const prefs = [null, null, { order: ['Sandstone', 'Birch Planks'] }, null, { excl: ['TNT'] }, null, { order: ['Ice'], excl: ['Packed Ice'] }];
    expect(convert({ ...legacy, prefs }, 'ws_ge500b6').prefs).toEqual({
      2: { order: ['Sandstone', 'Birch Planks'] }, 4: { excl: ['TNT'] }, 6: { order: ['Ice'], excl: ['Packed Ice'] },
    });
    expect(convert({ ...legacy, prefs: { 2: { excl: { 0: 'A', 2: 'B' } }, 61: { order: ['C'] } } }).prefs).toEqual({ 2: { excl: ['A', 'B'] }, 61: { order: ['C'] } });
  });

  it('fills in what the old database left out', () => {
    expect(convert({ name: 'Bare' })).toEqual({
      id: expect.any(String), name: 'Bare', imageId: null, mapsW: 1, mapsH: 1, fit: 'contain', algo: 'fs', startX: 0, startY: 0, colSize: 1, prefs: {}, done: [], skip: [],
    });
    expect(convert({ ...legacy, imagePath: '' }).imageId).toBeNull();
  });

  it('refuses what the API would refuse, and an image that is missing', () => {
    for (const [change, message] of [
      [{ mapsW: 33 }, /mapsW/], [{ fit: 'zoom' }, /fit/], [{ startX: 0.5 }, /startX/], [{ done: ['a'] }, /done\.0/],
      [{ prefs: { 2: { ordre: ['A'] } } }, /prefs\.2/], [{ prefs: { 2: 'A' } }, /prefs\.2/],
      [{ prefs: { 2: { order: 'Ice' } } }, /prefs\.2\.order/], [{ prefs: { 2: { excl: 7 } } }, /prefs\.2\.excl/], [{ imagePath: 'images/gone.png' }, /images\/gone\.png/],
    ] as const) expect(() => convert({ ...legacy, ...change }), JSON.stringify(change)).toThrow(message);
    for (const raw of [null, 'x', []]) expect(() => convert(raw)).toThrow('is not a workspace');
  });
});

describe('the whole migration', () => {
  let db: ScratchDatabase, app: Awaited<ReturnType<typeof startApp>>, dir: string;
  beforeAll(async () => {
    db = await createMigratedDatabase();
    app = await startApp({ pool: db.apiPool });
    dir = await mkdtemp(join(tmpdir(), 'mcmappainter-'));
    await Promise.all([writeFile(join(dir, 'Sunset 1.png'), PNG), writeFile(join(dir, 'b.png'), PNG), writeFile(join(dir, 'README.md'), '# not an image')]);
  });
  afterAll(async () => { await app?.close(); await db?.drop(); await rm(dir, { recursive: true, force: true }); });
  const plan = async (backup: unknown) => {
    const file = join(dir, 'export.json');
    await writeFile(file, JSON.stringify(backup));
    return readPlan(file, dir);
  };
  const records = { ws_1: legacy, ws_2: { ...legacy, name: 'No image', imagePath: undefined, prefs: [null, null, { excl: ['TNT'] }] }, ws_3: { ...legacy, name: 'Copy' } };
  const count = async (table: string) => Number((await db.admin.query(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);

  it('reads an export of the whole database or of /workspaces, and reports every problem at once', async () => {
    expect((await plan({ workspaces: records, presence: { x: 1 } })).workspaces).toEqual((await plan(records)).workspaces);
    for (const other of [{}, { presence: { ws_1: {} } }, { workspaces: null }, []]) await expect(plan(other)).rejects.toThrow('is not an export');
    await expect(plan({ ws_1: { ...legacy, mapsW: 99 }, ws_2: legacy, ws_3: { ...legacy, imagePath: 'images/gone.png' } })).rejects.toThrow(/Nothing was written.*\n.*ws_1: mapsW.*\n.*ws_3: its image/);
  });

  it('copies everything once, however often it runs', async () => {
    const blobs = app.blobs, work = await plan(records);
    // An earlier run that stopped between the bucket and the database.
    await blobs.put(work.images[0]!.objectKey, PNG, 'image/png');
    expect(await migrate(db.apiPool, blobs, work)).toEqual({
      images: { read: 2, uploaded: 1, inserted: 2, alreadyThere: 0 },
      workspaces: { read: 3, inserted: 3, alreadyThere: 0 },
      imageLinks: { expected: 2, linked: 2, different: [] },
    });

    const [first, second] = work.workspaces.map((w) => w.body);
    const got = (await app.call('GET', `/api/workspaces/${first!.id}`)).body.workspace;
    expect(got).toMatchObject({ ...first, ownerUid: null, revision: 1, imageName: 'Sunset_1.png' });
    expect(await app.call('GET', `/api/images/${got.imageId}/blob`)).toMatchObject({ status: 200, body: PNG });
    expect((await app.call('GET', `/api/workspaces/${second!.id}`)).body.workspace).toMatchObject({ imageId: null, prefs: { 2: { excl: ['TNT'] } } });

    const { id, ...settings } = first!;
    expect((await app.call('PUT', `/api/workspaces/${id}`, { as: ALEX, body: { ...settings, name: 'Edited since' }, headers: { 'If-Match': '"1"' } })).status).toBe(200);
    expect(await migrate(db.apiPool, blobs, await plan(records))).toEqual({
      images: { read: 2, uploaded: 0, inserted: 0, alreadyThere: 2 },
      workspaces: { read: 3, inserted: 0, alreadyThere: 3 },
      imageLinks: { expected: 2, linked: 2, different: [] },
    });
    expect((await app.call('GET', `/api/workspaces/${id}`)).body.workspace).toMatchObject({ name: 'Edited since', revision: 2 });
    expect([await count('workspaces'), await count('images'), blobs.objects.size]).toEqual([3, 2, 2]);
  });

  it('writes nothing over different bytes, and nothing to a database that is not ready', async () => {
    const blobs = createMemoryBlobStore(), work = await plan(records);
    await blobs.put(work.images[1]!.objectKey, Buffer.from('other'), 'image/png');
    await expect(migrate(db.apiPool, blobs, work)).rejects.toThrow('holds other bytes for images/b.png');
    const empty = createMemoryBlobStore();
    await db.admin.query("UPDATE db_kit.release_record SET state = 'upgrading'");
    try { await expect(migrate(db.apiPool, empty, work)).rejects.toThrow(); } finally { await db.admin.query("UPDATE db_kit.release_record SET state = 'open'"); }
    expect(empty.objects.size).toBe(0);
  });
});
