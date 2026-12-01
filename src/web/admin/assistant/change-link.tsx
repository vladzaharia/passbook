import { Sparkles } from 'lucide-react';
import { useState } from 'react';
import type { z } from 'zod';
import type { TemplateDetailSchema } from '@/shared/contracts/templates.ts';
import { AI_CHANGE } from '../../../shared/copy/assistant-ui.ts';
import { Button } from '../../ui/index.ts';
import { useChangeEntry } from './change-api.ts';
import { ChangeSheet } from './change-sheet.tsx';

/** "Change it" on a template: hidden without templates:author and while the assistant is off. */
export function ChangeIt({ template }: { template: z.infer<typeof TemplateDetailSchema> }) {
  const { visible, orgId } = useChangeEntry();
  const [open, setOpen] = useState(false);
  if (!visible || !orgId) return null;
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
      <ChangeSheet template={template} orgId={orgId} open={open} onOpenChange={setOpen} />
    </>
  );
}
