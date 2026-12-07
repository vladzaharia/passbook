import { UsersRound } from 'lucide-react';
import { useScanMachine } from '../machine/use-scan-machine.ts';
import { ActionButton } from './action-button.tsx';

/** Under an ok card with people left in the bundle: one tap checks them in, no confirm (handheld design 15.2). */
export function GroupDock({ label }: { label: string }) {
  const { dispatch } = useScanMachine();
  return (
    <>
      <ActionButton
        primary
        variant="filled"
        data-testid="dock-group"
        onClick={() => dispatch({ type: 'group' })}
      >
        <UsersRound aria-hidden size={20} />
        {label}
      </ActionButton>
      <ActionButton shape="fixed" onClick={() => dispatch({ type: 'dismiss' })}>
        Done
      </ActionButton>
    </>
  );
}
