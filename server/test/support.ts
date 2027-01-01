import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { reopen, upgrade } from '@fairground-co/db-kit/migrate';
import { assertLocalDatabaseUrl } from '@fairground-co/db-kit/testing';
import pg from 'pg';
import { createApp, type AppOptions } from '../src/app.ts';
import type { AuthService } from '../src/auth.ts';
import { createMemoryBlobStore } from '../src/blobs.ts';
import { createReleaseConfig } from '../src/db/release.ts';

/** No backup is configured: a test that upgrades a database in use supplies its own hook. */
export const releaseConfig = createReleaseConfig({});

const SERVER_URL = process.env.DATABASE_URL ?? 'postgres:///postgres?host=/var/run/postgresql';

function databaseUrl(name: string): string {
  assertLocalDatabaseUrl(SERVER_URL);
  return SERVER_URL.replace(/^(postgres(?:ql)?:\/\/[^/]*\/)[^?]*/, `$1${name}`);
}

async function withClient<T>(connection: pg.ClientConfig, fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client(connection);
  await client.connect();
  try { return await fn(client); } finally { await client.end(); }
}

/** An empty scratch database with the roles and grants that ops db/add-app.sh gives a real one. */
export async function createScratchDatabase() {
  const name = `mp_t_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
  const [migrator, api, ro, pipeline] = ['migrator', 'api', 'ro', 'pipeline'].map((r) => `${name}_${r}`);
  await withClient({ connectionString: databaseUrl('postgres') }, async (c) => {
    for (const role of [migrator, api, ro, pipeline]) await c.query(`CREATE ROLE ${role} NOLOGIN NOBYPASSRLS`);
    await c.query(`CREATE DATABASE ${name} OWNER ${migrator}`);
  });
  const connectionString = databaseUrl(name);
  await withClient({ connectionString }, (c) => c.query(`
    REVOKE ALL ON DATABASE ${name} FROM PUBLIC;
    GRANT CONNECT, TEMPORARY ON DATABASE ${name} TO ${api}, ${ro}, ${pipeline};
    ALTER SCHEMA public OWNER TO ${migrator};
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    GRANT USAGE ON SCHEMA public TO ${api}, ${ro}, ${pipeline};
    ALTER DEFAULT PRIVILEGES FOR ROLE ${migrator} IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${api}, ${pipeline};
    ALTER DEFAULT PRIVILEGES FOR ROLE ${migrator} IN SCHEMA public GRANT SELECT ON TABLES TO ${ro};
  `));
  const admin = new pg.Pool({ connectionString, max: 2 });
  const apiPool = new pg.Pool({ connectionString, max: 3, options: `-c role=${api}` });
  return {
    api: api!, url: connectionString, admin, apiPool,
    asMigrator: <T>(fn: (client: pg.Client) => Promise<T>) => withClient({ connectionString, options: `-c role=${migrator}` }, fn),
    async drop() {
      await Promise.all([admin.end(), apiPool.end()]);
      await withClient({ connectionString: databaseUrl('postgres') }, async (c) => {
        await c.query(`DROP DATABASE ${name}`);
        for (const role of [migrator, api, ro, pipeline]) await c.query(`DROP ROLE ${role}`);
      });
    },
  };
}
export type ScratchDatabase = Awaited<ReturnType<typeof createScratchDatabase>>;

/** Everyone on the allowlist, by uid. Their addresses are `<uid>@example.com`. */
export const EDITORS = ['alex', 'sam', 'racer', 'other', 'hoarder', 'fresh'];
export const ADMIN = 'google.com:root';

export async function createMigratedDatabase(): Promise<ScratchDatabase> {
  const db = await createScratchDatabase();
  try {
    await db.asMigrator(async (c) => { await upgrade(c, releaseConfig, { choices: { initialAdmins: ['root@example.com'] } }); await reopen(c, releaseConfig); });
    await db.admin.query("INSERT INTO allowed_editors (principal, role) SELECT u || '@example.com', 'editor' FROM unnest($1::text[]) AS u", [EDITORS]);
  } catch (error) {
    await db.drop();
    throw error;
  }
  return db;
}

/**
 * Tokens are `<provider>:<uid>[:<tenant>[:<email>[:[unverified][:<linked GitHub user id>]]]]`. Without
 * an address it is `<uid>@example.com`, except for a guest, who has none.
 */
export const fakeAuth: AuthService = {
  async verifyIdToken(token) {
    if (token === 'outage') throw Object.assign(new Error('Error fetching public keys for Google certs: '), { code: 'auth/argument-error' });
    const [provider, uid, tenant, email, unverified, githubId] = token.split(':');
    if (!uid) throw Object.assign(new Error('Decoding Firebase ID token failed'), { code: 'auth/argument-error' });
    return {
      uid,
      ...(provider !== 'anonymous' && { email: email || `${uid}@example.com`, email_verified: !unverified }),
      firebase: { sign_in_provider: provider!, tenant: tenant || undefined, ...(githubId && { identities: { 'github.com': [githubId] } }) },
    };
  },
  createCustomToken: async (uid, claims) => JSON.stringify({ uid, claims }),
};

export interface Response<T = any> { status: number; headers: Headers; body: T }

export async function startApp(options: Partial<AppOptions> & Pick<AppOptions, 'pool'>) {
  const blobs = createMemoryBlobStore();
  const errors: unknown[] = [];
  const server: Server = createServer(createApp({ auth: fakeAuth, blobs, onError: (e) => errors.push(e), ...options }));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    base, blobs, errors,
    async call(method: string, path: string, { as, body, headers }: { as?: string | undefined; body?: unknown; headers?: Record<string, string> } = {}): Promise<Response> {
      const res = await fetch(base + path, {
        method,
        headers: { ...(as && { Authorization: `Bearer ${as}` }), ...headers },
        ...(body !== undefined && { body: Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body) }),
      });
      const bytes = Buffer.from(await res.arrayBuffer());
      const isJson = res.headers.get('content-type')?.startsWith('application/json');
      return { status: res.status, headers: res.headers, body: isJson ? JSON.parse(bytes.toString()) : bytes };
    },
    close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }),
  };
}

export const ALEX = 'github.com:alex', SAM = 'google.com:sam', GUEST = 'anonymous:guest1';
/** Signed in properly, but not on the allowlist. */
export const STRANGER = 'google.com:stranger';

export const project = {
  name: 'Sunset', imageId: null, mapsW: 12, mapsH: 6, fit: 'cover', algo: 'ordered', startX: -26176, startY: 6208, colSize: 1.15,
  prefs: { 1: { order: ['Slime Block', 'Grass Block'], excl: ['Grass Block'] } }, done: ['0,0', '1,0'], skip: ['2,3'],
};

/** A GitHub sign-in as Firebase reports it: the address is not verified, but the GitHub user id is known. */
export const viaGitHub = (uid: string, githubId: number) => `github.com:${uid}:::unverified:${githubId}`;

/** A real 1×1 PNG. */
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
