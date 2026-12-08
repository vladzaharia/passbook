import { QUAD_COPY } from '@/shared/copy/quad.ts';
import type { ConfirmCopy } from './confirms.ts';

/** Resetting QuadCodes: wallet passes update, so a plain confirm. */
export function resetQuadCodesConfirm(): ConfirmCopy {
  return {
    title: QUAD_COPY.reset.title,
    confirmLabel: QUAD_COPY.reset.confirm,
    description: QUAD_COPY.reset.description,
    typed: false,
  };
}
