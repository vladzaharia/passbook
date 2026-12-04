import type { CatalogImpact } from '@/shared/contracts/catalog-publish.ts';
import type { EntitlementKey } from '@/shared/contracts/entitlements.ts';
import { CATALOG_HOLD_COPY as COPY } from '@/shared/copy/catalog-hold.ts';
import { ENTITLEMENT_LABEL } from '@/shared/copy/entitlements.ts';
import { Button, Dialog, DialogContent } from '@/web/ui/index.ts';
import type { MatrixPlan } from './matrix-model.ts';

const KIND = { on: 'On', up: 'Up', down: 'Down', off: 'Off', changed: 'Changed' } as const;

const label = (key: string): string => ENTITLEMENT_LABEL[key as EntitlementKey] ?? key;

/** Who a publish moves: per gate, the plans and organizations that go on, up, down or off. */
export function PublishImpact({
  impact,
  plans,
}: {
  impact: CatalogImpact;
  plans: readonly MatrixPlan[];
}) {
  const name = (id: string) => plans.find((p) => p.id === id)?.name ?? id;
  const lines = impact.changes.filter((c) => c.kind !== 'changed');
  return (
    <section aria-label="Impact" className="flex flex-col gap-2">
      <h3 className="text-sm font-medium text-fg-strong">Impact</h3>
      {lines.length === 0 ? (
        <p className="text-sm text-fg-muted">No gate turns on, up, down or off.</p>
      ) : (
        <ul className="flex flex-col gap-1 text-sm">
          {lines.map((c) => (
            <li key={`${c.preset}:${c.key}`} className="flex justify-between gap-3">
              <span>
                {label(c.key)}, {name(c.preset)}
              </span>
              <span className="text-fg-muted">
                {KIND[c.kind]}, {c.orgs} {c.orgs === 1 ? 'organization' : 'organizations'}
              </span>
            </li>
          ))}
        </ul>
      )}
      {impact.raises > 0 ? (
        <p role="note" className="text-sm text-fg-strong">
          {COPY.review}
        </p>
      ) : null}
    </section>
  );
}

/** A held publish: when it applies, and the cancel any admin can press. */
export function HeldDialog({
  open,
  onClose,
  scheduledFor,
  cancelling,
  onCancel,
}: {
  open: boolean;
  onClose: () => void;
  scheduledFor: number;
  cancelling: boolean;
  onCancel: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent title={COPY.title} footer={null}>
        <div className="flex flex-col gap-4">
          <p className="text-sm">{COPY.held(scheduledFor)}</p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose}>
              Close
            </Button>
            <Button variant="danger" disabled={cancelling} onClick={onCancel}>
              {COPY.cancel}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
