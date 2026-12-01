import type { PaperKind } from '@/passkit/template/paper-schema.ts';
import type { PrintDesignDetail } from '@/shared/contracts/print-designs.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { PRINT_STOCK_COPY as STOCK } from '@/shared/copy/print-stock.ts';
import type { PaperPatch } from '@/shared/designer-ops/apply-paper.ts';
import {
  FormField,
  SegmentedControl,
  type SegmentedControlProps,
  Select,
  SwitchRow,
} from '../../../ui/index.ts';
import { addSwitchShows, designById } from './print-add-rule.ts';

type Dict = Record<string, unknown>;

/** A segmented choice under a visible label. */
function Choice<V extends string>(props: SegmentedControlProps<V>) {
  return <FormField label={props.label}>{() => <SegmentedControl {...props} />}</FormField>;
}

/** Design options, punch, ink, faces and the add-to-phone switch: the small choices of a print. */
export function PrintOptions({
  paper,
  detail,
  kind,
  card,
  onEdit,
}: {
  paper: Dict;
  detail: PrintDesignDetail | undefined;
  kind: PaperKind;
  /** The size is a card: faces apply. */
  card: boolean;
  onEdit: (patch: PaperPatch) => void;
}) {
  const chosen = (paper.custom as Dict | undefined)?.options as Record<string, string> | undefined;
  const design = designById(typeof paper.design === 'string' ? paper.design : undefined);
  const add = addSwitchShows({ kind, holder: paper.holder !== false, design });
  return (
    <div className="flex flex-col gap-3">
      {detail?.options.map((o) => (
        <FormField key={o.id} label={COPY.option(o.id)}>
          {(c) => (
            <Select
              {...c}
              className="w-full sm:w-64"
              options={o.values.map((v) => ({ value: v, label: COPY.option(v) }))}
              value={chosen?.[o.id] ?? o.default}
              onValueChange={(v) => onEdit({ options: { ...chosen, [o.id]: v } })}
            />
          )}
        </FormField>
      ))}
      {card ? (
        <Choice
          label={COPY.faces}
          value={paper.faces === 'front' ? 'front' : 'both'}
          options={[
            { value: 'both', label: COPY.facesBoth },
            { value: 'front', label: COPY.facesFront },
          ]}
          onValueChange={(v) => onEdit({ faces: v })}
        />
      ) : null}
      <Choice
        label={COPY.ink}
        value={paper.ink === 'mono' ? 'mono' : 'colour'}
        options={[
          { value: 'colour', label: STOCK.colour },
          { value: 'mono', label: STOCK.mono },
        ]}
        onValueChange={(v) => onEdit({ ink: v })}
      />
      <Choice
        label={COPY.logo}
        value={paper.logo === 'hide' ? 'hide' : 'show'}
        options={[
          { value: 'show', label: COPY.logoShow },
          { value: 'hide', label: COPY.logoHide },
        ]}
        onValueChange={(v) => onEdit({ logo: v })}
      />
      {card ? (
        <SwitchRow
          label={COPY.punch}
          checked={paper.punch === true}
          onCheckedChange={(on) => onEdit({ punch: on ? true : null })}
        />
      ) : null}
      {add ? (
        <SwitchRow
          label={COPY.addToPhone}
          checked={paper.add === true}
          onCheckedChange={(on) => onEdit({ add: on ? true : null })}
        />
      ) : null}
    </div>
  );
}
