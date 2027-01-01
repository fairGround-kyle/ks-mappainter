import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Queryable, ServerRelease } from '@fairground-co/db-kit';
import type { ReleaseConfig, ReleaseStep } from '@fairground-co/db-kit/migrate';
import { normalizeEmail } from '../email.ts';
import { normalizePrincipal } from '../principal.ts';
import { backupFromEnv } from './backup.ts';

type Choices = Readonly<Record<string, unknown>>;

/** An optional choice that lists people, each in the form they are stored in. */
function people(choices: Choices, name: string, what: string, normalize: (entry: unknown) => string | null): string[] {
  const list = choices[name];
  if (list === undefined) return [];
  if (!Array.isArray(list)) throw new Error(`choices.${name} must be a list; each entry must be ${what}`);
  return [...new Set(list.map((entry, i) => {
    const principal = normalize(entry);
    if (!principal) throw new Error(`choices.${name}[${i}] is not ${what}`);
    return principal;
  }))];
}

/** `initialAdmins`: the first admins of the allowlist, by email address. */
const initialAdmins = (choices: Choices) => people(choices, 'initialAdmins', 'an email address', normalizeEmail);

/** `initialGithubAdmins`: more admins, by GitHub user id, for when the list learns to hold those. */
const initialGithubAdmins = (choices: Choices) => people(choices, 'initialGithubAdmins', 'github:<numeric user id>', (entry) => {
  const principal = normalizePrincipal(entry);
  return principal?.includes('@') ? null : principal;
});

/** The API never stored an address with other characters, but the table allowed one. Say so before closing. */
async function refuseNonAsciiEditors(tx: Queryable): Promise<void> {
  const { rows: [table] } = await tx.query("SELECT to_regclass('public.allowed_editors') IS NOT NULL AS made");
  if (!table?.made) return;
  const { rows } = await tx.query("SELECT email FROM public.allowed_editors WHERE email !~ '^[!-?A-~]+@[!-?A-~]+$' ORDER BY email");
  if (rows.length) throw new Error(`allowed_editors has addresses that are not plain ASCII; correct or remove them first: ${rows.map((r) => JSON.stringify(r.email)).join(', ')}`);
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
  {
    release: '2026-12-31.3',
    migrations: ['0002_github_allowlist'],
    notes: 'GitHub user ids on the editor allowlist',
    async preflight(tx, choices) {
      initialGithubAdmins(choices);
      await refuseNonAsciiEditors(tx);
    },
    async backfill(tx: Queryable, choices) {
      for (const principal of initialGithubAdmins(choices)) {
        await tx.query("INSERT INTO public.allowed_editors (principal, role, note) VALUES ($1, 'admin', 'Added when GitHub IDs were allowed') ON CONFLICT DO NOTHING", [principal]);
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
