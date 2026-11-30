import { useState } from 'react';
import { BRAND_MOVE_COPY } from '@/shared/copy/brand-move.ts';
import { errorMessage } from '../../../lib/errors.ts';
import { Button, Dialog, DialogContent } from '../../../ui/index.ts';

/** Change brand: the line from the preview, then Change or Change and move passes. */
export function BrandChangeDialog({
  open,
  onOpenChange,
  line,
  loading,
  canMove,
  onChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  line: string;
  loading: boolean;
  /** Move passes is the platform's identity move. */
  canMove: boolean;
  onChange: (move: boolean) => Promise<void>;
}) {
  const [busy, setBusy] = useState<'change' | 'move'>();
  const [error, setError] = useState<string>();
  async function run(move: boolean) {
    setBusy(move ? 'move' : 'change');
    setError(undefined);
    try {
      await onChange(move);
      onOpenChange(false);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(undefined);
    }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent
        size="md"
        title={BRAND_MOVE_COPY.change.title}
        footer={
          <>
            <Button variant="ghost" disabled={Boolean(busy)} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              variant={canMove ? 'outline' : 'primary'}
              loading={busy === 'change'}
              disabled={loading || Boolean(busy)}
              onClick={() => void run(false)}
            >
              {BRAND_MOVE_COPY.change.confirm}
            </Button>
            {canMove ? (
              <Button
                loading={busy === 'move'}
                disabled={loading || Boolean(busy)}
                onClick={() => void run(true)}
              >
                {BRAND_MOVE_COPY.change.confirmMove}
              </Button>
            ) : null}
          </>
        }
      >
        <div className="flex flex-col gap-3 text-sm text-fg-muted">
          <p>{line}</p>
          {error ? (
            <p role="alert" className="text-danger">
              {error}
            </p>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
