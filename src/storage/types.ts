import type { DitherAlgo } from '../engine/dither';
import type { FitMode } from '../engine/fit';
import type { MaterialPrefs } from '../engine/materials';
import type { Column, SavedView } from '../state/ui-settings';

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

/** Loaded documents may predate a field. */
export type StoredWorkspace = Partial<WorkspaceDocument>;

export type Unsubscribe = () => void;

/** Workspace persistence: this browser (local-store.ts) or `mappainter-api` (api-adapter.ts). */
export interface WorkspaceStore {
  /** An id for a new workspace, when the store has rules about ids. */
  newId?(): string;
  list(): Promise<WorkspaceSummary[]>;
  load(id: string): Promise<StoredWorkspace | null>;
  save(id: string, doc: WorkspaceDocument): Promise<void>;
  remove(id: string): Promise<void>;
}
export interface LiveWorkspaceStore extends WorkspaceStore {
  /** Fetch again and hand it to subscribers, unless they already have it. The store does not watch for changes itself. */
  refresh(id: string): Promise<void>;
  /** The revision a workspace was last seen at, if it has been. */
  revision(id: string): number | undefined;
  /** Calls back with the current document, then again whenever a different one is seen. Null: it was deleted. */
  subscribe(id: string, cb: (doc: StoredWorkspace | null) => void): Unsubscribe;
}

/** A shared image. `path` is what a workspace saves as its `imagePath`; it ends in the file name. */
export interface SharedImage { path: string; name: string }
export interface ImageLibrary {
  list(): Promise<SharedImage[]>;
  upload(blob: Blob, fileName: string): Promise<SharedImage>;
  /** Where the browser can load a shared image from. */
  url(path: string): string;
}

/** One person's UI settings, kept for them across browsers. Never part of a workspace. */
export interface UserProfile {
  displayName: string | null;
  cursorColor: string | null;
  teleportY: string | null;
  /** Both by workspace id. */
  bookmarks: Record<string, Column>;
  views: Record<string, SavedView>;
}
/**
 * What `load` answers. `isAdmin`: the caller may delete any workspace. `exists`: a profile has been
 * written, even if everything in it has since been cleared. Both are read-only, and never saved.
 */
export type LoadedProfile = UserProfile & { isAdmin?: boolean; exists?: boolean };
/** Only what changed. In `bookmarks` and `views`, null removes that workspace's entry. */
export type ProfilePatch = Partial<Pick<UserProfile, 'displayName' | 'cursorColor' | 'teleportY'>>
  & { bookmarks?: Record<string, Column | null>; views?: Record<string, SavedView | null> };
/**
 * Always the signed-in person's own profile. `save` replaces all of it; `patch` changes what it
 * names. With a `uid`, a call is refused unless that person is still signed in.
 */
export interface ProfileStore {
  load(uid?: string): Promise<LoadedProfile>;
  save(profile: UserProfile, uid?: string): Promise<void>;
  patch(patch: ProfilePatch, uid?: string): Promise<LoadedProfile>;
}

/** What one browser session broadcasts about its user. */
export interface Presence {
  name: string; login: string; color: string;
  /** An `https://` picture. A peer has this in place of a login. */
  avatar?: string;
  /** Highlighted column; null = none. */
  x: number | null; y: number | null;
  idle: boolean; ingame: boolean;
}
export type Peers = Record<string, Partial<Presence>>;

/** Live presence (live-presence.ts). Joining also refreshes the workspace's store entry when someone saves it. */
export interface LivePresence {
  /** Watch a workspace's other sessions and announce this one. Leaves the last one first. Does nothing for a person the API gives no session. */
  join(id: string, onPeers: (peers: Peers, isFirst: boolean) => void): void;
  leave(): void;
  /** Re-broadcast this session's presence, if announced. */
  update(): void;
  /** Display names currently in a workspace, without joining it. Empty if that cannot be known. */
  peek(id: string): Promise<string[]>;
}

/** What `mappainter-api` lets the signed-in person do. */
export interface Access {
  canWrite: boolean; isAdmin: boolean;
  /** Why they may not write. */
  reason?: ViewOnlyReason;
}
/**
 * `unverified_email`: there is no verified address to look for on the editor list. GitHub sign-in gives none.
 * `access_removed`: this app's own word, for when the API refuses a live session to someone it took for an editor.
 */
export type ViewOnlyReason = 'unverified_email' | 'not_listed' | 'access_removed';

export interface AuthUser {
  uid: string; isAnonymous: boolean; displayName: string | null;
  /** How they signed in, e.g. `google.com`. */
  provider?: string;
  /** Absent = a guest, or the API could not be asked. */
  access?: Access;
}
export interface AuthAdapter {
  onChange(cb: (user: AuthUser | null) => void): void;
  signInGitHub(): Promise<void>;
  /** Popup-blocker fallback: navigates away and back. */
  signInGitHubRedirect(): Promise<void>;
  signInGuest(): Promise<void>;
  signInGoogle(): Promise<void>;
  signInGoogleRedirect(): Promise<void>;
  signOut(): Promise<void>;
}

/** Everything the app needs from a cloud backend. */
export interface CloudAdapter {
  store: LiveWorkspaceStore; live: LivePresence; auth: AuthAdapter;
  images: ImageLibrary;
  profile: ProfileStore;
}

/** What an adapter may ask of, or report to, the app. */
export interface CloudHost {
  /** `canJoinLive`: an editor or a guest. The API gives nobody else a live session. */
  identity(): { uid: string; login: string; canJoinLive: boolean };
  presence(): Presence;
  onGitHubLogin(login: string): void;
  /** The API no longer lets this person edit, so their live session has ended. */
  onAccessRemoved?(): void;
  /** The signed-in user is changing; called at once, before anything is looked up about them. */
  onUserChanging?(uid: string | null): void;
}
