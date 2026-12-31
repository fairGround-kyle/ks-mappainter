import { readFileSync } from 'node:fs';
import { presenceDocPath, rtdbRevokedRootPath } from '@fairground-co/live/protocol';
import { describe, expect, it } from 'vitest';
import { LIVE_APP, LIVE_KIND, workspaceRevPath } from '../src/live.ts';

const json = (path: string | URL) => JSON.parse(readFileSync(path, 'utf8'));
const root = (path: string) => new URL(`../../${path}`, import.meta.url);

const firebase = json(root('firebase.json'));
const { rules } = json(root(firebase.database[0].rules));
const template = json(new URL(import.meta.resolve('@fairground-co/live/rules/database.rules.json'))).rules;
const ID = '0b7e3c1a-9d2f-4e6a-8c5b-1f2a3d4e5f60';

describe('firebase.json', () => {
  // The object form has no `instance`, and would deploy these rules to the shared default one.
  it('names every resource, with the database in array form', () => {
    expect(firebase).toEqual({
      hosting: {
        site: 'fg-labs-mappainter', public: 'dist',
        rewrites: [{ source: '/api/**', run: { serviceId: 'mappainter-api', region: 'us-west1' } }],
      },
      database: [{ instance: 'fg-labs-mappainter', rules: 'firebase/fg-labs-mappainter.database.rules.json' }],
    });
  });

  it('sends /api to the region the service is deployed in', () => {
    const service = readFileSync(root('server/deploy/cloud-run-api.yaml'), 'utf8');
    expect(service).toContain(`cloud.googleapis.com/location: ${firebase.hosting.rewrites[0].run.region}`);
  });
});

describe('the fg-labs-mappainter database rules', () => {
  it('deny everything they do not open', () => {
    expect(Object.keys(rules).sort()).toEqual(['.read', '.write', 'liveRevoked', 'presence', 'workspaceRev']);
    expect(rules).toMatchObject({ '.read': false, '.write': false, liveRevoked: { '.read': false, '.write': false } });
    expect(Object.keys(rules.presence)).toEqual([LIVE_APP]);
  });

  it('use the paths of the protocol', () => {
    expect(presenceDocPath(LIVE_APP, `${LIVE_KIND}_${ID}`).split('/').slice(0, 2)).toEqual(['presence', LIVE_APP]);
    expect(rtdbRevokedRootPath(LIVE_APP)).toBe(`liveRevoked/${LIVE_APP}`);
    expect(workspaceRevPath(ID)).toBe(`workspaceRev/${ID}`);
  });

  // Fails when an upgrade of the package changes its rules: copy them in again.
  it('hold the presence rules of @fairground-co/live, fixed to this app', () => {
    const fixed = JSON.stringify(template.presence.$app.$docId)
      .replaceAll('.child($app)', `.child('${LIVE_APP}')`).replaceAll('=== $app &&', `=== '${LIVE_APP}' &&`);
    expect(rules.presence[LIVE_APP]).toEqual({ $docId: JSON.parse(fixed) });
  });

  it('let a live session for the workspace read its revision, and nobody write it', () => {
    const { '.read': read, '.write': write } = rules.workspaceRev.$workspaceId;
    expect(write).toBe(false);
    // The same checks as reading that document's presence, with the document named by the path.
    const uuid = '$workspaceId.matches(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)';
    expect(read).toContain(uuid);
    expect(read).toBe(rules.presence[LIVE_APP].$docId['.read']
      .replace('auth.token.lv.d === $docId', `auth.token.lv.d === '${LIVE_KIND}_' + $workspaceId`)
      .replace(/\$docId\.matches\(.*?\$\/\)/, () => uuid));
  });
});
