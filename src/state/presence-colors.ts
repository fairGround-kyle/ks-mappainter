import type { PresenceColor } from '@fairground-co/live/protocol';

/**
 * The highlight colours a person can pick: distinct and well separated. Presence sends the one at
 * index `i` as `cat-<i + 1>`, because the database rules accept nothing else, so the order is fixed.
 */
export const PRESENCE_COLORS = ['#ff5d5d', '#ffa94d', '#ffd43b', '#a9e34b', '#51cf66', '#20c997', '#3bc9db', '#4dabf7', '#748ffc', '#b197fc', '#f06595', '#e8590c'];

const channels = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));

/** A colour from before the palette was fixed becomes the nearest one in it. */
export function hexToPresenceColor(hex: string): PresenceColor {
  const wanted = hex.toLowerCase();
  let index = PRESENCE_COLORS.indexOf(wanted);
  if (index < 0 && /^#[0-9a-f]{6}$/.test(wanted)) {
    const from = channels(wanted);
    const distances = PRESENCE_COLORS.map(c => channels(c).reduce((sum, v, i) => sum + (v - from[i]) ** 2, 0));
    index = distances.indexOf(Math.min(...distances));
  }
  return `cat-${Math.max(index, 0) + 1}` as PresenceColor;
}

export function presenceColorToHex(color: PresenceColor): string {
  return PRESENCE_COLORS[Number(/^cat-(\d+)$/.exec(color)?.[1]) - 1] ?? PRESENCE_COLORS[0];
}
