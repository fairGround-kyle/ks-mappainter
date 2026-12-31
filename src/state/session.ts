import type { CloudAdapter, Peers, WorkspaceSummary } from '../storage/types';
import type { SavedView } from './ui-settings';

/** null = no cloud / not signed in; github = read+write; guest = read-only. */
export type Role = 'github' | 'guest' | null;
export type ConnState = 'init' | 'connecting' | 'ok' | 'error';

/** In-memory state of this tab. Nothing here is saved or shared as settings. */
export const session = {
  /** Set once the cloud adapter has connected; null = local mode. */
  cloud: null as CloudAdapter | null,
  connState: 'init' as ConnState,
  role: null as Role,
  ghLogin: '',
  uid: 'local-' + Math.random().toString(36).slice(2, 8),
  /** Distinct per tab, so several sessions of one account are separate cursors. */
  sessionId: Math.random().toString(36).slice(2, 10),
  peers: {} as Peers,
  idle: false,

  /** '' = unsaved/local working state. */
  wsId: '',
  /** GitHub login of the workspace creator. */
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

/** Writes are allowed with no cloud (pure local) or as a GitHub user; guests are read-only. */
export const canWrite = () => !session.cloud || session.role === 'github';
