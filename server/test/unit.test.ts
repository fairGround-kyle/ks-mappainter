import type { Bucket } from '@google-cloud/storage';
import { describe, expect, it } from 'vitest';
import { createGcsBlobStore } from '../src/blobs.ts';
import { normalizeEmail } from '../src/email.ts';
import { safeFilename } from '../src/image-file.ts';
import { revokeLiveAccess, type RevocationDatabase } from '../src/live.ts';

describe('the GCS blob store', () => {
  function fakeBucket(download: () => Promise<[Buffer]>) {
    const calls: unknown[][] = [];
    const file = (key: string) => ({
      save: async (...args: unknown[]) => { calls.push(['save', key, ...args]); },
      delete: async (...args: unknown[]) => { calls.push(['delete', key, ...args]); },
      download,
    });
    return { calls, store: createGcsBlobStore({ file } as unknown as Bucket) };
  }

  it('never overwrites an object, and deletes without complaint', async () => {
    const { calls, store } = fakeBucket(async () => [Buffer.from('x')]);
    await store.put('images/1', Buffer.from('x'), 'image/png');
    await store.remove('images/1');
    expect(calls).toEqual([
      ['save', 'images/1', Buffer.from('x'), { contentType: 'image/png', resumable: false, preconditionOpts: { ifGenerationMatch: 0 } }],
      ['delete', 'images/1', { ignoreNotFound: true }],
    ]);
  });

  it('tells a missing object from a failure', async () => {
    expect(await fakeBucket(async () => [Buffer.from('x')]).store.get('k')).toEqual(Buffer.from('x'));
    expect(await fakeBucket(async () => { throw Object.assign(new Error(), { code: 404 }); }).store.get('k')).toBeNull();
    await expect(fakeBucket(async () => { throw Object.assign(new Error(), { code: 403 }); }).store.get('k')).rejects.toMatchObject({ code: 403 });
  });
});

describe('revokeLiveAccess', () => {
  function fakeDatabase(stored: { since: number } | null) {
    const state = { path: '', stored };
    const database: RevocationDatabase = {
      ref: (path) => ({ transaction: async (update) => { state.path = path; state.stored = update(state.stored); } }),
    };
    return { state, database };
  }

  it('outdates every claim issued up to now, and never moves back', async () => {
    const { state, database } = fakeDatabase(null);
    const before = Date.now();
    await revokeLiveAccess(database, 'alex');
    expect(state.path).toBe('liveRevoked/mappainter/alex');
    expect(state.stored!.since).toBeGreaterThanOrEqual(before + 5000);

    const later = fakeDatabase({ since: Date.now() + 60_000 });
    const { since } = later.state.stored!;
    await revokeLiveAccess(later.database, 'alex');
    expect(later.state.stored).toEqual({ since });
  });

  it('refuses a uid that would leave its path', async () => {
    await expect(revokeLiveAccess(fakeDatabase(null).database, 'a/b')).rejects.toThrow(TypeError);
  });
});

it('safeFilename keeps only characters that are harmless in HTML and headers', () => {
  expect(safeFilename('C:\\art\\My Map (1).PNG')).toBe('My_Map_1_.PNG');
  expect(safeFilename(null)).toBe('image');
  expect(safeFilename('x'.repeat(300) + '.png')).toMatch(/^x{196}\.png$/);
});

it('normalizeEmail lowercases an address, and refuses one that could turn into another', () => {
  expect(normalizeEmail(' Kyle@Example.COM ')).toBe('kyle@example.com');
  for (const bad of ['\u212Ayle@example.com', 'k\u0131m@example.com', 'kyle', '@example.com', 'a@b@c', 'a b@c.d', '', `${'a'.repeat(250)}@b.cd`, undefined, 7]) {
    expect(normalizeEmail(bad), String(bad)).toBeNull();
  }
});
