export interface BuildInfo { version: string; sha: string; url: string; date: string; msg: string }

declare global {
  interface Window { __MCMP_BUILD__?: BuildInfo; __MCMP_API__?: ApiConfig }
}

/** Stamped into index.html by the Pages deploy workflow; "dev" when run unstamped. */
export const BUILD: BuildInfo =
  window.__MCMP_BUILD__ ?? { version: 'dev', sha: 'local', url: '#', date: '', msg: '' };

export type FirebaseConfig = Record<string, string>;

/**
 * Firebase web config: enables shared cloud workspaces + live multi-user presence.
 * Set to null for local-only.
 * (Firebase console → Project settings → Your apps → SDK setup → Config)
 */
export const FIREBASE_CONFIG: FirebaseConfig | null = {
  apiKey: 'AIzaSyCjoqCDY7-ZFP9JL1fbZUeXMBLpP7eIKlM',
  authDomain: 'mcmappainter.firebaseapp.com',
  databaseURL: 'https://mcmappainter-default-rtdb.firebaseio.com',
  projectId: 'mcmappainter',
  storageBucket: 'mcmappainter.firebasestorage.app',
  messagingSenderId: '86004054229',
  appId: '1:86004054229:web:4cefba5a9fe5303d44ca5c',
};

export interface ApiConfig {
  /**
   * '' in a browser: `/api/**` must be on the page's own origin, through a Hosting rewrite or a Vite
   * dev proxy. The API sends no CORS headers, and the canvas can only read images it may load.
   */
  baseUrl: string;
  /** The `fairground-labs` web config, used for sign-in only. */
  firebase: FirebaseConfig;
}

/**
 * Set `window.__MCMP_API__` before the app loads to use `mappainter-api` in place of
 * FIREBASE_CONFIG. GitHub Pages never sets it; the `fg-labs-mappainter` site will (#57).
 */
export const API_CONFIG: ApiConfig | null = window.__MCMP_API__ ?? null;

/** GitHub logins are case-insensitive — compare lowercased. */
export const ADMIN_LOGIN = 'fairground-co';

/** Auto-idle after 15 min without touching the map. */
export const IDLE_MS = 15 * 60 * 1000;

/** The GitHub repo holding the shared image library. */
export const REPO = (() => {
  const h = location.hostname, seg = location.pathname.split('/').filter(Boolean);
  if (h.endsWith('github.io')) return { owner: h.split('.')[0], name: seg[0] || 'ks-mappainter', branch: 'main', dir: 'images' };
  return { owner: 'fairground-co', name: 'ks-mappainter', branch: 'main', dir: 'images' }; // fallback for local dev
})();
