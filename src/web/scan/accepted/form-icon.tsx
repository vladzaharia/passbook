import { PICTOGRAMS, type PictogramName } from '../../../generated/pictograms.ts';
import { svgElement } from '../../lib/svg-element.tsx';
import type { FormKind } from '../../pass-forms/index.ts';

const ICON: Record<FormKind, PictogramName> = {
  wallet: 'form-wallet',
  email: 'form-email-nocode',
  page: 'form-page',
  card: 'form-card',
  paper: 'form-paper',
};

/** A form's pictogram from the generated registry. */
export function FormIcon({ kind, size = 20 }: { kind: FormKind; size?: number }) {
  return (
    <span aria-hidden className="scan-acc-ico" style={{ width: size, height: size }}>
      {svgElement(PICTOGRAMS[ICON[kind]])}
    </span>
  );
}
