import { KeyRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { TAG_JOB_SPARES_MAX, type TagDevice } from '@/shared/contracts/nfc-tag-jobs.ts';
import { KEY_TAGS_NOTE } from '@/shared/copy/tag-job-errors.ts';
import { KEY_UI_COPY as C } from '@/shared/copy/tag-keying-ui.ts';
import { useMode } from '@/web/lib/mode.ts';
import {
  Button,
  FormDialog,
  FormField,
  NumberStepper,
  Select,
  type SelectOption,
  toast,
  useFormErrors,
} from '@/web/ui/index.ts';
import { useCreateKeyJob, useKeyDevices, useKeyKeysets } from './key-api.ts';
import { fill } from './words.ts';

/** The pass a Key and link job binds its one tag to. */
export interface KeyTarget {
  passId: string;
  /** The holder's name; none reads as "this pass". */
  passTitle?: string | undefined;
}

const why = (d: TagDevice): string | null => {
  switch (d.unavailable) {
    case null:
      return null;
    case 'offline':
      return C.deviceOffline;
    case 'busy':
      return C.deviceBusy;
    case 'stale':
      return C.deviceStale;
    case 'requests_off':
      return C.deviceOff;
    default:
      return C.noDevice;
  }
};

/**
 * Key tags: asks a paired device to key factory tags with a keyset, as spares or linked to one pass.
 * Live mode only; the entry is not drawn in Test mode, and a server refusal reads in the deck's words.
 */
export function KeyTagsDialog({
  orgId,
  open,
  onOpenChange,
  pass,
}: {
  orgId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Prefilled from a pass: one tag, bound to it. */
  pass?: KeyTarget;
}) {
  const live = useMode() === 'live';
  const devices = useKeyDevices(orgId, open && live);
  const keysets = useKeyKeysets(orgId);
  const create = useCreateKeyJob(orgId);
  const [count, setCount] = useState(1);
  const [keysetId, setKeysetId] = useState<string>();
  const [deviceId, setDeviceId] = useState<string>();
  const sets = keysets.keysets;
  const devs = devices.data ?? [];
  const firstFree = devs.find((d) => d.unavailable === null);

  // One keyset, or the first free device: chosen for the admin.
  useEffect(() => {
    if (keysetId === undefined && sets.length === 1) setKeysetId(sets[0]?.id);
  }, [sets, keysetId]);
  useEffect(() => {
    if (deviceId === undefined && firstFree) setDeviceId(firstFree.id);
  }, [firstFree, deviceId]);

  const check = useFormErrors({
    ...(keysetId ? {} : { keysetId: C.keysetPlaceholder }),
    ...(deviceId ? {} : { deviceId: C.devicePlaceholder }),
  });
  const keysetOptions: SelectOption[] = sets.map((k) => ({ value: k.id, label: k.name }));
  const deviceOptions: SelectOption[] = devs.map((d) => {
    const reason = why(d);
    return {
      value: d.id,
      label: reason ? `${d.name} · ${reason}` : d.name,
      disabled: reason !== null,
    };
  });

  async function submit() {
    if (!keysetId || !deviceId) return;
    const job = await create.mutateAsync({
      deviceId,
      kind: 'key',
      keysetId,
      lock: 'none',
      ...(pass ? { passId: pass.passId, binding: 'pass' as const } : { count }),
    });
    toast.success(fill(C.sent, { name: job.deviceName }));
    onOpenChange(false);
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={pass ? C.titleForPass : C.title}
      check={check}
      onSubmit={submit}
      submitLabel={C.submit}
      onClose={() => {
        setCount(1);
        setKeysetId(undefined);
        setDeviceId(undefined);
      }}
    >
      {({ errors: server }) => (
        <>
          {pass ? (
            <p className="text-sm">
              <span className="text-fg-muted">{C.link}</span>{' '}
              <span className="text-fg-strong">{pass.passTitle ?? C.linkThisPass}</span>
            </p>
          ) : (
            <FormField label={C.count}>
              {() => (
                <NumberStepper
                  label={C.count}
                  value={count}
                  onValueChange={setCount}
                  min={1}
                  max={TAG_JOB_SPARES_MAX}
                />
              )}
            </FormField>
          )}
          <FormField label={C.keyset} error={check.errors.keysetId ?? server.keysetId}>
            {(p) =>
              !keysets.isPending && sets.length === 0 ? (
                <p id={p.id} className="text-sm text-fg-muted">
                  {C.noKeyset}
                </p>
              ) : (
                <Select
                  id={p.id}
                  aria-describedby={p['aria-describedby']}
                  aria-invalid={p['aria-invalid']}
                  placeholder={C.keysetPlaceholder}
                  options={keysetOptions}
                  value={keysetId}
                  onValueChange={setKeysetId}
                />
              )
            }
          </FormField>
          <FormField label={C.device} error={check.errors.deviceId ?? server.deviceId}>
            {(p) =>
              devices.isSuccess && devs.length === 0 ? (
                <p id={p.id} className="text-sm text-fg-muted">
                  {C.noDevice}
                </p>
              ) : (
                <Select
                  id={p.id}
                  aria-describedby={p['aria-describedby']}
                  aria-invalid={p['aria-invalid']}
                  placeholder={C.devicePlaceholder}
                  options={deviceOptions}
                  value={deviceId}
                  onValueChange={setDeviceId}
                />
              )
            }
          </FormField>
          <p className="text-xs text-fg-muted">{KEY_TAGS_NOTE}</p>
        </>
      )}
    </FormDialog>
  );
}

/** The entry: hidden in Test mode and without the right; opens the dialog. */
export function KeyTagsButton({
  orgId,
  allowed,
  pass,
  variant = 'outline',
  size,
}: {
  orgId: string;
  allowed: boolean;
  pass?: KeyTarget;
  variant?: 'primary' | 'outline' | 'ghost';
  size?: 'sm';
}) {
  const live = useMode() === 'live';
  const [open, setOpen] = useState(false);
  if (!live || !allowed) return null;
  return (
    <>
      <Button
        variant={variant}
        {...(size ? { size } : {})}
        iconStart={<KeyRound aria-hidden />}
        onClick={() => setOpen(true)}
      >
        {pass ? C.entryForPass : C.entry}
      </Button>
      {open ? (
        <KeyTagsDialog orgId={orgId} open onOpenChange={setOpen} {...(pass ? { pass } : {})} />
      ) : null}
    </>
  );
}
