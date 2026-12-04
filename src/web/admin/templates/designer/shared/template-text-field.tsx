import type { ScanText } from '@/passkit/template/scan-display/schema.ts';
import { parseParts } from '@/passkit/template/scan-display/text.ts';
import type { ScanRole } from '@/passkit/types.ts';
import { SwitchRow } from '../../../../ui/index.ts';
import { isNumberField } from '../scan/scan-field-name.ts';
import { type Manifest, type Pass, scanBindingOptions } from '../scan/scan-fields.tsx';
import { StringField } from './template-string-field.tsx';

type TextFieldProps = {
  label: string;
  value: ScanText | null | undefined;
  manifest: Manifest;
  onChange: (value: ScanText | undefined, merge?: string) => void;
  mergeKey: string;
  audienceRole?: ScanRole;
  optional?: boolean;
  allowedPaths?: readonly string[];
  passJson?: Pass;
  allowFormats?: boolean;
};

export function ScanTextField({
  label,
  value,
  manifest,
  onChange,
  mergeKey,
  audienceRole = 'door',
  optional = false,
  allowedPaths,
  passJson,
  allowFormats = true,
}: TextFieldProps) {
  const options = scanBindingOptions(manifest, audienceRole, passJson, allowedPaths);
  const plural =
    value !== null &&
    typeof value === 'object' &&
    typeof value.count === 'string' &&
    typeof value.one === 'string' &&
    typeof value.other === 'string'
      ? value
      : null;
  const simple = typeof value === 'string' ? value : '';
  const hasNumber = [simple, plural?.one, plural?.other].some((text) =>
    (parseParts(text ?? '').parts ?? []).some(
      (part) => part.path && isNumberField(part.path, manifest),
    ),
  );
  const field = (name: string, text: string, key: string, set: (v: string) => ScanText) => (
    <StringField
      label={name}
      value={text}
      options={options}
      manifest={manifest}
      allowFormats={allowFormats}
      mergeKey={`${mergeKey}:${key}`}
      onChange={(v, merge) => onChange(set(v), merge)}
    />
  );
  return (
    <div className="grid gap-2">
      {plural ? (
        <>
          {field('Count', plural.count, 'count', (v) => ({ ...plural, count: v }))}
          {field('Singular', plural.one, 'one', (v) => ({ ...plural, one: v }))}
          {field('Plural', plural.other, 'other', (v) => ({ ...plural, other: v }))}
          {field('Zero', typeof plural.zero === 'string' ? plural.zero : '', 'zero', (v) => ({
            ...plural,
            zero: v || undefined,
          }))}
        </>
      ) : (
        <StringField
          label={label}
          value={simple}
          options={options}
          manifest={manifest}
          allowFormats={allowFormats}
          mergeKey={mergeKey}
          onChange={(v, merge) => onChange(optional && v === '' ? undefined : v, merge)}
        />
      )}
      {plural || hasNumber ? (
        <SwitchRow
          label={`Singular / plural for ${label}`}
          checked={plural !== null}
          onCheckedChange={(on) =>
            onChange(on ? { count: '', one: simple, other: simple } : (plural?.other ?? ''))
          }
        />
      ) : null}
    </div>
  );
}

export function ScanExpressionField({
  label,
  value,
  manifest,
  onChange,
  mergeKey,
  role = 'door',
  optional = false,
  allowedPaths,
  passJson,
}: {
  label: string;
  value: string | undefined;
  manifest: Manifest;
  onChange: (value: string | undefined, merge?: string) => void;
  mergeKey: string;
  role?: ScanRole;
  optional?: boolean;
  allowedPaths?: readonly string[];
  passJson?: Pass;
}) {
  return (
    <StringField
      label={label}
      value={typeof value === 'string' ? value : ''}
      options={scanBindingOptions(manifest, role, passJson, allowedPaths)}
      manifest={manifest}
      mergeKey={mergeKey}
      expressionOnly
      onChange={(v, merge) => onChange(optional && v === '' ? undefined : v, merge)}
    />
  );
}
