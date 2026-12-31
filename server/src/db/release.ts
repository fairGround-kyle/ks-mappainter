import { fileURLToPath } from 'node:url';
import type { ServerRelease } from '@fairground-co/db-kit';
import type { ReleaseConfig } from '@fairground-co/db-kit/migrate';

/** Every schema release, oldest first. Add a step here with each new migration. */
const steps = [
  { release: '2026-12-31', migrations: ['0000_init'], notes: 'Workspaces, images and user profiles' },
];

/** What the running API requires of the database. */
export const serverRelease: ServerRelease = {
  product: 'mappainter',
  schemaRelease: steps.at(-1)!.release,
  releases: steps.map((s) => s.release),
};

/** The folder is `drizzle/` in the source tree and `dist/drizzle/` in the image. */
export const releaseConfig = (migrationsFolder = fileURLToPath(new URL('./drizzle', import.meta.url))): ReleaseConfig => ({
  product: serverRelease.product,
  migrationsFolder,
  releases: steps,
  // No `backup` hook yet: the first install needs none, and db-kit refuses any later upgrade
  // without one. The release that adds a second migration must add it.
});
