/*
 * Session claims for @fairground-co/live/presence (docs/live-layer-protocol.md § 3 in design-system).
 *
 * `createLiveServer` from `@fairground-co/live/server` imports cleanly but does not fit: its
 * `session` stores a Yjs state for the document and writes to Firestore, and this app has neither
 * (#51, #56). So this uses the package's dependency-free `/protocol` entry, which owns the claim,
 * the paths and the timings, and leaves out the co-editing part.
 */
import { formatDocId, isDocId, rtdbRevokedPath, sessionClaims, TIMINGS, type LiveMode } from '@fairground-co/live/protocol';
import type { AuthService } from './auth.ts';

export const LIVE_APP = 'mappainter';
export const LIVE_KIND = 'workspace';

/** What this uses of `firebase-admin/database`. */
export interface RevocationDatabase {
  ref(path: string): { transaction(update: (current: { since: number } | null) => { since: number }): Promise<unknown> };
}

export const isLiveDocument = (kind: string, id: string) => kind === LIVE_KIND && isDocId(`${kind}_${id}`);

/** Mints the `lv` token for one document, or returns null when `authorize` refuses. */
export async function createLiveSession(
  auth: Pick<AuthService, 'createCustomToken'>,
  { kind, id, uid, authorize }: { kind: string; id: string; uid: string; authorize: () => Promise<LiveMode | null> },
) {
  // Before the permission is read, so that a removal which commits later always outdates this claim (§ 3.2).
  const issuedAt = Date.now();
  const mode = await authorize();
  if (!mode) return null;
  const docId = formatDocId(kind, id);
  const claims = sessionClaims(LIVE_APP, docId, mode, issuedAt);
  return { docId, mode, token: await auth.createCustomToken(uid, claims), expiresAt: claims.lv.x };
}

/**
 * Ends every live session `uid` has in this app. Call it after committing any change that takes
 * a person's access away (§ 3.4). Nothing does yet: there are no per-workspace permissions.
 */
export async function revokeLiveAccess(database: RevocationDatabase, uid: string): Promise<void> {
  const since = Date.now() + TIMINGS.revocationMargin;
  // Forward only: a slow write from an earlier removal must not undo a later one.
  await database.ref(rtdbRevokedPath(LIVE_APP, uid)).transaction((current) => ({ since: Math.max(current?.since ?? 0, since) }));
}
