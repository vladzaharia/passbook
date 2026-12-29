import type { Mode } from '../../../shared/contracts/common.ts';
import type { Grant } from '../../platform/authority.ts';
import type { Check } from '../../platform/authority-checks.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

export interface RelationshipInput {
  orgId: string;
  mode: Mode;
  passId: string;
  relationshipId: string;
  relationshipGeneration: number;
  ownerGeneration: number;
  subjectId: string;
  subjectLinkId: string;
  beneficiarySlot: string;
  now: number;
}

export type PrepareRelationship = (
  ctx: ServiceContext,
  row: RelationshipInput,
) => Promise<{ checks: Check[]; write: (grant: Grant) => void }>;
