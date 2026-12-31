import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Queryable, ServerRelease } from '@fairground-co/db-kit';
import type { ReleaseConfig, ReleaseStep } from '@fairground-co/db-kit/migrate';
import { normalizeEmail } from '../email.ts';
import { backupFromEnv } from './backup.ts';

/** The optional `initialAdmins` choice: the first admins of the allowlist, by email address. */
function initialAdmins({ initialAdmins: list }: Readonly<Record<string, unknown>>): string[] {
  if (list === undefined) return [];
  if (!Array.isArray(list)) throw new Error('choices.initialAdmins must be a list of email addresses');
  return [...new Set(list.map((entry, i) => {
    const email = normalizeEmail(entry);
    if (!email) throw new Error(`choices.initialAdmins[${i}] is not an email address`);
    return email;
  }))];
}

/** Every schema release, oldest first. Add a step here with each new migration. */
const steps: ReleaseStep[] = [
  { release: '2026-12-31', migrations: ['0000_init'], notes: 'Workspaces, images and user profiles' },
  {
    release: '2026-12-31.2',
    migrations: ['0001_allowlist'],
    notes: 'The editor allowlist',
    preflight: (_tx, choices) => { initialAdmins(choices); },
    async backfill(tx: Queryable, choices) {
      for (const email of initialAdmins(choices)) {
        await tx.query("INSERT INTO public.allowed_editors (email, role, note) VALUES ($1, 'admin', 'Added when the list was created')", [email]);
      }
    },
  },
];

/** What the running API requires of the database. */
export const serverRelease: ServerRelease = {
  product: 'mappainter',
  schemaRelease: steps.at(-1)!.release,
  releases: steps.map((s) => s.release),
};

/** `dist/drizzle/` beside the bundled command, else `server/drizzle/` when run from this source file. */
const bundled = fileURLToPath(new URL('./drizzle', import.meta.url));
const migrationsFolder = existsSync(bundled) ? bundled : fileURLToPath(new URL('../../drizzle', import.meta.url));

export function createReleaseConfig(env: Readonly<Record<string, string | undefined>>): ReleaseConfig {
  const backup = backupFromEnv(env);
  return {
    product: serverRelease.product,
    migrationsFolder,
    releases: steps,
    ...(backup && { backup }), // without one, db-kit refuses to upgrade a database in use
  };
}
