import { useState } from 'react';
import { ACCESS_REQUESTS_COPY as COPY } from '@/shared/copy/access-requests.ts';
import { declineRequestConfirm } from '@/web/lib/confirms.ts';
import { ConfirmDialog, SwitchRow } from '@/web/ui/index.ts';

/** Decline with the choice to tell them; off by default. */
export function DeclineDialog({
  open,
  onOpenChange,
  name,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  name: string;
  onConfirm: (email: boolean) => Promise<unknown>;
}) {
  const [email, setEmail] = useState(false);
  const copy = declineRequestConfirm(name);
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setEmail(false);
        onOpenChange(next);
      }}
      title={copy.title}
      confirmLabel={copy.confirmLabel}
      destructive
      description={
        <div className="space-y-4">
          <p>{copy.description}</p>
          <SwitchRow label={COPY.actions.emailThem} checked={email} onCheckedChange={setEmail} />
        </div>
      }
      onConfirm={async () => {
        await onConfirm(email);
      }}
    />
  );
}
