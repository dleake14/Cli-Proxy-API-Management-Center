import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { resolveUsageSidecarUrl } from '@/utils/quota/sidecarUrl';
import { quotaRefreshIntervalMs } from '@/features/quota/quotaRefreshClock';
import styles from './QuotaWindowsPage.module.scss';

const QUOTA_WINDOWS_PATH = '/quota-windows';
// A cold ledger render can take several seconds. Allow the bridge's full build budget.
const LOAD_TIMEOUT_MS = 35_000;
const RETRY_MS = 5_000;

function pageUrls(): string[] {
  const local = new URL(QUOTA_WINDOWS_PATH, window.location.href).href;
  if (window.location.port === '8317') return [local];
  const bridge = new URL(local);
  bridge.port = '5173';
  return [
    ...new Set([
      local, bridge.href,
      resolveUsageSidecarUrl(QUOTA_WINDOWS_PATH),
    ]),
  ];
}

// Temporary reminder for the Claude reset grant that expires 2026-12-10 16:00 CT.
// It renders nothing after that time. Delete this block afterwards.
const CLAUDE_RESET_EXPIRES = Date.parse('2026-12-10T22:00:00Z');

type ReminderData = {
  meters?: { id?: string; used?: number; stale?: boolean }[];
  reset_credits?: { provider?: string; expires_at?: string }[];
};

// Even pace over 06:00-18:00 CT, 100% by Thursday 15:00.
function claudeTarget(now: number): number {
  const spans = [
    ['2026-12-09T12:00:00Z', '2026-12-10T00:00:00Z'],
    ['2026-12-10T12:00:00Z', '2026-12-10T21:00:00Z'],
  ].map(([from, to]) => [Date.parse(from), Date.parse(to)]);
  const done = spans.reduce((sum, [a, b]) => sum + Math.max(0, Math.min(now, b) - a), 0);
  return (100 * done) / spans.reduce((sum, [a, b]) => sum + b - a, 0);
}

async function claudeReminder(pageUrl: string, signal: AbortSignal): Promise<string | null> {
  const now = Date.now();
  if (now >= CLAUDE_RESET_EXPIRES) return null;
  const hours = Math.ceil((CLAUDE_RESET_EXPIRES - now) / 3_600_000);
  let text = `Use Claude. Reset expires Thu 4 PM (${hours}h left)`;
  try {
    const res = await fetch(new URL('/quota-windows-data', pageUrl), {
      cache: 'no-store',
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    });
    const data = (await res.json()) as ReminderData;
    const listed = data.reset_credits?.some(
      (c) => c.provider === 'claude' && Date.parse(c.expires_at ?? '') === CLAUDE_RESET_EXPIRES
    );
    if (data.reset_credits && !listed) return null;
    const meter = data.meters?.find((m) => m.id === 'claude:weekly');
    if (meter && typeof meter.used === 'number' && !meter.stale) {
      text += `. ${Math.round(meter.used)}% used`;
      const target = claudeTarget(now);
      if (target > 0) text += `, target ${Math.round(target)}%`;
    }
  } catch {
    // The countdown still shows when the meter cannot be read.
  }
  return text;
}

async function loadPage(url: string, signal: AbortSignal): Promise<string | null> {
  const res = await fetch(url, { cache: 'no-store', signal });
  if (!res.ok || !res.headers.get('content-type')?.includes('text/html')) return null;
  const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
  // Vite's SPA fallback is also HTML: it must never count as the quota page.
  if (doc.title !== 'Quota Windows' || !doc.querySelector('#r4') || !doc.querySelector('#r5')) {
    return null;
  }
  const base = doc.createElement('base');
  base.href = url;
  doc.head.prepend(base);
  const mixUrl = new URL(window.location.href);
  if (mixUrl.port !== '8317') mixUrl.port = '6680';
  mixUrl.pathname = '/mix.html';
  mixUrl.search = '';
  mixUrl.hash = '';
  const mixLink = doc.createElement('a');
  mixLink.href = mixUrl.href;
  mixLink.target = 'usage-live-mix';
  mixLink.textContent = 'Usage Mix';
  mixLink.rel = 'noopener';
  mixLink.className = 'usage-mix-button';
  mixLink.style.cssText =
    'display:inline-flex;align-items:center;justify-content:center;min-height:48px;' +
    'padding:8px 24px;margin:0 0 12px;border-radius:10px;background:#2563eb;' +
    'color:#fff;font-size:18px;font-weight:700;text-decoration:none;box-sizing:border-box';
  doc.querySelector('h1')?.before(mixLink);
  const reminder = await claudeReminder(url, signal);
  if (reminder) {
    const pill = doc.createElement('span');
    pill.textContent = reminder;
    pill.className = 'claude-reset-reminder';
    pill.style.cssText =
      'display:inline-flex;align-items:center;min-height:48px;padding:8px 14px;' +
      'margin:0 0 12px 10px;border:2px solid #c2410c;border-radius:10px;background:#fff7ed;' +
      'color:#9a3412;font-size:15px;font-weight:700;box-sizing:border-box;vertical-align:top';
    mixLink.after(pill);
  }
  // Render the response already obtained. No second navigation or second cold build.
  // The base keeps live polling on the same endpoint, including from the bundled UI.
  return '<!doctype html>\n' + doc.documentElement.outerHTML;
}

export function QuotaWindowsPage() {
  const { t } = useTranslation();
  const [html, setHtml] = useState<string>();
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const controllers = new Set<AbortController>();
    let checking = false;
    let ready = false;
    let lastLoadedAt = 0;
    const check = async () => {
      if (cancelled || checking || ready) return;
      window.clearTimeout(timer);
      checking = true;
      try {
        // Start fallbacks while a slow source is still pending. A filtered port
        // must not hold a healthy source behind a full request timeout.
        await Promise.all(
          pageUrls().map(async (url, index) => {
            if (index > 0) await new Promise((resolve) => window.setTimeout(resolve, 2000));
            if (cancelled || ready) return;
            const request = new AbortController();
            controllers.add(request);
            const timeout = window.setTimeout(() => request.abort(), LOAD_TIMEOUT_MS);
            try {
              const content = await loadPage(url, request.signal);
              if (cancelled || ready) return;
              if (content) {
                ready = true;
                lastLoadedAt = Date.now();
                setHtml(content);
                controllers.forEach((pending) => pending.abort());
              }
            } catch {
              // Other sources can still succeed. Retry after all sources fail.
            } finally {
              window.clearTimeout(timeout);
              controllers.delete(request);
            }
          })
        );
        if (!cancelled && !ready) setRetrying(true);
      } finally {
        checking = false;
        if (!cancelled && !ready) timer = window.setTimeout(check, RETRY_MS);
      }
    };
    const resume = () => {
      if (Date.now() - lastLoadedAt >= quotaRefreshIntervalMs()) ready = false;
      void check();
    };
    const refreshTimer = window.setInterval(() => {
      resume();
    }, 15_000);
    void check();
    window.addEventListener('online', resume);
    window.addEventListener('focus', resume);
    return () => {
      cancelled = true;
      window.clearInterval(refreshTimer);
      controllers.forEach((pending) => pending.abort());
      window.clearTimeout(timer);
      window.removeEventListener('online', resume);
      window.removeEventListener('focus', resume);
    };
  }, []);

  return (
    <div className={styles.page}>
      {html ? (
        <iframe className={styles.frame} srcDoc={html} title="Quota windows" />
      ) : (
        <div className={styles.fallback} role="status">
          {t(retrying ? 'quota_windows.reconnecting' : 'quota_windows.loading')}
        </div>
      )}
    </div>
  );
}
