import { $ } from '../dom';

export function setWsStatus(t: string): void { $('wsStatus').textContent = t; }

export const escapeLt = (s: string) => s.replace(/</g, '&lt;');
export function updateWsTitle(name: string | undefined): void {
  $('wsTitle').innerHTML = '· ' + escapeLt(name || 'untitled') + ' <span class="tchev">▾</span>';
}
