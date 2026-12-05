import { useState } from 'react';
import { BADGE_SETUP_COPY } from '@/shared/copy/scan-badges.ts';
import { errorMessage, isApiError } from '@/web/lib/errors.ts';
import { isStepUp } from '@/web/lib/step-up.ts';
import { EntityPicker } from '@/web/ui/entity-picker.tsx';
import { Button, Callout, Dialog, DialogContent, FormField, KeyValue } from '@/web/ui/index.ts';
import { linkBadge, type SetupIssue, type StaffBadge, useBadgePreview } from './badge-api.ts';
import { BADGE_ADMIN_COPY as C } from './badge-copy.ts';

const LINK_REFUSAL: Record<string, string> = {
  BADGE_PASS_NO_HOLDER: BADGE_SETUP_COPY.noHolder,
  BADGE_HOLDER_MISMATCH: BADGE_SETUP_COPY.holderMismatch,
};

/** Pick a pass, see whose email the invite goes to, then link. The result carries the code once. */
export function LinkBadgeDialog({
  orgId,
  staffId,
  name,
  onClose,
  onLinked,
}: {
  orgId: string;
  staffId: string;
  name: string;
  onClose: () => void;
  onLinked: (badge: StaffBadge, issue: SetupIssue) => void;
}) {
  const [passId, setPassId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const preview = useBadgePreview(orgId, staffId, passId);
  const data = preview.data?.passId === passId ? preview.data : undefined;
  const noHolder = data !== undefined && !data.holderEmailMasked;
  const blocked = !data || noHolder || data.holderMismatch === true;

  const link = async () => {
    if (!data) return;
    setBusy(true);
    setFailure(undefined);
    try {
      const { setupCode, setupExpiresAt, ...badge } = await linkBadge(orgId, staffId, data);
      onLinked(badge, { setupCode, setupExpiresAt });
    } catch (cause) {
      if (isStepUp(cause)) return;
      if (isApiError(cause) && cause.code === 'BADGE_TAGS_CHANGED') void preview.refetch();
      setFailure(
        (isApiError(cause) && cause.code ? LINK_REFUSAL[cause.code] : undefined) ??
          errorMessage(cause),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        title={`${C.linkBadge}: ${name}`}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={() => void link()} loading={busy} disabled={blocked}>
              {C.link}
            </Button>
          </>
        }
      >
        <div className="grid gap-4">
          <FormField label={C.pass}>
            {(c) => (
              <EntityPicker
                id={c.id}
                kind="pass"
                value={passId ?? undefined}
                onValueChange={(id) => {
                  setFailure(undefined);
                  setPassId(id);
                }}
              />
            )}
          </FormField>
          {data?.holderEmailMasked ? (
            <KeyValue
              items={[
                {
                  label: C.holder,
                  value: <span className="font-mono">{data.holderEmailMasked}</span>,
                },
              ]}
            />
          ) : null}
          {noHolder ? <Callout tone="danger">{BADGE_SETUP_COPY.noHolder}</Callout> : null}
          {data?.holderMismatch ? (
            <Callout tone="warning">{BADGE_SETUP_COPY.holderMismatch}</Callout>
          ) : null}
          {preview.isError && passId ? (
            <Callout tone="danger">{errorMessage(preview.error)}</Callout>
          ) : null}
          {failure ? <Callout tone="danger">{failure}</Callout> : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
