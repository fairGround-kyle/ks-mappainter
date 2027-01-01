import { normalizeEmail } from './email.ts';

/** GitHub's numeric user id. A login is no substitute: it can be renamed, then taken by someone else. */
const GITHUB_ID = /^[1-9]\d{0,19}$/;

/** `github:<id>`, or null when `id` is not the string form of a GitHub user id. */
export function githubPrincipal(id: unknown): string | null {
  return typeof id === 'string' && GITHUB_ID.test(id) ? `github:${id}` : null;
}

/**
 * The form an allowlist entry is stored and compared in: an email address, or `github:<numeric id>`.
 * Null when it is neither. The two cannot be confused, because only an address has an "@".
 */
export function normalizePrincipal(value: unknown): string | null {
  const github = typeof value === 'string' ? /^github:(\d+)$/i.exec(value.trim()) : null;
  return github ? githubPrincipal(github[1]) : normalizeEmail(value);
}
