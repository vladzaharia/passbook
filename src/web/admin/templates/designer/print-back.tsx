import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { type BackBlock, MAX_BACK_BLOCKS, MAX_BACK_TEXT } from '@/passkit/template/paper-extras.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { Button, FormField, IconButton, Input, Textarea } from '../../../ui/index.ts';
import { useCommit } from './print-commit.ts';

const keys = (b: BackBlock) => ('fields' in b ? b.fields.join(', ') : '');

/** A block with nothing in it is a draft: it is held here and never saved. */
const filled = (b: BackBlock) => ('fields' in b ? b.fields.length > 0 : b.text.trim() !== '');

function Committed({
  value,
  commit,
  multiline,
  ...rest
}: {
  value: string;
  commit: (v: string) => void;
  multiline?: boolean;
} & Record<string, unknown>) {
  const { props, nonce } = useCommit((v) => {
    if (v !== value) commit(v);
    return undefined;
  });
  const shared = { ...rest, ...props, key: `${value}:${nonce}`, defaultValue: value };
  return multiline ? <Textarea rows={3} {...shared} /> : <Input {...shared} />;
}

function Block({
  block,
  index,
  onChange,
  onRemove,
}: {
  block: BackBlock;
  index: number;
  onChange: (next: BackBlock) => void;
  onRemove: () => void;
}) {
  const title = (value: string) => (value.trim() ? { title: value.trim() } : {});
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-border-strong bg-surface-raised p-3">
      <div className="flex items-end gap-2">
        <FormField label={COPY.blockTitle} className="min-w-0 flex-1">
          {(c) => (
            <Committed
              {...c}
              maxLength={40}
              value={block.title ?? ''}
              commit={(v) => {
                const rest = 'fields' in block ? { fields: block.fields } : { text: block.text };
                onChange({ ...title(v), ...rest } as BackBlock);
              }}
            />
          )}
        </FormField>
        <IconButton
          label={`${COPY.removeBlock} ${index + 1}`}
          icon={<Trash2 aria-hidden />}
          variant="ghost"
          onClick={onRemove}
        />
      </div>
      {'fields' in block ? (
        <FormField label={COPY.blockFields}>
          {(c) => (
            <Committed
              {...c}
              placeholder={COPY.blockFieldsHint}
              value={keys(block)}
              commit={(v) =>
                onChange({
                  ...title(block.title ?? ''),
                  fields: v
                    .split(',')
                    .map((x) => x.trim())
                    .filter(Boolean),
                })
              }
            />
          )}
        </FormField>
      ) : (
        <FormField label={COPY.blockText}>
          {(c) => (
            <Committed
              {...c}
              multiline
              maxLength={MAX_BACK_TEXT}
              value={block.text}
              commit={(v) => onChange({ ...title(block.title ?? ''), text: v })}
            />
          )}
        </FormField>
      )}
    </li>
  );
}

/** Up to six blocks on the back of the card: a title with text, or a title with template fields. */
export function PrintBack({
  blocks,
  onChange,
}: {
  blocks: readonly BackBlock[];
  onChange: (next: BackBlock[]) => void;
}) {
  const [draft, setDraft] = useState<BackBlock[]>(() => [...blocks]);
  // A change from outside (another design, undo) replaces the draft; a draft's empty blocks stay.
  useEffect(() => {
    setDraft((d) =>
      JSON.stringify(d.filter(filled)) === JSON.stringify(blocks) ? d : [...blocks],
    );
  }, [blocks]);
  const apply = (next: BackBlock[]) => {
    setDraft(next);
    onChange(next.filter(filled));
  };
  const set = (i: number, b: BackBlock) => apply(draft.map((x, j) => (j === i ? b : x)));
  return (
    <div className="flex flex-col gap-3">
      <ul className="flex list-none flex-col gap-2 p-0" aria-label={COPY.step.back}>
        {draft.map((b, i) => (
          <Block
            // biome-ignore lint/suspicious/noArrayIndexKey: blocks have no id; the list is edited in place
            key={i}
            block={b}
            index={i}
            onChange={(next) => set(i, next)}
            onRemove={() => apply(draft.filter((_, j) => j !== i))}
          />
        ))}
      </ul>
      <div className="flex gap-2">
        {(['text', 'fields'] as const).map((kind) => (
          <Button
            key={kind}
            variant="outline"
            size="sm"
            disabled={draft.length >= MAX_BACK_BLOCKS}
            onClick={() => setDraft([...draft, kind === 'text' ? { text: '' } : { fields: [] }])}
          >
            <Plus aria-hidden />
            {COPY.addBlock}: {COPY.blockKinds[kind].toLowerCase()}
          </Button>
        ))}
      </div>
    </div>
  );
}
