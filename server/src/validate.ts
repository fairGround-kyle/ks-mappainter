import { z } from 'zod';
import { HttpError } from './http.ts';

const uuid = z.string().regex(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, 'must be a lowercase UUID');
const int32 = z.int32();
/** PostgreSQL cannot store a NUL character, nor half a surrogate pair in JSON. */
const text = z.string().refine((s) => !s.includes('\0') && s.isWellFormed(), 'has a character that cannot be stored');
const blocks = z.array(text.min(1).max(100)).max(200);
const mapKeys = z.array(z.string().regex(/^\d{1,2},\d{1,2}$/)).max(32 * 32);
const entries = <T extends z.ZodType>(key: z.ZodType<string, string>, value: T) =>
  z.record(key, value).refine((r) => Object.keys(r).length <= 500, 'has more than 500 entries');

/** Strict, so a client that sends UI settings with a workspace is told, not silently obeyed. */
const project = z.strictObject({
  name: text.trim().min(1).max(200),
  imageId: uuid.nullable(),
  mapsW: z.int().min(1).max(32),
  mapsH: z.int().min(1).max(32),
  fit: z.enum(['contain', 'cover', 'stretch']),
  algo: z.enum(['fs', 'ordered', 'none']),
  startX: int32,
  startY: int32,
  colSize: z.number().positive().max(10),
  prefs: entries(z.string().regex(/^\d{1,3}$/), z.strictObject({ order: blocks.optional(), excl: blocks.optional() })),
  done: mapKeys,
  skip: mapKeys,
});
export type ProjectInput = z.infer<typeof project>;

export const createWorkspaceBody = project.extend({ id: uuid.optional() });
export const updateWorkspaceBody = project.extend({ revision: int32.positive().optional() });

const column = z.strictObject({ x: int32, y: int32 });
const workspaceKey = z.string().regex(/^[\w-]{1,64}$/);
const view = z.strictObject({
  zoom: z.number().positive().max(1000).optional(),
  panX: z.number().optional(),
  panY: z.number().optional(),
  sel: column.nullable().optional(),
});

/** The whole profile: a PUT replaces all of it. */
export const profileBody = z.strictObject({
  /** Blank means not set. */
  displayName: text.trim().max(80).transform((s) => s || null).nullable(),
  cursorColor: z.string().toLowerCase().regex(/^#[0-9a-f]{6}$/).nullable(),
  tpY: z.int().min(-10_000).max(10_000).nullable(),
  bookmarks: entries(workspaceKey, column),
  views: entries(workspaceKey, view),
});
export type Profile = z.infer<typeof profileBody>;

const { displayName, cursorColor, tpY } = profileBody.shape;
/** Only what changed. In `bookmarks` and `views`, null removes that workspace's entry. */
export const profilePatchBody = z.strictObject({
  displayName: displayName.optional(),
  cursorColor: cursorColor.optional(),
  tpY: tpY.optional(),
  bookmarks: entries(workspaceKey, column.nullable()).optional(),
  views: entries(workspaceKey, view.nullable()).optional(),
});
export type ProfilePatch = z.infer<typeof profilePatchBody>;

/** One person on the allowlist. Their email address is in the path. */
export const editorBody = z.strictObject({
  role: z.enum(['editor', 'admin']),
  note: text.trim().max(500).transform((s) => s || null).nullable().optional(),
});
export type EditorInput = z.infer<typeof editorBody>;

export function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issues = result.error.issues.slice(0, 20).map((i) => ({ path: i.path.join('.'), message: i.message }));
  throw new HttpError(422, 'invalid_body', 'The body is not valid.', { issues });
}

export const isUuid = (value: string) => uuid.safeParse(value).success;
