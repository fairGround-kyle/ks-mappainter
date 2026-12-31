/*
 * The backup db-kit requires before it upgrades a database that is in use. It is chosen by the
 * environment of `node dist/migrate.js upgrade`:
 *
 * BACKUP_DIR      write a `pg_dump` (version 18 or later, on PATH) of DATABASE_URL to this directory
 * BACKUP_COMMAND  run this shell command instead. It must start a new backup, wait until that
 *                 completes, and print the backup's id as its last line
 *
 * With neither there is no hook, and db-kit refuses the upgrade before it changes anything.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import type { BackupContext, BackupHook } from '@fairground-co/db-kit/migrate';

const execute = promisify(execFile);
type Env = Readonly<Record<string, string | undefined>>;

export function backupFromEnv(env: Env): BackupHook | undefined {
  const { BACKUP_DIR: directory, BACKUP_COMMAND: command, DATABASE_URL: url } = env;
  if (directory && command) throw new Error('set BACKUP_DIR or BACKUP_COMMAND, not both');
  if (command) return (context) => runCommand(command, context, env);
  if (directory) {
    if (!url) throw new Error('BACKUP_DIR needs DATABASE_URL');
    return (context) => dump(url, resolve(directory), context, env);
  }
  return undefined;
}

/** Runs one program. Its arguments stay out of the error, which is logged. */
async function run(what: string, file: string, args: string[], env: Env): Promise<string> {
  try {
    return (await execute(file, args, { env, maxBuffer: 16 * 1024 * 1024 })).stdout;
  } catch (error) {
    const { code, stderr } = error as { code?: unknown; stderr?: string };
    if (stderr) console.error(stderr.trim());
    throw new Error(`${what} failed (${String(code)}); the database is still closed`);
  }
}

async function runCommand(command: string, context: BackupContext, env: Env): Promise<string> {
  const out = await run('BACKUP_COMMAND', '/bin/sh', ['-c', command], {
    ...env,
    BACKUP_DATABASE: context.database,
    BACKUP_SCHEMA_RELEASE: context.schemaRelease,
    BACKUP_DRAINED_AT: context.drainedAt.toISOString(),
  });
  // Blank when it printed nothing, which db-kit refuses.
  return out.trim().split('\n').at(-1)!.trim();
}

async function dump(url: string, directory: string, { database, schemaRelease }: BackupContext, env: Env): Promise<string> {
  // The password goes in the environment: other users of the machine can read a command line.
  const connection = new URL(url);
  const password = decodeURIComponent(connection.password);
  if (password) connection.password = '';
  const file = join(directory, `${database}-${schemaRelease}-${new Date().toISOString().replace(/[:.]/g, '')}.dump`);
  await writeFile(file, '', { flag: 'wx', mode: 0o600 });
  try {
    // The migrator owns every table, so row-level security hides nothing from the dump.
    await run('pg_dump', 'pg_dump', ['--format=custom', `--role=${database}_migrator`, `--file=${file}`, `--dbname=${connection.href}`],
      { ...env, ...(password && { PGPASSWORD: password }) });
    await run('pg_restore --list', 'pg_restore', ['--list', file], env); // it is a complete archive
  } catch (error) {
    await rm(file, { force: true }).catch(() => {}); // empty or partial: not a backup
    throw error;
  }
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return `${file} (${(await stat(file)).size} bytes, sha256 ${hash.digest('hex')})`;
}
