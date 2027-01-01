import type { CloudAdapter, Peers, ViewOnlyReason, WorkspaceSummary } from '../storage/types';
import type { SavedView } from './ui-settings';

/**
 * null = no cloud / not signed in; writer = read+write (GitHub or Google); guest = read-only;
 * viewer = signed in, but read-only because `mappainter-api` does not have them on its editor list.
 */
export type Role = 'writer' | 'viewer' | 'guest' | null;
export type ConnState = 'init' | 'connecting' | 'ok' | 'error';

/** In-memory state of this tab. Nothing here is saved or shared as settings. */
export const session = {
  /** Set once the cloud adapter has connected; null = local mode. */
  cloud: null as CloudAdapter | null,
  connState: 'init' as ConnState,
  role: null as Role,
  /** How a writer or viewer signed in; null for guests and when signed out. */
  provider: null as 'github' | 'google' | null,
  /** Empty for Google users. */
  ghLogin: '',
  /** A Google user's name. */
  accountName: '',
  /** `mappainter-api` says this person may delete any workspace. */
  isAdmin: false,
  /** For a viewer: why, if `mappainter-api` said. */
  viewOnlyReason: null as ViewOnlyReason | null,
  uid: 'local-' + Math.random().toString(36).slice(2, 8),
  /** Distinct per tab, so several sessions of one account are separate cursors. */
  sessionId: Math.random().toString(36).slice(2, 10),
  peers: {} as Peers,
  idle: false,

  /** '' = unsaved/local working state. */
  wsId: '',
  /** `ownerKey()` of the workspace creator, or the API's word for someone else. */
  wsOwner: '',
  wsList: [] as WorkspaceSummary[],
  wsNames: {} as Record<string, string>,
  /** Remembered view, waiting for the workspace's image to load. */
  pendingView: null as SavedView | null,
  /** True while a workspace document is being applied, which must not trigger an autosave. */
  applying: false,

  srcImage: null as HTMLImageElement | null,
  /** File name of the loaded image: the default workspace name. */
  imageName: '',
};

/** Writes are allowed with no cloud (pure local) or when signed in as an editor; guests and viewers are read-only. */
export const canWrite = () => !session.cloud || session.role === 'writer';

/** The signed-in writer's or viewer's name, for showing to people. */
export const accountLabel = () => (session.provider === 'google' ? session.accountName : session.ghLogin);
/** What marks a workspace as this person's own. A Google name is not unique, so it is not used. */
export const ownerKey = () => (session.provider === 'google' ? 'uid:' + session.uid : session.ghLogin);
/** What to sign in with to be able to write, for messages. */
export const signInChoices = () => (session.role === 'viewer' ? 'an account on the editor list' : session.cloud?.auth.signInGoogle ? 'Google or GitHub' : 'GitHub');
