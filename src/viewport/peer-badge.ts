import type { Presence } from '../storage/types';

interface Avatar { img: HTMLImageElement; failed: boolean }
const avatars = new Map<string, Avatar>(); // by URL

/** A peer's picture: the one they sent, else their GitHub one. Only ever an `https://` address. */
export function avatarUrl(p: Partial<Presence>): string | null {
  if (p.avatar?.startsWith('https://')) return p.avatar;
  return p.login ? `https://github.com/${encodeURIComponent(p.login)}.png?size=48` : null;
}

function avatarImg(url: string | null, onLoad: () => void): Avatar | null {
  if (!url) return null;
  let a = avatars.get(url);
  if (!a) {
    const made: Avatar = a = { img: new Image(), failed: false };
    a.img.crossOrigin = 'anonymous';
    a.img.referrerPolicy = 'no-referrer'; // Google refuses some pictures to other sites
    a.img.onload = onLoad; a.img.onerror = () => { made.failed = true; };
    a.img.src = url;
    avatars.set(url, a);
  }
  return a;
}

/** A peer's floating badge: their picture clipped to a circle, else a coloured initial. */
export function drawPeerBadge(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, p: Partial<Presence>, onAvatarLoad: () => void): void {
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = p.color || '#888'; ctx.fill();
  const a = avatarImg(avatarUrl(p), onAvatarLoad);
  if (a && a.img.complete && a.img.naturalWidth && !a.failed) {
    ctx.save(); ctx.clip();
    ctx.drawImage(a.img, cx - r, cy - r, r * 2, r * 2);
    ctx.restore();
  } else {
    ctx.fillStyle = '#0b0c0f'; ctx.font = '700 ' + Math.round(r * 1.15) + 'px Inter,sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText([...(p.name || '').trim()][0]?.toUpperCase() ?? '?', cx, cy + 0.5);
  }
  ctx.lineWidth = 2; ctx.strokeStyle = p.color || '#888';
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
  ctx.restore();
}
