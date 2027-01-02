import { $, main, view } from '../dom';
import { PALETTE } from '../engine/palette';
import { userColor } from '../state/identity';
import { project } from '../state/project-settings';
import { session } from '../state/session';
import { saveView, ui } from '../state/ui-settings';
import { noteView } from '../workspace/profile-sync';
import { drawPeerBadge } from './peer-badge';
import { raster } from './raster';

const ctx = view.getContext('2d')!;

let rafPending = false;
export function scheduleRender(): void {
  if (rafPending) return;
  rafPending = true;
  requestAnimationFrame(() => { rafPending = false; render(); });
}

function sizeCanvas() {
  const dpr = window.devicePixelRatio || 1;
  const w = main.clientWidth, h = main.clientHeight;
  view.width = Math.round(w * dpr); view.height = Math.round(h * dpr);
  view.style.width = w + 'px'; view.style.height = h + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { w, h };
}

function clampPan(vw: number, vh: number) {
  // keep the map within the viewport — no panning into empty black space
  const mapW = raster.W * ui.zoom, mapH = raster.H * ui.zoom;
  const x0 = Math.min(0, vw - mapW), x1 = Math.max(0, vw - mapW);
  const y0 = Math.min(0, vh - mapH), y1 = Math.max(0, vh - mapH);
  ui.panX = Math.max(x0, Math.min(x1, ui.panX));
  ui.panY = Math.max(y0, Math.min(y1, ui.panY));
}

export function render(): void {
  const { w: vw, h: vh } = sizeCanvas();
  ctx.clearRect(0, 0, vw, vh);
  ctx.fillStyle = '#0e0f12'; ctx.fillRect(0, 0, vw, vh);

  const { baseIdx, W, H } = raster;
  view.classList.toggle('empty', !baseIdx);
  if (!baseIdx) { $('zoomstat').textContent = ''; return; }
  clampPan(vw, vh);
  const z = ui.zoom, px = ui.panX, py = ui.panY;

  // visible block range
  const sx0 = Math.max(0, Math.floor((-px) / z)), sy0 = Math.max(0, Math.floor((-py) / z));
  const sx1 = Math.min(W, Math.ceil((vw - px) / z)), sy1 = Math.min(H, Math.ceil((vh - py) / z));

  if (sx1 > sx0 && sy1 > sy0) {
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(raster.base, sx0, sy0, sx1 - sx0, sy1 - sy0, px + sx0 * z, py + sy0 * z, (sx1 - sx0) * z, (sy1 - sy0) * z);
    if (ui.hlUp || ui.hlFlat || ui.hlDown)
      ctx.drawImage(raster.tint, sx0, sy0, sx1 - sx0, sy1 - sy0, px + sx0 * z, py + sy0 * z, (sx1 - sx0) * z, (sy1 - sy0) * z);
  }

  drawMapMarks();
  drawGrid(vw, vh, sx0, sy0, sx1, sy1);

  // direction symbols at high zoom
  if (ui.showSym && z >= 12) {
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = Math.floor(z * 0.8) + 'px "Noto Emoji"';
    for (let by = sy0; by < sy1; by++) for (let bx = sx0; bx < sx1; bx++) {
      const pi = baseIdx[by * W + bx]; if (pi < 0) continue;
      ctx.fillStyle = 'rgba(0,0,0,.7)';
      ctx.fillText(PALETTE[pi].place, px + bx * z + z / 2, py + by * z + z / 2);
    }
  }

  drawPeers();

  // bookmarked column (player colour, bolder)
  if (ui.bookmark) {
    const { x, y } = ui.bookmark;
    ctx.strokeStyle = userColor(); ctx.lineWidth = 4;
    ctx.strokeRect(px + x * z - 1, py + y * z - 1, z + 2, 16 * z + 2);
  }

  // my selection
  if (ui.selected) {
    const { x, y } = ui.selected;
    ctx.strokeStyle = userColor(); ctx.lineWidth = 2;
    ctx.strokeRect(px + x * z, py + y * z, z, 16 * z);
  }

  $('zoomstat').innerHTML = `zoom <b>${z}×</b>`;
  saveViewSoon();
}

/** Remember zoom + pan + selected column for this workspace. */
let viewSaveTimer: number | undefined;
function saveViewSoon() {
  const id = session.wsId;
  if (!id || !raster.baseIdx) return;
  clearTimeout(viewSaveTimer);
  viewSaveTimer = window.setTimeout(() => { if (session.wsId === id) { saveView(ui, id); noteView(id); } }, 500);
}

/** Skip / done map overlays. */
function drawMapMarks() {
  if (!project.skip.size && !project.done.size) return;
  const { W, H } = raster, z = ui.zoom, px = ui.panX, py = ui.panY;
  ctx.save();
  const mark = (key: string, done: boolean) => {
    const [mx, my] = key.split(',').map(Number);
    const bx = mx * 128, by = my * 128;
    if (bx >= W || by >= H) return;
    const X = px + bx * z, Y = py + by * z, Wd = Math.min(128, W - bx) * z, Hd = Math.min(128, H - by) * z;
    if (done) {
      ctx.fillStyle = 'rgba(40,150,80,.30)'; ctx.fillRect(X, Y, Wd, Hd);
      ctx.strokeStyle = 'rgba(70,196,106,.85)'; ctx.lineWidth = Math.max(2, z * 0.4);
      ctx.beginPath(); ctx.moveTo(X + Wd * 0.30, Y + Hd * 0.52); ctx.lineTo(X + Wd * 0.45, Y + Hd * 0.68); ctx.lineTo(X + Wd * 0.72, Y + Hd * 0.34); ctx.stroke();
    } else {
      ctx.fillStyle = 'rgba(10,10,12,.72)'; ctx.fillRect(X, Y, Wd, Hd);
      ctx.strokeStyle = 'rgba(255,90,90,.6)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(X, Y); ctx.lineTo(X + Wd, Y + Hd); ctx.moveTo(X + Wd, Y); ctx.lineTo(X, Y + Hd); ctx.stroke();
    }
  };
  for (const key of project.done) mark(key, true);
  for (const key of project.skip) mark(key, false);
  ctx.restore();
}

/** Other users' highlighted columns (multi-user presence). */
function drawPeers() {
  const z = ui.zoom, px = ui.panX, py = ui.panY;
  for (const p of Object.values(session.peers)) {
    if (p.x == null || p.y == null) continue;
    ctx.strokeStyle = p.color || '#fff'; ctx.lineWidth = 2;
    ctx.strokeRect(px + p.x * z + 1, py + p.y * z + 1, z - 2, 16 * z - 2);
    // floating badge (avatar / initial) + name tag above the column top
    const r = 11, colL = px + p.x * z, top = py + p.y * z;
    const bcx = colL + r, bcy = top - r - 4;
    if (p.name) {
      ctx.font = '600 11px Inter,sans-serif'; const tw = ctx.measureText(p.name).width;
      ctx.fillStyle = p.color || '#fff'; ctx.fillRect(bcx + r + 3, bcy - 7, tw + 7, 14);
      ctx.fillStyle = '#0b0c0f'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(p.name, bcx + r + 6, bcy);
    }
    drawPeerBadge(ctx, bcx, bcy, r, p, scheduleRender);
  }
}

function drawGrid(vw: number, vh: number, sx0: number, sy0: number, sx1: number, sy1: number) {
  const { W, H } = raster, z = ui.zoom, px = ui.panX, py = ui.panY;
  const x0 = px + sx0 * z, x1 = px + sx1 * z, y0 = py + sy0 * z, y1 = py + sy1 * z;
  function lines(step: number, color: string, wd: number) {
    ctx.strokeStyle = color; ctx.lineWidth = wd; ctx.beginPath();
    for (let bx = Math.ceil(sx0 / step) * step; bx <= sx1; bx += step) { const X = px + bx * z; ctx.moveTo(X, y0); ctx.lineTo(X, y1); }
    for (let by = Math.ceil(sy0 / step) * step; by <= sy1; by += step) { const Y = py + by * z; ctx.moveTo(x0, Y); ctx.lineTo(x1, Y); }
    ctx.stroke();
  }
  if (z > 3) lines(1, 'rgba(255,255,255,.06)', 1);
  lines(16, 'rgba(255,255,255,.22)', 1);
  lines(128, 'rgba(0,0,0,.85)', 2);
  // map borders accent
  ctx.strokeStyle = 'rgba(79,157,255,.5)'; ctx.lineWidth = 2; ctx.beginPath();
  for (let bx = 0; bx <= W; bx += 128) { const X = px + bx * z; if (X >= -2 && X <= vw + 2) { ctx.moveTo(X, Math.max(y0, py)); ctx.lineTo(X, Math.min(y1, py + H * z)); } }
  for (let by = 0; by <= H; by += 128) { const Y = py + by * z; if (Y >= -2 && Y <= vh + 2) { ctx.moveTo(Math.max(x0, px), Y); ctx.lineTo(Math.min(x1, px + W * z), Y); } }
  ctx.stroke();
}
