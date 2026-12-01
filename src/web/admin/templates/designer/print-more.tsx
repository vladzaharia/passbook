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
import { PRINT_SIZE_COPY } from '@/shared/copy/print-sizes.ts';
import { PRINT_STOCK_COPY as STOCK } from '@/shared/copy/print-stock.ts';
import type { PaperPatch } from '@/shared/designer-ops/apply-paper.ts';
import {
  CheckboxField,
  FormField,
  Input,
  SegmentedControl,
  Select,
  SwitchRow,
} from '../../../ui/index.ts';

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
      {supportsCode128(saved.size) ? (
        <SegmentedControl
          label={STOCK.barcode}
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
        <CheckboxField
          label={PRINT_COPY.foldLabel}
          checked={saved.fold}
          onCheckedChange={(on) => onEdit({ fold: on === true })}
        />
      ) : null}
      <CheckboxField
        label={STOCK.holders}
        checked={withKind(saved, kind).holder}
        onCheckedChange={(on) => onEdit({ holder: on === true, effectiveKind: kind })}
      />
    </div>
  );
}

const list = (v: string, sep: string) =>
  v
    .split(sep)
    .map((s) => s.trim())
    .filter(Boolean);

/** Template fields, terms and what to bring: the printed text the layout fills. */
export function PrintTexts({ saved, onEdit }: Pick<Props, 'saved' | 'onEdit'>) {
  const terms = typeof saved.terms === 'string' ? saved.terms : '';
  const bring = typeof saved.bring === 'string' ? saved.bring.split('\n').join('; ') : '';
  return (
    <div className="flex flex-col gap-3">
      <FormField label={STOCK.fields}>
        {(c) => (
          <Input
            {...c}
            placeholder={STOCK.fieldsHint}
            key={saved.fields.join(',')}
            defaultValue={saved.fields.join(', ')}
            onBlur={(e) => onEdit({ fields: list(e.target.value, ',') })}
          />
        )}
      </FormField>
      <FormField label={STOCK.terms}>
        {(c) => (
          <Input
            {...c}
            key={terms}
            defaultValue={terms}
            onBlur={(e) => onEdit({ terms: e.target.value })}
          />
        )}
      </FormField>
      <FormField label={PRINT_COPY.bringLabel}>
        {(c) => (
          <Input
            {...c}
            key={bring}
            defaultValue={bring}
            onBlur={(e) => onEdit({ bring: list(e.target.value, ';').join('\n') })}
          />
        )}
      </FormField>
    </div>
  );
}
