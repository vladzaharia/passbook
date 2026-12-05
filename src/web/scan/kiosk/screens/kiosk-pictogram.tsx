import { PICTOGRAMS, type PictogramName } from '../../../../generated/pictograms.ts';

/** A drawing from the pictogram registry, inline so it takes the text colour. Decorative. */
export function KioskPictogram({ name, className }: { name: PictogramName; className?: string }) {
  return (
    <span
      aria-hidden
      className={className ? `kpicto ${className}` : 'kpicto'}
      // biome-ignore lint/security/noDangerouslySetInnerHtml: build-time registry markup, never user input
      dangerouslySetInnerHTML={{ __html: PICTOGRAMS[name] }}
    />
  );
}
