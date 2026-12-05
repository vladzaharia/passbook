import { LogIn, LogOut } from 'lucide-react';
import type { HoldVerb } from '../machine/access-view.ts';

/** The icon for a hold verb: Let in and Tap in enter, Tap out and Check out leave. */
export function verbIcon(verb: HoldVerb) {
  return verb.kind === 'turn' && verb.direction === 'out' ? (
    <LogOut aria-hidden size={20} />
  ) : (
    <LogIn aria-hidden size={20} />
  );
}
