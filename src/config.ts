export interface BuildInfo { version: string; sha: string; url: string; date: string; msg: string }

declare global {
  interface Window { __MCMP_BUILD__?: BuildInfo; __MCMP_API__?: ApiConfig | null }
}

/** Stamped into dist/index.html by `npm run build` (vite.config.ts); "dev" on the dev server. */
export const BUILD: BuildInfo =
  window.__MCMP_BUILD__ ?? { version: 'dev', sha: 'local', url: '#', date: '', msg: '' };

export type FirebaseConfig = Record<string, string>;

export interface ApiConfig {
  /**
   * '' in a browser: `/api/**` must be on the page's own origin, through a Hosting rewrite or a Vite
   * dev proxy. The API sends no CORS headers, and the canvas can only read images it may load.
   */
  baseUrl: string;
  /** The Firebase web config: sign-in, live presence and the `workspaceRev` ping. None of it is secret. */
  firebase: FirebaseConfig;
}

export const DEFAULT_API_CONFIG: ApiConfig = {
  baseUrl: '',
  firebase: {
    apiKey: 'AIzaSyBzBySd4eg4yMmU1IH3WTfzfWeW-dHYMXM',
    authDomain: 'fairground-labs.firebaseapp.com',
    // This app's own instance. The project's default one is shared and has other rules.
    databaseURL: 'https://fg-labs-mappainter.firebaseio.com',
    projectId: 'fairground-labs',
    storageBucket: 'fairground-labs.firebasestorage.app',
    messagingSenderId: '272293905498',
    appId: '1:272293905498:web:b6e226018e7b421f924463',
  },
};

/**
 * Set `window.__MCMP_API__` before the app loads to use another backend, or to null for none: then
 * workspaces stay in this browser.
 */
export const API_CONFIG: ApiConfig | null = '__MCMP_API__' in window ? window.__MCMP_API__ ?? null : DEFAULT_API_CONFIG;

/** Auto-idle after 15 min without touching the map. */
export const IDLE_MS = 15 * 60 * 1000;
