import type { z } from 'zod';
import type { TagRead } from '../../../shared/contracts/nfc-tags.ts';
import type { CardOnlyNotice, CardValues } from '../../../shared/contracts/scan-card-only.ts';
import type { KioskView } from '../../../shared/contracts/scan-kiosk.ts';
import type { KioskDeskAdmit } from '../../../shared/contracts/scan-kiosk-profile-admit.ts';
import type {
  DeskCaseSchema,
  DeskChallengeResultSchema,
} from '../../../shared/contracts/scan-profile-desk.ts';

export type ManagerDecision =
  | { step: 'continue'; continuation: string }
  | { step: 'reopen' | 'closed' | 'desk' };
export type ManagerCase = z.infer<typeof DeskCaseSchema>;
export type ManagerPresentation = {
  reference: string;
  expiresAt: number;
  actionId: string;
  idempotencyKey: string;
};
export type ManagerChallenge = z.infer<typeof DeskChallengeResultSchema>;
type Tap = { tag: TagRead; idempotencyKey: string };

// The server issues the reservation after a fresh physical tap under the manager's current binding.
// Only the opaque reservation may be opened. Nothing here can approve an ordinary guest scan.
export interface KioskManagerPort {
  challenge(attemptId: string, signal: AbortSignal): Promise<ManagerChallenge>;
  arm(challengeId: string, idempotencyKey: string, signal: AbortSignal): Promise<void>;
  cancelChallenge(challengeId: string): Promise<void>;
  reserve(tap: Tap, signal: AbortSignal): Promise<ManagerPresentation>;
  open(proof: ManagerPresentation, signal: AbortSignal, challengeId: string): Promise<ManagerCase>;
  resolve(
    current: ManagerCase,
    action: 'reset' | 'skip',
    signal: AbortSignal,
  ): Promise<ManagerDecision>;
  admit(body: KioskDeskAdmit, signal: AbortSignal): Promise<KioskView>;
  // Card-only actions require a separate re-presentation service on this device.
  card?: KioskCardPort;
  cancel(current: ManagerCase): Promise<void>;
}

export type ManagerScreen = { s: 'manager'; until: number } & (
  | { step: 'starting' }
  | { step: 'handoff'; challenge: ManagerChallenge }
  | { step: 'arming' | 'tap' | 'opening'; challengeId: string; idempotencyKey: string }
  | { step: 'choices' | 'cardArming' | 'saving'; current: ManagerCase }
  | { step: 'cardTap' | 'checking'; current: ManagerCase; idempotencyKey: string }
  | { step: 'display'; current: ManagerCase; receiptId: string; values: CardValues }
  | { step: 'form'; current: ManagerCase; notice: CardOnlyNotice }
);

export interface KioskCardPort {
  arm(current: ManagerCase, idempotencyKey: string, signal: AbortSignal): Promise<void>;
  reserve(tap: Tap, signal: AbortSignal): Promise<ManagerPresentation>;
  preview(
    current: ManagerCase,
    proof: ManagerPresentation,
    signal: AbortSignal,
  ): Promise<CardOnlyNotice>;
  save(
    current: ManagerCase,
    notice: CardOnlyNotice,
    values: CardValues,
    signal: AbortSignal,
  ): Promise<ManagerDecision>;
  view(
    current: ManagerCase,
    notice: CardOnlyNotice,
    signal: AbortSignal,
  ): Promise<{ receiptId: string; values: CardValues; expiresAt: number }>;
  outcome(
    current: ManagerCase,
    receiptId: string,
    outcome: 'matched' | 'mismatch',
    signal: AbortSignal,
  ): Promise<ManagerDecision>;
}
