import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';

export const sampleImage = () => PNG.sync.read(readFileSync(new URL('../examples/sunset-dither.png', import.meta.url)));

/** 128×128 RGBA gradient with a transparent corner: off-palette, so error diffusion matters. */
export function gradient(): Uint8ClampedArray {
  const d = new Uint8ClampedArray(128 * 128 * 4);
  for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
    const i = (y * 128 + x) * 4;
    d[i] = x * 2; d[i + 1] = y * 2; d[i + 2] = 255 - x - y; d[i + 3] = x + y < 20 ? 0 : 255;
  }
  return d;
}

export const sha256 = (a: Int16Array | Uint8ClampedArray) =>
  createHash('sha256').update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).digest('hex');

/** Just enough of the Web Storage API for the state modules. */
export class MemoryStorage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
  keys() { return [...this.m.keys()]; }
}

/** An image id that `FakeApi` knows. */
export const IMAGE = '0198c0de-0000-7000-8000-000000000001';

/** A small stand-in for mappainter-api, with its revision rules. */
export class FakeApi {
  rows = new Map<string, any>();
  requests: { method: string; path: string; headers: Record<string, string>; body: any }[] = [];
  uid = 'alex';

  fetch = async (input: any, init: any = {}): Promise<Response> => {
    const path = String(input), { method, headers } = init;
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
    this.requests.push({ method, path, headers, body });
    await Promise.resolve();
    const reply = (status: number, value?: unknown) => new Response(value === undefined ? null : JSON.stringify(value), { status });
    if (path === '/api/images') return reply(200, { images: [{ id: IMAGE, filename: 'sunset.png' }] });
    if (path.startsWith('/api/images?')) return reply(201, { image: { id: IMAGE, filename: 'My_Map.png' } });
    if (path === '/api/workspaces' && method === 'GET') return reply(200, { workspaces: [...this.rows.values()] });
    const id = method === 'POST' ? body.id : path.split('/').pop()!;
    const row = this.rows.get(id);
    if (method === 'POST') return reply(201, { workspace: this.put(id, body) });
    if (!row) return reply(404, { error: 'not_found', message: 'There is no such workspace.' });
    if (method === 'DELETE') { this.rows.delete(id); return reply(204); }
    if (method === 'PUT') {
      if (headers['If-Match'] !== `"${row.revision}"`) return reply(409, { error: 'stale_revision', message: 'stale', workspace: row });
      return reply(200, { workspace: this.put(id, body) });
    }
    return reply(200, { workspace: row });
  };
  put(id: string, body: any) {
    const old = this.rows.get(id);
    const row = {
      ...body, id, imageName: body.imageId && 'sunset.png', revision: (old?.revision ?? 0) + 1,
      ownerUid: old ? old.ownerUid : this.uid, updatedAt: '2026-12-31T00:00:00.000Z', createdAt: '2026-12-31T00:00:00.000Z',
    };
    this.rows.set(id, row);
    return row;
  }
}

/** Enough of the page for the UI modules: every id exists, and nothing is laid out or drawn. */
export function createPage() {
  const elements = new Map<string, any>();
  const element = (): any => {
    const children = new Map<string, any>();
    const classes = new Set<string>();
    return {
      style: { setProperty() {} }, classList: {
        add: (c: string) => { classes.add(c); }, remove: (c: string) => { classes.delete(c); }, contains: (c: string) => classes.has(c),
        toggle: (c: string, on: boolean) => { if (on) classes.add(c); else classes.delete(c); },
      },
      value: '', textContent: '', innerHTML: '', disabled: false, checked: false,
      getContext: () => ({}), addEventListener() {}, removeAttribute() {}, appendChild() {}, remove() {},
      querySelector: (s: string) => children.get(s) ?? children.set(s, element()).get(s),
    };
  };
  const $ = (id: string) => elements.get(id) ?? elements.set(id, element()).get(id);
  /** In place of src/dom.ts. */
  const dom = { $, $input: $, $select: $, $button: $, $img: $, view: element(), main: element(), collist: element(), closest: () => null };
  return { $, element, elements, dom };
}
