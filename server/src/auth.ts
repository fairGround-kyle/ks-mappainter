import { HttpError } from './http.ts';

/** The part of a verified Firebase ID token this API reads. */
export interface DecodedToken {
  uid: string;
  firebase: { sign_in_provider: string; tenant?: string | undefined };
}

/** What this API uses of `firebase-admin/auth`, so tests can stand in for Google. */
export interface AuthService {
  verifyIdToken(token: string): Promise<DecodedToken>;
  createCustomToken(uid: string, claims: object): Promise<string>;
}

export interface User { uid: string; canWrite: boolean }

/**
 * Who may write. The user pool is shared by every fairground-labs app, so any other way of
 * signing in, including another app's custom token, is read-only here.
 */
const WRITERS = new Set(['google.com', 'github.com']);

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
  return { uid: decoded.uid, canWrite: WRITERS.has(decoded.firebase.sign_in_provider) };
}

export function requireUser(user: User | null): User {
  if (!user) throw new HttpError(401, 'sign_in_required', 'Sign in first.');
  return user;
}

export function requireWriter(user: User | null): User {
  if (!requireUser(user).canWrite) throw new HttpError(403, 'read_only', 'Guests are read-only. Sign in with Google or GitHub.');
  return user!;
}
