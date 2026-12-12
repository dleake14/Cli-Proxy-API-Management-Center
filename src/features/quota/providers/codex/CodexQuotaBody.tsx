/**
 * Codex 额度渲染体：套餐 chip 行（elite=Pro 20x 液态铂金 / premium=金卡）、
 * 重置积分明细、用量窗口水位条。
 */

import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { CodexQuotaState } from '@/types';
import {
  normalizePlanType,
  resolvePlanTier,
  PREMIUM_CODEX_PLAN_TYPES,
  buildResetDisplay,
  formatInstantShort,
  parseIsoToMs,
  resolveResetMs,
} from '@/utils/quota';
import { formatDateTimeValue } from '@/utils/format';
import { useNow } from '@/hooks/useNow';
import { QuotaMeter } from '../../components/QuotaMeter';
import { QuotaResetLabel } from '../../components/QuotaResetLabel';
import { collectQuotaRowInstants, pickUrgentRowId, resetCreditRowId } from '../../resetSchedule';
import { planResetCreditUse } from '../../resetCreditPlan';
import { useUsagePaceFeed } from '../../useUsagePaceFeed';
import { isHiddenCodexWindow } from '../../windowVisibility';
import { ExtraUsageStrip } from '../../ExtraUsageStrip';
import type { QuotaBodyProps, QuotaClassMap } from '../../types';

const getPlanValueClass = (planType: string | null, classes: QuotaClassMap): string => {
  // elite/premium 顺序契约由 resolvePlanTier 承载（tests/quotaPlanTier.test.ts 守护）。
  const tier = resolvePlanTier(planType);
  if (tier === 'elite') return classes.elitePlanValue;
  if (tier === 'premium') return classes.premiumPlanValue;
  return classes.codexPlanValue;
};

/** Required-burn trend: straight line from current remaining to zero at the target. Pure; needs no new data. */
function BurnTrendSvg({
  nowMs,
  useByMs,
  useByLabel,
  remaining,
}: {
  nowMs: number;
  useByMs: number;
  useByLabel: string;
  remaining: number;
}) {
  const W = 360;
  const H = 116;
  const padL = 30;
  const padR = 10;
  const padT = 8;
  const padB = 16;
  const span = Math.max(1, useByMs - nowMs);
  const x = (t: number) => padL + ((t - nowMs) / span) * (W - padL - padR);
  const y = (p: number) => padT + (1 - Math.max(0, Math.min(100, p)) / 100) * (H - padT - padB);
  const startX = x(nowMs);
  const startY = y(remaining);
  const endX = x(useByMs);
  const endY = y(0);
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      width="100%"
      role="img"
      aria-label={`Required trend: ${Math.round(remaining)}% now to 0% by ${useByLabel}`}
    >
      <title>{`Required trend to empty by ${useByLabel}`}</title>
      {[0, 50, 100].map((grid) => (
        <g key={grid}>
          <line x1={padL} x2={W - padR} y1={y(grid)} y2={y(grid)} stroke="#999" strokeWidth={0.5} />
          <text x={padL - 4} y={y(grid) + 3} textAnchor="end" fontSize={9} fill="#888">
            {grid}
          </text>
        </g>
      ))}
      <text x={startX} y={H - 4} textAnchor="start" fontSize={9} fill="#888">
        now
      </text>
      <text x={endX} y={H - 4} textAnchor="end" fontSize={9} fill="#888">
        {useByLabel}
      </text>
      <line x1={startX} y1={startY} x2={endX} y2={endY} stroke="currentColor" strokeWidth={2} />
      <circle cx={startX} cy={startY} r={3} fill="currentColor" />
      <circle cx={endX} cy={endY} r={3} fill="currentColor" />
      <text
        x={Math.min(startX + 6, W - padR)}
        y={Math.max(startY - 6, padT + 4)}
        fontSize={10}
        fontWeight={700}
      >
        {Math.round(remaining)}%
      </text>
      <text
        x={Math.max(endX - 6, padL)}
        y={endY - 6}
        textAnchor="end"
        fontSize={10}
        fontWeight={700}
      >
        0%
      </text>
    </svg>
  );
}

export function CodexQuotaBody({ quota, classes }: QuotaBodyProps<CodexQuotaState>) {
  const { t, i18n } = useTranslation();
  const now = useNow();
  const locale = i18n.resolvedLanguage;
  const windows = quota.windows;
  const visibleWindows = useMemo(
    () => windows.filter((window) => !isHiddenCodexWindow(window)),
    [windows]
  );
  // Windows and reset credits compete for the same emphasis, but only during
  // the final hour before the reset or expiry.
  const soonestRowId = useMemo(
    () =>
      pickUrgentRowId(collectQuotaRowInstants('codex', { ...quota, windows: visibleWindows }), now),
    [quota, visibleWindows, now]
  );
  // Burn-down plan for the soonest reset credit that expires inside the window.
  // Display only: the card never consumes a credit on the user's behalf.
  const feedGoal = useUsagePaceFeed().feed?.reset_plan;
  const resetPlan = useMemo(() => planResetCreditUse(quota, now, feedGoal), [quota, now, feedGoal]);
  const planType = quota.planType ?? null;
  const subscriptionActiveUntil = quota.subscriptionActiveUntil ?? null;
  const rateLimitResetCreditsAvailableCount = quota.rateLimitResetCreditsAvailableCount ?? null;
  const rateLimitResetCredits = quota.rateLimitResetCredits ?? [];
  const rateLimitResetCreditsError = quota.rateLimitResetCreditsError ?? '';

  const getPlanLabel = (pt?: string | null): string | null => {
    const normalized = normalizePlanType(pt);
    if (!normalized) return null;
    if (normalized === 'pro') return t('codex_quota.plan_pro');
    if (PREMIUM_CODEX_PLAN_TYPES.has(normalized) && normalized !== 'pro') {
      return t('codex_quota.plan_prolite');
    }
    if (normalized === 'plus') return t('codex_quota.plan_plus');
    if (normalized === 'team') return t('codex_quota.plan_team');
    if (normalized === 'free') return t('codex_quota.plan_free');
    return pt || normalized;
  };

  const planLabel = getPlanLabel(planType);
  const planValueClass = getPlanValueClass(planType, classes);

  // Renewal was the one date on this card in a different shape (a full
  // toLocaleString). Reformatted from the instant so it reads like the rest,
  // falling back to the old rendering when the payload isn't parseable.
  const subscriptionMs = resolveResetMs([subscriptionActiveUntil]);
  const expiryDisplay = subscriptionActiveUntil
    ? buildResetDisplay(
        subscriptionMs === null ? formatDateTimeValue(subscriptionActiveUntil) : null,
        subscriptionMs,
        now,
        locale
      )
    : null;

  return (
    <>
      <ExtraUsageStrip providerId="codex" />
      {(planLabel || expiryDisplay || rateLimitResetCreditsAvailableCount !== null) && (
        <div className={classes.codexPlan}>
          {planLabel && (
            <span className={classes.codexPlanItem}>
              <span className={classes.codexPlanLabel}>{t('codex_quota.plan_label')}</span>
              <span className={planValueClass}>{planLabel}</span>
            </span>
          )}
          {expiryDisplay && (
            <span className={classes.codexPlanItem}>
              <span className={classes.codexPlanLabel}>{t('codex_quota.expires_label')}</span>
              <span className={classes.codexPlanValue}>{expiryDisplay.absolute}</span>
              {expiryDisplay.relative && (
                <span className={classes.quotaResetRelative}>{expiryDisplay.relative}</span>
              )}
            </span>
          )}
          {rateLimitResetCreditsAvailableCount !== null && (
            <span className={classes.codexPlanItem}>
              <span className={classes.codexPlanLabel}>{t('codex_quota.reset_credits_label')}</span>
              <span className={classes.codexPlanValue}>
                {rateLimitResetCreditsAvailableCount.toString()}
              </span>
            </span>
          )}
        </div>
      )}
      {rateLimitResetCredits.length > 0 ? (
        <div className={classes.codexResetCredits}>
          <div className={classes.codexResetCreditsTitle}>
            {t('codex_quota.reset_credits_expiry_label', {
              timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'local time',
            })}
          </div>
          {rateLimitResetCredits.map((credit, index) => {
            const expiresAtMs = parseIsoToMs(credit.expiresAt);
            const expiresDisplay = buildResetDisplay(
              expiresAtMs === null ? credit.expiresAt : formatInstantShort(expiresAtMs),
              expiresAtMs,
              now,
              locale
            );
            // One expression for both the key and the highlight — two copies
            // that drift would emphasize the wrong row.
            const rowId = resetCreditRowId(credit, index);
            const soon = rowId === soonestRowId;
            return (
              <div
                key={rowId}
                className={
                  soon
                    ? `${classes.codexResetCreditRow} ${classes.codexResetCreditRowSoon}`
                    : classes.codexResetCreditRow
                }
                title={soon ? t('quota_management.soonest_row_hint') : undefined}
              >
                <span className={classes.codexResetCreditLabel}>
                  {t('codex_quota.reset_credit_number', { index: index + 1 })}
                </span>
                <span className={classes.codexResetCreditTime}>
                  {expiresDisplay && (
                    <QuotaResetLabel display={expiresDisplay} classes={classes} soon={soon} />
                  )}
                </span>
              </div>
            );
          })}
        </div>
      ) : rateLimitResetCreditsError ? (
        <div className={classes.codexResetCreditsError}>
          {t('codex_quota.reset_credits_expiry_failed', {
            message: rateLimitResetCreditsError,
          })}
        </div>
      ) : null}
      {resetPlan &&
        (() => {
          const useBy = buildResetDisplay(
            formatInstantShort(resetPlan.useByMs),
            resetPlan.useByMs,
            now,
            locale
          );
          const wasteAt = buildResetDisplay(
            formatInstantShort(resetPlan.wasteAtMs),
            resetPlan.wasteAtMs,
            now,
            locale
          );
          const urgent = resetPlan.phase !== 'burn';
          const burnValue =
            resetPlan.remainingPercent === null || resetPlan.burnPerDayPercent === null
              ? t('codex_quota.reset_plan_burn_unknown')
              : t('codex_quota.reset_plan_burn_value', {
                  remaining: Math.round(resetPlan.remainingPercent),
                  rate: Math.round(resetPlan.burnPerDayPercent),
                });
          return (
            <details
              className={
                urgent
                  ? `${classes.codexResetPlan} ${classes.codexResetPlanUrgent}`
                  : classes.codexResetPlan
              }
              data-reset-plan-phase={resetPlan.phase}
            >
              <summary className={classes.codexResetPlanTitle}>
                {resetPlan.phase === 'spend'
                  ? t('codex_quota.reset_plan_spend_now')
                  : resetPlan.phase === 'late'
                    ? t('codex_quota.reset_plan_late')
                    : t('codex_quota.reset_plan_title', {
                        index: resetPlan.creditIndex,
                        when: useBy?.absolute ?? '',
                      })}
              </summary>
              {resetPlan.phase === 'burn' && useBy && (
                <div className={classes.codexResetPlanLine}>
                  <span>{t('codex_quota.reset_plan_target')}</span>
                  <span className={classes.codexResetPlanValue}>
                    {useBy.relative ?? useBy.absolute}
                  </span>
                </div>
              )}
              <div className={classes.codexResetPlanLine}>
                <span>{t('codex_quota.reset_plan_burn')}</span>
                <span className={classes.codexResetPlanValue}>{burnValue}</span>
              </div>
              {wasteAt && (
                <div className={classes.codexResetPlanLine}>
                  <span>{t('codex_quota.reset_plan_waste_expiry')}</span>
                  <span className={classes.codexResetPlanValue}>
                    {wasteAt.absolute}
                    {wasteAt.relative ? ` · ${wasteAt.relative}` : ''}
                  </span>
                </div>
              )}
              {resetPlan.remainingPercent !== null && resetPlan.useByMs > now && (
                <>
                  <div className={classes.codexResetPlanLine}>
                    <span>
                      {t('codex_quota.reset_plan_trend', { defaultValue: 'Required trend' })}
                    </span>
                    <span className={classes.codexResetPlanValue}>
                      {t('codex_quota.reset_plan_trend_value', {
                        defaultValue: '{{remaining}}% now to 0% by {{when}}',
                        remaining: Math.round(resetPlan.remainingPercent),
                        when: useBy?.absolute ?? '',
                      })}
                    </span>
                  </div>
                  <BurnTrendSvg
                    nowMs={now}
                    useByMs={resetPlan.useByMs}
                    useByLabel={useBy?.absolute ?? ''}
                    remaining={resetPlan.remainingPercent}
                  />
                </>
              )}
            </details>
          );
        })()}
      {(windows?.length ?? 0) === 0 ? (
        <div className={classes.quotaMessage}>{t('codex_quota.empty_windows')}</div>
      ) : (
        visibleWindows.map((window, index) => {
          const used = window.usedPercent;
          const clampedUsed = used === null ? null : Math.max(0, Math.min(100, used));
          const remaining =
            clampedUsed === null ? null : Math.max(0, Math.min(100, 100 - clampedUsed));
          const percentLabel = remaining === null ? '--' : `${Math.round(remaining)}%`;
          const windowLabel = window.labelKey
            ? t(window.labelKey, window.labelParams as Record<string, string | number>)
            : window.label;
          const resetDisplay = buildResetDisplay(window.resetLabel, window.resetAtMs, now, locale);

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
