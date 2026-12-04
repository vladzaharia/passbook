/** What the generated index (`src/generated/print-designs.ts`) keeps of a design without its body. */
import type { PaperSize } from '../template/paper-sizes.ts';
import type { Face, PrintDesign } from './schema.ts';
import type { PrintFormat } from './schema-base.ts';

export interface PrintDesignEntry
  extends Pick<PrintDesign, 'id' | 'aliases' | 'name' | 'fits' | 'defaultFor' | 'rank'> {
  offers?: PrintDesign['offers'];
  options?: PrintDesign['options'];
  mono?: PrintDesign['mono'];
  punch?: PrintDesign['punch'];
  /** The sizes `hasFrame` is true for. */
  sizes: PaperSize[];
  /** Per format it declares: the faces it draws and the sizes it overrides. */
  formats: Partial<Record<PrintFormat, { faces: Face[]; sizes: PaperSize[] }>>;
}
