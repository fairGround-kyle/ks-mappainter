/*
 * mappainter-api on Cloud Run. Environment:
 *
 * DATABASE_URL    the login must be a member of <db>_api
 * ASSETS_BUCKET   the image bucket
 * ADMIN_UIDS      Firebase uids that are admins whatever the allowlist says, separated by commas
 *                 (optional): the way in when the list has no admin
 * LIVE_DATABASE_URL  the app's own Realtime Database instance, where removing an editor ends their
 *                 live sessions and saving a workspace announces the change (optional;
 *                 without it sessions last until their token expires, up to 1 h, and open tabs are
 *                 not told of changes)
 * GOOGLE_CLOUD_PROJECT, COMMIT_SHA, PORT
 */
import { createServer } from 'node:http';
import { Storage } from '@google-cloud/storage';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getDatabaseWithUrl } from 'firebase-admin/database';
import pg from 'pg';
import { createApp } from './app.ts';
import { createGcsBlobStore } from './blobs.ts';
import { publishWorkspaceRevision, removeWorkspaceRevision } from './live.ts';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/** The message and code only: a pg error can carry a whole row. */
function logError(error: unknown): void {
  const { code, message } = ((error as { cause?: unknown })?.cause ?? error) as { code?: unknown; message?: unknown };
  console.error(JSON.stringify({ severity: 'ERROR', event: 'request_failed', code, message }));
}

const pool = new pg.Pool({
  connectionString: required('DATABASE_URL'),
  max: 2, // the database allows 10 in all: deploy/cloud-run-api.yaml
  connectionTimeoutMillis: 5_000,
  // A schema upgrade waits up to 60 s for every open connection to end.
  idleTimeoutMillis: 10_000,
  maxLifetimeSeconds: 30,
  options: '-c statement_timeout=15000 -c idle_in_transaction_session_timeout=15000',
});
pool.on('error', logError); // an idle connection that breaks is replaced

const firebase = initializeApp({ projectId: required('GOOGLE_CLOUD_PROJECT') });
const liveDatabaseUrl = process.env.LIVE_DATABASE_URL;
const liveDb = liveDatabaseUrl ? getDatabaseWithUrl(liveDatabaseUrl, firebase) : undefined;

const server = createServer(createApp({
  pool,
  auth: getAuth(firebase),
  revocationDb: liveDb,
  onWorkspaceCreated: liveDb && ((id, revision) => publishWorkspaceRevision(liveDb, id, revision)),
  onWorkspaceUpdated: liveDb && ((id, revision) => publishWorkspaceRevision(liveDb, id, revision)),
  onWorkspaceDeleted: liveDb && ((id) => removeWorkspaceRevision(liveDb, id)),
  blobs: createGcsBlobStore(new Storage().bucket(required('ASSETS_BUCKET'))),
  adminUids: new Set((process.env.ADMIN_UIDS ?? '').split(',').map((s) => s.trim()).filter(Boolean)),
  commit: process.env.COMMIT_SHA ?? 'dev',
  onError: logError,
}));
server.listen(Number(process.env.PORT ?? 8080), () => console.log(JSON.stringify({ event: 'listening', address: server.address() })));

process.once('SIGTERM', () => {
  server.close(() => void pool.end());
  server.closeIdleConnections();
});
