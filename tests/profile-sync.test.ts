import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyEdits, createProfileSync } from '../src/state/profile-sync';
import { createApiClient } from '../src/storage/api-adapter';
import type { LoadedProfile, ProfilePatch, ProfileStore, UserProfile } from '../src/storage/types';
import { MemoryStorage } from './fixtures';

const empty: UserProfile = { displayName: null, cursorColor: null, teleportY: null, bookmarks: {}, views: {} };

/** The patch as `key → value` edits, to lay over a profile the way the server does. */
function asEdits({ bookmarks = {}, views = {}, ...fields }: ProfilePatch) {
  return {
    ...fields,
    ...Object.fromEntries(Object.entries(bookmarks).map(([id, v]) => ['bookmark:' + id, v])),
    ...Object.fromEntries(Object.entries(views).map(([id, v]) => ['view:' + id, v])),
  };
}
function fakeStore(initial: Partial<LoadedProfile> = {}) {
  const store = {
    profile: { ...empty, ...initial } as LoadedProfile,
    saves: [] as ProfilePatch[],
    load: vi.fn(async (_uid?: string) => structuredClone(store.profile)),
    save: vi.fn(async (p: UserProfile) => { store.profile = structuredClone(p); }),
    patch: vi.fn(async (p: ProfilePatch, _uid?: string) => {
      store.saves.push(p); store.profile = applyEdits(store.profile, asEdits(p));
      return structuredClone(store.profile);
    }),
  };
  return store satisfies ProfileStore;
}
const make = (store: ProfileStore, uid = 'alex') => createProfileSync({ store, uid, onError: () => {} });

let storage: MemoryStorage;
beforeEach(() => { storage = new MemoryStorage(); vi.stubGlobal('sessionStorage', storage); vi.useFakeTimers(); });
afterEach(() => vi.useRealTimers());

it('does not send a profile call once someone else is signed in', async () => {
  let current = 'alex', release!: (token: string) => void;
  const fetch = vi.fn(async (_url: any, _init?: any) => new Response('{}'));
  const { profile } = createApiClient({
    baseUrl: '', identity: () => ({ uid: current, login: current }), currentUid: () => current, fetch,
    getToken: () => new Promise<string>(r => { release = r; }),
  });
  const call = profile.patch({ displayName: 'Alex' }, 'alex');
  current = 'sam'; // while the token is on its way
  release('token');
  await expect(call).rejects.toThrow(/changed/);
  await expect(profile.patch({ displayName: 'Alex' }, 'alex')).rejects.toThrow(/changed/);
  expect(fetch).not.toHaveBeenCalled();
});

describe('profile sync', () => {
  it('sends a burst of changes as one save, once they stop', async () => {
    const store = fakeStore(), sync = make(store);
    await sync.load();
    for (let i = 1; i <= 50; i++) {
      sync.edit('displayName', 'A'.repeat(i % 5 + 1));
      sync.edit('view:w', { zoom: 8, panX: i, panY: 0, sel: null });
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(store.saves).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2000);
    expect(store.saves).toHaveLength(1);
    expect(store.saves[0]).toEqual({ displayName: 'A', views: { w: { zoom: 8, panX: 50, panY: 0, sel: null } } });
    expect(store.patch.mock.calls[0][1]).toBe('alex');
  });

  it('sends nothing when a value is already stored, whatever its key order', async () => {
    const store = fakeStore({ displayName: 'Alex', views: { w: { panY: 2, panX: 1, zoom: 8, sel: null } } }), sync = make(store);
    await sync.load();
    sync.edit('displayName', 'Alex');
    sync.edit('view:w', { zoom: 8, panX: 1, panY: 2, sel: null });
    sync.edit('bookmark:w', null);
    await vi.runAllTimersAsync();
    expect(store.patch).not.toHaveBeenCalled();
  });

  it('keeps what another browser changed meanwhile', async () => {
    const store = fakeStore({ bookmarks: { old: { x: 1, y: 2 } } }), sync = make(store);
    await sync.load();
    store.profile = { ...store.profile, displayName: 'From elsewhere', bookmarks: { old: { x: 1, y: 2 }, theirs: { x: 3, y: 4 } } };
    sync.edit('bookmark:mine', { x: 5, y: 6 });
    sync.edit('bookmark:old', null);
    await sync.flush();
    expect(store.profile).toMatchObject({ displayName: 'From elsewhere', bookmarks: { theirs: { x: 3, y: 4 }, mine: { x: 5, y: 6 } } });
    expect(store.profile.bookmarks.old).toBeUndefined();
    expect(sync.bookmark('theirs')).toEqual({ x: 3, y: 4 });
  });

  it('keeps unsent changes for the same person across a reload', async () => {
    const store = fakeStore({ displayName: 'Stored' });
    store.patch.mockRejectedValue(new Error('offline'));
    const first = make(store);
    first.edit('teleportY', '80');
    await first.flush();
    first.stop();

    store.patch.mockImplementation(async p => (store.profile = applyEdits(store.profile, asEdits(p))));
    expect((await make(store, 'sam').load()).profile).toMatchObject({ teleportY: null }); // another person's
    expect((await make(store).load()).profile).toMatchObject({ displayName: 'Stored', teleportY: '80' });
    await vi.runAllTimersAsync();
    expect(store.profile).toMatchObject({ displayName: 'Stored', teleportY: '80' });
    expect(storage.keys()).toEqual([]);
  });

  it('keeps each tab to its own unsent changes', async () => {
    const store = fakeStore(), [first, second] = [new MemoryStorage(), new MemoryStorage()];
    const tab = (own: MemoryStorage) => createProfileSync({ store, uid: 'alex', storage: own, onError: () => {} });
    const one = tab(first), two = tab(second);
    store.patch.mockRejectedValueOnce(new Error('offline'));
    one.edit('displayName', 'Older, unsent');
    await one.flush();
    two.edit('displayName', 'Newer');
    two.edit('teleportY', '12');
    await two.flush();
    expect(JSON.parse(first.getItem('mcmp_profile_pending_alex')!)).toEqual({ displayName: 'Older, unsent' });
    expect(second.keys()).toEqual([]);
    await tab(second).load(); // tab two reloads: nothing of tab one's to send again
    await vi.runAllTimersAsync();
    expect(store.profile).toMatchObject({ displayName: 'Newer', teleportY: '12' });
  });

  it('still sends when the browser offers no storage', async () => {
    const store = fakeStore(), sync = createProfileSync({ store, uid: 'alex', storage: null });
    sync.edit('teleportY', '5');
    await sync.flush();
    expect(store.profile.teleportY).toBe('5');
  });

  it('sends nothing once stopped, even if a save was already queued', async () => {
    const store = fakeStore(), sync = make(store);
    await sync.load();
    sync.edit('displayName', 'Alex');
    const saving = sync.flush();
    sync.stop();
    await saving;
    await vi.runAllTimersAsync();
    expect(store.patch).not.toHaveBeenCalled();
  });
});
