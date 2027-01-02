import { $, closest } from '../dom';
import { session } from '../state/session';
import { ui } from '../state/ui-settings';
import type { Peers, Presence } from '../storage/types';
import { centerOn, setZoom } from '../viewport/navigation';
import { avatarUrl } from '../viewport/peer-badge';
import { scheduleRender } from '../viewport/render';
import { updateConn } from './connection';
import { avoidColorClash } from './profile';
import { escapeHtml } from './status';

/* online users -> avatar stack in the header (click to expand; click a user to centre their column).
   Everything in a peer was sent by someone else, so it is escaped before it goes into markup. */
function avatarInner(p: Partial<Presence>): string {
  const url = avatarUrl(p);
  if (url) return `<img src="${escapeHtml(url)}" alt="" referrerpolicy="no-referrer">`;
  return escapeHtml([...(p.name || '').trim()][0]?.toUpperCase() ?? '?');
}
const background = (p: Partial<Presence>) => escapeHtml(p.color || '#3a404c');

export function renderPeerList(): void {
  updateConn();
  avoidColorClash();
  const stack = $('peerStack');
  const entries = Object.entries(session.peers);
  if (!entries.length) { stack.innerHTML = ''; $('peerPop').classList.remove('show'); return; }
  stack.innerHTML = entries.slice(0, 5).map(([, p]) =>
    `<span class="peerav ${p.idle ? 'idle' : ''}" style="background:${background(p)}">${avatarInner(p)}${p.ingame ? '<span class="mc" title="in Minecraft">🟩</span>' : ''}</span>`,
  ).join('') + (entries.length > 5 ? `<span class="peerav" style="background:#3a404c">+${entries.length - 5}</span>` : '');
  $('peerPop').innerHTML = entries.map(([uid, p]) => {
    const where = p.idle ? 'idle' : (p.x != null ? ('col ' + p.x) : '—');
    return `<div class="prow" data-uid="${escapeHtml(uid)}"><span class="pav" style="background:${background(p)}">${avatarInner(p)}</span>` +
      `<span style="flex:1">${escapeHtml(p.name || 'Someone')}${p.ingame ? ' 🟩' : ''}</span><span class="hint" style="margin:0">${escapeHtml(where)}</span></div>`;
  }).join('');
}

/** A new peer snapshot arrived: announce joins/leaves (not for the initial baseline) and redraw. */
export function handlePeers(next: Peers, isFirst: boolean): void {
  if (!isFirst) {
    const prev = session.peers;
    for (const k in next) if (!(k in prev)) presenceToast((next[k].name || 'Someone') + ' joined the map painter');
    for (const k in prev) if (!(k in next)) presenceToast((prev[k].name || 'Someone') + ' left the map painter');
  }
  session.peers = next; renderPeerList(); scheduleRender();
}

/* join/leave notice in the header: hold 15s, fade over 3s, with a subtle blip */
let actx: AudioContext | null = null;
function blip() {
  try {
    actx = actx || new (window.AudioContext || (window as any).webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume();
    const t = actx.currentTime, o = actx.createOscillator(), g = actx.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(660, t); o.frequency.exponentialRampToValueAtTime(990, t + 0.08);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.04, t + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    o.connect(g); g.connect(actx.destination); o.start(t); o.stop(t + 0.18);
  } catch { /* no audio */ }
}
function presenceToast(text: string) {
  const el = document.createElement('div'); el.className = 'toast'; el.textContent = text;
  $('toasts').appendChild(el); blip();
  setTimeout(() => { el.style.opacity = '0'; }, 15000); // hold 15s
  setTimeout(() => { el.remove(); }, 18000); // then fade over 3s and remove
}

export function initPeers(): void {
  const pop = $('peerPop');
  $('peerStack').onclick = () => {
    if (!Object.keys(session.peers).length) { pop.classList.remove('show'); return; }
    const r = $('peerStack').getBoundingClientRect();
    pop.style.left = Math.max(6, Math.min(window.innerWidth - 220, r.right - 210)) + 'px'; pop.style.top = (r.bottom + 6) + 'px';
    pop.classList.toggle('show');
  };
  pop.onclick = e => {
    const row = closest(e, '.prow'); if (!row) return;
    const p = session.peers[row.dataset.uid!]; pop.classList.remove('show');
    if (p && p.x != null && p.y != null) { if (ui.zoom < 8) setZoom(8); centerOn(p.x + 0.5, p.y + 8); scheduleRender(); }
  };
  document.addEventListener('click', e => { if (!closest(e, '#peerPop,#peerStack')) pop.classList.remove('show'); });
}
