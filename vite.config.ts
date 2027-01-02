import { execFileSync } from 'node:child_process';
import { defineConfig, type Plugin } from 'vite';

const REPO_URL = 'https://github.com/fairGround-kyle/ks-mappainter';

/** Writes the build number into the built page, at its BUILD marker. The tracked index.html is not touched. */
function stampVersion(): Plugin {
  return {
    name: 'mappainter:stamp-version',
    apply: 'build',
    transformIndexHtml(html) {
      const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      let build;
      try {
        build = {
          version: 'v1.0.' + git('rev-list', '--count', 'HEAD'),
          sha: git('rev-parse', '--short', 'HEAD'),
          url: `${REPO_URL}/commit/${git('rev-parse', 'HEAD')}`,
          date: new Date().toISOString().slice(0, 10),
          msg: git('log', '-1', '--pretty=%s'),
        };
      } catch { return html; } // not a git checkout: the page keeps saying "dev"
      const marker = /\/\*BUILD\*\/ [^;]*/;
      if (!marker.test(html)) throw new Error('index.html has lost its /*BUILD*/ marker');
      // `<` is escaped so that a commit message cannot end the script element.
      return html.replace(marker, () => '/*BUILD*/ ' + JSON.stringify(build).replaceAll('<', '\\u003c'));
    },
  };
}

/** The app needs neither Yjs nor Firestore, and both are large. One wrong import path would bring them in. */
function forbidCoEditing(): Plugin {
  return {
    name: 'mappainter:forbid-co-editing',
    apply: 'build',
    generateBundle(_options, bundle) {
      const forbidden = /[\\/]node_modules[\\/](yjs|y-protocols|lib0|@firebase[\\/]firestore|firebase[\\/]firestore)[\\/]/;
      for (const chunk of Object.values(bundle)) {
        const found = chunk.type === 'chunk' ? chunk.moduleIds.filter(id => forbidden.test(id)) : [];
        if (found.length) this.error(`${chunk.fileName} must not contain ${found.join(', ')}`);
      }
    },
  };
}

export default defineConfig({
  // Relative URLs, so dist/ works both at a domain root and under a path such as /mappainter/.
  base: './',
  build: { outDir: 'dist', sourcemap: true },
  // `mappainter-api` running locally (server/README.md). In production Firebase Hosting does this.
  server: { proxy: { '/api': 'http://127.0.0.1:8080' } },
  plugins: [stampVersion(), forbidCoEditing()],
});
