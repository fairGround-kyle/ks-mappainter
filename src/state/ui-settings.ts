/** {x, y}: top-left block of a 16-tall chunk column. */
export interface Column { x: number; y: number }

/**
 * PER-USER UI settings: how this person is looking at a project. Kept in this browser only and
 * never written to the workspace document. Some of it (name, colour, selected column, in-game)
 * is broadcast as live presence. Shared state belongs in project-settings.ts.
 */
export interface UiSettings {
  zoom: number; panX: number; panY: number;
  selected: Column | null;
  bookmark: Column | null;
  hlUp: boolean; hlFlat: boolean; hlDown: boolean;
  showSym: boolean; showMini: boolean;
  sidebarCollapsed: boolean;
  displayName: string;
  cursorColor: string;
  /** The colour was auto-assigned, so it may move if a peer has the same one. */
  colorAuto: boolean;
  /** "I'm in Minecraft" */
  inGame: boolean;
  /** Y level for /tp commands; null until the user has set one. */
  teleportY: string | null;
}

export const DEFAULT_COLOR = '#4f9dff';

export function createUiSettings(): UiSettings {
  return {
    zoom: 8, panX: 0, panY: 0, selected: null, bookmark: null,
    hlUp: false, hlFlat: false, hlDown: false, showSym: false, showMini: true,
    sidebarCollapsed: false,
    displayName: '', cursorColor: DEFAULT_COLOR, colorAuto: false, inGame: false, teleportY: null,
  };
}

export const ui = createUiSettings();

/* ---- profile: name, colour, teleport height ---- */
const NAME_KEY = 'mcmp_username', COLOR_KEY = 'mcmp_usercolor', AUTO_KEY = 'mcmp_color_auto', TPY_KEY = 'mcmp_tpY';

/** Restore the profile. Returns false when this browser has no stored colour yet. */
export function loadProfile(u: UiSettings): boolean {
  u.displayName = localStorage.getItem(NAME_KEY) || '';
  u.colorAuto = localStorage.getItem(AUTO_KEY) === '1';
  u.teleportY = localStorage.getItem(TPY_KEY);
  const color = localStorage.getItem(COLOR_KEY);
  if (color) u.cursorColor = color;
  return !!color;
}
export function setDisplayName(u: UiSettings, name: string): void {
  u.displayName = name; localStorage.setItem(NAME_KEY, name);
}
export function setCursorColor(u: UiSettings, hex: string, auto: boolean): void {
  u.colorAuto = auto; localStorage.setItem(AUTO_KEY, auto ? '1' : '0');
  u.cursorColor = hex; localStorage.setItem(COLOR_KEY, hex);
}
export function setTeleportY(u: UiSettings, y: string): void {
  u.teleportY = y; localStorage.setItem(TPY_KEY, y);
}

export function clearTeleportY(u: UiSettings): void {
  u.teleportY = null; localStorage.removeItem(TPY_KEY);
}

/* ---- per-workspace view memory: zoom + pan + selected column ---- */
export interface SavedView { zoom?: number; panX?: number; panY?: number; sel?: Column | null }
const VIEW_PREFIX = 'mcmp_view_';
const viewKey = (wsId: string) => VIEW_PREFIX + wsId;

/** The workspaces this browser remembers a view of. */
export function viewIds(): string[] {
  const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!);
  return keys.filter(k => k.startsWith(VIEW_PREFIX)).map(k => k.slice(VIEW_PREFIX.length));
}
export function clearViews(): void {
  for (const id of viewIds()) localStorage.removeItem(viewKey(id));
}

export function saveView(u: UiSettings, wsId: string): void {
  storeView(wsId, { zoom: u.zoom, panX: u.panX, panY: u.panY, sel: u.selected });
}
export function storeView(wsId: string, view: SavedView): void {
  try { localStorage.setItem(viewKey(wsId), JSON.stringify(view)); } catch { /* storage full or blocked */ }
}
export function loadView(wsId: string): SavedView | null {
  try { return JSON.parse(localStorage.getItem(viewKey(wsId)) || 'null'); } catch { return null; }
}
export function applySavedView(u: UiSettings, v: SavedView): void {
  if (v.zoom) u.zoom = v.zoom;
  if (typeof v.panX === 'number') { u.panX = v.panX; u.panY = v.panY!; }
  u.selected = v.sel || null;
}
