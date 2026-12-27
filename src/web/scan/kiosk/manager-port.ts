import type { z } from 'zod';
import type { TagRead } from '../../../shared/contracts/nfc-tags.ts';
import type { CardOnlyNotice, CardValues } from '../../../shared/contracts/scan-card-only.ts';
import type { DeskCaseSchema } from '../../../shared/contracts/scan-profile-desk.ts';

export type ManagerCase = z.infer<typeof DeskCaseSchema>;
export type ManagerPresentation = {
  reference: string;
  expiresAt: number;
  actionId: string;
  idempotencyKey: string;
};
type Tap = { tag: TagRead; idempotencyKey: string };

// The server issues the reservation after a fresh physical tap under the manager's current binding.
// Only the opaque reservation may be opened. Nothing here can approve an ordinary guest scan.
export interface KioskManagerPort {
  reserve(tap: Tap, signal: AbortSignal): Promise<ManagerPresentation>;
  open(proof: ManagerPresentation, signal: AbortSignal, attemptId: string): Promise<ManagerCase>;
  resolve(current: ManagerCase, action: 'reset' | 'skip', signal: AbortSignal): Promise<void>;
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
  ): Promise<void>;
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
  ): Promise<void>;
  cancel(current: ManagerCase): Promise<void>;
}

export type ManagerScreen = { s: 'manager'; until: number } & (
  | { step: 'tap' | 'opening' }
  | { step: 'choices' | 'cardTap' | 'checking' | 'saving'; current: ManagerCase }
  | { step: 'display'; current: ManagerCase; receiptId: string; values: CardValues }
  | { step: 'form'; current: ManagerCase; notice: CardOnlyNotice }
);
