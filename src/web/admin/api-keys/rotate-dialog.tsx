import { RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatDateTimeIn } from '@/web/lib/format.ts';
import { ChoiceGroup, FormDialog } from '@/web/ui/index.ts';
import { useOrgTimeZone } from '../settings/use-org-time-zone.ts';
import { useRotateKey } from './detail-queries.ts';
import { KeyDisclosure } from './key-disclosure.tsx';
import type { ApiKey } from './queries.ts';

const HOUR = 3_600_000;
const OVERLAPS = [
  { value: '0', label: 'Not at all' },
  { value: '1', label: '1 hour' },
  { value: '24', label: '24 hours' },
  { value: '72', label: '3 days' },
  { value: '168', label: '7 days' },
];

/** When the old key stops: the chosen overlap, never past its own expiry. */
export const stopsAt = (key: ApiKey, hours: number, now: number) =>
  Math.min(now + hours * HOUR, key.expiresAt ?? Number.POSITIVE_INFINITY);

export function RotateDialog({
  open,
  onOpenChange,
  principal,
  keyData,
  childCount,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  principal: string;
  keyData: ApiKey;
  /** Open child keys: they stop when the old key does. */
  childCount: number;
}) {
  const rotate = useRotateKey(principal);
  const [hours, setHours] = useState('24');
  const [made, setMade] = useState<{ key: ApiKey & { secret: string }; stopsAt: number }>();
  const zone = useOrgTimeZone(keyData.orgId ?? undefined);
  // A revealed secret never outlives its org: switching org drops it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the org id is the trigger
  useEffect(() => {
    setMade(undefined);
    rotate.reset();
  }, [keyData.orgId]);

  async function submit() {
    const result = await rotate.mutateAsync({ key: keyData, overlapHours: Number(hours) });
    setMade({ key: result.key, stopsAt: result.previous.retireAt ?? Date.now() });
  }

  const at = stopsAt(keyData, Number(hours), Date.now());
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      size="sm"
      title="Rotate key"
      description="Same access. The new key works at once."
      dirty={hours !== '24'}
      onSubmit={submit}
      submitLabel="Rotate"
      busy={rotate.isPending}
      onClose={() => {
        setHours('24');
        setMade(undefined);
        rotate.reset();
      }}
      result={
        made
          ? {
              title: 'Copy the new key',
              icon: <RefreshCw />,
              kind: 'reveal',
              body: (
                <>
                  <p className="text-sm text-fg">
                    {made.stopsAt <= Date.now()
                      ? 'The old key has stopped.'
                      : `The old key stops ${formatDateTimeIn(made.stopsAt, zone)}.`}
                  </p>
                  <KeyDisclosure created={made.key} principal={principal} />
                </>
              ),
              onDone: () => onOpenChange(false),
            }
          : undefined
      }
    >
      <ChoiceGroup
        idPrefix="rotate-overlap"
        label="Keep the old key working for"
        layout="tiles"
        value={hours}
        onChange={setHours}
        sections={[{ options: OVERLAPS.map((o) => ({ value: o.value, label: o.label })) }]}
      />
      <p className="text-sm text-fg-muted">
        {Number(hours) === 0
          ? 'Update every consumer first: the old key stops now.'
          : `The old key stops ${formatDateTimeIn(at, zone)}.${childCount > 0 ? ` Its ${childCount} child ${childCount === 1 ? 'key stops' : 'keys stop'} with it.` : ''}`}
      </p>
    </FormDialog>
  );
}
