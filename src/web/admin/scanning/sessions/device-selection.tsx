import type { ReactNode, Ref } from 'react';
import { useState } from 'react';
import type { ScanningDevice } from '@/shared/contracts/scanning-sessions.ts';
import { Button, Checkbox } from '@/web/ui/index.ts';

/** The devices ticked for a bulk action; revoked devices cannot be ticked. */
export function useDeviceSelection(devices: readonly ScanningDevice[]) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const open = devices.filter((d) => !d.revoked);
  const ids = open.filter((d) => picked.has(d.id)).map((d) => d.id);
  return {
    ids,
    selected: open.filter((d) => picked.has(d.id)),
    all: open.length > 0 && ids.length === open.length,
    toggle: (id: string) =>
      setPicked((prev) => {
        const next = new Set(prev);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
    setAll: (on: boolean) => setPicked(new Set(on ? open.map((d) => d.id) : [])),
    clear: () => setPicked(new Set()),
  };
}
export type DeviceSelection = ReturnType<typeof useDeviceSelection>;

/** A device card with its tick in the corner. */
export function SelectableDevice({
  device,
  selection,
  canSelect,
  children,
}: {
  device: ScanningDevice;
  selection: DeviceSelection;
  canSelect: boolean;
  children: ReactNode;
}) {
  const on = selection.ids.includes(device.id);
  return (
    <div className="relative min-w-0" data-selected={on || undefined}>
      {children}
      {device.revoked || !canSelect ? null : (
        <span className="absolute top-2 right-2 flex">
          <Checkbox
            aria-label={`Select ${device.name}`}
            checked={on}
            onCheckedChange={() => selection.toggle(device.id)}
            className="cursor-pointer"
          />
        </span>
      )}
    </div>
  );
}

export function SelectionBar({
  selection,
  onChangeType,
  typeRef,
}: {
  selection: DeviceSelection;
  onChangeType: () => void;
  typeRef?: Ref<HTMLButtonElement>;
}) {
  const n = selection.ids.length;
  return (
    <section
      aria-label="Selected devices"
      className="sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-10 flex flex-wrap items-center gap-3 rounded-lg border border-accent bg-accent-subtle px-4 py-2 shadow-elevation-2"
    >
      <Checkbox
        aria-label="Select all devices"
        checked={selection.all ? true : 'indeterminate'}
        onCheckedChange={() => selection.setAll(!selection.all)}
        className="cursor-pointer"
      />
      <span className="text-sm font-medium">{n} selected</span>
      <span className="ml-auto flex gap-2">
        <Button ref={typeRef} size="sm" onClick={onChangeType}>
          Change type
        </Button>
        <Button size="sm" variant="ghost" onClick={selection.clear}>
          Clear
        </Button>
      </span>
    </section>
  );
}
