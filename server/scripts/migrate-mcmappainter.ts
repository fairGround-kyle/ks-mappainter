/*
 * Copies the old `mcmappainter` data into mappainter-api: the workspaces from a Realtime Database export,
 * and the images from this repo's `images/` folder.
 *
 *   npm run build && node dist/migrate-mcmappainter.js --backup <export.json> [--images-dir ../images] [--dry-run]
 *
 * DATABASE_URL (a member of <db>_api, like the API's own login) and ASSETS_BUCKET say where to. Ids are
 * derived from the old ones, so it can be run again: what is already there is left as it is, edits
 * included. Everything is checked before anything is written. `--dry-run` stops there and needs neither.
 */
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { Storage } from '@google-cloud/storage';
import { withContext } from '@fairground-co/db-kit';
import { eq, inArray } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { createGcsBlobStore, type BlobStore } from '../src/blobs.ts';
import { serverRelease } from '../src/db/release.ts';
import { images, workspaces } from '../src/db/schema.ts';
import { inspectImage, safeFilename } from '../src/image-file.ts';
import { createWorkspaceBody, type ProjectInput } from '../src/validate.ts';

/** `images.uploader_uid` cannot be empty, and nobody knows who uploaded these. No Firebase uid looks like this. */
const UPLOADER = 'migrated:mcmappainter';

/** The same id for the same key every time: a SHA-256 in the shape of a UUID (version 8, RFC 9562). */
export function deterministicUuid(namespace: string, key: string): string {
  const bytes = createHash('sha256').update(`${namespace}\0${key}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x80;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  return bytes.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

type Raw = Record<string, unknown>;
const isObject = (value: unknown): value is Raw => typeof value === 'object' && value !== null;

/**
 * The Realtime Database keeps no empty values, and returns an object whose keys look like indexes as an
 * array with null in the gaps. So `{ 2: a, 4: b }` may come back as `[null, null, a, null, b]`.
 */
const entriesOf = (value: unknown) => (isObject(value) ? Object.entries(value).filter(([, v]) => v !== null) : []);
const listOf = (value: unknown) => entriesOf(value).map(([, v]) => v);

/** An old workspace as the API would take it. Throws when it is not valid, or its image is not in `imageIdByPath`. */
export function convertLegacyWorkspace(legacyKey: string, raw: unknown, imageIdByPath: ReadonlyMap<string, string>): ProjectInput & { id: string } {
  if (!isObject(raw) || Array.isArray(raw)) throw new Error('is not a workspace');
  const imageId = raw.imagePath ? imageIdByPath.get(String(raw.imagePath)) : null;
  if (imageId === undefined) throw new Error(`its image ${JSON.stringify(raw.imagePath)} is not in the images folder`);
  const id = deterministicUuid('mcmappainter/workspace', legacyKey);
  const result = createWorkspaceBody.safeParse({
    id,
    name: raw.name || 'Untitled',
    imageId,
    // The defaults the app itself used for a missing field.
    mapsW: raw.mapsW || 1, mapsH: raw.mapsH || 1, fit: raw.fit || 'contain', algo: raw.algo || 'fs',
    startX: raw.startX || 0, startY: raw.startY || 0, colSize: raw.colSize || 1,
    prefs: Object.fromEntries(entriesOf(raw.prefs).map(([color, pref]) =>
      [color, isObject(pref) ? Object.fromEntries(Object.entries(pref).map(([k, v]) => [k, isObject(v) ? listOf(v) : v])) : pref])),
    done: listOf(raw.done), skip: listOf(raw.skip),
  });
  if (!result.success) throw new Error(result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  return { ...result.data, id };
}

export interface LegacyImage { id: string; path: string; objectKey: string; filename: string; bytes: Buffer; contentType: string; width: number; height: number }
export interface LegacyWorkspace { legacyKey: string; owner: string; body: ProjectInput & { id: string } }
export interface Plan { images: LegacyImage[]; workspaces: LegacyWorkspace[] }

/** Reads and checks everything. Throws one error that lists all that is wrong. */
export async function readPlan(backupFile: string, imagesDir: string): Promise<Plan> {
  const problems: string[] = [];
  const plan: Plan = { images: [], workspaces: [] };
  const attempt = (what: string, fn: () => void) => {
    try { fn(); } catch (error) { problems.push(`${what}: ${(error as Error).message}`); }
  };

  for (const file of (await readdir(imagesDir)).filter((f) => /\.(png|jpe?g|gif|webp|bmp)$/i.test(f)).sort()) {
    const path = `images/${file}`, bytes = await readFile(join(imagesDir, file));
    const id = deterministicUuid('mcmappainter/image', path);
    attempt(path, () => plan.images.push({ id, path, objectKey: `images/${id}`, filename: safeFilename(file), bytes, ...inspectImage(bytes) }));
  }

  const backup: unknown = JSON.parse(await readFile(backupFile, 'utf8'));
  // An export of the whole database, or of `/workspaces` alone.
  const tree = isObject(backup) && 'workspaces' in backup ? backup.workspaces : backup;
  const records = entriesOf(tree);
  if (!records.length || !records.every(([key]) => key.startsWith('ws_'))) {
    throw new Error(`${backupFile} is not an export of the old database: it needs "workspaces" with keys that start with "ws_"`);
  }
  const imageIdByPath = new Map(plan.images.map((i) => [i.path, i.id]));
  for (const [legacyKey, raw] of records) {
    attempt(legacyKey, () => plan.workspaces.push({
      legacyKey, owner: String((raw as Raw).owner || '-'), body: convertLegacyWorkspace(legacyKey, raw, imageIdByPath),
    }));
  }
  if (problems.length) throw new Error(`Nothing was written. Correct these first:\n  ${problems.join('\n  ')}`);
  return plan;
}

export interface Report {
  images: { read: number; uploaded: number; inserted: number; alreadyThere: number };
  workspaces: { read: number; inserted: number; alreadyThere: number };
  /** Of the old workspaces that had an image, how many are now linked to that same one, and which are not. */
  imageLinks: { expected: number; linked: number; different: string[] };
}

export async function migrate(pool: pg.Pool, blobs: BlobStore, plan: Plan): Promise<Report> {
  const run = <T>(fn: (db: NodePgDatabase) => Promise<T>) => withContext(pool, {}, (tx) => fn(drizzle(tx)), { release: serverRelease });
  await run(async () => {}); // the database must be ready before anything goes into the bucket

  let uploaded = 0;
  for (const { path, objectKey, bytes, contentType } of plan.images) {
    const stored = await blobs.get(objectKey); // from an earlier run, perhaps one that stopped before its rows were written
    if (!stored) { await blobs.put(objectKey, bytes, contentType); uploaded++; }
    else if (!stored.equals(bytes)) throw new Error(`the bucket holds other bytes for ${path} under ${objectKey}`);
  }

  return run(async (db) => {
    const newImages = plan.images.length ? await db.insert(images)
      .values(plan.images.map(({ path: _path, bytes: _bytes, ...row }) => ({ ...row, uploaderUid: UPLOADER })))
      .onConflictDoNothing({ target: images.id }).returning({ id: images.id }) : [];
    const newWorkspaces = await db.insert(workspaces).values(plan.workspaces.map(({ body }) => ({ ...body, ownerUid: null })))
      .onConflictDoNothing({ target: workspaces.id }).returning({ id: workspaces.id });

    const rows = await db.select({ id: workspaces.id, objectKey: images.objectKey }).from(workspaces)
      .leftJoin(images, eq(images.id, workspaces.imageId)).where(inArray(workspaces.id, plan.workspaces.map((w) => w.body.id)));
    const objectKeyOf = new Map(rows.map((r) => [r.id, r.objectKey]));
    const withImage = plan.workspaces.filter((w) => w.body.imageId);
    const different = withImage.filter((w) => objectKeyOf.get(w.body.id) !== `images/${w.body.imageId}`).map((w) => w.legacyKey);
    return {
      images: { read: plan.images.length, uploaded, inserted: newImages.length, alreadyThere: plan.images.length - newImages.length },
      workspaces: { read: plan.workspaces.length, inserted: newWorkspaces.length, alreadyThere: plan.workspaces.length - newWorkspaces.length },
      imageLinks: { expected: withImage.length, linked: withImage.length - different.length, different },
    };
  });
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { backup: { type: 'string' }, 'images-dir': { type: 'string', default: '../images' }, 'dry-run': { type: 'boolean', default: false } },
  });
  if (!values.backup) throw new Error('--backup <export.json> is required');
  const plan = await readPlan(values.backup, values['images-dir']);

  // The old owners are GitHub logins, which the API does not use. They are kept only in this list.
  const pathOf = new Map(plan.images.map((i) => [i.id, i.path]));
  console.table(plan.workspaces.map(({ legacyKey, owner, body }) => ({
    old: legacyKey, new: body.id, name: body.name, owner, image: body.imageId ? pathOf.get(body.imageId) : '-',
  })));
  if (values['dry-run']) {
    const linked = plan.workspaces.filter((w) => w.body.imageId).length;
    console.log(`Dry run: ${plan.images.length} images and ${plan.workspaces.length} workspaces are valid, ${linked} of them with an image. Nothing was written.`);
    return;
  }

  const [databaseUrl, bucket] = [required('DATABASE_URL'), required('ASSETS_BUCKET')];
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 });
  try {
    const report = await migrate(pool, createGcsBlobStore(new Storage().bucket(bucket)), plan);
    console.log(JSON.stringify(report, null, 2));
    if (report.imageLinks.different.length) process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    // Not the whole error: one from PostgreSQL can carry a row.
    console.error((error as Error).message, (error as { cause?: Error }).cause?.message ?? '');
    process.exitCode = 1;
  });
}
