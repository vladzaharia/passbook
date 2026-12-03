import {
  PAPER_KINDS,
  PAPER_SPECS,
  type PaperBarcode,
  type PaperDesign,
  type PaperKind,
  type PaperSheet,
  sheetApplies,
  sheetFits,
  supportsCode128,
  withKind,
} from '@/passkit/template/paper.ts';
import { PRINT_COPY } from '@/shared/copy/print.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { PRINT_SIZE_COPY } from '@/shared/copy/print-sizes.ts';
import { PRINT_STOCK_COPY as STOCK } from '@/shared/copy/print-stock.ts';
import type { PaperPatch } from '@/shared/designer-ops/apply-paper.ts';
import { FormField, Input, Select, SwitchRow } from '../../../ui/index.ts';
import { Choice } from './print-choice.tsx';
import { useCommit } from './print-commit.ts';

const BARCODES = [
  { value: 'qr', label: 'QR' },
  { value: 'code128', label: 'Code 128' },
] as const;
const OWN = 'own';
const AUTO = 'auto';
const SHEETS = [
  { value: OWN, label: PRINT_SIZE_COPY.sheetOwn },
  { value: 'legal', label: PRINT_SIZE_COPY.sheetLegal },
  { value: 'a4', label: PRINT_SIZE_COPY.sheetA4 },
];
const KINDS = [
  { value: AUTO, label: PRINT_COPY.kindAuto },
  ...PAPER_KINDS.map((value) => ({ value, label: PRINT_COPY.kinds[value] })),
];

interface Props {
  saved: PaperDesign;
  /** The class the layout resolves to, the block's or the derived one. */
  kind: PaperKind;
  onEdit: (patch: PaperPatch) => void;
}

/** Ticket class, barcode, holder sheet, the buddy, fold marks and who may print. */
export function PrintBasics({ saved, kind, onEdit }: Props) {
  const full = PAPER_SPECS[saved.size].layout === 'page';
  const code128 = supportsCode128(saved.size);
  return (
    <div className="flex flex-col gap-3">
      <FormField label={PRINT_COPY.kindLabel}>
        {(c) => (
          <Select
            {...c}
            options={KINDS}
            value={saved.kind ?? AUTO}
            onValueChange={(v) => onEdit({ kind: v === AUTO ? null : (v as PaperKind) })}
            className="w-full sm:w-64"
          />
        )}
      </FormField>
      {code128 ? (
        <Choice
          label={COPY.code}
          options={BARCODES}
          value={saved.barcode}
          onValueChange={(v: PaperBarcode) => onEdit({ barcode: v })}
        />
      ) : null}
      {sheetApplies(saved.size) && sheetFits(saved.size, 'letter') ? (
        <FormField label={PRINT_SIZE_COPY.sheetLabel}>
          {(c) => (
            <Select
              {...c}
              options={SHEETS.filter(
                (o) => o.value === OWN || sheetFits(saved.size, o.value as PaperSheet),
              )}
              value={!saved.sheet || saved.sheet === 'letter' ? OWN : saved.sheet}
              onValueChange={(v) => onEdit({ sheet: v === OWN ? null : (v as PaperSheet) })}
              className="w-full sm:w-64"
            />
          )}
        </FormField>
      ) : null}
      <SwitchRow
        label={PRINT_COPY.buddyLabel}
        checked={saved.buddy}
        onCheckedChange={(on) => onEdit({ buddy: on })}
      />
      {full ? (
        <SwitchRow
          label={PRINT_COPY.foldLabel}
          checked={saved.fold}
          onCheckedChange={(on) => onEdit({ fold: on })}
        />
      ) : null}
      <SwitchRow
        label={STOCK.holders}
        checked={withKind(saved, kind).holder}
        onCheckedChange={(on) => onEdit({ holder: on, effectiveKind: kind })}
      />
    </div>
  );
}

const list = (v: string, sep: string) =>
  v
    .split(sep)
    .map((s) => s.trim())
    .filter(Boolean);

function TextField({
  label,
  value,
  placeholder,
  onCommit,
}: {
  label: string;
  value: string;
  placeholder?: string;
  onCommit: (value: string) => void;
}) {
  const { props, nonce } = useCommit((v) => {
    onCommit(v);
    return undefined;
  });
  return (
    <FormField label={label}>
      {(c) => (
        <Input
          {...c}
          {...props}
          placeholder={placeholder}
          key={`${value}:${nonce}`}
          defaultValue={value}
        />
      )}
    </FormField>
  );
}

/** Template fields, terms and what to bring: the printed text the layout fills. */
export function PrintTexts({ saved, onEdit }: Pick<Props, 'saved' | 'onEdit'>) {
  const terms = typeof saved.terms === 'string' ? saved.terms : '';
  const bring = typeof saved.bring === 'string' ? saved.bring.split('\n').join('; ') : '';
  return (
    <div className="flex flex-col gap-3">
      <TextField
        label={STOCK.fields}
        placeholder={STOCK.fieldsHint}
        value={saved.fields.join(', ')}
        onCommit={(v) => onEdit({ fields: list(v, ',') })}
      />
      <TextField label={STOCK.terms} value={terms} onCommit={(v) => onEdit({ terms: v })} />
      <TextField
        label={PRINT_COPY.bringLabel}
        value={bring}
        onCommit={(v) => onEdit({ bring: list(v, ';').join('\n') })}
      />
    </div>
  );
}
