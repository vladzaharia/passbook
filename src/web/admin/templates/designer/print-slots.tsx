import { Lock } from 'lucide-react';
import { ROLE_USES, ROLES } from '@/passkit/print/roles.ts';
import { MAX_CUSTOM_SLOTS, type SlotEdit } from '@/passkit/template/paper-extras.ts';
import type { PrintDesignDetail } from '@/shared/contracts/print-designs.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { Badge, Input, Switch } from '../../../ui/index.ts';
import { SlotBind } from './print-slot-bind.tsx';

type Slot = PrintDesignDetail['slots'][number];
type Edits = Readonly<Record<string, SlotEdit>>;

const LABELLED = new Set(['text', 'lines', 'grid', 'chips']);
const USE: Record<string, keyof typeof ROLE_USES> = {
  text: 'text',
  lines: 'list',
  list: 'list',
  chips: 'list',
};
/** The door code and its typed copy: never editable, whatever the design says. */
const CODE_TYPES = new Set(['code', 'typed']);
const FACES = [
  { id: 'front', faces: ['front', 'solo'] },
  { id: 'back', faces: ['back'] },
] as const;

/** The roles a slot may be rebound to: those of the kinds its type reads. */
export function rolesFor(type: string): string[] {
  const use = USE[type];
  if (!use) return [];
  const kinds: readonly string[] = ROLE_USES[use];
  return Object.entries(ROLES)
    .filter(([, kind]) => kinds.includes(kind))
    .map(([role]) => role)
    .sort();
}

/** The edit after a change, or null when nothing is left of it. */
export function nextEdit(
  old: SlotEdit | undefined,
  change: Partial<SlotEdit> & { unhide?: true; unbind?: true; unlabel?: true },
): SlotEdit | null {
  const { unhide, unbind, unlabel, ...set } = change;
  const next: SlotEdit = { ...old, ...set };
  if (unhide) delete next.hide;
  if (unlabel) delete next.label;
  if (unbind) {
    delete next.role;
    delete next.field;
    delete next.expr;
    delete next.text;
  }
  return Object.keys(next).length > 0 ? next : null;
}

export const isLocked = (s: Slot) => !s.editable || CODE_TYPES.has(s.type);

function LockedRow({ slot }: { slot: Slot }) {
  return (
    <li className="flex min-h-9 items-center gap-2 py-2 text-sm text-fg-muted">
      <Lock aria-hidden className="size-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{slot.id}</span>
      <Badge tone="neutral">{COPY.locked}</Badge>
    </li>
  );
}

function SlotRow({
  slot,
  edit,
  full,
  onChange,
}: {
  slot: Slot;
  edit: SlotEdit | undefined;
  /** 16 edits are set: a slot with none cannot take its first. */
  full: boolean;
  onChange: (next: SlotEdit | null) => void;
}) {
  if (isLocked(slot)) return <LockedRow slot={slot} />;
  const roles = rolesFor(slot.type);
  const blocked = full && !edit;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2">
      <Switch
        aria-label={`${COPY.show} ${slot.id}`}
        checked={edit?.hide !== true}
        disabled={blocked}
        onCheckedChange={(on) => onChange(nextEdit(edit, on ? { unhide: true } : { hide: true }))}
      />
      <span className="min-w-0 flex-1 basis-24 truncate text-sm text-fg-strong">{slot.id}</span>
      {roles.length > 0 && slot.bind !== null ? (
        <SlotBind
          id={slot.id}
          edit={edit}
          roles={roles}
          disabled={blocked}
          onBind={(bind) =>
            onChange(nextEdit(edit, bind ? { unbind: true, ...bind } : { unbind: true }))
          }
        />
      ) : null}
      {LABELLED.has(slot.type) ? (
        <Input
          aria-label={`${COPY.label} ${slot.id}`}
          className="w-36"
          disabled={blocked}
          placeholder={COPY.label}
          maxLength={40}
          key={edit?.label ?? ''}
          defaultValue={edit?.label ?? ''}
          onBlur={(e) => {
            const label = e.target.value.trim();
            if (label !== (edit?.label ?? ''))
              onChange(nextEdit(edit, label ? { label } : { unlabel: true }));
          }}
        />
      ) : null}
    </li>
  );
}

/** Every slot the design draws at this size, by face: locked ones shown as locked, the rest editable. */
export function PrintSlots({
  slots,
  edits,
  onEdit,
}: {
  slots: readonly Slot[];
  edits: Edits;
  onEdit: (slot: string, next: SlotEdit | null) => void;
}) {
  if (slots.length === 0) return <p className="text-sm text-fg-muted">{COPY.noSlots}</p>;
  const full = Object.keys(edits).length >= MAX_CUSTOM_SLOTS;
  return (
    <div className="flex flex-col gap-4">
      {FACES.map(({ id, faces }) => {
        const list = slots.filter((s) => (faces as readonly string[]).includes(s.face));
        if (list.length === 0) return null;
        return (
          <section key={id} aria-label={COPY.face[id]} className="flex flex-col">
            <h4 className="text-sm font-medium text-fg-strong">{COPY.face[id]}</h4>
            <ul className="list-none divide-y divide-border p-0">
              {list.map((s) => (
                <SlotRow
                  key={`${s.face}:${s.id}`}
                  slot={s}
                  edit={edits[s.id]}
                  full={full}
                  onChange={(next) => onEdit(s.id, next)}
                />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
