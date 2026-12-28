import {
  CardOnlyDisplaySchema,
  type CardOnlyInput,
  CardOnlyNoticeSchema,
  type CardOnlyOutcome,
  CardOnlyOutcomeResultSchema,
  CardOnlyResultSchema,
  type CardOnlySave,
  type CardOnlyView,
} from '../../../shared/contracts/scan-card-only.ts';
import type { ScanRequest } from './scan-api-support.ts';

export function cardCalls(request: ScanRequest) {
  return {
    previewCardOnly: (body: CardOnlyInput, signal: AbortSignal) =>
      request('POST', '/profile-desk/card-only/preview', CardOnlyNoticeSchema, body, {
        sensitive: true,
        signal,
      }),
    saveCardOnly: (body: CardOnlySave, signal: AbortSignal) =>
      request('POST', '/profile-desk/card-only/save', CardOnlyResultSchema, body, {
        sensitive: true,
        signal,
      }),
    viewCardOnly: (body: CardOnlyView, signal: AbortSignal) =>
      request('POST', '/profile-desk/card-only/view', CardOnlyDisplaySchema, body, {
        sensitive: true,
        signal,
      }),
    outcomeCardOnly: (body: CardOnlyOutcome, signal: AbortSignal) =>
      request('POST', '/profile-desk/card-only/outcome', CardOnlyOutcomeResultSchema, body, {
        sensitive: true,
        signal,
      }),
  };
}
