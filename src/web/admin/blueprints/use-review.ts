import { Copy, ImageIcon, Layers, Palette, SlidersHorizontal, Tag } from 'lucide-react';
import { toHex } from '../templates/designer/contrast.ts';
import { colourName, type QuickState } from './quick-fields.tsx';

/** Review's What happens lines and bands for Use blueprint. */
export function reviewParts(o: {
  name: string;
  quick: QuickState;
  goal: number | undefined;
  currency: string | undefined;
  brandLine: string | undefined;
  orgName: string | undefined;
  /** Whether Use for all passes is on, when the switch would change anything and no line says so. */
  switchRow: boolean | undefined;
}) {
  const { quick } = o;
  return {
    consequences: [
      { icon: Copy, text: 'Your copy is yours to edit. The blueprint does not change.' },
      ...(o.brandLine
        ? [
            {
              icon: Layers,
              text: o.orgName
                ? `${o.brandLine} of ${o.orgName}.`
                : `${o.brandLine} of the organization's passes.`,
            },
          ]
        : []),
    ],
    sections: [
      {
        id: 'name' as const,
        title: 'Name',
        rows: [{ icon: Tag, title: o.name, line: 'Template name' }],
      },
      {
        id: 'look' as const,
        title: 'Look',
        rows: [
          { icon: ImageIcon, title: 'Logo', line: quick.logo?.name ?? 'From the blueprint' },
          {
            icon: Palette,
            title: 'Colour',
            line: quick.color ? colourName(quick.color) : 'From the blueprint',
            ...(quick.color ? { meta: toHex(quick.color) } : {}),
          },
          ...(o.goal !== undefined
            ? [{ icon: SlidersHorizontal, title: 'Stamps for a reward', line: String(o.goal) }]
            : []),
          ...(o.currency !== undefined
            ? [{ icon: SlidersHorizontal, title: 'Currency', line: o.currency }]
            : []),
          ...(o.switchRow !== undefined && !o.brandLine
            ? [{ icon: Layers, title: 'Use for all passes', line: o.switchRow ? 'Yes' : 'No' }]
            : []),
        ],
      },
    ],
  };
}
