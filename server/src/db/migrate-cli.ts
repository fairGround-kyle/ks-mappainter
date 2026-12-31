/*
 * node dist/migrate.js <plan|upgrade|verify|reopen> [--quit-proxy=http://127.0.0.1:9091/quitquitquit]
 *
 * Connects with DATABASE_URL and works as <db>_migrator. `upgrade` leaves the database closed to
 * the API; run `reopen` when the new API revision is ready.
 */
import { executeReleaseCommand, formatMigrationFailure, parseReleaseArgs, runMigrations } from '@fairground-co/db-kit/migrate';
import pg from 'pg';
import { releaseConfig } from './release.ts';

try {
  const parsed = parseReleaseArgs(process.argv.slice(2));
  await runMigrations({
    argv: parsed.quitProxyUrl ? [`--quit-proxy=${parsed.quitProxyUrl}`] : [],
    runMigrate: async (client) => {
      const { rows } = await client.query<{ database: string }>('SELECT current_database() AS database');
      await client.query(`SET ROLE ${pg.escapeIdentifier(`${rows[0]!.database}_migrator`)}`);
      console.log(JSON.stringify(await executeReleaseCommand(client, releaseConfig(), parsed)));
    },
  });
} catch (error) {
  console.error(JSON.stringify(formatMigrationFailure(error)));
  process.exitCode = 1;
}
