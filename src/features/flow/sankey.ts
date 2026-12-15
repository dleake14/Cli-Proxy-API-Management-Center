import type { Colors, Path } from './data';

/** A selection: [product, model, project]; null matches any value. */
export type Pick = [string | null, string | null, string | null];
export const OTHER = 'other';
const SEP = '\u0000';
const UNASSIGNED = 'Unassigned';

export const hits = (path: Path, pick?: Pick) =>
  !pick || pick.every((name, i) => name === null || path[i] === name);

function add(map: Map<string, number>, key: string, v: number) {
  map.set(key, (map.get(key) ?? 0) + v);
}

export function topProjects(paths: Path[], top = 12) {
  const size = new Map<string, number>();
  for (const p of paths) add(size, p[2], p[3]);
  if (size.size <= top + 1) return undefined;
  return new Set([...size].sort((a, b) => b[1] - a[1]).slice(0, top).map(([n]) => n));
}

/** Fold projects past the top 12 into "other". */
export function fold(paths: Path[], top = 12): Path[] {
  const keep = topProjects(paths, top);
  if (!keep) return paths;
  const out = new Map<string, Path>();
  for (const [p, m, j, v, k = 0] of paths) {
    const jj = keep.has(j) ? j : OTHER;
    const key = p + SEP + m + SEP + jj;
    const prev = out.get(key);
    if (prev) {
      prev[3] += v;
      prev[4] = (prev[4] ?? 0) + k;
    } else out.set(key, [p, m, jj, v, k]);
  }
  return [...out.values()];
}

/** Paths shown when the chart is isolated to one node, link or path. */
export function isolate(raw: Path[], focus?: Pick): Path[] {
  if (!focus) return fold(raw);
  const keep = topProjects(raw);
  return fold(
    raw.filter((p) =>
      focus.every((name, i) =>
        name === null ? true : i === 2 && name === OTHER && keep ? !keep.has(p[2]) : p[i] === name
      )
    )
  );
}

export type Node = {
  col: number;
  name: string;
  value: number;
  sub: number;
  x: number;
  y: number;
  w: number;
  h: number;
  ly: number;
  color: string;
};
export type Link = {
  key: string;
  seg: number;
  a: string;
  b: string;
  value: number;
  sub: number;
  xa: number;
  xb: number;
  ya: number;
  yb: number;
  h: number;
  color: string;
};
export type Geometry = {
  nodes: Node[];
  links: Link[];
  total: number;
  k: number;
  stacked: boolean;
  gutter: [number, number];
  top: number;
};

const hex = (c: string) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(c.trim());
  const n = m ? parseInt(m[1], 16) : 0x888888;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
export const luma = (c: string) => {
  const [r, g, b] = hex(c).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export function mix(c: string, to: string, t: number) {
  const a = hex(c);
  const b = hex(to);
  return (
    '#' +
    a
      .map((v, i) => Math.round(v + (b[i] - v) * t))
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
  );
}
export const ink = (c: string) => (luma(c) > 0.33 ? '#16181b' : '#ffffff');

const NAME_PX = 6.2;
const VALUE_PX = 7.2;

export function fit(name: string, px: number) {
  const max = Math.max(3, Math.floor(px / NAME_PX));
  return name.length > max ? name.slice(0, max - 1) + '…' : name;
}

function spread(ys: number[], lo: number, hi: number, gap: number) {
  const out = [...ys];
  for (let i = 0; i < out.length; i++) out[i] = Math.max(out[i], i ? out[i - 1] + gap : lo);
  for (let i = out.length - 1; i >= 0; i--)
    out[i] = Math.min(out[i], i < out.length - 1 ? out[i + 1] - gap : hi);
  for (let i = 0; i < out.length; i++) out[i] = Math.max(out[i], lo);
  return out;
}

export function layout(
  paths: Path[],
  W: number,
  H: number,
  pick: Pick | undefined,
  colors: Colors,
  dark: boolean,
  label: (v: number) => string,
  mark = false
): Geometry {
  const totals = [new Map<string, number>(), new Map<string, number>(), new Map<string, number>()];
  const subs = [new Map<string, number>(), new Map<string, number>(), new Map<string, number>()];
  const segs = [new Map<string, number>(), new Map<string, number>()];
  const segSub = [new Map<string, number>(), new Map<string, number>()];
  const owner = new Map<string, Map<string, number>>();
  for (const path of paths) {
    const [p, m, j, v] = path;
    if (!(v > 0)) continue;
    add(totals[0], p, v);
    add(totals[1], m, v);
    add(totals[2], j, v);
    add(segs[0], p + SEP + m, v);
    add(segs[1], m + SEP + j, v);
    if (!owner.has(m)) owner.set(m, new Map());
    add(owner.get(m)!, p, v);
    // A pick wins; otherwise the persistent mark lights each path's persistent share.
    const lit = pick ? (hits(path, pick) ? v : 0) : mark ? Math.min(path[4] ?? 0, v) : 0;
    if (lit > 0) {
      add(subs[0], p, lit);
      add(subs[1], m, lit);
      add(subs[2], j, lit);
      add(segSub[0], p + SEP + m, lit);
      add(segSub[1], m + SEP + j, lit);
    }
  }
  const total = [...totals[0].values()].reduce((a, b) => a + b, 0) || 1;
  const order0 = [...totals[0]].sort((a, b) => b[1] - a[1]).map(([n]) => n);
  const productOf = (m: string) =>
    [...(owner.get(m) ?? new Map<string, number>())].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
  const last = (n: string) => (n === OTHER || n === UNASSIGNED ? 1 : 0);
  const order1 = [...totals[1]]
    .sort(
      (a, b) =>
        last(a[0]) - last(b[0]) ||
        order0.indexOf(productOf(a[0])) - order0.indexOf(productOf(b[0])) ||
        b[1] - a[1]
    )
    .map(([n]) => n);
  const order2 = [...totals[2]]
    .sort((a, b) => last(a[0]) - last(b[0]) || b[1] - a[1])
    .map(([n]) => n);
  const orders = [order0, order1, order2];

  const lift = (c: string) => (dark && luma(c) < 0.12 ? mix(c, '#ffffff', 0.38) : c);
  const productColor = (p: string) => lift(colors.product[p] ?? '#8a877f');
  const modelColor = (m: string) =>
    lift(colors.model[m] ?? colors.product[productOf(m)] ?? '#b3b0a8');
  const projectColor = dark ? '#d9d5cc' : '#2a2d31';

  const top = 22;
  const avail = H - top - 6;
  const minGap = 3;
  const k = Math.min(...orders.map((o) => (avail - Math.max(0, o.length - 1) * minGap) / total));
  const stacked = order2.length * 28 <= avail;
  const width = (names: string[], col: number, both: boolean) =>
    Math.max(
      0,
      ...names.map((n) => {
        const v = label(totals[col].get(n) ?? 0).length * VALUE_PX;
        const nm = n.length * NAME_PX;
        return both ? Math.max(nm, v) : nm + v + 4;
      })
    ) + 8;
  const left = Math.min(Math.max(width(order0, 0, true), 52), W * 0.24);
  const right = Math.min(Math.max(width(order2, 2, stacked), 56), W * (stacked ? 0.26 : 0.32));
  const side = 10;
  const midW = Math.min(Math.max(W * 0.19, 62), 130);
  const x0 = left;
  const x2 = W - right - side;
  const x1 = (x0 + side + x2) / 2 - midW / 2;
  const xs = [x0, x1, x2];
  const ws = [side, midW, side];

  const nodes: Node[] = [];
  const at = [new Map<string, Node>(), new Map<string, Node>(), new Map<string, Node>()];
  orders.forEach((order, col) => {
    const hs = order.map((n) => Math.max((totals[col].get(n) ?? 0) * k, 2));
    const used = hs.reduce((a, b) => a + b, 0);
    const gap = order.length > 1 ? Math.min(26, (avail - used) / (order.length - 1)) : 0;
    let y = top + (avail - used - gap * (order.length - 1)) / 2;
    order.forEach((name, i) => {
      const node: Node = {
        col,
        name,
        value: totals[col].get(name) ?? 0,
        sub: subs[col].get(name) ?? 0,
        x: xs[col],
        y,
        w: ws[col],
        h: hs[i],
        ly: y + hs[i] / 2,
        color: col === 0 ? productColor(name) : col === 1 ? modelColor(name) : projectColor,
      };
      nodes.push(node);
      at[col].set(name, node);
      y += hs[i] + gap;
    });
  });
  for (const col of [0, 2]) {
    const list = nodes.filter((n) => n.col === col).sort((a, b) => a.ly - b.ly);
    const gap = col === 2 && !stacked ? 15 : 28;
    const ys = spread(
      list.map((n) => n.ly),
      top + 10,
      H - 14,
      gap
    );
    list.forEach((n, i) => (n.ly = ys[i]));
  }

  const links: Link[] = [];
  for (const s of [0, 1]) {
    const list = [...segs[s]].map(([key, value]) => {
      const [a, b] = key.split(SEP);
      return { key, a, b, value };
    });
    const ia = (n: string) => orders[s].indexOf(n);
    const ib = (n: string) => orders[s + 1].indexOf(n);
    const inOff = new Map<string, number>();
    const inc = new Map<string, number>();
    for (const l of [...list].sort((p, q) => ib(p.b) - ib(q.b) || ia(p.a) - ia(q.a))) {
      inOff.set(l.key, inc.get(l.b) ?? 0);
      inc.set(l.b, (inc.get(l.b) ?? 0) + l.value * k);
    }
    const outc = new Map<string, number>();
    for (const l of list.sort((p, q) => ia(p.a) - ia(q.a) || ib(p.b) - ib(q.b))) {
      const na = at[s].get(l.a)!;
      const nb = at[s + 1].get(l.b)!;
      const ya = na.y + (outc.get(l.a) ?? 0);
      outc.set(l.a, (outc.get(l.a) ?? 0) + l.value * k);
      links.push({
        key: s + SEP + l.key,
        seg: s,
        a: l.a,
        b: l.b,
        value: l.value,
        sub: segSub[s].get(l.key) ?? 0,
        xa: na.x + na.w,
        xb: nb.x,
        ya,
        yb: nb.y + (inOff.get(l.key) ?? 0),
        h: l.value * k,
        color: modelColor(s === 0 ? l.b : l.a),
      });
    }
  }
  return { nodes, links, total, k, stacked, gutter: [left - 8, right - 8], top };
}

export function ribbon(xa: number, ya: number, xb: number, yb: number, h: number) {
  const xm = (xa + xb) / 2;
  const f = (v: number) => v.toFixed(1);
  return (
    `M${f(xa)},${f(ya)}C${f(xm)},${f(ya)} ${f(xm)},${f(yb)} ${f(xb)},${f(yb)}` +
    `L${f(xb)},${f(yb + h)}C${f(xm)},${f(yb + h)} ${f(xm)},${f(ya + h)} ${f(xa)},${f(ya + h)}Z`
  );
}
