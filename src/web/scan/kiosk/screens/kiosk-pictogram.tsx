import { PICTOGRAMS, type PictogramName } from '../../../../generated/pictograms.ts';
import { svgElement } from '../../../lib/svg-element.tsx';

/** A drawing from the pictogram registry, inline so it takes the text colour. Decorative. */
export function KioskPictogram({ name, className }: { name: PictogramName; className?: string }) {
  return (
    <span aria-hidden className={className ? `kpicto ${className}` : 'kpicto'}>
      {svgElement(PICTOGRAMS[name])}
    </span>
  );
}
