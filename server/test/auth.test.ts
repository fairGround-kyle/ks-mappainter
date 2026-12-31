/* authenticate() with the real firebase-admin SDK, because its error messages are what is being read. */
import { Agent } from 'node:https';
import { connect } from 'node:net';
import { deleteApp, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { authenticate } from '../src/auth.ts';

const PROJECT = 'demo-mappainter';
let app: App;
beforeAll(() => {
  // Every request goes to a port where nothing listens, as in a network outage.
  const httpAgent = new Agent();
  httpAgent.createConnection = () => connect(1, '127.0.0.1');
  app = initializeApp({ projectId: PROJECT, httpAgent }, 'auth-test');
});
afterAll(() => deleteApp(app));

function token(header: object = {}, payload: object = {}): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `Bearer ${part({ alg: 'RS256', kid: 'k', typ: 'JWT', ...header })}.${part({
    aud: PROJECT, iss: `https://securetoken.google.com/${PROJECT}`, sub: 'alex', exp: Date.now() / 1000 + 3600, ...payload,
  })}.c2ln`;
}

it('answers 503 when Google’s keys cannot be downloaded', async () => {
  await expect(authenticate(getAuth(app), token())).rejects.toMatchObject({
    status: 503, code: 'auth_unavailable', cause: { code: 'auth/argument-error', message: expect.stringMatching(/^Error while making request: /) },
  });
});

it.each(['Error fetching public keys', 'Error while making request: x'])('answers 401 to a bad token that quotes %j', async (quoted) => {
  for (const bad of [token({ alg: quoted }), token({}, { aud: quoted }), token({}, { iss: quoted })]) {
    await expect(authenticate(getAuth(app), bad)).rejects.toMatchObject({ status: 401, cause: { message: expect.stringContaining(quoted) } });
  }
});

it.each(['Error fetching public keys for Google certs: ', 'Error fetching Json Web Keys: x', 'Error while making requests: GOAWAY'])('answers 503 to %j', async (message) => {
  const verifyIdToken = () => Promise.reject(Object.assign(new Error(message), { code: 'auth/argument-error' }));
  await expect(authenticate({ verifyIdToken, createCustomToken: async () => '' }, 'Bearer x')).rejects.toMatchObject({ status: 503 });
});
