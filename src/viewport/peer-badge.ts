import type { Presence } from '../storage/types';

interface Avatar { img: HTMLImageElement; failed: boolean }
const avatars: Record<string, Avatar> = {}; // login -> github avatar

function avatarImg(login: string | undefined, onLoad: () => void): Avatar | null {
  if (!login) return null;
  if (!avatars[login]) {
    const a: Avatar = { img: new Image(), failed: false };
    a.img.crossOrigin = 'anonymous';
    a.img.onload = onLoad; a.img.onerror = () => { a.failed = true; };
    a.img.src = 'https://github.com/' + encodeURIComponent(login) + '.png?size=48';
    avatars[login] = a;
  }
  return avatars[login];
}

/** A peer's floating badge: GitHub avatar clipped to a circle, else a coloured initial. */
export function drawPeerBadge(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, p: Partial<Presence>, onAvatarLoad: () => void): void {
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = p.color || '#888'; ctx.fill();
  const a = avatarImg(p.login, onAvatarLoad);
  if (a && a.img.complete && a.img.naturalWidth && !a.failed) {
    ctx.save(); ctx.clip();
    ctx.drawImage(a.img, cx - r, cy - r, r * 2, r * 2);
    ctx.restore();
  } else {
    ctx.fillStyle = '#0b0c0f'; ctx.font = '700 ' + Math.round(r * 1.15) + 'px Inter,sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(((p.name || '?').trim()[0] || '?').toUpperCase(), cx, cy + 0.5);
  }
  ctx.lineWidth = 2; ctx.strokeStyle = p.color || '#888';
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
  ctx.restore();
}
