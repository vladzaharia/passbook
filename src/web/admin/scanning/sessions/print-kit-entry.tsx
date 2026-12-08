import { Printer } from 'lucide-react';
import { useState } from 'react';
import { UserMessageError } from '@/web/lib/errors.ts';
import { Button, Combobox, FormDialog, FormField } from '@/web/ui/index.ts';
import { useScanningSessions } from './api.ts';
import { PrintKitWizard } from './print-kit-wizard.tsx';
import { requirePracticeOf } from './training-section.tsx';

/** Print staff kit from the Staff tab: pick the session, then the wizard. */
export function PrintKitEntry({ orgId }: { orgId: string }) {
  const [step, setStep] = useState<'closed' | 'pick' | 'kit'>('closed');
  const [picked, setPicked] = useState<string>();
  const sessions = useScanningSessions(orgId);
  const items =
    sessions.data?.pages
      .flatMap((p) => p.items)
      .filter((s) => !s.archivedAt && s.status !== 'ended') ?? [];
  const session = items.find((s) => s.id === picked);
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        iconStart={<Printer aria-hidden />}
        onClick={() => setStep('pick')}
      >
        Print staff kit
      </Button>
      {step === 'pick' ? (
        <FormDialog
          open
          onOpenChange={(open) => !open && setStep('closed')}
          title="Print staff kit"
          submitLabel="Next"
          onSubmit={() => {
            if (!session) throw new UserMessageError('Choose a session.');
            setStep('kit');
          }}
        >
          <FormField label="Session" required>
            {(p) => (
              <Combobox
                id={p.id}
                value={picked ?? ''}
                placeholder="Choose a session"
                searchPlaceholder="Search sessions"
                emptyText="No sessions"
                onValueChange={setPicked}
                options={items.map((s) => ({ value: s.id, label: s.name }))}
              />
            )}
          </FormField>
        </FormDialog>
      ) : null}
      {step === 'kit' && session ? (
        <PrintKitWizard
          session={session}
          requirePractice={requirePracticeOf(session)}
          onClose={() => setStep('closed')}
        />
      ) : null}
    </>
  );
}
