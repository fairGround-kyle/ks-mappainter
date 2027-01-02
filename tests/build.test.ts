import { fileURLToPath } from 'node:url';
import { build, type Rolldown } from 'vite';
import { beforeAll, expect, it } from 'vitest';

let files: (Rolldown.OutputChunk | Rolldown.OutputAsset)[];
beforeAll(async () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  files = (await build({ root, logLevel: 'silent', build: { write: false } }) as Rolldown.RolldownOutput).output;
}, 60_000);
const chunks = () => files.filter(f => f.type === 'chunk');

it('ships no Yjs, no Firestore, and only the live layer’s own database', () => {
  const packages = new Set(chunks().flatMap(c => c.moduleIds.map(id => /node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(id)?.[1]).filter(Boolean)));
  expect(packages).toContain('@fairground-co/live');
  expect([...packages].filter(p => /yjs|y-protocols|lib0|firestore/.test(p!))).toEqual([]);

  // @firebase/app names every Firebase package in a table of version labels. That is not Firestore's code.
  const code = chunks().map(c => c.code).join('\n').replace(/"@firebase\/firestore(-compat)?":\s*[`"']fire-fst(-compat)?[`"']/g, '');
  expect(code.match(/yjs|firestore/gi)).toBeNull();
  expect(code).toContain('https://fg-labs-mappainter.firebaseio.com');
  expect(code).not.toMatch(/fairground-labs-default-rtdb|mcmappainter|gstatic\.com\/firebasejs|api\.github\.com|raw\.githubusercontent/);
});

it('stamps the build number into the page', () => {
  const html = String((files.find(f => f.fileName === 'index.html') as Rolldown.OutputAsset).source);
  const stamp = JSON.parse(/\/\*BUILD\*\/ ([^;]*);/.exec(html)![1]);
  expect(stamp).toMatchObject({ version: expect.stringMatching(/^v1\.0\.\d+$/), url: expect.stringMatching(/\/commit\/[0-9a-f]{40}$/) });
});
