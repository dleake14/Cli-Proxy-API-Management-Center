/**
 * Claude 额度渲染体：套餐/额外用量 chip 行 + 用量窗口水位条。
 */

import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { ClaudeQuotaState } from '@/types';
import { buildResetDisplay } from '@/utils/quota';
import { useNow } from '@/hooks/useNow';
import { QuotaMeter } from '../../components/QuotaMeter';
import { QuotaResetLabel } from '../../components/QuotaResetLabel';
import { collectQuotaRowInstants, pickUrgentRowId } from '../../resetSchedule';
import { ExtraUsageStrip } from '../../ExtraUsageStrip';
import type { QuotaBodyProps } from '../../types';
import { activeClaudeResetOffers } from './resetOffer';
import { claudeFableShare } from './data';

export function ClaudeQuotaBody({ quota, classes }: QuotaBodyProps<ClaudeQuotaState>) {
  const { t, i18n } = useTranslation();
  const now = useNow();
  const soonestRowId = useMemo(
    () => pickUrgentRowId(collectQuotaRowInstants('claude', quota), now),
    [quota, now]
  );
  const windows = quota.windows ?? [];
  const extraUsage = quota.extraUsage ?? null;
  const planType = quota.planType ?? null;
  const resetOffers = useMemo(() => activeClaudeResetOffers(now), [now]);
  const fableShare = claudeFableShare(windows);

  return (
    <>
      <ExtraUsageStrip providerId="claude" />
      {planType && (
        <div className={classes.codexPlan}>
          <span className={classes.codexPlanLabel}>{t('claude_quota.plan_label')}</span>
          <span className={classes.codexPlanValue}>{t(`claude_quota.${planType}`)}</span>
        </div>
      )}
      {extraUsage && extraUsage.is_enabled && (
        <div className={classes.codexPlan}>
          <span className={classes.codexPlanLabel}>{t('claude_quota.extra_usage_label')}</span>
          <span className={classes.codexPlanValue}>
            {`$${(extraUsage.used_credits / 100).toFixed(2)} / $${(extraUsage.monthly_limit / 100).toFixed(2)}`}
          </span>
        </div>
      )}
      {resetOffers.map((offer) => (
        <div key={offer.id} className={classes.codexPlan}>
          <span className={classes.codexPlanValue} style={{ textTransform: 'none' }}>
            {t('claude_quota.free_reset_value', { date: offer.expiresLabel })}
          </span>
        </div>
      ))}
      {fableShare && (
        <div
          role="status"
          className={classes.quotaRow}
          style={{ padding: '8px 10px', border: '1px solid var(--border-color)', borderRadius: 8 }}
        >
          <strong>{t('claude_quota.fable_share_title')}</strong>
          <span>
            {t('claude_quota.fable_share_values', {
              share: fableShare.share === null ? '--' : Math.round(fableShare.share),
              cap: fableShare.cap,
            })}
          </span>
          <span>
            {t('claude_quota.fable_share_detail', {
              fable: Math.round(fableShare.fableUsed),
              all: Math.round(fableShare.allUsed),
            })}
          </span>
          <span
            style={
              fableShare.status === 'over_cap'
                ? { color: 'var(--error-color, #dc2626)', fontWeight: 600 }
                : undefined
            }
          >
            {t(`claude_quota.fable_share_${fableShare.status}`, {
              cap: fableShare.cap,
              over: Math.round(fableShare.over),
            })}
          </span>
          {!fableShare.sameReset && <span>{t('claude_quota.fable_share_different_resets')}</span>}
          <span className={classes.quotaReset}>
            {quota.readAtMs
              ? t('claude_quota.weekly_comparison_source', {
                  time: new Date(quota.readAtMs).toLocaleString(i18n.resolvedLanguage),
                })
              : t('claude_quota.weekly_comparison_source_unknown')}
          </span>
        </div>
      )}
      {windows.length === 0 ? (
        <div className={classes.quotaMessage}>{t('claude_quota.empty_windows')}</div>
      ) : (
        windows.map((window, index) => {
          const used = window.usedPercent;
          const clampedUsed = used === null ? null : Math.max(0, Math.min(100, used));
          const remaining =
            clampedUsed === null ? null : Math.max(0, Math.min(100, 100 - clampedUsed));
          const percentLabel = remaining === null ? '--' : `${Math.round(remaining)}%`;
          const windowLabel = window.labelKey ? t(window.labelKey) : window.label;
          const resetDisplay = buildResetDisplay(
            window.resetLabel,
            window.resetAtMs,
            now,
            i18n.resolvedLanguage
          );

          const soon = window.id === soonestRowId;

          return (
            <div
              key={window.id}
              className={classes.quotaRow}
              title={soon ? t('quota_management.soonest_row_hint') : undefined}
            >
              <div className={classes.quotaRowHeader}>
                <span className={classes.quotaModel}>{windowLabel}</span>
                <div className={classes.quotaMeta}>
                  <span className={classes.quotaPercent}>{percentLabel}</span>
                  {resetDisplay && (
                    <QuotaResetLabel display={resetDisplay} classes={classes} soon={soon} />
                  )}
                </div>
              </div>
              <QuotaMeter percent={remaining} classes={classes} index={index} />
            </div>
          );
        })
      )}
    </>
  );
}
