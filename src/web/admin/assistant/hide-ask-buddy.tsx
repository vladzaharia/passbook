import { EyeOff } from 'lucide-react';
import { ASK_BUDDY_VISIBILITY } from '../../../shared/copy/assistant.ts';
import { hideAskBuddy } from '../../lib/ask-buddy-flag.ts';
import { sayGoodbye } from '../../ui/brand-exit.ts';
import { Button } from '../../ui/index.ts';

/** Hides Ask Buddy for the session: closes the panel, plays the exit, then drops the entry. */
export function HideAskBuddy({ onClose }: { onClose: () => void }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className="self-start"
      iconStart={<EyeOff aria-hidden />}
      onClick={() => {
        // The goodbye reads the Buddy on screen before the panel unmounts.
        const gone = sayGoodbye('ask-buddy');
        onClose();
        void gone.finally(hideAskBuddy);
      }}
    >
      {ASK_BUDDY_VISIBILITY.hide}
    </Button>
  );
}
