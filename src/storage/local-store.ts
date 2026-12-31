import type { WorkspaceDocument, WorkspaceStore } from './types';

const LS_KEY = 'mcmp_workspaces_v1';
const readAll = (): Record<string, WorkspaceDocument> => { try { return JSON.parse(localStorage.getItem(LS_KEY)!) || {}; } catch { return {}; } };
const writeAll = (m: Record<string, WorkspaceDocument>) => { try { localStorage.setItem(LS_KEY, JSON.stringify(m)); } catch { /* storage full or blocked */ } };

/** Workspaces in this browser only: the fallback when no cloud is connected. */
export const localStore: WorkspaceStore = {
  async list() { const m = readAll(); return Object.keys(m).map(id => ({ id, name: m[id].name, imagePath: m[id].imagePath || '' })); },
  async load(id) { return readAll()[id] || null; },
  async save(id, doc) { const m = readAll(); m[id] = doc; writeAll(m); },
  async remove(id) { const m = readAll(); delete m[id]; writeAll(m); },
};
