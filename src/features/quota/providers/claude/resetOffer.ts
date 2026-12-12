/**
 * One Claude manual free reset from the operator report. The OAuth usage API
 * reports recurring quota windows but not this credit, so keep it separate.
 * Date-only expiry uses an assumed end-of-day America/Chicago timestamp.
 */

export type ClaudeResetOffer = {
  id: string;
  /** Expiry date as claude.ai prints it. */
  expiresLabel: string;
  /** End of the expiry day in America/Chicago; claude.ai shows no clock time. */
  expiresAtMs: number;
  /** How the offer was read, e.g. "operator reading". */
  method: string;
  /** When the operator reported the offer, America/Chicago. */
  recordedAtLabel: string;
};

// Free weekly reset from the operator report (David, 2026-12-11) and the Anthropic OAuth usage grant read (2026-11-11, expiry 2026-12-16T04:59Z). Used state lives in the Usage project's state/codex-reset-credits.json.
export const CLAUDE_RESET_OFFERS: readonly ClaudeResetOffer[] = [
  {
    id: 'claude-free-reset-oct-2026',
    expiresLabel: 'Dec 15, 2026, 10:59 PM CT',
    expiresAtMs: Date.parse('2026-12-16T04:59:00Z'),
    method: 'operator report',
    recordedAtLabel: 'Dec 11, 2026',
  },
];

/** Offers not yet expired at `nowMs`, soonest expiry first. */
export function activeClaudeResetOffers(
  nowMs: number,
  offers: readonly ClaudeResetOffer[] = CLAUDE_RESET_OFFERS
): ClaudeResetOffer[] {
  return offers
    .filter((offer) => offer.expiresAtMs > nowMs)
    .sort((a, b) => a.expiresAtMs - b.expiresAtMs);
}
