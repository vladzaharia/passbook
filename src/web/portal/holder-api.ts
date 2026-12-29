import {
  AssignedCarrierSchema,
  BeneficiaryCardPassesSchema,
  type HolderAction,
  HolderCardsSchema,
} from '@/shared/contracts/carriers.ts';
import { OkSchema } from '@/shared/contracts/common.ts';
import {
  BeneficiaryInvitationSchema,
  BeneficiarySchema,
  type SeatPreview,
  SeatPreviewSchema,
} from '@/shared/contracts/pass-beneficiaries.ts';
import type { SharedPresentation } from '@/shared/contracts/shared-sun-presentation.ts';
import { api, PAGE_FETCH_TIMEOUT_MS } from '../lib/api.ts';

const root = '/api/v1/me/profile/passes';
export const passPath = (id: string) => `${root}/${encodeURIComponent(id)}`;
export const holderOptions = (userId: string, signal: AbortSignal) => ({
  headers: { 'x-passbook-account': userId },
  signal,
  timeoutMs: PAGE_FETCH_TIMEOUT_MS,
});

export function guestCardPasses(userId: string, signal: AbortSignal) {
  return api.get(
    `${root}/beneficiary-cards`,
    BeneficiaryCardPassesSchema,
    holderOptions(userId, signal),
  );
}

export function readCards(passId: string, userId: string, signal: AbortSignal) {
  return api.get(`${passPath(passId)}/cards`, HolderCardsSchema, holderOptions(userId, signal));
}
export function changeCard(passId: string, input: HolderAction, signal: AbortSignal) {
  return api.post(
    `${passPath(passId)}/cards`,
    OkSchema,
    input,
    holderOptions(input.expectedUserId, signal),
  );
}
export function claimCard(
  passId: string,
  userId: string,
  handoff: string,
  signal: AbortSignal,
  sharedProof?: SharedPresentation,
) {
  return api.post(
    `${passPath(passId)}/carriers`,
    AssignedCarrierSchema,
    { expectedUserId: userId, handoff, ...(sharedProof ? { sharedProof } : {}) },
    holderOptions(userId, signal),
  );
}
export function seatPreview(userId: string, invitation: string, signal: AbortSignal) {
  return api.post(
    `${root}/seat-preview`,
    SeatPreviewSchema,
    { expectedUserId: userId, invitation },
    holderOptions(userId, signal),
  );
}
export async function inviteSeat(
  userId: string,
  passId: string,
  ownerGeneration: number,
  beneficiarySlot: string,
  signal: AbortSignal,
) {
  await api.post(
    `${passPath(passId)}/test-enrollment`,
    OkSchema,
    { expectedUserId: userId, optIn: true },
    holderOptions(userId, signal),
  );
  if (signal.aborted) return;
  return api.post(
    `${passPath(passId)}/invitations`,
    BeneficiaryInvitationSchema,
    { expectedUserId: userId, mode: 'test', ownerGeneration, beneficiarySlot },
    holderOptions(userId, signal),
  );
}
export async function claimSeat(
  userId: string,
  seat: SeatPreview,
  signal: AbortSignal,
  invitation?: string,
) {
  const path = passPath(seat.passId);
  const input = { expectedUserId: userId, ...(invitation ? { invitation } : {}) };
  const options = holderOptions(userId, signal);
  await api.post(`${path}/test-enrollment`, OkSchema, { ...input, optIn: true }, options);
  if (signal.aborted) return;
  return api.post(
    `${path}/beneficiaries`,
    BeneficiarySchema,
    {
      ...input,
      mode: seat.mode,
      ownerGeneration: seat.ownerGeneration,
      beneficiarySlot: seat.beneficiarySlot,
    },
    options,
  );
}
