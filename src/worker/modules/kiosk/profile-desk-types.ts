import type { CardAssignment } from '../people/repo-exceptions.ts';
import type { StopScope } from '../people/repo-profile-stop.ts';
import type { Review } from '../scan/repo-profile-checks.ts';
import type { KioskManagerProof } from './profile-manager-proof.ts';
import type { KioskPresentationProof } from './profile-presentations.ts';

/** Server-owned scope from the original guest review and current manager session. */
export interface KioskDeskHandoff {
  manager: KioskManagerProof;
  review: Review;
  attempt: {
    id: string;
    passId: string;
    requestId: string;
    relationshipId: string;
    relationshipGeneration: number;
    actionId: string;
    operationKey: string;
    expiresAt: number;
    guestDigest: string;
    state: 'waiting' | 'closed';
  };
}

export type KioskDeskOpen = {
  handoff: KioskDeskHandoff;
  stop?: StopScope;
} & (
  | { presentation: KioskPresentationProof; basic?: never }
  | { presentation?: never; basic: CardAssignment }
);
