import { releaseStatus } from '@fairground-co/db-kit';
import { upgrade, reopen, verify } from '@fairground-co/db-kit/migrate';
import { createRlsHarness } from '@fairground-co/db-kit/testing';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { backupFromEnv } from '../src/db/backup.ts';
import { serverRelease } from '../src/db/release.ts';
import { createStore } from '../src/store.ts';
import { createMigratedDatabase, createScratchDatabase, releaseConfig as config, startApp, type ScratchDatabase } from './support.ts';

describe('migrations', () => {
  it('install on an empty PostgreSQL 18 database, which stays closed to the API until reopen', async () => {
    const db = await createScratchDatabase();
    const app = await startApp({ pool: db.apiPool });
    try {
      const { rows } = await db.admin.query<{ v: string }>("SELECT current_setting('server_version_num') AS v");
      expect(Math.floor(Number(rows[0]!.v) / 10_000)).toBe(18);
      expect((await app.call('GET', '/api/health')).body).toMatchObject({ ok: false, database: { status: 'no_valid_record' } });

      await db.asMigrator((c) => upgrade(c, config));
      expect(await releaseStatus(db.apiPool, serverRelease)).toMatchObject({ status: 'upgrading' });
      expect(await app.call('GET', '/api/health')).toMatchObject({ status: 503, body: { ok: false } });
      expect(await app.call('GET', '/api/workspaces')).toMatchObject({ status: 503, body: { error: 'database_not_ready' } });
      expect((await app.call('GET', '/api/version')).status).toBe(200);

      await db.asMigrator((c) => reopen(c, config));
      expect(await app.call('GET', '/api/health')).toMatchObject({ status: 200, body: { ok: true, database: { status: 'ready' } } });
      await db.asMigrator((c) => verify(c, config));
    } finally {
      await app.close();
      await db.drop();
    }
  });
});

describe('upgrading a database in use from 0000_init to 0001_allowlist', () => {
  const [first, second] = config.releases.map((r) => r.release);
  const choices = { initialAdmins: ['Kit@Example.com', 'kit@example.com'] };
  let db: ScratchDatabase;
  beforeAll(async () => {
    db = await createScratchDatabase();
    await db.asMigrator(async (c) => { await upgrade(c, config, { to: first! }); await reopen(c, config); });
    await db.admin.query("INSERT INTO workspaces (name, maps_w, maps_h, fit, algo, start_x, start_y, col_size) VALUES ('Old', 1, 1, 'cover', 'fs', 0, 0, 1)");
  });
  afterAll(() => db?.drop());

  it('is refused, with nothing changed, when no backup is configured or a choice is wrong', async () => {
    await expect(db.asMigrator((c) => upgrade(c, config))).rejects.toThrow(/backup hook/);
    const backup = vi.fn(() => 'never');
    for (const initialAdmins of ['kit@example.com', ['kit'], [7], ['\u212Ait@example.com']]) {
      await expect(db.asMigrator((c) => upgrade(c, { ...config, backup }, { choices: { initialAdmins } }))).rejects.toThrow(/initialAdmins/);
    }
    expect(backup).not.toHaveBeenCalled();
    const { rows } = await db.admin.query('SELECT schema_release, state FROM db_kit.release_record');
    expect(rows).toEqual([{ schema_release: first, state: 'open' }]);
  });

  it('stays closed when the backup fails, then keeps the data and adds the first admins', async () => {
    const failing = { ...config, backup: () => Promise.reject(new Error('disk full')) };
    await expect(db.asMigrator((c) => upgrade(c, failing))).rejects.toThrow('disk full');
    expect((await db.admin.query("SELECT to_regclass('allowed_editors') AS t")).rows).toEqual([{ t: null }]);

    const backup = vi.fn(async () => {
      expect((await db.admin.query('SELECT state FROM db_kit.release_record')).rows).toEqual([{ state: 'upgrading' }]);
      return 'backup-1';
    });
    const result = await db.asMigrator((c) => upgrade(c, { ...config, backup }, { choices }));
    expect(result).toMatchObject({ backupId: 'backup-1', appliedMigrations: ['0001_allowlist'], toRelease: second });
    expect(backup).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ product: 'mappainter', schemaRelease: first, targetRelease: second }));

    await db.asMigrator(async (c) => { await reopen(c, config); await verify(c, config); });
    expect(await releaseStatus(db.apiPool, serverRelease)).toMatchObject({ status: 'ready' });
    const store = createStore(db.apiPool);
    expect(await store.listWorkspaces()).toMatchObject([{ name: 'Old' }]);
    expect(await store.listEditors()).toMatchObject([{ email: 'kit@example.com', role: 'admin', uid: null }]);
  });

  it('gives the API the list to change, the read-only role to read, and the pipeline nothing', async () => {
    const { rows } = await db.admin.query(`
      SELECT split_part(grantee, '_', 5) AS role, string_agg(privilege_type, ',' ORDER BY privilege_type) AS may
      FROM information_schema.role_table_grants WHERE table_name = 'allowed_editors' AND grantee NOT LIKE '%migrator' GROUP BY 1 ORDER BY 1`);
    expect(rows).toEqual([{ role: 'api', may: 'DELETE,INSERT,SELECT,UPDATE' }, { role: 'ro', may: 'SELECT' }]);
  });

  it('accepts only a lowercase address and a known role', async () => {
    const add = (email: string, role = 'editor') => db.apiPool.query('INSERT INTO allowed_editors (email, role) VALUES ($1, $2)', [email, role]);
    for (const bad of ['', ' ', 'Kit2@example.com', 'kit2', '@', 'a b@example.com', ' kit2@example.com']) {
      await expect(add(bad), bad).rejects.toMatchObject({ code: '23514' });
    }
    await expect(add('kit2@example.com', 'owner')).rejects.toMatchObject({ code: '23514' });
  });
});

describe('the configured backup', () => {
  const context = { product: 'mappainter', database: 'mp', schemaRelease: '2026-12-31', targetRelease: '2026-12-31.2', drainedAt: new Date(0) };

  it('is absent unless the environment names one, and only one', () => {
    expect(backupFromEnv({ DATABASE_URL: 'postgres:///mp' })).toBeUndefined();
    expect(() => backupFromEnv({ BACKUP_DIR: '/tmp', BACKUP_COMMAND: 'true', DATABASE_URL: 'x' })).toThrow(/not both/);
    expect(() => backupFromEnv({ BACKUP_DIR: '/tmp' })).toThrow(/DATABASE_URL/);
  });

  it('runs a command and takes its last line as the id', async () => {
    const run = (command: string) => backupFromEnv({ PATH: process.env.PATH, BACKUP_COMMAND: command })!(context);
    expect(await run('echo working; echo "$BACKUP_DATABASE@$BACKUP_SCHEMA_RELEASE@$BACKUP_DRAINED_AT"')).toBe('mp@2026-12-31@1970-01-01T00:00:00.000Z');
    expect(await run('true')).toBe(''); // db-kit refuses a blank id
    await expect(run('echo id; exit 3')).rejects.toThrow('BACKUP_COMMAND failed (3)');
  });

  it.each(['pg_dump', 'pg_restore'])('leaves no file behind when %s fails', async (failing) => {
    const bin = await mkdtemp(join(tmpdir(), 'mp-bin-'));
    const directory = await mkdtemp(join(tmpdir(), 'mp-backup-'));
    try {
      // Stand-ins: pg_dump writes part of a file before either of them fails.
      const dump = 'for a; do case $a in --file=*) echo partial > "${a#--file=}";; esac; done';
      await writeFile(join(bin, 'pg_dump'), `#!/bin/sh\n${dump}\nexit ${failing === 'pg_dump' ? 1 : 0}\n`, { mode: 0o700 });
      await writeFile(join(bin, 'pg_restore'), `#!/bin/sh\nexit ${failing === 'pg_restore' ? 1 : 0}\n`, { mode: 0o700 });
      const backup = backupFromEnv({ PATH: `${bin}:/usr/bin:/bin`, DATABASE_URL: 'postgres:///mp', BACKUP_DIR: directory })!;
      await expect(backup(context)).rejects.toThrow(`${failing}${failing === 'pg_restore' ? ' --list' : ''} failed (1)`);
      expect(await readdir(directory)).toEqual([]);
    } finally {
      await rm(bin, { recursive: true });
      await rm(directory, { recursive: true });
    }
  });

  it('dumps a real database as its migrator while it is closed', async () => {
    const db = await createScratchDatabase();
    const directory = await mkdtemp(join(tmpdir(), 'mp-backup-'));
    try {
      await db.asMigrator(async (c) => { await upgrade(c, config, { to: config.releases[0]!.release }); await reopen(c, config); });
      await db.admin.query("INSERT INTO user_profiles (uid) VALUES ('alex')"); // row-level security must not hide it
      const backup = backupFromEnv({ ...process.env, DATABASE_URL: db.url, BACKUP_DIR: directory })!;
      const { backupId } = await db.asMigrator((c) => upgrade(c, { ...config, backup }));
      const [, file] = /^(\S+\.dump) \(\d+ bytes, sha256 [0-9a-f]{64}\)$/.exec(backupId!)!;
      expect((await readFile(file!)).subarray(0, 5).toString()).toBe('PGDMP');
      expect((await stat(file!)).mode & 0o777).toBe(0o600);
    } finally {
      await rm(directory, { recursive: true });
      await db.drop();
    }
  });
});

describe('user_profiles row-level security', () => {
  let db: ScratchDatabase;
  const profile = { displayName: 'Alex', cursorColor: '#51cf66', tpY: 80, bookmarks: {}, views: {} };
  beforeAll(async () => {
    db = await createMigratedDatabase();
    const store = createStore(db.apiPool);
    await store.putProfile('alex', profile);
    await store.putProfile('sam', { ...profile, displayName: 'Sam' });
  });
  afterAll(() => db?.drop());

  const as = (uid: string) => ({ 'app.uid': uid });

  it('hides other people’s rows, and it is the policy that does it', async () => {
    const rls = createRlsHarness({ pool: db.admin, role: db.api });
    await rls.expectGuardHolds({
      table: 'user_profiles', policy: 'user_profiles_own_row', context: as('alex'),
      probe: { text: 'SELECT uid FROM user_profiles WHERE uid <> $1', values: ['alex'] },
    });
  });

  it('refuses to change, delete, take over or create another person’s row', async () => {
    const rls = createRlsHarness({ pool: db.admin, role: db.api });
    const run = (text: string) => rls.asRole(as('alex'), (tx) => tx.query(text));
    expect((await run("UPDATE user_profiles SET display_name = 'x' WHERE uid = 'sam'")).rowCount).toBe(0);
    expect((await run("DELETE FROM user_profiles WHERE uid = 'sam'")).rowCount).toBe(0);
    await expect(run("UPDATE user_profiles SET uid = 'kit' WHERE uid = 'alex'")).rejects.toMatchObject({ code: '42501' });
    await expect(run("INSERT INTO user_profiles (uid) VALUES ('kit')")).rejects.toMatchObject({ code: '42501' });
    expect((await rls.asRole({}, (tx) => tx.query('SELECT 1 FROM user_profiles'))).rowCount).toBe(0);
  });

  it('keeps no UI setting in workspaces', async () => {
    const { rows } = await db.admin.query("SELECT column_name AS c FROM information_schema.columns WHERE table_name = 'workspaces'");
    expect(rows.map((r) => r.c).sort()).toEqual(['algo', 'col_size', 'created_at', 'done', 'fit', 'id', 'image_id', 'maps_h', 'maps_w',
      'name', 'owner_uid', 'prefs', 'revision', 'skip', 'start_x', 'start_y', 'updated_at']);
  });
});
