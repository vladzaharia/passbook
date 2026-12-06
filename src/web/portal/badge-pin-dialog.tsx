import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { isWeakBadgePin } from '@/shared/contracts/scan-badges.ts';
import { BADGE_WIZARD_COPY } from '@/shared/copy/badge-wizard.ts';
import { HOLDER_LIVE_COPY as LIVE } from '@/shared/copy/holder-live.ts';
import { SCAN_BADGE_COPY } from '@/shared/copy/scan-badges.ts';
import { isApiError } from '../lib/errors.ts';
import { FormDialog, FormField, Input, toast, useFormErrors } from '../ui/index.ts';
import { changePin, myBadgesKey } from './badge-setup/api.ts';

const digits = (v: string) => v.replace(/\D/g, '').slice(0, 6);

/** A short dialog (a sheet on phones): the current PIN proves it, then the new one. */
export function ChangePinDialog({
  staffId,
  open,
  onOpenChange,
}: {
  staffId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const client = useQueryClient();
  const [current, setCurrent] = useState('');
  const [pin, setPin] = useState('');
  const check = useFormErrors<Partial<Record<'current' | 'pin', string>>>({
    ...(current.length === 6 ? {} : { current: BADGE_WIZARD_COPY.pinShort }),
    ...(pin.length < 6
      ? { pin: BADGE_WIZARD_COPY.pinShort }
      : isWeakBadgePin(pin)
        ? { pin: SCAN_BADGE_COPY.pinWeak }
        : {}),
  });
  const save = useMutation({
    mutationFn: () => changePin({ staffId, current, pin }),
    onSuccess: async () => {
      toast.success(LIVE.pinChanged);
      await client.invalidateQueries({ queryKey: myBadgesKey });
    },
  });
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={LIVE.changePin}
      size="sm"
      dirty={current !== '' || pin !== ''}
      check={check}
      submitLabel={LIVE.changePin}
      onClose={() => {
        setCurrent('');
        setPin('');
      }}
      onSubmit={async () => {
        try {
          await save.mutateAsync();
          onOpenChange(false);
        } catch (e) {
          if (isApiError(e) && e.status === 401) throw new Error(LIVE.pinWrong);
          throw new Error(LIVE.pinFailed);
        }
      }}
    >
      {({ errors }) => (
        <div className="flex flex-col gap-3">
          <FormField label={LIVE.currentPin} error={errors.current ?? check.errors.current}>
            {(control) => (
              <Input
                {...control}
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={6}
                value={current}
                onChange={(e) => setCurrent(digits(e.target.value))}
              />
            )}
          </FormField>
          <FormField label={LIVE.newPin} error={errors.pin ?? check.errors.pin}>
            {(control) => (
              <Input
                {...control}
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={6}
                value={pin}
                onChange={(e) => setPin(digits(e.target.value))}
              />
            )}
          </FormField>
        </div>
      )}
    </FormDialog>
  );
}
