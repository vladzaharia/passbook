import type { PrintDesign } from '../../../passkit/print/schema.ts';

export const CLAIM_DESIGN_ID = 'fixture-signature';

/** The signature fixture with a claim code on its back: the registry has no design that draws one yet. */
export async function claimDesign(): Promise<PrintDesign> {
  const { SIGNATURE } = await import('../../../passkit/print/layout-fixtures.ts');
  const frames = SIGNATURE.formats['card-landscape'] as unknown as {
    back: { slots: object[] };
  };
  const slot = {
    id: 'claim',
    type: 'barcode',
    symbology: 'qr',
    link: 'claim',
    box: { l: 4, w: 14, b: 4, h: 14 },
  };
  const formats = {
    ...SIGNATURE.formats,
    'card-landscape': {
      ...frames,
      back: { ...frames.back, slots: [...frames.back.slots, slot] },
    },
  };
  // The test org has no site, so the signature's org-site code would send the whole design to the legacy drawing.
  const bare = JSON.parse(JSON.stringify({ ...SIGNATURE, formats }), (_k, v) =>
    Array.isArray(v) ? v.filter((s) => s?.link !== 'org-site') : v,
  );
  return bare as PrintDesign;
}
