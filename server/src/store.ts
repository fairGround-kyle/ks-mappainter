import { withContext } from '@fairground-co/db-kit';
import { and, asc, eq, inArray, or, sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import type pg from 'pg';
import { principalsOf, type Role, type User } from './auth.ts';
import { serverRelease } from './db/release.ts';
import { allowedEditors, images, userProfiles, workspaces } from './db/schema.ts';
import type { EditorInput, Profile, ProfilePatch, ProjectInput } from './validate.ts';

export type Image = Omit<typeof images.$inferSelect, 'objectKey' | 'updatedAt'>;
export type Workspace = typeof workspaces.$inferSelect & { imageName: string | null };
export type WorkspaceSummary = Pick<Workspace, 'id' | 'name' | 'imageId' | 'imageName' | 'ownerUid' | 'revision' | 'updatedAt'>;

/** A write that did not happen, and why. `current` is the workspace as it is now. */
export type Refused = { refused: 'not_found' } | { refused: 'stale'; current: Workspace } | { refused: 'forbidden' };

export type Editor = typeof allowedEditors.$inferSelect;
/** Why the allowlist was not changed. It must always keep an admin, and nobody may shut themselves out. */
export type EditorRefused = { refused: 'not_found' | 'self' | 'last_admin' };

type Caller = Pick<User, 'uid' | 'email' | 'githubId'>;

export type Store = ReturnType<typeof createStore>;

const workspaceColumns = {
  id: workspaces.id, name: workspaces.name, imageId: workspaces.imageId, imageName: images.filename,
  mapsW: workspaces.mapsW, mapsH: workspaces.mapsH, fit: workspaces.fit, algo: workspaces.algo,
  startX: workspaces.startX, startY: workspaces.startY, colSize: workspaces.colSize,
  prefs: workspaces.prefs, done: workspaces.done, skip: workspaces.skip,
  revision: workspaces.revision, ownerUid: workspaces.ownerUid,
  createdAt: workspaces.createdAt, updatedAt: workspaces.updatedAt,
};
const imageColumns = {
  id: images.id, filename: images.filename, contentType: images.contentType,
  width: images.width, height: images.height, uploaderUid: images.uploaderUid, createdAt: images.createdAt,
};
const profileColumns = {
  displayName: userProfiles.displayName, cursorColor: userProfiles.cursorColor, tpY: userProfiles.tpY,
  bookmarks: userProfiles.bookmarks, views: userProfiles.views,
};

const MAX_PROFILE_ENTRIES = 500;

/** `changes` laid over a map; null removes. Changed keys go last, so trimming drops them last. */
function mergeEntries<T>(current: Record<string, T>, changes: Record<string, T | null> = {}): Record<string, T> {
  const next = { ...current };
  for (const [key, value] of Object.entries(changes)) {
    delete next[key];
    if (value !== null) next[key] = value;
  }
  return Object.fromEntries(Object.entries(next).slice(-MAX_PROFILE_ENTRIES));
}

/** Every query of the API. Each call is one transaction, refused unless the schema release matches. */
export function createStore(pool: pg.Pool) {
  const run = <T>(uid: string | null, fn: (db: NodePgDatabase) => Promise<T>): Promise<T> =>
    withContext(pool, uid === null ? {} : { 'app.uid': uid }, (tx) => fn(drizzle(tx)), { release: serverRelease });

  const find = async (db: NodePgDatabase, id: string): Promise<Workspace | null> => {
    const [row] = await db.select(workspaceColumns).from(workspaces)
      .leftJoin(images, eq(images.id, workspaces.imageId)).where(eq(workspaces.id, id));
    return row ?? null;
  };

  /**
   * The row for `principal`, refused if this change would wrongly stop it being an admin. Every such change locks all
   * the admins, so two admins removing each other at once cannot leave none. One statement takes every lock in one
   * order, the same as `findRole`, so none of them can deadlock.
   */
  const lockEditor = async (db: NodePgDatabase, caller: Caller, principal: string, staysAdmin: boolean): Promise<Editor | EditorRefused> => {
    const rows = await db.select().from(allowedEditors)
      .where(or(eq(allowedEditors.role, 'admin'), eq(allowedEditors.principal, principal)))
      .orderBy(asc(allowedEditors.principal)).for('update');
    const row = rows.find((r) => r.principal === principal);
    if (!row) return { refused: 'not_found' };
    if (row.role === 'admin' && !staysAdmin) {
      if (principalsOf(caller).includes(row.principal) || row.uid === caller.uid) return { refused: 'self' };
      if (rows.filter((r) => r.role === 'admin').length < 2) return { refused: 'last_admin' };
    }
    return row;
  };

  return {
    /**
     * The caller's role in the allowlist, or null: the highest one among the entries that match them. It also
     * records their uid in those, in the same transaction: whoever was let in can be found again by the removal
     * that shuts them out.
     */
    findRole: (uid: string, principals: string[]): Promise<Role | null> => run(uid, async (db) => {
      const mine = inArray(allowedEditors.principal, principals);
      const matches = () => db.select({ role: allowedEditors.role, uid: allowedEditors.uid }).from(allowedEditors).where(mine);
      let rows = await matches();
      if (rows.some((r) => r.uid !== uid)) {
        // Locked first, so an entry that is being removed is either seen as gone or carries the uid.
        rows = await matches().orderBy(asc(allowedEditors.principal)).for('update');
        await db.update(allowedEditors).set({ uid, updatedAt: sql`now()` })
          .where(and(mine, sql`${allowedEditors.uid} IS DISTINCT FROM ${uid}`));
      }
      return rows.find((r) => r.role === 'admin')?.role ?? rows[0]?.role ?? null;
    }),

    listEditors: (): Promise<Editor[]> => run(null, (db) => db.select().from(allowedEditors).orderBy(asc(allowedEditors.principal))),

    /** Adds someone, or changes their role and note. Leaving out the note keeps the one there. */
    putEditor: (caller: Caller, principal: string, { role, note }: EditorInput): Promise<{ editor: Editor; created: boolean } | EditorRefused> =>
      run(caller.uid, async (db) => {
        const current = await lockEditor(db, caller, principal, role === 'admin');
        if ('refused' in current && current.refused !== 'not_found') return current;
        const change = { role, ...(note !== undefined && { note }) };
        const [editor] = await db.insert(allowedEditors).values({ principal, ...change })
          .onConflictDoUpdate({ target: allowedEditors.principal, set: { ...change, updatedAt: sql`now()` } }).returning();
        return { editor: editor!, created: 'refused' in current };
      }),

    /** The row that was removed, with the uid whose live sessions the caller must now end. */
    removeEditor: (caller: Caller, principal: string): Promise<Editor | EditorRefused> =>
      run(caller.uid, async (db) => {
        const current = await lockEditor(db, caller, principal, false);
        if ('refused' in current) return current;
        await db.delete(allowedEditors).where(eq(allowedEditors.principal, principal));
        return current;
      }),

    listWorkspaces: (): Promise<WorkspaceSummary[]> => run(null, (db) => db.select({
      id: workspaces.id, name: workspaces.name, imageId: workspaces.imageId, imageName: images.filename,
      ownerUid: workspaces.ownerUid, revision: workspaces.revision, updatedAt: workspaces.updatedAt,
    }).from(workspaces).leftJoin(images, eq(images.id, workspaces.imageId)).orderBy(asc(workspaces.name), asc(workspaces.id))),

    getWorkspace: (id: string) => run(null, (db) => find(db, id)),

    createWorkspace: (uid: string, { id, ...input }: ProjectInput & { id?: string | undefined }): Promise<Workspace> =>
      run(uid, async (db) => {
        const [row] = await db.insert(workspaces).values({ ...input, ...(id && { id }), ownerUid: uid }).returning({ id: workspaces.id });
        return (await find(db, row!.id))!;
      }),

    /** Writes only if `revision` is still the current one. */
    updateWorkspace: (uid: string, id: string, revision: number, input: ProjectInput): Promise<Workspace | Refused> =>
      run(uid, async (db) => {
        const written = await db.update(workspaces)
          .set({ ...input, revision: sql`${workspaces.revision} + 1`, updatedAt: sql`now()` })
          .where(and(eq(workspaces.id, id), eq(workspaces.revision, revision))).returning({ id: workspaces.id });
        const current = await find(db, id);
        if (!current) return { refused: 'not_found' };
        return written.length ? current : { refused: 'stale', current };
      }),

    /** Only the owner or an admin. Without a revision it deletes whatever is there. */
    deleteWorkspace: (user: { uid: string; isAdmin: boolean }, id: string, revision?: number): Promise<Refused | null> =>
      run(user.uid, async (db) => {
        const [locked] = await db.select({ ownerUid: workspaces.ownerUid, revision: workspaces.revision })
          .from(workspaces).where(eq(workspaces.id, id)).for('update');
        if (!locked) return { refused: 'not_found' };
        if (!user.isAdmin && locked.ownerUid !== user.uid) return { refused: 'forbidden' };
        if (revision !== undefined && locked.revision !== revision) return { refused: 'stale', current: (await find(db, id))! };
        await db.delete(workspaces).where(eq(workspaces.id, id));
        return null;
      }),

    listImages: (): Promise<Image[]> => run(null, (db) =>
      db.select(imageColumns).from(images).orderBy(asc(images.filename), asc(images.id))),

    getImageObject: (id: string) => run(null, async (db) => {
      const [row] = await db.select({ objectKey: images.objectKey, filename: images.filename, contentType: images.contentType })
        .from(images).where(eq(images.id, id));
      return row ?? null;
    }),

    addImage: (image: typeof images.$inferInsert): Promise<Image> => run(image.uploaderUid, async (db) =>
      (await db.insert(images).values(image).returning(imageColumns))[0]!),

    getProfile: (uid: string): Promise<Profile | null> => run(uid, async (db) =>
      (await db.select(profileColumns).from(userProfiles).where(eq(userProfiles.uid, uid)))[0] ?? null),

    putProfile: (uid: string, profile: Profile): Promise<Profile> => run(uid, async (db) =>
      (await db.insert(userProfiles).values({ uid, ...profile })
        .onConflictDoUpdate({ target: userProfiles.uid, set: { ...profile, updatedAt: sql`now()` } })
        .returning(profileColumns))[0]!),

    /** Changes only what `patch` names. The row stays locked, so writes at once all survive. */
    patchProfile: (uid: string, { bookmarks, views, ...fields }: ProfilePatch): Promise<Profile> => run(uid, async (db) => {
      await db.insert(userProfiles).values({ uid }).onConflictDoNothing();
      const [current] = await db.select(profileColumns).from(userProfiles).where(eq(userProfiles.uid, uid)).for('update');
      const [written] = await db.update(userProfiles)
        .set({
          ...fields,
          bookmarks: mergeEntries(current!.bookmarks, bookmarks),
          views: mergeEntries(current!.views, views),
          updatedAt: sql`now()`,
        })
        .where(eq(userProfiles.uid, uid)).returning(profileColumns);
      return written!;
    }),
  };
}
