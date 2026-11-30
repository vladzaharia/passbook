import type { Brand } from '@/shared/contracts/brands.ts';
import { StatusPill } from '@/web/ui/index.ts';

/** Apple and Google state in one vocabulary: Live, Setting up, Retiring, Not set up. */
export function idState(
  id: { status: string } | null,
  brandStatus: Brand['status'],
): { label: string; tone: 'success' | 'warning' | 'neutral' | 'danger' } {
  if (!id) return { label: 'Not set up', tone: 'neutral' };
  if (brandStatus === 'retiring' || id.status === 'retired' || id.status === 'retiring')
    return { label: 'Retiring', tone: 'warning' };
  if (id.status === 'provisioning') return { label: 'Setting up', tone: 'warning' };
  if (id.status === 'failed' || id.status === 'expired')
    return { label: 'Needs attention', tone: 'danger' };
  return { label: 'Live', tone: 'success' };
}

export function IdPill({
  id,
  brandStatus,
}: {
  id: { status: string } | null;
  brandStatus: Brand['status'];
}) {
  const s = idState(id, brandStatus);
  return (
    <StatusPill status={`id-${s.label}`} tone={s.tone}>
      {s.label}
    </StatusPill>
  );
}
