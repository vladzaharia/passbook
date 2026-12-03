import { useEffect, useRef, useSyncExternalStore } from 'react';
import { STEP_UP_COPY } from '@/shared/copy/step-up.ts';
import { dismissStepUp, stepUpState, subscribeStepUp } from '../lib/step-up.ts';
import { restoreDraft } from '../lib/step-up-draft.ts';
import { consumeStepUpReturn, startStepUpSignIn } from '../lib/step-up-window.ts';
import { ConfirmDialog } from './alert-dialog.tsx';
import { Button } from './button.tsx';
import { Sheet, SheetContent } from './sheet.tsx';

/** "Confirm it's you": mounted once at the root; any API call answered STEP_UP_REQUIRED opens it. */
export function StepUpDialog({ size = 'dialog' }: { size?: 'dialog' | 'sheet' }) {
  const { phase } = useSyncExternalStore(subscribeStepUp, stepUpState);
  const confirming = useRef(false);
  // Back from Polaris ID: put the typed fields back, once.
  useEffect(() => {
    consumeStepUpReturn();
    return restoreDraft(`${window.location.pathname}${window.location.search}`);
  }, []);
  // The redesigned dialog (P5) shows Confirmed; this one just closes.
  useEffect(() => {
    if (phase === 'confirmed') dismissStepUp();
  }, [phase]);
  const open = phase !== 'idle' && phase !== 'confirmed';
  const onOpenChange = (next: boolean) => {
    if (next) return;
    // The confirm button also closes it; the window is still open and the page waits for it.
    if (confirming.current) confirming.current = false;
    else dismissStepUp();
  };
  const onConfirm = () => {
    confirming.current = size === 'dialog';
    startStepUpSignIn();
  };
  if (size === 'sheet') {
    return (
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent
          side="bottom"
          title={STEP_UP_COPY.title}
          footer={<Button onClick={onConfirm}>{STEP_UP_COPY.confirm}</Button>}
        >
          <p className="p-4 text-sm text-fg-muted">{STEP_UP_COPY.body}</p>
        </SheetContent>
      </Sheet>
    );
  }
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={STEP_UP_COPY.title}
      description={STEP_UP_COPY.body}
      confirmLabel={STEP_UP_COPY.confirm}
      onConfirm={onConfirm}
    />
  );
}
