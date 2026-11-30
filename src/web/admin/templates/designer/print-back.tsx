import { Plus, Trash2 } from 'lucide-react';
import { type BackBlock, MAX_BACK_BLOCKS, MAX_BACK_TEXT } from '@/passkit/template/paper-extras.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { Button, FormField, IconButton, Input, Textarea } from '../../../ui/index.ts';

const keys = (b: BackBlock) => ('fields' in b ? b.fields.join(', ') : '');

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
            <Input
              {...c}
              maxLength={40}
              key={block.title ?? ''}
              defaultValue={block.title ?? ''}
              onBlur={(e) => {
                const rest = 'fields' in block ? { fields: block.fields } : { text: block.text };
                onChange({ ...title(e.target.value), ...rest } as BackBlock);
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
            <Input
              {...c}
              placeholder={COPY.blockFieldsHint}
              key={keys(block)}
              defaultValue={keys(block)}
              onBlur={(e) => {
                const fields = e.target.value
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean);
                if (fields.length > 0) onChange({ ...title(block.title ?? ''), fields });
              }}
            />
          )}
        </FormField>
      ) : (
        <FormField label={COPY.blockText}>
          {(c) => (
            <Textarea
              {...c}
              rows={3}
              maxLength={MAX_BACK_TEXT}
              key={block.text}
              defaultValue={block.text}
              onBlur={(e) => {
                if (e.target.value.trim())
                  onChange({ ...title(block.title ?? ''), text: e.target.value });
              }}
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
  const set = (i: number, b: BackBlock) => onChange(blocks.map((x, j) => (j === i ? b : x)));
  return (
    <div className="flex flex-col gap-3">
      <ul className="flex list-none flex-col gap-2 p-0" aria-label={COPY.step.back}>
        {blocks.map((b, i) => (
          <Block
            // biome-ignore lint/suspicious/noArrayIndexKey: blocks have no id; the list is edited in place
            key={i}
            block={b}
            index={i}
            onChange={(next) => set(i, next)}
            onRemove={() => onChange(blocks.filter((_, j) => j !== i))}
          />
        ))}
      </ul>
      <div className="flex gap-2">
        {(['text', 'fields'] as const).map((kind) => (
          <Button
            key={kind}
            variant="outline"
            size="sm"
            disabled={blocks.length >= MAX_BACK_BLOCKS}
            onClick={() =>
              onChange([...blocks, kind === 'text' ? { text: 'Text' } : { fields: ['field'] }])
            }
          >
            <Plus aria-hidden />
            {COPY.addBlock}: {COPY.blockKinds[kind].toLowerCase()}
          </Button>
        ))}
      </div>
    </div>
  );
}
