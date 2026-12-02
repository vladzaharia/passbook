import { Code, MoreHorizontal, Plus } from 'lucide-react';
import { useState } from 'react';
import { checkExpr } from '@/passkit/template/expr.ts';
import { FILTERS } from '@/passkit/template/scan-display/format.ts';
import { parseParts, splitPath } from '@/passkit/template/scan-display/text.ts';
import {
  Button,
  Combobox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FormField,
  IconButton,
  Select,
} from '../../../../ui/index.ts';
import { AdvancedExpression } from '../scan/scan-advanced-expression.tsx';
import { editorKey, useEditorKeys } from '../scan/scan-field-keys.ts';
import { fieldName } from '../scan/scan-field-name.ts';
import {
  type Manifest,
  type Option,
  pickerPaths,
  safeScanExpression,
  words,
} from '../scan/scan-fields.tsx';
import { safePreviewText } from '../scan/scan-preview-policy.ts';
import { useRejection } from '../scan/use-rejection.ts';
import { MergeText } from './merge-text.tsx';

const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

type StringFieldProps = {
  label: string;
  value: string;
  options: Option[];
  onChange: (value: string, merge?: string) => void;
  mergeKey: string;
  expressionOnly?: boolean;
  allowFormats?: boolean;
  manifest?: Manifest;
  placeholder?: string;
};

/** One input per text: literal runs and field chips inline, the raw expression behind a menu. */
export function StringField({
  label,
  value,
  options,
  onChange,
  mergeKey,
  expressionOnly = false,
  allowFormats = true,
  manifest,
  placeholder = 'Text or + Field',
}: StringFieldProps) {
  const enabled = pickerPaths(options);
  const scope = [...enabled].join('\n');
  const safeCurrent = safeScanExpression(value, options);
  const [advanced, setAdvanced] = useState(false);
  const [draft, setDraft] = useState(safeCurrent ? value : '');
  const [seen, setSeen] = useState(value);
  const [seenScope, setSeenScope] = useState(scope);
  const rejection = useRejection();
  const [cursor, setCursor] = useState<{ part: number; start: number; end: number } | null>(null);
  if (seen !== value || seenScope !== scope) {
    if (seenScope !== scope) setAdvanced(false);
    setSeen(value);
    setSeenScope(scope);
    setDraft(safeCurrent ? value : '');
  }
  const parsed = parseParts(value);
  const pieces = parsed.parts ? value.split(/(\{\{[^{}]*\}\})/g) : [value];
  const { keys: pieceKeys, items: keyedPieces, remember: rememberPieces } = useEditorKeys(pieces);
  const atLimit = value.split('{{').length - 1 >= 8;
  const validDraft =
    safeScanExpression(draft, options) &&
    (!expressionOnly || (draft.length <= 256 && checkExpr(draft) === null)) &&
    (allowFormats || (parseParts(draft).parts?.every((part) => !part.filter) ?? false));
  const replace = (index: number, next: string, merge?: string) => {
    const updated = pieces.map((piece, i) => (i === index ? next : piece)).join('');
    if (updated.length > (expressionOnly ? 256 : 512) && updated.length >= value.length) return;
    if (!parseParts(updated).parts) return;
    let nextKeys = pieceKeys;
    if (index % 2 === 0 && next.includes('{{')) {
      // Inserting a binding splits a literal into the old run, a token and a new run.
      nextKeys = [
        ...pieceKeys.slice(0, index + 1),
        editorKey(),
        editorKey(),
        ...pieceKeys.slice(index + 1),
      ];
    } else if (index % 2 === 1 && next === '') {
      // Removing a binding joins its surrounding literals; retain the left run's identity.
      nextKeys = [...pieceKeys.slice(0, index), ...pieceKeys.slice(index + 2)];
    }
    rememberPieces(updated.split(/(\{\{[^{}]*\}\})/g), nextKeys);
    onChange(updated, merge);
  };
  const insert = (path: string) => {
    if (!enabled.has(path) || atLimit) return;
    const at = cursor && cursor.part % 2 === 0 && cursor.part < pieces.length ? cursor : null;
    const index = at?.part ?? pieces.length - 1;
    const text = pieces[index] ?? '';
    const start = Math.min(at?.start ?? text.length, text.length);
    const end = Math.min(at?.end ?? text.length, text.length);
    replace(index, `${text.slice(0, start)}{{${path}}}${text.slice(end)}`);
    setCursor(null);
  };
  const chip = (piece: string, index: number) => {
    const part = parseParts(piece).parts?.[0];
    const split = part?.path ? splitPath(part.path) : null;
    const known = part?.path
      ? enabled.has(part.path) ||
        (split?.root === 'inputs' &&
          split.rest.length === 1 &&
          enabled.has(`inputs.${split.rest[0]}`))
      : false;
    const name = known && part?.path ? fieldName(part.path, manifest) : 'Unavailable field';
    const formats = known && !expressionOnly && allowFormats;
    return {
      name,
      bad: !known,
      detail: part?.filter ? `· ${cap(words(part.filter))}` : undefined,
      panel: (
        <>
          {formats ? (
            <FormField label="Format">
              {(control) => (
                <Select
                  {...control}
                  value={part?.filter ?? '__none'}
                  options={[
                    { value: '__none', label: 'No format' },
                    ...FILTERS.map((filter) => ({ value: filter, label: cap(words(filter)) })),
                  ]}
                  onValueChange={(filter) =>
                    replace(index, `{{${part?.path}${filter === '__none' ? '' : `|${filter}`}}}`)
                  }
                />
              )}
            </FormField>
          ) : null}
          <Button
            size="sm"
            variant="outline"
            className="justify-self-start"
            aria-label={`Remove ${name}`}
            onClick={() => replace(index, '')}
          >
            Remove
          </Button>
        </>
      ),
    };
  };
  const controls = (
    <>
      <Combobox
        aria-label={`Add field to ${label}`}
        options={options}
        disabled={!parsed.parts || atLimit}
        placeholder="Field"
        searchPlaceholder="Find a field"
        onValueChange={insert}
        trigger={
          <Button size="sm" variant="ghost" iconStart={<Plus aria-hidden />}>
            Field
          </Button>
        }
      />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton size="sm" label={`More for ${label}`} icon={<MoreHorizontal aria-hidden />} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            onSelect={() => {
              setDraft(safeCurrent ? value : '');
              setAdvanced(!advanced);
            }}
          >
            <Code aria-hidden />
            {advanced ? 'Hide advanced expression' : 'Advanced expression'}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
  return (
    <div className="grid gap-2">
      {parsed.parts ? (
        <FormField label={label} error={rejection.error}>
          {(control) => (
            <MergeText
              label={label}
              pieces={keyedPieces}
              placeholder={placeholder}
              control={control}
              invalid={Boolean(rejection.error)}
              controls={controls}
              chip={chip}
              onBlur={rejection.clear}
              onCaret={(part, start, end) => setCursor({ part, start, end })}
              onRemove={(index) => replace(index, '')}
              onRun={(index, text) => {
                if (rejection.accept(text, index)) replace(index, text, mergeKey);
              }}
              hiddenRun={(index) =>
                safePreviewText(pieces[index] ?? '') ? null : (
                  <span className="inline-flex items-center gap-2 text-fg-muted">
                    Hidden text
                    <Button size="sm" variant="ghost" onClick={() => replace(index, '')}>
                      Replace {label} text
                    </Button>
                  </span>
                )
              }
            />
          )}
        </FormField>
      ) : (
        <p className="text-sm text-fg-muted">
          This expression needs attention. Repair it in Advanced expression.
        </p>
      )}
      {atLimit ? <p className="text-xs text-fg-muted">At most eight fields.</p> : null}
      {advanced || !parsed.parts ? (
        <AdvancedExpression
          label={label}
          draft={draft}
          current={value}
          valid={validDraft}
          onDraft={setDraft}
          onApply={() => onChange(draft, mergeKey)}
        />
      ) : null}
    </div>
  );
}
