import type { Peers, Presence } from './types';

type SessionNode = Partial<Presence>;
/** presence/<workspace>: { uid: { sessionId: {...} } }, or a legacy flat { uid: {...} }. */
export type PresenceTree = Record<string, SessionNode | Record<string, SessionNode>>;

const isFlat = (node: SessionNode | Record<string, SessionNode>): node is SessionNode =>
  node.name !== undefined || node.color !== undefined;

/** Everyone in the tree except this session. */
export function toPeers(tree: PresenceTree, uid: string, sessionId: string): Peers {
  const next: Peers = {};
  for (const id in tree) {
    const node = tree[id];
    if (!node || typeof node !== 'object') continue;
    if (isFlat(node)) { if (id !== uid) next[id] = node; }
    else for (const sid in node) { if (id === uid && sid === sessionId) continue; next[id + '|' + sid] = node[sid]; }
  }
  return next;
}

export function toNames(tree: PresenceTree): string[] {
  const names: string[] = [];
  for (const id in tree) {
    const node = tree[id];
    if (!node) continue;
    if (isFlat(node)) names.push(node.name || node.login || 'someone');
    else for (const sid in node) names.push(node[sid].name || node[sid].login || 'someone');
  }
  return names;
}
