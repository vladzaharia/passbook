import { EyeOff } from 'lucide-react';
import { ASK_BUDDY_VISIBILITY } from '../../../shared/copy/assistant.ts';
import { hideAskBuddy } from '../../lib/ask-buddy-flag.ts';
import { Button } from '../../ui/index.ts';

/** Lets a closing sheet finish its exit before the entry (and the sheet) unmount. */
const CLOSE_MS = 300;

/** Hides Ask Buddy for the session: closes the panel, then drops the entry and keeps focus on the page. */
export function HideAskBuddy({ onClose }: { onClose: () => void }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className="self-start"
      iconStart={<EyeOff aria-hidden />}
      onClick={() => {
        onClose();
        setTimeout(() => {
          hideAskBuddy();
          const main = document.querySelector<HTMLElement>('main');
          (main?.querySelector<HTMLElement>('h1') ?? main)?.focus();
        }, CLOSE_MS);
      }}
    >
      {ASK_BUDDY_VISIBILITY.hide}
    </Button>
  );
}
