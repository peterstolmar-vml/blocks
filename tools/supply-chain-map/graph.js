/*
 * Supply chain map: graph logic (no DOM).
 *  - layout: layered left to right, longest path decides the column
 *  - order: dependencies first, which is the order to preview and publish in
 *  - assess: what a document still needs, from source, preview and live timestamps
 */
export const BOX = {
  w: 200,
  h: 48,
  gapX: 70,
  gapY: 16,
};

export const layout = (nodes, edges) => {
  const level = new Map(nodes.map((n) => [n.path, 0]));
  Array.from({ length: nodes.length }).forEach(() => {
    edges.forEach(({ from, to }) => {
      if (level.get(from) !== undefined && level.get(to) < Math.min(level.get(from) + 1, 5)) {
        level.set(to, level.get(from) + 1);
      }
    });
  });
  const columns = [];
  nodes.forEach((n) => {
    const at = level.get(n.path);
    columns[at] = [...(columns[at] || []), n];
  });
  const cols = Array.from(columns, (c) => (c || [])
    .sort((a, b) => a.kind.localeCompare(b.kind) || a.path.localeCompare(b.path)));
  const tallest = Math.max(...cols.map((c) => c.length), 1);
  const full = (tallest * (BOX.h + BOX.gapY)) - BOX.gapY;
  const pos = new Map();
  cols.forEach((col, x) => {
    const height = (col.length * (BOX.h + BOX.gapY)) - BOX.gapY;
    col.forEach((n, y) => {
      pos.set(n.path, {
        x: x * (BOX.w + BOX.gapX),
        y: ((full - height) / 2) + (y * (BOX.h + BOX.gapY)),
        level: x,
      });
    });
  });
  return {
    pos,
    width: (cols.length * (BOX.w + BOX.gapX)) - BOX.gapX,
    height: full,
  };
};

export const order = (edges, root) => {
  const seen = new Set();
  const out = [];
  const visit = (path) => {
    if (seen.has(path)) return;
    seen.add(path);
    edges.filter((e) => e.from === path).forEach((e) => visit(e.to));
    out.push(path);
  };
  visit(root);
  return out;
};

const SLACK = 1000;

export const assess = (status, modified) => {
  if (!status) return { state: 'unknown', note: 'Status unavailable', actions: [] };
  const edited = modified && status.preview && modified > status.preview + SLACK;
  const behind = status.preview && status.live && status.live < status.preview - SLACK;
  if (!status.previewed) {
    return { state: 'draft', note: 'Not previewed yet', actions: ['preview', 'publish'] };
  }
  if (edited) {
    const note = 'Edited after the last preview';
    return { state: 'stale', note, actions: ['preview', 'publish'] };
  }
  if (!status.published) {
    return { state: 'preview', note: 'Previewed, not published', actions: ['publish'] };
  }
  if (behind) {
    return { state: 'behind', note: 'Live is older than the preview', actions: ['publish'] };
  }
  return { state: 'live', note: 'Live and up to date', actions: [] };
};

export const STATE_COLOR = {
  live: '#2ee6a6',
  preview: '#4c9bff',
  behind: '#ffb547',
  stale: '#ffb547',
  draft: '#ff6b6b',
  unknown: '#9aa5c4',
};

export const checklist = (paths, byPath) => paths
  .map((p) => ({ p, a: byPath.get(p) }))
  .filter(({ a }) => a && a.actions.length)
  .map(({ p, a }, i) => `${i + 1}. ${a.actions.join(' + ')} ${p} (${a.note.toLowerCase()})`)
  .join('\n');
