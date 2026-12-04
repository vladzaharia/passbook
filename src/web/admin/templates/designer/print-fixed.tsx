import { MAX_CUSTOM_SLOTS, type SlotEdit } from '@/passkit/template/paper-extras.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { FixedRow, type Slot } from './print-fixed-row.tsx';

type Edits = Readonly<Record<string, SlotEdit>>;

/** The fixed slots of one face, in reading order: locked ones with a lock, the rest as the API flags them. */
export function PrintFixed({
  slots,
  face,
  edits,
  onEdit,
}: {
  slots: readonly Slot[];
  face: 'front' | 'back';
  edits: Edits;
  onEdit: (slot: string, next: SlotEdit | null) => void;
}) {
  const faces: readonly string[] = face === 'front' ? ['front', 'solo'] : ['back'];
  const list = slots.filter((s) => faces.includes(s.face)).sort((a, b) => a.order - b.order);
  if (list.length === 0) return <p className="m-0 text-sm text-fg-muted">{COPY.noSlots}</p>;
  // Edits for slots this design does not draw do not count toward the cap.
  const ids = new Set(slots.map((x) => x.id));
  const full = Object.keys(edits).filter((id) => ids.has(id)).length >= MAX_CUSTOM_SLOTS;
  return (
    <>
      <ul className="m-0 list-none divide-y divide-border p-0">
        {list.map((s) => (
          <FixedRow
            key={`${s.face}:${s.id}`}
            slot={s}
            edit={edits[s.id]}
            full={full}
            onChange={(next) => onEdit(s.id, next)}
          />
        ))}
      </ul>
      {full ? (
        <p className="m-0 pt-2 text-sm text-fg-muted">{COPY.editsFull(MAX_CUSTOM_SLOTS)}</p>
      ) : null}
    </>
  );
}
