import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProfileSync } from '../src/state/profile-sync';
import type { LoadedProfile, ProfileStore, UserProfile } from '../src/storage/types';
import { MemoryStorage } from './fixtures';

const empty: UserProfile = { displayName: null, cursorColor: null, teleportY: null, bookmarks: {}, views: {} };

function fakeStore(initial: Partial<LoadedProfile> = {}) {
  const store = {
    profile: { ...empty, ...initial } as LoadedProfile,
    saves: [] as UserProfile[],
    load: vi.fn(async () => structuredClone(store.profile)),
    save: vi.fn(async (p: UserProfile) => { store.saves.push(p); store.profile = structuredClone(p); }),
  };
  return store satisfies ProfileStore;
}
const make = (store: ProfileStore, key = 'pending_alex') => createProfileSync({ store, storageKey: key, onError: () => {} });

let storage: MemoryStorage;
beforeEach(() => { storage = new MemoryStorage(); vi.stubGlobal('localStorage', storage); vi.useFakeTimers(); });
afterEach(() => vi.useRealTimers());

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
    expect(store.saves[0]).toMatchObject({ displayName: 'A', views: { w: { panX: 50 } } });
  });

  it('sends nothing when a value is already stored, whatever its key order', async () => {
    const store = fakeStore({ displayName: 'Alex', views: { w: { panY: 2, panX: 1, zoom: 8, sel: null } } }), sync = make(store);
    await sync.load();
    sync.edit('displayName', 'Alex');
    sync.edit('view:w', { zoom: 8, panX: 1, panY: 2, sel: null });
    sync.edit('bookmark:w', null);
    await vi.runAllTimersAsync();
    expect(store.save).not.toHaveBeenCalled();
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

  it('never saves over a profile it could not read, and sends the change after a reload', async () => {
    const store = fakeStore({ displayName: 'Stored' });
    store.load.mockRejectedValue(new Error('offline'));
    const first = make(store);
    await expect(first.load()).rejects.toThrow('offline');
    first.edit('teleportY', '80');
    await first.flush();
    expect(store.save).not.toHaveBeenCalled();
    first.stop();

    store.load.mockImplementation(async () => structuredClone(store.profile));
    expect(await make(store, 'pending_sam').load()).toMatchObject({ teleportY: null }); // another person's
    expect(await make(store).load()).toMatchObject({ displayName: 'Stored', teleportY: '80' });
    await vi.runAllTimersAsync();
    expect(store.profile).toMatchObject({ displayName: 'Stored', teleportY: '80' });
    expect(storage.keys()).toEqual([]);
  });

  it('sends nothing once stopped, even if a save was already reading', async () => {
    const store = fakeStore(), sync = make(store);
    await sync.load();
    sync.edit('displayName', 'Alex');
    const saving = sync.flush();
    sync.stop();
    await saving;
    await vi.runAllTimersAsync();
    expect(store.save).not.toHaveBeenCalled();
  });
});
