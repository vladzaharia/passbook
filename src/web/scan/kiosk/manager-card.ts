import {
  CardOnlyDisplaySchema,
  type CardOnlyInput,
  CardOnlyNoticeSchema,
  CardOnlyOutcomeResultSchema,
  CardOnlyResultSchema,
  CardValuesSchema,
} from '../../../shared/contracts/scan-card-only.ts';
import type { ScanRequest } from '../api/scan-api-support.ts';
import type { KioskCardPort, ManagerCase, ManagerPresentation } from './manager-port.ts';
import { prepareManagerPresentation } from './manager-presentation.ts';

const path = '/kiosk/staff/profile-desk/card-only';
type Capture = Awaited<ReturnType<typeof prepareManagerPresentation>>;
const call = (signal: AbortSignal) => ({ signal, retry: false, sensitive: true }) as const;

export function cardReview(
  request: ScanRequest,
  now: () => number,
  newId: () => string,
  actionOf: (current: ManagerCase, signal: AbortSignal) => string,
): KioskCardPort {
  let capture: Capture | undefined;
  let operation: string | undefined;
  let proof: ManagerPresentation | undefined;
  let held: { input: CardOnlyInput; presentation: string } | undefined;
  const take = (current: ManagerCase, presentation: string, signal: AbortSignal) => {
    actionOf(current, signal);
    if (!held || held.presentation !== presentation || held.input.caseId !== current.caseId)
      throw new Error('Card review expired.');
    const input = held.input;
    held = undefined;
    return { ...input, presentation };
  };
  return {
    async arm(current, idempotencyKey, signal) {
      const actionId = actionOf(current, signal);
      if (operation || !current.choices.includes('card'))
        throw new Error('Unavailable card review.');
      operation = idempotencyKey;
      proof = undefined;
      held = undefined;
      capture = await prepareManagerPresentation(
        request,
        actionId,
        idempotencyKey,
        signal,
        now,
        true,
      );
      signal.addEventListener(
        'abort',
        () => {
          if (operation === idempotencyKey) {
            capture = undefined;
            proof = undefined;
            held = undefined;
            operation = undefined;
          }
        },
        { once: true },
      );
    },
    async reserve({ tag, idempotencyKey }, signal) {
      signal.throwIfAborted();
      if (!capture || idempotencyKey !== operation) throw new Error('Missing second tap.');
      const send = capture;
      capture = undefined;
      const reserved = await send(tag);
      signal.throwIfAborted();
      if (operation !== idempotencyKey) throw new Error('Wrong reader operation.');
      proof = reserved;
      return proof;
    },
    async preview(current, reserved, signal) {
      const actionId = actionOf(current, signal);
      if (proof !== reserved || proof.expiresAt <= now() || actionId !== proof.actionId)
        throw new Error('Different card presentation.');
      proof = undefined;
      const input: CardOnlyInput = {
        caseId: current.caseId,
        presentationId: current.presentationId,
        expectedRevision: current.revision,
        idempotencyKey: reserved.idempotencyKey,
        evidence: reserved.basic
          ? { kind: 'basic', uid: reserved.basic.uid }
          : { kind: 'sun', presentation: reserved.reference },
      };
      const notice = await request(
        'POST',
        `${path}/preview`,
        CardOnlyNoticeSchema,
        input,
        call(signal),
      );
      signal.throwIfAborted();
      if (notice.caseId !== current.caseId || notice.revision !== current.revision)
        throw new Error('Different case.');
      held = { input, presentation: notice.presentation };
      return notice;
    },
    async save(current, notice, values, signal) {
      const input = take(current, notice.presentation, signal);
      return request(
        'POST',
        `${path}/save`,
        CardOnlyResultSchema,
        { ...input, volunteered: true, values: CardValuesSchema.parse(values) },
        call(signal),
      );
    },
    async view(current, notice, signal) {
      const result = await request(
        'POST',
        `${path}/view`,
        CardOnlyDisplaySchema,
        take(current, notice.presentation, signal),
        call(signal),
      );
      if (result.step !== 'display') throw new Error('View unavailable.');
      return result;
    },
    async outcome(current, receiptId, outcome, signal) {
      actionOf(current, signal);
      return request(
        'POST',
        `${path}/outcome`,
        CardOnlyOutcomeResultSchema,
        { receiptId, outcome, idempotencyKey: newId() },
        call(signal),
      );
    },
  };
}
