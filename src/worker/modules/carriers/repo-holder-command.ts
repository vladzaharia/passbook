import type { Grant } from '../../platform/authority.ts';
import type { CardControlAuthority } from '../../platform/authority-card-control.ts';
import { exists } from '../../platform/authority-cond.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

export function writeControl(
  g: Grant,
  ctx: ServiceContext,
  passId: string,
  profileId: string,
  control: CardControlAuthority,
  now: number,
  replacementId: string | null,
) {
  const id = ctx.ids.id();
  g.insertSelect(
    'carrier_holder_actions',
    [
      'id',
      'profile_id',
      'pass_id',
      'assignment_id',
      'generation',
      'binding_id',
      'expected_revision',
      'operation',
      'replacement_id',
      'created_at',
    ],
    [
      id,
      profileId,
      passId,
      control.assignmentId,
      control.generation,
      control.bindingId,
      control.preferenceRevision,
      control.operation,
      replacementId,
      now,
    ],
  );
  g.assert('lineage', [
    exists('carrier_holder_actions', { id, pass_id: passId, assignment_id: control.assignmentId }),
  ]);
}
