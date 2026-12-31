/** Look up an element that index.html guarantees to exist. */
export const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
export const $input = (id: string) => $<HTMLInputElement>(id);
export const $select = (id: string) => $<HTMLSelectElement>(id);
export const $button = (id: string) => $<HTMLButtonElement>(id);
export const $img = (id: string) => $<HTMLImageElement>(id);

/** `event.target.closest(selector)` */
export const closest = <T extends HTMLElement = HTMLElement>(e: Event, selector: string): T | null =>
  (e.target as Element).closest<T>(selector);

export const view = $<HTMLCanvasElement>('view');
export const main = $('main');
export const popup = $('popup');
export const collist = $('collist');
export const mini = $('mini');
export const miniCv = $<HTMLCanvasElement>('miniCv');
