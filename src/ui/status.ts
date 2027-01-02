import { $ } from '../dom';

export function setWsStatus(t: string): void { $('wsStatus').textContent = t; }

export const escapeLt = (s: string) => s.replace(/</g, '&lt;');
/** For text from other people, in markup or in a quoted attribute. */
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
export function updateWsTitle(name: string | undefined): void {
  $('wsTitle').innerHTML = '· ' + escapeLt(name || 'untitled') + ' <span class="tchev">▾</span>';
}
