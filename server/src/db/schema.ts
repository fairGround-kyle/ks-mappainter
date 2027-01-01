import { sql } from 'drizzle-orm';
import { check, doublePrecision, index, integer, jsonb, pgPolicy, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

const createdAt = timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();

export interface MaterialPref { order?: string[] | undefined; excl?: string[] | undefined }
export interface Column { x: number; y: number }
export interface SavedView { zoom?: number | undefined; panX?: number | undefined; panY?: number | undefined; sel?: Column | null | undefined }

/** The shared image library. The bytes are in the bucket, under `object_key`. */
export const images = pgTable('images', {
  id: uuid('id').primaryKey().default(sql`uuidv7()`),
  objectKey: text('object_key').notNull().unique(),
  /** Safe to put in HTML and in a header: the API reduces it to [A-Za-z0-9_.-]. */
  filename: text('filename').notNull(),
  contentType: text('content_type').notNull(),
  width: integer('width').notNull(),
  height: integer('height').notNull(),
  uploaderUid: text('uploader_uid').notNull(),
  createdAt,
  updatedAt,
}, (t) => [
  check('images_filename_check', sql`${t.filename} ~ '^[A-Za-z0-9_.-]{1,200}$'`),
  check('images_content_type_check', sql`${t.contentType} IN ('image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp')`),
  check('images_size_check', sql`${t.width} > 0 AND ${t.height} > 0`),
]);

/** Shared project settings ONLY. How one person looks at a project belongs in `user_profiles`. */
export const workspaces = pgTable('workspaces', {
  /** A lowercase UUID: it is also the live document's id. */
  id: uuid('id').primaryKey().default(sql`uuidv7()`),
  name: text('name').notNull(),
  imageId: uuid('image_id').references(() => images.id, { onDelete: 'restrict' }),
  mapsW: integer('maps_w').notNull(),
  mapsH: integer('maps_h').notNull(),
  fit: text('fit', { enum: ['contain', 'cover', 'stretch'] }).notNull(),
  algo: text('algo', { enum: ['fs', 'ordered', 'none'] }).notNull(),
  startX: integer('start_x').notNull(),
  startY: integer('start_y').notNull(),
  colSize: doublePrecision('col_size').notNull(),
  /** Materials priority, by map colour id. */
  prefs: jsonb('prefs').$type<Record<string, MaterialPref>>().notNull().default({}),
  /** "mx,my" maps finished, and maps not being painted. */
  done: jsonb('done').$type<string[]>().notNull().default([]),
  skip: jsonb('skip').$type<string[]>().notNull().default([]),
  /** Goes up by one with every update. A write must name the revision it was based on. */
  revision: integer('revision').notNull().default(1),
  /** Null for a migrated workspace whose owner has no account here; only an admin can delete it. */
  ownerUid: text('owner_uid'),
  createdAt,
  updatedAt,
}, (t) => [
  index('workspaces_image_id_idx').on(t.imageId),
  check('workspaces_name_check', sql`char_length(${t.name}) BETWEEN 1 AND 200`),
  check('workspaces_maps_check', sql`${t.mapsW} BETWEEN 1 AND 32 AND ${t.mapsH} BETWEEN 1 AND 32`),
  check('workspaces_fit_check', sql`${t.fit} IN ('contain', 'cover', 'stretch')`),
  check('workspaces_algo_check', sql`${t.algo} IN ('fs', 'ordered', 'none')`),
  check('workspaces_col_size_check', sql`${t.colSize} > 0 AND ${t.colSize} <= 10`),
  check('workspaces_json_check', sql`jsonb_typeof(${t.prefs}) = 'object' AND jsonb_typeof(${t.done}) = 'array' AND jsonb_typeof(${t.skip}) = 'array'`),
  check('workspaces_revision_check', sql`${t.revision} > 0`),
]);

const isOwnProfile = sql`uid = NULLIF(current_setting('app.uid', true), '')`;

/** One person's UI settings. Row-level security limits every statement to the caller's own row. */
export const userProfiles = pgTable('user_profiles', {
  uid: text('uid').primaryKey(),
  displayName: text('display_name'),
  cursorColor: text('cursor_color'),
  /** Y level for /tp commands. */
  tpY: integer('tp_y'),
  /** By workspace id. */
  bookmarks: jsonb('bookmarks').$type<Record<string, Column>>().notNull().default({}),
  /** Zoom, pan and selected column, by workspace id. */
  views: jsonb('views').$type<Record<string, SavedView>>().notNull().default({}),
  createdAt,
  updatedAt,
}, (t) => [
  check('user_profiles_cursor_color_check', sql`${t.cursorColor} ~ '^#[0-9a-f]{6}$'`),
  check('user_profiles_json_check', sql`jsonb_typeof(${t.bookmarks}) = 'object' AND jsonb_typeof(${t.views}) = 'object'`),
  pgPolicy('user_profiles_own_row', { for: 'all', using: isOwnProfile, withCheck: isOwnProfile }),
]);

/**
 * Who may write, and who may change this list. Checked on every request that needs it; roles never go
 * in Firebase custom claims, which every fairground-labs app shares.
 */
export const allowedEditors = pgTable('allowed_editors', {
  /** An email address or `github:<numeric id>`, as `normalizePrincipal` (src/principal.ts) returns it. */
  principal: text('principal').primaryKey(),
  role: text('role', { enum: ['editor', 'admin'] }).notNull(),
  /** The Firebase uid this person last used the API with, so that removing them can end their live sessions. */
  uid: text('uid'),
  note: text('note'),
  createdAt,
  updatedAt,
}, (t) => [
  // Printable ASCII only: [!-?A-~] is all of it but the space and "@".
  check('allowed_editors_principal_check', sql`(${t.principal} ~ '^[!-?A-~]+@[!-?A-~]+$' AND char_length(${t.principal}) <= 254 AND ${t.principal} = lower(${t.principal})) OR ${t.principal} ~ '^github:[1-9][0-9]{0,19}$'`),
  check('allowed_editors_role_check', sql`${t.role} IN ('editor', 'admin')`),
  check('allowed_editors_uid_check', sql`${t.uid} <> ''`),
  check('allowed_editors_note_check', sql`char_length(${t.note}) <= 500`),
]);
