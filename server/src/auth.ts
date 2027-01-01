import { normalizeEmail } from './email.ts';
import { HttpError } from './http.ts';
import { githubPrincipal } from './principal.ts';

/** The part of a verified Firebase ID token this API reads. */
export interface DecodedToken {
  uid: string;
  email?: string | undefined;
  email_verified?: boolean | undefined;
  /** `identities` lists the ids of every linked provider, by provider, whichever one was used this time. */
  firebase: { sign_in_provider: string; tenant?: string | undefined; identities?: Record<string, unknown> | undefined };
}

/** What this API uses of `firebase-admin/auth`, so tests can stand in for Google. */
export interface AuthService {
  verifyIdToken(token: string): Promise<DecodedToken>;
  createCustomToken(uid: string, claims: object): Promise<string>;
}

/** Who is calling, from their token alone. What they may do is `Access`. */
export interface User {
  uid: string;
  isGuest: boolean;
  /** Signed in with a provider in `EDITOR_PROVIDERS`. */
  mayBeEditor: boolean;
  /** To look up in the allowlist. Null unless the provider is one of those and has verified it. */
  email: string | null;
  /** `github:<numeric id>`, also to look up. Null unless this sign-in was with GitHub. */
  githubId: string | null;
}

/** Every allowlist entry that would let this person in. */
export const principalsOf = ({ email, githubId }: Pick<User, 'email' | 'githubId'>): string[] =>
  [email, githubId].filter((p) => p !== null);

export type Role = 'editor' | 'admin';
/** What a caller may do here, read from the allowlist on every request that depends on it. */
export interface Access { role: Role | null; canWrite: boolean; isAdmin: boolean }
export const accessOf = (role: Role | null): Access => ({ role, canWrite: role !== null, isAdmin: role === 'admin' });

/**
 * How an editor may sign in. The user pool is shared by every fairground-labs app, so any other way
 * of signing in, including another app's custom token, is never matched to the allowlist.
 */
const EDITOR_PROVIDERS = new Set(['google.com', 'github.com']);

/** The GitHub user id that Firebase vouches for. Its format is one id in a list; anything else is not trusted. */
function githubIdOf({ sign_in_provider: provider, identities }: DecodedToken['firebase']): string | null {
  const ids = provider === 'github.com' ? identities?.['github.com'] : undefined;
  return Array.isArray(ids) && ids.length === 1 ? githubPrincipal(ids[0]) : null;
}

/** Codes that blame the token. Anything else is a fault of ours, not a sign-out. */
const BAD_TOKEN = new Set(['auth/argument-error', 'auth/id-token-expired', 'auth/id-token-revoked', 'auth/invalid-id-token', 'auth/user-disabled']);

/**
 * How the SDK's message starts when it could not download Google's signing keys. It uses the code of
 * a forged token for that too. Match only the start: later on, a message can quote the token itself.
 */
const KEYS_UNAVAILABLE = /^Error (?:fetching public keys|while making requests?:|fetching Json Web Keys:)/;

/** Null without a token. A token that is not valid is refused, never treated as a guest. */
export async function authenticate(auth: AuthService, authorization: string | undefined): Promise<User | null> {
  if (!authorization) return null;
  const token = /^Bearer\s+(\S+)$/i.exec(authorization)?.[1];
  const refuse = (cause?: unknown) => new HttpError(401, 'invalid_token', 'Sign in again.', {}, { cause });
  if (!token) throw refuse();
  let decoded: DecodedToken;
  try {
    decoded = await auth.verifyIdToken(token);
  } catch (error) {
    const { code, message } = error as { code?: string; message?: string };
    if (code && BAD_TOKEN.has(code) && !KEYS_UNAVAILABLE.test(message ?? '')) throw refuse(error);
    throw new HttpError(503, 'auth_unavailable', 'Sign-in cannot be checked now. Try again later.', {}, { cause: error });
  }
  // A user of an Identity Platform tenant is not one of the project's own.
  if (decoded.firebase.tenant !== undefined) throw refuse();
  const provider = decoded.firebase.sign_in_provider;
  const mayBeEditor = EDITOR_PROVIDERS.has(provider);
  return {
    uid: decoded.uid,
    isGuest: provider === 'anonymous',
    mayBeEditor,
    email: mayBeEditor && decoded.email_verified === true ? normalizeEmail(decoded.email) : null,
    githubId: githubIdOf(decoded.firebase),
  };
}

export function requireUser(user: User | null): User {
  if (!user) throw new HttpError(401, 'sign_in_required', 'Sign in first.');
  return user;
}

export type ViewOnlyReason = 'unverified_email' | 'not_listed';
/** Why someone signed in, and not a guest, is not matched to the allowlist. */
export const viewOnlyReason = (user: User): ViewOnlyReason => (user.mayBeEditor && !user.email ? 'unverified_email' : 'not_listed');

/** The refusal for someone signed in who may not write. */
export function notAnEditor(user: User): HttpError {
  if (user.isGuest) return new HttpError(403, 'read_only', 'Guests are read-only. Sign in with Google or GitHub.');
  const why = user.githubId
    ? `its GitHub ID (${user.githubId}) is not on the editor list. Sign in with Google, or ask an admin to add that ID.`
    : viewOnlyReason(user) === 'unverified_email'
      ? 'its email address is not verified, so it cannot be matched to the editor list.'
      : 'it is not on the editor list. Ask an admin to add it.';
  return new HttpError(403, 'not_allowed', `This account is view-only: ${why}`);
}
