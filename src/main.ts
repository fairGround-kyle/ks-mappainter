import { loadPrefs, project } from './state/project-settings';
import { session } from './state/session';
import { applyRoleUI, initAccount } from './ui/account';
import { noteActivity } from './ui/activity';
import { applyColSize, initColumnList } from './ui/column-list';
import { initColumnMenus, updateBmBtn } from './ui/column-menus';
import { updateConn } from './ui/connection';
import { initControls, updateChunk } from './ui/controls';
import { initPeers } from './ui/peers';
import { initPreferences, updatePrefStat } from './ui/preferences';
import { initProfile, renderColorGrid, restoreProfile } from './ui/profile';
import { updateShop } from './ui/shopping-list';
import { updateWsTitle } from './ui/status';
import { showVersion } from './ui/version';
import { initWorkspaceMenus } from './ui/workspace-menus';
import { initInteraction } from './viewport/interaction';
import { initMinimap } from './viewport/minimap';
import { render, scheduleRender } from './viewport/render';
import { initCloud } from './workspace/cloud';
import { initWorkspaceControls, refreshWsList, reopenLastWorkspace } from './workspace/workspaces';

initMinimap();
initInteraction();
initColumnList();
initColumnMenus();
initControls();
initPreferences();
initWorkspaceMenus();
initWorkspaceControls();
initProfile();
initAccount();
initPeers();
window.addEventListener('resize', scheduleRender);

project.prefs = loadPrefs();
restoreProfile();
updateChunk(); updateShop(); updatePrefStat(); applyColSize(); updateConn(); updateBmBtn(); updateWsTitle(''); showVersion(); renderColorGrid();
render();
applyRoleUI(); noteActivity();

initCloud().then(async () => {
  if (!session.cloud) { // local mode: list + reopen last workspace
    await refreshWsList();
    reopenLastWorkspace();
  }
});
