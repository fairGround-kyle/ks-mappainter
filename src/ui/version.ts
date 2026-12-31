import { BUILD } from '../config';
import { $ } from '../dom';

/** Version badge in the header. */
export function showVersion(): void {
  const el = $<HTMLAnchorElement>('verBug');
  el.textContent = BUILD.version;
  el.href = BUILD.url || '#';
  el.title = 'Build ' + BUILD.version + (BUILD.sha ? ` (${BUILD.sha})` : '') + (BUILD.date ? ` · ${BUILD.date}` : '') + (BUILD.msg ? `\n${BUILD.msg}` : '');
}
