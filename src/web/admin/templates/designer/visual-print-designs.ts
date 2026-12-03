/** Fixture designs and the stubbed print-design API for the print designer harness. */
import { PRINT_DESIGNS } from '@/generated/print-designs.ts';
import { ALTERNATE, EVERY, REGIONS, SIGNATURE } from '@/passkit/print/layout-fixtures.ts';
import type { PrintDesign } from '@/passkit/print/schema.ts';
import { getDesign, listDesigns } from '@/worker/modules/print-designs/catalogue.ts';

export type Size = 'cr80' | 'letter';

/** The fixture with a roomy card back: details and info side by side, the foot below. */
const roomy = (): PrintDesign => {
  const d = structuredClone(REGIONS) as PrintDesign;
  const box = (id: string, b: object) => {
    const slot = (d.formats['card-landscape']?.back?.slots ?? []).find((s) => s.id === id);
    if (slot && 'boxes' in slot) slot.boxes = [b] as never;
    else if (slot && 'box' in slot) slot.box = b as never;
  };
  box('terms', { l: 4, t: 4, r: 4, h: 20 });
  box('r-details', { l: 4, t: 26, w: 38, h: 16 });
  box('r-info', { l: 44, t: 26, w: 22, h: 16 });
  box('r-foot', { l: 4, t: 44, w: 60, h: 6 });
  return d;
};
export const FIXTURE = roomy();

export const FIXTURES: PrintDesign[] = [FIXTURE, SIGNATURE, ALTERNATE, EVERY];
// Dev only: the generated registry is empty here, so the previews draw the fixture designs.
for (const d of FIXTURES)
  if (!PRINT_DESIGNS.some((x) => x.id === d.id)) (PRINT_DESIGNS as PrintDesign[]).push(d);

const LOCKED = [
  { id: 'v-code', type: 'code', label: 'Door code' },
  { id: 'v-typed', type: 'typed', label: 'Pass code' },
  { id: 'v-footer', type: 'credit', label: 'Footer' },
];

/** The design as the API gives it, with locked rows on every face and no regions for `plain`. */
export function detailOf(id: string, size: Size, plain: boolean) {
  const real = getDesign(id, size, FIXTURES);
  // A card shows both faces: the solo frame is the front-only print.
  const own = real.slots.filter((x) => x.face !== 'solo');
  const slots = [
    ...own,
    ...(['front', 'back'] as const).flatMap((face, f) =>
      LOCKED.filter((l) => !own.some((x) => x.face === face && x.type === l.type)).map((l, i) => ({
        id: `${l.id}-${face}`,
        type: l.type,
        face,
        bind: null,
        label: l.label,
        order: 90 + f * 10 + i,
        locked: true,
        hideable: false,
        editable: false,
      })),
    ),
  ];
  return plain
    ? { ...real, slots, baseline: {}, regionFaces: {}, regionRules: {} }
    : { ...real, slots };
}

/** Answers the two print-design reads the designer makes, so the wizard grid and the switch have data. */
export function stubDesignApi(size: Size) {
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      location.href,
    );
    const json = (b: unknown) =>
      new Response(JSON.stringify(b), { headers: { 'content-type': 'application/json' } });
    if (url.pathname.endsWith('/print-designs'))
      return json(
        listDesigns(
          { kind: 'admission', size: (url.searchParams.get('size') as Size) ?? size },
          FIXTURES,
        ),
      );
    const id = url.pathname.split('/print-designs/')[1];
    if (id) return json(detailOf(id, (url.searchParams.get('size') as Size) ?? size, false));
    return real(input, init);
  }) as typeof fetch;
}
