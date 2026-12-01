import type { PrintDesign } from '../../../passkit/print/schema.ts';

/** The signature fixture without the types that have no drawer yet (motif, barcode, grid). */
export function drawable(signature: PrintDesign): PrintDesign {
  type Slots = { slots: { type: string }[] };
  const formats = Object.fromEntries(
    Object.entries(signature.formats).map(([name, spec]) => [
      name,
      Object.fromEntries(
        Object.entries(spec as Record<string, unknown>).map(([face, frame]) => [
          face,
          face === 'sizes'
            ? frame
            : {
                ...(frame as Slots),
                slots: (frame as Slots).slots.filter(
                  (s) => s.type !== 'motif' && s.type !== 'barcode' && s.type !== 'grid',
                ),
              },
        ]),
      ),
    ]),
  );
  return { ...signature, formats } as unknown as PrintDesign;
}
