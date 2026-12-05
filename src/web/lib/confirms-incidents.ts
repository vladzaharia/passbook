import { INCIDENT_DETAIL } from '@/shared/copy/incidents.ts';
import type { ConfirmCopy } from './confirms.ts';

/** A withdrawn incident comes off every surface for good. */
export function withdrawIncidentConfirm(title: string): ConfirmCopy {
  const W = INCIDENT_DETAIL.withdraw;
  return {
    title: W.confirmTitle,
    confirmLabel: W.confirm,
    description: W.confirmBody(title),
    typed: false,
  };
}
