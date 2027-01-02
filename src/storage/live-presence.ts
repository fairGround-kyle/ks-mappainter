/*
 * Who else has a workspace open, and when its saved copy changes. Both come from the Realtime
 * Database over one `@fairground-co/live` session, which the API grants per workspace. Import only the
 * package's `/presence` and `/protocol` entries: `/doc` would bring in Yjs and Firestore.
 */
import { createLiveApi, LiveSession, PresenceConnection, type PresenceConnectionInfo, type PresenceTransport, type PresenceUser, type SessionAuth } from '@fairground-co/live/presence';
import { isDocId } from '@fairground-co/live/protocol';
import { getDatabase, onValue, ref } from 'firebase/database';
import type { ApiConfig } from '../config';
import { hexToPresenceColor, presenceColorToHex } from '../state/presence-colors';
import type { CloudHost, LivePresence, LiveWorkspaceStore, Peers, Presence, Unsubscribe } from './types';

const KIND = 'workspace';
/** The cursor surface: x and y are the top-left block of a 16-tall chunk column. */
const COLUMN = 'column';
/** The selection key that says "I'm in Minecraft". */
const IN_GAME = 'ingame';

/** Listens to `workspaceRev/{id}`. After `onDenied` it has stopped, and has to be started again. */
export type WatchRevision = (session: LiveSession, id: string, onChange: (value: unknown) => void, onDenied: () => void) => Unsubscribe;

const watchRtdbRevision: WatchRevision = (session, id, onChange, onDenied) =>
  onValue(ref(getDatabase(session.firebaseApp), `workspaceRev/${id}`), snapshot => onChange(snapshot.val()), onDenied);

export interface LivePresenceOptions {
  config: ApiConfig;
  host: CloudHost;
  store: Pick<LiveWorkspaceStore, 'refresh' | 'revision'>;
  /** The signed-in user's Firebase ID token, or null. */
  getToken(): Promise<string | null>;
  /** The signed-in user's picture, for people without a GitHub login. */
  photoUrl?(): string | null | undefined;
  /** Stand-ins for Firebase and the API, for tests. */
  auth?: SessionAuth;
  transport?: (session: LiveSession) => PresenceTransport;
  watchRevision?: WatchRevision;
  fetch?: typeof fetch;
}

export function toPresenceUser(p: Presence, photoUrl?: string | null): PresenceUser {
  // `login` holds a display name when this browser has never learned the GitHub login.
  const avatar = /^[\w-]+$/.test(p.login) ? `https://github.com/${encodeURIComponent(p.login)}.png?size=48` : photoUrl;
  return { name: p.name, color: hexToPresenceColor(p.color), ...(avatar?.startsWith('https://') && { avatar }) };
}

/** By connection, not by person, so that each tab of one account is its own peer. */
export function toPeers(connections: PresenceConnectionInfo[]): Peers {
  return Object.fromEntries(connections.map(({ uid, connId, name, color, avatar, cur, sel, state }) => {
    const column = cur?.s === COLUMN ? cur : null;
    return [`${uid}|${connId}`, {
      name, login: '', avatar, color: presenceColorToHex(color),
      x: typeof column?.x === 'number' ? column.x : null, y: typeof column?.y === 'number' ? column.y : null,
      idle: state === 'idle', ingame: sel === IN_GAME,
    }];
  }));
}

export function createLivePresence({
  config, host, store, getToken, photoUrl, auth, transport, watchRevision = watchRtdbRevision, fetch,
}: LivePresenceOptions): LivePresence {
  let joined: { session: LiveSession; presence: PresenceConnection; release: Unsubscribe } | null = null;
  /** Goes up with every join and leave, so that whatever an earlier join still waits for is ignored. */
  let generation = 0;

  const currentUser = () => toPresenceUser(host.presence(), photoUrl?.());
  function send(presence: PresenceConnection) {
    const p = host.presence();
    presence.setUser(currentUser());
    presence.setCursor(p.x != null && p.y != null ? { s: COLUMN, x: p.x, y: p.y } : null);
    presence.setSelection(p.ingame ? IN_GAME : null);
    presence.setIdle(p.idle);
  }
  const refresh = (id: string) => { store.refresh(id).catch(e => console.warn('refresh workspace', e)); };

  function leave(): void {
    generation++;
    const was = joined;
    joined = null;
    if (!was) return;
    was.release(); // first, or stopping would report everyone as having left
    void was.presence.stop();
    void was.session.close();
  }

  return {
    join(id, onPeers) {
      leave();
      // The API has no session for anyone else: it answers 401 when signed out and 403 to a viewer.
      if (!host.identity().canJoinLive || !isDocId(`${KIND}_${id}`)) return;
      const mine = generation, active = () => mine === generation;

      const session = new LiveSession({
        app: 'mappainter', kind: KIND, id, firebase: config.firebase, auth,
        api: createLiveApi({
          kind: KIND, id, baseUrl: `${config.baseUrl}/api`, fetch,
          headers: async (): Promise<Record<string, string>> => {
            const token = await getToken();
            return token ? { Authorization: `Bearer ${token}` } : {};
          },
        }),
      });
      const presence = new PresenceConnection(session, currentUser(), transport);
      send(presence);

      let { connections } = presence.getSnapshot(), isFirst = true;
      const unsubscribe = presence.subscribe(() => {
        const next = presence.getSnapshot().connections;
        if (next === connections) return; // only this connection's own state changed
        connections = next;
        const first = isFirst;
        isFirst = false;
        onPeers(toPeers(next), first);
      });

      let stopWatching: Unsubscribe = () => {};
      let started = false, last: unknown;
      function watch() {
        stopWatching();
        stopWatching = watchRevision(session, id, value => {
          const moved = started ? value !== last
            // The first value only sets the baseline, unless it shows a save that came after this tab
            // loaded the workspace. Otherwise the two numbers are not comparable: a ping may be ahead.
            : typeof value === 'number' && value > (store.revision(id) ?? Infinity);
          started = true;
          last = value;
          if (moved) refresh(id); // also when it is null: the workspace was deleted
        }, () => void session.denied().then(renewed => { if (renewed && active()) watch(); }));
      }
      const release = () => { unsubscribe(); stopWatching(); };
      session.onTeardown(release);
      // Registered before `start`, so it runs before the presence connection's own clean-up.
      session.on('end', reason => {
        if (!active()) return;
        leave();
        onPeers({}, true);
        if (reason === 'access-removed') host.onAccessRemoved?.();
        else if (reason === 'closed') refresh(id);
      });

      joined = { session, presence, release };
      presence.start().catch(e => console.error('live presence', e));
      session.open().then(open => {
        if (!open) return;
        if (active()) watch();
        else void session.close();
      }, () => { /* reported by `start` */ });
    },
    leave,
    update() { if (joined) send(joined.presence); },
    // The rules let a session read only its own workspace's presence.
    peek: () => Promise.resolve([]),
  };
}
