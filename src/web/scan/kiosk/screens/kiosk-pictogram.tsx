import { PICTOGRAMS, type PictogramName } from '../../../../generated/pictograms.ts';
import { useSvg } from '../../../ui/svg-markup.tsx';

/** A drawing from the pictogram registry, inline so it takes the text colour. Decorative. */
export function KioskPictogram({ name, className }: { name: PictogramName; className?: string }) {
  const svg = useSvg(PICTOGRAMS[name]);
  return (
    <span aria-hidden className={className ? `kpicto ${className}` : 'kpicto'}>
      {svg}
    </span>
  );
}
