/*
 * Keeps one signed-in person's profile in step with a ProfileStore. No DOM, so it can be tested alone.
 * Only what changed is sent, so a change made in another browser or tab is not undone. Unsent changes
 * wait in `sessionStorage`: they survive a reload, and no other tab can overwrite or resend them.
 */
import type { LoadedProfile, ProfilePatch, ProfileStore, UserProfile } from '../storage/types';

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

/** The edits as the store takes them. */
export function toPatch(edits: Edits): ProfilePatch {
  const patch: any = {};
  for (const [key, value] of Object.entries(edits)) {
    const entry = mapKey(key);
    if (entry) (patch[entry.map] ??= {})[entry.id] = value;
    else patch[key] = value;
  }
  return patch;
}

export interface ProfileSyncOptions {
  store: ProfileStore;
  /** Whose profile this is. Nothing is sent once someone else is signed in. */
  uid: string;
  /** Quiet time before a save, so typing, panning and zooming send one request, not hundreds. */
  delay?: number;
  /** Where unsent changes wait. This tab's `sessionStorage` unless given; null keeps them in memory. */
  storage?: Storage | null;
  onError?: (error: unknown) => void;
}

/** A browser can refuse all access to storage. */
function tabStorage(): Storage | null {
  try { return globalThis.sessionStorage ?? null; } catch { return null; }
}

export function createProfileSync({ store, uid, delay = 2000, storage = tabStorage(), onError = console.warn }: ProfileSyncOptions) {
  const storageKey = 'mcmp_profile_pending_' + uid;
  const waiting = (): Edits => {
    try { return JSON.parse(storage?.getItem(storageKey) || '{}') ?? {}; } catch { return {}; }
  };
  /** Change the stored edits as they are now: an earlier sync of this tab may still be finishing. */
  function persist(change: (stored: Edits) => void) {
    const stored = waiting();
    change(stored);
    try {
      if (Object.keys(stored).length) storage?.setItem(storageKey, JSON.stringify(stored));
      else storage?.removeItem(storageKey);
    } catch { /* storage full or blocked */ }
  }

  const edits = waiting();
  let known: LoadedProfile | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let queue: Promise<void> = Promise.resolve();

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(flush, delay);
  }
  async function send(): Promise<void> {
    if (stopped || !Object.keys(edits).length) return;
    const sending = { ...edits };
    try {
      const saved = await store.patch(toPatch(sending), uid);
      for (const key in sending) if (edits[key] === sending[key]) delete edits[key];
      persist(stored => {
        for (const key in sending) if (key in stored && canonical(stored[key]) === canonical(sending[key])) delete stored[key];
      });
      known = applyEdits({ ...saved, ...(known?.isAdmin && { isAdmin: true }) }, edits);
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
    /** The stored profile with unsent changes over it, and whether one was never written. */
    async load(): Promise<{ profile: LoadedProfile; untouched: boolean }> {
      const stored = await store.load(uid);
      // An empty profile may have been cleared on purpose; only the store knows if one was ever written.
      const untouched = stored.exists === false;
      known = applyEdits(stored, edits);
      if (Object.keys(edits).length) schedule();
      return { profile: known, untouched };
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
      persist(stored => { stored[key] = value; });
      schedule();
    },
    /** The workspace's bookmark, or undefined until the profile has loaded. */
    bookmark: (id: string) => (known ? known.bookmarks[id] ?? null : undefined),
    flush,
    stop(): void { stopped = true; clearTimeout(timer); },
  };
}
export type ProfileSync = ReturnType<typeof createProfileSync>;
