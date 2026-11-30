import { AI_COPY } from '../../shared/copy/assistant.ts';
import { AppError } from './errors-core.ts';

/** 503 `AI_UNAVAILABLE`: no provider key, the platform switch is off, or the org turned the assistant off. */
export class AiUnavailableError extends AppError {
  constructor(message: string = AI_COPY.unavailable) {
    super('AI_UNAVAILABLE', 503, message);
  }
}
/** 503 `AI_BUDGET_PAUSED`: the platform's monthly budget, open reservations included, is spent. */
export class AiBudgetPausedError extends AppError {
  constructor(message: string = AI_COPY.paused) {
    super('AI_BUDGET_PAUSED', 503, message);
  }
}
/** 503 `AI_SHARE_PAUSED`: the platform budget is past its reserve line and the org has already drawn its share. */
export class AiSharePausedError extends AppError {
  constructor(message: string = AI_COPY.paused) {
    super('AI_SHARE_PAUSED', 503, message);
  }
}
/** 403 `AI_CREDITS_EXHAUSTED`: the org's monthly credits cannot cover another run. */
export class AiCreditsExhaustedError extends AppError {
  constructor(message: string = AI_COPY.exhausted) {
    super('AI_CREDITS_EXHAUSTED', 403, message);
  }
}
/** 429 `AI_DAILY_LIMIT`: the org's daily credit ceiling is reached. */
export class AiDailyLimitError extends AppError {
  constructor(message: string = AI_COPY.daily) {
    super('AI_DAILY_LIMIT', 429, message);
  }
}
/** 409 `AI_RUN_ACTIVE`: the org already has as many open runs as it may. */
export class AiRunActiveError extends AppError {
  constructor(message: string = AI_COPY.runActive) {
    super('AI_RUN_ACTIVE', 409, message);
  }
}
/** 409 `AI_PROPOSAL_STALE`: the template or pass moved after the proposal was made. */
export class AiProposalStaleError extends AppError {
  constructor(message: string = AI_COPY.proposalStale) {
    super('AI_PROPOSAL_STALE', 409, message);
  }
}
