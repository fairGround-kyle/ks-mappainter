import { randomUUID } from 'node:crypto';
import type { IncomingMessage, RequestListener } from 'node:http';
import { mapPgError, ReleaseFenceError, releaseStatus } from '@fairground-co/db-kit';
import type pg from 'pg';
import { accessOf, authenticate, notAnEditor, principalsOf, requireUser, viewOnlyReason, type Access, type AuthService, type User } from './auth.ts';
import type { BlobStore } from './blobs.ts';
import { serverRelease } from './db/release.ts';
import { etag, HttpError, ifMatchRevision, readBody, readJson, type Reply } from './http.ts';
import { inspectImage, MAX_IMAGE_BYTES, safeFilename } from './image-file.ts';
import { createLiveSession, isLiveDocument, LIVE_APP, revokeLiveAccess, type RevocationDatabase } from './live.ts';
import { normalizePrincipal } from './principal.ts';
import { createStore, type EditorRefused, type Refused, type Workspace } from './store.ts';
import { createWorkspaceBody, editorBody, isUuid, parse, profileBody, profilePatchBody, updateWorkspaceBody, type Profile } from './validate.ts';

export interface AppOptions {
  /** Its connections must act as `<db>_api`. */
  pool: pg.Pool;
  auth: AuthService;
  blobs: BlobStore;
  /** Uids that are admins whatever the allowlist says: the way in while it has no admin. */
  adminUids?: ReadonlySet<string>;
  /** Where removing an editor ends their live sessions. Without it they last until the token expires. */
  revocationDb?: RevocationDatabase | undefined;
  commit?: string;
  /**
   * Called after a create or an update commits, before the reply; main.ts raises
   * `workspaceRev/{id}` here. If a hook fails the change still stands, so the failure is logged and
   * the reply is unchanged. One workspace's hooks run one at a time, in this process.
   */
  onWorkspaceCreated?: (id: string, revision: number) => Promise<void> | void;
  onWorkspaceUpdated?: (id: string, revision: number) => Promise<void> | void;
  /** The same, after a delete commits; main.ts removes `workspaceRev/{id}` here. */
  onWorkspaceDeleted?: (id: string) => Promise<void> | void;
  onError?: (error: unknown) => void;
}

interface Context { req: IncomingMessage; url: URL; params: string[]; user: User | null }
type Handler = (context: Context) => Promise<Reply>;

const EMPTY_PROFILE: Profile = { displayName: null, cursorColor: null, tpY: null, bookmarks: {}, views: {} };
const notFound = (what: string) => new HttpError(404, 'not_found', `There is no such ${what}.`);
function principalParam(raw: string): string {
  let decoded: string | null = null;
  try { decoded = decodeURIComponent(raw); } catch { /* not valid percent-encoding */ }
  const principal = normalizePrincipal(decoded);
  if (!principal) throw new HttpError(422, 'invalid_principal', 'The path must end in an email address or github:<numeric user id>.');
  return principal;
}
const workspaceReply = (status: number, workspace: Workspace): Reply =>
  ({ status, headers: { ETag: etag(workspace.revision) }, body: { workspace } });

function refuse(result: Refused): never {
  switch (result.refused) {
    case 'not_found': throw notFound('workspace');
    case 'forbidden': throw new HttpError(403, 'not_owner', 'Only the owner or an admin can delete this workspace.');
    case 'stale': throw new HttpError(409, 'stale_revision', 'Someone else changed this workspace first.', { workspace: result.current });
  }
}

function refuseEditor({ refused }: EditorRefused): never {
  switch (refused) {
    case 'not_found': throw notFound('editor');
    case 'self': throw new HttpError(409, 'own_access', 'You cannot remove your own admin access. Ask another admin.');
    case 'last_admin': throw new HttpError(409, 'last_admin', 'This is the only admin on the list. Add another one first.');
  }
}

/** The HTTP error for anything a handler threw, or null when it is not one we expect. */
function toHttpError(error: unknown): HttpError | null {
  if (error instanceof HttpError) return error;
  if (error instanceof ReleaseFenceError) {
    return new HttpError(503, 'database_not_ready', 'The database is being upgraded. Try again later.', { database: error.status }, { cause: error });
  }
  // Drizzle wraps the pg error.
  const mapped = mapPgError((error as { cause?: unknown } | null)?.cause ?? error);
  switch (mapped.kind) {
    case 'conflict': return new HttpError(409, 'conflict', 'That already exists.', { constraint: mapped.constraint });
    case 'not_found': return new HttpError(422, 'missing_reference', 'It refers to something that does not exist.', { constraint: mapped.constraint });
    case 'invalid': return new HttpError(422, 'invalid_body', 'The body is not valid.', { constraint: mapped.constraint });
    case 'retryable': return new HttpError(503, 'busy', 'Try again.');
    default: return null; // `forbidden` too: it means a missing grant or a bug, not the caller's fault
  }
}

export function createApp({ pool, auth, blobs, adminUids = new Set(), revocationDb, commit = 'dev', onWorkspaceCreated, onWorkspaceUpdated, onWorkspaceDeleted, onError = console.error }: AppOptions): RequestListener {
  const store = createStore(pool);

  /** Read again for every request, never cached, so a removal takes effect at once. */
  async function resolveAccess(user: User): Promise<Access> {
    const principals = principalsOf(user);
    const listed = principals.length ? await store.findRole(user.uid, principals) : null;
    return accessOf(user.mayBeEditor && adminUids.has(user.uid) ? 'admin' : listed);
  }
  async function requireEditor(caller: User | null): Promise<User & Access> {
    const user = requireUser(caller);
    const access = await resolveAccess(user);
    if (!access.canWrite) throw notAnEditor(user);
    return { ...user, ...access };
  }
  async function requireAdmin(caller: User | null): Promise<User & Access> {
    const user = await requireEditor(caller);
    if (!user.isAdmin) throw new HttpError(403, 'not_admin', 'Only an admin can see or change the editor list.');
    return user;
  }

  /** Call only once the removal has committed. The removal stands even if this fails. */
  async function endLiveSessions(uid: string | null): Promise<'ended' | 'none' | 'until_expiry'> {
    if (!uid) return 'none'; // they never used the API
    if (!revocationDb) return 'until_expiry';
    try {
      await revokeLiveAccess(revocationDb, uid);
      return 'ended';
    } catch (error) {
      onError(error);
      return 'until_expiry';
    }
  }

  /** The last hook queued for each workspace that has one running. */
  const hookQueues = new Map<string, Promise<void>>();

  /** Runs `hook` after any already queued for this workspace. Call only once the change has committed. */
  async function runHook(id: string, hook: () => Promise<void> | void): Promise<void> {
    const run = (hookQueues.get(id) ?? Promise.resolve()).then(hook).catch(onError);
    hookQueues.set(id, run);
    await run;
    if (hookQueues.get(id) === run) hookQueues.delete(id);
  }

  const routes: [method: string, path: RegExp, handler: Handler][] = [
    ['GET', /^\/api\/version$/, async () =>
      ({ status: 200, body: { app: LIVE_APP, commit, schemaRelease: serverRelease.schemaRelease } })],

    ['GET', /^\/api\/health$/, async () => {
      const database = await releaseStatus(pool, serverRelease).catch((error: unknown) => {
        onError(error);
        return { status: 'unreachable' as const };
      });
      const ok = database.status === 'ready';
      return { status: ok ? 200 : 503, body: { ok, database } };
    }],

    ['GET', /^\/api\/workspaces$/, async () => ({ status: 200, body: { workspaces: await store.listWorkspaces() } })],

    ['POST', /^\/api\/workspaces$/, async ({ req, user }) => {
      const { uid } = await requireEditor(user);
      const workspace = await store.createWorkspace(uid, parse(createWorkspaceBody, await readJson(req)));
      await runHook(workspace.id, () => onWorkspaceCreated?.(workspace.id, workspace.revision));
      const reply = workspaceReply(201, workspace);
      return { ...reply, headers: { ...reply.headers, Location: `/api/workspaces/${workspace.id}` } };
    }],

    ['GET', /^\/api\/workspaces\/([^/]+)$/, async ({ params: [id] }) => {
      const workspace = isUuid(id!) ? await store.getWorkspace(id!) : null;
      if (!workspace) throw notFound('workspace');
      return workspaceReply(200, workspace);
    }],

    ['PUT', /^\/api\/workspaces\/([^/]+)$/, async ({ req, user, params: [id] }) => {
      const { uid } = await requireEditor(user);
      if (!isUuid(id!)) throw notFound('workspace');
      const { revision: inBody, ...input } = parse(updateWorkspaceBody, await readJson(req));
      const inHeader = ifMatchRevision(req);
      if (inHeader !== undefined && inBody !== undefined && inHeader !== inBody) {
        throw new HttpError(400, 'revision_mismatch', 'If-Match and revision name different revisions.');
      }
      const revision = inHeader ?? inBody;
      if (revision === undefined) throw new HttpError(428, 'revision_required', 'Send the revision you edited, in If-Match or in the body.');
      const result = await store.updateWorkspace(uid, id!, revision, input);
      if ('refused' in result) refuse(result);
      await runHook(id!, () => onWorkspaceUpdated?.(id!, result.revision));
      return workspaceReply(200, result);
    }],

    ['DELETE', /^\/api\/workspaces\/([^/]+)$/, async ({ req, user, params: [id] }) => {
      const { uid, isAdmin } = await requireEditor(user);
      if (!isUuid(id!)) throw notFound('workspace');
      const refused = await store.deleteWorkspace({ uid, isAdmin }, id!, ifMatchRevision(req));
      if (refused) refuse(refused);
      await runHook(id!, () => onWorkspaceDeleted?.(id!));
      return { status: 204 };
    }],

    ['GET', /^\/api\/images$/, async () => ({ status: 200, body: { images: await store.listImages() } })],

    ['POST', /^\/api\/images$/, async ({ req, url, user }) => {
      const { uid } = await requireEditor(user);
      const bytes = await readBody(req, MAX_IMAGE_BYTES);
      const found = inspectImage(bytes);
      const objectKey = `images/${randomUUID()}`;
      await blobs.put(objectKey, bytes, found.contentType);
      try {
        const image = await store.addImage({ ...found, objectKey, filename: safeFilename(url.searchParams.get('filename')), uploaderUid: uid });
        return { status: 201, headers: { Location: `/api/images/${image.id}/blob` }, body: { image } };
      } catch (error) {
        await blobs.remove(objectKey).catch(onError); // no row points at it
        throw error;
      }
    }],

    ['GET', /^\/api\/images\/([^/]+)\/blob$/, async ({ params: [id] }) => {
      const image = isUuid(id!) ? await store.getImageObject(id!) : null;
      const bytes = image && await blobs.get(image.objectKey);
      if (!bytes) throw notFound('image');
      return {
        status: 200,
        headers: {
          'Content-Type': image.contentType,
          'Content-Disposition': `inline; filename="${image.filename}"`,
          'Content-Security-Policy': "default-src 'none'; sandbox",
          'Cache-Control': 'public, max-age=31536000, immutable', // an image never changes
        },
        body: bytes,
      };
    }],

    // The uid is always the caller's own, from the token. No route takes someone else's.
    // `isAdmin` only tells the app which controls to enable; deletion checks it again.
    ['GET', /^\/api\/profile$/, async ({ user }) => {
      const { uid, isAdmin } = await requireEditor(user);
      const profile = await store.getProfile(uid);
      // `exists` tells a cleared profile from one that was never written.
      return { status: 200, body: { profile: profile ?? EMPTY_PROFILE, exists: profile !== null, isAdmin } };
    }],

    ['PUT', /^\/api\/profile$/, async ({ req, user }) => {
      const { uid } = await requireEditor(user);
      return { status: 200, body: { profile: await store.putProfile(uid, parse(profileBody, await readJson(req))) } };
    }],

    ['PATCH', /^\/api\/profile$/, async ({ req, user }) => {
      const { uid } = await requireEditor(user);
      return { status: 200, body: { profile: await store.patchProfile(uid, parse(profilePatchBody, await readJson(req))) } };
    }],

    // What the app needs to know about its user. Unlike the profile, anyone may ask.
    ['GET', /^\/api\/me$/, async ({ user }) => {
      const access = user ? await resolveAccess(user) : accessOf(null);
      return {
        status: 200,
        body: {
          signedIn: user !== null, isGuest: user?.isGuest ?? false, ...access,
          ...(user && !user.isGuest && !access.canWrite && { reason: viewOnlyReason(user) }),
        },
      };
    }],

    ['GET', /^\/api\/editors$/, async ({ user }) => {
      await requireAdmin(user);
      return { status: 200, body: { editors: await store.listEditors() } };
    }],

    ['PUT', /^\/api\/editors\/([^/]+)$/, async ({ req, user, params: [principal] }) => {
      const admin = await requireAdmin(user);
      const result = await store.putEditor(admin, principalParam(principal!), parse(editorBody, await readJson(req)));
      if ('refused' in result) refuseEditor(result);
      return { status: result.created ? 201 : 200, body: { editor: result.editor } };
    }],

    ['DELETE', /^\/api\/editors\/([^/]+)$/, async ({ user, params: [principal] }) => {
      const admin = await requireAdmin(user);
      const removed = await store.removeEditor(admin, principalParam(principal!));
      if ('refused' in removed) refuseEditor(removed);
      return { status: 200, body: { editor: removed, liveSessions: await endLiveSessions(removed.uid) } };
    }],

    ['POST', /^\/api\/live\/([^/]+)\/([^/]+)\/session$/, async ({ user, params: [kind, id] }) => {
      const caller = requireUser(user);
      const session = isLiveDocument(kind!, id!) ? await createLiveSession(auth, {
        kind: kind!, id: id!, uid: caller.uid,
        authorize: async () => {
          if (!await store.getWorkspace(id!)) return { refused: 'not_found' };
          if (caller.isGuest) return 'r';
          return (await resolveAccess(caller)).canWrite ? 'w' : { refused: 'access_removed' };
        },
      }) : { refused: 'not_found' as const };
      if ('refused' in session) {
        if (session.refused === 'not_found') throw notFound('live document');
        throw new HttpError(403, 'access_removed', notAnEditor(caller).message);
      }
      return { status: 200, body: session };
    }],
  ];

  async function dispatch(req: IncomingMessage): Promise<Reply> {
    let url: URL;
    try { url = new URL(req.url ?? '/', 'http://localhost'); } catch { throw new HttpError(400, 'invalid_url', 'The URL is not valid.'); }
    const matching = routes.filter(([, path]) => path.test(url.pathname));
    if (!matching.length) throw new HttpError(404, 'unknown_route', 'There is nothing at this path.');
    const route = matching.find(([method]) => method === req.method);
    if (!route) throw new HttpError(405, 'method_not_allowed', 'This path does not accept that method.', { allow: matching.map(([m]) => m) });
    const [, path, handler] = route;
    return handler({ req, url, params: path.exec(url.pathname)!.slice(1), user: await authenticate(auth, req.headers.authorization) });
  }

  return async (req, res) => {
    let reply: Reply;
    try {
      reply = await dispatch(req);
    } catch (error) {
      const known = toHttpError(error);
      if (!known || known.status >= 500) onError(known?.cause ?? error);
      reply = known
        ? { status: known.status, body: { error: known.code, message: known.message, ...known.extra } }
        : { status: 500, body: { error: 'internal_error', message: 'The request failed.' } };
      if (known?.status === 413) reply.headers = { Connection: 'close' }; // the rest of the body is unread
    }
    const { status, headers, body } = reply;
    const isBytes = Buffer.isBuffer(body);
    res.writeHead(status, {
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
      ...(body !== undefined && !isBytes && { 'Content-Type': 'application/json; charset=utf-8' }),
      ...headers,
    });
    res.end(body === undefined || isBytes ? body : JSON.stringify(body));
  };
}
