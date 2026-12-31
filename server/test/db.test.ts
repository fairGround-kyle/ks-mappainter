import { releaseStatus } from '@fairground-co/db-kit';
import { upgrade, reopen, verify } from '@fairground-co/db-kit/migrate';
import { createRlsHarness } from '@fairground-co/db-kit/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { releaseConfig as config, serverRelease } from '../src/db/release.ts';
import { createStore } from '../src/store.ts';
import { createMigratedDatabase, createScratchDatabase, startApp, type ScratchDatabase } from './support.ts';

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
