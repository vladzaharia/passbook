import { Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { PassDetailDto } from '@/shared/contracts/passes.ts';
import { AI_CHANGE } from '../../../shared/copy/assistant-ui.ts';
import { useMode } from '../../lib/mode.ts';
import { Button } from '../../ui/index.ts';
import { usePassChangeEntry } from './change-api.ts';
import { PassChangeSheet } from './pass-change-sheet.tsx';

/** "Change it" on a pass: only a Test pass, in Test mode, with passes:operate. Never on a Live pass. */
export function PassChangeIt({ pass }: { pass: Pick<PassDetailDto, 'id' | 'mode' | 'status'> }) {
  const { visible, orgId } = usePassChangeEntry();
  const mode = useMode();
  const [open, setOpen] = useState(false);
  const allowed = visible && Boolean(orgId) && pass.mode === 'test' && mode === 'test';
  useEffect(() => {
    if (!allowed) setOpen(false);
  }, [allowed]);
  if (!allowed || !orgId || pass.status === 'voided') return null;
  return (
    <>
      <Button
        variant="outline"
        className="whitespace-nowrap"
        iconStart={<Sparkles aria-hidden />}
        onClick={() => setOpen(true)}
      >
        {AI_CHANGE.entry}
      </Button>
      <PassChangeSheet passId={pass.id} orgId={orgId} open={open} onOpenChange={setOpen} />
    </>
  );
}
