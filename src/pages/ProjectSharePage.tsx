import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { resolveUsageSidecarUrl } from '@/utils/quota/sidecarUrl';
import styles from './ProjectSharePage.module.scss';

const PROJECT_SHARE_PATH = '/project-share';
const LOAD_TIMEOUT_MS = 35_000;
const RETRY_MS = 5_000;

function pageUrls(): string[] {
  const local = new URL(PROJECT_SHARE_PATH, window.location.href).href;
  if (window.location.port === '8317') return [local];
  const bridge = new URL(local);
  bridge.port = '5173';
  return [
    ...new Set([
      local, bridge.href,
      resolveUsageSidecarUrl(PROJECT_SHARE_PATH),
    ]),
  ];
}

async function loadPage(url: string, signal: AbortSignal): Promise<string | null> {
  const res = await fetch(url, { cache: 'no-store', signal });
  if (!res.ok || !res.headers.get('content-type')?.includes('text/html')) return null;
  const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
  if (doc.title !== 'Project Share' || !doc.querySelector('#share-root')) return null;
  const base = doc.createElement('base');
  base.href = url;
  doc.head.prepend(base);
  const responsive = doc.createElement('style');
  responsive.textContent = '@media (max-width: 460px) { #table { max-width: 100%; overflow-x: auto; } }';
  doc.head.append(responsive);
  return '<!doctype html>\n' + doc.documentElement.outerHTML;
}

export function ProjectSharePage() {
  const { t } = useTranslation();
  const [html, setHtml] = useState<string>();
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const controllers = new Set<AbortController>();
    let checking = false;
    let ready = false;
    const check = async () => {
      if (cancelled || checking || ready) return;
      window.clearTimeout(timer);
      checking = true;
      try {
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
                setHtml(content);
                controllers.forEach((pending) => pending.abort());
              }
            } catch {
              // Another source can still succeed. Retry after every source fails.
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
      void check();
    };
    void check();
    window.addEventListener('online', resume);
    window.addEventListener('focus', resume);
    return () => {
      cancelled = true;
      controllers.forEach((pending) => pending.abort());
      window.clearTimeout(timer);
      window.removeEventListener('online', resume);
      window.removeEventListener('focus', resume);
    };
  }, []);

  return (
    <div className={styles.page}>
      <nav className={styles.relatedLinks} aria-label={t('project_share.title')}>
        <Link to="/ledger">{t('nav.ledger')}</Link>
      </nav>
      {html ? (
        <iframe className={styles.frame} srcDoc={html} title="Project share" />
      ) : (
        <div className={styles.fallback} role="status">
          {t(retrying ? 'project_share.reconnecting' : 'project_share.loading')}
        </div>
      )}
    </div>
  );
}
