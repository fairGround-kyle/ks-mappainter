import type { DitherAlgo } from '../engine/dither';
import type { FitMode } from '../engine/fit';
import type { MaterialPrefs } from '../engine/materials';
import type { WorkspaceDocument } from '../storage/types';

/**
 * SHARED project settings: everything collaborators on a workspace see alike.
 * Saved in the workspace document. Per-user state belongs in ui-settings.ts.
 */
export interface ProjectSettings {
  /** Repo path of the loaded shared image ('' = local/unshared). */
  imagePath: string;
  mapsW: number; mapsH: number;
  fit: FitMode; algo: DitherAlgo;
  startX: number; startY: number;
  /** Column-list text scale. */
  colSize: number;
  prefs: MaterialPrefs;
  /** "mx,my" maps finished. */
  done: Set<string>;
  /** "mx,my" maps not being painted. */
  skip: Set<string>;
}

export function createProjectSettings(): ProjectSettings {
  return {
    imagePath: '',
    mapsW: 1, mapsH: 1, fit: 'contain', algo: 'fs',
    startX: -26176, startY: 6208, colSize: 1,
    prefs: {}, done: new Set(), skip: new Set(),
  };
}

export const project = createProjectSettings();

/** The original app's exact settings for the 12×6 sample: 1:1 nearest mapping, no dithering, opened at 8×. */
export const SAMPLE_PRESET = {
  project: { fit: 'stretch', algo: 'none', startX: -26176, startY: 6208 },
  ui: { zoom: 8, panX: 0, panY: 0 },
} as const;

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

export function toWorkspaceDocument(p: ProjectSettings, name: string, owner: string): WorkspaceDocument {
  return {
    name,
    mapsW: p.mapsW, mapsH: p.mapsH, fit: p.fit, algo: p.algo,
    startX: p.startX, startY: p.startY, colSize: p.colSize,
    imagePath: p.imagePath || '',
    owner: owner || '',
    prefs: clone(p.prefs),
    done: [...p.done], skip: [...p.skip],
    updatedAt: Date.now(),
  };
}

/**
 * Overwrite `p` from a saved document. `imagePath` is deliberately left alone: it names the
 * image that is actually loaded, so it changes only once the document's image has arrived.
 */
export function applyWorkspaceDocument(p: ProjectSettings, w: Partial<WorkspaceDocument>): void {
  p.mapsW = w.mapsW || 1; p.mapsH = w.mapsH || 1; p.fit = w.fit || 'contain'; p.algo = w.algo || 'fs';
  p.startX = w.startX || 0; p.startY = w.startY || 0; p.colSize = w.colSize || 1;
  p.prefs = w.prefs ? clone(w.prefs) : {};
  p.done = new Set(w.done || []); p.skip = new Set(w.skip || []);
}

/* The last-used material prefs also seed this browser's next unsaved project. */
const PREF_KEY = 'mcmp_prefs_v1';
export function loadPrefs(): MaterialPrefs {
  try { const p = JSON.parse(localStorage.getItem(PREF_KEY)!); if (p && typeof p === 'object') return p; } catch { /* unreadable: use defaults */ }
  return {};
}
export function savePrefs(prefs: MaterialPrefs): void {
  try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch { /* storage full or blocked */ }
}
