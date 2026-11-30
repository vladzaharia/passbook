import { expect, it } from 'vitest';
import {
  AiBudgetPausedError,
  AiCreditsExhaustedError,
  AiDailyLimitError,
  AiProposalStaleError,
  AiRunActiveError,
  AiSharePausedError,
  AiUnavailableError,
  AppError,
} from './errors.ts';

it('maps each assistant error to a stable code and status', () => {
  const rows: [AppError, string, number][] = [
    [new AiUnavailableError(), 'AI_UNAVAILABLE', 503],
    [new AiBudgetPausedError(), 'AI_BUDGET_PAUSED', 503],
    [new AiSharePausedError(), 'AI_SHARE_PAUSED', 503],
    [new AiCreditsExhaustedError(), 'AI_CREDITS_EXHAUSTED', 403],
    [new AiDailyLimitError(), 'AI_DAILY_LIMIT', 429],
    [new AiRunActiveError(), 'AI_RUN_ACTIVE', 409],
    [new AiProposalStaleError(), 'AI_PROPOSAL_STALE', 409],
  ];
  for (const [error, code, status] of rows) {
    expect(error).toBeInstanceOf(AppError);
    expect([error.code, error.status]).toEqual([code, status]);
  }
});
