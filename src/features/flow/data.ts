/** Live product → model → project paths for the Flow page. */
export type Path = [string, string, string, number];
type Meter = {
  lane: string;
  name: string;
  value: number | null;
  method: string | null;
  at: string | null;
};
export type Kpi = {
  label: string;
  usd: number;
  tokens: number;
  sessions: number;
  cache: number;
  avg: number;
  vs_avg: number;
  prev: number;
  vs_prev: number;
};
export type Colors = { product: Record<string, string>; model: Record<string, string> };
export type Feed = {
  day: string;
  generated: string;
  paths: Path[];
  colors: Colors;
  kpi?: Kpi;
  meters: Meter[];
};
const zone = 'America/Chicago';
export const clock = (at: string) =>
  new Date(at).toLocaleTimeString([], { timeZone: zone, hour: 'numeric', minute: '2-digit' });

export async function loadFeed(lane: string, signal: AbortSignal): Promise<Feed> {
  const url = new URL('/quota-crosswalk?view=flow&fmt=paths&lane=' + lane, window.location.href);
  if (url.port !== '8317') url.port = '6680';
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(url, {
      cache: 'no-store',
      signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
    });
    if (!res.ok) throw Error('Flow');
    const feed = await res.json();
    if (typeof feed.day !== 'string' || !Array.isArray(feed.meters)) throw Error('Flow');
    feed.paths = Array.isArray(feed.paths) ? feed.paths : [];
    feed.colors = feed.colors ?? { product: {}, model: {} };
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: zone }).format(new Date());
    const age = Date.now() - Date.parse(feed.generated);
    if (feed.day === today && age < (attempt ? 150000 : 55000)) return feed as Feed;
    if (!attempt) await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw Error('Stale');
}

export function money(v: number) {
  if (v <= 0) return '$0';
  if (v < 0.01) return '<$0.01';
  if (v >= 100) return '$' + Math.round(v).toLocaleString('en-US');
  if (v >= 10) return '$' + v.toFixed(0);
  return '$' + v.toFixed(2);
}
export const points = (v: number) => (v <= 0 ? '0%' : v < 0.01 ? '<0.01%' : v.toFixed(2) + '%');
export const signed = (v: number) => (v > 0 ? '+' : '') + v.toFixed(1) + '%';
export function compact(v: number) {
  if (v >= 1e9) return (v / 1e9).toFixed(2) + 'B';
  if (v >= 1e6) return (v / 1e6).toFixed(1) + 'M';
  if (v >= 1e3) return (v / 1e3).toFixed(1) + 'K';
  return String(v);
}
