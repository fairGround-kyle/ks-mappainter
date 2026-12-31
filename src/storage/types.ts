import type { DitherAlgo } from '../engine/dither';
import type { FitMode } from '../engine/fit';
import type { MaterialPrefs } from '../engine/materials';

/** A saved workspace: shared project settings + metadata. Never holds per-user UI settings. */
export interface WorkspaceDocument {
  name: string;
  owner: string;
  updatedAt: number;
  imagePath: string;
  mapsW: number; mapsH: number;
  fit: FitMode; algo: DitherAlgo;
  startX: number; startY: number;
  colSize: number;
  prefs: MaterialPrefs;
  done: string[]; skip: string[];
}

export interface WorkspaceSummary { id: string; name: string; imagePath: string }

/** Loaded documents may predate a field, or have lost empty ones (Firebase drops them). */
export type StoredWorkspace = Partial<WorkspaceDocument>;

export type Unsubscribe = () => void;

/** Workspace persistence. #55 (`mappainter-api`) replaces the cloud implementation of this. */
export interface WorkspaceStore {
  list(): Promise<WorkspaceSummary[]>;
  load(id: string): Promise<StoredWorkspace | null>;
  save(id: string, doc: WorkspaceDocument): Promise<void>;
  remove(id: string): Promise<void>;
}
export interface LiveWorkspaceStore extends WorkspaceStore {
  /** Calls back with the current document, then again on every change. */
  subscribe(id: string, cb: (doc: StoredWorkspace | null) => void): Unsubscribe;
}

/** What one browser session broadcasts about its user. */
export interface Presence {
  name: string; login: string; color: string;
  /** Highlighted column; null = none. */
  x: number | null; y: number | null;
  idle: boolean; ingame: boolean;
}
export type Peers = Record<string, Partial<Presence>>;

/** Live presence. #56 (`@fairground-co/live/presence`) replaces the implementation of this. */
export interface LivePresence {
  /** Watch a workspace's other sessions and, when signed in, announce this one. */
  join(id: string, onPeers: (peers: Peers, isFirst: boolean) => void): void;
  leave(): void;
  /** Re-broadcast this session's presence, if announced. */
  update(): void;
  /** Display names currently in a workspace, without joining it. */
  peek(id: string): Promise<string[]>;
}

export interface AuthUser { uid: string; isAnonymous: boolean; displayName: string | null }
export interface AuthAdapter {
  onChange(cb: (user: AuthUser | null) => void): void;
  signInGitHub(): Promise<void>;
  /** Popup-blocker fallback: navigates away and back. */
  signInGitHubRedirect(): Promise<void>;
  signInGuest(): Promise<void>;
  signOut(): Promise<void>;
}

/** Everything the app needs from a cloud backend. */
export interface CloudAdapter { store: LiveWorkspaceStore; live: LivePresence; auth: AuthAdapter }

/** What an adapter may ask of, or report to, the app. */
export interface CloudHost {
  identity(): { uid: string; sessionId: string; signedIn: boolean };
  presence(): Presence;
  onGitHubCredential(cred: { token?: string; login?: string }): void;
}
