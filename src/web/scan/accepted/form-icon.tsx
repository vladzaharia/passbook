import { PICTOGRAMS, type PictogramName } from '../../../generated/pictograms.ts';
import type { FormKind } from '../../pass-forms/index.ts';
import { useSvg } from '../../ui/svg-markup.tsx';

const ICON: Record<FormKind, PictogramName> = {
  wallet: 'form-wallet',
  email: 'form-email-nocode',
  page: 'form-page',
  card: 'form-card',
  paper: 'form-paper',
};

/** A form's pictogram from the generated registry. */
export function FormIcon({ kind, size = 20 }: { kind: FormKind; size?: number }) {
  const svg = useSvg(PICTOGRAMS[ICON[kind]]);
  return (
    <span aria-hidden className="scan-acc-ico" style={{ width: size, height: size }}>
      {svg}
    </span>
  );
}
