import { MonitorPlay } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { CUSTOMER_SHEET_COPY as COPY } from '@/shared/copy/scan-customer.ts';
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
  revision?: number;
  onSaved?: () => void;
  disabled?: boolean;
}

/** Opens the customer screen's settings in a bottom sheet; the editor loads on first open. */
export function CustomerSheetButton({
  at,
  name,
  stored,
  revision,
  onSaved,
  disabled,
}: CustomerSheetButtonProps) {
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
        {COPY.button}
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent title={COPY.sheetTitle} side="right" size="lg">
          <div className="px-4 pt-4">
            {open ? (
              <Suspense fallback={null}>
                <CustomerSheet
                  at={at}
                  name={name}
                  stored={stored}
                  revision={revision}
                  onSaved={() => {
                    setOpen(false);
                    onSaved?.();
                  }}
                />
              </Suspense>
            ) : null}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
