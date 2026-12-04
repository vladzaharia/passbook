import { Layers, Ruler, Square, Wallet } from 'lucide-react';
import {
  PAPER_SIZES,
  PAPER_SPECS,
  type PaperSize,
  stockOf,
} from '@/passkit/template/paper-sizes.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { printLabel } from '@/shared/copy/print-stock.ts';
import { ChoiceGroup, type ChoiceOption, type ChoiceSection } from '../../../ui/choice-group.tsx';
import { paperSizeLabel } from './paper-size-label.ts';

const DEFAULT_SIZE: PaperSize = 'letter';
/** The A sizes come last; the cards, then the rest of the inch sizes, sit between. */
const METRIC = new Set<PaperSize>(['a4', 'half', 'a6', 'dl']);

/** "Letter, 8.5 x 11 in" gives its dimensions: the label is the row title. */
const dimensions = (size: PaperSize) =>
  paperSizeLabel(size).slice(PAPER_SPECS[size].label.length + 2);

function option(size: PaperSize): ChoiceOption<PaperSize> {
  return {
    value: size,
    label: PAPER_SPECS[size].label,
    line: dimensions(size),
    icon: stockOf(size) === 'card' ? Wallet : Ruler,
    ...(size === DEFAULT_SIZE ? { tag: { text: COPY.sizeDefault } } : {}),
  };
}

const bySize = (keep: (s: PaperSize) => boolean) => PAPER_SIZES.filter(keep).map(option);

const SECTIONS: ChoiceSection<PaperSize>[] = [
  { label: COPY.sizeGroup.paper, options: bySize((s) => stockOf(s) === 'paper' && !METRIC.has(s)) },
  { label: COPY.sizeGroup.card, options: bySize((s) => stockOf(s) === 'card') },
  { label: COPY.sizeGroup.metric, options: bySize((s) => METRIC.has(s)) },
];

const FACES: ChoiceSection<'both' | 'front'>[] = [
  {
    options: [
      { value: 'both', label: COPY.facesBoth, icon: Layers },
      { value: 'front', label: COPY.facesFront, icon: Square },
    ],
  },
];

/** The sheet or card the design prints on, then, for a card, its faces. */
export function PrintSizeStep({
  size,
  faces,
  card,
  onSize,
  onFaces,
}: {
  size: PaperSize;
  faces: 'both' | 'front';
  card: boolean;
  onSize: (size: PaperSize) => void;
  onFaces: (faces: 'both' | 'front') => void;
}) {
  return (
    <div className="flex flex-col gap-5">
      <ChoiceGroup
        idPrefix="print-size"
        label={printLabel(size)}
        sections={SECTIONS}
        value={size}
        onChange={onSize}
      />
      {card ? (
        <ChoiceGroup
          idPrefix="print-faces"
          label={COPY.faces}
          sections={FACES}
          value={faces}
          onChange={onFaces}
        />
      ) : null}
    </div>
  );
}
