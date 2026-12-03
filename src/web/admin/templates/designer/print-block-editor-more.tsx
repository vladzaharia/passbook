import { type Block, IMAGE_SLOTS, LIST_ROLES } from '@/passkit/print/blocks/schema.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { PickEdit } from './controls.tsx';
import { Choice, Committed, lines } from './print-block-fields.tsx';

const opts = <T extends string>(map: Record<T, string>) =>
  (Object.keys(map) as T[]).map((value) => ({ value, label: map[value] }));

/** Replaces the block with a new body of the same kind, id and place; false when refused. */
export type Replace = (next: Block) => boolean;

/**
 * Editors for the kinds `paper-block-set` cannot change (the patch has no field for them): they
 * replace the block. A block from the design is shown, not edited; Keep still works on it.
 */
export function ReplaceEditor({ block, replace }: { block: Block; replace: Replace }) {
  const put = (patch: Record<string, unknown>) => replace({ ...block, ...patch } as Block);
  switch (block.kind) {
    case 'spacer':
    case 'logo':
      return (
        <Choice
          label={COPY.height}
          value={block.height ?? 'm'}
          options={opts(COPY.heights)}
          onPick={(height) => put({ height })}
        />
      );
    case 'list': {
      const role = block.role;
      return (
        <>
          <PickEdit
            label={COPY.source}
            value={role ?? ''}
            options={[
              { value: '', label: COPY.sourceLines },
              ...LIST_ROLES.map((r) => ({ value: r, label: COPY.listRoles[r] })),
            ]}
            onPick={(v) => {
              const { role: _r, lines: _l, ...rest } = block;
              replace((v ? { ...rest, role: v } : { ...rest, lines: ['Item'] }) as Block);
            }}
          />
          {role ? null : (
            <Committed
              label={COPY.items}
              multiline
              maxLength={600}
              value={(block.lines ?? []).join('\n')}
              commit={(v) => lines(v).length > 0 && put({ lines: lines(v) })}
            />
          )}
          <Choice
            label={COPY.style}
            value={block.style ?? 'bullet'}
            options={opts(COPY.styles)}
            onPick={(style) => put({ style })}
          />
        </>
      );
    }
    case 'chips':
      return (
        <Committed
          label={COPY.items}
          multiline
          maxLength={300}
          value={block.items.join('\n')}
          commit={(v) => lines(v).length > 0 && put({ items: lines(v) })}
        />
      );
    case 'columns': {
      const fields = block.source === 'fields';
      return (
        <>
          <PickEdit
            label={COPY.source}
            value={fields ? 'fields' : 'pairs'}
            options={[
              { value: 'pairs', label: COPY.sourceLines },
              { value: 'fields', label: COPY.sourceFields },
            ]}
            onPick={(v) => {
              const { pairs: _p, source: _s, ...rest } = block;
              replace(
                (v === 'fields'
                  ? { ...rest, source: 'fields' }
                  : { ...rest, pairs: NEW_PAIRS }) as Block,
              );
            }}
          />
          {fields ? null : (
            <Committed
              label={COPY.pairs}
              multiline
              maxLength={800}
              value={(block.pairs ?? []).map((p) => `${p.label} | ${p.text}`).join('\n')}
              commit={(v) => {
                const pairs = lines(v).map((l) => {
                  const [label = '', ...rest] = l.split('|');
                  return { label: label.trim(), text: rest.join('|').trim() };
                });
                return pairs.length >= 2 && pairs.every((p) => p.label && p.text) && put({ pairs });
              }}
            />
          )}
        </>
      );
    }
    case 'terms':
      return (
        <Committed
          label={COPY.blockText}
          multiline
          maxLength={500}
          value={block.text ?? ''}
          commit={(v) => {
            const { text: _t, ...rest } = block;
            return replace((v ? { ...rest, text: v } : rest) as Block);
          }}
        />
      );
    case 'image':
      return (
        <>
          <PickEdit
            label={COPY.slot}
            value={block.slot}
            options={IMAGE_SLOTS.map((s) => ({ value: s, label: s.replace('print-image-', '#') }))}
            onPick={(slot) => put({ slot })}
          />
          <Choice
            label={COPY.fitMode}
            value={block.fit ?? 'contain'}
            options={opts(COPY.fitModes)}
            onPick={(fit) => put({ fit })}
          />
          <Choice
            label={COPY.height}
            value={block.height ?? 'm'}
            options={opts(COPY.heights)}
            onPick={(height) => put({ height })}
          />
        </>
      );
    case 'code':
      return (
        <Choice
          label={COPY.size}
          value={block.size ?? 'm'}
          options={opts(COPY.codeSize)}
          onPick={(size) => put({ size })}
        />
      );
    default:
      return null;
  }
}

const NEW_PAIRS = [
  { label: 'Label', text: 'Value' },
  { label: 'Label', text: 'Value' },
];
