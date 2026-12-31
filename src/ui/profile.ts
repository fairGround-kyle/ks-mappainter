import { $, $input, closest } from '../dom';
import { userColor } from '../state/identity';
import { session } from '../state/session';
import { loadProfile, setCursorColor, setDisplayName, ui } from '../state/ui-settings';
import { scheduleRender } from '../viewport/render';
import { broadcastSel } from '../workspace/presence';
import { noteProfile } from '../workspace/profile-sync';
import { updateBmBtn } from './column-menus';
import { updateConn } from './connection';
import { renderPeerList } from './peers';

// distinct, well-separated highlight colours (kept in-window, no native picker)
const PRESENCE_COLORS = ['#ff5d5d', '#ffa94d', '#ffd43b', '#a9e34b', '#51cf66', '#20c997', '#3bc9db', '#4dabf7', '#748ffc', '#b197fc', '#f06595', '#e8590c'];

const peerColors = () => new Set(Object.values(session.peers).map(p => (p.color || '').toLowerCase()));

export function renderColorGrid(): void {
  const cur = userColor().toLowerCase();
  $('wsColorGrid').innerHTML = PRESENCE_COLORS.map(c => `<span class="csw ${c.toLowerCase() === cur ? 'sel' : ''}" data-c="${c}" style="background:${c}" title="${c}"></span>`).join('');
}
function setUserColor(hex: string, auto: boolean) {
  setCursorColor(ui, hex, auto);
  if (!auto) noteProfile('cursorColor', hex); // an automatic move around a peer is not a choice
  $input('wsColor').value = hex;
  renderColorGrid(); updateBmBtn(); scheduleRender(); session.cloud?.live.update();
}
export function pickUnusedColor() {
  const used = peerColors();
  return PRESENCE_COLORS.find(c => !used.has(c.toLowerCase())) || PRESENCE_COLORS[Math.floor(Math.random() * PRESENCE_COLORS.length)];
}
/** Auto-assigned colour collides with someone here -> move to an unused one (explicit picks are kept). */
export function avoidColorClash(): void {
  if (ui.colorAuto && peerColors().has(userColor().toLowerCase())) setUserColor(pickUnusedColor(), true);
}

/** Restore name + colour; a new user gets an unused colour. */
export function restoreProfile(): void {
  const hasColor = loadProfile(ui);
  $input('wsName').value = ui.displayName;
  if (hasColor) $input('wsColor').value = ui.cursorColor;
  else setUserColor(pickUnusedColor(), true);
  $input('ingame').checked = ui.inGame;
}

export function initProfile(): void {
  $('wsName').oninput = () => { setDisplayName(ui, $input('wsName').value); noteProfile('displayName', ui.displayName); updateConn(); session.cloud?.live.update(); };
  $('wsColorGrid').addEventListener('click', e => { const s = closest(e, '.csw'); if (s) setUserColor(s.dataset.c!, false); });
  $('ingame').onchange = () => { ui.inGame = $input('ingame').checked; broadcastSel(); renderPeerList(); };
}
