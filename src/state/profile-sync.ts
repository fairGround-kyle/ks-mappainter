/*
 * Keeps one signed-in person's profile in step with a ProfileStore. No DOM, so it can be tested alone.
 * `PUT` replaces the whole profile, so a save re-reads it and lays only this browser's changes over
 * it: a change made in another browser or tab is not undone. Unsent changes survive a reload.
 */
import type { LoadedProfile, ProfileStore, UserProfile } from '../storage/types';

/** `displayName`, `cursorColor`, `teleportY`, `view:<workspace id>` or `bookmark:<workspace id>`. */
export type Edits = Record<string, unknown>;

const MAX_ENTRIES = 500; // the API's limit for bookmarks and views
const MAPS = { view: 'views', bookmark: 'bookmarks' } as const;

function mapKey(key: string) {
  const [kind, id] = key.split(':');
  return id === undefined ? null : { map: MAPS[kind as keyof typeof MAPS], id };
}

/** `profile` with `edits` laid over it. A null map entry removes it. */
export function applyEdits<T extends UserProfile>(profile: T, edits: Edits): T {
  const next: any = { ...profile, bookmarks: { ...profile.bookmarks }, views: { ...profile.views } };
  for (const [key, value] of Object.entries(edits)) {
    const entry = mapKey(key);
    if (!entry) { next[key] = value; continue; }
    delete next[entry.map][entry.id]; // re-added last, so trimming drops it last
    if (value !== null) next[entry.map][entry.id] = value;
  }
  for (const map of Object.values(MAPS)) next[map] = Object.fromEntries(Object.entries(next[map]).slice(-MAX_ENTRIES));
  return next;
}

/** JSON with sorted keys: the database does not keep the order of an object's keys. */
const canonical = (value: unknown) => JSON.stringify(value ?? null, (_key, v) =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v);

export interface ProfileSyncOptions {
  store: ProfileStore;
  /** Where unsent changes wait. It must differ per person. */
  storageKey: string;
  /** Quiet time before a save, so typing, panning and zooming send one request, not hundreds. */
  delay?: number;
  onError?: (error: unknown) => void;
}

export function createProfileSync({ store, storageKey, delay = 2000, onError = console.warn }: ProfileSyncOptions) {
  let edits: Edits = {};
  try { edits = JSON.parse(localStorage.getItem(storageKey) || '{}') ?? {}; } catch { /* unreadable */ }
  let known: LoadedProfile | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let queue: Promise<void> = Promise.resolve();

  function persist() {
    try {
      if (Object.keys(edits).length) localStorage.setItem(storageKey, JSON.stringify(edits));
      else localStorage.removeItem(storageKey);
    } catch { /* storage full or blocked */ }
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(flush, delay);
  }
  async function send(): Promise<void> {
    if (stopped || !Object.keys(edits).length) return;
    const sending = { ...edits };
    try {
      const server = await store.load();
      if (stopped) return; // someone else may be signed in by now
      await store.save(applyEdits(server, sending));
      for (const key in sending) if (edits[key] === sending[key]) delete edits[key];
      persist();
      known = applyEdits(server, { ...sending, ...edits });
    } catch (error) {
      onError(error); // the changes wait for the next one
    }
  }
  /** Save now whatever is waiting. */
  function flush(): Promise<void> {
    clearTimeout(timer);
    return (queue = queue.then(send));
  }

  return {
    /** The stored profile, with this browser's unsent changes over it. */
    async load(): Promise<LoadedProfile> {
      known = applyEdits(await store.load(), edits);
      if (Object.keys(edits).length) schedule();
      return known;
    },
    /** Note a change. Writing what is already there does nothing. */
    edit(key: string, value: unknown): void {
      if (stopped) return;
      const entry = mapKey(key);
      const current = key in edits ? edits[key]
        : known && (entry ? known[entry.map][entry.id] : known[key as keyof UserProfile]);
      if ((known || key in edits) && canonical(current) === canonical(value)) return;
      edits[key] = value;
      if (known) known = applyEdits(known, { [key]: value });
      persist(); schedule();
    },
    /** The workspace's bookmark, or undefined until the profile has loaded. */
    bookmark: (id: string) => (known ? known.bookmarks[id] ?? null : undefined),
    flush,
    stop(): void { stopped = true; clearTimeout(timer); },
  };
}
export type ProfileSync = ReturnType<typeof createProfileSync>;
