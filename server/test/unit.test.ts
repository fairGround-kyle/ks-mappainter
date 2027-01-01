import type { Bucket } from '@google-cloud/storage';
import { describe, expect, it } from 'vitest';
import { createGcsBlobStore } from '../src/blobs.ts';
import { normalizeEmail } from '../src/email.ts';
import { normalizePrincipal } from '../src/principal.ts';
import { authenticate } from '../src/auth.ts';
import { safeFilename } from '../src/image-file.ts';
import { publishWorkspaceRevision, removeWorkspaceRevision, revokeLiveAccess, type RevisionDatabase, type RevocationDatabase } from '../src/live.ts';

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

  it('gives up on a database that does not answer', async () => {
    const database: RevocationDatabase = { ref: () => ({ transaction: () => new Promise(() => {}) }) };
    await expect(revokeLiveAccess(database, 'alex', 10)).rejects.toThrow('within 10 ms');
  });

  it('refuses a uid that would leave its path', async () => {
    await expect(revokeLiveAccess(fakeDatabase(null).database, 'a/b')).rejects.toThrow(TypeError);
  });
});

describe('the workspace revision ping', () => {
  const ID = '0b7e3c1a-9d2f-4e6a-8c5b-1f2a3d4e5f60';
  function fakeDatabase() {
    const stored = new Map<string, number>();
    const database: RevisionDatabase = {
      ref: (path) => ({
        transaction: async (update) => { stored.set(path, update(stored.get(path) ?? null)); },
        remove: async () => { stored.delete(path); },
      }),
    };
    return { stored, database };
  }

  it('moves forward on every publish, and starts again after a delete', async () => {
    const { stored, database } = fakeDatabase();
    for (const [revision, expected] of [[3, 3], [2, 4], [7, 7], [1, 8]] as const) {
      await publishWorkspaceRevision(database, ID, revision);
      expect(stored.get(`workspaceRev/${ID}`)).toBe(expected);
    }
    await removeWorkspaceRevision(database, ID);
    expect(stored.size).toBe(0);
    await publishWorkspaceRevision(database, ID, 2);
    expect(stored.get(`workspaceRev/${ID}`)).toBe(2);
  });

  it('gives up on a database that does not answer', async () => {
    const never = () => new Promise<never>(() => {});
    const database: RevisionDatabase = { ref: () => ({ transaction: never, remove: never }) };
    await expect(publishWorkspaceRevision(database, ID, 1, 10)).rejects.toThrow('within 10 ms');
    await expect(removeWorkspaceRevision(database, ID, 10)).rejects.toThrow('within 10 ms');
  });

  it('refuses an id that would leave its path', async () => {
    await expect(publishWorkspaceRevision(fakeDatabase().database, 'a/b', 1)).rejects.toThrow(TypeError);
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

it('normalizePrincipal takes an address or a numeric GitHub user id, and nothing in between', () => {
  for (const [input, stored] of [[' Kyle@Example.COM ', 'kyle@example.com'], ['github:251620625', 'github:251620625'], [' GitHub:1 ', 'github:1'], [`github:${'9'.repeat(20)}`, `github:${'9'.repeat(20)}`]]) {
    expect(normalizePrincipal(input)).toBe(stored);
  }
  for (const bad of ['github:', 'github:0', 'github:012', 'github:octocat', 'github:1.5', 'github:1 2', 'github:1\0', 'github:\u0661', 'g\u0131thub:1', `github:${'9'.repeat(21)}`, '251620625', 251620625, null, undefined]) {
    expect(normalizePrincipal(bad), String(bad)).toBeNull();
  }
});

it('authenticate reads a GitHub user id only from a GitHub sign-in, and only in the form Firebase gives it', async () => {
  const githubId = async (sign_in_provider: string, identities?: Record<string, unknown>) => (await authenticate({
    verifyIdToken: async () => ({ uid: 'u', email: 'u@example.com', email_verified: false, firebase: { sign_in_provider, identities } }),
    createCustomToken: async () => '',
  }, 'Bearer x'))!.githubId;
  expect(await githubId('github.com', { 'github.com': ['42'], email: ['u@example.com'] })).toBe('github:42');
  for (const provider of ['google.com', 'custom', 'anonymous', 'password']) expect(await githubId(provider, { 'github.com': ['42'] }), provider).toBeNull();
  for (const bad of [undefined, null, '42', 42, [], [42], ['42', '43'], ['042'], ['octocat'], ['github:42'], { 0: '42', length: 1 }]) {
    expect(await githubId('github.com', { 'github.com': bad }), JSON.stringify(bad)).toBeNull();
  }
  expect(await githubId('github.com')).toBeNull();
});
