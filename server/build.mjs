// Bundles the API, the migration command and the one-time data copy into dist/. Public runtime packages stay external and
// are installed in the image; the private @fairground-co packages are bundled, so `docker build`
// needs no registry token.
import { build } from 'esbuild';
import { cpSync, readFileSync, rmSync } from 'node:fs';

const root = new URL('.', import.meta.url).pathname;
const { dependencies } = JSON.parse(readFileSync(root + 'package.json', 'utf8'));

rmSync(root + 'dist', { recursive: true, force: true });
await build({
  absWorkingDir: root,
  entryPoints: { main: 'src/main.ts', migrate: 'src/db/migrate-cli.ts', 'migrate-mcmappainter': 'scripts/migrate-mcmappainter.ts' },
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  sourcemap: true,
  external: Object.keys(dependencies).flatMap((name) => [name, `${name}/*`]),
});
cpSync(root + 'drizzle', root + 'dist/drizzle', { recursive: true });
