import { unvoidConfirm, voidConfirm } from '../../lib/confirms.ts';
import { ConfirmDialog } from '../../ui/index.ts';
import { RemoveDialog } from './detail/remove-dialog.tsx';
import type { BulkAction } from './use-selection-run.ts';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The confirms behind the bar's Void, Remove from Wallet and Send email. */
export function SelectionDialogs({
  ask,
  onClose,
  open,
  changeable,
  emailable,
  unvoidable,
  selected,
  run,
}: {
  ask: BulkAction | null;
  onClose: () => void;
  /** False while the person may not operate on the selection: every dialog stays shut. */
  open: boolean;
  changeable: number;
  emailable: number;
  /** How many passes Unvoid would touch. */
  unvoidable: number;
  selected: number;
  run: (action: BulkAction, message?: string) => Promise<void>;
}) {
  const close = (o: boolean) => !o && onClose();
  return (
    <>
      <ConfirmDialog
        open={open && ask === 'void'}
        onOpenChange={close}
        {...voidConfirm(changeable)}
        destructive
        onConfirm={() => run('void')}
      />
      <ConfirmDialog
        open={open && ask === 'unvoid'}
        onOpenChange={close}
        {...unvoidConfirm(unvoidable)}
        onConfirm={() => run('unvoid')}
      />
      <RemoveDialog
        open={open && ask === 'remove'}
        onOpenChange={close}
        count={changeable}
        onConfirm={(message) => run('remove', message)}
      />
      <ConfirmDialog
        open={open && ask === 'send_email'}
        onOpenChange={close}
        title={`Email ${plural(emailable, 'holder', 'holders')}?`}
        description={
          emailable < selected
            ? `Email will be requested for eligible passes. ${selected - emailable} without a holder will be skipped. Delivery is not guaranteed.`
            : 'Email will be requested for eligible passes. Delivery is not guaranteed.'
        }
        confirmLabel="Send email"
        onConfirm={() => run('send_email')}
      />
    </>
  );
}
