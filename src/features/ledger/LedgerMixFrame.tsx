import { useTranslation } from 'react-i18next';
import styles from '@/pages/LedgerPage.module.scss';

export function LedgerMixFrame() {
  const { t } = useTranslation();
  const url = new URL('/mix.html', window.location.href);
  const frameUrl = new URL(url);
  if (window.location.port !== '8317') {
    url.port = '47193';
    frameUrl.port = '5173';
  }

  return (
    <section className={styles.originalMix}>
      <p className={styles.meta}>
        <a href={url.href} target="_blank" rel="noopener noreferrer">
          {t('ledger.openMix')}
        </a>
        {' | '}
        {t('ledger.mixConnection')}
      </p>
      <iframe className={styles.mixFrame} src={frameUrl.href} title={t('ledger.originalMix')} />
    </section>
  );
}
