import { MonitorPlay } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { Button } from '@/web/ui/index.ts';
import { Sheet, SheetContent } from '@/web/ui/sheet.tsx';
import type { CustomerAt } from './api.ts';

const CustomerSheet = lazy(() =>
  import('./customer-sheet.tsx').then((m) => ({ default: m.CustomerSheet })),
);

export interface CustomerSheetButtonProps {
  at: CustomerAt;
  name: string;
  stored?: unknown;
  disabled?: boolean;
}

/** Opens the customer screen's settings in a bottom sheet; the editor loads on first open. */
export function CustomerSheetButton({ at, name, stored, disabled }: CustomerSheetButtonProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="outline"
        disabled={disabled}
        iconStart={<MonitorPlay aria-hidden />}
        data-tour="customer-sheet-open"
        data-testid="customer-sheet-open"
        onClick={() => setOpen(true)}
      >
        Screen
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent title="Customer screen" side="bottom" size="lg">
          <div className="px-4 pb-6">
            {open ? (
              <Suspense fallback={null}>
                <CustomerSheet at={at} name={name} stored={stored} onSaved={() => setOpen(false)} />
              </Suspense>
            ) : null}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
