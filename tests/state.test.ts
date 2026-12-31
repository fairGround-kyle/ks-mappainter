import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyWorkspaceDocument, createProjectSettings, toWorkspaceDocument, type ProjectSettings } from '../src/state/project-settings';
import { applySavedView, createUiSettings, loadProfile, loadView, saveView, setCursorColor, setDisplayName, setTeleportY } from '../src/state/ui-settings';
import { localStore } from '../src/storage/local-store';
import { toNames, toPeers } from '../src/storage/presence-tree';
import { MemoryStorage } from './fixtures';

let storage: MemoryStorage;
beforeEach(() => { storage = new MemoryStorage(); vi.stubGlobal('localStorage', storage); });

const editedProject = (): ProjectSettings => ({
  imagePath: 'images/a.png', mapsW: 12, mapsH: 6, fit: 'cover', algo: 'ordered', startX: 16, startY: -32, colSize: 1.3,
  prefs: { 1: { order: ['Slime Block', 'Grass Block'], excl: ['Grass Block'] } },
  done: new Set(['0,0', '1,0']), skip: new Set(['2,3']),
});
const editedUi = () => Object.assign(createUiSettings(), {
  zoom: 20, panX: -5, panY: -7, selected: { x: 3, y: 16 }, bookmark: { x: 9, y: 0 },
  sidebarCollapsed: true, displayName: 'Alex', cursorColor: '#51cf66', inGame: true,
});

describe('project settings vs per-user UI settings', () => {
  it('have no field in common', () => {
    const uiKeys = Object.keys(createUiSettings());
    expect(Object.keys(createProjectSettings()).filter(k => uiKeys.includes(k))).toEqual([]);
  });

  it('a saved workspace carries every project setting and no UI setting', () => {
    const doc = toWorkspaceDocument(editedProject(), 'Sunset', 'alex');
    expect(Object.keys(doc).sort()).toEqual([...Object.keys(createProjectSettings()), 'name', 'owner', 'updatedAt'].sort());
  });

  it("applying a collaborator's document leaves my UI settings alone", async () => {
    const mine = editedUi(), project = createProjectSettings();
    setDisplayName(mine, 'Alex'); setCursorColor(mine, '#51cf66', false); saveView(mine, 'ws_1');
    const uiBefore = structuredClone(mine), viewBefore = loadView('ws_1');

    await localStore.save('ws_1', toWorkspaceDocument(editedProject(), 'Sunset', 'sam'));
    applyWorkspaceDocument(project, (await localStore.load('ws_1'))!);

    expect(project).toEqual({ ...editedProject(), imagePath: '' }); // set later, once the image has loaded
    expect(mine).toEqual(uiBefore);
    expect(loadView('ws_1')).toEqual(viewBefore);
    const reloaded = createUiSettings(); loadProfile(reloaded);
    expect(reloaded).toMatchObject({ displayName: 'Alex', cursorColor: '#51cf66' });
  });

  it('changing and saving my UI settings leaves the workspace alone', async () => {
    const project = editedProject(), mine = createUiSettings();
    await localStore.save('ws_1', toWorkspaceDocument(project, 'Sunset', 'sam'));
    const saved = await localStore.load('ws_1');

    applySavedView(mine, { zoom: 3, panX: 1, panY: 2, sel: { x: 4, y: 32 } });
    setDisplayName(mine, 'Kit'); setCursorColor(mine, '#ff5d5d', true); setTeleportY(mine, '80'); saveView(mine, 'ws_1');

    expect(project).toEqual(editedProject());
    expect(await localStore.load('ws_1')).toEqual(saved);
    expect(loadView('ws_1')).toEqual({ zoom: 3, panX: 1, panY: 2, sel: { x: 4, y: 32 } });
  });

  it('the document does not alias live prefs', () => {
    const project = editedProject(), doc = toWorkspaceDocument(project, 'Sunset', '');
    project.prefs[1].excl!.push('Slime Block');
    expect(doc.prefs[1].excl).toEqual(['Grass Block']);
  });

  it('fills defaults for documents missing fields', () => {
    const project = editedProject(); applyWorkspaceDocument(project, { mapsW: 2 });
    expect(project).toEqual({
      imagePath: 'images/a.png', mapsW: 2, mapsH: 1, fit: 'contain', algo: 'fs', startX: 0, startY: 0, colSize: 1,
      prefs: {}, done: new Set(), skip: new Set(),
    });
  });

  it('keeps the storage keys existing users already have', () => {
    const mine = editedUi();
    setDisplayName(mine, 'Alex'); setCursorColor(mine, '#51cf66', true); setTeleportY(mine, '75'); saveView(mine, 'ws_1');
    expect(storage.keys().sort()).toEqual(['mcmp_color_auto', 'mcmp_tpY', 'mcmp_usercolor', 'mcmp_username', 'mcmp_view_ws_1']);
  });
});

describe('presence tree', () => {
  const tree = { me: { s1: { name: 'Alex' }, s2: { name: 'Alex' } }, sam: { s9: { name: 'Sam', x: 3 } }, old: { name: 'Legacy', color: '#fff' } };
  it('lists every session but this one, including legacy flat nodes', () => {
    expect(Object.keys(toPeers(tree, 'me', 's1'))).toEqual(['me|s2', 'sam|s9', 'old']);
    expect(toNames(tree)).toEqual(['Alex', 'Alex', 'Sam', 'Legacy']);
  });
});
