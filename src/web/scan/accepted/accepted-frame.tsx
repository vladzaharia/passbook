import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { PHONE, useMediaQuery } from '../../lib/media.ts';
import { focusInitial, restoreOpener, useOpener } from '../../ui/overlay.tsx';
import { useSnapDrag } from '../ui/sheet-frame.tsx';
import { ACCEPTED_COPY } from './copy.ts';
import './accepted.css';

const noop = () => undefined;

/**
 * Non-modal on purpose: the camera keeps reading behind it. A bottom sheet at 72 % on a phone, a side
 * sheet over the right half from 640 px; neither dims the stage.
 */
export function AcceptedFrame({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const phone = useMediaQuery(PHONE);
  const opener = useOpener(true);
  const swipe = useSnapDrag('half', noop, onClose);
  return (
    <Dialog.Root open modal={false} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Content
          ref={phone ? swipe.ref : undefined}
          aria-describedby={undefined}
          className="scan-acc-sheet wl-dialog"
          data-side={phone ? 'bottom' : 'right'}
          onOpenAutoFocus={focusInitial}
          onCloseAutoFocus={restoreOpener(opener)}
          onInteractOutside={(e) => e.preventDefault()}
        >
          <Dialog.Title className="scan-sr">{ACCEPTED_COPY.title}</Dialog.Title>
          {phone ? (
            <div className="scan-sheet-grab" {...swipe.handlers}>
              <span aria-hidden />
            </div>
          ) : null}
          <div className="scan-acc-bar">
            <span>{ACCEPTED_COPY.title}</span>
            <Dialog.Close aria-label={ACCEPTED_COPY.close} className="scan-sheet-x">
              <X aria-hidden size={22} />
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
